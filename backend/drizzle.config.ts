import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'turso',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: `file:${process.env.DATABASE_FILE ?? 'data/axion.db'}`,
  },
});
