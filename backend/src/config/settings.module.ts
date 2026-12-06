import { Global, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { predictAccountAddress } from '@axion/shared';
import type { Address, Hex } from 'viem';
import type { Chain } from '../risk/risk.js';
import type { Env } from './env.js';
import { DEMO_MODEL, demoModelFromEnv, llmEnv } from '../llm/demo-model.js';
import { loadSecrets, SECRETS } from './secrets.js';

/** Chain addresses the backend works with, from the environment. */
@Injectable()
export class ChainSettings {
  readonly chainId: number;
  readonly chain: Chain;
  private readonly factory: Address;
  private readonly implementation: Address;

  constructor(config: ConfigService<Env, true>) {
    this.chainId = config.get('CHAIN_ID', { infer: true });
    this.factory = config.get('FACTORY_ADDRESS', { infer: true }) as Address;
    this.implementation = config.get('ACCOUNT_IMPLEMENTATION', {
      infer: true,
    }) as Address;
    this.chain = {
      usdc: config.get('USDC_ADDRESS', { infer: true }) as Address,
      weth: config.get('WETH_ADDRESS', { infer: true }) as Address,
      poolId: config.get('POOL_ID', { infer: true }) as Hex,
    };
  }

  /** The account a public key controls: CREATE2 from the factory, the same address on-chain. */
  accountFor(publicKey: Hex): Address {
    return predictAccountAddress({
      factory: this.factory,
      implementation: this.implementation,
      publicKey,
    });
  }
}

@Global()
@Module({
  providers: [
    ChainSettings,
    {
      provide: SECRETS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        loadSecrets(readEnv(config)),
    },
    {
      provide: DEMO_MODEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const demo = demoModelFromEnv(llmEnv(config));
        return demo ? { label: demo.label } : null;
      },
    },
  ],
  exports: [ChainSettings, SECRETS, DEMO_MODEL],
})
export class SettingsModule {}

function readEnv(config: ConfigService<Env, true>): Env {
  return {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    DATABASE_FILE: config.get('DATABASE_FILE', { infer: true }),
    JWT_SECRET: config.get('JWT_SECRET', { infer: true }),
    KEY_ENCRYPTION_KEY: config.get('KEY_ENCRYPTION_KEY', { infer: true }),
  } as Env;
}
