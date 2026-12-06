import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { z } from 'zod';
import type { Owner } from '../auth/auth.types.js';
import { AccountService } from './account.service.js';
import { ScoreService } from './score.service.js';
import { VerifyService } from './verify.service.js';

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const uint = z.string().regex(/^\d{1,78}$/);
const signature = z
  .string()
  .regex(/^0x[0-9a-fA-F]{15712}$/, 'must be a 7,856-byte SLH-DSA signature');

const deploySchema = z.object({
  label: z.string().trim().toLowerCase().min(3).max(63),
});
const ownerCallsSchema = z.object({
  calls: z
    .array(z.object({ target: address, value: uint, data: hex }))
    .min(1)
    .max(8),
  nonce: uint,
  deadline: uint,
  signature,
});
const quoteSchema = z.object({
  tokenIn: z.enum(['usdc', 'weth']),
  amount: z.string().regex(/^\d+(\.\d+)?$/),
  slippageBps: z.coerce.number().int().min(1).max(500).default(50),
});
const intentSchema = z.object({
  agentNode: hex,
  tokenIn: address,
  tokenOut: address,
  amountIn: uint,
  minAmountOut: uint,
  poolId: hex,
  recipient: address,
  deadline: uint,
  nonce: uint,
  rationaleHash: hex,
});
const swapSchema = z.object({ intent: intentSchema, signature });

@Controller()
export class AccountController {
  constructor(
    private readonly accounts: AccountService,
    private readonly verifier: VerifyService,
    private readonly scores: ScoreService,
  ) {}

  @Public()
  @Get('chain')
  config() {
    return this.accounts.config();
  }

  @Public()
  @Get('chain/names/:label')
  name(@Param('label') label: string) {
    return this.accounts.nameAvailable(label.trim().toLowerCase());
  }

  /** The public verifier: a name's owner, records and recent events, read from the chain. */
  @Public()
  @Get('verify/:name')
  verify(@Param('name') name: string) {
    return this.verifier.lookup(name);
  }

  @Public()
  @Get('decision-receipts/:digest')
  decisionReceipt(@Param('digest') digest: string) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(digest))
      throw new NotFoundException('No published decision receipt');
    return this.verifier.decisionReceipt(digest.toLowerCase() as `0x${string}`);
  }

  /** One ScoreBond record with the payload it was posted with. */
  @Public()
  @Get('scores/:id')
  score(@Param('id') id: string) {
    if (!/^[1-9]\d{0,17}$/.test(id) || !this.scores.enabled)
      throw new NotFoundException('No such score');
    return this.scores.score(BigInt(id));
  }

  @Get('account')
  info(@CurrentUser() owner: Owner) {
    return this.accounts.info(owner);
  }

  @Post('account/deploy')
  deploy(
    @CurrentUser() owner: Owner,
    @Body({ schema: deploySchema }) body: z.infer<typeof deploySchema>,
  ) {
    return this.accounts.deploy(owner, body.label);
  }

  @Post('account/faucet')
  @HttpCode(200)
  faucet(@CurrentUser() owner: Owner) {
    return this.accounts.faucet(owner);
  }

  @Post('account/owner-calls')
  @HttpCode(200)
  ownerCalls(
    @CurrentUser() owner: Owner,
    @Body({ schema: ownerCallsSchema }) body: z.infer<typeof ownerCallsSchema>,
  ) {
    return this.accounts.ownerCalls(owner, {
      ...body,
      calls: body.calls as never,
      signature: body.signature as `0x${string}`,
    });
  }

  @Get('account/quote')
  quote(
    @CurrentUser() owner: Owner,
    @Query({ schema: quoteSchema }) q: z.infer<typeof quoteSchema>,
  ) {
    return this.accounts.quote(owner, q);
  }

  @Post('account/swap')
  @HttpCode(200)
  swap(
    @CurrentUser() owner: Owner,
    @Body({ schema: swapSchema }) body: z.infer<typeof swapSchema>,
  ) {
    return this.accounts.swap(owner, body as never);
  }

  @Get('account/activity')
  activity(@CurrentUser() owner: Owner) {
    return this.accounts.activity(owner);
  }

  @Get('account/transactions')
  transactions(@CurrentUser() owner: Owner) {
    return this.accounts.transactions(owner);
  }
}
