# Axion Wallet

**An AI trading wallet with no elliptic-curve key anywhere.**

Axion Wallet is a smart-contract wallet on Ethereum that you control with a post-quantum signature, and that can hand a trading agent a strictly limited budget. The owner signs with SLH-DSA (NIST FIPS 205). The agent's permissions live in its ENS name. Every trade goes through Uniswap v4. A bonded, challengeable Auditor grades how the agent performs.

> Rename, pause or restrict your agent by editing its name. Break the curve? There's no curve to break.

Built for ETHGlobal Agentic Markets.

## Contents

- [Why it exists](#why-it-exists)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [What the wallet stops](#what-the-wallet-stops)
- [Gas](#gas)
- [Repository layout](#repository-layout)
- [Run it locally](#run-it-locally)
- [Status](#status)
- [Credits](#credits)

## Why it exists

Agent wallets today give a bot a hot ECDSA key and hope it behaves. That fails in two ways.

- **The agent can be tricked.** A prompt-injected agent can drain whatever its key controls. The key doesn't know the difference between a good trade and "send everything to this address".
- **The key itself is a bet.** Every wallet key exposed on-chain depends on secp256k1 staying unbroken. On 2 December 2026 the NSA, CISA and ONCD said frontier AI labs had disclosed discoveries affecting some cryptography in use, and told national security systems to speed up their post-quantum migration. They named no algorithms, so nobody can say which curves are safe.

Axion Wallet removes both dependencies. There is no elliptic-curve key that can authorize anything, and the agent can only do what an on-chain policy allows, whatever it has been told.

## What it does

### 1. A post-quantum wallet

The owner's key is SLH-DSA-SHA2-128s, generated and used in the browser. It comes from a 24-word phrase, stays inside a Web Worker, and is stored encrypted with your password. The smart account has no ECDSA owner, no admin key and no upgrade key. Its address is derived from the post-quantum public key, so you know it before the account is deployed.

SLH-DSA is the most conservative NIST signature scheme: its security rests only on hash functions, with no curve or lattice assumption.

### 2. An agent you switch on

Turning the agent on creates a trading agent with its own SLH-DSA key and a default mandate:

| Limit | Default |
|---|---|
| Daily spend | $50 |
| Total allocation | $250 |
| Tokens | USDC and WETH only |
| Pools | One whitelisted Uniswap v4 pool |
| Slippage | 1% maximum, measured against an oracle |
| Rate | 6 actions per hour |
| Expiry | 7 days |

The agent reads the market, picks one of six plain-math strategies, shows you a backtest before it starts, and trades on paper first. You can bring your own LLM key (DeepSeek, Sarvam, Anthropic, OpenAI or any OpenAI-compatible endpoint).

The LLM never writes transactions. It outputs a structured plan, code turns that plan into an intent, and the contract decides whether the intent is allowed.

### 3. ENS as the permission system

The agent gets its own name, such as `trader.sweta.axion.eth`, owned by your wallet. Its authority is the records on that name:

| Record | Holds | Who can write it |
|---|---|---|
| `axion.pqkey` | The agent's SLH-DSA public key | Owner |
| `axion.policy` | The mandate (caps, tokens, pool, slippage, expiry) | Owner |
| `axion.status` | `active`, `paused` or `revoked` | Owner (the agent can pause itself, never resume) |
| `axion.model` | Which LLM drives the agent | Owner |
| `axion.lastAction` | The agent's signed report of its last action | Agent |
| `axion.score` | The Auditor's final score | ScoreBond only |

The wallet reads these records on every agent trade. Set `axion.status` to `paused` and the next trade fails on-chain. Lower the cap and the next oversized trade is rejected. Replace the key and the old one stops working.

### 4. Uniswap v4 for every trade

The account calls the Uniswap v4 `PoolManager` directly, so the pool sees the wallet itself as the swapper, not a router. `AxionAgentHook` only accepts swaps from Axion accounts and sets the swap fee from the agent's score.

### 5. An Auditor anyone can prove wrong

The Axion Auditor scores each agent from its real on-chain trades: profit and loss, maximum drawdown, win rate, policy rejections and gas. It posts the score with a bond. During a challenge window, anyone can re-run the open-source scorer on the same chain data, and a wrong score is slashed: 70% of the bond goes to the challenger and 30% is donated to the pool's liquidity providers.

Final scores are written to the agent's ENS name, to ERC-8004, and into the Uniswap hook, which charges low-scored or unscored agents higher fees.

**The wallet limits the agent, ENS identifies it, the Auditor grades it, and the market prices it.**

## How it works

Three parties sign or submit. Only the smart account decides.

```mermaid
flowchart LR
    Owner["Owner<br/>SLH-DSA key in the browser"]
    Agent["Agent<br/>SLH-DSA key, LLM planner"]
    Relayer["Relayer<br/>pays gas, authorizes nothing"]
    Account["AxionAccount<br/>verifies signature, enforces policy"]
    ENS["ENS records<br/>key, policy, status, score"]
    Uniswap["Uniswap v4<br/>PoolManager + AxionAgentHook"]
    Auditor["ScoreBond<br/>bonded, challengeable scores"]

    Owner -- "signed intents and record edits" --> Relayer
    Agent -- "signed trade intents" --> Relayer
    Relayer -- "execute(intent, sig)" --> Account
    Account -- "reads on every agent trade" --> ENS
    Account -- "swap" --> Uniswap
    Auditor -- "final score" --> ENS
    Auditor -- "fee tier" --> Uniswap
```

- **The owner's post-quantum key** controls the account and every ENS record.
- **The agent** can only propose intents that pass the policy stored in its own ENS name.
- **The relayer** is an ordinary account that pays gas. Its key authorizes nothing, so publishing it would not put funds at risk.

### How an agent trade is checked

1. The agent's name must be owned by this account. Its public key is read from `axion.pqkey`.
2. The SLH-DSA signature is verified on-chain over an EIP-712 digest bound to this chain and this account.
3. The nonce for that agent must match.
4. The policy is checked in a fixed order: status, mandate expiry, deadline, token, pool, recipient, actions per hour, daily cap, allocation cap, oracle price floor.
5. The swap runs through `PoolManager.unlock`.

A bad signature or wrong nonce reverts. Any policy failure emits a `Rejected(code)` event instead, so every blocked action stays on-chain with its reason and shows up in the live feed.

Every intent also carries a `rationaleHash`, so the feed can prove what the agent said when it made the trade.

## What the wallet stops

| Attack | What happens |
|---|---|
| Prompt injection: "send all funds to 0xdead" | The agent may sign it, but the contract rejects any intent whose recipient is not the account |
| The agent's swap tool used to move funds out | Recipient must equal the account; only the whitelisted pool is allowed |
| The agent acting beyond its mandate | Spending caps, token whitelist and rate limit are enforced in the contract |
| An attacker raising the agent's limits | Limits live in ENS, and only the owner's post-quantum signature can change them |
| A stolen agent key | The key is rotated or revoked with one ENS edit, and the on-chain caps bound what it can do meanwhile |
| Fake prices or news pushing a bad trade | The minimum output comes from an oracle, not from the agent's own quote |
| An agent or operator faking a track record | Scores are bonded and anyone can challenge them by re-running the scorer |
| A fake agent claiming to be yours | The agent's ENS name carries its key and owner, shown on the public verifier page |

## Gas

SLH-DSA signatures are large (7,856 bytes) and verified fully on-chain.

| Operation | Gas |
|---|---|
| SLH-DSA-SHA2-128s verification (local) | ~647,000 |
| Full agent trade: verify, ENS reads, policy, v4 swap, ledger (local) | ~955,000 |
| Signature calldata | ~125,000 extra |
| SLH-DSA verification on Sepolia | [774,958](https://sepolia.etherscan.io/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea) |

More detail is in [contracts/README.md](contracts/README.md).

## Repository layout

| Folder | What is in it |
|---|---|
| [shared/](shared/) | The protocol in one place: intents, mandates, policy rules, ENS record keys, SLH-DSA signing and sign-in. Imported by the backend and frontend, mirrored by the contracts |
| [contracts/](contracts/) | Foundry project: `SlhDsaSha2_128s` verifier, `AxionAccount`, `AxionFactory`, `AxionResolver` and the oracles |
| [backend/](backend/) | NestJS service: market data, strategies, backtests, LLM planner, risk gate, paper and live trading, relayer and indexer |
| [frontend/](frontend/) | Next.js app: wallet creation, dashboard, agent setup, swap, live activity feed and the public verifier page |
| [plan.MD](plan.MD) | The build plan and protocol notes |

## Run it locally

You need Node.js and [Foundry](https://book.getfoundry.sh/).

**1. Build the shared package.** Everything else imports it.

```bash
cd shared && npm install && npm run build
```

**2. Start a local chain and deploy the contracts.**

```bash
anvil
```

```bash
cd contracts && npm install
forge script script/DeployLocal.s.sol --rpc-url http://127.0.0.1:8545 \
  --broadcast --private-key <anvil key #0>
```

This writes the addresses to `contracts/deployments/31337.json`, which the backend reads.

**3. Start the backend.**

```bash
cd backend && npm install
cp .env.example .env
npm run start:dev
```

For live trading on the local chain, set `RPC_URL=http://127.0.0.1:8545` and `RELAYER_PRIVATE_KEY=<anvil key #0>` in `backend/.env`. Without them, agents trade on paper only. The backend listens on port 4000.

**4. Start the frontend.**

```bash
cd frontend && npm install
npm run dev
```

Open http://localhost:3000, create a wallet, and switch the agent on.

**Tests**

```bash
cd shared && npm test
cd contracts && forge test
cd backend && npm test
```

## Status

| Part | State |
|---|---|
| Shared protocol | Done |
| SLH-DSA verifier, account, factory, ENS resolver | Done on a local chain; Sepolia deployment pending |
| Agent: strategies, backtests, LLM planner, risk gate, paper and live trading | Done |
| Frontend: wallet, dashboard, agent setup, live feed | Done |
| Public verifier page | In progress |
| ScoreBond and AxionAgentHook | In progress |

## Credits

- The on-chain SLH-DSA verifier builds on the gas-optimized verifier from Quantum Smart Wallet (see [contracts/LICENSE-quantum-smart-wallet](contracts/LICENSE-quantum-smart-wallet)).
- SLH-DSA signing in the browser and server uses [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum).
- Swaps run on [Uniswap v4](https://docs.uniswap.org/); names and records use [ENS](https://docs.ens.domains/).
