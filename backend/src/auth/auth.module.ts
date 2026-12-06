import { Module } from '@nestjs/common';
import { AccountsRepository } from './accounts.repository.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuth } from './jwt-auth.provider.js';

@Module({
  controllers: [AuthController],
  providers: [AccountsRepository, AuthService, JwtAuth],
  exports: [AccountsRepository],
})
export class AuthModule {}
