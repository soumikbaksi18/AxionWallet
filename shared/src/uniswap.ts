import { encodeAbiParameters, getAddress, keccak256, type Address, type Hex } from "viem";

/** Uniswap v4 PoolKey. currency0 < currency1 by address. */
export type PoolKey = {
  currency0: Address;
  currency1: Address;
  /** Fee in hundredths of a bip, or DYNAMIC_FEE_FLAG when the hook sets the fee per swap. */
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

/** LPFeeLibrary.DYNAMIC_FEE_FLAG: the pool's fee comes from the hook (AxionAgentHook). */
export const DYNAMIC_FEE_FLAG = 0x800000;

export function sortCurrencies(a: Address, b: Address): [Address, Address] {
  const [x, y] = [getAddress(a), getAddress(b)];
  if (x === y) throw new Error("A pool needs two different currencies");
  return BigInt(x) < BigInt(y) ? [x, y] : [y, x];
}

export function poolKey(p: { tokenA: Address; tokenB: Address; fee: number; tickSpacing: number; hooks: Address }): PoolKey {
  const [currency0, currency1] = sortCurrencies(p.tokenA, p.tokenB);
  return { currency0, currency1, fee: p.fee, tickSpacing: p.tickSpacing, hooks: getAddress(p.hooks) };
}

/** PoolId = keccak256(abi.encode(PoolKey)). */
export function poolIdOf(key: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}
