import { Module } from '@nestjs/common';
import { LlmController } from './llm.controller.js';
import { LlmKeysRepository } from './llm-keys.repository.js';
import { LlmKeysService } from './llm-keys.service.js';
import { ModelResolver } from './model-resolver.service.js';
import { ServerModels } from './server-models.service.js';

/** DEMO_MODEL comes from the root module, next to the AiModule registration that uses it. */
@Module({
  controllers: [LlmController],
  providers: [LlmKeysRepository, LlmKeysService, ModelResolver, ServerModels],
  exports: [ModelResolver, LlmKeysRepository, ServerModels],
})
export class LlmModule {}
