import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, isNull, lt, or, isNotNull } from 'drizzle-orm';
import type { Address, Hex } from 'viem';
import type { Database } from '../db/database.js';
import { accounts, authChallenges } from '../db/schema.js';
import type { Owner } from './auth.types.js';

@Injectable()
export class AccountsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async find(address: string): Promise<Owner | null> {
    const [row] = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.address, address))
      .limit(1);
    return row
      ? { address: row.address as Address, publicKey: row.publicKey as Hex }
      : null;
  }

  /** Inserts the account on its first sign-in. The address follows from the key, so a repeat is a no-op. */
  async ensure(owner: Owner): Promise<void> {
    await this.db.insert(accounts).values(owner).onConflictDoNothing();
  }

  async row(address: string) {
    const [row] = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.address, address))
      .limit(1);
    return row ?? null;
  }

  async setDeployed(
    address: string,
    label: string,
    deployTx: string,
    at: number,
  ): Promise<void> {
    await this.db
      .update(accounts)
      .set({ label, deployTx, deployedAt: at })
      .where(eq(accounts.address, address));
  }

  /** Addresses of accounts the relayer deployed, for the indexer. */
  async deployedAddresses(): Promise<string[]> {
    const rows = await this.db
      .select({ address: accounts.address })
      .from(accounts)
      .where(isNotNull(accounts.deployedAt));
    return rows.map((r) => r.address);
  }

  async saveChallenge(
    nonce: string,
    payload: string,
    expiresAt: number,
    now: number,
  ): Promise<void> {
    await this.db
      .delete(authChallenges)
      .where(
        or(
          lt(authChallenges.expiresAt, now),
          and(
            isNotNull(authChallenges.usedAt),
            lt(authChallenges.usedAt, now - 3_600_000),
          ),
        ),
      );
    await this.db.insert(authChallenges).values({ nonce, payload, expiresAt });
  }

  /** Spends a challenge in one statement: two requests with the same nonce can't both get it. */
  async consumeChallenge(nonce: string, now: number): Promise<string | null> {
    const [row] = await this.db
      .update(authChallenges)
      .set({ usedAt: now })
      .where(
        and(
          eq(authChallenges.nonce, nonce),
          isNull(authChallenges.usedAt),
          gt(authChallenges.expiresAt, now),
        ),
      )
      .returning({ payload: authChallenges.payload });
    return row?.payload ?? null;
  }
}
