import { randomBytes } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TokenService } from '@nestjs/authentication';
import { type AuthChallenge, authMessage, verifyAuth } from '@axion/shared';
import type { Hex } from 'viem';
import { ChainSettings } from '../config/settings.module.js';
import type { Env } from '../config/env.js';
import { AccountsRepository } from './accounts.repository.js';

const CHALLENGE_TTL_MS = 5 * 60_000;
const ALPHANUMERIC =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function nonce(): string {
  // 62 * 4 = 248: rejecting bytes >= 248 keeps every character equally likely.
  let out = '';
  while (out.length < 32) {
    for (const b of randomBytes(48))
      if (b < 248 && out.length < 32) out += ALPHANUMERIC[b % 62];
  }
  return out;
}

/**
 * Sign-in with the owner's post-quantum key: the server issues a single-use challenge, the
 * browser signs its message with SLH-DSA under the `auth` context, the server verifies it and
 * issues a short-lived bearer token for the account the key controls.
 */
@Injectable()
export class AuthService {
  private readonly domain: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly chain: ChainSettings,
    private readonly accounts: AccountsRepository,
    private readonly tokens: TokenService,
  ) {
    this.domain = config.get('AUTH_DOMAIN', { infer: true });
  }

  async challenge(
    publicKey: Hex,
    now = Date.now(),
  ): Promise<{ challenge: AuthChallenge; message: string }> {
    const challenge: AuthChallenge = {
      domain: this.domain,
      chainId: this.chain.chainId,
      account: this.chain.accountFor(publicKey),
      publicKey,
      nonce: nonce(),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + CHALLENGE_TTL_MS).toISOString(),
    };
    await this.accounts.saveChallenge(
      challenge.nonce,
      JSON.stringify(challenge),
      now + CHALLENGE_TTL_MS,
      now,
    );
    return { challenge, message: authMessage(challenge) };
  }

  /** Checks the signature over the stored challenge (not one the client sends back). */
  async verify(nonceValue: string, signature: Hex, now = Date.now()) {
    const payload = await this.accounts.consumeChallenge(nonceValue, now);
    if (!payload)
      throw new UnauthorizedException('Unknown, used or expired challenge');
    const challenge = JSON.parse(payload) as AuthChallenge;
    const result = verifyAuth(challenge, signature, {
      domain: this.domain,
      now: new Date(now),
      accountFor: (pk) => this.chain.accountFor(pk),
    });
    if (!result.ok)
      throw new UnauthorizedException(`Sign-in failed: ${result.reason}`);
    const owner = {
      address: challenge.account,
      publicKey: challenge.publicKey,
    };
    await this.accounts.ensure(owner);
    const token = await this.tokens.issue(owner.address, { method: 'slh-dsa' });
    return { ...token, account: owner.address };
  }
}
