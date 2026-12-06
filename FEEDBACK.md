# Feedback on building with Uniswap v4

Axion Wallet is a post-quantum smart account whose trading agent swaps directly on the v4 `PoolManager`. We also wrote a hook, `AxionAgentHook`, that sets the LP fee per swap from the swapper's audited score, and a contract, `ScoreBond`, that donates slashed bonds to the pool's LPs. We built against `@uniswap/v4-core` only, with Foundry, and deployed on Sepolia.

## What worked well

- **The unlock and flash-accounting model.** A smart account can call `unlock`, `swap`, `sync`, `settle` and `take` itself in about 30 lines, with no router. That mattered to us: because the account is the caller, the hook's `sender` is the account, and we can price a swap by who is trading without trusting anything in `hookData`.
- **Per-swap fee override.** Returning the fee with `OVERRIDE_FEE_FLAG` from `beforeSwap` on a dynamic-fee pool did exactly what we needed, with no storage in the hook.
- **The `Swap` event carries the fee.** We could prove in tests and in the demo which fee each swap paid by reading one event.
- **`donate`.** Sending a slashed bond to in-range LPs was one call inside an unlock.
- **`extsload` and `StateLibrary`.** Reading `slot0` and liquidity off-chain without a lens contract was simple.

## Where we lost time

1. **A hook and the contract it reads need each other's address.** Our hook stores the `ScoreBond` address, and `ScoreBond` stores the pool key, which contains the hook. The hook address must also be mined for its permission bits, so neither can simply be deployed first. We solved it by predicting `ScoreBond`'s address from the deployer's nonce, mining the hook for that address, then deploying `ScoreBond`. A documented pattern for "hook plus companion contract" would have saved several hours.
2. **Address mining lives outside v4-core.** We depend only on v4-core, so we wrote our own salt loop in the deploy script. A small miner in core, or a clear pointer to the periphery one from the hook docs, would help.
3. **`sender` in hooks is the caller of `swap`, usually a router.** This is the right design, but it is easy to miss. Most hooks that want the end user must take it from `hookData` and then cannot trust it. The docs could state this more prominently, with the direct-caller approach as the trustworthy alternative.
4. **Liquidity and test swaps without periphery.** To seed our pool and keep it priced we used `PoolModifyLiquidityTest` and `PoolSwapTest` from v4-core's test artifacts, and found the already deployed copies on Sepolia by searching. A list of the deployed test routers per network next to the `PoolManager` address would be useful.
5. **Public Sepolia pools are far from market price.** When we checked, the ETH/USDC v4 pools on Sepolia priced ETH at about $46,800 against a market price near $1,400, and nearly all liquidity was in native-ETH pools. An agent whose minimum output comes from an oracle cannot trade them honestly, so we created our own pool with test tokens. A maintained, sensibly priced reference pool on a testnet would make "trades on a real pool" demos possible.
6. **`donate` can fail on an empty range.** A donation reverts when no liquidity is in range. In a slashing path that must not revert, we had to wrap it and keep the amount for a later retry. The interface comments mention just-in-time liquidity; this case deserves a line as well.

## Requests

- A documented deployment recipe for a hook with a companion contract.
- Deployed test router addresses listed per network.
- A reference testnet pool kept near market price.
- A short "who is `sender`?" section in the hook documentation.

## Review the integration

The [submission checklist](backend/UNISWAP-SUBMISSION.md) links the initialization receipts for both pools, the legacy swap-and-pause demonstration, the public deployment manifest and the local Foundry commands. The direct unlock flow is in [AxionAccount](contracts/src/AxionAccount.sol#L270-L311).
