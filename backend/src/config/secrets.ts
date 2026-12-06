import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { Env } from './env.js';

export type Secrets = { jwtSecret: string; keyEncryptionKey: Buffer };

/**
 * The JWT secret and the key that encrypts users' LLM keys. In production both come from the
 * environment (validated at startup). In development a missing one is generated once and kept
 * in data/dev-secrets.json, next to the database, so stored keys still decrypt after a restart.
 */
export function loadSecrets(env: Env): Secrets {
  let jwtSecret = env.JWT_SECRET;
  let kek = env.KEY_ENCRYPTION_KEY;
  if ((!jwtSecret || !kek) && env.NODE_ENV !== 'production') {
    const file = join(dirname(env.DATABASE_FILE), 'dev-secrets.json');
    let stored: { jwtSecret?: string; keyEncryptionKey?: string } = {};
    if (existsSync(file)) stored = JSON.parse(readFileSync(file, 'utf8'));
    stored.jwtSecret ??= randomBytes(48).toString('base64');
    stored.keyEncryptionKey ??= randomBytes(32).toString('base64');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(stored, null, 2), { mode: 0o600 });
    new Logger('Secrets').warn(
      `Using development secrets from ${file}. Set JWT_SECRET and KEY_ENCRYPTION_KEY in production.`,
    );
    jwtSecret ??= stored.jwtSecret;
    kek ??= stored.keyEncryptionKey;
  }
  const key = Buffer.from(kek!, 'base64');
  if (key.length !== 32)
    throw new Error('KEY_ENCRYPTION_KEY must be base64 of exactly 32 bytes');
  if (Buffer.byteLength(jwtSecret!) < 32)
    throw new Error('JWT_SECRET must be at least 32 bytes');
  return { jwtSecret: jwtSecret!, keyEncryptionKey: key };
}

export const SECRETS = Symbol('SECRETS');
