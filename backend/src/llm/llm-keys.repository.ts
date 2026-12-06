import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { llmKeys, llmUsage } from '../db/schema.js';

export type LlmKeyRow = typeof llmKeys.$inferSelect;

@Injectable()
export class LlmKeysRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  list(account: string) {
    return this.db
      .select()
      .from(llmKeys)
      .where(eq(llmKeys.account, account))
      .orderBy(asc(llmKeys.createdAt));
  }

  async find(account: string, id: string): Promise<LlmKeyRow | null> {
    const [row] = await this.db
      .select()
      .from(llmKeys)
      .where(and(eq(llmKeys.id, id), eq(llmKeys.account, account)))
      .limit(1);
    return row ?? null;
  }

  async insert(row: typeof llmKeys.$inferInsert): Promise<LlmKeyRow> {
    const [created] = await this.db.insert(llmKeys).values(row).returning();
    return created;
  }

  async remove(account: string, id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(llmKeys)
      .where(and(eq(llmKeys.id, id), eq(llmKeys.account, account)))
      .returning({ id: llmKeys.id });
    return deleted.length > 0;
  }

  async touch(account: string, id: string, at: number): Promise<void> {
    await this.db
      .update(llmKeys)
      .set({ lastCheckedAt: at })
      .where(and(eq(llmKeys.id, id), eq(llmKeys.account, account)));
  }

  /**
   * Counts one call on the server's model, unless the day's limit is reached. One statement,
   * so concurrent calls can't both take the last one. Returns false when over the limit.
   */
  async takeDemoCall(
    account: string,
    day: string,
    limit: number,
  ): Promise<boolean> {
    if (limit <= 0) return false;
    const rows = await this.db
      .insert(llmUsage)
      .values({ account, day, calls: 1 })
      .onConflictDoUpdate({
        target: [llmUsage.account, llmUsage.day],
        set: { calls: sql`${llmUsage.calls} + 1` },
        setWhere: lt(llmUsage.calls, limit),
      })
      .returning({ calls: llmUsage.calls });
    return rows.length > 0;
  }

  async demoCalls(account: string, day: string): Promise<number> {
    const [row] = await this.db
      .select({ calls: llmUsage.calls })
      .from(llmUsage)
      .where(and(eq(llmUsage.account, account), eq(llmUsage.day, day)));
    return row?.calls ?? 0;
  }
}
