# Agentic Markets · Build with Uniswap

| Requirement | Evidence or action |
| --- | --- |
| Public open-source repository | [AxionWallet](https://github.com/soumikbaksi18/AxionWallet) · [MIT license](../LICENSE). |
| Builder feedback | [Root feedback file](../FEEDBACK.md). A team member must submit its [public URL](https://github.com/soumikbaksi18/AxionWallet/blob/main/FEEDBACK.md) in the [Uniswap feedback form](https://developers.uniswap.org/hackathon-feedback) and record confirmation in the submission. |
| Award eligibility | Confirm the registered entry track in ETHGlobal. Select the standard award or the Continuity-only award according to that registration. For Continuity, pin the prior baseline, submission commit and substantive event work. |
| Reviewable integration | [Contract call sites](../README.md#uniswap-integration-where-to-look), [Sepolia deployments](../README.md#sepolia-deployment) and [local acceptance tests](../README.md#run-it-locally). |

## What the receipts establish

- The [legacy Initialize receipt](https://sepolia.etherscan.io/tx/0x70c6ca8c442adf07bede90c6e0e76fe8407a7781237a8fd8d8bc7f3d30650a69) is for the fixed 30 bps test-token pool with a zero hook. The [allowed swap](https://sepolia.etherscan.io/tx/0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735), [owner pause](https://sepolia.etherscan.io/tx/0x0dbed32eb2961b9a0f5b8b5917a6c0f386874f1fd7514a227) and [rejected follow-up](https://sepolia.etherscan.io/tx/0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253) use this setup.
- The [current Initialize receipt](https://sepolia.etherscan.io/tx/0x7e5adaf2259aa652be337070e2de98ffd2f83b1ddb927c33bfda1b2fcc4ac58a) and [liquidity receipt](https://sepolia.etherscan.io/tx/0xefaff9d86024a179bb17034315e60332ca38858fe6e53349fa92e05cf866c946) show that the dynamic-fee pool was initialized and seeded. To claim observed tier changes or bond settlement, attach transactions from that pool with the fee, score or donation events.
- Both pools use the [official Sepolia v4 PoolManager](https://developers.uniswap.org/docs/protocols/v4/deployments) and the assets in the [deployment manifest](../contracts/deployments/sepolia.json). USDC and WETH are mintable test tokens. The test oracle and optional keeper are demo infrastructure. ERC-8004 validation through the score contract was exercised with a stand-in registry.

## Review commands

Follow the lockfile installs in [the README](../README.md#run-it-locally), then use:

```sh
(cd contracts && forge test --match-contract 'AxionAccountTest|ScoreBondHookTest')
```

For browser and live chain evidence, use the [hosted verifier](https://axion-wallet.vercel.app/verify?name=trader.demo-mlntsp.axion.eth) and the [Sepolia walk-through](../SEPOLIA.md). Record the exact repo commit and transaction URLs in the submission. Confirm the public URL and selected award from a logged-out session before submitting.
