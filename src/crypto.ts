import { randomBytes, createCipheriv, createDecipheriv, createHmac, hkdfSync } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

let masterSecret: string | undefined;

export function initCrypto(secret: string): void {
  if (!secret || secret.length < 16) {
    throw new Error('MASTER_SECRET must be at least 16 characters');
  }
  masterSecret = secret;
}

function deriveKey(label: string): Buffer {
  if (!masterSecret) throw new Error('Crypto not initialized — call initCrypto first');
  return Buffer.from(hkdfSync('sha256', masterSecret, '', label, 32));
}

export interface EncryptedPayload {
  encrypted: Buffer;
  iv: Buffer;
  authTag: Buffer;
}

export function encryptApiKey(plaintext: string): EncryptedPayload {
  const key = deriveKey('api-key-encryption');
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { encrypted, iv, authTag };
}

export function decryptApiKey(payload: EncryptedPayload): string {
  const key = deriveKey('api-key-encryption');
  const decipher = createDecipheriv(ALGORITHM, key, payload.iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(payload.authTag);
  return decipher.update(payload.encrypted) + decipher.final('utf8');
}

export function signCookie(value: string): string {
  const key = deriveKey('session-cookie-signing');
  const sig = createHmac('sha256', key).update(value).digest('base64url');
  return `${value}.${sig}`;
}

export function verifyCookie(signed: string): string | null {
  const lastDot = signed.lastIndexOf('.');
  if (lastDot <= 0) return null;
  const value = signed.slice(0, lastDot);
  const sig = signed.slice(lastDot + 1);
  const key = deriveKey('session-cookie-signing');
  const expected = createHmac('sha256', key).update(value).digest('base64url');
  if (sig.length !== expected.length) return null;
  // constant-time compare
  let mismatch = 0;
  for (let i = 0; i < sig.length; i++) {
    mismatch |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0 ? value : null;
}
