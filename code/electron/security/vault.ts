import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface VaultDiskFormat {
  v: 1;
  entries: Record<string, string>; // key -> base64(DPAPI-encrypted bytes)
}

interface PinHashRecord {
  salt: string;
  hash: string;
  iterations: number;
}

const PIN_ITERATIONS = 600_000;
const DEK_SECRET_KEY = '__internal_dek_v1';
const PIN_SECRET_KEY = '__internal_pin_hash_v1';

/**
 * Windows DPAPI-backed secret vault (via Electron safeStorage) with AES-256-GCM
 * at-rest encryption helpers for desktop backups and sensitive local blobs.
 */
export class DesktopVault {
  private readonly filePath: string;
  private readonly safeStorage: SafeStorageLike;
  private cache: VaultDiskFormat;

  constructor(dataDir: string, safeStorage: SafeStorageLike) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'vault.bin');
    this.safeStorage = safeStorage;
    this.cache = this.loadFromDisk();
  }

  private loadFromDisk(): VaultDiskFormat {
    if (!fs.existsSync(this.filePath)) {
      return { v: 1, entries: {} };
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VaultDiskFormat>;
      if (parsed && parsed.v === 1 && parsed.entries && typeof parsed.entries === 'object') {
        return { v: 1, entries: { ...parsed.entries } };
      }
    } catch {
      // Corrupted file fallback
    }
    return { v: 1, entries: {} };
  }

  private persistToDisk(): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.cache, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private assertEncryptionAvailable(): void {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(
        'El almacenamiento cifrado de Windows (DPAPI / safeStorage) no está disponible.'
      );
    }
  }

  setSecret(key: string, plaintext: string): void {
    this.assertEncryptionAvailable();
    const encryptedBuf = this.safeStorage.encryptString(plaintext);
    this.cache.entries[key] = encryptedBuf.toString('base64');
    this.persistToDisk();
  }

  getSecret(key: string): string | null {
    const encoded = this.cache.entries[key];
    if (!encoded) return null;
    this.assertEncryptionAvailable();
    const encryptedBuf = Buffer.from(encoded, 'base64');
    return this.safeStorage.decryptString(encryptedBuf);
  }

  deleteSecret(key: string): void {
    if (key in this.cache.entries) {
      delete this.cache.entries[key];
      this.persistToDisk();
    }
  }

  listKeysWithPrefix(prefix: string): string[] {
    return Object.keys(this.cache.entries).filter((k) => k.startsWith(prefix));
  }

  /**
   * Returns (or creates) the 256-bit Data Encryption Key sealed inside Windows DPAPI.
   */
  private getOrCreateDek(): Buffer {
    const existing = this.getSecret(DEK_SECRET_KEY);
    if (existing) {
      return Buffer.from(existing, 'base64');
    }
    const dek = crypto.randomBytes(32);
    this.setSecret(DEK_SECRET_KEY, dek.toString('base64'));
    return dek;
  }

  /**
   * Encrypts arbitrary UTF-8 data at rest using AES-256-GCM with the DPAPI-sealed DEK.
   * Binary layout: [magic "FBENC1" (6B)] [iv (12B)] [tag (16B)] [ciphertext]
   */
  encryptAtRest(plaintext: string): Buffer {
    const dek = this.getOrCreateDek();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    dek.fill(0);
    return Buffer.concat([Buffer.from('FBENC1', 'ascii'), iv, tag, encrypted]);
  }

  decryptAtRest(blob: Buffer): string {
    if (blob.length < 6 + 12 + 16 || blob.subarray(0, 6).toString('ascii') !== 'FBENC1') {
      throw new Error('Formato de archivo cifrado inválido.');
    }
    const dek = this.getOrCreateDek();
    try {
      const iv = blob.subarray(6, 18);
      const tag = blob.subarray(18, 34);
      const ciphertext = blob.subarray(34);
      const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return plain.toString('utf8');
    } finally {
      dek.fill(0);
    }
  }

  // --- Optional Desktop App Lock (PIN / Passphrase with PBKDF2-SHA256 600k iterations) ---

  hasPin(): boolean {
    return Boolean(this.getSecret(PIN_SECRET_KEY));
  }

  setPin(pin: string): void {
    const trimmed = pin.trim();
    if (trimmed.length < 4 || trimmed.length > 64) {
      throw new Error('El PIN o frase maestra debe tener entre 4 y 64 caracteres.');
    }
    const salt = crypto.randomBytes(16);
    const derived = crypto.pbkdf2Sync(trimmed, salt, PIN_ITERATIONS, 32, 'sha256');
    const rec: PinHashRecord = {
      salt: salt.toString('base64'),
      hash: derived.toString('base64'),
      iterations: PIN_ITERATIONS,
    };
    this.setSecret(PIN_SECRET_KEY, JSON.stringify(rec));
  }

  clearPin(): void {
    this.deleteSecret(PIN_SECRET_KEY);
  }

  verifyPin(candidate: string): boolean {
    const raw = this.getSecret(PIN_SECRET_KEY);
    if (!raw) return true;
    try {
      const rec = JSON.parse(raw) as PinHashRecord;
      const salt = Buffer.from(rec.salt, 'base64');
      const expected = Buffer.from(rec.hash, 'base64');
      const actual = crypto.pbkdf2Sync(candidate.trim(), salt, rec.iterations, 32, 'sha256');
      if (actual.length !== expected.length) return false;
      return crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }
}

/**
 * In-memory fallback safeStorage strictly for unit tests (NEVER used in production Electron).
 */
export function createTestSafeStorage(): SafeStorageLike {
  const testKey = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString(plainText: string): Buffer {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', testKey, iv);
      const enc = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    decryptString(encrypted: Buffer): string {
      const iv = encrypted.subarray(0, 12);
      const tag = encrypted.subarray(12, 28);
      const ct = encrypted.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', testKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    },
  };
}
