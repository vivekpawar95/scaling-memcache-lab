import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';

export const PG_POOL = 'PG_POOL';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () =>
        new Pool({
          connectionString:
            process.env.DATABASE_URL ??
            'postgres://postgres:example@localhost:5432/postgres',
          max: 20,
        }),
    },
  ],
  exports: [PG_POOL],
})
export class DbModule {}
