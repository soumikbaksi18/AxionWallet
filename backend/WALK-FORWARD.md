# Point-in-time strategy replay

Build the shared package and backend with their lockfiles. Supply an input JSON object with `candles` (contiguous OHLCV bars in the existing `{t,o,h,l,c,v}` format) and `options`. The opening timestamp `t` is in Unix milliseconds. For example, set the options as follows and supply at least 300 hourly bars.

```json
{
  "timeframe": "1h",
  "lookbackBars": 240,
  "evaluationBars": 60,
  "costBps": 35,
  "config": {
    "allocationUsd": 1000,
    "dailyCapUsd": 400,
    "maxSlippageBps": 50,
    "maxActionsPerHour": 5,
    "expiresAt": 4102444800000
  }
}
```

```sh
node backend/scripts/replay.mjs candles.json > replay.json
npm --prefix backend test -- --run src/backtest
```

Each split selects a frozen rules plan using only the completed lookback bars. The first trade can fill at the first evaluation bar's open. Later entries use the existing live sizing function with volatility from earlier bars, the allocation and daily caps, and available cash. Every held-out bar belongs to at most one split. The report carries the data hash and repeatable options, and compares cash, buy-and-hold, and the selected rules plan. Two result views show zero-cost and modeled-cost performance.

The replay models fills from OHLC and explicit per-side costs and liquidates open inventory at each window end. It shares entry sizing with live trading. Chain execution priority, exact fee tiers, partial fills, gas, model supervision and live sell constraints require additional replay inputs. A caller can supply a separately frozen selection through the runner callback. The CLI evidence represents the deterministic rules baseline. The dashboard's existing backtest still describes the selection window.

[FinRL](https://arxiv.org/abs/2011.09607) · [Point-in-time evaluation](https://arxiv.org/abs/2605.28359)
