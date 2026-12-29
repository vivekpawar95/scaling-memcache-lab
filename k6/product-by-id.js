import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, options as opts, skewedId } from './config.js';

export const options = opts({ http_req_duration: ['p(95)<200'] });

export default function () {
  const res = http.get(`${BASE_URL}/products/${skewedId()}`, { tags: { name: 'GET /products/:id' } });
  check(res, { 'status 200': (r) => r.status === 200 });
}
