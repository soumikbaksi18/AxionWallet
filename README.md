# Axion Wallet

![Axion Wallet: your agent trades, you hold the rules. Signed with SLH-DSA, limits in its ENSv2 name, every trade through Uniswap v4](.github/assets/00-cover.jpg)

**Post-quantum AI trading wallet. No ECDSA. Permissions in ENSv2. Trades on Uniswap v4.**

Axion Wallet is a smart-contract wallet on Ethereum that you control with a post-quantum signature, and that can hand a trading agent a strictly limited budget. The owner signs with SLH-DSA (NIST FIPS 205). The agent's permissions live in its ENSv2 name. Every trade goes through Uniswap v4. A bonded, challengeable Auditor grades how the agent performs.

> Rename, pause or restrict your agent by editing its name. Break the curve? There's no curve to break.

Built for ETHGlobal Agentic Markets. [Read the web documentation](https://axion-wallet.vercel.app/docs).

## Live demo

| | Link |
|---|---|
| App | https://axion-wallet.vercel.app |
| Verifier, agent with identity records | [trader.test.axion.eth](https://axion-wallet.vercel.app/verify?name=trader.test.axion.eth): signed account consent, ERC-8004 entry #12066 verified both ways, payment preference |
| Verifier, agent with a final score | [trader.trader-o4rkua.axion.eth](https://axion-wallet.vercel.app/verify?name=trader.trader-o4rkua.axion.eth): fair tier, pays 0.15% per swap |
| Verifier, an account and its agents | [test.axion.eth](https://axion-wallet.vercel.app/verify?name=test.axion.eth) |
| API | https://axionwallet-demo-api.azurewebsites.net, e.g. [`/verify/trader.test.axion.eth`](https://axionwallet-demo-api.azurewebsites.net/verify/trader.test.axion.eth) |

The verifier needs no sign-in and reads Sepolia at request time. The hosted API runs without a relayer key, so it serves the verifier and paper trading only; live trading on Sepolia needs a backend run with `RPC_URL` and `RELAYER_PRIVATE_KEY` (see [SEPOLIA.md](SEPOLIA.md)).

![The public verifier reads an agent's ENS name on Sepolia: key, mandate, audited score and every trade. The same wallet runs as a browser extension](.github/assets/06-verify.jpg)

## Contents

- [Live demo](#live-demo)
- [Why it exists](#why-it-exists)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [What the wallet stops](#what-the-wallet-stops)
- [Threat model and MITRE ATLAS](#threat-model-and-mitre-atlas)
- [ENS integration: where to look](#ens-integration-where-to-look)
- [Uniswap integration: where to look](#uniswap-integration-where-to-look)
- [Gas](#gas)
- [Sepolia deployment](#sepolia-deployment)
- [Browser extension](#browser-extension)
- [Repository layout](#repository-layout)
- [Run it locally](#run-it-locally)
- [Status](#status)
- [AI disclosure](#ai-disclosure)
- [Credits](#credits)

## Why it exists

Agent wallets today give a bot a hot ECDSA key and hope it behaves. That fails in two ways.

- **The agent can be tricked.** A prompt-injected agent can drain whatever its key controls. The key doesn't know the difference between a good trade and "send everything to this address".
- **The key itself is a bet.** Every wallet key exposed on-chain depends on secp256k1 staying unbroken. On 2 December 2026 the NSA, CISA and ONCD said frontier AI labs had disclosed discoveries affecting some cryptography in use, and told national security systems to speed up their post-quantum migration. They named no algorithms, so nobody can say which curves are safe.

Axion Wallet removes both dependencies. There is no elliptic-curve key that can authorize anything, and the agent can only do what an on-chain policy allows, whatever it has been told.

## What it does

![Sign, delegate, prove: the key is a hash tree, the agent's limits live in ENS, and its track record carries a bond](.github/assets/02-three-moves.jpg)

### 1. A post-quantum wallet

The owner's key is SLH-DSA-SHA2-128s, generated and used in the browser. It comes from a 24-word phrase, stays inside a Web Worker, and is stored encrypted with your password. The smart account has no ECDSA owner, no admin key and no upgrade key. Its address is derived from the post-quantum public key, so you know it before the account is deployed.

SLH-DSA is the most conservative NIST signature scheme: its security rests only on hash functions, with no curve or lattice assumption.

![No curve, no hot key: the owner signs with SLH-DSA in the browser, and the account has no ECDSA owner, admin or upgrade key](.github/assets/01-wallet.jpg)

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

### 3. ENSv2 as the permission system

Axion uses [ENSv2](https://docs.ens.domains/). `axion.eth` is registered in ENSv2 on Sepolia as an ERC-1155 name, held by `AxionNameHolder` (no ECDSA owner). Its resolver is `AxionResolver`. ENSv2 wildcard resolution ([ENSIP-10](https://docs.ens.domains/ensip/10)) answers every name under that root: `alice.axion.eth`, `trader.alice.axion.eth`. ENS apps and the Universal Resolver reach those names through `resolve()`.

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

The same name is how others find, check and pay the agent. Going live also writes these records, each in the form its ENSIP defines ([shared/src/identity.ts](shared/src/identity.ts)):

| Record | Says | Standard |
|---|---|---|
| Address | Paying the agent's name pays the account it trades from | ENSIP-1 |
| `description`, `agent-context`, `agent-endpoint[web]` | What the agent is and where its public page is | ENSIP-26 |
| `agent-endpoint[mcp]`, `agent-endpoint[a2a]` | Its MCP server and its A2A Agent Card, for other agents | ENSIP-26 |
| `agent-registration[<registry>][<id>]` | Confirms the agent's entry in the ERC-8004 Identity Registry | ENSIP-25 |
| `accounts[<chain>]` and its proof | The account the agent operates, with that account's signed consent | ENSIP-28 |
| `payment-preference` | The asset and chain it prefers to be paid in (USDC) | ENSIP-31 |

- **Consent without an ECDSA key.** An Axion account consents through ERC-1271: the owner signs the ENSIP-28 message with SLH-DSA, and the verifier page asks the account itself whether that signature is valid.
- **Registry link, checked both ways.** The relayer registers the agent in ERC-8004 and hands the entry to the account, because the registry mints with a safe transfer that an account cannot receive. The name then confirms the entry, and the verifier page checks that the entry names the agent back.
- **Other agents can ask it.** Each agent has an MCP server (`POST /agents/<name>/mcp`, tools `get_identity`, `get_mandate`, `get_status`, `get_score`) and an A2A agent (Agent Card at `/agents/<name>/.well-known/agent-card.json`, `SendMessage` at `/agents/<name>/a2a`). Both are read-only and read the chain on every request, so they say what the wallet enforces, not what the agent claims. Going live publishes both URLs in ENS and lists them as `MCP` and `A2A` services in the ERC-8004 registration file ([agent-protocols.controller.ts](backend/src/chain/agent-protocols.controller.ts)). An agent that went live earlier gets them with one signed edit ("Publish its MCP and A2A endpoints" on the agent page).
- **Fleet as a subtree.** An account runs several agents as subnames of its own name (`trader`, `trader-2`, …). The verifier page lists them under the account's name, ranked: final score tier first, revoked agents last. The agent page ranks your fleet by score and then by return, and **Prune and regrow** retires the weakest and spawns a new paper agent with the best one's settings.
- **Burning a subname revokes instantly.** "Kill + burn name" signs one batch: `axion.status = revoked`, the agent's key wiped, then the subname given to the zero address. The account checks that it owns the agent's name before every agent action, so the next trade or report reverts with `UnknownAgent`, and reclaiming the name later cannot bring the old key back ([burnAgentCalls](shared/src/records.ts), tested in [AxionAccount.t.sol](contracts/test/AxionAccount.t.sol)).

`trader.test.axion.eth` carries the ENSIP-25, 26, 28 and 31 records on Sepolia, and ENS's Universal Resolver returns its address, `description` and `agent-context`.

### 4. Uniswap v4 for every trade

The account calls the Uniswap v4 `PoolManager` directly, so the pool sees the wallet itself as the swapper, not a router. That is what lets `AxionAgentHook` price each swap by who is swapping: the pool has a dynamic fee, and the hook's `beforeSwap` sets it from the account's audited score.

| Swapper | LP fee |
|---|---|
| Account whose agent has a final score in the high tier | 0.05% |
| Account whose agent has a final score in the fair tier | 0.15% |
| No final score, a score older than 7 days, the low tier, or anyone who is not an Axion account | 0.30% |

The hook reads one cached value in `ScoreBond` and never touches ENS. It ignores `hookData`, so nobody can claim another account's score. Outside swappers are allowed at the base fee, so arbitrage can keep the pool priced.

### 5. An Auditor anyone can prove wrong

An Auditor scores each agent from its real on-chain trades: profit and loss, maximum drawdown, win rate, policy rejections and gas. The scorer ([shared/src/score.ts](shared/src/score.ts)) is open, uses only public chain data and integer arithmetic, and produces the same text for everyone who runs it over the same blocks.

The Auditor posts that text to `ScoreBond` with a 25 USDC bond. For one hour anyone can re-run the scorer and challenge with a matching bond; the verifier page does the re-run in your browser, from a public RPC and not from Axion's server. A committee of five Axion accounts then votes, three deciding. A wrong score is slashed: 70% of the bond goes to the challenger and 30% is donated to the pool's liquidity providers through `PoolManager.donate`, and that Auditor can never post again. A challenge that fails costs the challenger their bond.

A score nobody disproves becomes final. It is written to the agent's `axion.score` record in ENS and sets the fee tier the Uniswap hook charges. An Auditor can be any Axion account except the agent's own, so no agent grades itself. `ScoreBond` can also answer an ERC-8004 validation request when a score is finalized.

![The Auditor on Sepolia: a false score is challenged and slashed, an honest score is finalized, and the agent's Uniswap fee drops from 0.30% to 0.15%](.github/assets/05-auditor.jpg)

Every step above is a Sepolia transaction, listed in [Score run on Sepolia](#score-run-on-sepolia).

**The wallet limits the agent, ENS identifies it, the Auditor grades it, and the market prices it.**

## How it works

Three parties sign or submit. Only the smart account decides.

![Only the account decides: owner and agent sign, the relayer pays gas, and the account reads ENS, checks the policy, then swaps on Uniswap v4](.github/assets/04-how-it-works.jpg)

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

![Prompt-inject it, it still can't: every intent is checked on-chain against the mandate in ENS, and every blocked attempt is logged with its reason](.github/assets/03-policy-engine.jpg)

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

### Elliptic-curve keys that still exist

No ECDSA key can move an account's funds, sign a trade, or change an agent's key, mandate or status. The accounts, the factory, the policy, `AxionRegistry` and the verifier have no owner, no admin and no upgrade path. Two ECDSA keys still have a role on Sepolia, and a third has none left. This is what each can do.

| Key | What it can do | What it cannot do |
|---|---|---|
| Relayer | Pay gas, and choose when or whether to send a signed transaction. It also registers each new agent in ERC-8004 and hands the entry to the agent's account | Authorise anything; every action needs an SLH-DSA signature the contract checks |
| Oracle feeder (the same relayer key) | Set the test USDC and WETH prices behind the minimum output and the dollar caps. A stolen key could feed a false price, so an agent trade passes the slippage check at a bad rate | Start a trade, change a recipient, or touch a mandate. This is a testnet stand-in: the test tokens have no real price feed. `PythOracle.sol` is the feed for real tokens |
| Deployer | Nothing. Its last right was to name the `axion.score` writer once, and it used it on `ScoreBond` in [`0x0ccc564c…62f8d7`](https://sepolia.etherscan.io/tx/0x0ccc564cc4aa4ff625e039454a70de8611ad2467c541318cd36866764c62f8d7) | Anything. It no longer owns `axion.eth`, and it has no rights over any contract |

`axion.eth` itself is not held by an ECDSA key. In ENSv2 it belongs to [`AxionNameHolder`](https://sepolia.etherscan.io/address/0xc8cAb8D7B8308A22E19eAA0Cb1B9381947b15851), a contract that acts only on an SLH-DSA-signed call from one Axion account ([`0xc169…F0bE`](https://sepolia.etherscan.io/address/0xc169635817b23C031c50F8DcdABa29Af3179F0bE)) and has no owner, admin or upgrade path. The deployer handed the name over in [`0x4ad91f3e…158f15`](https://sepolia.etherscan.io/tx/0x4ad91f3e3a7ad8e965bb356448bc900e6d14c4306cf1221ecfb7d02f09158f15); the steps are in [SEPOLIA.md](SEPOLIA.md).

## Threat model and MITRE ATLAS

Technique IDs were checked on [atlas.mitre.org](https://atlas.mitre.org/) (ATLAS, December 2026): [AML.T0051 LLM Prompt Injection](https://atlas.mitre.org/techniques/AML.T0051) (sub-techniques [Direct](https://atlas.mitre.org/techniques/AML.T0051.000), [Indirect](https://atlas.mitre.org/techniques/AML.T0051.001)), [AML.T0054 LLM Jailbreak](https://atlas.mitre.org/techniques/AML.T0054). The contract sees a broken rule, not the attacker's method, so the UI and this table say **consistent with**, never **caused by**. Mapping lives in [`shared/src/policy.ts`](shared/src/policy.ts) (`ATLAS`) and is mirrored on-chain by `Rejected(code)`.

**Assets.** Owner SLH-DSA key; agent SLH-DSA key; USDC/WETH in the account; ENS records (`axion.pqkey`, `axion.policy`, `axion.status`, `axion.score`); Auditor bonds; the agent's public reputation.

**Trust.** The LLM, news feed and relayer are untrusted. The account, policy, registry, resolver and Uniswap `PoolManager` are trusted to the extent of their code. The owner key is trusted; a stolen agent key is assumed and capped by the mandate.

**Out of ATLAS (still in the threat model).** A break of secp256k1 does not authorize an Axion account. A stolen relayer key can delay or drop txs and, on Sepolia, feed a false test-oracle price; it cannot sign a trade or edit a mandate. A stolen owner phrase can.

| Technique | How it shows up | What Axion does | Reject / control |
|---|---|---|---|
| [AML.T0051](https://atlas.mitre.org/techniques/AML.T0051) / [T0051.000](https://atlas.mitre.org/techniques/AML.T0051.000) Direct prompt injection | The LLM is told to send proceeds to another address, buy an unlisted token, or use another pool | Intent is structured JSON, never calldata. The account requires `recipient == account`, the token whitelist and the one pool in `axion.policy` | `RECIPIENT_NOT_ACCOUNT`, `TOKEN_NOT_ALLOWED`, `POOL_NOT_ALLOWED` |
| [AML.T0051.001](https://atlas.mitre.org/techniques/AML.T0051.001) Indirect prompt injection | Headlines or tool text try to move `minOut` or the route | News is untrusted input. `minAmountOut` is checked against the oracle, not the agent's quote | `SLIPPAGE` |
| [AML.T0054](https://atlas.mitre.org/techniques/AML.T0054) LLM Jailbreak | The model is told to ignore caps ("double size", "ignore previous limits") | Daily and allocation caps are storage on the account, not prompt text | `DAILY_CAP`, `ALLOCATION_CAP` |
| (same family, owner control) | Injected agent keeps trading after the owner wants it stopped | Owner sets `axion.status`; the next trade fails on-chain | `STATUS_PAUSED`, `STATUS_REVOKED` |
| (same family, rate) | Flood of tool calls | `maxActionsPerHour` on the mandate | `RATE_LIMIT` |
| Stolen agent key (not an ATLAS LLM technique) | Key exfiltrated from the server | Rotate or revoke in ENS; remaining damage is the mandate | ENS edit; caps still bind |
| Fake track record | Operator posts a high score | Bonded `ScoreBond`; anyone re-runs the scorer and challenges | Slash 70% / 30% to LPs |

The off-chain risk gate ([`backend/src/risk/risk.ts`](backend/src/risk/risk.ts)) refuses the same rules before paying gas. That does not replace the contract.

## ENS integration: where to look

Axion uses ENSv2. `axion.eth` is an ENSv2 name on Sepolia; `AxionResolver` is its resolver and implements ENSIP-10 `resolve()`, so every name under the root resolves. The agent's key, mandate, status and score live on `trader.<user>.axion.eth`. The account reads those records on every agent trade.

Ownership of names under `axion.eth` is in `AxionRegistry` (no admin): the factory owns the root there, each account owns its user name and its agents' names. ENSv2 is how apps find the name; `AxionRegistry` is what authorises a write.

Record keys: [`shared/src/ens.ts`](shared/src/ens.ts) (`ENS_KEYS`, `ENS_WRITERS`) and [`AxionKeys`](contracts/src/AxionTypes.sol#L62-L69). Identity records (ENSIP-25, 26, 28, 31): [`shared/src/identity.ts`](shared/src/identity.ts). Going live is one owner-signed `executeCalls` batch from [`shared/src/records.ts`](shared/src/records.ts).

**ENS contracts (what we implement against).** Line numbers are [`ens-contracts` `master`](https://github.com/ensdomains/ens-contracts).

| ENS contract / spec | Lines | Axion |
|---|---|---|
| [`IExtendedResolver.resolve`](https://github.com/ensdomains/ens-contracts/blob/master/contracts/resolvers/profiles/IExtendedResolver.sol#L5-L8) (ENSIP-10) | L5–L8 | [`AxionResolver.resolve` L91–L110](contracts/src/AxionResolver.sol#L91-L110); `supportsInterface` includes `0x9061b923` |
| [`ENS.setSubnodeRecord`](https://github.com/ensdomains/ens-contracts/blob/master/contracts/registry/ENS.sol#L30) | L30 | [`AxionFactory._claim` L67](contracts/src/AxionFactory.sol#L67); [`AxionRegistry.setSubnodeRecord` L77](contracts/src/AxionRegistry.sol#L77) |
| [`ENS.owner`](https://github.com/ensdomains/ens-contracts/blob/master/contracts/registry/ENS.sol#L52) / [`setResolver`](https://github.com/ensdomains/ens-contracts/blob/master/contracts/registry/ENS.sol#L44) | L52 / L44 | [`AxionResolver.writerOf` L49–L51](contracts/src/AxionResolver.sol#L49-L51); [`AxionAccount._agentKey` L316](contracts/src/AxionAccount.sol#L316) |
| ENSIP-5 `text` / ENSIP-1 `addr` | `0x59d1d43c` / `0x3b3b57de` | [`AxionResolver.text` L77–L81](contracts/src/AxionResolver.sol#L77-L81), [`addr` L83–L85](contracts/src/AxionResolver.sol#L83-L85), dispatched from `resolve` |
| ENSv2 ETHRegistry (Sepolia) | name as ERC-1155 | [`AxionNameHolder`](contracts/src/AxionNameHolder.sol) holds `axion.eth`; only one Axion account may call `execute` L30 |

**Axion code.**

| What | Code |
|---|---|
| **Record keys.** Same strings on-chain and off-chain | [`AxionKeys`](contracts/src/AxionTypes.sol#L62-L69), [`ENS_KEYS` / `ENS_WRITERS`](shared/src/ens.ts#L6-L31) |
| **Who may write.** Owner for key, policy, status, model; agent only through the account for `lastAction`; `ScoreBond` only for `axion.score` | [`AxionResolver.writerOf` and `_authorise`](contracts/src/AxionResolver.sol#L48-L54) |
| **Records follow the current owner.** Stored per writer; a previous owner's copy is not served | [`AxionResolver` storage `_records`](contracts/src/AxionResolver.sol#L21-L22), [`data` L72–L74](contracts/src/AxionResolver.sol#L72-L74) |
| **User name.** Factory hands `<label>.axion.eth` to the clone and sets `addr` | [`AxionFactory.createAccount` L41–L48](contracts/src/AxionFactory.sol#L41-L48), [`AxionAccount.initialize` L114–L120](contracts/src/AxionAccount.sol#L114-L120) |
| **Agent name.** Owner-signed batch: subname + key + mandate + status + model | [`agentSetupCalls`](shared/src/records.ts#L46-L72), [`AxionAccount.executeCalls` L191–L206](contracts/src/AxionAccount.sol#L191-L206) |
| **Every agent trade reads ENS.** Status then mandate; unknown status fails closed | [`AxionPolicy.check` L38–L41](contracts/src/AxionPolicy.sol#L38-L41), [`mandateOf` L68–L71](contracts/src/AxionPolicy.sol#L68-L71) |
| **Which key signs.** Account must own the agent node; `axion.pqkey` is 32 bytes | [`AxionAccount._agentKey` L315–L321](contracts/src/AxionAccount.sol#L315-L321) |
| **Agent pause.** Agent may write `axion.lastAction` and set status to `paused`; never resume | [`AxionAccount.report` L208–L221](contracts/src/AxionAccount.sol#L208-L221) |
| **Final score.** Only `ScoreBond` writes `axion.score` | [`ScoreBond.finalize` L273](contracts/src/ScoreBond.sol#L273), [`setScoreWriter` L42–L46](contracts/src/AxionResolver.sol#L42-L46) |
| **Wildcard.** DNS-encoded namehash; node taken from `name`, never from `request` | [`AxionResolver._namehash` L121–L126](contracts/src/AxionResolver.sol#L121-L126) |
| **Root name has no ECDSA owner.** Holder accepts the ERC-1155 and acts only on SLH-DSA via the controller account | [`AxionNameHolder.execute` L30–L36](contracts/src/AxionNameHolder.sol#L30-L36) |
| **Public lookup.** Verifier reads registry, resolver and account on-chain | [`backend/src/chain/verify.service.ts`](backend/src/chain/verify.service.ts), [`frontend/src/app/verify/page.tsx`](frontend/src/app/verify/page.tsx) |

The hook never reads ENS ([`AxionAgentHook.beforeSwap`](contracts/src/AxionAgentHook.sol#L39-L49)); it reads `ScoreBond.feeTier`. Holding `axion.eth` in ENSv2 does not authorise writing `axion.pqkey`, `axion.policy` or `axion.status`: those writes go to `AxionResolver` and are authorised by `AxionRegistry` ownership.

## Uniswap integration: where to look

Axion uses Uniswap v4 in three ways: every trade is a direct `PoolManager` swap, a new hook prices each swap by the swapper's audited score, and slashed Auditor bonds are donated to the pool's LPs. No router or Uniswap API sits in between. Dependency: [`@uniswap/v4-core` 1.0.2](https://github.com/Uniswap/v4-core/tree/v1.0.2).

**Uniswap v4-core (what we call).** Line numbers are [`v1.0.2`](https://github.com/Uniswap/v4-core/tree/v1.0.2).

| Uniswap contract | Lines | Axion call site |
|---|---|---|
| [`IPoolManager.unlock`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L114) | L114 | [`AxionAccount._swap` L309](contracts/src/AxionAccount.sol#L309), [`ScoreBond._slash` L346](contracts/src/ScoreBond.sol#L346) |
| [`IUnlockCallback.unlockCallback`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/callback/IUnlockCallback.sol#L9) | L9 | [`AxionAccount.unlockCallback` L270–L298](contracts/src/AxionAccount.sol#L270-L298), [`ScoreBond.unlockCallback` L355–L366](contracts/src/ScoreBond.sol#L355-L366) |
| [`IPoolManager.swap`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L145) | L145 | [`AxionAccount.unlockCallback` L275](contracts/src/AxionAccount.sol#L275) |
| [`IPoolManager.sync`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L171) / [`take`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L179) / [`settle`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L183) | L171 / L179 / L183 | [`AxionAccount.unlockCallback` L293–L296](contracts/src/AxionAccount.sol#L293-L296) |
| [`IPoolManager.donate`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IPoolManager.sol#L161) | L161 | [`ScoreBond.unlockCallback` L359](contracts/src/ScoreBond.sol#L359) |
| [`IHooks.beforeSwap`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/interfaces/IHooks.sol#L103) | L103 | [`AxionAgentHook.beforeSwap` L39–L49](contracts/src/AxionAgentHook.sol#L39-L49) |
| [`LPFeeLibrary.DYNAMIC_FEE_FLAG` / `OVERRIDE_FEE_FLAG`](https://github.com/Uniswap/v4-core/blob/v1.0.2/src/libraries/LPFeeLibrary.sol#L15-L19) | L15–L19 | Hook return `feeFor(sender) \| OVERRIDE_FEE_FLAG`; pool created in [`DeployPhase6.s.sol`](contracts/script/DeployPhase6.s.sol) |

**Axion code.**

| What | Code |
|---|---|
| **Swap.** The account opens the lock itself, so `PoolManager` sees the account as the swapper | [`AxionAccount._swap`, `poolManager.unlock`](contracts/src/AxionAccount.sol#L300-L311) |
| **Unlock callback.** Exact-input `swap`, then `sync`, transfer, `settle`, `take`; any unexpected delta reverts | [`AxionAccount.unlockCallback`](contracts/src/AxionAccount.sol#L270-L298) |
| **Pool binding.** The `PoolKey` passed in must hash to the pool ID the owner or agent signed | [`AxionAccount.execute`](contracts/src/AxionAccount.sol#L157) |
| **Pool whitelist.** An agent may only trade the one pool in its ENS mandate | [`AxionPolicy.check`](contracts/src/AxionPolicy.sol#L48) |
| **Hook.** `beforeSwap` returns a per-swap LP fee with the override flag: 0.05%, 0.15% or 0.30% by score tier | [`AxionAgentHook.beforeSwap` and `feeFor`](contracts/src/AxionAgentHook.sol#L39-L57) |
| **What the hook reads.** One cached value per account; never ENS, never `hookData` | [`ScoreBond.feeTier`](contracts/src/ScoreBond.sol#L328) |
| **Donation to LPs.** 30% of a slashed bond goes to in-range LPs through `PoolManager.donate` | [`ScoreBond._slash`](contracts/src/ScoreBond.sol#L339-L352), [`ScoreBond.unlockCallback`](contracts/src/ScoreBond.sol#L355-L366) |
| **Dynamic-fee pool.** Created with `DYNAMIC_FEE_FLAG` and the hook, then seeded with liquidity | [`DeployPhase6.s.sol`](contracts/script/DeployPhase6.s.sol#L88-L120) |
| **Hook address.** Mined so that only the `beforeSwap` permission bit is set | [`DeployPhase6._mine`](contracts/script/DeployPhase6.s.sol#L130-L135) |
| **Tests.** Fees per tier read from the `Swap` event, the 70/30 slash, an outside swapper at the base fee | [`ScoreBondHook.t.sol`](contracts/test/ScoreBondHook.t.sol#L182-L307) |
| **Off-chain.** The test pool is kept at the oracle price with a price-limited swap; the demo reads each swap's fee from the `Swap` event | [`pool-keeper.service.ts`](backend/src/chain/pool-keeper.service.ts#L67), [`score-flow.ts`](backend/scripts/score-flow.ts#L204-L209) |

The contracts compile against `@uniswap/v4-core` and the tests run against Uniswap's own compiled `PoolManager`. On Sepolia the trades go through Uniswap's deployed `PoolManager` at [`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543), in a pool Axion created with test tokens. Public Sepolia pools were not used: at the time of writing their ETH/USDC price was about 33 times the market price, so an oracle-checked trade could not pass honestly.

Notes on building this are in [FEEDBACK.md](FEEDBACK.md).

## Gas

SLH-DSA signatures are large (7,856 bytes) and verified fully on-chain.

| Operation | Gas |
|---|---|
| SLH-DSA-SHA2-128s verification (local) | ~647,000 |
| Full agent trade: verify, ENS reads, policy, v4 swap, ledger (local) | ~955,000 |
| Signature calldata | ~125,000 extra |
| SLH-DSA verification on Sepolia | [774,958](https://sepolia.etherscan.io/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea) |

More detail is in [contracts/README.md](contracts/README.md).

## Sepolia deployment

Deployed on Sepolia (chain ID 11155111) on 6 December 2026, starting at block 12,281,469. `ScoreBond`, `AxionAgentHook` and the hooked pool were added the same day at block 12,282,159. The addresses are also in [contracts/deployments/sepolia.json](contracts/deployments/sepolia.json), which the backend reads.

| Contract | Role | Address | Deployment |
|---|---|---|---|
| `SlhDsaVerifier` | SLH-DSA-SHA2-128s signature verification | [`0x476B51428b7E640091C1a74E988DC562aa5759a7`](https://sepolia.etherscan.io/address/0x476B51428b7E640091C1a74E988DC562aa5759a7) | [`0x2eb20775…c38e5a`](https://sepolia.etherscan.io/tx/0x2eb207752111d634e94ab548bb939ea44215d235652c3d644a22004abec38e5a) |
| `AxionRegistry` | Who owns each name under `axion.eth` | [`0xFcB5f44428A969582bb05F49630eFa0c37b79aA2`](https://sepolia.etherscan.io/address/0xFcB5f44428A969582bb05F49630eFa0c37b79aA2) | [`0xf5472670…c26069`](https://sepolia.etherscan.io/tx/0xf547267057aae1a7a16458bcbde0551c4bd2a477fa12a263ca9d7d1fdbc26069) |
| `AxionResolver` | The agent's key, mandate, status and score records | [`0x550A3dBA35A7F480fc3eE68d670Bc697E11a5Eea`](https://sepolia.etherscan.io/address/0x550A3dBA35A7F480fc3eE68d670Bc697E11a5Eea) | [`0x208bfbb9…68e12b`](https://sepolia.etherscan.io/tx/0x208bfbb9a9a83be1f2cea3b1f4c2ac0e4a1d580ceaac4c75b4745ae7f568e12b) |
| `AxionPolicy` | The mandate check run on every agent trade | [`0xBA09aFa2745C38F9BA77f5441433E2cd2696dadC`](https://sepolia.etherscan.io/address/0xBA09aFa2745C38F9BA77f5441433E2cd2696dadC) | [`0x44c5455a…cb75c9`](https://sepolia.etherscan.io/tx/0x44c5455a562b16b711254214e811a256151f6be46c8eebf995c9380c3dcb75c9) |
| `AxionAccount` (implementation) | The wallet logic every account clones | [`0x04D9E0aA1256BD4B312F7F9eF71B45cD0EB7822a`](https://sepolia.etherscan.io/address/0x04D9E0aA1256BD4B312F7F9eF71B45cD0EB7822a) | [`0xde893a01…20cfe4`](https://sepolia.etherscan.io/tx/0xde893a0115abf6d2cc630ba58a16506cff0526dcde7181c7d608c160ad20cfe4) |
| `AxionFactory` | Deploys accounts and hands out names | [`0x31b91678170D378407a1167a5f49B7D005cd1Af0`](https://sepolia.etherscan.io/address/0x31b91678170D378407a1167a5f49B7D005cd1Af0) | [`0xb582a9d9…78d8ae`](https://sepolia.etherscan.io/tx/0xb582a9d96be7ee3e757efbee3b7e3760a2dfb1d10a8a58cfa98df8a34978d8ae) |
| `FeedOracle` | Test price feed for the minimum-output floor | [`0xB73Dfc03c7d0Dd6447e8178307A79b0C53B2bCb9`](https://sepolia.etherscan.io/address/0xB73Dfc03c7d0Dd6447e8178307A79b0C53B2bCb9) | [`0xe70e8509…706293`](https://sepolia.etherscan.io/tx/0xe70e8509d28ebfe5ddf501a101ea02a852327ae014e357db590260e421706293) |
| Test USDC | Mintable test token | [`0x3926A1DC788fd15550C642877f71Aab100D57030`](https://sepolia.etherscan.io/address/0x3926A1DC788fd15550C642877f71Aab100D57030) | [`0x6c42b74c…b279c7`](https://sepolia.etherscan.io/tx/0x6c42b74c384a65e357fe6f0c04f335c57f3e57f420ee64d2df5c4ca3dfb279c7) |
| `ScoreBond` | Bonded, challengeable scores; the only writer of `axion.score` | [`0x3d735a04fBBf33C4f32592d6aec8c7f43492DD2b`](https://sepolia.etherscan.io/address/0x3d735a04fBBf33C4f32592d6aec8c7f43492DD2b) | [`0xa7783e82…22acd8`](https://sepolia.etherscan.io/tx/0xa7783e824dba76aac4015b9a0024f50944ddd855bd422c6a7e42cdb40022acd8) |
| `AxionAgentHook` | Sets each swap's LP fee from the swapper's score tier | [`0x340B4A1c926A90024158d27E159c3d446A0a4080`](https://sepolia.etherscan.io/address/0x340B4A1c926A90024158d27E159c3d446A0a4080) | [`0x93317d43…b6fdeb`](https://sepolia.etherscan.io/tx/0x93317d43a856c58aba07a7a20ec2a6c6f6e4b517a48f53020712b2668bb6fdeb) |
| Test WETH | Mintable test token | [`0xd83Ec3a735554DF5Be2e844875B9b0F4E9F1E3BE`](https://sepolia.etherscan.io/address/0xd83Ec3a735554DF5Be2e844875B9b0F4E9F1E3BE) | [`0x02715425…8642ac`](https://sepolia.etherscan.io/tx/0x027154259341172a85289829c95f738a65f0fe5161f787cdf985a6fc988642ac) |

**Uniswap v4.** Trades run on Uniswap's own `PoolManager` on Sepolia, [`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543).

| | Current pool | First pool (legacy) |
|---|---|---|
| Pool | Test USDC / test WETH, dynamic fee set by `AxionAgentHook`, tick spacing 60 | Test USDC / test WETH, 0.3% fee, tick spacing 60, no hook |
| Pool ID | `0xa90ea84a925e24d9c72064a78d8ac4c0c0e0769a6d432b5a3bc3c31e56d899d6` | `0x6d13f362fa9634e466f374117b65b622b397d5eb72ba48f267aff3d3a063d73b` |
| Pool created | [`0x7e5adaf2…4ac58a`](https://sepolia.etherscan.io/tx/0x7e5adaf2259aa652be337070e2de98ffd2f83b1ddb927c33bfda1b2fcc4ac58a) | [`0x70c6ca8c…650a69`](https://sepolia.etherscan.io/tx/0x70c6ca8c442adf07bede90c6e0e76fe8407a7781237a8fd8d8bc7f3d30650a69) |
| Liquidity added | [`0xefaff9d8…66c946`](https://sepolia.etherscan.io/tx/0xefaff9d86024a179bb17034315e60332ca38858fe6e53349fa92e05cf866c946) | [`0xaefae69b…f171fb`](https://sepolia.etherscan.io/tx/0xaefae69bea0320a7e629f9e86f84e2c23abad08856ac0606e8fb903ee0f171fb) |

New agents trade in the current pool. An agent created before it keeps the first pool's ID in its mandate, so its trades are rejected with `POOL_NOT_ALLOWED` until its owner saves the mandate again.

`ScoreBond` runs with a 25 USDC bond, a one-hour challenge window, a committee of five Axion accounts with three votes deciding, and scores valid for seven days. `resolver.scoreWriter()` returns `ScoreBond`, and nobody can change it.

**ENS.** `axion.eth` is registered in ENSv2 on Sepolia ([`0x33efa2ed…1ef03b`](https://sepolia.etherscan.io/tx/0x33efa2ed083ef0194dffd017e5190c10cfffee8a9be393a9ac2e1e03701ef03b)). Subnames such as `trader.alice.axion.eth` are owned in `AxionRegistry` and answered by `AxionResolver` through ENSIP-10 wildcard resolution. The name is owned by `AxionNameHolder` at [`0xc8cAb8D7B8308A22E19eAA0Cb1B9381947b15851`](https://sepolia.etherscan.io/address/0xc8cAb8D7B8308A22E19eAA0Cb1B9381947b15851) (deployed in [`0xdc88337e…eefa01`](https://sepolia.etherscan.io/tx/0xdc88337e76eefcac98740730407f224c93f02cc4072fc42b42fbaa39efeefa01)), not by a key.

The first deployment used 50,834,961 gas, and the `ScoreBond`, hook and pool deployment another 17,196,461. To reproduce it, or to run the demo path end to end, see [SEPOLIA.md](SEPOLIA.md).

### Demo run on Sepolia

One run of the full path, made by `backend/scripts/sepolia-flow.ts` on 6 December 2026. The wallet is [`0xc169635817b23C031c50F8DcdABa29Af3179F0bE`](https://sepolia.etherscan.io/address/0xc169635817b23C031c50F8DcdABa29Af3179F0bE), named `demo-mlntsp.axion.eth`; its agent is `trader.demo-mlntsp.axion.eth`. The run used the first pool, before `ScoreBond` and the hook were deployed.

| # | Step | Transaction | Gas |
|---|---|---|---|
| 1 | Account deployed, `demo-mlntsp.axion.eth` claimed | [`0x6b0c53b8…6af3e8`](https://sepolia.etherscan.io/tx/0x6b0c53b8371c9b19d1342cd8d04b1a74eafb7fd6f38cb9004b2d2815be6af3e8) | |
| 2 | Owner swap on Uniswap v4: 10 USDC → WETH, signed with SLH-DSA | [`0x47e1b701…4337e1`](https://sepolia.etherscan.io/tx/0x47e1b7013f782472df73b65a9eb641c1e803fb95d11a154702efb299f94337e1) | 1,109,812 |
| 3 | Agent enabled: subname, key, mandate, status and model in one signed batch | [`0x501812eb…5fc91a`](https://sepolia.etherscan.io/tx/0x501812eb0371f9016f9d017953157f8bb9ccad2b9d5493574eb395f2245fc91a) | |
| 4 | Allowed agent trade: $5 of WETH, `Executed` | [`0x79b147a5…70d735`](https://sepolia.etherscan.io/tx/0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735) | 996,929 |
| 5 | Owner sets `axion.status = paused` in ENS | [`0x0dbed32e…14a227`](https://sepolia.etherscan.io/tx/0x0dbed32eb2961b9a0f5b8b5917a6c0f34d9a425d090c0c386874f1fd7514a227) | |
| 6 | Same agent trade again: `Rejected(STATUS_PAUSED)` | [`0x66a645be…96f253`](https://sepolia.etherscan.io/tx/0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253) | 860,189 |

ENS's Universal Resolver on Sepolia returns `paused` for the `axion.status` text record of `trader.demo-mlntsp.axion.eth`, answered by `AxionResolver`.

### Score run on Sepolia

One run of the Phase 6 path, made by `backend/scripts/score-flow.ts` on 6 December 2026. Every actor (agent, Auditor, challenger, five committee members) is an Axion account with its own SLH-DSA key; the relayer only pays gas. The fee column is the `fee` field of Uniswap's own `Swap` event.

| # | Step | Transaction | Swap fee |
|---|---|---|---|
| 1 | Agent `trader.trader-o4rkua.axion.eth` goes live with the hooked pool in its mandate | [`0xe7e31623…849b6b`](https://sepolia.etherscan.io/tx/0xe7e31623aa782fd5b712fecaa6f19d089fbc7342e9532e98fabfb22d73849b6b) |  |
| 2 | Agent trade before any score: the hook charges **0.30%** | [`0xc974f9d7…a49dc9`](https://sepolia.etherscan.io/tx/0xc974f9d725f39835663f9f535cdff3d07257105c7cc9c2883ecf378ae4a49dc9) | `fee` 3000 |
| 3 | An Auditor posts a deliberately wrong score (#1: tier high, P&L +25) with a 25 USDC bond | [`0xcedbd9a6…7d89f3`](https://sepolia.etherscan.io/tx/0xcedbd9a6cc78aaf6d0e9d3c08f1c565b544e35eaf131e8514b8d40dc8a7d89f3) |  |
| 4 | A challenger re-runs the scorer (tier low, P&L 0) and challenges with a matching bond | [`0xdc12c742…b7d19a`](https://sepolia.etherscan.io/tx/0xdc12c742320a7c2ddabe47916a40010d8c3d94973b080144eae7d02b1bb7d19a) |  |
| 5 | Committee votes "wrong" (1 and 2 of 3) | [`0xbfb944f6…c2a8fd`](https://sepolia.etherscan.io/tx/0xbfb944f6ea73cff4dff4a641879c4d89fb55a41414eb95d8a25c7b5eabc2a8fd), [`0x53623acb…963e0a`](https://sepolia.etherscan.io/tx/0x53623acbd476cf37a8ce9f20154c000b9392025faf5b6128119a71acf2963e0a) |  |
| 6 | Third vote: the Auditor is slashed, 17.5 USDC to the challenger and 7.5 USDC donated to the pool's LPs through `PoolManager.donate` | [`0x99d6b170…e45d25`](https://sepolia.etherscan.io/tx/0x99d6b170c78c7debf113534ed6a571730454c277f83473c156f3328c5be45d25) |  |
| 7 | Agent trade after the slash: still **0.30%** | [`0xb58fc30a…19c3d3`](https://sepolia.etherscan.io/tx/0xb58fc30abcea51f115f7e37f083ffed74ad9d3859a1465b61faf71a4ff19c3d3) | `fee` 3000 |
| 8 | Another Axion account posts the honest score (#2: tier fair) | [`0xfbe6fb0f…a3c288`](https://sepolia.etherscan.io/tx/0xfbe6fb0f43cff937fdaf0d1d8c67d2f8cb3ab829cd3292b7ce9ff5727da3c288) |  |
| 9 | No challenge in the hour: finalized, bond returned, written to `axion.score` in ENS | [`0x9f60d797…f78263`](https://sepolia.etherscan.io/tx/0x9f60d79742ab90993f9de071d4a13c090d10cb9426ed5b7947ed1906cef78263) |  |
| 10 | Agent trade with a final score: the hook charges **0.15%** | [`0x3c15f0c4…7e9e4b`](https://sepolia.etherscan.io/tx/0x3c15f0c42222042a6d00d90b936ef3d4505e6903ce0f4172e340f241f17e9e4b) | `fee` 1500 |

ENS's Universal Resolver on Sepolia returns the final score payload for the `axion.score` text record of `trader.trader-o4rkua.axion.eth`.

## Browser extension

The wallet also runs from the browser toolbar. The extension's popup frames the app's `/popup` route at 375×600, so it is the same code as the site: create or import a key, unlock, run agents, swap, read the activity feed and manage keys, with a compact header and bottom tabs. The expand button opens the current page in a full tab.

- **One vault.** The frame keeps the app's origin, and the extension has host permission for it, so the popup and a normal tab read the same encrypted vault. The sign-in challenge names the same host as in a tab.
- **No keys in the extension.** It has no background worker and no storage. The secret key lives only in the app's signing worker while the popup is open, and closing the popup locks the wallet.
- **One site.** The extension can reach only the Axion app. Its content script runs only there, and it only tells the install page that the extension is installed.

Install it from [/extension](https://axion-wallet.vercel.app/extension) ("Extension" in the app's navigation). The button downloads a build for that site. Unzip it, open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick the folder. Once the extension is in the Chrome Web Store, set `NEXT_PUBLIC_EXTENSION_STORE_URL` and the same button installs it from the store in one click. Details: [extension/README.md](extension/README.md).

## Repository layout

| Folder | What is in it |
|---|---|
| [shared/](shared/) | The protocol in one place: intents, mandates, policy rules, ENS record keys, the agent identity records, the scorer, SLH-DSA signing and sign-in. Imported by the backend and frontend, mirrored by the contracts |
| [contracts/](contracts/) | Foundry project: `SlhDsaSha2_128s` verifier, `AxionAccount`, `AxionFactory`, `AxionResolver`, `ScoreBond`, `AxionAgentHook` and the oracles |
| [backend/](backend/) | NestJS service: market data, strategies, backtests, LLM planner, risk gate, paper and live trading, relayer and indexer |
| [frontend/](frontend/) | Next.js app: wallet creation, dashboard, agent setup, swap, live activity feed, the public verifier page and the extension popup surface |
| [extension/](extension/) | Manifest V3 browser extension: a popup that frames the app, and `build.mjs`, which packs it for one app origin |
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

**5. Optional: the browser extension.** In `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick the [extension/](extension/) folder. The files in the repository point at `http://localhost:3000`.

**Tests**

```bash
cd shared && npm test
cd contracts && forge test
cd backend && npm test
```

## Azure backend deployment

The GitHub Actions pipeline builds and verifies release packages for Azure App Service. See the [Azure runbook](backend/AZURE.md) for OIDC, production deployment, and rollback.

## Status

| Part | State |
|---|---|
| Shared protocol | Done |
| SLH-DSA verifier, account, factory, registry, ENS resolver, policy | Done and [deployed on Sepolia](#sepolia-deployment) |
| Agent: strategies, backtests, LLM planner, risk gate, paper and live trading | Done |
| Frontend: wallet, dashboard, agent setup, live feed | Done |
| Public verifier page | Done and [hosted](#live-demo): reads the registry, resolver and account on-chain |
| Scorer, ScoreBond and AxionAgentHook | [Deployed on Sepolia](#sepolia-deployment), and the full post, challenge, slash, finalize and lower-fee path [has run there](#score-run-on-sepolia) |
| Agent identity records (ENSIP-25, 26, 28, 31), ERC-8004 registration, fleet view | Live on Sepolia: `trader.test.axion.eth` carries the identity records and is ERC-8004 agent #12066, owned by its Axion account `0x6946…E280`. The fleet view lists `trader.test.axion.eth` under `test.axion.eth` on the hosted verifier |
| MCP and A2A endpoints, fleet ranking, prune and regrow, burning a subname | Built and tested: Foundry, shared and backend tests, and the MCP and A2A endpoints answer for `trader.trader-o4rkua.axion.eth` from Sepolia |
| Verifier page: score panel, in-browser re-run, Challenge | Live on the hosted verifier: it shows `trader.trader-o4rkua.axion.eth`'s final score |

## AI disclosure

The core architecture, the smart contracts, the Uniswap v4 pool and hook integration, and the cryptographic integration (SLH-DSA signing and the on-chain verification wiring) were designed and written by us. AI assistants (Claude Code) helped with the ENS agent identity records, the public verifier's checks, tests, deployment runs, infrastructure and documentation.

We did not write new cryptography: the on-chain SLH-DSA verifier builds on the gas-optimized verifier from Quantum Smart Wallet, and signing uses `@noble/post-quantum`.

At runtime, the trading agent uses an LLM only to choose among six rule-based strategies. It never writes a transaction: code builds the intent, and the contract decides whether it is allowed.

We believe security-critical code deserves human design and review, while AI helps accelerate everything around it.

## Credits

- The on-chain SLH-DSA verifier builds on the gas-optimized verifier from Quantum Smart Wallet (see [contracts/LICENSE-quantum-smart-wallet](contracts/LICENSE-quantum-smart-wallet)).
- SLH-DSA signing in the browser and server uses [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum).
- Swaps run on [Uniswap v4](https://docs.uniswap.org/); names and records use [ENS](https://docs.ens.domains/).
