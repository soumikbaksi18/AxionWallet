import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import {
  agents,
  type AgentRow,
  decisions,
  type DecisionRow,
  positions,
  type PositionRow,
} from '../db/schema.js';

type AgentChanges = Partial<
  Pick<
    AgentRow,
    | 'name'
    | 'status'
    | 'mode'
    | 'config'
    | 'model'
    | 'plan'
    | 'state'
    | 'agentNode'
    | 'agentPublicKey'
    | 'agentSecret'
    | 'liveAt'
    | 'registryId'
  >
>;

@Injectable()
export class AgentsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(row: typeof agents.$inferInsert): Promise<AgentRow> {
    const [created] = await this.db.insert(agents).values(row).returning();
    return created;
  }

  list(account: string): Promise<AgentRow[]> {
    return this.db
      .select()
      .from(agents)
      .where(eq(agents.account, account))
      .orderBy(desc(agents.createdAt));
  }

  async find(account: string, id: string): Promise<AgentRow | null> {
    const [row] = await this.db
      .select()
      .from(agents)
      .where(and(eq(agents.id, id), eq(agents.account, account)))
      .limit(1);
    return row ?? null;
  }

  async byId(id: string): Promise<AgentRow | null> {
    const [row] = await this.db
      .select()
      .from(agents)
      .where(eq(agents.id, id))
      .limit(1);
    return row ?? null;
  }

  /** The live agent with this ENS node, if any. */
  async byNode(agentNode: string): Promise<AgentRow | null> {
    const [row] = await this.db
      .select()
      .from(agents)
      .where(and(eq(agents.agentNode, agentNode), eq(agents.mode, 'live')))
      .limit(1);
    return row ?? null;
  }

  async ensLabels(account: string): Promise<string[]> {
    const rows = await this.db
      .select({ label: agents.ensLabel })
      .from(agents)
      .where(eq(agents.account, account));
    return rows.map((r) => r.label);
  }

  async activeIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.status, 'active'));
    return rows.map((r) => r.id);
  }

  async update(id: string, changes: AgentChanges): Promise<AgentRow | null> {
    const [row] = await this.db
      .update(agents)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(agents.id, id))
      .returning();
    return row ?? null;
  }

  async remove(account: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(agents)
      .where(and(eq(agents.id, id), eq(agents.account, account)))
      .returning({ id: agents.id });
    return rows.length > 0;
  }

  async openPosition(agentId: string): Promise<PositionRow | null> {
    const [row] = await this.db
      .select()
      .from(positions)
      .where(and(eq(positions.agentId, agentId), isNull(positions.closedAt)))
      .limit(1);
    return row ?? null;
  }

  async insertPosition(
    row: typeof positions.$inferInsert,
  ): Promise<PositionRow> {
    const [created] = await this.db.insert(positions).values(row).returning();
    return created;
  }

  async closePosition(
    id: number,
    exit: Required<
      Pick<
        PositionRow,
        'closedAt' | 'exitPrice' | 'proceedsUsd' | 'pnlUsd' | 'exitReason'
      >
    >,
  ): Promise<PositionRow | null> {
    const [row] = await this.db
      .update(positions)
      .set(exit)
      .where(and(eq(positions.id, id), isNull(positions.closedAt)))
      .returning();
    return row ?? null;
  }

  positions(agentId: string, limit = 50): Promise<PositionRow[]> {
    return this.db
      .select()
      .from(positions)
      .where(eq(positions.agentId, agentId))
      .orderBy(desc(positions.id))
      .limit(limit);
  }

  async stats(agentId: string) {
    const [row] = await this.db
      .select({
        trades: sql<number>`count(*)`,
        wins: sql<number>`coalesce(sum(case when ${positions.pnlUsd} > 0 then 1 else 0 end), 0)`,
        realizedPnlUsd: sql<number>`coalesce(sum(${positions.pnlUsd}), 0)`,
        avgWinUsd: sql<number>`coalesce(avg(case when ${positions.pnlUsd} > 0 then ${positions.pnlUsd} end), 0)`,
        avgLossUsd: sql<number>`coalesce(avg(case when ${positions.pnlUsd} <= 0 then ${positions.pnlUsd} end), 0)`,
      })
      .from(positions)
      .where(
        and(eq(positions.agentId, agentId), isNotNull(positions.closedAt)),
      );
    return {
      trades: Number(row.trades),
      wins: Number(row.wins),
      realizedPnlUsd: Number(row.realizedPnlUsd),
      avgWinUsd: Math.round(Number(row.avgWinUsd) * 100) / 100,
      avgLossUsd: Math.round(Number(row.avgLossUsd) * 100) / 100,
    };
  }

  async addDecision(
    row: Omit<typeof decisions.$inferInsert, 'id'>,
  ): Promise<DecisionRow> {
    const [created] = await this.db.insert(decisions).values(row).returning();
    return created;
  }

  /** Newest first. `before` is the id of the last row of the previous page. */
  decisions(
    agentId: string,
    limit: number,
    before?: number,
  ): Promise<DecisionRow[]> {
    return this.db
      .select()
      .from(decisions)
      .where(
        and(
          eq(decisions.agentId, agentId),
          before ? lt(decisions.id, before) : undefined,
        ),
      )
      .orderBy(desc(decisions.id))
      .limit(limit);
  }
}
