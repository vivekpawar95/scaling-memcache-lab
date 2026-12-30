import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { BASE_URL } from './config.js';

// Controlled experiment: WAVES times, expire the hot key and immediately fire BURST
// simultaneous requests. Without leases that is BURST database queries per wave;
// with a lease it is exactly one.
//
//   -e MODE=naive|lease|lease-stale   strategy under test   (default naive)
//   -e BURST=50                       concurrent requests per wave
//   -e WAVES=5                        number of expiry waves
//   -e HARD=true                      delete the key (cold herd) instead of
//                                     marking it expired-but-present (lets lease-stale serve stale)
const MODE = __ENV.MODE || 'naive';
const BURST = Number(__ENV.BURST || 50);
const WAVES = Number(__ENV.WAVES || 5);
const HARD = __ENV.HARD === 'true';

export const options = {
  vus: 1,
  iterations: WAVES,
  batch: BURST,
  batchPerHost: BURST,
  tags: { label: __ENV.LABEL || MODE },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: { http_req_failed: ['rate<0.01'] },
};

const waveDuration = new Trend('wave_duration', true); // time until the slowest request of a wave finishes

export function setup() {
  http.post(`${BASE_URL}/demo/reset`);
  http.get(`${BASE_URL}/demo/hot?mode=${MODE}&ttl=60`); // warm: gives lease-stale something to serve stale
  return { warmQueries: 1 };
}

export default function () {
  http.post(`${BASE_URL}/demo/expire?soft=${HARD ? 'false' : 'true'}`);

  const reqs = Array.from({ length: BURST }, () => ['GET', `${BASE_URL}/demo/hot?mode=${MODE}&ttl=60`]);
  const start = Date.now();
  const responses = http.batch(reqs);
  waveDuration.add(Date.now() - start);

  check(responses, { 'all 200': (rs) => rs.every((r) => r.status === 200) });
  sleep(1);
}

export function teardown(data) {
  const m = http.get(`${BASE_URL}/demo/metrics`).json();
  const herdQueries = m.db.queries - data.warmQueries;
  console.log(
    `\n[burst] mode=${MODE} waves=${WAVES} burst=${BURST}  requests=${m.requests}` +
      `\n[burst] DB queries during waves: ${herdQueries}  (${(herdQueries / WAVES).toFixed(1)} per wave, ideal with a lease = 1)` +
      `\n[burst] peak DB demand (running + queued): ${m.db.peakConcurrent}` +
      `\n[burst] outcomes: ${JSON.stringify(m.outcomes)}`,
  );
}
