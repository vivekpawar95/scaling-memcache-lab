import type { KeyvMemcache } from '@keyv/memcache';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Cache } from 'cache-manager';

/**
 * Thin, failure-tolerant wrapper around the global cache (memcached via cache-manager).
 * A memcached outage must degrade to "slow", never to "broken", so get/set/del
 * swallow errors (and log them). Set CACHE_ENABLED=false to bypass `wrap` entirely.
 */
@Injectable()
export class CachedService {
  private readonly log = new Logger(CachedService.name);
  private readonly enabled = (process.env.CACHE_ENABLED ?? 'true') !== 'false';

  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache) {}

  /** Cache-aside: return the cached value, or run `loader` and cache its result. */
  async wrap<T>(
    key: string,
    loader: () => Promise<T>,
    ttlMs?: number,
  ): Promise<T> {
    if (!this.enabled) return loader();

    const hit = await this.get<T>(key);
    if (hit !== undefined && hit !== null) return hit;

    const value = await loader();
    // Don't cache "not found" so a later insert is visible immediately.
    if (value !== null && value !== undefined)
      await this.set(key, value, ttlMs);
    return value;
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      return (await this.cache.get<T>(key)) ?? undefined;
    } catch (e) {
      this.log.warn(`cache get failed for ${key}: ${(e as Error).message}`);
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    try {
      await this.cache.set(key, value, ttlMs);
    } catch (e) {
      this.log.warn(`cache set failed for ${key}: ${(e as Error).message}`);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.cache.del(key);
    } catch (e) {
      this.log.warn(`cache del failed for ${key}: ${(e as Error).message}`);
    }
  }

  /**
   * Lease built on memcached's `add` command, which is atomic and only succeeds
   * if the key does not exist, so exactly one caller wins. (Memcached 1.6 also has
   * herd protection in its meta commands; we use `add` here.) cache-manager has no set-if-absent, so this goes
   * through the memcached client the global cache already holds (same connection).
   * The lock expires after `ttlSec` so a crashed holder can't block forever.
   * Returns true if the caller now holds the lock. If memcached is unreachable it
   * returns true: nobody can grant a lease, so don't make callers wait for one.
   */
  async tryLock(key: string, ttlSec: number): Promise<boolean> {
    const client = this.memcached().client; // throws if the store isn't memcached: a setup bug
    try {
      return await client.add(this.lockKey(key), '1', ttlSec);
    } catch (e) {
      this.log.warn(`lock failed for ${key}: ${(e as Error).message}`);
      return true;
    }
  }

  async unlock(key: string): Promise<void> {
    try {
      await this.memcached().client.delete(this.lockKey(key));
    } catch (e) {
      this.log.warn(`unlock failed for ${key}: ${(e as Error).message}`);
    }
  }

  private lockKey(key: string) {
    return `lease:${key}`;
  }

  private memcached(): KeyvMemcache {
    const store = this.cache.stores?.[0]?.store as
      Partial<KeyvMemcache> | undefined;
    if (!store?.client || typeof store.client.add !== 'function') {
      throw new Error('Leases need the memcached store (see AppCacheModule)');
    }
    return store as KeyvMemcache;
  }
}
