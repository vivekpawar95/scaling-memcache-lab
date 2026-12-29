# distributed-memcache

An educational project that shows what memcached does for a read-heavy API. A NestJS service reads from a Postgres table with millions of rows, and the same service can be load-tested with the cache switched off (baseline) and on.

- **API:** NestJS 11 + `pg`
- **Cache:** memcached through `@nestjs/cache-manager` (cache-aside)
- **Data:** a `products` table seeded with millions of rows, using only SQL (`generate_series()`, `random()`, `md5()`)
- **Load tests:** Grafana k6, run in Docker

## Prerequisites

- Node.js 20+ (24 is what this was developed on) and Yarn 1
- Docker with Compose

## 1. Setup

```bash
yarn install
docker compose up -d db memcached     # Postgres on :5432, memcached on :11211
```

Optionally copy the env template. The defaults already match `docker-compose.yml`, so you can skip this.

```bash
cp .env.example .env
```

The API reads `.env` through `@nestjs/config` (registered in `src/app.module.ts`). The k6 container does not read it; pass k6 options with `-e`.

## 2. Seed the database

```bash
yarn seed              # 5,000,000 rows (about 25s on a laptop)
yarn seed 10000000     # any row count
```

`db/seed.sql` drops and recreates `products`, then fills it in one `INSERT ... SELECT FROM generate_series()`. All values come from `random()` and `md5()`, so nothing is streamed from the client.

Only the primary key is indexed. `category`, `price` and `rating` have no indexes, so filters and aggregates scan the whole table. That is deliberate: it makes the uncached queries slow enough for the cache to matter.

## 3. Start the API

```bash
yarn build
yarn start:prod        # http://localhost:3000
```

For development, use `yarn start:dev` (watch mode).

Quick check:

```bash
curl localhost:3000/products/42
curl localhost:3000/products/stats
```

> If port 3000 is already in use, a leftover API process (possibly on old code) is answering instead of the one you just started. Find it with `lsof -i :3000`, or start yours on another port with `PORT=3001`.

### Endpoints

| Endpoint | What it does | Uncached cost (5M rows) |
|---|---|---|
| `GET /products/:id` | Primary-key lookup | ~30ms |
| `GET /products?category=&limit=&offset=` | Filtered, paginated list (`limit` max 100) | ~140ms |
| `GET /products/top/:category?limit=` | Top-N by price in a category | ~75ms |
| `GET /products/stats` | Per-category count and averages over the whole table | ~200ms |

Categories: `electronics`, `books`, `clothing`, `home`, `toys`, `sports`, `beauty`, `grocery`, `garden`, `automotive`.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | API port |
| `DATABASE_URL` | `postgres://postgres:example@localhost:5432/postgres` | Postgres connection |
| `MEMCACHED_URL` | `localhost:11211` | Memcached host:port |
| `CACHE_TTL_MS` | `60000` | Default cache lifetime (per-endpoint TTLs in `ProductsService` override it: 5 min for by-id, 60s for the rest) |
| `CACHE_ENABLED` | `true` | `false` bypasses memcached completely |
| `SEED_ROWS` | `5000000` | Row count for `yarn seed` |
| `DEMO_TTL_SEC` | `3` | Default lifetime of the hot key in the thundering-herd demo (`/demo/hot`) |

If memcached is down or unreachable, the API logs warnings and serves from Postgres. It does not fail requests.

## Glossary

Terms and abbreviations used in the tests and results. "k6" means the term comes from Grafana k6; "this repo" means it is our own naming (not a k6 term).

### Load testing (k6)

| Term | Meaning |
|---|---|
| **VU** (k6) | Virtual user: one simulated client running the test script in a loop. It sends a request, waits for the reply, then sends the next one, with no pause. 50 VUs means up to 50 requests in flight at once. Set with `-e VUS=`. |
| **Iteration** (k6) | One full run of the script's `default` function by one VU. In `herd-burst.js` one iteration is one wave. |
| **Duration** (k6) | How long the test runs (`-e DURATION=30s`). |
| **Check** (k6) | An assertion on a response, such as "status is 200". A failed check is counted and reported but does not stop the test. |
| **Threshold** (k6) | A pass/fail limit on a metric, such as `p(95)<500` (95% of requests faster than 500ms). If a limit is broken the run is marked failed. |
| **p50 / med, p90, p95, p99** (k6) | Percentiles of request time. p95 = 95% of requests were faster than this; the slowest 5% were slower. p99 describes the tail. Averages hide herds, so look at p95/p99 and `max`. |
| **`http_req_duration`** (k6) | Time for one request, from sending to the full response. |
| **`http_reqs`** (k6) | Total requests made, and the rate per second (throughput). |
| **`http_req_failed`** (k6) | Share of requests that failed (network error or error status). Should be 0%. |
| **`LABEL`** (this repo) | A tag added to every metric so runs can be told apart (for example `baseline` vs `cached`). |

### Herd experiments (this repo)

| Term | Meaning |
|---|---|
| **Burst** (this repo) | Many requests sent at the same instant (`BURST=50` means 50 at once). Used in `herd-burst.js`. |
| **Wave** (this repo) | One round of the burst experiment: expire the hot key, then fire one burst. `WAVES=5` repeats this 5 times so the result is an average, not a fluke. |
| **Herd / thundering herd** | Many requests miss the same key at once and all run the same expensive query. |
| **Lease** | A lock on the right to refresh a key. Whoever holds it queries the database; the others wait or use the old value. |
| **TTL** | Time to live: how long a cached value stays fresh, in seconds (`TTL=3`, `?ttl=`). |
| **Soft / hard expiry** | Soft: the app treats the value as out of date, but it is still stored and can be served as stale. Hard: memcached has deleted it. |
| **Stale** | A previous value that has passed its TTL but is still served so nobody has to wait. |
| **MODE** | Strategy under test: `naive`, `lease` or `lease-stale`. |
| **Outcome** | What happened to one request, from `X-Cache-Result`: `hit` (fresh value from the cache), `miss` (naive: went to the DB), `lease-owner` (won the lease and queried the DB), `lease-wait` (waited for the owner's value), `lease-timeout` (waited too long, queried the DB anyway), `stale` (served the old value). |
| **`db.queries`** | How many times the expensive query actually ran. The headline number: lower is better. |
| **`peakConcurrent`** | The most expensive queries running at the same moment. Shows how hard the database was hit. |
| **Cold / warm** | Cold: nothing cached for the key yet. Warm: a value is already there. |

## 4. Thundering herd and leases

### The problem

A hot key expires. For the next few hundred milliseconds, every request that arrives sees a miss, and every one of them runs the same expensive query. The database gets N identical queries at once, slows down, requests pile up behind the connection pool, and the cache stays empty for even longer. With a cache in front of a busy database this can take the database down.

### Facebook's fix: leases

In [Scaling Memcache at Facebook](https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf), a miss returns a **lease token** to exactly one client. That client alone fetches from the database and writes the value back. Other clients that miss are told to wait briefly and retry, or they are handed the previous (stale) value.

Open-source memcached has no leases (Facebook patched their own build). This project emulates the mechanism with memcached's atomic `add` command, which only succeeds if the key does not exist. It lives in `CachedService.tryLock()` (`src/cache/cached.service.ts`): cache-manager has no set-if-absent, so it uses the memcached client that the global cache already holds, on the same connection. The first request to `add` the lock key becomes the lease holder. The lock has a 10s expiry, so a crashed holder cannot block refreshes forever. This gives the herd protection but not the token check Facebook also uses to reject stale writes during invalidation races.

### Three strategies

`GET /demo/hot?mode=<mode>&ttl=<seconds>` runs the same expensive query (the full-table aggregate, about 200ms) behind one hot key:

| `mode` | On a miss | Cost |
|---|---|---|
| `naive` | Every request queries the DB | The thundering herd |
| `lease` | One request wins the lock and queries the DB. The others poll memcached (every 20ms, up to 3s) until the value appears. | 1 DB query. Losers wait about one query time. |
| `lease-stale` | Same lock. Losers return the previous (expired) value immediately. | 1 DB query. Losers answer in a few ms but may be up to one refresh old. |

The response carries `X-Cache-Mode` and `X-Cache-Result`: `hit`, `miss`, `lease-owner`, `lease-wait`, `lease-timeout` (waited too long, queried the DB anyway) or `stale`.

Helper endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /demo/metrics` | Requests, DB queries, **peak concurrent DB queries**, counts per outcome |
| `POST /demo/reset` | Zero the counters and clear the demo keys |
| `POST /demo/expire` | Delete the hot key (a cold herd) |
| `POST /demo/expire?soft=true` | Mark it expired but keep the value, so `lease-stale` has something to serve |

The counters live in the API process, so run a single instance when measuring. The lock itself lives in memcached, so the protection works across several API instances.

### Try it by hand

```bash
curl -X POST localhost:3000/demo/reset
curl "localhost:3000/demo/hot?mode=lease&ttl=30" -o /dev/null          # warm the key
curl -X POST "localhost:3000/demo/expire?soft=true"

# 40 simultaneous requests
for i in $(seq 40); do curl -s -o /dev/null -D - "localhost:3000/demo/hot?mode=lease&ttl=30" | grep -i x-cache-result & done | sort | uniq -c
curl localhost:3000/demo/metrics
```

Repeat with `mode=naive` and `mode=lease-stale` and compare `db.queries` and `db.peakConcurrent`.

### Performance tests

`yarn k6` runs the `grafana/k6` container against your API; how it works and the shared options (`VUS`, `DURATION`, `BASE_URL`) are in [section 5](#5-miscellaneous-performance-testing-cache-vs-no-cache).

### Why two tests?

They answer different questions, so both are kept.

| | `herd-burst.js` | `herd.js` |
|---|---|---|
| Question | Does the lease collapse N queries into 1? | What does a herd do to a busy system, and what do leases buy? |
| Load | 1 VU: expire the key, then fire `BURST` requests at once, repeated `WAVES` times | Many VUs hitting one hot key continuously with a short TTL |
| Expiry | Forced by the test, once per wave | Natural, from the TTL running out |
| Result | Exact and repeatable (N queries per wave vs 1) | Realistic but noisier; the number of herds depends on timing |
| Shows | The mechanism | Throughput and tail latency under sustained load |

- **Burst is the controlled experiment.** Because the test controls both the expiry and the burst, `DB queries per wave` is exact: `naive` costs N and a lease costs 1. It is artificial, though. Nobody forces expiries in production, and one VU says nothing about sustained throughput.
- **Steady load is the realistic one.** Herds form on their own each time the TTL runs out, while normal traffic continues. It shows the cost to the whole system, because a herd also slows requests that were not part of it (they queue behind the same 20-connection database pool). It is also the closer match to the paper's measurement: peak database query rate with and without leases.

If you only run one, run the burst test: it proves the mechanism and its numbers are easy to explain.

**Burst test (the clean experiment): `k6/herd-burst.js`.** One VU repeats `WAVES` times: expire the key, then fire `BURST` simultaneous requests. The report shows DB queries per wave.

```bash
yarn k6 -e MODE=naive       -e BURST=50 -e WAVES=5 /scripts/herd-burst.js
yarn k6 -e MODE=lease       -e BURST=50 -e WAVES=5 /scripts/herd-burst.js
yarn k6 -e MODE=lease-stale -e BURST=50 -e WAVES=5 /scripts/herd-burst.js
```

| Option | Default | Meaning |
|---|---|---|
| `MODE` | `naive` | `naive`, `lease` or `lease-stale` |
| `BURST` | `50` | Concurrent requests per wave |
| `WAVES` | `5` | Number of expiries |
| `HARD` | `false` | `true` deletes the key (cold herd). By default it is expired but kept, so `lease-stale` can serve stale. |

**Steady-load test: `k6/herd.js`.** Many VUs hit one hot key with a short TTL, so natural expiry creates herds while the test runs.

```bash
yarn k6 -e MODE=naive       -e VUS=50 -e DURATION=30s -e TTL=3 /scripts/herd.js
yarn k6 -e MODE=lease       -e VUS=50 -e DURATION=30s -e TTL=3 /scripts/herd.js
yarn k6 -e MODE=lease-stale -e VUS=50 -e DURATION=30s -e TTL=3 /scripts/herd.js
```

Both scripts reset the demo before starting and print a summary line at the end (`[burst]` / `[herd]`) with DB queries, peak concurrent DB queries and the outcome counts. They read the API's `/demo/metrics`. The default `BASE_URL` assumes port 3000; if your API runs elsewhere, add `-e BASE_URL=http://host.docker.internal:<port>`.

### Example results (5M rows, System: Mac Mini M4)

Burst of 40 simultaneous requests after an expiry:

| Mode | DB queries | Peak concurrent DB queries | Slowest request |
|---|---|---|---|
| `naive` | 40 | 40 | ~5.0s |
| `lease` | 1 | 1 | ~0.25s (waiting for the owner) |
| `lease-stale` | 1 | 1 | ~0.23s (only the owner; the other 39 answered in a few ms with the stale value) |

Steady load, 50 VUs, 12s, TTL 3s (about 4 expiries):

| Mode | Requests | DB queries | Peak concurrent DB | Max latency |
|---|---|---|---|---|
| `naive` | 129k | 100 (~25 per herd) | 50 | 8.9s |
| `lease` | 289k | 5 | 1 | 241ms |
| `lease-stale` | 298k | 4 | 1 | 513ms |

Your numbers will differ with hardware and row count. A smaller table makes the query cheaper and the herd less dramatic.

### Reading the results

- **`db.queries` is the headline number.** `naive` scales with concurrency, and the lease modes stay at about one per expiry.
- **`peakConcurrent` is the damage.** It shows how many queries hit the database (and the 20-connection pool) at the same moment.
- **Leases trade latency for protection.** `lease` makes losers wait for one query. `lease-stale` removes the wait but accepts data up to one query older than the TTL. That is the same trade Facebook describes.
- **Cold start is different.** If there is no previous value at all (first request, or `HARD=true`), `lease-stale` has nothing to serve and behaves like `lease`.
- **`lease-timeout` should stay at 0.** If it climbs, the owner is slower than the 3s wait limit and waiters are querying the DB themselves.

## 5. Miscellaneous: performance testing (cache vs no cache)

The scripts live in `k6/` and run in the `grafana/k6` container (no local k6 install needed). The container reaches your API on the host through `host.docker.internal:3000`.

| Script | Traffic pattern |
|---|---|
| `k6/stats.js` | The same full-table aggregate every time (best cache target) |
| `k6/product-by-id.js` | 80% of requests hit 1,000 hot ids, 20% hit random ids |
| `k6/list.js` | 10 categories x 5 pages, 20 rows each |
| `k6/mixed.js` | 60% by-id, 25% list, 10% top-N, 5% stats |

Run one:

```bash
yarn k6 /scripts/stats.js
yarn k6 -e VUS=50 -e DURATION=60s /scripts/mixed.js
```

Options (`-e NAME=value`):

| Option | Default | Meaning |
|---|---|---|
| `VUS` | `20` | Concurrent virtual users. Each sends a request, waits for the reply, then sends the next, with no think time. |
| `DURATION` | `30s` | Test length |
| `BASE_URL` | `http://host.docker.internal:3000` | API under test |
| `ROWS` | `5000000` | Row count, used to pick random ids. Match your seed. |
| `LABEL` | `baseline` | Tag attached to every metric, to tell runs apart |

If you installed k6 locally, `k6 run k6/stats.js` works too (the default `BASE_URL` is then `http://localhost:3000`).

### Comparing without and with the cache

Run the same script twice against the same data, changing only `CACHE_ENABLED`.

**A. Baseline (no cache)**

```bash
CACHE_ENABLED=false PORT=3000 node dist/main      # terminal 1
yarn k6 -e LABEL=baseline /scripts/mixed.js       # terminal 2
```

**B. With memcached**

Stop the API, empty the cache so the run starts cold, then start it again:

```bash
docker compose restart memcached
PORT=3000 node dist/main                          # terminal 1
yarn k6 -e LABEL=cached /scripts/mixed.js         # terminal 2
```

Compare these lines in the k6 summary:

- `http_req_duration` (p95 and p99 are the interesting ones)
- `http_reqs` (requests per second)
- `http_req_failed` (should be 0%)

Each script has a p95 threshold (200ms for by-id, 500ms for the others). A run that breaks a threshold is marked failed. These limits are loose, so tighten them if you want the cached run to prove something.

To see the cache working, check memcached's counters after a run:

```bash
docker compose exec memcached sh -c 'echo stats | nc localhost 11211' | grep -E "get_hits|get_misses|curr_items"
```

### Reading the results

- **First requests are misses.** The p99 of a cached run still includes the cold queries. Run for longer, or run twice without flushing, for steady-state numbers.
- **Skew matters.** A cache only helps when keys repeat. `product-by-id.js` is skewed on purpose. Uniform random ids over 5M rows would barely hit.
- **The pool caps concurrency.** The API's Postgres pool is 20 connections, so above about 20 VUs the uncached requests queue for a connection. That is realistic, but it inflates baseline latency.
- **`/products/:id` is already fast.** It uses the primary key, so expect a small gain there and a large one on `/products/stats`.

## Project layout

```
db/seed.sql              table definition + generate_series() seed
scripts/seed.ts          seed runner (yarn seed)
src/db/                  Postgres pool
src/cache/               memcached wiring + cache-aside helper
src/herd/                thundering-herd demo (naive / lease / lease-stale)
src/products/            controller + service (cached public methods, *Db loaders)
k6/                      load-test scripts (incl. herd.js, herd-burst.js) and shared config
docker-compose.yml       postgres, memcached, k6 (profile)
```

## Other scripts

```bash
yarn test        # unit tests
yarn lint
yarn format
```
