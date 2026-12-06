import { readFileSync } from 'node:fs';
import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';

@Public()
@Controller('health')
export class HealthController {
  private readonly release = this.readRelease();

  constructor(@InjectDrizzle() private readonly db: Database) {}

  @Get()
  async health() {
    await this.db.run(sql`select 1`);
    return this.release
      ? { status: 'ok', release: this.release }
      : { status: 'ok' };
  }

  private readRelease(): string | undefined {
    try {
      const sha = readFileSync(
        new URL('../../release-sha', import.meta.url),
        'utf8',
      ).trim();
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid release SHA');
      return sha;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    }
  }
}
