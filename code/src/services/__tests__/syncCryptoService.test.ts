import { describe, expect, it } from 'vitest';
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
  isAllowedLanHttpsUrl,
  parsePairingQrString,
  randomBytes,
  sha256Base64Url,
  signHmac,
  toBase64Url,
  verifyHmac,
} from '../syncCryptoService';

describe('syncCryptoService (E2EE + PFS + QR validation)', () => {
  it('derives identical master keys, HMAC auth keys, and 6-digit SAS on both peers', async () => {
    const desktopPair = await generateEcdhKeyPair();
    const mobilePair = await generateEcdhKeyPair();
    const desktopPub = await importEcdhPublicKey(await exportEcdhPublicKey(desktopPair.publicKey));
    const mobilePub = await importEcdhPublicKey(await exportEcdhPublicKey(mobilePair.publicKey));

    const pairingSecret = toBase64Url(randomBytes(32));
    const pairingId = 'pair-session-001';

    const desktopMat = await deriveMasterSyncMaterial({
      localPrivateKey: desktopPair.privateKey,
      remotePublicKey: mobilePub,
      pairingSecretB64u: pairingSecret,
      pairingId,
      exportMasterRaw: true,
    });

    const mobileMat = await deriveMasterSyncMaterial({
      localPrivateKey: mobilePair.privateKey,
      remotePublicKey: desktopPub,
      pairingSecretB64u: pairingSecret,
      pairingId,
      exportMasterRaw: false,
    });

    expect(desktopMat.sasCode).toMatch(/^\d{3} \d{3}$/);
    expect(desktopMat.sasCode).toBe(mobileMat.sasCode);
    expect(desktopMat.masterRawB64u).toBeDefined();
    expect(mobileMat.masterRawB64u).toBeUndefined();
    expect(mobileMat.masterBitsKey.extractable).toBe(false);
    expect(mobileMat.authKey.extractable).toBe(false);

    // Re-imported raw master key on desktop produces identical HMAC verification
    const desktopReloaded = await importMasterKeyFromRaw(desktopMat.masterRawB64u!);
    const canonical = buildCanonicalHmacInput({
      method: 'POST',
      path: '/api/v1/sync/hello',
      deviceId: 'iphone-11',
      timestamp: 1765234567890,
      nonce: 'nonce-abc',
      bodyDigestB64u: await sha256Base64Url('{"test":true}'),
    });

    const sig = await signHmac(mobileMat.authKey, canonical);
    expect(await verifyHmac(desktopReloaded.authKey, canonical, sig)).toBe(true);
    expect(await verifyHmac(desktopReloaded.authKey, canonical + 'x', sig)).toBe(false);
  });

  it('enforces directional key separation during QR pairing', async () => {
    const secret = toBase64Url(randomBytes(32));
    const { pairReqKey, pairResKey } = await derivePairingKeys(secret, 'pair-xyz');

    const env = await encryptJsonEnvelope({
      payload: { hello: 'desktop' },
      aesKey: pairReqKey,
      deviceId: 'iphone-11',
      endpoint: '/api/v1/pair/complete',
    });

    const decrypted = await decryptJsonEnvelope<{ hello: string }>({
      envelope: env,
      aesKey: pairReqKey,
      expectedEndpoint: '/api/v1/pair/complete',
    });
    expect(decrypted.hello).toBe('desktop');

    // Response key MUST NOT decrypt request payload
    await expect(
      decryptJsonEnvelope({
        envelope: env,
        aesKey: pairResKey,
        expectedEndpoint: '/api/v1/pair/complete',
      })
    ).rejects.toThrow();
  });

  it('provides Perfect Forward Secrecy session encryption and rejects any 1-bit tamper', async () => {
    const masterRaw = toBase64Url(randomBytes(32));
    const { masterBitsKey } = await importMasterKeyFromRaw(masterRaw);

    const ephClient = await generateEcdhKeyPair();
    const ephServer = await generateEcdhKeyPair();
    const clientNonce = toBase64Url(randomBytes(16));
    const serverNonce = toBase64Url(randomBytes(16));

    const clientSession = await derivePfsSessionKeys({
      masterBitsKey,
      localEphemeralPrivateKey: ephClient.privateKey,
      remoteEphemeralPublicKey: ephServer.publicKey,
      clientNonce,
      serverNonce,
    });

    const serverSession = await derivePfsSessionKeys({
      masterBitsKey,
      localEphemeralPrivateKey: ephServer.privateKey,
      remoteEphemeralPublicKey: ephClient.publicKey,
      clientNonce,
      serverNonce,
    });

    const envelope = await encryptJsonEnvelope({
      payload: { amount: 45200, note: 'Confidencial' },
      aesKey: clientSession.reqEncKey,
      deviceId: 'iphone-11',
      sessionId: 'sess-1',
      endpoint: '/api/v1/sync/exchange',
    });

    const decrypted = await decryptJsonEnvelope<{ amount: number; note: string }>({
      envelope,
      aesKey: serverSession.reqEncKey,
      expectedDeviceId: 'iphone-11',
      expectedSessionId: 'sess-1',
      expectedEndpoint: '/api/v1/sync/exchange',
    });
    expect(decrypted).toEqual({ amount: 45200, note: 'Confidencial' });

    // Tamper ciphertext -> must fail GCM authentication
    const tamperedCipher = {
      ...envelope,
      ciphertext:
        envelope.ciphertext.slice(0, -2) +
        (envelope.ciphertext.endsWith('A') ? 'BB' : 'AA'),
    };
    await expect(
      decryptJsonEnvelope({
        envelope: tamperedCipher,
        aesKey: serverSession.reqEncKey,
        expectedEndpoint: '/api/v1/sync/exchange',
      })
    ).rejects.toThrow();

    // Tamper endpoint AAD binding -> must fail
    await expect(
      decryptJsonEnvelope({
        envelope,
        aesKey: serverSession.reqEncKey,
        expectedEndpoint: '/api/v1/other',
      })
    ).rejects.toThrow();
  });

  it('strictly validates LAN HTTPS URLs and rejects HTTP or public hosts in QR payloads', () => {
    expect(isAllowedLanHttpsUrl('https://192.168.1.50:47821')).toBe(true);
    expect(isAllowedLanHttpsUrl('https://10.0.0.12:47821')).toBe(true);
    expect(isAllowedLanHttpsUrl('https://mi-pc.local:47821')).toBe(true);
    expect(isAllowedLanHttpsUrl('http://192.168.1.50:47821')).toBe(false);
    expect(isAllowedLanHttpsUrl('https://evil.example.com:47821')).toBe(false);

    const qrString = encodePairingQrString({
      v: 1,
      pairingId: 'p1',
      desktopId: 'd1',
      desktopName: 'Windows PC',
      urls: ['https://192.168.1.50:47821', 'https://evil.com:47821'],
      pairingSecret: toBase64Url(randomBytes(32)),
      desktopPubKey: toBase64Url(randomBytes(65)),
      caFingerprint: 'AB:CD:EF',
      expiresAt: Date.now() + 60_000,
    });

    const parsed = parsePairingQrString(qrString);
    // Ultra-compact v3 format stays under 180 chars (QR Version 6-7 with Level M)
    expect(qrString.startsWith('FB3:')).toBe(true);
    expect(qrString.length).toBeLessThan(180);
    // Public URL silently stripped, private LAN HTTPS URL retained
    expect(parsed.urls).toEqual(['https://192.168.1.50:47821']);

    // v2 FB2 format remains backwards-compatible
    const fb2Str = `FB2:${JSON.stringify([
      2,
      'fb2-p1',
      'd1',
      'Windows PC',
      ['https://192.168.1.50:47821'],
      toBase64Url(randomBytes(32)),
      toBase64Url(randomBytes(65)),
      toBase64Url(new Uint8Array([0xab, 0xcd, 0xef])),
      Math.floor((Date.now() + 60_000) / 1000),
    ])}`;
    const parsedV2 = parsePairingQrString(fb2Str);
    expect(parsedV2.pairingId).toBe('fb2-p1');
    expect(parsedV2.caFingerprint).toBe('AB:CD:EF');

    // Legacy v1 focusbudget://pair?d=... format remains backwards-compatible
    const legacyPayload = {
      v: 1,
      pairingId: 'legacy-p1',
      desktopId: 'd1',
      desktopName: 'Windows PC',
      urls: ['https://192.168.1.50:47821'],
      pairingSecret: toBase64Url(randomBytes(32)),
      desktopPubKey: toBase64Url(randomBytes(65)),
      caFingerprint: 'AA:BB:CC:DD',
      expiresAt: Date.now() + 60_000,
    };
    const legacyB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(legacyPayload)));
    const parsedLegacy = parsePairingQrString(`focusbudget://pair?d=${legacyB64}`);
    expect(parsedLegacy.pairingId).toBe('legacy-p1');
    expect(parsedLegacy.caFingerprint).toBe('AA:BB:CC:DD');

    // Expired QR rejected
    const expiredQr = encodePairingQrString({
      v: 1,
      pairingId: 'p2',
      desktopId: 'd1',
      desktopName: 'Windows PC',
      urls: ['https://192.168.1.50:47821'],
      pairingSecret: toBase64Url(randomBytes(32)),
      desktopPubKey: toBase64Url(randomBytes(65)),
      caFingerprint: 'AB:CD:EF',
      expiresAt: Date.now() - 1000,
    });
    expect(() => parsePairingQrString(expiredQr)).toThrow(/expiró/i);
  });
});
