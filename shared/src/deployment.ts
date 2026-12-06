import { getAddress, isAddress, isHex, type Address, type Hex } from "viem";
import type { PoolKey } from "./uniswap.js";

/** Addresses of one Axion deployment, as contracts/script writes them to deployments/<chainId>.json. */
export type Deployment = {
  chainId: number;
  startBlock: number;
  poolManager: Address;
  usdc: Address;
  weth: Address;
  oracle: Address;
  /** `feed`: a push oracle the relayer updates (test networks). `pyth`: Pyth price feeds. */
  oracleKind: "feed" | "pyth" | "other";
  ens: Address;
  rootName: string;
  rootNode: Hex;
  resolver: Address;
  implementation: Address;
  factory: Address;
  /** The SLH-DSA verifier and agent policy the account implementation is bound to. */
  verifier?: Address;
  policy?: Address;
  poolKey: PoolKey;
  poolId: Hex;
  /** Test networks: routers for liquidity and for keeping the pool at the oracle price. */
  lpRouter?: Address;
  swapRouter?: Address;
  /** Phase 6: the score registry, the fee hook on the pool, and the pool used before the hook. */
  scoreBond?: Address;
  hook?: Address;
  legacyPoolId?: Hex;
  /** The test tokens have a public mint (local chain). */
  mintableTokens: boolean;
};

const ADDRESS_KEYS = ["poolManager", "usdc", "weth", "oracle", "ens", "resolver", "implementation", "factory"] as const;

/** Parses the JSON the deploy scripts write. Throws on a missing or malformed field. */
export function parseDeployment(raw: unknown): Deployment {
  const j = raw as Record<string, unknown>;
  const address = (k: string, optional = false): Address | undefined => {
    const v = j[k];
    if (v === undefined && optional) return undefined;
    if (typeof v !== "string" || !isAddress(v, { strict: false })) throw new Error(`deployment.${k} must be an address`);
    return getAddress(v);
  };
  const hex32 = (k: string): Hex => {
    const v = j[k];
    if (typeof v !== "string" || !isHex(v) || v.length !== 66) throw new Error(`deployment.${k} must be 32 bytes of hex`);
    return v;
  };
  const num = (k: string): number => {
    const v = Number(j[k]);
    if (!Number.isInteger(v)) throw new Error(`deployment.${k} must be an integer`);
    return v;
  };
  const out = Object.fromEntries(ADDRESS_KEYS.map((k) => [k, address(k)])) as Record<(typeof ADDRESS_KEYS)[number], Address>;
  const kind = j.oracleKind === "feed" || j.oracleKind === "pyth" ? j.oracleKind : "other";
  return {
    ...out,
    chainId: num("chainId"),
    startBlock: num("startBlock"),
    oracleKind: kind,
    rootName: typeof j.rootName === "string" ? j.rootName : "axion.eth",
    rootNode: hex32("rootNode"),
    poolKey: {
      currency0: address("currency0")!,
      currency1: address("currency1")!,
      fee: num("fee"),
      tickSpacing: num("tickSpacing"),
      hooks: address("hooks")!,
    },
    poolId: hex32("poolId"),
    verifier: address("verifier", true),
    policy: address("policy", true),
    lpRouter: address("lpRouter", true),
    swapRouter: address("swapRouter", true),
    scoreBond: address("scoreBond", true),
    hook: address("hook", true),
    legacyPoolId: j.legacyPoolId === undefined ? undefined : hex32("legacyPoolId"),
    mintableTokens: j.mintableTokens === true,
  };
}
