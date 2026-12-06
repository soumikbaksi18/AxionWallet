import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  type JwtClaims,
  JwtBearerProvider,
} from '@nestjs/authentication';
import { AccountsRepository } from './accounts.repository.js';
import type { Owner } from './auth.types.js';

@Injectable()
export class JwtAuth extends JwtBearerProvider<Owner> {
  constructor(
    private readonly accounts: AccountsRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  validate({ sub }: JwtClaims) {
    return sub ? this.accounts.find(sub) : null;
  }
}
