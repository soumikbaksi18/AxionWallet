# Agentic Markets demo acceptance

## Local run

From the repository root, use Node.js 24 and Foundry v1.8.5.

```sh
npm --prefix shared ci
npm --prefix shared run build
npm --prefix contracts ci
npm --prefix backend ci
npm --prefix frontend ci
anvil --host 127.0.0.1 --port 18545 --chain-id 31337
```

In another terminal at the root, load the first Anvil account via RPC and deploy the local fixture. The script writes the manifest under `contracts/deployments/31337.json`.

```sh
export LIVE_RPC_URL=http://127.0.0.1:18545
sender=$(cast rpc --rpc-url "$LIVE_RPC_URL" eth_accounts | jq -er '.[0]')
(cd contracts && forge script script/DeployLocal.s.sol --rpc-url "$LIVE_RPC_URL" --broadcast --unlocked --sender "$sender")
npm --prefix backend run test:e2e
```

The E2E suite starts its own API. It covers a normal strategy-driven swap, idle decisions, and blocked execution. For a manual browser run, start the backend and frontend as described in [Run it locally](../README.md#run-it-locally), using this Anvil URL and its first test-only relayer key in the local backend settings.

## Independent Sepolia check

```sh
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com bash backend/scripts/verify-sepolia-demo.sh
```

The check reads three receipts and asserts the expected account, agent, pool and ENS resolver events. Its inputs are the historical [legacy fixed-fee pool run](../README.md#demo-run-on-sepolia). It sends no transactions. The rejection was a deliberate probe, and the outer transaction succeeded.

## Recording outline

1. Open the [public ENS verifier](https://axion-wallet.vercel.app/verify?name=trader.demo-mlntsp.axion.eth) without a wallet and show Sepolia, the agent's mandate, and the recorded events.
2. On the local fixture or a new testnet agent, show the actual strategy loop generating a decision. Name the model or show the rules fallback. Open the v4 swap receipt. The historical scripted receipt and the normal-loop E2E serve different evidence.
3. Show the owner-authorized ENS pause, then the deliberate contract probe and its rejection. Inspect the receipt for the absence of a v4 swap.
4. End on the user-controlled budget and the test assets, feed and relayer. Record the exact revision with `git rev-parse HEAD` next to the browser link, chain and receipts. Add the final video URL, award track and feedback confirmation to the submission.

The video, fresh hosted browser smoke and partner feedback confirmations are separate submission checks.
