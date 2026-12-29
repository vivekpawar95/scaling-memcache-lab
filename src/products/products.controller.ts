import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { ProductsService } from './products.service';

const clamp = (v: string | undefined, def: number, max: number) => {
  const n = v === undefined ? def : Number(v);
  if (!Number.isInteger(n) || n < 0)
    throw new BadRequestException('invalid number');
  return Math.min(n, max);
};

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  // GET /products?category=books&limit=20&offset=0
  @Get()
  list(
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.products.list(
      category,
      clamp(limit, 20, 100),
      clamp(offset, 0, 10_000_000),
    );
  }

  // GET /products/stats   (full-table aggregate)
  @Get('stats')
  stats() {
    return this.products.stats();
  }

  // GET /products/top/:category?limit=10
  @Get('top/:category')
  top(@Param('category') category: string, @Query('limit') limit?: string) {
    return this.products.top(category, clamp(limit, 10, 100));
  }

  // GET /products/:id
  @Get(':id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    const p = await this.products.findOne(id);
    if (!p) throw new NotFoundException();
    return p;
  }
}
