import { Injectable } from '@nestjs/common';
import { CachedService } from '../cache/cached.service';
import { ProductsService } from '../products/products.service';

export const MODES = ['naive', 'lease', 'lease-stale'] as const;
export type HerdMode = (typeof MODES)[number];

export type Outcome =
  | 'hit' // fresh value straight from memcached
  | 'miss' // naive: missed and queried the DB (every concurrent miss does this)
  | 'lease-owner' // won the lease, queried the DB for everybody
  | 'lease-wait' // lost the lease, waited for the owner's value
  | 'lease-timeout' // lost the lease, owner too slow, queried the DB anyway
  | 'stale'; // lost the lease, served the previous value immediately

interface Envelope<T> {
  v: T;
  /** Epoch ms after which the value is "expired" (but may still be stored, as stale). */
  softExp: number;
}

const LEASE_TTL_SEC = 10; // lock auto-expires so a crashed owner can't block forever
const STALE_WINDOW_SEC = 30; // how long an expired value stays around to serve as stale
const WAIT_MAX_MS = 3000; // how long a lease loser waits before going to the DB itself
const POLL_MS = 20;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Thundering-herd demo, built on the global CachedService (memcached). A lease is
 * CachedService.tryLock: exactly one caller can create the lock key, which makes it
 * the only one allowed to hit the database.
 */
@Injectable()
export class HerdService {
  private dbInFlight = 0;
  private m = HerdService.freshMetrics();

  constructor(
    private readonly products: ProductsService,
    private readonly cache: CachedService,
  ) {}

  private static freshMetrics() {
    return {
      requests: 0,
      outcomes: {
        hit: 0,
        miss: 0,
        'lease-owner': 0,
        'lease-wait': 0,
        'lease-timeout': 0,
        stale: 0,
      } as Record<Outcome, number>,
      db: { queries: 0, peakConcurrent: 0 },
    };
  }

  metrics() {
    return this.m;
  }

  async reset() {
    this.m = HerdService.freshMetrics();
    await this.expire(false);
  }

  /** hard: delete the entries. soft: keep them but mark expired (so they can be served stale). */
  async expire(soft: boolean) {
    for (const mode of MODES) {
      const key = this.key(mode);
      await this.cache.unlock(key);
      if (!soft) {
        await this.cache.del(key);
        continue;
      }
      const env = await this.cache.get<Envelope<unknown>>(key);
      if (env) await this.write(key, env.v, 0, STALE_WINDOW_SEC);
    }
  }

  async get(
    mode: HerdMode,
    ttlSec: number,
  ): Promise<{ data: unknown; outcome: Outcome }> {
    this.m.requests++;
    const res = await this.fetch(mode, ttlSec);
    this.m.outcomes[res.outcome]++;
    return res;
  }

  private async fetch(
    mode: HerdMode,
    ttlSec: number,
  ): Promise<{ data: unknown; outcome: Outcome }> {
    const key = this.key(mode);
    const hardTtl = mode === 'lease-stale' ? ttlSec + STALE_WINDOW_SEC : ttlSec;

    const env = await this.cache.get<Envelope<unknown>>(key);
    if (env && Date.now() < env.softExp) return { data: env.v, outcome: 'hit' };

    // ---- naive: everybody who sees a miss goes to the database ----
    if (mode === 'naive') {
      const data = await this.load();
      await this.write(key, data, ttlSec, hardTtl);
      return { data, outcome: 'miss' };
    }

    // ---- lease: only the holder of the lock may refresh ----
    if (await this.cache.tryLock(key, LEASE_TTL_SEC)) {
      try {
        // Double-check: the previous owner may have refreshed between our read and our lock.
        const again = await this.cache.get<Envelope<unknown>>(key);
        if (again && Date.now() < again.softExp)
          return { data: again.v, outcome: 'hit' };

        const data = await this.load();
        await this.write(key, data, ttlSec, hardTtl);
        return { data, outcome: 'lease-owner' };
      } finally {
        await this.cache.unlock(key); // always after the write
      }
    }

    // Someone else is refreshing.
    if (mode === 'lease-stale' && env) return { data: env.v, outcome: 'stale' };

    const deadline = Date.now() + WAIT_MAX_MS;
    while (Date.now() < deadline) {
      await sleep(POLL_MS);
      const e = await this.cache.get<Envelope<unknown>>(key);
      if (e && Date.now() < e.softExp)
        return { data: e.v, outcome: 'lease-wait' };
    }
    return { data: await this.load(), outcome: 'lease-timeout' };
  }

  // ---- helpers -------------------------------------------------------------

  private key(mode: HerdMode) {
    return `herd:hot:${mode}`;
  }

  /** The "expensive query": the full-table aggregate (~200ms uncontended on 5M rows). */
  private async load() {
    this.m.db.queries++;
    this.dbInFlight++;
    this.m.db.peakConcurrent = Math.max(
      this.m.db.peakConcurrent,
      this.dbInFlight,
    );
    try {
      return await this.products.statsDb();
    } finally {
      this.dbInFlight--;
    }
  }

  private async write(
    key: string,
    v: unknown,
    ttlSec: number,
    hardTtlSec: number,
  ) {
    const env: Envelope<unknown> = { v, softExp: Date.now() + ttlSec * 1000 };
    await this.cache.set(key, env, hardTtlSec * 1000);
  }
}
