import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddress,
  isHex,
  keccak256,
  stringToBytes,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { DOMAIN } from "./constants.js";
import { pqSign, pqVerify, type SignOptions } from "./keys.js";

/**
 * What the agent (or the owner) asks the account to do. It is a structured swap request,
 * never calldata: the account builds the Uniswap call itself, so the signer cannot point
 * it at another contract or another recipient without the policy seeing it.
 */
export type Intent = {
  /** ENS namehash of the agent that signed, or OWNER_NODE when the owner signs. */
  agentNode: Hex;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  /** Signer's floor. The account also checks it against the oracle, so a low value is rejected. */
  minAmountOut: bigint;
  /** Uniswap v4 PoolId. */
  poolId: Hex;
  recipient: Address;
  /** Unix seconds. */
  deadline: bigint;
  /** Must equal the account's next nonce for this signer. */
  nonce: bigint;
  /** keccak256 of the agent's plain-text rationale, so the feed can prove what the agent said. */
  rationaleHash: Hex;
};

export const OWNER_NODE: Hex = zeroHash;

export const INTENT_FIELDS = [
  { name: "agentNode", type: "bytes32" },
  { name: "tokenIn", type: "address" },
  { name: "tokenOut", type: "address" },
  { name: "amountIn", type: "uint256" },
  { name: "minAmountOut", type: "uint256" },
  { name: "poolId", type: "bytes32" },
  { name: "recipient", type: "address" },
  { name: "deadline", type: "uint64" },
  { name: "nonce", type: "uint64" },
  { name: "rationaleHash", type: "bytes32" },
] as const;

/** `Intent(bytes32 agentNode,address tokenIn,...)`: the Solidity typehash is keccak256 of this. */
export const INTENT_TYPE = `Intent(${INTENT_FIELDS.map((f) => `${f.type} ${f.name}`).join(",")})`;
export const INTENT_TYPEHASH: Hex = keccak256(stringToBytes(INTENT_TYPE));

const INTENT_TUPLE = [{ type: "tuple", components: INTENT_FIELDS }] as const;

/** chainId and the account address make every digest unique to one account on one chain. */
export type IntentDomain = { chainId: number; account: Address };

export function intentDigest(intent: Intent, domain: IntentDomain): Hex {
  return hashTypedData({
    domain: { name: DOMAIN.name, version: DOMAIN.version, chainId: domain.chainId, verifyingContract: domain.account },
    types: { Intent: INTENT_FIELDS },
    primaryType: "Intent",
    message: intent,
  });
}

export function rationaleHash(rationale: string): Hex {
  return keccak256(stringToBytes(rationale.normalize("NFC")));
}

export type IntentParams = Omit<Intent, "rationaleHash"> & { rationale: string };

/** Builds an intent with checksummed addresses and the rationale hashed. */
export function makeIntent({ rationale, ...rest }: IntentParams): Intent {
  return {
    ...rest,
    tokenIn: getAddress(rest.tokenIn),
    tokenOut: getAddress(rest.tokenOut),
    recipient: getAddress(rest.recipient),
    rationaleHash: rationaleHash(rationale),
  };
}

export type SignedIntent = { intent: Intent; digest: Hex; signature: Hex };

export function signIntent(intent: Intent, domain: IntentDomain, secretKey: Uint8Array, opts?: SignOptions): SignedIntent {
  const digest = intentDigest(intent, domain);
  return { intent, digest, signature: pqSign(digest, secretKey, "intent", opts) };
}

export function verifyIntent(intent: Intent, domain: IntentDomain, signature: Hex, publicKey: Hex): boolean {
  return pqVerify(signature, intentDigest(intent, domain), publicKey, "intent");
}

/** ABI encoding of the Intent struct, as `execute(Intent,bytes)` receives it. */
export function encodeIntent(intent: Intent): Hex {
  return encodeAbiParameters(INTENT_TUPLE, [intent]);
}

export function decodeIntent(data: Hex): Intent {
  const [decoded] = decodeAbiParameters(INTENT_TUPLE, data);
  return { ...decoded };
}

/** JSON-safe form: bigints as decimal strings. */
export type IntentJson = { [K in keyof Intent]: Intent[K] extends bigint ? string : Intent[K] };

export function intentToJson(intent: Intent): IntentJson {
  return {
    ...intent,
    amountIn: intent.amountIn.toString(),
    minAmountOut: intent.minAmountOut.toString(),
    deadline: intent.deadline.toString(),
    nonce: intent.nonce.toString(),
  };
}

const UINT = /^(0|[1-9]\d*)$/;
const UINT64_MAX = 2n ** 64n - 1n;
const UINT256_MAX = 2n ** 256n - 1n;

function uint(value: unknown, field: string, max: bigint): bigint {
  if (typeof value !== "string" || !UINT.test(value)) throw new Error(`${field}: expected an unsigned integer string`);
  const n = BigInt(value);
  if (n > max) throw new Error(`${field}: out of range`);
  return n;
}

function address(value: unknown, field: string): Address {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) throw new Error(`${field}: expected an address`);
  return getAddress(value);
}

function bytes32(value: unknown, field: string): Hex {
  if (typeof value !== "string" || !isHex(value, { strict: true }) || value.length !== 66) {
    throw new Error(`${field}: expected 32 bytes of hex`);
  }
  return value.toLowerCase() as Hex;
}

/** Parses untrusted JSON (from an API body or the LLM pipeline). Throws on anything malformed. */
export function intentFromJson(json: unknown): Intent {
  if (typeof json !== "object" || json === null) throw new Error("Intent must be an object");
  const o = json as Record<string, unknown>;
  return {
    agentNode: bytes32(o.agentNode, "agentNode"),
    tokenIn: address(o.tokenIn, "tokenIn"),
    tokenOut: address(o.tokenOut, "tokenOut"),
    amountIn: uint(o.amountIn, "amountIn", UINT256_MAX),
    minAmountOut: uint(o.minAmountOut, "minAmountOut", UINT256_MAX),
    poolId: bytes32(o.poolId, "poolId"),
    recipient: address(o.recipient, "recipient"),
    deadline: uint(o.deadline, "deadline", UINT64_MAX),
    nonce: uint(o.nonce, "nonce", UINT64_MAX),
    rationaleHash: bytes32(o.rationaleHash, "rationaleHash"),
  };
}
