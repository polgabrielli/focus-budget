// @vitest-environment node
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  randomBytes,
  sha256Base64Url,
  signHmac,
  toBase64Url,
} from '../../src/services/syncCryptoService';
import { type SyncEncryptedEnvelope, type SyncPayloadDelta } from '../../src/types';
import { ensureLocalTlsBundle } from '../security/localCa';
import { DesktopVault, createTestSafeStorage } from '../security/vault';
import { LanSyncServer } from '../sync/lanSyncServer';

function httpsRequest(params: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  ca: string;
  headers?: Record<string, string>;
  body?: string;
  skipHostnameCheck?: boolean;
}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: params.port,
        path: params.path,
        method: params.method,
        ca: params.ca,
        ...(params.skipHostnameCheck ? { checkServerIdentity: () => undefined } : {}),
        headers: {
          Host: `127.0.0.1:${params.port}`,
          ...(params.headers || {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (params.body) req.write(params.body);
    req.end();
  });
}

describe('Desktop Security: Vault + Name-Constrained CA + Hardened LanSyncServer', () => {
  let tmpDir: string;
  let vault: DesktopVault;
  let server: LanSyncServer;
  let caPem: string;

  const emptyDelta = (deviceId: string): SyncPayloadDelta => ({
    schemaVersion: 4,
    deviceId,
    generatedAt: new Date().toISOString(),
    since: null,
    transactions: [],
    categories: [],
    commitments: [],
    reminders: [],
    monthBalances: [],
  });

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-desktop-test-'));
    vault = new DesktopVault(tmpDir, createTestSafeStorage());
    const tlsBundle = ensureLocalTlsBundle(tmpDir, vault, ['192.168.1.50']);
    caPem = tlsBundle.caCertPem;

    server = new LanSyncServer({
      dataDir: tmpDir,
      vault,
      tlsBundle,
      port: 0, // Ephemeral test port
      mergeHandler: async ({ delta }) => ({
        status: 'applied',
        desktopDelta: emptyDelta('win-desktop'),
        serverCursor: delta.generatedAt,
      }),
    });
    await server.start();
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates a Root CA with critical X.509 Name Constraints and preserves CA across DHCP IP changes', () => {
    const bundle1 = ensureLocalTlsBundle(tmpDir, vault, ['192.168.1.50']);
    const caCert = forge.pki.certificateFromPem(bundle1.caCertPem);

    const ncExt = caCert.extensions.find((e) => e.id === '2.5.29.30');
    expect(ncExt).toBeDefined();
    expect(ncExt?.critical).toBe(true);

    // Simulate DHCP IP change: Root CA fingerprint MUST remain identical while leaf cert rotates
    const bundle2 = ensureLocalTlsBundle(tmpDir, vault, ['192.168.1.99']);
    expect(bundle2.caFingerprint).toBe(bundle1.caFingerprint);
    expect(bundle2.leafCertPem).not.toBe(bundle1.leafCertPem);
    expect(bundle2.sanIps).toContain('192.168.1.99');
  });

  it('encrypts data at rest and verifies PIN using PBKDF2-SHA256', () => {
    const encrypted = vault.encryptAtRest('{"secretAmount":99999}');
    expect(encrypted.toString('utf8')).not.toContain('99999');
    expect(vault.decryptAtRest(encrypted)).toBe('{"secretAmount":99999}');

    expect(vault.hasPin()).toBe(false);
    vault.setPin('482910');
    expect(vault.hasPin()).toBe(true);
    expect(vault.verifyPin('482910')).toBe(true);
    expect(vault.verifyPin('000000')).toBe(false);
  });

  it('blocks DNS Rebinding (invalid Host header) and unauthorized CORS Origins', async () => {
    const port = server.getListeningPort();

    const badHost = await httpsRequest({
      port,
      method: 'GET',
      path: '/api/v1/health',
      ca: caPem,
      headers: { Host: 'evil.attacker.com:47821' },
      skipHostnameCheck: true,
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await httpsRequest({
      port,
      method: 'GET',
      path: '/api/v1/health',
      ca: caPem,
      headers: { Origin: 'https://evil.attacker.com' },
    });
    expect(badOrigin.status).toBe(403);

    const allowedOrigin = await httpsRequest({
      port,
      method: 'GET',
      path: '/api/v1/health',
      ca: caPem,
      headers: { Origin: 'https://polgabrielli.github.io' },
    });
    expect(allowedOrigin.status).toBe(200);
    expect(allowedOrigin.headers['access-control-allow-origin']).toBe(
      'https://polgabrielli.github.io'
    );
  });

  it('enforces single-use QR, mandatory SAS confirmation, PFS sync, and anti-replay protection', async () => {
    const port = server.getListeningPort();
    const pairing = await server.startPairingSession();
    const qr = pairing.qrPayload;

    // Mobile completes pairing
    const mobilePair = await generateEcdhKeyPair();
    const mobilePubB64u = await exportEcdhPublicKey(mobilePair.publicKey);
    const desktopPubKey = await importEcdhPublicKey(qr.desktopPubKey);
    const { pairReqKey, pairResKey } = await derivePairingKeys(qr.pairingSecret, qr.pairingId);
    const mobileMaster = await deriveMasterSyncMaterial({
      localPrivateKey: mobilePair.privateKey,
      remotePublicKey: desktopPubKey,
      pairingSecretB64u: qr.pairingSecret,
      pairingId: qr.pairingId,
      exportMasterRaw: false,
    });

    const pairReqEnv = await encryptJsonEnvelope({
      payload: {
        pairingId: qr.pairingId,
        deviceId: 'iphone-11-test',
        deviceName: 'iPhone 11',
        mobilePubKey: mobilePubB64u,
      },
      aesKey: pairReqKey,
      deviceId: 'iphone-11-test',
      endpoint: '/api/v1/pair/complete',
    });

    const pairRes = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/pair/complete',
      ca: caPem,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pairReqEnv),
    });
    expect(pairRes.status).toBe(200);

    const decryptedAck = await decryptJsonEnvelope<{
      status: string;
      desktopId: string;
      desktopPubKey?: string;
      caFingerprint?: string;
    }>({
      envelope: JSON.parse(pairRes.text) as SyncEncryptedEnvelope,
      aesKey: pairResKey,
      expectedEndpoint: '/api/v1/pair/complete',
      expectedNonce: pairReqEnv.nonce,
    });
    expect(decryptedAck.status).toBe('pending_confirmation');
    expect(decryptedAck.desktopPubKey).toBe(qr.desktopPubKey);
    expect(decryptedAck.caFingerprint).toBe(qr.caFingerprint);

    // Reusing the same QR MUST fail (single-use)
    const reuseRes = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/pair/complete',
      ca: caPem,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pairReqEnv),
    });
    expect(reuseRes.status).toBe(403);

    // Sync MUST be blocked BEFORE user confirms 6-digit SAS on Desktop
    const ephClient = await generateEcdhKeyPair();
    const helloBody = JSON.stringify({
      clientEphemeralPub: await exportEcdhPublicKey(ephClient.publicKey),
    });
    const ts1 = Date.now();
    const nonce1 = toBase64Url(randomBytes(16));
    const sig1 = await signHmac(
      mobileMaster.authKey,
      buildCanonicalHmacInput({
        method: 'POST',
        path: '/api/v1/sync/hello',
        deviceId: 'iphone-11-test',
        timestamp: ts1,
        nonce: nonce1,
        bodyDigestB64u: await sha256Base64Url(helloBody),
      })
    );

    const blockedBeforeSas = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/sync/hello',
      ca: caPem,
      headers: {
        'Content-Type': 'application/json',
        'X-FB-Device-Id': 'iphone-11-test',
        'X-FB-Timestamp': String(ts1),
        'X-FB-Nonce': nonce1,
        'X-FB-Signature': sig1,
      },
      body: helloBody,
    });
    expect(blockedBeforeSas.status).toBe(403);

    // Verify SAS matches identically on Desktop and confirm device
    const activePairing = server.getActivePairingInfo();
    expect(activePairing?.pendingDevice?.sasCode).toBe(mobileMaster.sasCode);
    expect(server.confirmPendingDevice('iphone-11-test')).toBe(true);

    // Now /sync/hello succeeds
    const helloOk = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/sync/hello',
      ca: caPem,
      headers: {
        'Content-Type': 'application/json',
        'X-FB-Device-Id': 'iphone-11-test',
        'X-FB-Timestamp': String(ts1),
        'X-FB-Nonce': nonce1,
        'X-FB-Signature': sig1,
      },
      body: helloBody,
    });
    expect(helloOk.status).toBe(200);

    // Replaying exact same signed request MUST fail with 409 Replay Detected
    const replayAttempt = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/sync/hello',
      ca: caPem,
      headers: {
        'Content-Type': 'application/json',
        'X-FB-Device-Id': 'iphone-11-test',
        'X-FB-Timestamp': String(ts1),
        'X-FB-Nonce': nonce1,
        'X-FB-Signature': sig1,
      },
      body: helloBody,
    });
    expect(replayAttempt.status).toBe(409);

    // Complete /sync/exchange with PFS session key
    const helloData = JSON.parse(helloOk.text) as {
      sessionId: string;
      serverEphemeralPub: string;
      serverNonce: string;
    };
    const { reqEncKey, resEncKey } = await derivePfsSessionKeys({
      masterBitsKey: mobileMaster.masterBitsKey,
      localEphemeralPrivateKey: ephClient.privateKey,
      remoteEphemeralPublicKey: await importEcdhPublicKey(helloData.serverEphemeralPub),
      clientNonce: nonce1,
      serverNonce: helloData.serverNonce,
    });

    const exTs = Date.now();
    const exNonce = toBase64Url(randomBytes(16));
    const exEnv = await encryptJsonEnvelope({
      payload: { delta: emptyDelta('iphone-11-test'), clientLastSyncAt: null },
      aesKey: reqEncKey,
      deviceId: 'iphone-11-test',
      sessionId: helloData.sessionId,
      endpoint: '/api/v1/sync/exchange',
      timestamp: exTs,
      nonce: exNonce,
    });
    const exBody = JSON.stringify(exEnv);
    const exSig = await signHmac(
      mobileMaster.authKey,
      buildCanonicalHmacInput({
        method: 'POST',
        path: '/api/v1/sync/exchange',
        deviceId: 'iphone-11-test',
        timestamp: exTs,
        nonce: exNonce,
        bodyDigestB64u: await sha256Base64Url(exBody),
      })
    );

    const exRes = await httpsRequest({
      port,
      method: 'POST',
      path: '/api/v1/sync/exchange',
      ca: caPem,
      headers: {
        'Content-Type': 'application/json',
        'X-FB-Device-Id': 'iphone-11-test',
        'X-FB-Timestamp': String(exTs),
        'X-FB-Nonce': exNonce,
        'X-FB-Signature': exSig,
      },
      body: exBody,
    });
    expect(exRes.status).toBe(200);

    const replyDecrypted = await decryptJsonEnvelope<{ desktopStatus: string }>({
      envelope: JSON.parse(exRes.text) as SyncEncryptedEnvelope,
      aesKey: resEncKey,
      expectedDeviceId: server.getDesktopId(),
      expectedSessionId: helloData.sessionId,
      expectedEndpoint: '/api/v1/sync/exchange',
      expectedNonce: exNonce,
    });
    expect(replyDecrypted.desktopStatus).toBe('applied');

    // Verify encrypted pre-merge rolling backup was written to disk
    const backups = fs.readdirSync(path.join(tmpDir, 'backups')).filter((f) => f.endsWith('.fbenc'));
    expect(backups.length).toBeGreaterThanOrEqual(1);
  });
});
