import { concat, getAddress, getContractAddress, keccak256, type Address, type Hex } from "viem";
import { isPublicKey } from "./keys.js";

/**
 * AxionFactory deploys each account as an ERC-1167 clone at a CREATE2 address whose salt is
 * keccak256(PQ public key). So the address is known before deployment, a recovered phrase
 * finds the same account, and no other key can ever be deployed at that address.
 */

export function cloneInitCode(implementation: Address): Hex {
  return concat([
    "0x3d602d80600a3d3981f3363d3d373d3d3d363d73",
    getAddress(implementation),
    "0x5af43d82803e903d91602b57fd5bf3",
  ]);
}

export function accountSalt(publicKey: Hex): Hex {
  if (!isPublicKey(publicKey)) throw new Error("Not an SLH-DSA-SHA2-128s public key");
  return keccak256(publicKey);
}

export function predictAccountAddress(p: { factory: Address; implementation: Address; publicKey: Hex }): Address {
  return getContractAddress({
    opcode: "CREATE2",
    from: getAddress(p.factory),
    salt: accountSalt(p.publicKey),
    bytecodeHash: keccak256(cloneInitCode(p.implementation)),
  });
}
