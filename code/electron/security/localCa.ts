import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { type DesktopVault } from './vault';

const CA_KEY_VAULT_KEY = 'local_ca_private_key_pem';
const LEAF_KEY_VAULT_KEY = 'local_leaf_private_key_pem';
const LEAF_RENEW_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000; // 15 days

export interface LocalTlsBundle {
  caCertPem: string;
  caCertDer: Buffer;
  caFingerprint: string; // Formatted SHA-256 hex (AA:BB:...)
  leafCertPem: string;
  leafKeyPem: string;
  sanIps: string[];
  sanDomains: string[];
}

/**
 * Enumerates active private IPv4 LAN addresses (excluding loopback, link-local 169.254.*, and virtual switches).
 */
export function detectLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const primary: string[] = [];
  const secondary: string[] = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const isVirtual = /vEthernet|WSL|Hyper-V|Loopback|VirtualBox|VMware|Docker/i.test(name);
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      if (!isPrivateIpv4(info.address)) continue;
      if (isVirtual) {
        secondary.push(info.address);
      } else {
        primary.push(info.address);
      }
    }
  }

  const combined = primary.length > 0 ? primary : secondary;
  return Array.from(new Set(combined));
}

export function isPrivateIpv4(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '');
  if (clean === '127.0.0.1' || clean === '::1') return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  return false;
}

function ipMaskToBinaryString(ip: [number, number, number, number], mask: [number, number, number, number]): string {
  return String.fromCharCode(...ip, ...mask);
}

/**
 * Builds an RFC 5280 Name Constraints ASN.1 extension (`OID 2.5.29.30`, `critical: true`)
 * restricting the personal Root CA strictly to `.local`, `localhost`, and RFC1918/loopback subnets.
 * Even if the Root CA key were ever compromised, iOS refuses to trust certificates signed for public domains.
 */
function buildStrictLanNameConstraintsExtension() {
  const asn1 = forge.asn1;

  const makeDnsSubtree = (dns: string) =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      // GeneralName [2] IMPLICIT IA5String (dNSName)
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, dns),
    ]);

  const makeIpSubtree = (
    ip: [number, number, number, number],
    mask: [number, number, number, number]
  ) =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      // GeneralName [7] IMPLICIT OCTET STRING (8 bytes: IPv4 + netmask)
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 7, false, ipMaskToBinaryString(ip, mask)),
    ]);

  const permittedSubtrees = asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    makeDnsSubtree('local'),
    makeDnsSubtree('localhost'),
    makeIpSubtree([192, 168, 0, 0], [255, 255, 0, 0]), // 192.168.0.0/16
    makeIpSubtree([10, 0, 0, 0], [255, 0, 0, 0]), // 10.0.0.0/8
    makeIpSubtree([172, 16, 0, 0], [255, 240, 0, 0]), // 172.16.0.0/12
    makeIpSubtree([127, 0, 0, 0], [255, 0, 0, 0]), // 127.0.0.0/8
  ]);

  const nameConstraintsSeq = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    permittedSubtrees,
  ]);

  return {
    id: '2.5.29.30', // id-ce-nameConstraints
    critical: true,
    value: asn1.toDer(nameConstraintsSeq).getBytes(),
  };
}

function generateSerialHex(): string {
  // Positive 16-byte serial number (MSB cleared per RFC 5280)
  const buf = crypto.randomBytes(16);
  buf[0] = buf[0] & 0x7f;
  if (buf[0] === 0) buf[0] = 0x01;
  return buf.toString('hex');
}

export function computeCertFingerprintSha256(certDer: Buffer): string {
  const hex = crypto.createHash('sha256').update(certDer).digest('hex').toUpperCase();
  return hex.match(/.{1,2}/g)?.join(':') || hex;
}

function createPersonalRootCa(hostname: string): {
  cert: forge.pki.Certificate;
  certPem: string;
  keyPem: string;
} {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = generateSerialHex();

  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000);

  const attrs = [
    { name: 'commonName', value: `Focus Budget Personal CA (${hostname})` },
    { name: 'organizationName', value: 'Focus Budget Local Sync' },
    { shortName: 'OU', value: 'LAN-Only Name-Constrained Root CA' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);

  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    buildStrictLanNameConstraintsExtension(),
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  return {
    cert,
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(keys.privateKey),
  };
}

function createLeafServerCert(params: {
  caCert: forge.pki.Certificate;
  caPrivateKey: forge.pki.rsa.PrivateKey;
  sanDomains: string[];
  sanIps: string[];
}): { certPem: string; keyPem: string } {
  const leafKeys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = leafKeys.publicKey;
  cert.serialNumber = generateSerialHex();

  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 60 * 60 * 1000);
  // Short 90-day leaf validity (auto-rotated silently)
  cert.validity.notAfter = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);

  const primaryCn = params.sanDomains[0] || 'localhost';
  cert.setSubject([
    { name: 'commonName', value: primaryCn },
    { name: 'organizationName', value: 'Focus Budget Desktop' },
  ]);
  cert.setIssuer(params.caCert.subject.attributes);

  const altNames: Array<{ type: number; value?: string; ip?: string }> = [
    ...params.sanDomains.map((d) => ({ type: 2, value: d })),
    ...params.sanIps.map((ip) => ({ type: 7, ip })),
  ];

  const caSki = params.caCert.generateSubjectKeyIdentifier().getBytes();
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames },
    { name: 'subjectKeyIdentifier' },
    {
      name: 'authorityKeyIdentifier',
      keyIdentifier: caSki,
    },
  ]);

  cert.sign(params.caPrivateKey, forge.md.sha256.create());

  return {
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.privateKeyToPem(leafKeys.privateKey),
  };
}

/**
 * Ensures a persistent Name-Constrained Personal Root CA (private key in DPAPI vault)
 * and a fresh 90-day Leaf TLS certificate covering current LAN IPv4 addresses + `<hostname>.local`.
 * Automatically re-signs the leaf cert on DHCP IP changes without touching the Root CA.
 */
export function ensureLocalTlsBundle(
  dataDir: string,
  vault: DesktopVault,
  overrideIps?: string[]
): LocalTlsBundle {
  const tlsDir = path.join(dataDir, 'tls');
  fs.mkdirSync(tlsDir, { recursive: true });

  const caCertPath = path.join(tlsDir, 'personal-ca.crt');
  const leafCertPath = path.join(tlsDir, 'server-leaf.crt');
  const leafMetaPath = path.join(tlsDir, 'server-leaf.meta.json');

  const safeHost = os
    .hostname()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '') || 'focus-pc';

  const sanDomains = Array.from(new Set([`${safeHost}.local`, 'localhost']));
  const lanIps = overrideIps ?? detectLanIpv4Addresses();
  const sanIps = Array.from(new Set(['127.0.0.1', ...lanIps]));

  // 1. Load or create Name-Constrained Personal Root CA
  let caCertPem: string;
  let caKeyPem = vault.getSecret(CA_KEY_VAULT_KEY);

  if (caKeyPem && fs.existsSync(caCertPath)) {
    caCertPem = fs.readFileSync(caCertPath, 'utf8');
  } else {
    const created = createPersonalRootCa(safeHost);
    caCertPem = created.certPem;
    caKeyPem = created.keyPem;
    vault.setSecret(CA_KEY_VAULT_KEY, caKeyPem);
    fs.writeFileSync(caCertPath, caCertPem, 'utf8');
  }

  const caCert = forge.pki.certificateFromPem(caCertPem);
  const caPrivateKey = forge.pki.privateKeyFromPem(caKeyPem);
  const caDerBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(caCert)).getBytes();
  const caCertDer = Buffer.from(caDerBytes, 'binary');
  const caFingerprint = computeCertFingerprintSha256(caCertDer);

  // 2. Check if existing leaf cert still matches current LAN IPs & validity
  let needsLeafRegen = true;
  let leafCertPem = '';
  let leafKeyPem = vault.getSecret(LEAF_KEY_VAULT_KEY) || '';

  if (leafKeyPem && fs.existsSync(leafCertPath) && fs.existsSync(leafMetaPath)) {
    try {
      leafCertPem = fs.readFileSync(leafCertPath, 'utf8');
      const leafCert = forge.pki.certificateFromPem(leafCertPem);
      const meta = JSON.parse(fs.readFileSync(leafMetaPath, 'utf8')) as {
        sanIps?: string[];
        sanDomains?: string[];
      };
      const timeRemaining = leafCert.validity.notAfter.getTime() - Date.now();
      const sameIps =
        Array.isArray(meta.sanIps) &&
        sanIps.every((ip) => meta.sanIps!.includes(ip));
      const sameDomains =
        Array.isArray(meta.sanDomains) &&
        sanDomains.every((d) => meta.sanDomains!.includes(d));

      if (timeRemaining > LEAF_RENEW_THRESHOLD_MS && sameIps && sameDomains) {
        needsLeafRegen = false;
      }
    } catch {
      needsLeafRegen = true;
    }
  }

  if (needsLeafRegen) {
    const leaf = createLeafServerCert({
      caCert,
      caPrivateKey,
      sanDomains,
      sanIps,
    });
    leafCertPem = leaf.certPem;
    leafKeyPem = leaf.keyPem;
    vault.setSecret(LEAF_KEY_VAULT_KEY, leafKeyPem);
    fs.writeFileSync(leafCertPath, leafCertPem, 'utf8');
    fs.writeFileSync(
      leafMetaPath,
      JSON.stringify({ sanIps, sanDomains, issuedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  }

  return {
    caCertPem,
    caCertDer,
    caFingerprint,
    leafCertPem,
    leafKeyPem,
    sanIps,
    sanDomains,
  };
}
