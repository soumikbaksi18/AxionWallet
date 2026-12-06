/**
 * The whole demo path against a running backend, printing a transaction link for each step:
 *
 *   create wallet → deploy account + name → faucet → owner swap → take an agent live
 *   (creates trader.<label>.<root>) → allowed agent trade → pause in ENS → rejected trade
 *
 * It talks to the backend over HTTP exactly as the browser does: the owner key is made here
 * and never leaves this process; the relayer in the backend pays gas.
 *
 *   cd backend && node scripts/sepolia-flow.ts
 *
 * Env (all optional):
 *   API_URL        default http://localhost:4000
 *   APP_URL        the frontend, for the verifier link; default http://localhost:3000
 *   LABEL          the account's name label; default demo-<random>
 *   AXION_MNEMONIC reuse a wallet; otherwise a new one is made and saved under data/
 *   EXPLORER       default https://sepolia.etherscan.io
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  callFromJson,
  intentFromJson,
  isValidMnemonic,
  keypairFromSeed,
  newMnemonic,
  ownerCallsDigest,
  seedFromMnemonic,
  signAuth,
  signIntent,
  signOwnerCalls,
} from '@axion/shared';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const APP = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const EXPLORER = (process.env.EXPLORER ?? 'https://sepolia.etherscan.io').replace(/\/$/, '');
const WALLET_FILE = new URL('../data/sepolia-flow-wallet.json', import.meta.url).pathname;

type Json = Record<string, any>;

let token = '';
let secretKey: Uint8Array;
let publicKey: `0x${string}`;
let step = 0;

const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;

function done(title: string, tx?: string | null, extra?: string) {
  step += 1;
  console.log(`\n${step}. ${title}`);
  if (tx) console.log(`   tx  ${txUrl(tx)}`);
  if (extra) console.log(`   ${extra}`);
}

async function signIn(): Promise<Json> {
  const ch = await call('POST', '/auth/challenge', { publicKey }, false);
  const verified = await call(
    'POST',
    '/auth/verify',
    { nonce: ch.challenge.nonce, signature: signAuth(ch.challenge, secretKey) },
    false,
  );
  token = verified.accessToken;
  return verified;
}

async function call(method: string, path: string, body?: unknown, auth = true): Promise<Json> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // The access token lasts 15 minutes; a slow testnet run can outlive it.
    if (res.status === 401 && auth && attempt === 0) {
      await signIn();
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) {
      const message = Array.isArray(json.message) ? json.message.join('; ') : json.message;
      throw new Error(`${method} ${path} → ${res.status}: ${message ?? 'request failed'}`);
    }
    return json;
  }
}

/** Fetches a batch to sign, checks its digest locally, signs it as the owner, posts it back. */
async function signedBatch(
  account: `0x${string}`,
  chainId: number,
  preparePath: string,
  applyPath: string,
  body: Json = {},
  wrap: (s: Json) => Json = (s) => s,
): Promise<Json> {
  const prep = await call('POST', preparePath, body);
  const op = {
    calls: (prep.calls as never[]).map(callFromJson),
    nonce: BigInt(prep.nonce),
    deadline: BigInt(prep.deadline),
  };
  const domain = { chainId, account };
  if (ownerCallsDigest(op, domain) !== prep.digest)
    throw new Error('The server sent a digest that does not match its own calls');
  const signature = signOwnerCalls(op, domain, secretKey);
  return call('POST', applyPath, wrap({ nonce: prep.nonce, deadline: prep.deadline, signature }));
}

async function wallet(): Promise<string> {
  let mnemonic = process.env.AXION_MNEMONIC?.trim();
  if (!mnemonic && existsSync(WALLET_FILE)) {
    mnemonic = (JSON.parse(readFileSync(WALLET_FILE, 'utf8')) as { mnemonic: string }).mnemonic;
    console.log(`Reusing the test wallet in ${WALLET_FILE}`);
  }
  if (!mnemonic) {
    mnemonic = newMnemonic();
    mkdirSync(new URL('../data/', import.meta.url).pathname, { recursive: true });
    writeFileSync(WALLET_FILE, JSON.stringify({ mnemonic }, null, 2), { mode: 0o600 });
    console.log(`New test wallet saved to ${WALLET_FILE} (test funds only)`);
  }
  if (!isValidMnemonic(mnemonic)) throw new Error('AXION_MNEMONIC is not a valid 24-word phrase');
  return mnemonic;
}

async function main() {
  const chain = await call('GET', '/chain', undefined, false);
  if (!chain.live || !chain.deployment)
    throw new Error(
      `The backend at ${API} is not live: it needs the deployment file, RPC_URL and RELAYER_PRIVATE_KEY`,
    );
  const chainId: number = chain.chainId;
  const root: string = chain.deployment.rootName;
  console.log(`Backend ${API} · chain ${chainId} · factory ${chain.factory} · relayer ${chain.relayer}`);

  const kp = keypairFromSeed(await seedFromMnemonic(await wallet()));
  secretKey = kp.secretKey;
  publicKey = kp.publicKey;
  const { account } = (await signIn()) as { account: `0x${string}` };
  let info = await call('GET', '/account');
  done('Wallet created: SLH-DSA key, no ECDSA key', null, `account ${account} (address known before deployment)`);

  let label: string = info.label;
  if (!info.deployed) {
    label = (process.env.LABEL ?? `demo-${Math.random().toString(36).slice(2, 8)}`).toLowerCase();
    const available = await call('GET', `/chain/names/${label}`, undefined, false);
    if (!available.available) throw new Error(`${label}.${root} is taken: set LABEL to another name`);
    const deployed = await call('POST', '/account/deploy', { label });
    done(`Account deployed with ${deployed.ensName}`, deployed.tx);
  } else {
    done(`Account already deployed as ${info.ensName}`);
  }

  if (chain.faucet && (info.balances?.usdc.amount ?? 0) < 100) {
    const faucet = await call('POST', '/account/faucet');
    done('Faucet: 1,000 test USDC and 0.5 test WETH', faucet.txs[0], `and ${txUrl(faucet.txs[1])}`);
  }

  const q = await call('GET', '/account/quote?tokenIn=usdc&amount=10&slippageBps=100');
  const swap = await call('POST', '/account/swap', {
    intent: q.intent,
    signature: signIntent(intentFromJson(q.intent), { chainId, account }, secretKey).signature,
  });
  done('Owner swap on Uniswap v4: 10 USDC → WETH, signed with SLH-DSA', swap.tx, `expected ${q.expectedOut} WETH`);

  const agents = (await call('GET', '/agents')) as Json;
  const list: Json[] = Array.isArray(agents) ? agents : (agents.items ?? []);
  let agent = list.find((a) => a.status !== 'revoked');
  if (!agent) {
    agent = await call('POST', '/agents', {
      name: 'sepolia demo',
      timeframe: '1h',
      config: {
        allocationUsd: 250,
        dailyCapUsd: 50,
        maxSlippageBps: 100,
        expiresAt: Date.now() + 7 * 86_400_000,
        maxActionsPerHour: 6,
      },
    });
  }
  const agentId: string = agent!.id;
  if (agent!.mode !== 'live') {
    if (!agent!.plan) await call('POST', `/agents/${agentId}/plan`, {});
    const live = await signedBatch(
      account,
      chainId,
      `/agents/${agentId}/live/prepare`,
      `/agents/${agentId}/live/activate`,
    );
    done(`Agent live as ${live.agentName}: subname, key, mandate, status and model in one signed batch`, live.tx);
    agent = live.agent;
  } else if (agent!.status === 'paused') {
    const resumed = await signedBatch(
      account,
      chainId,
      `/agents/${agentId}/live/records/prepare`,
      `/agents/${agentId}/live/records`,
      { status: 'active' },
      (s) => ({ change: { status: 'active' }, ...s }),
    );
    done('Agent resumed in ENS (it was paused by an earlier run)', resumed.tx);
  }
  info = await call('GET', '/account');
  const agentName = `${agent!.ensLabel ?? 'trader'}.${info.ensName}`;

  const allowed = await call('POST', `/agents/${agentId}/live/probe`, { usd: 5 });
  if (allowed.outcome !== 'executed')
    throw new Error(`Expected the agent's trade to execute, but the contract said ${allowed.code}: ${txUrl(allowed.tx)}`);
  done('Allowed agent trade: $5 of WETH, signed by the agent, checked against its ENS records', allowed.tx);

  const paused = await signedBatch(
    account,
    chainId,
    `/agents/${agentId}/live/records/prepare`,
    `/agents/${agentId}/live/records`,
    { status: 'paused' },
    (s) => ({ change: { status: 'paused' }, ...s }),
  );
  done('Owner set axion.status = paused in ENS', paused.tx);

  const rejected = await call('POST', `/agents/${agentId}/live/probe`, { usd: 5 });
  if (rejected.outcome !== 'rejected')
    throw new Error(`Expected a rejection after the pause, but the trade executed: ${txUrl(rejected.tx)}`);
  done(`Rejected agent trade: the contract emitted Rejected(${rejected.code})`, rejected.tx);

  console.log(`\nVerifier: ${APP}/verify?name=${agentName}`);
  console.log(`API:      ${API}/verify/${agentName}`);
}

main().catch((e: Error) => {
  console.error(`\nStopped after step ${step}: ${e.message}`);
  process.exit(1);
});
