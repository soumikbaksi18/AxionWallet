import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

describe('validateEnv', () => {
  it('treats empty values as unset', () => {
    const env = validateEnv({
      FACTORY_ADDRESS: '',
      POOL_ID: '',
      LLM_MODEL: '',
      DEEPSEEK_API_KEY: '',
      TRADER_ENABLED: 'false',
    });
    expect(env.FACTORY_ADDRESS).toMatch(/^0x0+f00$/);
    expect(env.POOL_ID).toBe(`0x${'00'.repeat(32)}`);
    expect(env.LLM_MODEL).toBeUndefined();
    expect(env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(env.PORT).toBe(4000);
    expect(env.TRADER_ENABLED).toBe(false);
  });

  it('requires secrets in production', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
  });

  it('rejects a bad address', () => {
    expect(() => validateEnv({ USDC_ADDRESS: '0x123' })).toThrow(
      /USDC_ADDRESS/,
    );
  });
});
