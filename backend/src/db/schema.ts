import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type {
  AgentConfig,
  AgentState,
  ModelRef,
  StoredPlan,
} from '../agents/agent.types.js';

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

/** An Axion account that signed in with its SLH-DSA key. */
export const accounts = sqliteTable('accounts', {
  address: text().primaryKey(),
  publicKey: text('public_key').notNull().unique(),
  createdAt: createdAt(),
});

/** Sign-in challenges: single use, short-lived. */
export const authChallenges = sqliteTable('auth_challenges', {
  nonce: text().primaryKey(),
  payload: text().notNull(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
});

/** Owners' own LLM keys, encrypted with AES-256-GCM and bound to the account. */
export const llmKeys = sqliteTable(
  'llm_keys',
  {
    id: text().primaryKey(),
    account: text()
      .notNull()
      .references(() => accounts.address, { onDelete: 'cascade' }),
    provider: text().notNull(),
    label: text().notNull(),
    model: text().notNull(),
    baseUrl: text('base_url').notNull(),
    secret: text().notNull(),
    hint: text().notNull(),
    lastCheckedAt: integer('last_checked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('llm_keys_account_idx').on(t.account)],
);

/** Calls on the server's own model, per account and UTC day. */
export const llmUsage = sqliteTable(
  'llm_usage',
  {
    account: text().notNull(),
    day: text().notNull(),
    calls: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.account, t.day] })],
);

export const agents = sqliteTable(
  'agents',
  {
    id: text().primaryKey(),
    account: text()
      .notNull()
      .references(() => accounts.address, { onDelete: 'cascade' }),
    name: text().notNull(),
    status: text().$type<'draft' | 'active' | 'paused' | 'revoked'>().notNull(),
    mode: text().$type<'paper' | 'live'>().notNull(),
    timeframe: text().$type<'15m' | '1h' | '4h'>().notNull(),
    config: text({ mode: 'json' }).$type<AgentConfig>().notNull(),
    model: text({ mode: 'json' }).$type<ModelRef>().notNull(),
    plan: text({ mode: 'json' }).$type<StoredPlan>(),
    state: text({ mode: 'json' }).$type<AgentState>().notNull(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index('agents_account_idx').on(t.account, t.name)],
);

/** Paper positions (live ones are on-chain). */
export const positions = sqliteTable(
  'positions',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    openedAt: integer('opened_at').notNull(),
    entryPrice: real('entry_price').notNull(),
    qty: real().notNull(),
    costUsd: real('cost_usd').notNull(),
    stop: real().notNull(),
    takeProfit: real('take_profit').notNull(),
    closedAt: integer('closed_at'),
    exitPrice: real('exit_price'),
    proceedsUsd: real('proceeds_usd'),
    pnlUsd: real('pnl_usd'),
    exitReason: text('exit_reason'),
  },
  (t) => [
    index('positions_agent_idx').on(t.agentId, t.id),
    // At most one open position per agent, enforced by the database.
    uniqueIndex('positions_one_open_idx')
      .on(t.agentId)
      .where(sql`closed_at is null`),
  ],
);

/** Every decision the agent makes: the activity feed and the record the scorer reads. */
export const decisions = sqliteTable(
  'decisions',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    at: integer().notNull(),
    kind: text().$type<DecisionKind>().notNull(),
    verdict: text().$type<'executed' | 'rejected' | 'info'>().notNull(),
    code: text(),
    summary: text().notNull(),
    rationale: text(),
    rationaleHash: text('rationale_hash'),
    data: text({ mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [index('decisions_agent_idx').on(t.agentId, t.id)],
);

export type DecisionKind =
  | 'plan'
  | 'entry'
  | 'exit'
  | 'rejected'
  | 'skipped'
  | 'supervisor'
  | 'breaker'
  | 'data'
  | 'status';
export type DecisionRow = typeof decisions.$inferSelect;
export type AgentRow = typeof agents.$inferSelect;
export type PositionRow = typeof positions.$inferSelect;
