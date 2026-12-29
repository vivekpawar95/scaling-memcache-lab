import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AppCacheModule } from './cache/app-cache.module';
import { HerdModule } from './herd/herd.module';
import { DbModule } from './db/db.module';
import { ProductsModule } from './products/products.module';
import { ConfigModule } from '@nestjs/config';
@Module({
  imports: [
    AppCacheModule,
    DbModule,
    ProductsModule,
    HerdModule,
    ConfigModule.forRoot({ isGlobal: true }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
