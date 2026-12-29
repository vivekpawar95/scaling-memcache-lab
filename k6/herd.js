import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { BASE_URL, options as opts } from './config.js';

// Steady load on ONE hot key with a short TTL. Every TTL seconds the key expires
// while VUS users are hammering it, which is a thundering herd.
//
//   -e MODE=naive|lease|lease-stale   strategy under test   (default naive)
//   -e TTL=3                          seconds the value stays fresh
//   -e VUS=50 -e DURATION=30s         load (see config.js)
const MODE = __ENV.MODE || 'naive';
const TTL = __ENV.TTL || '3';

export const options = opts({ http_req_duration: ['p(99)<2000'] });
options.vus = Number(__ENV.VUS || 50);
options.tags = { label: __ENV.LABEL || MODE };

const OUTCOMES = ['hit', 'miss', 'lease-owner', 'lease-wait', 'lease-timeout', 'stale'];
const counters = Object.fromEntries(OUTCOMES.map((o) => [o, new Counter(`outcome_${o.replace('-', '_')}`)]));

export function setup() {
  http.post(`${BASE_URL}/demo/reset`);
}

export default function () {
  const res = http.get(`${BASE_URL}/demo/hot?mode=${MODE}&ttl=${TTL}`, { tags: { name: 'GET /demo/hot' } });
  check(res, { 'status 200': (r) => r.status === 200 });
  const outcome = res.headers['X-Cache-Result'];
  if (counters[outcome]) counters[outcome].add(1);
}

export function teardown() {
  const m = http.get(`${BASE_URL}/demo/metrics`).json();
  const expiries = Math.round((Number(String(__ENV.DURATION || '30s').replace('s', '')) || 30) / Number(TTL));
  console.log(
    `\n[herd] mode=${MODE} ttl=${TTL}s  requests=${m.requests}  DB queries=${m.db.queries}` +
      `  peak concurrent DB queries=${m.db.peakConcurrent}  (~${expiries} expiries during the run)` +
      `\n[herd] outcomes: ${JSON.stringify(m.outcomes)}`,
  );
}
