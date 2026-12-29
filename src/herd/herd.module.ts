import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
import { HerdController } from './herd.controller';
import { HerdService } from './herd.service';

@Module({
  imports: [ProductsModule],
  controllers: [HerdController],
  providers: [HerdService],
})
export class HerdModule {}
