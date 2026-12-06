import type { Address, Hex } from 'viem';

/** A signed-in owner: the Axion account and the SLH-DSA public key that controls it. */
export type Owner = { address: Address; publicKey: Hex };

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Owner;
    refreshTokens: false;
  }
}
