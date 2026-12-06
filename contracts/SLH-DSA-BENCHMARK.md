# SLH-DSA authorization measurements

Axion uses SLH-DSA-SHA2-128s for owner-authorized calls, agent intents, reports and the ERC-1271 path. It uses a separate signing context for each purpose. The relayer pays gas from an Ethereum EOA. ENS, the PoolManager, the underlying chain and the demo price feed each retain their own trust assumptions.

## Reproduce measurements

```sh
npm --prefix shared ci
npm --prefix shared run build
node shared/benchmark-slh-dsa.mjs 15
npm --prefix contracts ci
(cd contracts && forge test --match-contract 'SlhDsaSha2_128sTest|AxionAccountTest' --gas-report)
```

The JavaScript command times key generation from an already sampled seed, signing and verification separately. It discards two warm-up runs, checks every signature and prints the median, platform, runtime and byte count. It excludes mnemonic derivation, worker messaging and page load. Record browser and device timing separately if presenting browser performance.

The Foundry configuration pins solc 0.8.26, Cancun, the IR pipeline and 200 optimizer runs. `test_gas` measures the verifier call with `gasleft()`. That measurement excludes transaction intrinsic and calldata gas. Receipt gas includes the whole transaction, including calldata and contract work, and should be reported independently.

| Sepolia operation | Receipt gas | Calldata bytes | Transaction |
| --- | ---: | ---: | --- |
| Standalone verification | 774,958 | 8,068 | [Receipt](https://sepolia.etherscan.io/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea) |
| Allowed agent intent | 996,929 | 8,420 | [Receipt](https://sepolia.etherscan.io/tx/0x79b147a5fb2fc1972183ff64f79a996b204aa59d52dfb49ad95d742c8070d735) |
| Owner-authorized ENS pause | 843,917 | 8,484 | [Receipt](https://sepolia.etherscan.io/tx/0x0dbed32eb2961b9a0f5b8b5917a6c0f34d9a425d090c0c386874f1fd7514a227) |
| Policy-rejected agent intent | 860,189 | 8,420 | [Receipt](https://sepolia.etherscan.io/tx/0x66a645be05d912f2b8390bf096abc6486ff92f05d4745f96e4e50c60a796f253) |

For each hash, record the chain ID, the code revision, `cast receipt --rpc-url "$SEPOLIA_RPC_URL" --json "$tx"` gasUsed, and the length of the `cast tx --rpc-url "$SEPOLIA_RPC_URL" --json "$tx"` input. The `0x` prefix is two characters and each calldata byte occupies two hexadecimal digits.

## Trust boundaries

- The frontend signing worker holds the unlocked owner key. The owner authorizes account administration, ENS edits and withdrawals. The backend has the trading agent key, and its allowed actions are bounded by the current account policy.
- The relayer can select and submit authorized payloads and pay fees. Nonce, deadline, signatures and on-chain policy govern what can take effect. The relayer can delay or withhold a submission.
- The Sepolia feed uses a trusted updater, and the optional keeper trades to maintain the demo pool price. The test assets are mintable. The indexer assembles history for display and the original receipts remain independently inspectable.
- Axion's wildcard registry and resolver handle subnames. The scope is account authorization on Ethereum, while transaction inclusion, ENS infrastructure and v4 liquidity depend on their respective systems.

[Benchmark methodology](https://arxiv.org/abs/2510.09271) · [Verifier tests](test/SlhDsaSha2_128s.t.sol) · [Local setup and deployment](../SEPOLIA.md)

## Local sample

On Apple M4 Pro, arm64 macOS and Node.js v22.23.1, 15 measured samples yielded median key generation of 99.40 ms, signing of 762.02 ms and verification of 1.05 ms. The signature was 7,856 bytes. These are Node.js measurements.
