import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AiModule } from '@nestjs/ai';
import { AuthenticationModule } from '@nestjs/authentication';
import { DrizzleModule } from '@nestjs/drizzle';
import { createObserveModule } from '@nestjs/observe';
import { ScheduleModule } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { AgentsModule } from './agents/agents.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChainModule } from './chain/chain.module.js';
import { validateEnv } from './config/env.js';
import type { Env } from './config/env.js';
import { type Secrets, SECRETS } from './config/secrets.js';
import { SettingsModule } from './config/settings.module.js';
import { HealthController } from './health/health.controller.js';
import { demoModelFromEnv, llmEnv } from './llm/demo-model.js';
import { LlmModule } from './llm/llm.module.js';
import { buildModel } from './llm/providers.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const MIGRATIONS = new URL('../drizzle', import.meta.url).pathname;

@Module({
  imports: [
    // Tests never read .env: it holds real provider keys.
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'backend',
    }),
    SettingsModule,
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: async (config: ConfigService<Env, true>) => {
        const file = config.get('DATABASE_FILE', { infer: true });
        mkdirSync(dirname(file), { recursive: true });
        const db = drizzle({ connection: { url: `file:${file}` } });
        await db.run(sql`PRAGMA foreign_keys = ON`);
        const journalMode = config.get('DATABASE_JOURNAL_MODE', { infer: true });
        await db.run(
          journalMode === 'delete'
            ? sql`PRAGMA journal_mode = DELETE`
            : sql`PRAGMA journal_mode = WAL`,
        );
        await migrate(db, { migrationsFolder: MIGRATIONS });
        return { db };
      },
    }),
    AuthenticationModule.forRootAsync({
      inject: [SECRETS],
      useFactory: (secrets: Secrets) => ({
        accessToken: { key: secrets.jwtSecret, ttl: '15m' },
        refreshToken: false,
      }),
    }),
    AiModule.forRootAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // Without a server key the default model is never called (ModelResolver refuses first),
        // but it must exist so calls that name an owner's model resolve the same way.
        const demo = demoModelFromEnv(llmEnv(config));
        const placeholder = buildModel({
          provider: 'unconfigured',
          baseUrl: 'https://unconfigured.invalid',
          apiKey: 'none',
          model: 'none',
        });
        return {
          models: { default: demo?.model ?? placeholder },
          defaults: {
            timeout: '45s',
            retry: { attempts: 2 },
            temperature: 0.2,
          },
        };
      },
    }),
    ScheduleModule.forRoot(),
    AuthModule,
    LlmModule,
    ChainModule,
    AgentsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
