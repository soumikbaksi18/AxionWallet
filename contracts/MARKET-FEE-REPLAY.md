# Market-state fee prototype

The experimental hook uses the pre-swap v4 tick, a timestamped reference tick in raw currency1/currency0 units, trade direction and active liquidity. Moving the price away from the reference increases the fee. The slope doubles below the configured liquidity threshold. Fees are capped to 5–80 bps and use 30 bps if the reference is stale, future-dated, out of range or unavailable. The hook can only return a fee override and has no balance-delta permission. This prototype leaves the deployed score-based hook and mandates unchanged.

Re-run the paired harness from a checkout with shared built and contract dependencies installed:

```sh
(cd contracts && forge test --match-contract MarketStateFeeHookTest -vv)
``

Both pools used tick spacing 60, the same initial price and full-range liquidity, with no keeper. The controlled order flow filled all six swaps. The test prints raw swap amounts, charged fee, final tick, and call gas. The following are Foundry v1.8.5 results using the repository's solc 0.8.26 configuration.

| Order | Fixed fee | Dynamic fee | Fixed output | Dynamic output | Fixed / dynamic call gas |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary, 0.008 WETH in | 30 bps | 30 bps | 23.925909 USDC | 23.925909 USDC | 137,924 / 148,140 |
| Toward shifted reference, 0.008 WETH in | 30 bps | 5 bps | 23.921729 USDC | 23.981708 USDC | 118,331 / 131,025 |
| Away from shifted reference, 25 USDC in | 30 bps | 80 bps | 0.0083104808 WETH | 0.0082688107 WETH | 135,591 / 148,275 |

The dynamic hook cost more gas in every observed case. The toward-reference discount reduced the fee paid to LPs and the away-from-reference premium reduced trader output. Final ticks matched at this trade size. The scenario uses exogenous order flow and a fixed reference shock. It does not measure routing response, markouts over time, or loss-versus-rebalancing. A larger study should value fees and markouts in the same currency, report stale-reference sensitivity and use a real authenticated reference source before proposing a deployment.

[Loss-versus-rebalancing](https://arxiv.org/abs/2208.06046) · [Dynamic fees](https://arxiv.org/abs/2506.02869v3) · [Uniswap v4 dynamic fees](https://developers.uniswap.org/docs/protocols/v4/concepts/dynamic-fees)
