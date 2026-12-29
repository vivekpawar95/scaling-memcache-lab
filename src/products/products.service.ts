import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { CachedService } from '../cache/cached.service';
import { PG_POOL } from '../db/db.module';

@Injectable()
export class ProductsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly cache: CachedService,
  ) {}

  /** Fast: primary-key lookup. */
  private async findOneDb(id: number) {
    const { rows } = await this.pool.query(
      'SELECT * FROM products WHERE id = $1',
      [id],
    );
    return rows[0] ?? null;
  }

  /** Medium: filtered + paginated. Seq scan since category is not indexed. */
  private async listDb(
    category: string | undefined,
    limit: number,
    offset: number,
  ) {
    const { rows } = await this.pool.query(
      `SELECT * FROM products
       WHERE ($1::text IS NULL OR category = $1)
       ORDER BY id
       LIMIT $2 OFFSET $3`,
      [category ?? null, limit, offset],
    );
    return rows;
  }

  /** Slow: aggregates over the whole table. Best caching candidate. */
  async statsDb() {
    const { rows } = await this.pool.query(
      `SELECT category,
              count(*)::int            AS products,
              round(avg(price), 2)     AS avg_price,
              round(avg(rating), 2)    AS avg_rating,
              sum(stock)::bigint       AS total_stock
       FROM products
       GROUP BY category
       ORDER BY products DESC`,
    );
    return rows;
  }

  /** Slow: top-N by price within a category (scan + sort). */
  private async topDb(category: string, limit: number) {
    const { rows } = await this.pool.query(
      `SELECT * FROM products WHERE category = $1 ORDER BY price DESC, id LIMIT $2`,
      [category, limit],
    );
    return rows;
  }

  // ---- cached public API (cache-aside) ----

  findOne(id: number) {
    return this.cache.wrap(
      `product:${id}`,
      () => this.findOneDb(id),
      5 * 60_000,
    );
  }

  list(category: string | undefined, limit: number, offset: number) {
    const key = `list:${encodeURIComponent(category ?? '*')}:${limit}:${offset}`;
    return this.cache.wrap(
      key,
      () => this.listDb(category, limit, offset),
      60_000,
    );
  }

  stats() {
    return this.cache.wrap('stats', () => this.statsDb(), 60_000);
  }

  top(category: string, limit: number) {
    const key = `top:${encodeURIComponent(category)}:${limit}`;
    return this.cache.wrap(key, () => this.topDb(category, limit), 60_000);
  }
}
