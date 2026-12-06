# @axion/shared

The Axion protocol in one place. The backend and frontend import it; the Solidity contracts mirror it, and `contracts/test/SharedCompat.t.sol` checks they agree byte for byte.

| Module | What it defines |
|---|---|
| `keys` | 24-word phrase → HKDF → SLH-DSA-SHA2-128s keypair; sign and verify under a FIPS 205 context |
| `intent` | The swap intent, its EIP-712 digest (bound to chain and account), ABI and JSON encoding |
| `mandate` | The agent's limits stored in `axion.policy`, with validation and defaults |
| `policy` | Reject codes (same numbering as the contract), ATLAS mapping, the check order, ledger updates |
| `ens` | Record keys, who may write each one, names and nodes |
| `account` | CREATE2 address of an account from its PQ public key |
| `operations` | Owner call batches and agent reports (`axion.lastAction`, self-pause) |
| `auth` | Sign-in challenge signed with SLH-DSA |
| `uniswap` | v4 PoolKey and PoolId |

```bash
npm install
npm run build   # dist/, needed before backend or frontend can import it
npm test
```

Signing takes about a second (SLH-DSA-SHA2-128s is the small-signature, slow-signing variant). Verifying takes about 2 ms.
