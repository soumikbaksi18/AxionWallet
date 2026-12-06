# Axion Wallet — Build Plan

I'm building Axion Wallet for ETHGlobal Agentic Markets: an AI trading wallet with no elliptic-curve key anywhere. The owner signs with SLH-DSA, the agent trades under limits stored in its ENS name, every swap goes through Uniswap v4, and an Auditor posts bonded, challengeable performance scores that set the agent's fees.

I'm building in this order. I don't start a phase until the previous checkpoint passes. Phase 2 is my minimum demo; everything after it raises the ceiling.

**Targets:** Agentic Markets finalist, ENS (Best Integration of AI Agents with ENSv2), Uniswap (Build with Uniswap).

---

## Phase 1 — Gas benchmark (first 2–3 hours)

- [ ] Port the Solidity SLH-DSA-SHA2-128s verifier from Quantum Smart Wallet (not writing one from scratch).
- [ ] Verify one signature on Sepolia.
- [ ] Record gas used and calldata size (signature is ~7.8 KB).

**Checkpoint:** verification fits in one Sepolia transaction. If it doesn't, I develop on an Anvil fork and find a cheaper verification path before building anything else.

## Phase 2 — PQ wallet + one swap (minimum demo)

- [ ] Rust SLH-DSA compiled to WASM: keygen, sign, verify in the browser.
- [ ] Wallet creation: 24-word mnemonic → HKDF → 48 bytes of SLH-DSA seed material.
- [ ] Encrypt the key with a password (PBKDF2 + AES-GCM) and store it in IndexedDB.
- [ ] Import from mnemonic: same words → same key → same address.
- [ ] Factory deploys the account at a CREATE2 address derived from the PQ public key. No ECDSA owner, admin or upgrade key.
- [ ] `execute(intent, sig)` called by a relayer EOA that only pays gas.
- [ ] Policy rejections emit a `Rejected` event instead of reverting, so they stay on-chain.

**Checkpoint:** one owner-signed Uniswap v4 swap on Sepolia, with a tx hash.

## Phase 3 — ENS as the permission system

- [ ] Register `axion.eth` (or a Sepolia test name) and issue `<user>.axion.eth` to each wallet, owned by the PQ account.
- [ ] Agent toggle spawns `trader.<user>.axion.eth` with records:
  - `axion.pqkey` — agent's SLH-DSA public key
  - `axion.policy` — ABI-encoded mandate
  - `axion.status` — active / paused / revoked
- [ ] Account reads those records on every agent trade, then verifies the signature and enforces the policy.
- [ ] Access control: the agent can write `axion.lastAction` only. It can't touch its key, policy, status or score. Only ScoreBond writes `axion.score`.
- [ ] ERC-1271 `isValidSignature` with SLH-DSA, used for ENSIP-28 account consent.

**Checkpoint:** setting `axion.status = paused` makes the next agent trade fail on-chain.

## Phase 4 — Agent

- [ ] Agent key is server-held and SLH-DSA. I register it in ENS with my PQ key; rotating or revoking it is one ENS edit. On-chain policy caps what a stolen key can do.
- [ ] LLM outputs a structured intent (JSON), never raw calldata.
- [ ] Default mandate on toggle: $50/day cap, USDC/WETH only, one whitelisted pool, 1% max slippage, 7-day expiry.
- [ ] Contract enforces: cap, token and pool whitelist, `recipient == account`, minOut (from an oracle, not the agent's quote), deadline, nonce.
- [ ] One real strategy signal, e.g. volatility-sized DCA.
- [ ] `Rejected` reason codes mapped to MITRE ATLAS techniques (e.g. "Blocked: LLM Prompt Injection").

**Checkpoint:** one allowed trade and one rejected trade, both on-chain.

## Phase 5 — Frontend

- [ ] Wallet creation flow (keep it under 30 seconds).
- [ ] Dashboard with a "No ECDSA key exists for this wallet" badge, agent toggle and risk settings.
- [ ] Live feed: every agent action shown as executed or rejected, with the reason.
- [ ] Public verifier page: enter any agent name → PQ key, owner, limits, status and final score, read straight from ENS. This is my ENS live demo link.

**Checkpoint:** the full flow works end to end from the browser on Sepolia.

## Phase 6 — ScoreBond + AxionAgentHook

No trusted hardware for the Auditor. Scores are posted with a bond and settled by re-execution.

**Scorer**
- [ ] Open-source code that reads the agent's events from its registration block, for every account the operator's factory deployed.
- [ ] Computes: realized PnL in USD, max drawdown (sampled every N blocks, not only at trades), round-trip win rate, policy rejections, gas spent.
- [ ] Versioned with `scoreVersion`.

**`ScoreBond` contract**
- [ ] `postScore(agent, b0, b1, scoreHash, payloadPtr)` — called through the Auditor's Axion Wallet PQ account (SLH-DSA verified on-chain), with a bond.
- [ ] `challenge(scoreId)` — anyone, with a matching bond.
- [ ] `resolve(scoreId)` — 3-of-5 committee vote for the hackathon.
- [ ] `finalize(scoreId)` — after a 1-hour window, writes `axion.score` to ENS and posts an ERC-8004 validation response.
- [ ] Upheld challenge: poster's bond slashed, 70% to the challenger, 30% donated to the pool's LPs via `PoolManager.donate()`.
- [ ] `status(agent)` — tier, final or pending, slashed. The cheap lookup the hook reads.

**`AxionAgentHook` (Uniswap v4)**
- [ ] `beforeSwap`: reject anything that isn't a registered Axion Wallet PQ account.
- [ ] Read `ScoreBond.status` and return a dynamic fee: e.g. 0.05% for a high final score, 0.3% for unscored or expired, blocked if slashed.
- [ ] Create the pool with the dynamic-fee flag; mine the hook address with HookMiner.
- [ ] Axion Wallet account calls `PoolManager.unlock` and swaps directly, so the hook's `sender` is the agent account. Never trust an account passed in `hookData`.
- [ ] Never read ENS inside `beforeSwap`; read ScoreBond's cached status.
- [ ] Scores older than N days count as unscored.

**Verifier page**
- [ ] "Challenge" button: re-runs the scorer in the browser and calls `challenge` when the result differs.

**Checkpoint:** a deliberately wrong score gets challenged and slashed (30% to LPs), and the agent's next swap pays the unscored fee or is blocked.

## Phase 7 — Stretch: agent fleet

- [ ] Several strategy agents as subnames, ranked by their final `axion.score`.
- [ ] Burning a subname revokes that agent instantly.

---

## Submission

- [ ] Public repo, open source.
- [ ] README: setup, architecture, contract addresses, Sepolia tx links, SLH-DSA gas numbers.
- [ ] README section pointing to the exact Uniswap contracts and lines of code.
- [ ] README threat model + MITRE ATLAS coverage table (technique IDs checked on atlas.mitre.org).
- [ ] `FEEDBACK.md` at repo root + Uniswap Developer Feedback Form submitted with its link.
- [ ] ENS names registered on Sepolia and resolving; no hard-coded values.
- [ ] Live demo link (wallet + verifier page) and a ~4-minute demo video.
