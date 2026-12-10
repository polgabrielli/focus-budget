import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  buildCanonicalHmacInput,
  decryptJsonEnvelope,
  deriveMasterSyncMaterial,
  derivePairingKeys,
  derivePfsSessionKeys,
  encodePairingQrString,
  encryptJsonEnvelope,
  exportEcdhPublicKey,
  generateEcdhKeyPair,
  importEcdhPublicKey,
  importMasterKeyFromRaw,
  randomBytes,
  sha256Base64Url,
  signHmac,
  toBase64Url,
  verifyHmac,
} from '../../src/services/syncCryptoService';
import {
  type DesktopServerStatus,
  type PairedDeviceSummary,
  type PairingSessionInfo,
  type PendingDestructiveSync,
  type SyncEncryptedEnvelope,
  type SyncPayloadDelta,
} from '../../src/types';
import { type LocalTlsBundle, isPrivateIpv4 } from '../security/localCa';
import { type DesktopVault } from '../security/vault';

export const DEFAULT_SYNC_PORT = 47821;
export const DEFAULT_CA_WIZARD_PORT = 47822;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB hard streaming limit
const MAX_CLOCK_SKEW_MS = 60_000;
const NONCE_TTL_MS = 120_000;
const NONCE_LRU_MAX = 2000;
const PAIRING_TTL_MS = 120_000;
const PFS_SESSION_TTL_MS = 60_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 10;
const MAX_ENCRYPTED_BACKUPS = 20;

const ALLOWED_ORIGINS = new Set([
  'https://polgabrielli.github.io',
  'app://focus-budget',
  'https://localhost:5173',
  'http://localhost:5173',
  'https://127.0.0.1:5173',
  'http://127.0.0.1:5173',
]);

interface StoredDeviceRecord {
  deviceId: string;
  deviceName: string;
  sasCode: string;
  status: 'pending_confirmation' | 'active';
  pairedAt: string;
  lastSyncAt: string | null;
}

interface ActivePairingSession {
  pairingId: string;
  pairingSecret: string;
  desktopKeyPair: CryptoKeyPair;
  qrPayload: PairingSessionInfo['qrPayload'];
  qrDataUrl: string;
  expiresAt: number;
  consumed: boolean;
  pendingDevice: {
    deviceId: string;
    deviceName: string;
    sasCode: string;
    masterRawB64u: string;
  } | null;
}

interface EphemeralPfsSession {
  sessionId: string;
  deviceId: string;
  reqEncKey: CryptoKey;
  resEncKey: CryptoKey;
  expiresAt: number;
}

interface PendingDestructiveEntry {
  meta: PendingDestructiveSync;
  delta: SyncPayloadDelta;
}

export interface DesktopMergeHookResult {
  status: 'applied' | 'pending_destructive_approval';
  desktopDelta: SyncPayloadDelta;
  serverCursor: string;
  destructiveInfo?: {
    proposedDeletions: number;
    totalLocalRecords: number;
    deletionRatio: number;
  };
}

export type MergeRemoteDeltaHandler = (params: {
  deviceId: string;
  delta: SyncPayloadDelta;
  clientLastSyncAt: string | null;
  allowDestructive?: boolean;
}) => Promise<DesktopMergeHookResult>;

const DEVICES_META_KEY = 'paired_devices_meta_v1';
const DESKTOP_ID_KEY = 'desktop_device_id_v1';

export class LanSyncServer {
  private readonly dataDir: string;
  private readonly backupsDir: string;
  private readonly vault: DesktopVault;
  private readonly tlsBundle: LocalTlsBundle;
  private readonly mergeHandler: MergeRemoteDeltaHandler;
  private readonly onSecurityAlert?: (msg: string) => void;
  private readonly onStateChanged?: () => void;

  private server: https.Server | null = null;
  private caWizardServer: http.Server | null = null;
  private caWizardToken: string | null = null;
  private caWizardExpiresAt: number | null = null;
  private caWizardTimer: ReturnType<typeof setTimeout> | null = null;

  private port: number;
  private readonly desktopId: string;
  private readonly desktopName: string;
  private activePairing: ActivePairingSession | null = null;
  private readonly pfsSessions = new Map<string, EphemeralPfsSession>();
  private readonly seenNonces = new Map<string, number>(); // insertion-ordered LRU
  private readonly authFailures = new Map<string, { count: number; resetAt: number }>();
  private readonly pendingDestructive = new Map<string, PendingDestructiveEntry>();

  constructor(params: {
    dataDir: string;
    vault: DesktopVault;
    tlsBundle: LocalTlsBundle;
    mergeHandler: MergeRemoteDeltaHandler;
    port?: number;
    onSecurityAlert?: (msg: string) => void;
    onStateChanged?: () => void;
  }) {
    this.dataDir = params.dataDir;
    this.backupsDir = path.join(params.dataDir, 'backups');
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.vault = params.vault;
    this.tlsBundle = params.tlsBundle;
    this.mergeHandler = params.mergeHandler;
    this.port = params.port ?? DEFAULT_SYNC_PORT;
    this.onSecurityAlert = params.onSecurityAlert;
    this.onStateChanged = params.onStateChanged;

    const savedId = this.vault.getSecret(DESKTOP_ID_KEY);
    if (savedId) {
      this.desktopId = savedId;
    } else {
      this.desktopId = `win-${crypto.randomUUID()}`;
      this.vault.setSecret(DESKTOP_ID_KEY, this.desktopId);
    }
    this.desktopName = os.hostname() || 'Windows PC';
  }

  getDesktopId(): string {
    return this.desktopId;
  }

  getListeningPort(): number {
    const addr = this.server?.address();
    if (addr && typeof addr === 'object') return addr.port;
    return this.port;
  }

  getLanUrls(): string[] {
    const p = this.getListeningPort();
    const urls: string[] = [];
    for (const ip of this.tlsBundle.sanIps) {
      if (ip !== '127.0.0.1') {
        urls.push(`https://${ip}:${p}`);
      }
    }
    for (const domain of this.tlsBundle.sanDomains) {
      if (domain.endsWith('.local')) {
        urls.push(`https://${domain}:${p}`);
      }
    }
    if (urls.length === 0) {
      urls.push(`https://127.0.0.1:${p}`);
    }
    return urls.slice(0, 4);
  }

  getStatus(): DesktopServerStatus {
    const primaryLanIp = this.tlsBundle.sanIps.find((ip) => ip !== '127.0.0.1') || '127.0.0.1';
    const wizardAddr = this.caWizardServer?.address();
    const wizardPort =
      wizardAddr && typeof wizardAddr === 'object' ? wizardAddr.port : DEFAULT_CA_WIZARD_PORT;

    return {
      running: Boolean(this.server?.listening),
      port: this.getListeningPort(),
      urls: this.getLanUrls(),
      caFingerprint: this.tlsBundle.caFingerprint,
      desktopId: this.desktopId,
      desktopName: this.desktopName,
      caWizardActive: Boolean(this.caWizardServer?.listening && this.caWizardToken),
      caWizardUrl:
        this.caWizardServer?.listening && this.caWizardToken
          ? `http://${primaryLanIp}:${wizardPort}/setup/${this.caWizardToken}`
          : null,
      caWizardExpiresAt: this.caWizardExpiresAt,
    };
  }

  // --- Device Management ---

  private loadDevices(): Record<string, StoredDeviceRecord> {
    const raw = this.vault.getSecret(DEVICES_META_KEY);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Record<string, StoredDeviceRecord>;
    } catch {
      return {};
    }
  }

  private saveDevices(devices: Record<string, StoredDeviceRecord>): void {
    this.vault.setSecret(DEVICES_META_KEY, JSON.stringify(devices));
    this.onStateChanged?.();
  }

  listDevices(): PairedDeviceSummary[] {
    return Object.values(this.loadDevices()).sort((a, b) =>
      b.pairedAt.localeCompare(a.pairedAt)
    );
  }

  revokeDevice(deviceId: string): void {
    const devices = this.loadDevices();
    delete devices[deviceId];
    this.saveDevices(devices);
    this.vault.deleteSecret(`device_master:${deviceId}`);
    for (const [sid, sess] of this.pfsSessions.entries()) {
      if (sess.deviceId === deviceId) this.pfsSessions.delete(sid);
    }
    this.onStateChanged?.();
  }

  // --- QR Pairing Ceremony ---

  async startPairingSession(): Promise<PairingSessionInfo> {
    const pairingId = toBase64Url(randomBytes(12));
    const pairingSecret = toBase64Url(randomBytes(32));
    const desktopKeyPair = await generateEcdhKeyPair();
    const desktopPubKey = await exportEcdhPublicKey(desktopKeyPair.publicKey);
    const expiresAt = Date.now() + PAIRING_TTL_MS;

    const qrPayload = {
      v: 1 as const,
      pairingId,
      desktopId: this.desktopId,
      desktopName: this.desktopName,
      urls: this.getLanUrls(),
      pairingSecret,
      desktopPubKey,
      caFingerprint: this.tlsBundle.caFingerprint,
      expiresAt,
    };

    const qrString = encodePairingQrString(qrPayload);
    const qrDataUrl = await QRCode.toDataURL(qrString, {
      width: 512,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });

    this.activePairing = {
      pairingId,
      pairingSecret,
      desktopKeyPair,
      qrPayload,
      qrDataUrl,
      expiresAt,
      consumed: false,
      pendingDevice: null,
    };

    this.onStateChanged?.();
    return {
      pairingId,
      qrPayload,
      qrDataUrl,
      expiresAt,
      pendingDevice: null,
    };
  }

  getActivePairingInfo(): PairingSessionInfo | null {
    if (!this.activePairing) return null;
    if (Date.now() > this.activePairing.expiresAt && !this.activePairing.pendingDevice) {
      this.activePairing = null;
      return null;
    }
    return {
      pairingId: this.activePairing.pairingId,
      qrPayload: this.activePairing.qrPayload,
      qrDataUrl: this.activePairing.qrDataUrl,
      expiresAt: this.activePairing.expiresAt,
      pendingDevice: this.activePairing.pendingDevice
        ? {
            deviceId: this.activePairing.pendingDevice.deviceId,
            deviceName: this.activePairing.pendingDevice.deviceName,
            sasCode: this.activePairing.pendingDevice.sasCode,
          }
        : null,
    };
  }

  cancelPairingSession(): void {
    this.activePairing = null;
    this.onStateChanged?.();
  }

  /**
   * Explicit SAS confirmation by the user on Desktop:
   * Only NOW is K_master sealed into Windows DPAPI and the device activated for sync.
   */
  confirmPendingDevice(deviceId: string): boolean {
    const pending = this.activePairing?.pendingDevice;
    if (!pending || pending.deviceId !== deviceId) return false;

    this.vault.setSecret(`device_master:${deviceId}`, pending.masterRawB64u);
    const devices = this.loadDevices();
    devices[deviceId] = {
      deviceId: pending.deviceId,
      deviceName: pending.deviceName,
      sasCode: pending.sasCode,
      status: 'active',
      pairedAt: new Date().toISOString(),
      lastSyncAt: null,
    };
    this.saveDevices(devices);
    this.activePairing = null;
    return true;
  }

  // --- Destructive Sync Approval ---

  listPendingDestructiveSyncs(): PendingDestructiveSync[] {
    return Array.from(this.pendingDestructive.values()).map((e) => e.meta);
  }

  async approveDestructiveSync(requestId: string): Promise<boolean> {
    const entry = this.pendingDestructive.get(requestId);
    if (!entry) return false;
    await this.mergeHandler({
      deviceId: entry.meta.deviceId,
      delta: entry.delta,
      clientLastSyncAt: null,
      allowDestructive: true,
    });
    this.pendingDestructive.delete(requestId);
    this.onStateChanged?.();
    return true;
  }

  rejectDestructiveSync(requestId: string): void {
    this.pendingDestructive.delete(requestId);
    this.onStateChanged?.();
  }

  // --- Server Lifecycle ---

  async start(): Promise<void> {
    if (this.server?.listening) return;

    this.server = https.createServer(
      {
        cert: this.tlsBundle.leafCertPem,
        key: this.tlsBundle.leafKeyPem,
        minVersion: 'TLSv1.2',
      },
      (req, res) => {
        void this.handleRequest(req, res);
      }
    );

    this.server.headersTimeout = 10_000;
    this.server.requestTimeout = 30_000;
    this.server.maxConnections = 10;

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.port, '0.0.0.0', () => {
        this.server!.off('error', reject);
        resolve();
      });
    });

    this.onStateChanged?.();
  }

  async stop(): Promise<void> {
    this.stopCaWizard();
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.pfsSessions.clear();
    this.onStateChanged?.();
  }

  // --- Ephemeral 1-Time CA Setup Wizard HTTP Server (:47822) ---

  async startCaWizard(wizardPort = DEFAULT_CA_WIZARD_PORT): Promise<{
    url: string;
    qrDataUrl: string;
    caFingerprint: string;
    expiresAt: number;
  }> {
    this.stopCaWizard();
    const token = toBase64Url(randomBytes(16));
    const expiresAt = Date.now() + 120_000;
    this.caWizardToken = token;
    this.caWizardExpiresAt = expiresAt;

    const certUrlPath = `/ca/${token}/focus-budget-ca.crt`;
    const setupUrlPath = `/setup/${token}`;
    const fingerprint = this.tlsBundle.caFingerprint;

    this.caWizardServer = http.createServer((req, res) => {
      const clientIp = req.socket.remoteAddress || '';
      if (!isPrivateIpv4(clientIp)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      if (req.url === certUrlPath) {
        res.writeHead(200, {
          'Content-Type': 'application/x-x509-ca-cert',
          'Content-Disposition': 'attachment; filename="focus-budget-personal-ca.crt"',
          'Content-Length': this.tlsBundle.caCertDer.length,
          'Cache-Control': 'no-store',
        });
        res.end(this.tlsBundle.caCertDer);
        // Auto-close shortly after single certificate download
        setTimeout(() => this.stopCaWizard(), 3000);
        return;
      }

      if (req.url === setupUrlPath) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Focus Budget · Certificado Local Seguro</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0A0D12; color: #F8FAFC; padding: 24px 16px; line-height: 1.5; }
    .card { max-width: 460px; margin: 0 auto; background: #121721; border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 22px; }
    h1 { font-size: 19px; margin: 0 0 8px; }
    p, li { color: #CBD5E1; font-size: 14px; }
    .fp { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-all; background: #0A0D12; padding: 10px; border-radius: 10px; border: 1px solid rgba(16,185,129,0.35); color: #6EE7B7; margin: 12px 0; }
    .btn { display: block; text-align: center; text-decoration: none; font-weight: 700; font-size: 15px; padding: 14px; border-radius: 12px; background: #10B981; color: #052E16; margin: 16px 0; }
    ol { padding-left: 20px; }
    li { margin-bottom: 10px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Instalar Certificado Personal (1 única vez)</h1>
    <p>Esta Autoridad Certificadora está restringida por <strong>Name Constraints</strong> únicamente a tu red local (.local e IPs privadas).</p>
    <p><strong>Verificá que el Fingerprint SHA-256 coincida con tu PC Windows:</strong></p>
    <div class="fp">${fingerprint}</div>
    <a class="btn" href="${certUrlPath}">1. Descargar Perfil de Certificado</a>
    <ol>
      <li>Tocá <strong>Permitir</strong> cuando iOS indique que se descargó un perfil.</li>
      <li>Abrí <strong>Configuración</strong> &rarr; <strong>Perfil descargado</strong> &rarr; tocá <em>Más detalles</em> para verificar el fingerprint y luego <strong>Instalar</strong>.</li>
      <li>Andá a <strong>Configuración &rarr; General &rarr; Información &rarr; Configuración de certificados</strong> y activá la confianza para <strong>Focus Budget Personal CA</strong>.</li>
    </ol>
  </div>
</body>
</html>`);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve, reject) => {
      this.caWizardServer!.once('error', reject);
      this.caWizardServer!.listen(wizardPort, '0.0.0.0', () => {
        this.caWizardServer!.off('error', reject);
        resolve();
      });
    });

    const primaryLanIp = this.tlsBundle.sanIps.find((ip) => ip !== '127.0.0.1') || '127.0.0.1';
    const actualAddr = this.caWizardServer.address();
    const actualPort = actualAddr && typeof actualAddr === 'object' ? actualAddr.port : wizardPort;
    const url = `http://${primaryLanIp}:${actualPort}${setupUrlPath}`;
    const qrDataUrl = await QRCode.toDataURL(url, {
      width: 400,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });

    this.caWizardTimer = setTimeout(() => this.stopCaWizard(), 120_000);
    this.onStateChanged?.();

    return { url, qrDataUrl, caFingerprint: fingerprint, expiresAt };
  }

  stopCaWizard(): void {
    if (this.caWizardTimer) {
      clearTimeout(this.caWizardTimer);
      this.caWizardTimer = null;
    }
    if (this.caWizardServer) {
      this.caWizardServer.close();
      this.caWizardServer = null;
    }
    this.caWizardToken = null;
    this.caWizardExpiresAt = null;
    this.onStateChanged?.();
  }

  // --- Security Helpers ---

  private isAllowedHostHeader(hostHeader: string | undefined): boolean {
    if (!hostHeader) return false;
    const [hostname, portPart] = hostHeader.toLowerCase().split(':');
    const listeningPort = String(this.getListeningPort());
    if (portPart && portPart !== listeningPort) return false;
    if (this.tlsBundle.sanIps.includes(hostname)) return true;
    if (this.tlsBundle.sanDomains.includes(hostname)) return true;
    return false;
  }

  private isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) return true; // Non-browser clients / tests; browser calls always send Origin
    if (ALLOWED_ORIGINS.has(origin)) return true;
    // Allow local HTTPS dev server on same LAN during testing
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'https:' && (isPrivateIpv4(parsed.hostname) || parsed.hostname.endsWith('.local'))) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  private sendCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
    const origin = req.headers.origin;
    if (origin && this.isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-FB-Device-Id, X-FB-Timestamp, X-FB-Nonce, X-FB-Signature'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-FB-Timestamp, X-FB-Nonce, X-FB-Signature'
    );
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }

  private sendJson(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    extraHeaders?: Record<string, string>
  ): void {
    const body = JSON.stringify(payload);
    this.sendCorsHeaders(req, res);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        res.setHeader(k, v);
      }
    }
    res.writeHead(status);
    res.end(body);
  }

  private isRateLimited(ip: string): boolean {
    const rec = this.authFailures.get(ip);
    if (!rec) return false;
    if (Date.now() > rec.resetAt) {
      this.authFailures.delete(ip);
      return false;
    }
    return rec.count >= RATE_LIMIT_MAX_FAILURES;
  }

  private recordAuthFailure(ip: string): void {
    const now = Date.now();
    const rec = this.authFailures.get(ip);
    if (!rec || now > rec.resetAt) {
      this.authFailures.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      return;
    }
    rec.count += 1;
    if (rec.count === RATE_LIMIT_MAX_FAILURES) {
      this.onSecurityAlert?.(
        `Alerta de seguridad LAN: se bloqueó temporalmente la IP ${ip} tras ${RATE_LIMIT_MAX_FAILURES} intentos fallidos de autenticación.`
      );
    }
  }

  private checkAndStoreNonce(nonce: string): boolean {
    const now = Date.now();
    // Prune expired entries lazily
    for (const [k, exp] of this.seenNonces.entries()) {
      if (exp < now) this.seenNonces.delete(k);
      else break;
    }
    if (this.seenNonces.has(nonce)) return false;

    if (this.seenNonces.size >= NONCE_LRU_MAX) {
      const oldestKey = this.seenNonces.keys().next().value;
      if (oldestKey) this.seenNonces.delete(oldestKey);
    }
    this.seenNonces.set(nonce, now + NONCE_TTL_MS);
    return true;
  }

  private readBodyStrict(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let received = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        received += chunk.length;
        if (received > MAX_BODY_BYTES) {
          aborted = true;
          req.destroy();
          reject(Object.assign(new Error('Payload excede el límite de 5 MB.'), { statusCode: 413 }));
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (!aborted) resolve(Buffer.concat(chunks).toString('utf8'));
      });

      req.on('error', (err) => {
        if (!aborted) reject(err);
      });
    });
  }

  private writeEncryptedPreMergeBackup(deviceId: string, delta: SyncPayloadDelta): void {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(this.backupsDir, `sync_${stamp}_${deviceId.slice(0, 12)}.fbenc`);
      const encrypted = this.vault.encryptAtRest(JSON.stringify(delta));
      fs.writeFileSync(file, encrypted, { mode: 0o600 });

      // Keep only the latest 20 rolling encrypted backups
      const files = fs
        .readdirSync(this.backupsDir)
        .filter((f) => f.endsWith('.fbenc'))
        .sort()
        .reverse();
      for (const old of files.slice(MAX_ENCRYPTED_BACKUPS)) {
        fs.unlinkSync(path.join(this.backupsDir, old));
      }
    } catch {
      // Non-fatal backup write failure
    }
  }

  // --- Main Request Router ---

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const clientIp = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');

    // 1. Private RFC1918 / Loopback IP check
    if (!isPrivateIpv4(clientIp)) {
      this.sendJson(req, res, 403, { error: 'Acceso permitido únicamente desde red local privada.' });
      return;
    }

    // 2. Per-IP Rate Limiter
    if (this.isRateLimited(clientIp)) {
      this.sendJson(req, res, 429, { error: 'Demasiados intentos fallidos. Esperá unos minutos.' });
      return;
    }

    // 3. Strict Host header validation (DNS Rebinding protection)
    if (!this.isAllowedHostHeader(req.headers.host)) {
      this.sendJson(req, res, 403, { error: 'Header Host no autorizado.' });
      return;
    }

    // 4. Strict Origin allowlist
    if (req.headers.origin && !this.isAllowedOrigin(req.headers.origin)) {
      this.sendJson(req, res, 403, { error: 'Origen no autorizado.' });
      return;
    }

    if (req.method === 'OPTIONS') {
      this.sendCorsHeaders(req, res);
      res.writeHead(204);
      res.end();
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/api/v1/health') {
        this.sendJson(req, res, 200, {
          status: 'online',
          app: 'FocusBudgetDesktop',
          serverTime: Date.now(),
          caFingerprint: this.tlsBundle.caFingerprint,
        });
        return;
      }

      if (req.method === 'POST' && urlPath === '/api/v1/pair/complete') {
        await this.handlePairComplete(req, res, clientIp);
        return;
      }

      if (req.method === 'POST' && urlPath === '/api/v1/sync/hello') {
        await this.handleSyncHello(req, res, clientIp);
        return;
      }

      if (req.method === 'POST' && urlPath === '/api/v1/sync/exchange') {
        await this.handleSyncExchange(req, res, clientIp);
        return;
      }

      this.sendJson(req, res, 404, { error: 'Endpoint no encontrado.' });
    } catch (err: unknown) {
      const status =
        typeof err === 'object' && err && 'statusCode' in err
          ? Number((err as { statusCode: number }).statusCode)
          : 400;
      const msg = err instanceof Error ? err.message : 'Solicitud inválida.';
      this.sendJson(req, res, status, { error: msg });
    }
  }

  private async handlePairComplete(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    clientIp: string
  ): Promise<void> {
    const session = this.activePairing;
    if (!session || session.consumed || Date.now() > session.expiresAt) {
      this.recordAuthFailure(clientIp);
      this.sendJson(req, res, 403, {
        error: 'No hay una sesión de vinculación QR activa o el código expiró.',
      });
      return;
    }

    const rawBody = await this.readBodyStrict(req);
    const envelope = JSON.parse(rawBody) as SyncEncryptedEnvelope;

    const { pairReqKey, pairResKey } = await derivePairingKeys(
      session.pairingSecret,
      session.pairingId
    );

    let payload: {
      pairingId: string;
      deviceId: string;
      deviceName: string;
      mobilePubKey: string;
    };
    try {
      payload = await decryptJsonEnvelope({
        envelope,
        aesKey: pairReqKey,
        expectedEndpoint: '/api/v1/pair/complete',
      });
    } catch {
      this.recordAuthFailure(clientIp);
      this.sendJson(req, res, 403, { error: 'Fallo al descifrar solicitud de emparejamiento.' });
      return;
    }

    if (payload.pairingId !== session.pairingId || !payload.deviceId || !payload.mobilePubKey) {
      this.recordAuthFailure(clientIp);
      this.sendJson(req, res, 400, { error: 'Datos de emparejamiento inválidos.' });
      return;
    }

    // Single-use QR: mark consumed immediately before computing response
    session.consumed = true;

    const mobilePubKey = await importEcdhPublicKey(payload.mobilePubKey);
    const derived = await deriveMasterSyncMaterial({
      localPrivateKey: session.desktopKeyPair.privateKey,
      remotePublicKey: mobilePubKey,
      pairingSecretB64u: session.pairingSecret,
      pairingId: session.pairingId,
      exportMasterRaw: true,
    });

    session.pendingDevice = {
      deviceId: payload.deviceId.slice(0, 64),
      deviceName: (payload.deviceName || 'Teléfono').slice(0, 64),
      sasCode: derived.sasCode,
      masterRawB64u: derived.masterRawB64u!,
    };

    // Store device in pending_confirmation until user visually approves the 6-digit SAS on Windows
    const devices = this.loadDevices();
    devices[session.pendingDevice.deviceId] = {
      deviceId: session.pendingDevice.deviceId,
      deviceName: session.pendingDevice.deviceName,
      sasCode: derived.sasCode,
      status: 'pending_confirmation',
      pairedAt: new Date().toISOString(),
      lastSyncAt: null,
    };
    this.saveDevices(devices);

    const resEnvelope = await encryptJsonEnvelope({
      payload: {
        desktopId: this.desktopId,
        desktopName: this.desktopName,
        desktopPubKey: session.qrPayload.desktopPubKey,
        caFingerprint: this.tlsBundle.caFingerprint,
        status: 'pending_confirmation',
      },
      aesKey: pairResKey,
      deviceId: this.desktopId,
      endpoint: '/api/v1/pair/complete',
      nonce: envelope.nonce,
    });

    this.sendJson(req, res, 200, resEnvelope);
  }

  private async authenticateSyncRequest(
    req: http.IncomingMessage,
    urlPath: string,
    rawBody: string,
    clientIp: string
  ): Promise<{
    deviceId: string;
    device: StoredDeviceRecord;
    masterBitsKey: CryptoKey;
    authKey: CryptoKey;
    nonce: string;
  }> {
    const deviceId = String(req.headers['x-fb-device-id'] || '').trim();
    const timestamp = Number(req.headers['x-fb-timestamp'] || '0');
    const nonce = String(req.headers['x-fb-nonce'] || '').trim();
    const signature = String(req.headers['x-fb-signature'] || '').trim();

    if (!deviceId || !timestamp || !nonce || !signature) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(new Error('Faltan encabezados de autenticación.'), { statusCode: 401 });
    }

    const devices = this.loadDevices();
    const device = devices[deviceId];
    if (!device) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(new Error('Dispositivo no vinculado o revocado.'), { statusCode: 403 });
    }

    if (device.status !== 'active') {
      throw Object.assign(
        new Error('Confirmá el código de 6 dígitos en tu PC Windows antes de sincronizar.'),
        { statusCode: 403 }
      );
    }

    if (Math.abs(Date.now() - timestamp) > MAX_CLOCK_SKEW_MS) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(
        new Error('Desfase de reloj mayor a 60 segundos entre tu teléfono y tu PC.'),
        { statusCode: 401 }
      );
    }

    const masterRaw = this.vault.getSecret(`device_master:${deviceId}`);
    if (!masterRaw) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(new Error('Clave de dispositivo revocada.'), { statusCode: 403 });
    }

    const { masterBitsKey, authKey } = await importMasterKeyFromRaw(masterRaw);
    const canonical = buildCanonicalHmacInput({
      method: req.method || 'POST',
      path: urlPath,
      deviceId,
      timestamp,
      nonce,
      bodyDigestB64u: await sha256Base64Url(rawBody),
    });

    const valid = await verifyHmac(authKey, canonical, signature);
    if (!valid) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(new Error('Firma HMAC inválida.'), { statusCode: 401 });
    }

    // ONLY record nonce AFTER authentication succeeds (prevents unauthenticated LRU eviction)
    if (!this.checkAndStoreNonce(nonce)) {
      this.recordAuthFailure(clientIp);
      throw Object.assign(new Error('Solicitud duplicada detectada (anti-replay).'), {
        statusCode: 409,
      });
    }

    return { deviceId, device, masterBitsKey, authKey, nonce };
  }

  private async handleSyncHello(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    clientIp: string
  ): Promise<void> {
    const rawBody = await this.readBodyStrict(req);
    const auth = await this.authenticateSyncRequest(req, '/api/v1/sync/hello', rawBody, clientIp);

    const parsed = JSON.parse(rawBody) as { clientEphemeralPub?: string };
    if (!parsed.clientEphemeralPub) {
      this.sendJson(req, res, 400, { error: 'Falta clave pública efímera ECDH.' });
      return;
    }

    const clientEphPub = await importEcdhPublicKey(parsed.clientEphemeralPub);
    const serverEphPair = await generateEcdhKeyPair();
    const serverEphemeralPub = await exportEcdhPublicKey(serverEphPair.publicKey);
    const serverNonce = toBase64Url(randomBytes(16));
    const sessionId = crypto.randomUUID();

    const { reqEncKey, resEncKey } = await derivePfsSessionKeys({
      masterBitsKey: auth.masterBitsKey,
      localEphemeralPrivateKey: serverEphPair.privateKey,
      remoteEphemeralPublicKey: clientEphPub,
      clientNonce: auth.nonce,
      serverNonce,
    });

    // Prune expired PFS sessions
    const now = Date.now();
    for (const [sid, s] of this.pfsSessions.entries()) {
      if (s.expiresAt < now) this.pfsSessions.delete(sid);
    }

    this.pfsSessions.set(sessionId, {
      sessionId,
      deviceId: auth.deviceId,
      reqEncKey,
      resEncKey,
      expiresAt: now + PFS_SESSION_TTL_MS,
    });

    const replyObj = { sessionId, serverEphemeralPub, serverNonce };
    const replyBody = JSON.stringify(replyObj);
    const replyTs = Date.now();
    const replyNonce = toBase64Url(randomBytes(16));
    const replySig = await signHmac(
      auth.authKey,
      buildCanonicalHmacInput({
        method: 'RESPONSE',
        path: '/api/v1/sync/hello',
        deviceId: this.desktopId,
        timestamp: replyTs,
        nonce: replyNonce,
        bodyDigestB64u: await sha256Base64Url(replyBody),
      })
    );

    this.sendJson(req, res, 200, replyObj, {
      'X-FB-Timestamp': String(replyTs),
      'X-FB-Nonce': replyNonce,
      'X-FB-Signature': replySig,
    });
  }

  private async handleSyncExchange(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    clientIp: string
  ): Promise<void> {
    const rawBody = await this.readBodyStrict(req);
    const auth = await this.authenticateSyncRequest(
      req,
      '/api/v1/sync/exchange',
      rawBody,
      clientIp
    );

    const envelope = JSON.parse(rawBody) as SyncEncryptedEnvelope;
    const sessionId = envelope.sessionId || '';
    const pfs = this.pfsSessions.get(sessionId);

    if (!pfs || pfs.deviceId !== auth.deviceId || Date.now() > pfs.expiresAt) {
      this.pfsSessions.delete(sessionId);
      this.sendJson(req, res, 401, { error: 'Sesión efímera PFS inválida o expirada.' });
      return;
    }

    // Single-use PFS session: remove immediately from RAM
    this.pfsSessions.delete(sessionId);

    const payload = await decryptJsonEnvelope<{
      delta: SyncPayloadDelta;
      clientLastSyncAt: string | null;
    }>({
      envelope,
      aesKey: pfs.reqEncKey,
      expectedDeviceId: auth.deviceId,
      expectedSessionId: sessionId,
      expectedEndpoint: '/api/v1/sync/exchange',
      expectedNonce: auth.nonce,
    });

    // Always persist encrypted pre-merge rolling backup
    this.writeEncryptedPreMergeBackup(auth.deviceId, payload.delta);

    const mergeResult = await this.mergeHandler({
      deviceId: auth.deviceId,
      delta: payload.delta,
      clientLastSyncAt: payload.clientLastSyncAt,
      allowDestructive: false,
    });

    if (mergeResult.status === 'pending_destructive_approval' && mergeResult.destructiveInfo) {
      const requestId = crypto.randomUUID();
      this.pendingDestructive.set(requestId, {
        meta: {
          requestId,
          deviceId: auth.deviceId,
          deviceName: auth.device.deviceName,
          proposedDeletions: mergeResult.destructiveInfo.proposedDeletions,
          totalLocalRecords: mergeResult.destructiveInfo.totalLocalRecords,
          deletionRatio: mergeResult.destructiveInfo.deletionRatio,
          receivedAt: new Date().toISOString(),
        },
        delta: payload.delta,
      });
      this.onSecurityAlert?.(
        `Protección anti-borrado: ${auth.device.deviceName} solicitó eliminar ${mergeResult.destructiveInfo.proposedDeletions} registros. Revisá y aprobá en Focus Budget Desktop.`
      );
      this.onStateChanged?.();
    } else {
      const devices = this.loadDevices();
      if (devices[auth.deviceId]) {
        devices[auth.deviceId].lastSyncAt = mergeResult.serverCursor;
        this.saveDevices(devices);
      }
    }

    const resEnvelope = await encryptJsonEnvelope({
      payload: {
        delta: mergeResult.desktopDelta,
        serverCursor: mergeResult.serverCursor,
        desktopStatus: mergeResult.status,
      },
      aesKey: pfs.resEncKey,
      deviceId: this.desktopId,
      sessionId,
      endpoint: '/api/v1/sync/exchange',
      nonce: auth.nonce,
    });

    this.sendJson(req, res, 200, resEnvelope);
  }
}
