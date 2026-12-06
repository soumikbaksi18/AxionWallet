/**
 * The Phase 6 path against a running backend, printing a transaction link for each step:
 *
 *   agent trades in the hooked pool (pays the unscored fee) → an Auditor posts a deliberately
 *   wrong score with a bond → a challenger re-runs the scorer and challenges → three committee
 *   accounts re-run it and vote → the Auditor is slashed, 70% to the challenger and 30% donated
 *   to the pool's LPs → the agent still pays the unscored fee → an honest score is posted →
 *   after the challenge window it is finalized, written to axion.score in ENS, and the
 *   agent's next swap pays the lower fee.
 *
 * Every actor is an Axion account with its own SLH-DSA key, made here; the backend's relayer
 * only pays gas. The scorer runs in this process, from public chain data.
 *
 *   cd backend
 *   node scripts/score-flow.ts committee   # prints COMMITTEE=... for DeployPhase6 (sends nothing)
 *   node scripts/score-flow.ts             # the flow; run it again later if it stops to wait
 *
 * Env (all optional):
 *   API_URL       default http://localhost:4000
 *   APP_URL       the frontend, for the verifier link; default http://localhost:3000
 *   EXPLORER      default https://sepolia.etherscan.io
 *   SCORE_RPC_URL the RPC the scorer reads; default: the public RPC the backend advertises
 *   WAIT_SECONDS  wait this long for the challenge window before stopping; default 900
 *   STATE_FILE    where the test wallets and progress are kept; default data/score-flow.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  callFromJson,
  callToJson,
  challengeCalls,
  keypairFromSeed,
  newMnemonic,
  ownerCallsDigest,
  poolSwapEventAbi,
  postScoreCalls,
  scoreAgent,
  scoreBondAbi,
  seedFromMnemonic,
  signAuth,
  signOwnerCalls,
  TIER_NAMES,
  voteCall,
  type Call,
  type Score,
  type ScoreSource,
} from '@axion/shared';
import { createPublicClient, encodeFunctionData, formatUnits, http, parseEventLogs, type Hex } from 'viem';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const APP = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const EXPLORER = (process.env.EXPLORER ?? 'https://sepolia.etherscan.io').replace(/\/$/, '');
const WAIT_SECONDS = Number(process.env.WAIT_SECONDS ?? 900);
const STATE_FILE = process.env.STATE_FILE ?? new URL('../data/score-flow.json', import.meta.url).pathname;
const ROLES = ['trader', 'auditor', 'challenger', 'judge1', 'judge2', 'judge3', 'judge4', 'judge5'] as const;
const JUDGES = ROLES.filter((r) => r.startsWith('judge'));

type Role = (typeof ROLES)[number];
type Json = Record<string, any>;
type Wallet = { role: Role; secretKey: Uint8Array; publicKey: Hex; account: Hex; token: string };
type State = {
  suffix: string;
  mnemonics: Record<string, string>;
  traded?: string;
  wrongScoreId?: string;
  challenged?: string;
  slashed?: string;
  feeAfterSlash?: string;
  honestScoreId?: string;
  finalized?: string;
};

let state: State;
let step = 0;
const wallets = {} as Record<Role, Wallet>;

const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function done(title: string, tx?: string | null, ...extra: string[]) {
  step += 1;
  console.log(`\n${step}. ${title}`);
  if (tx) console.log(`   tx  ${txUrl(tx)}`);
  for (const line of extra) console.log(`   ${line}`);
}

async function signIn(w: Wallet): Promise<void> {
  const ch = await call(null, 'POST', '/auth/challenge', { publicKey: w.publicKey });
  const verified = await call(null, 'POST', '/auth/verify', {
    nonce: ch.challenge.nonce,
    signature: signAuth(ch.challenge, w.secretKey),
  });
  w.token = verified.accessToken;
  w.account = verified.account;
}

async function call(w: Wallet | null, method: string, path: string, body?: unknown): Promise<Json> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(w ? { authorization: `Bearer ${w.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // The access token lasts 15 minutes; a testnet run outlives it.
    if (res.status === 401 && w && attempt === 0) {
      await signIn(w);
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

async function loadWallets(): Promise<void> {
  if (existsSync(STATE_FILE)) {
    state = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State;
  } else {
    state = { suffix: Math.random().toString(36).slice(2, 8), mnemonics: {} };
    for (const role of ROLES) state.mnemonics[role] = newMnemonic();
    mkdirSync(new URL('../data/', import.meta.url).pathname, { recursive: true });
    save();
    console.log(`New test wallets saved to ${STATE_FILE} (test funds only)`);
  }
  for (const role of ROLES) {
    const kp = keypairFromSeed(await seedFromMnemonic(state.mnemonics[role]!));
    wallets[role] = { role, secretKey: kp.secretKey, publicKey: kp.publicKey, account: '0x', token: '' };
    await signIn(wallets[role]);
  }
}

async function main() {
  const mode = process.argv[2] ?? 'run';
  const chain = await call(null, 'GET', '/chain');
  if (!chain.live || !chain.deployment)
    throw new Error(`The backend at ${API} is not live: it needs the deployment file, RPC_URL and RELAYER_PRIVATE_KEY`);
  const d = chain.deployment as Json;
  const chainId: number = chain.chainId;
  await loadWallets();
  const committee = JUDGES.map((r) => wallets[r].account).join(',');

  if (mode === 'committee') {
    console.log('\nThe five committee accounts (Axion accounts; their addresses are fixed by their SLH-DSA keys):\n');
    console.log(`COMMITTEE=${committee}`);
    return;
  }
  if (!d.scoreBond || !d.hook)
    throw new Error(
      `ScoreBond is not in the backend's deployment. Deploy Phase 6 with COMMITTEE=${committee} and restart the backend.`,
    );
  const rpc = process.env.SCORE_RPC_URL ?? d.publicRpcUrl;
  if (!rpc) throw new Error('Set SCORE_RPC_URL: this chain has no public RPC configured');
  const client = createPublicClient({ transport: http(rpc) });
  const source: ScoreSource = {
    client,
    ens: d.ens,
    oracle: d.oracle,
    startBlock: BigInt(d.startBlock),
    baseToken: d.usdc,
    token: d.weth,
  };
  const bond = { address: d.scoreBond as Hex, abi: scoreBondAbi } as const;
  for (const r of JUDGES) {
    if (!(await client.readContract({ ...bond, functionName: 'isCommittee', args: [wallets[r].account] })))
      throw new Error(`${wallets[r].account} is not on ScoreBond's committee: it was deployed with other wallets than ${STATE_FILE}`);
  }
  const bondAmount = await client.readContract({ ...bond, functionName: 'bond' });
  console.log(`Backend ${API} · chain ${chainId} · ScoreBond ${d.scoreBond} · hook ${d.hook}`);

  /** Signs `calls` as the wallet's owner and has the backend relay them. */
  const batch = async (w: Wallet, calls: Call[]): Promise<Hex> => {
    const info = await call(w, 'GET', '/account');
    const head = await client.getBlock();
    const op = { calls, nonce: BigInt(info.ownerNonce), deadline: head.timestamp + 900n };
    const domain = { chainId, account: w.account };
    const signature = signOwnerCalls(op, domain, w.secretKey);
    const sent = await call(w, 'POST', '/account/owner-calls', {
      calls: calls.map(callToJson),
      nonce: op.nonce.toString(),
      deadline: op.deadline.toString(),
      signature,
    });
    return sent.tx;
  };
  /** Deploys the account if needed and tops it up from the faucet. */
  const ready = async (w: Wallet, fund: boolean): Promise<Json> => {
    let info = await call(w, 'GET', '/account');
    if (!info.deployed) {
      const label = `${w.role}-${state.suffix}`;
      const deployed = await call(w, 'POST', '/account/deploy', { label });
      console.log(`   ${deployed.ensName} → ${w.account}  ${txUrl(deployed.tx)}`);
    }
    if (fund && (info.balances?.usdc.amount ?? 0) < 100) await call(w, 'POST', '/account/faucet');
    info = await call(w, 'GET', '/account');
    return info;
  };
  /** The LP fee a transaction's swap paid, as the hook set it. */
  const feeOf = async (tx: Hex): Promise<string> => {
    const receipt = await client.waitForTransactionReceipt({ hash: tx });
    const swap = parseEventLogs({ abi: poolSwapEventAbi, logs: receipt.logs })[0];
    if (!swap) throw new Error(`No swap in ${tx}`);
    return `${(swap.args.fee / 10_000).toFixed(2)}%`;
  };
  /** Runs the scorer over the agent's history up to a block the RPC has safely passed. */
  const rescore = async (name: string, b1?: bigint): Promise<Score> =>
    scoreAgent(source, name, b1 ?? (await client.getBlockNumber()) - 3n);

  console.log('\nAccounts (each one an SLH-DSA key; deployed on first use):');
  const trader = wallets.trader;
  const traderInfo = await ready(trader, true);
  await ready(wallets.auditor, true);
  await ready(wallets.challenger, true);
  for (const r of JUDGES.slice(0, 3)) await ready(wallets[r], false);
  done('Auditor, challenger and three committee accounts are deployed');

  // The trader's agent, in the hooked pool.
  const list = (await call(trader, 'GET', '/agents')) as Json;
  let agent: Json | undefined = (Array.isArray(list) ? list : (list.items ?? [])).find((a: Json) => a.status !== 'revoked');
  if (!agent) {
    agent = await call(trader, 'POST', '/agents', {
      name: 'score demo',
      timeframe: '1h',
      config: { allocationUsd: 250, dailyCapUsd: 50, maxSlippageBps: 100, expiresAt: Date.now() + 7 * 86_400_000, maxActionsPerHour: 6 },
    });
  }
  const agentId: string = agent!.id;
  if (agent!.mode !== 'live') {
    if (!agent!.plan) await call(trader, 'POST', `/agents/${agentId}/plan`, {});
    const prep = await call(trader, 'POST', `/agents/${agentId}/live/prepare`, {});
    const op = { calls: (prep.calls as never[]).map(callFromJson), nonce: BigInt(prep.nonce), deadline: BigInt(prep.deadline) };
    const domain = { chainId, account: trader.account };
    if (ownerCallsDigest(op, domain) !== prep.digest) throw new Error('The server sent a digest that does not match its own calls');
    const live = await call(trader, 'POST', `/agents/${agentId}/live/activate`, {
      nonce: prep.nonce,
      deadline: prep.deadline,
      signature: signOwnerCalls(op, domain, trader.secretKey),
    });
    agent = live.agent;
    done(`Agent live as ${live.agentName}, with the hooked pool in its mandate`, live.tx);
  }
  const agentName = `${agent!.ensLabel ?? 'trader'}.${traderInfo.ensName}`;
  const probe = async (): Promise<Hex> => {
    const r = await call(trader, 'POST', `/agents/${agentId}/live/probe`, { usd: 5 });
    if (r.outcome !== 'executed') throw new Error(`The agent's trade was rejected (${r.code}): ${txUrl(r.tx)}`);
    return r.tx;
  };

  if (!state.traded) {
    state.traded = await probe();
    save();
  }
  done('Agent trade in the hooked pool, before any score', state.traded, `LP fee charged by AxionAgentHook: ${await feeOf(state.traded as Hex)}`);

  // ---- a wrong score is posted, challenged and slashed
  if (!state.slashed) {
    if (!state.wrongScoreId) {
      const honest = await rescore(agentName);
      const wrong = {
        ...honest,
        tier: 2,
        payload: honest.payload.replace(`"tier":${honest.tier}`, '"tier":2').replace(/"pnl":"[^"]*"/, '"pnl":"25.000000"'),
      };
      const tx = await batch(wallets.auditor, postScoreCalls({ scoreBond: d.scoreBond, bondToken: d.usdc, bond: bondAmount, score: wrong }));
      state.wrongScoreId = (await client.readContract({ ...bond, functionName: 'openScore', args: [honest.agent] })).toString();
      save();
      done(
        `Auditor posted a wrong score (#${state.wrongScoreId}) with a ${formatUnits(bondAmount, 6)} USDC bond`,
        tx,
        `claimed:  tier high, pnl +25.000000`,
        `scorer:   tier ${TIER_NAMES[honest.tier]}, pnl ${formatUnits(honest.pnl, 6)}`,
      );
    }
    const id = BigInt(state.wrongScoreId);
    const posted = await call(null, 'GET', `/scores/${id}`);
    const mine = await rescore(agentName, BigInt(posted.b1));
    const wrong = mine.payload !== posted.payload || mine.tier !== posted.tier;
    if (!wrong) throw new Error(`Score #${id} matches the scorer; nothing to challenge`);
    if (!state.challenged) {
      state.challenged = await batch(wallets.challenger, challengeCalls({ scoreBond: d.scoreBond, bondToken: d.usdc, bond: bondAmount, scoreId: id }));
      save();
    }
    done('Challenger re-ran the scorer, got a different payload, and challenged with a matching bond', state.challenged);

    let last: Hex = '0x';
    for (const r of JUDGES.slice(0, 3)) {
      const w = wallets[r];
      if (await client.readContract({ ...bond, functionName: 'voted', args: [id, w.account] })) continue;
      const verdict = await rescore(agentName, BigInt(posted.b1));
      last = await batch(w, [voteCall(d.scoreBond, id, verdict.payload !== posted.payload || verdict.tier !== posted.tier)]);
      console.log(`   ${r} voted "wrong"  ${txUrl(last)}`);
    }
    const receipt = await client.waitForTransactionReceipt({ hash: last });
    const events = parseEventLogs({ abi: scoreBondAbi, logs: receipt.logs });
    const slash = events.find((e) => e.eventName === 'ScoreSlashed');
    if (!slash || slash.eventName !== 'ScoreSlashed') throw new Error(`The third vote did not slash: ${txUrl(last)}`);
    state.slashed = last;
    save();
    done(
      'Committee voted 3 of 5: the score is wrong, the Auditor is slashed',
      last,
      `to the challenger: ${formatUnits(slash.args.toChallenger, 6)} USDC (70%)`,
      `to the pool's LPs: ${formatUnits(slash.args.toLps, 6)} USDC (30%), ${events.some((e) => e.eventName === 'Donated') ? 'donated through PoolManager.donate' : 'held for donate()'}`,
    );
  }
  if (!state.feeAfterSlash) {
    state.feeAfterSlash = await probe();
    save();
  }
  done('Agent trade after the slash: still the unscored fee', state.feeAfterSlash, `LP fee: ${await feeOf(state.feeAfterSlash as Hex)}`);

  // ---- an honest score is posted and finalized
  let honestTx: Hex | null = null;
  if (!state.honestScoreId) {
    const honest = await rescore(agentName);
    honestTx = await batch(wallets.challenger, postScoreCalls({ scoreBond: d.scoreBond, bondToken: d.usdc, bond: bondAmount, score: honest }));
    state.honestScoreId = (await client.readContract({ ...bond, functionName: 'openScore', args: [honest.agent] })).toString();
    save();
  }
  const honestId = BigInt(state.honestScoreId);
  const posted = await call(null, 'GET', `/scores/${honestId}`);
  done(`Honest score #${honestId} posted by another Axion account`, honestTx, `payload: ${posted.payload}`);

  if (!state.finalized) {
    const remaining = async () => Math.ceil(posted.windowEndsAt / 1000) - Number((await client.getBlock()).timestamp);
    let left = await remaining();
    if (left > WAIT_SECONDS) {
      console.log(`\nThe challenge window is open for another ${Math.ceil(left / 60)} minutes.`);
      console.log(`Anyone can re-run the scorer and challenge until then. Run this script again after ${new Date(posted.windowEndsAt).toLocaleTimeString()} to finalize.`);
      return;
    }
    while (left > 0) {
      console.log(`   waiting ${left}s for the challenge window to close...`);
      await sleep(Math.min(left, 30) * 1000);
      left = await remaining();
    }
    state.finalized = await batch(wallets.challenger, [
      { target: d.scoreBond, value: 0n, data: encodeFunctionData({ abi: scoreBondAbi, functionName: 'finalize', args: [honestId, posted.payload] }) },
    ]);
    save();
  }
  const verified = await call(null, 'GET', `/verify/${agentName}`);
  done(
    'Window passed with no challenge: the score is final and written to axion.score in ENS',
    state.finalized,
    `tier ${verified.scoring.tierName}; the account's fee is now ${verified.scoring.feePercent}%`,
  );

  const after = await probe();
  done('Agent trade with a final score', after, `LP fee charged by AxionAgentHook: ${await feeOf(after)}`);

  console.log(`\nVerifier: ${APP}/verify?name=${agentName}`);
  console.log(`API:      ${API}/verify/${agentName}`);
}

main().catch((e: Error) => {
  console.error(`\nStopped after step ${step}: ${e.message}`, (e as { cause?: unknown }).cause ?? "");
  process.exit(1);
});
