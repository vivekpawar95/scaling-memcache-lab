import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { HerdMode, HerdService, MODES } from './herd.service';

@Controller('demo')
export class HerdController {
  constructor(private readonly herd: HerdService) {}

  // GET /demo/hot?mode=naive|lease|lease-stale&ttl=3   (ttl in whole seconds)
  @Get('hot')
  async hot(
    @Res({ passthrough: true }) res: Response,
    @Query('mode') mode = 'naive',
    @Query('ttl') ttl = String(process.env.DEMO_TTL_SEC ?? 3),
  ) {
    if (!MODES.includes(mode as HerdMode))
      throw new BadRequestException(`mode must be one of ${MODES.join(', ')}`);
    const ttlSec = Number(ttl);
    if (!Number.isInteger(ttlSec) || ttlSec < 1 || ttlSec > 300)
      throw new BadRequestException('ttl must be 1..300');

    const { data, outcome } = await this.herd.get(mode as HerdMode, ttlSec);
    res.setHeader('X-Cache-Mode', mode);
    res.setHeader('X-Cache-Result', outcome);
    return data;
  }

  // POST /demo/expire[?soft=true]   force the hot key to expire now
  @Post('expire')
  @HttpCode(200)
  async expire(@Query('soft') soft?: string) {
    await this.herd.expire(soft === 'true');
    return {
      expired: soft === 'true' ? 'soft (stale copy kept)' : 'hard (deleted)',
    };
  }

  // POST /demo/reset   zero the counters and clear the demo keys
  @Post('reset')
  @HttpCode(200)
  async reset() {
    await this.herd.reset();
    return { reset: true };
  }

  // GET /demo/metrics   DB queries, peak DB demand (running + queued), per-outcome counts
  @Get('metrics')
  metrics() {
    return this.herd.metrics();
  }
}
