import { db } from '../db/db';
import {
  type PairingQrPayload,
  type SyncEncryptedEnvelope,
  type SyncMergeStats,
  type SyncPayloadDelta,
  type SyncPeerRecord,
} from '../types';
import {
  buildCanonicalHmacInput,
  decryptJsonEnvelope,
  deriveMasterSyncMaterial,
  derivePairingKeys,
  derivePfsSessionKeys,
  encryptJsonEnvelope,
  exportEcdhPublicKey,
  generateEcdhKeyPair,
  importEcdhPublicKey,
  isAllowedLanHttpsUrl,
  parsePairingQrString,
  randomBytes,
  sha256Base64Url,
  signHmac,
  toBase64Url,
  verifyHmac,
} from './syncCryptoService';
import { applyRemoteDelta, extractDeltaSince } from './syncMergeService';

const DEVICE_ID_META_KEY = 'local_device_id';
const CLOCK_SKEW_WARNING_MS = 30_000;

export interface PairingCompleteResult {
  peer: SyncPeerRecord;
  sasCode: string;
  desktopName: string;
}

export interface LanSyncRunResult {
  peer: SyncPeerRecord;
  appliedStats: SyncMergeStats;
  sentCounts: {
    transactions: number;
    reminders: number;
    commitments: number;
  };
  clockSkewMs: number;
  desktopStatus: 'applied' | 'pending_destructive_approval';
}

export async function getOrCreateLocalDeviceId(): Promise<string> {
  const existing = await db.syncMeta.get(DEVICE_ID_META_KEY);
  if (existing?.value) return existing.value;

  const newId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `mob-${crypto.randomUUID()}`
      : `mob-${toBase64Url(randomBytes(12))}`;

  await db.syncMeta.put({
    key: DEVICE_ID_META_KEY,
    value: newId,
    updatedAt: new Date().toISOString(),
  });
  return newId;
}

function detectFriendlyDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Focus Budget Mobile';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  return 'Navegador Móvil';
}

/**
 * Probes candidate HTTPS LAN URLs (IP and .local mDNS) and returns the first healthy origin
 * along with measured clock skew against the Desktop server.
 */
async function resolveReachableDesktopUrl(
  urls: string[]
): Promise<{ origin: string; clockSkewMs: number }> {
  const validUrls = urls.filter(isAllowedLanHttpsUrl);
  if (validUrls.length === 0) {
    throw new Error('No hay direcciones HTTPS locales válidas para conectar con tu PC.');
  }

  let lastError: unknown = null;
  for (const rawUrl of validUrls) {
    const origin = new URL(rawUrl).origin;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const t0 = Date.now();
      const res = await fetch(`${origin}/api/v1/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const body = (await res.json()) as { serverTime?: number };
      const t1 = Date.now();
      const midpoint = Math.round((t0 + t1) / 2);
      const clockSkewMs =
        typeof body.serverTime === 'number' ? Math.abs(body.serverTime - midpoint) : 0;
      return { origin, clockSkewMs };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : '';
  if (/abort/i.test(msg)) {
    throw new Error(
      'No se pudo encontrar tu PC en el Wi-Fi local. Verificá que Focus Budget Desktop esté abierto y ambos dispositivos estén en la misma red.'
    );
  }
  throw new Error(
    'No se pudo establecer conexión HTTPS con tu PC. Si es la primera vez en este iPhone, instalá primero el certificado personal desde el asistente de la PC.'
  );
}

/**
 * Completes QR pairing with Desktop using ECDH P-256 + HKDF-SHA256 + directional pairing keys.
 * Persists only non-extractable CryptoKeys in IndexedDB (`syncPeers`).
 */
export async function completeQrPairing(rawQrInput: string): Promise<PairingCompleteResult> {
  const qr: PairingQrPayload = parsePairingQrString(rawQrInput);
  const { origin } = await resolveReachableDesktopUrl(qr.urls);

  const localDeviceId = await getOrCreateLocalDeviceId();
  const deviceName = detectFriendlyDeviceName();

  const mobileKeyPair = await generateEcdhKeyPair();
  const mobilePubKeyB64u = await exportEcdhPublicKey(mobileKeyPair.publicKey);

  const { pairReqKey, pairResKey } = await derivePairingKeys(qr.pairingSecret, qr.pairingId);

  const reqEnvelope = await encryptJsonEnvelope({
    payload: {
      pairingId: qr.pairingId,
      deviceId: localDeviceId,
      deviceName,
      mobilePubKey: mobilePubKeyB64u,
    },
    aesKey: pairReqKey,
    deviceId: localDeviceId,
    endpoint: '/api/v1/pair/complete',
  });

  const res = await fetch(`${origin}/api/v1/pair/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(reqEnvelope),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(errBody.error || `Error de emparejamiento (HTTP ${res.status}).`);
  }

  const resEnvelope = (await res.json()) as SyncEncryptedEnvelope;
  const ack = await decryptJsonEnvelope<{
    desktopId: string;
    desktopName: string;
    desktopPubKey?: string;
    caFingerprint?: string;
    status: string;
  }>({
    envelope: resEnvelope,
    aesKey: pairResKey,
    expectedEndpoint: '/api/v1/pair/complete',
    expectedNonce: reqEnvelope.nonce,
  });

  if (qr.desktopId && ack.desktopId !== qr.desktopId) {
    throw new Error('La identidad de la PC no coincide con el código QR.');
  }

  const effectiveDesktopPubKey = qr.desktopPubKey || ack.desktopPubKey;
  if (!effectiveDesktopPubKey) {
    throw new Error('La PC no devolvió su clave pública ECDH. Actualizá Focus Budget Desktop.');
  }

  const desktopPubKey = await importEcdhPublicKey(effectiveDesktopPubKey);
  const masterMaterial = await deriveMasterSyncMaterial({
    localPrivateKey: mobileKeyPair.privateKey,
    remotePublicKey: desktopPubKey,
    pairingSecretB64u: qr.pairingSecret,
    pairingId: qr.pairingId,
    exportMasterRaw: false,
  });

  const peer: SyncPeerRecord = {
    deviceId: ack.desktopId || qr.desktopId,
    deviceName: ack.desktopName || qr.desktopName || 'Windows PC',
    urls: qr.urls,
    caFingerprint: ack.caFingerprint || qr.caFingerprint,
    sasCode: masterMaterial.sasCode,
    pairedAt: new Date().toISOString(),
    lastSyncAt: null,
    authKey: masterMaterial.authKey,
    masterBitsKey: masterMaterial.masterBitsKey,
  };

  await db.syncPeers.put(peer);

  return {
    peer,
    sasCode: masterMaterial.sasCode,
    desktopName: peer.deviceName,
  };
}

/**
 * Executes a full Perfect Forward Secrecy (PFS) bidirectional sync with a paired Desktop PC:
 * 1. POST /api/v1/sync/hello -> ephemeral ECDH P-256 handshake authenticated with HMAC
 * 2. POST /api/v1/sync/exchange -> AES-256-GCM delta exchange & atomic LWW merge on both peers
 */
export async function syncWithDesktopPeer(
  desktopDeviceId: string,
  options: { fullResync?: boolean } = {}
): Promise<LanSyncRunResult> {
  const peer = await db.syncPeers.get(desktopDeviceId);
  if (!peer || !peer.authKey || !peer.masterBitsKey) {
    throw new Error('Dispositivo de escritorio no vinculado o clave faltante. Volvé a escanear el QR.');
  }

  const { origin, clockSkewMs } = await resolveReachableDesktopUrl(peer.urls);
  if (clockSkewMs > CLOCK_SKEW_WARNING_MS) {
    throw new Error(
      `El reloj de tu teléfono y tu PC difieren en ${Math.round(clockSkewMs / 1000)}s. Sincronizá la hora automática en Windows antes de continuar.`
    );
  }

  const localDeviceId = await getOrCreateLocalDeviceId();

  // Step 1: PFS Hello
  const clientEphemeral = await generateEcdhKeyPair();
  const clientEphemeralPub = await exportEcdhPublicKey(clientEphemeral.publicKey);
  const helloTimestamp = Date.now();
  const clientNonce = toBase64Url(randomBytes(16));
  const helloBody = JSON.stringify({
    clientEphemeralPub,
  });
  const helloDigest = await sha256Base64Url(helloBody);
  const helloCanonical = buildCanonicalHmacInput({
    method: 'POST',
    path: '/api/v1/sync/hello',
    deviceId: localDeviceId,
    timestamp: helloTimestamp,
    nonce: clientNonce,
    bodyDigestB64u: helloDigest,
  });
  const helloSig = await signHmac(peer.authKey, helloCanonical);

  const helloRes = await fetch(`${origin}/api/v1/sync/hello`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-FB-Device-Id': localDeviceId,
      'X-FB-Timestamp': String(helloTimestamp),
      'X-FB-Nonce': clientNonce,
      'X-FB-Signature': helloSig,
    },
    body: helloBody,
  });

  if (!helloRes.ok) {
    const errBody = await helloRes.json().catch(() => ({ error: `HTTP ${helloRes.status}` }));
    throw new Error(errBody.error || `No se pudo iniciar sesión segura (HTTP ${helloRes.status}).`);
  }

  const helloReplyText = await helloRes.text();
  const serverSig = helloRes.headers.get('X-FB-Signature') || '';
  const serverReplyTs = Number(helloRes.headers.get('X-FB-Timestamp') || '0');
  const serverReplyNonce = helloRes.headers.get('X-FB-Nonce') || '';
  const serverReplyCanonical = buildCanonicalHmacInput({
    method: 'RESPONSE',
    path: '/api/v1/sync/hello',
    deviceId: peer.deviceId,
    timestamp: serverReplyTs,
    nonce: serverReplyNonce,
    bodyDigestB64u: await sha256Base64Url(helloReplyText),
  });
  const validServerSig = await verifyHmac(peer.authKey, serverReplyCanonical, serverSig);
  if (!validServerSig) {
    throw new Error('Firma de autenticación de la PC inválida. Sincronización abortada.');
  }

  const helloReply = JSON.parse(helloReplyText) as {
    sessionId: string;
    serverEphemeralPub: string;
    serverNonce: string;
  };

  const serverEphemeralPubKey = await importEcdhPublicKey(helloReply.serverEphemeralPub);
  const { reqEncKey, resEncKey } = await derivePfsSessionKeys({
    masterBitsKey: peer.masterBitsKey,
    localEphemeralPrivateKey: clientEphemeral.privateKey,
    remoteEphemeralPublicKey: serverEphemeralPubKey,
    clientNonce,
    serverNonce: helloReply.serverNonce,
  });

  // Step 2: Encrypted Delta Exchange
  const sinceCursor = options.fullResync ? null : peer.lastSyncAt;
  const localDelta = await extractDeltaSince(localDeviceId, sinceCursor);
  const exchangeTimestamp = Date.now();
  const exchangeNonce = toBase64Url(randomBytes(16));

  const reqEnvelope = await encryptJsonEnvelope({
    payload: {
      delta: localDelta,
      clientLastSyncAt: sinceCursor,
    },
    aesKey: reqEncKey,
    deviceId: localDeviceId,
    sessionId: helloReply.sessionId,
    endpoint: '/api/v1/sync/exchange',
    timestamp: exchangeTimestamp,
    nonce: exchangeNonce,
  });

  const exchangeBody = JSON.stringify(reqEnvelope);
  const exchangeCanonical = buildCanonicalHmacInput({
    method: 'POST',
    path: '/api/v1/sync/exchange',
    deviceId: localDeviceId,
    timestamp: exchangeTimestamp,
    nonce: exchangeNonce,
    bodyDigestB64u: await sha256Base64Url(exchangeBody),
  });
  const exchangeSig = await signHmac(peer.authKey, exchangeCanonical);

  const exchangeRes = await fetch(`${origin}/api/v1/sync/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-FB-Device-Id': localDeviceId,
      'X-FB-Timestamp': String(exchangeTimestamp),
      'X-FB-Nonce': exchangeNonce,
      'X-FB-Signature': exchangeSig,
    },
    body: exchangeBody,
  });

  if (!exchangeRes.ok) {
    const errBody = await exchangeRes.json().catch(() => ({ error: `HTTP ${exchangeRes.status}` }));
    throw new Error(errBody.error || `Error al sincronizar datos (HTTP ${exchangeRes.status}).`);
  }

  const resEnvelope = (await exchangeRes.json()) as SyncEncryptedEnvelope;
  const decryptedReply = await decryptJsonEnvelope<{
    delta: SyncPayloadDelta;
    serverCursor: string;
    desktopStatus: 'applied' | 'pending_destructive_approval';
  }>({
    envelope: resEnvelope,
    aesKey: resEncKey,
    expectedDeviceId: peer.deviceId,
    expectedSessionId: helloReply.sessionId,
    expectedEndpoint: '/api/v1/sync/exchange',
    expectedNonce: exchangeNonce,
  });

  const mergeResult = await applyRemoteDelta(decryptedReply.delta, { allowDestructive: false });
  if (!mergeResult.applied && mergeResult.destructiveGuard.triggered) {
    throw new Error(
      `Protección anti-borrado activada: tu PC intentó eliminar ${mergeResult.destructiveGuard.proposedDeletions} registros. Revisá tus datos antes de forzar una sincronización completa.`
    );
  }

  const updatedPeer: SyncPeerRecord = {
    ...peer,
    lastSyncAt: decryptedReply.serverCursor || new Date().toISOString(),
  };
  await db.syncPeers.put(updatedPeer);

  return {
    peer: updatedPeer,
    appliedStats: mergeResult.stats,
    sentCounts: {
      transactions: localDelta.transactions.length,
      reminders: localDelta.reminders.length,
      commitments: localDelta.commitments.length,
    },
    clockSkewMs,
    desktopStatus: decryptedReply.desktopStatus,
  };
}

export async function listPairedDesktopPeers(): Promise<SyncPeerRecord[]> {
  return db.syncPeers.toArray();
}

export async function removePairedDesktopPeer(desktopDeviceId: string): Promise<void> {
  await db.syncPeers.delete(desktopDeviceId);
}
