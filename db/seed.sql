-- Seed script: builds a big `products` table entirely inside Postgres.
-- No client round-trips: generate_series() makes the rows, random()/md5()
-- make the values. The runner replaces `$1::int` with the row count (default 5,000,000).

DROP TABLE IF EXISTS products;

CREATE TABLE products (
  id          BIGSERIAL PRIMARY KEY,
  sku         TEXT           NOT NULL,
  name        TEXT           NOT NULL,
  category    TEXT           NOT NULL,
  price       NUMERIC(10, 2) NOT NULL,
  stock       INT            NOT NULL,
  rating      NUMERIC(2, 1)  NOT NULL,
  description TEXT           NOT NULL,
  created_at  TIMESTAMPTZ    NOT NULL
);

INSERT INTO products (sku, name, category, price, stock, rating, description, created_at)
SELECT
  upper(substr(md5(i::text), 1, 10))                                   AS sku,
  'Product ' || substr(md5(random()::text), 1, 8)                      AS name,
  (ARRAY['electronics','books','clothing','home','toys','sports',
         'beauty','grocery','garden','automotive'])[1 + floor(random() * 10)::int] AS category,
  round((random() * 999 + 1)::numeric, 2)                              AS price,
  floor(random() * 1000)::int                                          AS stock,
  round((random() * 4 + 1)::numeric, 1)                                AS rating,
  md5(random()::text) || md5(random()::text) || md5(random()::text)    AS description,
  now() - (random() * interval '730 days')                             AS created_at
FROM generate_series(1, $1::int) AS g(i);

-- Deliberately NO index on category/price/rating: the aggregate and filter
-- endpoints must scan millions of rows, which is what caching will fix.
-- Only the primary key (id) is indexed, so lookups by id are always fast.
ANALYZE products;
