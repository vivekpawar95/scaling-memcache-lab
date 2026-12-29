import { CacheModule } from '@nestjs/cache-manager';
import { Global, Logger, Module } from '@nestjs/common';
import { createKeyv } from '@keyv/memcache';
import { CachedService } from './cached.service';

function createMemcachedStore() {
  const log = new Logger('Memcached');
  const keyv = createKeyv(process.env.MEMCACHED_URL ?? 'localhost:11211');
  // Without listeners an 'error' event (e.g. ECONNREFUSED) is fatal to the process.
  // Log it instead; CachedService falls back to the database.
  const onError = (e: Error) => log.warn(e?.message || String(e));
  keyv.on('error', onError);
  (
    keyv.store as unknown as { on?: (ev: string, fn: typeof onError) => void }
  ).on?.('error', onError);
  return keyv;
}

// Env knobs:
//   MEMCACHED_URL  host:port of memcached         (default localhost:11211)
//   CACHE_TTL_MS   default entry lifetime in ms   (default 60000)
@Global()
@Module({
  imports: [
    CacheModule.registerAsync({
      useFactory: () => ({
        stores: [createMemcachedStore()],
        ttl: Number(process.env.CACHE_TTL_MS ?? 60_000),
        namespace: 'demo',
      }),
    }),
  ],
  providers: [CachedService],
  exports: [CacheModule, CachedService],
})
export class AppCacheModule {}
