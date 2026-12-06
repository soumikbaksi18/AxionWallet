import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for owners' LLM keys. The additional data binds a ciphertext to its account
 * and row, so a sealed key copied to another account or row fails to open.
 */
export function sealSecret(secret: string, kek: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', kek, iv);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ct.toString('base64url'),
  ].join('.');
}

export function openSecret(sealed: string, kek: Buffer, aad: string): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct)
    throw new Error('Unknown sealed secret format');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    kek,
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ct, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** What the UI may show of a key: a recognizable prefix and the last four characters. */
export function hintOf(secret: string): string {
  if (secret.length < 12) return '••••';
  const prefix = secret.match(/^[a-z]+-(ant-)?/i)?.[0] ?? '';
  return `${prefix}••••${secret.slice(-4)}`;
}
