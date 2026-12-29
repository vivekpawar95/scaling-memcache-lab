import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, options as opts } from './config.js';

// Full-table aggregate: identical request every time, the ideal cache target.
export const options = opts({ http_req_duration: ['p(95)<500'] });

export default function () {
  const res = http.get(`${BASE_URL}/products/stats`);
  check(res, {
    'status 200': (r) => r.status === 200,
    '10 categories': (r) => r.json().length === 10,
  });
}
