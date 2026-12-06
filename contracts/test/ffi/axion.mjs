#!/usr/bin/env node
// Bridge from Foundry tests to @axion/shared, so contract tests use real FIPS 205 keys and
// signatures and cross-check every digest and address against the TypeScript side.
// Output is hex; Foundry's vm.ffi decodes it to bytes.
import { decodeAbiParameters, encodeAbiParameters, hexToString, stringToBytes, toHex } from "viem";
import {
  agentReportDigest,
  decodeIntent,
  defaultMandate,
  encodeMandate,
  intentDigest,
  keypairFromSeed,
  ownerCallsDigest,
  predictAccountAddress,
  pqSign,
  pqVerify,
  REJECT_CODES,
} from "@axion/shared";

const [cmd, ...args] = process.argv.slice(2);
const hexToBytes = (h) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ""), "hex"));

const out = {
  // keypair <seed48hex> → abi.encode(bytes32 publicKey, bytes secretKey)
  keypair([seed]) {
    const kp = keypairFromSeed(hexToBytes(seed));
    return encodeAbiParameters([{ type: "bytes32" }, { type: "bytes" }], [kp.publicKey, toHex(kp.secretKey)]);
  },
  // sign <secretKeyHex> <context> <messageHex> → signature (deterministic)
  sign([sk, ctx, msg]) {
    return pqSign(msg, hexToBytes(sk), ctx, { randomized: false });
  },
  // verify <publicKey> <context> <messageHex> <sigHex> → 0x01 / 0x00
  verify([pk, ctx, msg, sig]) {
    return pqVerify(sig, msg, pk, ctx) ? "0x01" : "0x00";
  },
  // digest <chainId> <account> <abiEncodedIntent> → bytes32
  digest([chainId, account, encoded]) {
    return intentDigest(decodeIntent(encoded), { chainId: Number(chainId), account });
  },
  // predict <factory> <implementation> <publicKey> → abi.encode(address)
  predict([factory, implementation, publicKey]) {
    return encodeAbiParameters([{ type: "address" }], [predictAccountAddress({ factory, implementation, publicKey })]);
  },
  // owner-digest <chainId> <account> <abi.encode(Call[] calls, uint64 nonce, uint64 deadline)> → bytes32
  "owner-digest"([chainId, account, encoded]) {
    const [calls, nonce, deadline] = decodeAbiParameters(
      [
        { type: "tuple[]", components: [{ name: "target", type: "address" }, { name: "value", type: "uint256" }, { name: "data", type: "bytes" }] },
        { type: "uint64" },
        { type: "uint64" },
      ],
      encoded,
    );
    return ownerCallsDigest({ calls: [...calls], nonce, deadline }, { chainId: Number(chainId), account });
  },
  // report-digest <chainId> <account> <agentNode> <lastActionHex> <pause 0|1> <nonce> → bytes32
  "report-digest"([chainId, account, agentNode, lastAction, pause, nonce]) {
    return agentReportDigest(
      { agentNode, lastAction: hexToString(lastAction), pause: pause === "1" || pause === "true", nonce: BigInt(nonce) },
      { chainId: Number(chainId), account },
    );
  },
  // default-mandate <baseToken> <token> <poolId> <now> → abi-encoded Mandate
  "default-mandate"([baseToken, token, poolId, now]) {
    return encodeMandate(defaultMandate({ baseToken, tokens: [token], poolId, now: BigInt(now) }));
  },
  // codes → abi.encode(string[]) in on-chain order
  codes() {
    return encodeAbiParameters([{ type: "string[]" }], [[...REJECT_CODES]]);
  },
  // context <name> → the FIPS 205 context bytes
  context([name]) {
    return toHex(stringToBytes({ intent: "axion.intent.v1", auth: "axion.auth.v1", erc1271: "axion.1271.v1" }[name]));
  },
}[cmd];

if (!out) {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
process.stdout.write(out(args));
