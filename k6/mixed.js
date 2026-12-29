import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, CATEGORIES, options as opts, pick, skewedId } from './config.js';

// Realistic blend: 60% by-id, 25% list, 10% top-N, 5% stats.
export const options = opts({ http_req_duration: ['p(95)<500'] });

export default function () {
  const r = Math.random();
  let res;
  if (r < 0.6) {
    res = http.get(`${BASE_URL}/products/${skewedId()}`, { tags: { name: 'GET /products/:id' } });
  } else if (r < 0.85) {
    res = http.get(`${BASE_URL}/products?category=${pick(CATEGORIES)}&limit=20`, { tags: { name: 'GET /products?category' } });
  } else if (r < 0.95) {
    res = http.get(`${BASE_URL}/products/top/${pick(CATEGORIES)}?limit=10`, { tags: { name: 'GET /products/top/:category' } });
  } else {
    res = http.get(`${BASE_URL}/products/stats`, { tags: { name: 'GET /products/stats' } });
  }
  check(res, { 'status 200': (r) => r.status === 200 });
}
