// Shared settings. Override with `-e NAME=value`.
//   BASE_URL  API under test            (default http://localhost:3000)
//   VUS       concurrent virtual users  (default 20)
//   DURATION  test length               (default 30s)
//   ROWS      rows seeded in the table  (default 5000000)
export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
export const ROWS = Number(__ENV.ROWS || 5000000);
export const CATEGORIES = [
  'electronics', 'books', 'clothing', 'home', 'toys',
  'sports', 'beauty', 'grocery', 'garden', 'automotive',
];

export function options(thresholds = {}) {
  return {
    vus: Number(__ENV.VUS || 20),
    duration: __ENV.DURATION || '30s',
    // Tag every metric so runs can be compared (e.g. -e LABEL=cached).
    tags: { label: __ENV.LABEL || 'baseline' },
    summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
    thresholds: {
      http_req_failed: ['rate<0.01'],
      ...thresholds,
    },
  };
}

export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 80% of traffic hits a small hot set, 20% the long tail: the access
// pattern where a cache pays off. Without skew a cache barely helps.
export function skewedId(hot = 1000) {
  return Math.random() < 0.8
    ? 1 + Math.floor(Math.random() * hot)
    : 1 + Math.floor(Math.random() * ROWS);
}
