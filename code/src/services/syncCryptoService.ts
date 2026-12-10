import { type PairingQrPayload, type SyncEncryptedEnvelope } from '../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('WebCrypto API no disponible en este entorno (se requiere contexto seguro HTTPS).');
  }
  return globalThis.crypto.subtle;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(b64u: string): Uint8Array {
  const normalized = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export async function sha256Base64Url(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await getSubtle().digest('SHA-256', bytes as BufferSource);
  return toBase64Url(new Uint8Array(digest));
}

export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return getSubtle().generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    ['deriveBits']
  );
}

export async function exportEcdhPublicKey(publicKey: CryptoKey): Promise<string> {
  const raw = await getSubtle().exportKey('raw', publicKey);
  return toBase64Url(new Uint8Array(raw));
}

export async function importEcdhPublicKey(publicKeyB64u: string): Promise<CryptoKey> {
  const raw = fromBase64Url(publicKeyB64u);
  return getSubtle().importKey(
    'raw',
    raw as BufferSource,
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    []
  );
}

/**
 * Derives separate directional AES-256-GCM keys from the out-of-band QR pairingSecret
 * so request and response ciphertexts never share the same key.
 */
export async function derivePairingKeys(
  pairingSecretB64u: string,
  pairingId: string
): Promise<{ pairReqKey: CryptoKey; pairResKey: CryptoKey }> {
  const subtle = getSubtle();
  const rawSecret = fromBase64Url(pairingSecretB64u);
  const salt = encoder.encode(pairingId);

  const baseKey = await subtle.importKey('raw', rawSecret as BufferSource, 'HKDF', false, [
    'deriveKey',
  ]);

  const [pairReqKey, pairResKey] = await Promise.all([
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-pair-req-v1'),
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-pair-res-v1'),
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
  ]);

  return { pairReqKey, pairResKey };
}

export interface DerivedMasterMaterial {
  masterBitsKey: CryptoKey; // Non-extractable HKDF base key (safe to persist in IndexedDB)
  authKey: CryptoKey; // Non-extractable HMAC-SHA256 key (safe to persist in IndexedDB)
  sasCode: string; // 6-digit visual confirmation code ("XXX XXX")
  /** Only returned when `exportMasterRaw: true` (Desktop DPAPI sealing); omitted on Mobile */
  masterRawB64u?: string;
}

function formatSasDigits(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const num = view.getUint32(0, false) % 1_000_000;
  const padded = String(num).padStart(6, '0');
  return `${padded.slice(0, 3)} ${padded.slice(3)}`;
}

/**
 * Derives non-extractable long-term sync keys and the 6-digit SAS code from
 * ECDH(localPriv, remotePub) || pairingSecret via HKDF-SHA256.
 */
export async function deriveMasterSyncMaterial(params: {
  localPrivateKey: CryptoKey;
  remotePublicKey: CryptoKey;
  pairingSecretB64u: string;
  pairingId: string;
  exportMasterRaw?: boolean;
}): Promise<DerivedMasterMaterial> {
  const subtle = getSubtle();
  const sharedBits = new Uint8Array(
    await subtle.deriveBits(
      { name: 'ECDH', public: params.remotePublicKey },
      params.localPrivateKey,
      256
    )
  );
  const pairingSecretBytes = fromBase64Url(params.pairingSecretB64u);
  const ikm = concatBytes(sharedBits, pairingSecretBytes);
  const salt = encoder.encode(`focus-budget-pair:${params.pairingId}`);

  const ikmKey = await subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  const masterRaw = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-master-v1'),
      },
      ikmKey,
      256
    )
  );

  const sasBits = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-sas-v1'),
      },
      ikmKey,
      32
    )
  );
  const sasCode = formatSasDigits(sasBits);

  const { masterBitsKey, authKey } = await importMasterKeyFromRawBytes(masterRaw);

  const result: DerivedMasterMaterial = {
    masterBitsKey,
    authKey,
    sasCode,
  };

  if (params.exportMasterRaw) {
    result.masterRawB64u = toBase64Url(masterRaw);
  }

  // Zero sensitive intermediates in memory
  sharedBits.fill(0);
  ikm.fill(0);
  masterRaw.fill(0);

  return result;
}

export async function importMasterKeyFromRawBytes(
  masterRaw: Uint8Array
): Promise<{ masterBitsKey: CryptoKey; authKey: CryptoKey }> {
  const subtle = getSubtle();
  const masterBitsKey = await subtle.importKey('raw', masterRaw as BufferSource, 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ]);

  const authKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('focus-budget-auth-salt-v1'),
      info: encoder.encode('fb-auth-v1'),
    },
    masterBitsKey,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify']
  );

  return { masterBitsKey, authKey };
}

export async function importMasterKeyFromRaw(
  masterRawB64u: string
): Promise<{ masterBitsKey: CryptoKey; authKey: CryptoKey }> {
  const raw = fromBase64Url(masterRawB64u);
  try {
    return await importMasterKeyFromRawBytes(raw);
  } finally {
    raw.fill(0);
  }
}

/**
 * Perfect Forward Secrecy (PFS): derives ephemeral directional AES-256-GCM session keys
 * combining a fresh per-sync ECDH P-256 handshake with the long-term masterBitsKey.
 */
export async function derivePfsSessionKeys(params: {
  masterBitsKey: CryptoKey;
  localEphemeralPrivateKey: CryptoKey;
  remoteEphemeralPublicKey: CryptoKey;
  clientNonce: string;
  serverNonce: string;
}): Promise<{ reqEncKey: CryptoKey; resEncKey: CryptoKey }> {
  const subtle = getSubtle();
  const ephShared = new Uint8Array(
    await subtle.deriveBits(
      { name: 'ECDH', public: params.remoteEphemeralPublicKey },
      params.localEphemeralPrivateKey,
      256
    )
  );
  const salt = encoder.encode(`${params.clientNonce}|${params.serverNonce}`);

  const masterMix = new Uint8Array(
    await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-pfs-mix-v1'),
      },
      params.masterBitsKey,
      256
    )
  );

  const combined = concatBytes(ephShared, masterMix);
  const sessionBaseKey = await subtle.importKey('raw', combined as BufferSource, 'HKDF', false, [
    'deriveKey',
  ]);

  const [reqEncKey, resEncKey] = await Promise.all([
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-sync-req-v1'),
      },
      sessionBaseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
    subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode('fb-sync-res-v1'),
      },
      sessionBaseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
  ]);

  ephShared.fill(0);
  masterMix.fill(0);
  combined.fill(0);

  return { reqEncKey, resEncKey };
}

export async function encryptJsonEnvelope(params: {
  payload: unknown;
  aesKey: CryptoKey;
  deviceId: string;
  endpoint: string;
  sessionId?: string;
  timestamp?: number;
  nonce?: string;
}): Promise<SyncEncryptedEnvelope> {
  const subtle = getSubtle();
  const timestamp = params.timestamp ?? Date.now();
  const nonce = params.nonce ?? toBase64Url(randomBytes(16));
  const ivBytes = randomBytes(12);
  const aadText = `v1|${params.deviceId}|${params.sessionId || ''}|${timestamp}|${nonce}|${params.endpoint}`;
  const aadBytes = encoder.encode(aadText);
  const plaintext = encoder.encode(JSON.stringify(params.payload));

  const ciphertextBuf = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes as BufferSource,
      additionalData: aadBytes as BufferSource,
      tagLength: 128,
    },
    params.aesKey,
    plaintext as BufferSource
  );

  return {
    v: 1,
    deviceId: params.deviceId,
    sessionId: params.sessionId,
    timestamp,
    nonce,
    iv: toBase64Url(ivBytes),
    aad: toBase64Url(aadBytes),
    ciphertext: toBase64Url(new Uint8Array(ciphertextBuf)),
  };
}

export async function decryptJsonEnvelope<T>(params: {
  envelope: SyncEncryptedEnvelope;
  aesKey: CryptoKey;
  expectedDeviceId?: string;
  expectedEndpoint: string;
  expectedSessionId?: string;
  expectedNonce?: string;
}): Promise<T> {
  const { envelope } = params;
  if (!envelope || envelope.v !== 1) {
    throw new Error('Versión de sobre cifrado no soportada.');
  }
  if (params.expectedDeviceId && envelope.deviceId !== params.expectedDeviceId) {
    throw new Error('Identificador de dispositivo no coincide con el sobre.');
  }
  if (params.expectedSessionId && envelope.sessionId !== params.expectedSessionId) {
    throw new Error('Identificador de sesión no coincide.');
  }
  if (params.expectedNonce && envelope.nonce !== params.expectedNonce) {
    throw new Error('Nonce de respuesta inválido.');
  }

  const expectedAadText = `v1|${envelope.deviceId}|${envelope.sessionId || ''}|${envelope.timestamp}|${envelope.nonce}|${params.expectedEndpoint}`;
  const expectedAadB64 = toBase64Url(encoder.encode(expectedAadText));
  if (envelope.aad !== expectedAadB64) {
    throw new Error('AAD de autenticación alterada o inválida.');
  }

  const ivBytes = fromBase64Url(envelope.iv);
  if (ivBytes.length !== 12) {
    throw new Error('IV de AES-GCM inválido.');
  }
  const aadBytes = fromBase64Url(envelope.aad);
  const ciphertextBytes = fromBase64Url(envelope.ciphertext);

  const plaintextBuf = await getSubtle().decrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes as BufferSource,
      additionalData: aadBytes as BufferSource,
      tagLength: 128,
    },
    params.aesKey,
    ciphertextBytes as BufferSource
  );

  return JSON.parse(decoder.decode(plaintextBuf)) as T;
}

export function buildCanonicalHmacInput(params: {
  method: string;
  path: string;
  deviceId: string;
  timestamp: number;
  nonce: string;
  bodyDigestB64u: string;
}): string {
  return [
    params.method.toUpperCase(),
    params.path,
    params.deviceId,
    String(params.timestamp),
    params.nonce,
    params.bodyDigestB64u,
  ].join('\n');
}

export async function signHmac(authKey: CryptoKey, canonicalInput: string): Promise<string> {
  const sigBuf = await getSubtle().sign('HMAC', authKey, encoder.encode(canonicalInput));
  return toBase64Url(new Uint8Array(sigBuf));
}

export async function verifyHmac(
  authKey: CryptoKey,
  canonicalInput: string,
  signatureB64u: string
): Promise<boolean> {
  try {
    const sigBytes = fromBase64Url(signatureB64u);
    return await getSubtle().verify(
      'HMAC',
      authKey,
      sigBytes as BufferSource,
      encoder.encode(canonicalInput)
    );
  } catch {
    return false;
  }
}

/**
 * Validates that a LAN sync URL strictly uses HTTPS and points ONLY to loopback,
 * .local mDNS hostname, or RFC1918 private LAN IPv4 addresses.
 */
export function isAllowedLanHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';
    const isMdnsLocal = /^[a-z0-9-]{1,63}\.local$/.test(host);
    const is192 = /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host);
    const is10 = /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
    const is172 = /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
    return isLocalhost || isMdnsLocal || is192 || is10 || is172;
  } catch {
    return false;
  }
}

function decodeCompactFingerprint(encoded: string): string {
  if (encoded.startsWith('=')) {
    return encoded.slice(1);
  }
  const bytes = fromBase64Url(encoded);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

/**
 * Ultra-compact v3 pairing QR encoding (~110–145 chars -> QR Version 6–7, 41x41–45x45 modules
 * with Level M error correction). Desktop identity, pubkey, and CA fingerprint are returned
 * inside the pairResKey AES-256-GCM authenticated handshake response (zero security loss).
 */
export function encodePairingQrString(payload: PairingQrPayload): string {
  const compact = [
    payload.pairingId,
    payload.pairingSecret,
    payload.urls,
    Math.floor(payload.expiresAt / 1000),
  ];
  return `FB3:${JSON.stringify(compact)}`;
}

export function parsePairingQrString(rawInput: string): PairingQrPayload {
  const trimmed = rawInput.trim();

  // Ultra-compact v3 format: FB3:[pairingId, pairingSecret, urls, expiresSec]
  if (trimmed.startsWith('FB3:')) {
    let arr: unknown;
    try {
      arr = JSON.parse(trimmed.slice(4));
    } catch {
      throw new Error('El código QR escaneado no corresponde a Focus Budget.');
    }

    if (!Array.isArray(arr) || arr.length < 4) {
      throw new Error('Formato de QR inválido.');
    }

    const [pairingId, pairingSecret, rawUrls, expiresSec] = arr;

    const urls = Array.isArray(rawUrls)
      ? rawUrls.filter((u): u is string => typeof u === 'string' && isAllowedLanHttpsUrl(u))
      : [];

    if (urls.length === 0) {
      throw new Error('El QR no contiene direcciones HTTPS válidas de tu red local.');
    }

    if (
      typeof pairingId !== 'string' ||
      typeof pairingSecret !== 'string' ||
      typeof expiresSec !== 'number'
    ) {
      throw new Error('Faltan campos de seguridad obligatorios en el código QR.');
    }

    const expiresAt = expiresSec * 1000;
    if (Date.now() > expiresAt) {
      throw new Error('El código QR expiró (validez 120s). Generá uno nuevo en tu PC.');
    }

    return {
      v: 1,
      pairingId,
      desktopId: '',
      desktopName: '',
      urls,
      pairingSecret,
      desktopPubKey: '',
      caFingerprint: '',
      expiresAt,
    };
  }

  // Compact v2 format: FB2:[2, pairingId, desktopId, desktopName, urls, pairingSecret, desktopPubKey, fp, expiresSec]
  if (trimmed.startsWith('FB2:')) {
    let arr: unknown;
    try {
      arr = JSON.parse(trimmed.slice(4));
    } catch {
      throw new Error('El código QR escaneado no corresponde a Focus Budget.');
    }

    if (!Array.isArray(arr) || arr.length < 9 || arr[0] !== 2) {
      throw new Error('Formato de QR inválido.');
    }

    const [
      ,
      pairingId,
      desktopId,
      desktopName,
      rawUrls,
      pairingSecret,
      desktopPubKey,
      compactFp,
      expiresSec,
    ] = arr;

    const urls = Array.isArray(rawUrls)
      ? rawUrls.filter((u): u is string => typeof u === 'string' && isAllowedLanHttpsUrl(u))
      : [];

    if (urls.length === 0) {
      throw new Error('El QR no contiene direcciones HTTPS válidas de tu red local.');
    }

    if (
      typeof pairingId !== 'string' ||
      typeof desktopId !== 'string' ||
      typeof desktopName !== 'string' ||
      typeof pairingSecret !== 'string' ||
      typeof desktopPubKey !== 'string' ||
      typeof compactFp !== 'string' ||
      typeof expiresSec !== 'number'
    ) {
      throw new Error('Faltan campos de seguridad obligatorios en el código QR.');
    }

    const expiresAt = expiresSec * 1000;
    if (Date.now() > expiresAt) {
      throw new Error('El código QR expiró (validez 120s). Generá uno nuevo en tu PC.');
    }

    return {
      v: 1,
      pairingId,
      desktopId,
      desktopName: desktopName.slice(0, 64),
      urls,
      pairingSecret,
      desktopPubKey,
      caFingerprint: decodeCompactFingerprint(compactFp),
      expiresAt,
    };
  }

  // Legacy v1 format: focusbudget://pair?d=<base64url(json)> or raw JSON object
  let jsonStr = trimmed;

  if (trimmed.startsWith('focusbudget://pair')) {
    const parsedUrl = new URL(trimmed);
    const encoded = parsedUrl.searchParams.get('d');
    if (!encoded) {
      throw new Error('Código QR de vinculación incompleto.');
    }
    jsonStr = decoder.decode(fromBase64Url(encoded));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new Error('El código QR escaneado no corresponde a Focus Budget.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Formato de QR inválido.');
  }

  const p = parsed as Record<string, unknown>;
  if (p.v !== 1) {
    throw new Error('Versión de protocolo QR no compatible.');
  }

  const urls = Array.isArray(p.urls)
    ? p.urls.filter((u): u is string => typeof u === 'string' && isAllowedLanHttpsUrl(u))
    : [];

  if (urls.length === 0) {
    throw new Error('El QR no contiene direcciones HTTPS válidas de tu red local.');
  }

  if (
    typeof p.pairingId !== 'string' ||
    typeof p.desktopId !== 'string' ||
    typeof p.desktopName !== 'string' ||
    typeof p.pairingSecret !== 'string' ||
    typeof p.desktopPubKey !== 'string' ||
    typeof p.caFingerprint !== 'string' ||
    typeof p.expiresAt !== 'number'
  ) {
    throw new Error('Faltan campos de seguridad obligatorios en el código QR.');
  }

  if (Date.now() > p.expiresAt) {
    throw new Error('El código QR expiró (validez 120s). Generá uno nuevo en tu PC.');
  }

  return {
    v: 1,
    pairingId: p.pairingId,
    desktopId: p.desktopId,
    desktopName: p.desktopName.slice(0, 64),
    urls,
    pairingSecret: p.pairingSecret,
    desktopPubKey: p.desktopPubKey,
    caFingerprint: p.caFingerprint,
    expiresAt: p.expiresAt,
  };
}
