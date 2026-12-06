# Gas optimisation plans

An Axion agent trade costs about 1.07M gas, roughly 7× a normal Uniswap swap. Almost all of the extra cost is the SLH-DSA signature. This document lists the ways to cut it and which one we plan to build first.

Nothing here is implemented yet.

## Where the gas goes

| Part of an agent trade | Gas |
|---|---|
| SLH-DSA-SHA2-128s verification | ~647,000 |
| Signature calldata (7,856 bytes) | ~125,000 |
| ENS reads, policy checks, Uniswap v4 swap, ledger | ~300,000 |
| **Total** | **~1,070,000** |

These are local `forge test` numbers (see [contracts/README.md](contracts/README.md)). The only Sepolia measurement so far is the bare verification at 774,958 gas, which matches the first two rows.

For comparison:

| Transaction | Gas | Axion trade vs. this |
|---|---|---|
| Plain ETH transfer | 21,000 | ~51× |
| ERC-20 transfer | ~45,000–65,000 | ~16–24× |
| Uniswap swap from a normal wallet | ~150,000 | ~7× |
| Uniswap swap from an ERC-4337 smart account | ~202,000–207,000 | ~5× |

The comparison figures are typical values from public fee guides and Alchemy's smart-account benchmarks.

The signature is about 770,000 of the 1.07M, so it is the only part worth moving. The policy checks, ENS reads and the swap stay on-chain: they are what stops a misbehaving agent.

## Options

### 1. One-time hash keys per session (planned first)

The agent pays for one SLH-DSA verification per session instead of one per trade.

1. Off-chain, the agent generates a set of one-time WOTS+ keys (for example 1,024) and builds a Merkle tree over their public keys.
2. The agent signs the tree's root once with its SLH-DSA key. The account verifies that signature and stores the root with an expiry.
3. Each trade carries one WOTS+ signature over the intent digest, plus the Merkle path for that key.
4. The account uses the agent's nonce as the key index, so each one-time key is valid for exactly one trade.

Why this one:

- **It stays hash-only.** WOTS+ and Merkle trees are the building blocks of SLH-DSA itself, so there is still no elliptic curve anywhere, and parts of the existing verifier can be reused.
- **The usual risk of one-time keys is handled by the chain.** Reusing a one-time key breaks it; the on-chain nonce makes reuse impossible.
- **The signature still binds the intent.** Unlike revealing a hash preimage, a WOTS+ signature cannot be lifted from the mempool and attached to a different trade.

Expected saving: the ~770,000 is paid once per session. The per-trade signature check should come in under 100,000 gas, with a signature of about 1 KB instead of 7.8 KB. This is an estimate and has not been measured.

To decide while building:

- Session size and expiry, and how a session is revoked early (clearing the root on an ENS status change is the obvious rule).
- Whether owner intents use sessions too, or keep a full SLH-DSA signature each time.
- Hash function for the chains: SHA-256 to share code with the verifier, or keccak for lower gas.

### 2. Run on an L2

The same 1.07M gas costs a small fraction of mainnet price on a rollup, and Uniswap v4 is deployed on several. No change to the signature scheme is needed.

The account reads the agent's ENS records on every trade, so the resolver has to live on the same chain as the account. That is the main work.

This combines with option 1.

### 3. Sign batches instead of single intents

One SLH-DSA signature covers several intents, or a Merkle root of them, and the cost is split across the batch. It is a small contract change.

It only helps when the agent plans several actions ahead. A trader reacting to the market mostly decides one action at a time.

### 4. Optimistic verification

The relayer posts the intent and signature with a bond. The account does not verify the signature unless someone challenges within a window; a challenge triggers on-chain verification and slashes the bond if the signature is bad.

This is the cheapest per trade. The cost is that a bonded ECDSA relayer could push a forged trade through until it is challenged, which breaks the rule that the relayer authorizes nothing. The policy would still cap the damage. Not planned unless options 1 and 2 are not enough.

### 5. Zero-knowledge proof of the verification

Verify the SLH-DSA signature off-chain and check a short proof on-chain.

Not planned. The proof systems that are cheap to verify (Groth16, PLONK) rely on elliptic-curve pairings, which brings a curve back into the trust path. The hash-based ones (STARKs) cost more gas to verify than the wallet spends today.

## Summary

| Option | Per-trade saving | Keeps "no curve anywhere" | Keeps "relayer authorizes nothing" | Plan |
|---|---|---|---|---|
| 1. One-time hash keys per session | Most of the ~770,000 (estimate) | Yes | Yes | Build first |
| 2. L2 deployment | Same gas, far lower price | Yes | Yes | Build alongside |
| 3. Batched intents | Split across the batch | Yes | Yes | Only if the agent plans ahead |
| 4. Optimistic verification | Nearly all of the ~770,000 | Yes | No | Hold |
| 5. ZK proof | Depends on proof system | No (cheap ones) | Yes | Rejected |
