import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { isPublicKey } from '@axion/shared';
import type { Hex } from 'viem';
import { z } from 'zod';
import { AuthService } from './auth.service.js';
import type { Owner } from './auth.types.js';

const challengeSchema = z.object({
  publicKey: z
    .string()
    .refine(
      (v) => isPublicKey(v),
      'must be a 32-byte SLH-DSA public key as 0x hex',
    ),
});
const verifySchema = z.object({
  nonce: z.string().regex(/^[A-Za-z0-9]{16,128}$/),
  // 7,856-byte signature: 0x + 15,712 hex characters.
  signature: z
    .string()
    .regex(
      /^0x[0-9a-fA-F]{15712}$/,
      'must be a 7,856-byte SLH-DSA signature as 0x hex',
    ),
});

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('auth/challenge')
  @HttpCode(200)
  challenge(
    @Body({ schema: challengeSchema }) body: z.infer<typeof challengeSchema>,
  ) {
    return this.auth.challenge(body.publicKey as Hex);
  }

  @Public()
  @Post('auth/verify')
  @HttpCode(200)
  verify(@Body({ schema: verifySchema }) body: z.infer<typeof verifySchema>) {
    return this.auth.verify(body.nonce, body.signature as Hex);
  }

  @Get('me')
  me(@CurrentUser() owner: Owner) {
    return owner;
  }
}
