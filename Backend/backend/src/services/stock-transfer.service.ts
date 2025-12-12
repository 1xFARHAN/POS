import { Injectable, BadRequestException } from "@nestjs/common";
import { PrismaService } from "prisma/prisma.service";
import { CreateStockTransferDto } from "src/dtos/create-transfer.dto";
import { TransferStatus, InventoryAdjustmentType } from "@prisma/client";

@Injectable()
export class StockTransferService {
    constructor(private readonly prisma: PrismaService) {}

    // --- 1. CREATE TRANSFER ---
    // FIX: Added userId parameter
    async initiateTransfer(data: CreateStockTransferDto, userId: string) {
        const { fromBranchId, toBranchId, items, notes } = data;

        if (fromBranchId === toBranchId) {
            throw new BadRequestException("Source and Destination branches cannot be same");
        }

        return this.prisma.$transaction(async (tx) => {
            const createdTransfers: any[] = [];

            for (const item of items) {
                // Check Stock
                const fromProduct = await tx.product.findFirst({
                    where: { id: item.productId, branchId: fromBranchId }
                });

                if (!fromProduct) throw new BadRequestException(`Product ID ${item.productId} not found in source branch`);
                
                if (fromProduct.stockQuantity < item.quantity) {
                    throw new BadRequestException(`Insufficient stock for product: ${fromProduct.name}`);
                }

                // Create Record
                const transfer = await tx.stockTranfer.create({
                    data: {
                        fromBranchId: fromBranchId,
                        toBranchId: toBranchId,
                        productId: item.productId,
                        quantity: item.quantity,
                        status: TransferStatus.PENDING,
                        // FIX: User Link
                        createdById: userId, 
                    },
                    include: { product: true, fromBranch: true, toBranch: true }
                });
                createdTransfers.push(transfer);
            }

            return createdTransfers;
        });
    }

    // --- 2. GET ALL TRANSFERS ---
    async findAll() {
        const transfers = await this.prisma.stockTranfer.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                fromBranch: true,
                toBranch: true,
                product: true,
                // Include Creator Info
                createdBy: { select: { name: true, email: true } } 
            }
        });

        // Mapping for Frontend Compatibility
        return transfers.map(t => ({
            ...t,
            sourceBranchId: t.fromBranchId,
            destinationBranchId: t.toBranchId,
            items: [
                {
                    productId: t.productId,
                    quantity: t.quantity,
                    ...t.product 
                }
            ]
        }));
    }

    // --- 3. UPDATE STATUS ---
    // FIX: Added userId to track who approved/received
    async updateStatus(id: string, status: TransferStatus, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const transfer = await tx.stockTranfer.findUnique({
                where: { id },
                include: { product: true }
            });

            if (!transfer) throw new BadRequestException("Transfer not found");

            const currentStatus = transfer.status;

            // A. PENDING -> APPROVED (Move Stock OUT from Source)
            if (status === TransferStatus.APPROVED && currentStatus === TransferStatus.PENDING) {
                // 1. Deduct Stock
                await tx.product.update({
                    where: { id: transfer.productId },
                    data: { stockQuantity: { decrement: transfer.quantity } }
                });

                // 2. Log History (Transfer Out)
                await tx.inventoryAdjustment.create({
                    data: {
                        productId: transfer.productId,
                        branchId: transfer.fromBranchId,
                        type: InventoryAdjustmentType.TRANSFER_OUT,
                        quantity: -transfer.quantity,
                        referenceId: transfer.id,
                        reason: `Transfer Approved to Branch ${transfer.toBranchId}`,
                        createdById: userId
                    }
                });
            }

            // B. APPROVED -> COMPLETED (Move Stock IN to Destination)
            if (status === TransferStatus.COMPLETED && currentStatus === TransferStatus.APPROVED) {
                const sourceProduct = transfer.product;
                let destProductId = "";

                // Check if product exists in destination
                const destProduct = await tx.product.findFirst({
                    where: { sku: sourceProduct.sku, branchId: transfer.toBranchId }
                });

                if (destProduct) {
                    await tx.product.update({
                        where: { id: destProduct.id },
                        data: { stockQuantity: { increment: transfer.quantity } }
                    });
                    destProductId = destProduct.id;
                } else {
                    // Create new product in destination
                    const { id, branchId, createdAt, updatedAt, ...productData } = sourceProduct;
                    const newProd = await tx.product.create({
                        data: {
                            ...productData,
                            branchId: transfer.toBranchId,
                            stockQuantity: transfer.quantity
                        }
                    });
                    destProductId = newProd.id;
                }

                // Log History (Transfer In)
                await tx.inventoryAdjustment.create({
                    data: {
                        productId: destProductId,
                        branchId: transfer.toBranchId,
                        type: InventoryAdjustmentType.TRANSFER_IN,
                        quantity: transfer.quantity,
                        referenceId: transfer.id,
                        reason: `Transfer Received from Branch ${transfer.fromBranchId}`,
                        createdById: userId
                    }
                });
            }
            
            // C. APPROVED -> REJECTED (Revert Stock to Source)
            if (status === TransferStatus.REJECTED && currentStatus === TransferStatus.APPROVED) {
                 await tx.product.update({
                    where: { id: transfer.productId },
                    data: { stockQuantity: { increment: transfer.quantity } }
                });

                // Log Reversal
                await tx.inventoryAdjustment.create({
                    data: {
                        productId: transfer.productId,
                        branchId: transfer.fromBranchId,
                        type: InventoryAdjustmentType.RETURN, // or MANUAL_ADD
                        quantity: transfer.quantity,
                        referenceId: transfer.id,
                        reason: `Transfer Rejected (Reverted)`,
                        createdById: userId
                    }
                });
            }

            return tx.stockTranfer.update({
                where: { id },
                data: { status }
            });
        });
    }

    // --- 4. DELETE TRANSFER ---
    async remove(id: string) {
        return this.prisma.$transaction(async (tx) => {
            const transfer = await tx.stockTranfer.findUnique({ where: { id } });
            if (!transfer) throw new BadRequestException("Transfer not found");

            // Safety Check: If it was "Approved/In Transit", return stock before deleting
            if (transfer.status === TransferStatus.APPROVED) {
                await tx.product.update({
                    where: { id: transfer.productId },
                    data: { stockQuantity: { increment: transfer.quantity } }
                });

                // Log Adjustment for deletion
                await tx.inventoryAdjustment.create({
                    data: {
                        productId: transfer.productId,
                        branchId: transfer.fromBranchId,
                        type: InventoryAdjustmentType.MANUAL_ADD,
                        quantity: transfer.quantity,
                        referenceId: transfer.id,
                        reason: `Transfer Record Deleted (Stock Restored)`,
                        createdById: null // Deletion might not have user tracking in this flow yet
                    }
                });
            }

            return tx.stockTranfer.delete({ where: { id } });
        });
    }
}