import { isAddress, isHex } from 'viem';
import { z } from 'zod';

/** `KEY=` in .env arrives as ''. Treat it as not set. */
const optional = () =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined));

/** A setting with a default, where an empty value means the default too. */
const withDefault = (fallback: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => v || fallback);

const address = (fallback: string) =>
  withDefault(fallback).refine(
    (v) => isAddress(v, { strict: false }),
    'must be an address',
  );

/**
 * Every setting the backend reads, validated at startup. Secrets have no defaults in
 * production; in development missing ones come from data/dev-secrets.json (see secrets.ts).
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    DATABASE_FILE: z.string().default('data/axion.db'),
    DATABASE_JOURNAL_MODE: z.enum(['wal', 'delete']).default('wal'),

    JWT_SECRET: optional(),
    /** base64 of 32 random bytes: encrypts users' LLM keys at rest. */
    KEY_ENCRYPTION_KEY: optional(),

    /** Host of the web app, shown in the sign-in message the owner signs. */
    AUTH_DOMAIN: z.string().default('localhost:3000'),
    CHAIN_ID: z.coerce.number().int().default(11_155_111),
    /** From contracts/script/Deploy.s.sol. Until then accounts get placeholder addresses. */
    FACTORY_ADDRESS: address('0x0000000000000000000000000000000000000f00'),
    ACCOUNT_IMPLEMENTATION: address(
      '0x0000000000000000000000000000000000000a00',
    ),
    USDC_ADDRESS: address('0x1c7d4b196cb0c7b01d743fbc6116a902379c7238'),
    WETH_ADDRESS: address('0xfff9976782d46cc05630d1f6ebab18b2324d6b14'),
    POOL_ID: withDefault(`0x${'00'.repeat(32)}`).refine(
      (v) => isHex(v) && v.length === 66,
      'must be 32 bytes of hex',
    ),

    /**
     * Live trading. The deployment file comes from contracts/script (DeployLocal or Deploy) and
     * overrides the addresses above. Without RPC_URL and RELAYER_PRIVATE_KEY agents trade on paper only.
     */
    DEPLOYMENT_FILE: optional(),
    RPC_URL: optional(),
    /** Pays gas for relayed transactions and nothing else. Never the owner's or an agent's key. */
    RELAYER_PRIVATE_KEY: optional(),
    /** Push market prices to a FeedOracle the relayer feeds (test networks). */
    ORACLE_FEEDER: z.stringbool().default(true),
    /** Keep the test pool at the oracle price before each live trade (needs mintable test tokens). */
    POOL_KEEPER: z.stringbool().default(true),
    /** Let accounts mint test USDC and WETH (needs mintable test tokens). */
    FAUCET: z.stringbool().default(true),
    INDEXER_ENABLED: z.stringbool().default(true),
    /** Blocks per eth_getLogs call. Free RPC plans cap this (some at 10): set it to the plan's limit. */
    INDEXER_BATCH_BLOCKS: z.coerce.number().int().min(1).max(100_000).default(2_000),
    /** How often to poll for receipts, in ms. About 1,000 on a local chain, 4,000 on a public testnet. */
    RPC_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(1_000),
    /**
     * A keyless RPC anyone may use, given to browsers so they can re-run the scorer without
     * this server, and used here for wide eth_getLogs ranges. Never put a URL with a key here.
     * Sepolia has a default; other chains have none.
     */
    PUBLIC_RPC_URL: optional(),

    /** The server's own model, used by agents whose owner added no key. */
    LLM_PROVIDER: z
      .enum(['deepseek', 'sarvam', 'openai', 'anthropic', 'litellm'])
      .default('deepseek'),
    LLM_MODEL: optional(),
    DEEPSEEK_API_KEY: optional(),
    DEEPSEEK_BASE_URL: z.string().url().default('https://api.deepseek.com'),
    SARVAM_API_KEY: optional(),
    SARVAM_BASE_URL: z.string().url().default('https://api.sarvam.ai/v2'),
    OPENAI_API_KEY: optional(),
    ANTHROPIC_API_KEY: optional(),
    LITELLM_BASE_URL: optional().refine((v) => {
      if (!v) return true;
      try {
        const url = new URL(v);
        return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
      } catch {
        return false;
      }
    }, 'must be an HTTPS OpenAI-compatible base URL without credentials'),
    LITELLM_VIRTUAL_KEY: optional(),
    /** Model calls per account per UTC day on the server's own key. */
    DEMO_LLM_CALLS_PER_DAY: z.coerce.number().int().min(0).default(40),

    NEWSAPI_KEY: optional(),
    /** NewsData.io: crypto headlines for sentiment (preferred over NewsAPI when set). */
    NEWS_DATA_API_KEY: optional(),
    /** CoinMarketCap: the ticker tape's prices and 24h changes. */
    CMC_API_KEY: optional(),
    /** Twelve Data: candles and price when the exchange API is unreachable. */
    TWELVE_DATA_API_KEY: optional(),
    MARKET_API_URL: z.string().url().default('https://data-api.binance.vision'),
    MARKET_SYMBOL: z.string().default('ETHUSDC'),
    /** Runs the paper-trading loop. Off in tests, which drive ticks by hand. */
    TRADER_ENABLED: z.stringbool().default(true),

    OBSERVE_APP_KEY: optional(),
    OBSERVE_APP_SECRET: optional(),
  })
  .superRefine((env, ctx) => {
    if (env.LLM_PROVIDER === 'litellm') {
      for (const key of ['LITELLM_BASE_URL', 'LITELLM_VIRTUAL_KEY'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'required for LiteLLM' });
      }
    }
    if (
      env.RELAYER_PRIVATE_KEY &&
      !/^0x[0-9a-fA-F]{64}$/.test(env.RELAYER_PRIVATE_KEY)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['RELAYER_PRIVATE_KEY'],
        message: 'must be 32 bytes of 0x hex',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (!env.JWT_SECRET)
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'required in production',
      });
    if (!env.KEY_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['KEY_ENCRYPTION_KEY'],
        message: 'required in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (i) => `  ${i.path.join('.')}: ${i.message}`,
    );
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
