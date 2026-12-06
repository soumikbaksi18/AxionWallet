# Public decision receipts

A live agent intent submitted by this server commits to a version 1 decision receipt in its existing `rationaleHash` field. The relayer stores the receipt before sending. The transaction record and indexed account verdict remain separate and can update after restart.

`GET /decision-receipts/:digest` serves the payload and transaction status. The public verifier links it from an indexed event whose hash matches the relayer's commitment. Use `decisionReceiptDigest` from the shared package to recompute the digest. Compare to the event from the expected account, the agent node, and the nonce. An EVM-successful transaction can still emit `Rejected`. Older rationale hashes continue to appear as ordinary event evidence.

The digest is Keccak-256 of the UTF-8 fixed-order JSON array in the shared encoder, prefixed by its domain string. Addresses and hashes are lowercase. ABI integers use decimal strings, and decision and input times use epoch milliseconds. The input timestamp is the latest strategy bar when available. The block is the head observed during preflight. Market and policy calls can span blocks. The receipt contains a plan hash and rationale hash, omitting prompts, credentials and raw market inputs.

The digest verifies what was committed, while the input data, plan attribution and assessment remain the application's reports. Local preflight skips remain separate in the authenticated activity feed. A forced policy probe is labeled `probe`.

[AgentSpec](https://arxiv.org/abs/2503.18666) · [τ-bench](https://arxiv.org/abs/2406.12045)
