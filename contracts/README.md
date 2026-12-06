# Axion contracts

Foundry project. Solidity 0.8.26, Cancun.

| Contract | Role |
|---|---|
| `SlhDsaSha2_128s` | FIPS 205 SLH-DSA-SHA2-128s verification (pure mode, with context string). Kagami / Quantum Smart Wallet gas-optimized verifier: ADRS in one `mstore`, in-place SHA-256, unrolled WOTS chains. |
| `AxionAccount` | The wallet. No ECDSA key. Runs owner and agent intents, swaps directly on the Uniswap v4 PoolManager, enforces the agent's mandate, records `Executed` and `Rejected` events. ERC-1271 with the owner's SLH-DSA key. |
| `SlhDsaVerifier` | The verifier as a contract: one stateless `verify` function. The account calls it with STATICCALL. |
| `AxionPolicy` | The agent policy check (step 4 below). Stateless: reads the agent's ENS records and the oracle, and is given the agent's counters by the account. |
| `AxionFactory` | ERC-1167 clones at CREATE2(salt = keccak256(PQ public key)). Hands out `<label>.<root>` names. No owner, no upgrades. |
| `AxionResolver` | ENS resolver with one writer per record: the name's owner (the account) for key, mandate, status, model and last action; ScoreBond alone for `axion.score`. Records follow the current owner. |
| `PythOracle` | Oracle floor for `minAmountOut`. Refuses stale or uncertain prices. |

## How an agent trade is checked

1. The agent's name must be owned by this account; its key comes from `axion.pqkey`.
2. SLH-DSA signature over the EIP-712 digest (domain: chain + account). Bad signature: revert.
3. Nonce for that agent. Wrong nonce: revert.
4. Policy, in this order: status → mandate expiry → deadline → token → pool → recipient → actions/hour → daily cap → allocation cap → oracle floor. A failure emits `Rejected(code)` and uses up the nonce. The order and codes match `shared/src/policy.ts`.
5. Swap through `PoolManager.unlock`, so the hook's `sender` is the account. Output below `minAmountOut`: revert.

## Why the account is three contracts

Sepolia caps a transaction at 16,777,216 gas (EIP-7825) and charges about 1,580 gas per byte
of deployed code, so one contract can be at most about 10,400 bytes. With the verifier and
the policy compiled in, `AxionAccount` was 13,253 bytes and needed 21.0M gas to deploy.
Both are stateless, so they are now their own contracts and the account holds their
addresses as immutables: nobody can change them, and each clone still has no admin and no
upgrade path. `test/AccountSplit.t.sol` fails if the account grows past 10,000 bytes.

| Contract | Runtime bytes | Deployment gas on Sepolia (node estimate) |
|---|---|---|
| `AxionAccount` | 9,573 | 15,249,156 |
| `AxionResolver` | 3,905 | 6,298,403 |
| `AxionPolicy` | 2,625 | 4,303,615 |
| `AxionFactory` | 2,406 | 3,963,097 |
| `SlhDsaVerifier` | 1,789 | 2,998,637 |

The split did not cost gas per trade: an agent buy went from 867,160 to 851,878 execution gas.

Foundry underestimates creation gas on Sepolia. A deployment that runs out of gas leaves no
code, and later calls to that address still "succeed", so check `cast code` for every
address after deploying, or deploy each contract with `cast send --create --gas-limit`.

## Gas (local, `forge test`)

| Operation | Gas |
|---|---|
| SLH-DSA-SHA2-128s verify | **~647,000** (was ~989,000 before the Kagami optimizer) |
| Agent buy (verify + ENS reads + policy + v4 swap + ledger) | **~940,000** (was ~1,373,000) |
| Signature calldata (7,856 bytes) | ~125,000 extra |
| Deploy everything | ~5,700,000 |

Sepolia (same optimized verifier, Kagami `VerifyBench`, 2026-12-06):

| | Optimized | Reference |
|---|---|---|
| Contract | [`0xc8d6a941…f0cf14`](https://sepolia.etherscan.io/address/0xc8d6a941ecca6317f9cfb4e814d2b2d002f0cf14) | [`0x658affc8…60092a`](https://sepolia.etherscan.io/address/0x658affc86a876e41b71e71925979b5712060092a) |
| `verifyTx` | [`0xb46754f3…fc97dea`](https://sepolia.etherscan.io/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea) | [`0x807a56d1…9730ca1`](https://sepolia.etherscan.io/tx/0x807a56d189bbdbed6b413cf212b9cb1c55ffc054a95c0c1b2eda48bd89730ca1) |
| Gas used | **774,958** | 1,185,901 |
| Calldata | 8,068 bytes (signature 7,856 bytes) | 8,068 bytes |

## Run

```bash
(cd ../shared && npm install && npm run build)   # tests sign with @axion/shared through FFI
npm install
forge test
forge test --match-contract SlhDsa -vv           # prints verification gas
```

Tests use real SLH-DSA keys and signatures from `@axion/shared` (`test/ffi/axion.mjs`) and Uniswap's own compiled PoolManager from `@uniswap/v4-core`. `SharedCompat.t.sol` checks that addresses, digests, mandate encoding and reject codes match the TypeScript side byte for byte.

## Deploy

```bash
cp .env.example .env    # fill in, checking each address against the official docs
source .env
forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --account <keystore>
```

The root name must be unwrapped in the ENS registry and owned by the factory (the script hands it over when the deployer owns it).
