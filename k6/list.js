import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, CATEGORIES, options as opts, pick } from './config.js';

// Filtered list, first few pages of each category (hot set of 10 x 5 keys).
export const options = opts({ http_req_duration: ['p(95)<500'] });

export default function () {
  const offset = Math.floor(Math.random() * 5) * 20;
  const res = http.get(
    `${BASE_URL}/products?category=${pick(CATEGORIES)}&limit=20&offset=${offset}`,
    { tags: { name: 'GET /products?category' } },
  );
  check(res, { 'status 200': (r) => r.status === 200, '20 rows': (r) => r.json().length === 20 });
}
