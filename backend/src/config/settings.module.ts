import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type Deployment,
  parseDeployment,
  predictAccountAddress,
} from '@axion/shared';
import type { Address, Hex } from 'viem';
import { DEMO_MODEL, demoModelFromEnv, llmEnv } from '../llm/demo-model.js';
import type { Chain } from '../risk/risk.js';
import type { Env } from './env.js';
import { loadSecrets, SECRETS } from './secrets.js';

/** Where contracts/script writes deployments, relative to this package. */
const DEPLOYMENTS_DIR = new URL(
  '../../../contracts/deployments/',
  import.meta.url,
).pathname;

/** Deployment files with a name instead of a chain id. */
const CHAIN_NAMES: Record<number, string> = { 11155111: 'sepolia' };

/**
 * Chain addresses the backend works with: from the deployment file when there is one
 * (DEPLOYMENT_FILE, or contracts/deployments/<CHAIN_ID>.json), else from the environment's
 * placeholders, which are enough for paper trading.
 */
@Injectable()
export class ChainSettings {
  private readonly logger = new Logger(ChainSettings.name);
  readonly chainId: number;
  readonly chain: Chain;
  readonly factory: Address;
  readonly implementation: Address;
  readonly deployment: Deployment | null;

  constructor(config: ConfigService<Env, true>) {
    this.deployment = this.load(
      config.get('DEPLOYMENT_FILE', { infer: true }),
      config.get('CHAIN_ID', { infer: true }),
    );
    const d = this.deployment;
    this.chainId = d?.chainId ?? config.get('CHAIN_ID', { infer: true });
    this.factory =
      d?.factory ?? (config.get('FACTORY_ADDRESS', { infer: true }) as Address);
    this.implementation =
      d?.implementation ??
      (config.get('ACCOUNT_IMPLEMENTATION', { infer: true }) as Address);
    this.chain = d
      ? { usdc: d.usdc, weth: d.weth, poolId: d.poolId }
      : {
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

  private load(file: string | undefined, chainId: number): Deployment | null {
    // Named files first (deployments/sepolia.json), then deployments/<chainId>.json.
    const candidates = file
      ? [isAbsolute(file) ? file : resolve(file)]
      : [CHAIN_NAMES[chainId], String(chainId)]
          .filter((n): n is string => !!n)
          .map((n) => `${DEPLOYMENTS_DIR}${n}.json`);
    const path = candidates.find((p) => existsSync(p));
    if (!path) {
      if (file)
        throw new Error(`DEPLOYMENT_FILE ${candidates[0]} does not exist`);
      return null;
    }
    const deployment = parseDeployment(JSON.parse(readFileSync(path, 'utf8')));
    if (deployment.chainId !== chainId)
      throw new Error(
        `${path} is for chain ${deployment.chainId}, but CHAIN_ID is ${chainId}`,
      );
    this.logger.log(`Deployment for chain ${deployment.chainId} from ${path}`);
    return deployment;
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
