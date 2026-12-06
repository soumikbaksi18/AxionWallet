import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import type { Owner } from '../auth/auth.types.js';
import { LlmKeysService } from './llm-keys.service.js';
import { ModelResolver } from './model-resolver.service.js';
import { PROVIDER_IDS, PROVIDERS } from './providers.js';

const newKeySchema = z
  .object({
    provider: z.enum(PROVIDER_IDS),
    model: z.string().trim().min(1).max(120),
    apiKey: z.string().trim().min(8).max(500),
    label: z.string().trim().max(60).optional(),
    baseUrl: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.provider !== 'openai-compatible' || !!v.baseUrl, {
    path: ['baseUrl'],
    message: 'required for openai-compatible',
  });

@Controller('llm')
export class LlmController {
  constructor(
    private readonly keys: LlmKeysService,
    private readonly models: ModelResolver,
  ) {}

  @Get('providers')
  async providers(@CurrentUser() owner: Owner) {
    return {
      providers: PROVIDER_IDS.map((id) => ({
        id,
        ...PROVIDERS[id],
        needsBaseUrl: id === 'openai-compatible',
      })),
      demo: {
        available: !!this.models.demo,
        model: this.models.demo?.label ?? null,
        defaultModel: this.models.server.defaultId,
        models: await this.models.server.list(),
        ...(await this.models.demoUsage(owner.address)),
      },
    };
  }

  @Get('keys')
  list(@CurrentUser() owner: Owner) {
    return this.keys.list(owner.address);
  }

  @Post('keys')
  add(
    @CurrentUser() owner: Owner,
    @Body({ schema: newKeySchema }) body: z.infer<typeof newKeySchema>,
  ) {
    return this.keys.add(owner.address, body);
  }

  @Delete('keys/:id')
  @HttpCode(204)
  async remove(
    @CurrentUser() owner: Owner,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.keys.remove(owner.address, id);
  }

  @Post('keys/:id/test')
  @HttpCode(200)
  test(@CurrentUser() owner: Owner, @Param('id', ParseUUIDPipe) id: string) {
    return this.keys.test(owner.address, id);
  }
}
