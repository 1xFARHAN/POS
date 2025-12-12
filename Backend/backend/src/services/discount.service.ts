import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { CreateDiscountDto } from '../dtos/create-discount.dto';

@Injectable()
export class DiscountService {
  constructor(private prisma: PrismaService) {}

  async create(data: CreateDiscountDto) {
    const { targetIds, scope, validUntil, ...rest } = data;

    // Logic to prepare relation connection
    // Agar scope product hai to products connect karo, warna categories
    const connectData = targetIds.map((id) => ({ id }));

    const productsRelation = scope === 'product' ? { connect: connectData } : undefined;
    const categoriesRelation = scope === 'category' ? { connect: connectData } : undefined;

    // Check expiry date
    if (new Date(validUntil) < new Date()) {
        throw new BadRequestException("Expiry date cannot be in the past");
    }

    return this.prisma.discount.create({
      data: {
        ...rest,
        scope,
        validUntil: new Date(validUntil), // Convert string to Date object
        // Dynamic Connections
        products: productsRelation,
        categories: categoriesRelation,
      },
      include: {
        products: true,   // Response me dikhane ke liye
        categories: true,
      },
    });
  }

  findAll() {
    return this.prisma.discount.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        products: { select: { name: true } },   // Sirf naam dikhao
        categories: { select: { name: true } },
      },
    });
  }

  // Active discounts dhundne ke liye (POS screen ke liye useful)
  findActive() {
    const now = new Date();
    return this.prisma.discount.findMany({
      where: {
        isActive: true,
        validUntil: { gt: now }, // Expiry check
      },
      include: {
        products: true,
        categories: true,
      }
    });
  }

  findOne(id: string) {
    return this.prisma.discount.findUnique({
      where: { id },
      include: { products: true, categories: true },
    });
  }

  update(id: string, data: any) {
    return this.prisma.discount.update({
      where: { id },
      data,
    });
  }

  remove(id: string) {
    return this.prisma.discount.delete({
      where: { id },
    });
  }
}