# Running Axion Wallet on Sepolia

How to put the whole stack on Sepolia: the ENS name, the contracts, the backend and the frontend, then a scripted run of the demo path that prints a transaction for every step.

Every command that sends a transaction uses your own Foundry keystore. Nothing here has been broadcast for you.

## What you need

- Foundry (`forge`, `cast`) and Node.js.
- A Sepolia RPC URL. Note your plan's `eth_getLogs` block-range limit; the indexer needs it (step 4).
- A **deployer** keystore with Sepolia ETH: `cast wallet import deployer --interactive`. The deployment is about 55M gas, which is under 0.001 ETH at current Sepolia prices; 0.05 ETH is plenty.
- A **relayer** key with Sepolia ETH: `cast wallet new` and fund the address. It pays gas for every relayed transaction and feeds the test oracle. It can authorise nothing. Do not reuse the deployer or any key that holds real funds.

```bash
export SEPOLIA_RPC_URL=...            # your RPC
export ETH_RPC_URL=$SEPOLIA_RPC_URL   # cast reads this
export ME=$(cast wallet address --account deployer)
export RELAYER=0x...                  # the relayer's address
```

## How names work on Sepolia

Sepolia runs ENSv2. Axion uses it as follows:

- `axion.eth` is registered in ENSv2 and its resolver is `AxionResolver`.
- `AxionResolver.resolve(name, data)` (ENSIP-10) answers for every subname, so `alice.axion.eth` and `trader.alice.axion.eth` resolve in ENS apps and through the Universal Resolver.
- Who owns each subname is kept in `AxionRegistry`, a small registry with no admin. The factory owns the root there; each account owns its own name and its agents' names.
- The account reads `AxionRegistry` and `AxionResolver` directly on every trade. The ENSv2 registration only decides whether ENS clients can find those records, so whoever holds `axion.eth` in ENSv2 cannot change an agent's key, mandate or status.

## 1. Register the root name in ENSv2

Addresses are from the Sepolia (ENSv2) table at docs.ens.domains/learn/deployments. Check them there before sending.

```bash
REGISTRAR=0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3     # ETHRegistrar
ETH_REGISTRY=0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4  # ETHRegistry
MOCK_USDC=0x240b0316df57887dbbe58b586508b19e633a14aa     # free to mint
ZERO=0x0000000000000000000000000000000000000000
ZERO32=0x0000000000000000000000000000000000000000000000000000000000000000
LABEL=axion                # for axion.eth; pick another if it is taken
DURATION=31536000          # one year, in seconds

# Available? Price (base, premium) in MockUSDC units (6 decimals): about 8 USDC a year.
cast call $REGISTRAR 'isAvailable(string)(bool)' $LABEL
cast call $REGISTRAR 'getRegisterPrice(string,uint64,address)(uint256,uint256)' $LABEL $DURATION $MOCK_USDC

# Pay with MockUSDC.
cast send $MOCK_USDC 'mint(address,uint256)' $ME 100000000 --account deployer
cast send $MOCK_USDC 'approve(address,uint256)' $REGISTRAR 100000000 --account deployer

# Commit, wait at least 60 seconds, register. Keep SECRET until the register call is mined.
SECRET=0x$(openssl rand -hex 32)
COMMITMENT=$(cast call $REGISTRAR 'makeCommitment(string,address,bytes32,address,address,uint64,bytes32)(bytes32)' \
  $LABEL $ME $SECRET $ZERO $ZERO $DURATION $ZERO32)
cast send $REGISTRAR 'commit(bytes32)' $COMMITMENT --account deployer
# ...wait 60 seconds or more (under 24 hours)...
cast send $REGISTRAR 'register(string,address,bytes32,address,address,uint64,address,bytes32)' \
  $LABEL $ME $SECRET $ZERO $ZERO $DURATION $MOCK_USDC $ZERO32 --account deployer

# 2 means registered.
cast call $ETH_REGISTRY 'getStatus(uint256)(uint8)' $(cast keccak $LABEL)
```

If `axion` is taken, use another label and set `ROOT_NAME=<label>.eth` in step 2. The name is baked into the contracts at deployment, so settle it before deploying.

## 2. Deploy the contracts

```bash
cd contracts
(cd ../shared && npm install && npm run build)
npm install
cp .env.example .env     # fill in SEPOLIA_RPC_URL and RELAYER; the Uniswap addresses are prefilled
source .env

forge script script/DeploySepolia.s.sol --rpc-url $SEPOLIA_RPC_URL --account deployer \
  --broadcast --skip-simulation --slow
```

`--skip-simulation --slow` is required. Sepolia charges about 1,540 gas per byte of contract code since the Glamsterdam fork, and Forge's local simulation still prices it at 200, so without these flags the creations run out of gas.

The script deploys, in dependency order: the SLH-DSA verifier, `AxionRegistry`, `AxionResolver`, test USDC and WETH (anyone can mint them), the feed oracle (fed by `RELAYER`), `AxionPolicy`, the account implementation and the factory. It then hands the root name to the factory, creates a USDC/WETH pool on Uniswap's own v4 `PoolManager`, and seeds it with about $250k of test liquidity per side. Addresses go to `contracts/deployments/sepolia.json`.

Then check it. This sends nothing:

```bash
forge script script/CheckDeployment.s.sol --rpc-url $SEPOLIA_RPC_URL
```

Every line must say `ok`. If a contract has no code, set its neighbours' addresses from `sepolia.json` as env vars (`SLH_DSA_VERIFIER`, `REGISTRY`, `RESOLVER`, `USDC`, `WETH`, `ORACLE`, `POLICY`, `IMPLEMENTATION`, `FACTORY`) for the ones that do have code, and run the deploy script again: it only deploys what is missing.

## 3. Point the ENS name at the resolver

```bash
RESOLVER=$(jq -r .resolver deployments/sepolia.json)
cast send $ETH_REGISTRY 'setResolver(uint256,address)' $(cast keccak $LABEL) $RESOLVER --account deployer

# The Universal Resolver should now return AxionResolver for the root name.
cast call 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe 'findResolver(bytes)(address,bytes32,uint256)' \
  $(python3 -c "n='$LABEL.eth'; print('0x'+''.join('%02x'%len(l)+l.encode().hex() for l in n.split('.'))+'00')")
```

If `setResolver` reverts, set the resolver in the ENS app at sepolia.app.ens.domains instead: open the name, edit the resolver, paste the address.

### Take the name away from the deployer key

After step 3 the deployer's ECDSA key still owns `axion.eth` in ENSv2. It cannot change what the wallet enforces, but it could point ENS apps at a different resolver. To remove that, move the name to an `AxionNameHolder` controlled by an Axion account. An account cannot hold the name itself: ENSv2 names are ERC-1155 tokens and the account has no receive hook.

Do this after you have an Axion account whose 24-word phrase you keep (step 6 creates one, or make your own at `/create`). After the move, only that phrase can change the name's resolver, renew it through the holder, or transfer it.

```bash
CONTROLLER=0x<your Axion account> forge script script/MoveRootName.s.sol \
  --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast --skip-simulation --slow

# The owner is now the holder, and the holder's controller is your account.
TOKEN_ID=$(python3 -c "print(hex(int('$(cast keccak $LABEL)',16) & ~0xffffffff))")
HOLDER=$(cast call $ETH_REGISTRY 'ownerOf(uint256)(address)' $TOKEN_ID)
cast call $HOLDER 'controller()(address)'
```

To act on the name later, the account's owner signs a batch (`executeCalls`) that calls `AxionNameHolder.execute(target, data)`.

## 4. Backend

```bash
cd ../backend
npm install
cp .env.example .env
```

Set in `backend/.env`:

```bash
CHAIN_ID=11155111
RPC_URL=<your Sepolia RPC>
RELAYER_PRIVATE_KEY=<the relayer's key>
RPC_POLL_MS=4000
INDEXER_BATCH_BLOCKS=<your RPC plan's eth_getLogs block limit, e.g. 500; some free plans allow 10>
AUTH_DOMAIN=<the frontend's host, e.g. localhost:3000>
CORS_ORIGINS=<the frontend's origin, e.g. http://localhost:3000>
```

Leave `DEPLOYMENT_FILE` empty: with `CHAIN_ID=11155111` the backend loads `contracts/deployments/sepolia.json`. Keep `ORACLE_FEEDER`, `POOL_KEEPER`, `FAUCET` and `INDEXER_ENABLED` on. No address is set by hand.

```bash
npm run start
curl -s localhost:4000/chain      # "live": true, "chainId": 11155111
```

The log should say `Chain 11155111: relayer 0x…` and, within 20 seconds, `Oracle ETH/USD … → …`. If it warns that the relayer is not the oracle's feeder, `RELAYER` in step 2 was a different address.

## 5. Frontend

```bash
cd ../frontend
npm install
cp .env.example .env.local        # NEXT_PUBLIC_API_URL=http://localhost:4000
npm run dev
```

The frontend gets the chain, the contract addresses and the root name from the backend's `/chain`. It has no addresses of its own.

## 6. Run the demo path

With the backend running:

```bash
cd backend
node scripts/sepolia-flow.ts
```

It makes a fresh wallet (saved to `backend/data/sepolia-flow-wallet.json`, test funds only) and prints a Sepolia transaction link for each step:

| # | Step | What to expect |
|---|---|---|
| 1 | Create wallet | The account address, before anything is deployed |
| 2 | Deploy account | `demo-xxxxxx.axion.eth` claimed for the account |
| 3 | Faucet | 1,000 test USDC and 0.5 test WETH |
| 4 | Owner swap | 10 USDC → WETH on Uniswap v4, signed with SLH-DSA |
| 5 | Enable agent | `trader.demo-xxxxxx.axion.eth` created with key, mandate, status and model |
| 6 | Allowed agent trade | A $5 buy signed by the agent, `Executed` on-chain |
| 7 | Pause in ENS | The owner sets `axion.status = paused` |
| 8 | Rejected trade | The same buy, now `Rejected(STATUS_PAUSED)` on-chain |

It ends with the verifier link for the new agent. Set `LABEL=yourname` to choose the name, or `AXION_MNEMONIC` to reuse a wallet.

Steps 6 and 8 use `POST /agents/:id/live/probe`, a small agent-signed buy that is relayed even when the agent's own off-chain checks would refuse it, so the contract's verdict is recorded on-chain. The agent's normal trades skip sending an intent it already knows will be rejected.

The same path by hand in the browser: create a wallet at `/create`, use the faucet and swap on the dashboard, plan an agent and take it live on the agent page, then pause it there.

## 7. ScoreBond and the fee hook (Phase 6)

This adds `AxionAgentHook`, `ScoreBond` and a new USDC/WETH pool whose fee the hook sets per swap. It also makes `ScoreBond` the only writer of `axion.score`, which uses up the deployer key's last right over the resolver.

The committee is five Axion accounts. Their addresses are fixed by their SLH-DSA keys, so they can be named before they are deployed. With the backend running:

```bash
cd backend
node scripts/score-flow.ts committee     # sends nothing; prints COMMITTEE=0x...,0x...
```

The keys are saved in `backend/data/score-flow.json` (git-ignored). Deploy with that line:

```bash
cd ../contracts && source .env
COMMITTEE=<the five addresses> forge script script/DeployPhase6.s.sol \
  --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast --skip-simulation --slow
forge script script/CheckDeployment.s.sol --rpc-url $SEPOLIA_RPC_URL
```

Defaults: a 25 USDC bond, a one-hour challenge window, three of five votes, scores valid for seven days (`BOND_USD`, `WINDOW`, `THRESHOLD`, `MAX_AGE`). The script rewrites `deployments/sepolia.json`: the pool becomes the hooked one, and the old pool's ID is kept as `legacyPoolId`. Agents created before this keep the old pool in their mandate, so their trades are rejected with `POOL_NOT_ALLOWED` until the owner saves the mandate again; new agents get the new pool.

Restart the backend so it loads the new file, then run the path:

```bash
cd ../backend
node scripts/score-flow.ts
```

| # | Step | What to expect |
|---|---|---|
| 1 | Accounts | Auditor, challenger and three committee accounts deployed, each an SLH-DSA key |
| 2 | Agent trade | A buy in the hooked pool at the unscored fee, 0.30% |
| 3 | Wrong score | The Auditor claims the high tier and a profit, with a 25 USDC bond |
| 4 | Challenge | The challenger re-runs the scorer, gets a different payload, posts a matching bond |
| 5 | Slash | Three committee accounts re-run it and vote: 17.5 USDC to the challenger, 7.5 USDC donated to the pool's LPs |
| 6 | Agent trade | Still 0.30% |
| 7 | Honest score | Posted by another account. The script stops here if the window is longer than 15 minutes |
| 8 | Finalize | Run the script again after the window: the score is written to `axion.score` |
| 9 | Agent trade | The fee the score's tier earns, e.g. 0.15% |

The scorer reads wide `eth_getLogs` ranges, which free RPC plans refuse. The backend and the script use a keyless public RPC for that (`PUBLIC_RPC_URL`, with a default on Sepolia), and the same URL is what the verifier page uses to re-run a score in the browser.

## 8. The verifier page

`/verify` needs no sign-in. Enter any name, or link straight to one: `/verify?name=trader.yourname.axion.eth`.

For each lookup the backend's public `GET /verify/:name` reads the owner from `AxionRegistry`, the records from `AxionResolver`, and the owner key, nonce and ledger from the account, all at request time. Recent `Executed`, `Rejected` and `AgentReported` events come from the indexer. To serve it from a public URL, host the backend and the frontend and set `NEXT_PUBLIC_API_URL`, `CORS_ORIGINS` and `AUTH_DOMAIN` to the public hosts; in production the backend also requires `JWT_SECRET` and `KEY_ENCRYPTION_KEY`.

To check a record without Axion's server, ask ENS directly:

```bash
NAME=trader.yourname.axion.eth
DNS=$(python3 -c "n='$NAME'; print('0x'+''.join('%02x'%len(l)+l.encode().hex() for l in n.split('.'))+'00')")
cast call $RESOLVER 'resolve(bytes,bytes)(bytes)' $DNS \
  $(cast calldata 'text(bytes32,string)' $(cast namehash $NAME) axion.status)
```

### Independently verify ENS discovery and account consent

After preparing and activating a fresh agent with the owner wallet, run the read-only check from a checkout with the shared package built:

```sh
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com node shared/check-ens-agent.mjs trader.example.axion.eth
```

Supply the name you own in place of the example. The command reads `agent-context`, `agent-endpoint[web]` and the listed Sepolia accounts through the official Universal Resolver, at one block. Each listed Axion contract account must accept the chain-, account-, name- and expiry-bound consent under ERC-1271. Open the URL from the resulting evidence in a fresh browser. The operating account association is separate from a receiving address and has no effect on the wallet's mandate.

For the legacy demo, use `trader.demo-mlntsp.axion.eth --status-only` to check the current policy state. It predates the profile setup. Publishing and renewing profile records for that existing name requires its owner signer. Axion's wildcard namespace uses its own access controls. A delegated record under ENSv2 Enhanced Access Control needs an additional live deployment and revocation test.

[ENSIP-26](https://docs.ens.domains/ensip/26/) · [ENSIP-28](https://docs.ens.domains/ensip/28/)
