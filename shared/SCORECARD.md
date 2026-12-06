# Recompute an Axion scorecard from Sepolia

Build the shared package, then choose a confirmed end block after the name's registration. This command uses the deployed v1 scoring formula and adds a separately versioned evidence manifest.

```sh
npm --prefix shared ci
npm --prefix shared run build
export SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
node shared/scorecard.mjs trader.demo-mlntsp.axion.eth "$END_BLOCK" > scorecard.json
node shared/scorecard.mjs trader.demo-mlntsp.axion.eth "$END_BLOCK" "$(jq -r .digest scorecard.json)"
```

The manifest pins chain, account, name, registration and end block hashes, oracle and token addresses. It carries the scored trade inputs, price marks, counts by rejection code, unique receipt hashes and actual gas paid in wei. The score includes realized test-token P&L and marks open inventory using the last oracle update. Gas is shown separately in native wei, with no currency conversion into P&L. Reverts without agent events and off-chain skips remain outside this collection.

The manifest digest uses recursively sorted JSON keys, UTF-8, Keccak-256 and decimal strings for big integers. Logs are sorted by block and log index. Compare the manifest digest by replaying from an independent RPC. Compare the nested `scoreHash` with the score payload recorded by ScoreBond. These are separate commitments.

The deployed ScoreBond uses bonded claims and committee votes. The contract can check commitments, timing, eligibility and votes. It relies on the committee to resolve scoring disagreements. A reviewer should challenge an inconsistent result under the deployed rules and provide the identical range, receipt evidence and divergent recomputation.

[τ-bench outcome methodology](https://arxiv.org/abs/2406.12045) · [Sepolia ScoreBond flow](../SEPOLIA.md)

The [published demo manifest](evidence/sepolia-demo-scorecard-v1.json) covers blocks 12,281,830–12,281,835. Recompute its digest directly:

```sh
node shared/scorecard.mjs trader.demo-mlntsp.axion.eth 12281835 0x97a21a44ada4a0285497d59f19e7e60e890353ceccd9c17156c50d2a98422f64
```
