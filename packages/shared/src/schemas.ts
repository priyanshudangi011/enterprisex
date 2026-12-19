import { z } from 'zod';

export const DecimalStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^-?\d+(?:\.\d{1,6})?$/.test(v), 'Must be a valid decimal with up to 6 decimal places');

export const PositiveDecimalSchema = DecimalStringSchema.refine(
  (v) => Number(v) > 0 && !v.startsWith('-'),
  'Must be greater than zero'
);

export const NonNegativeDecimalSchema = DecimalStringSchema.refine(
  (v) => !v.startsWith('-'),
  'Must be non-negative'
);

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  sortBy: z.string().trim().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});

// Auth
export const LoginSchema = z.object({
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
  organizationSlug: z.string().trim().min(2).max(64).optional(),
});

export const RefreshSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});

// Vendor / Customer
export const CreateVendorSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(160),
  email: z.string().email().optional(),
  phone: z.string().trim().max(40).optional(),
  taxId: z.string().trim().max(40).optional(),
  paymentTermsDays: z.coerce.number().int().min(0).max(180).default(30),
  currencyCode: z.string().trim().length(3).default('INR'),
  category: z.string().trim().max(80).default('General'),
  address: z.string().trim().max(300).optional(),
  rating: z.coerce.number().min(1).max(5).default(4.0),
});

export const CreateCustomerSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(160),
  email: z.string().email().optional(),
  phone: z.string().trim().max(40).optional(),
  taxId: z.string().trim().max(40).optional(),
  creditLimit: NonNegativeDecimalSchema.default('500000.00'),
  paymentTermsDays: z.coerce.number().int().min(0).max(180).default(30),
  currencyCode: z.string().trim().length(3).default('INR'),
  segment: z.string().trim().max(80).default('Enterprise'),
  address: z.string().trim().max(300).optional(),
});

// Product / SKU
export const CreateProductSchema = z.object({
  sku: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).optional(),
  category: z.string().trim().min(2).max(80),
  uomCode: z.string().trim().min(1).max(16).default('EA'),
  unitPrice: PositiveDecimalSchema,
  standardCost: NonNegativeDecimalSchema,
  reorderPoint: NonNegativeDecimalSchema.default('20'),
  reorderQty: PositiveDecimalSchema.default('50'),
  taxRatePercent: NonNegativeDecimalSchema.default('18.00'),
  isActive: z.boolean().default(true),
});

// Inventory
export const InventoryAdjustmentSchema = z.object({
  warehouseId: z.string().uuid(),
  productId: z.string().uuid(),
  quantityDelta: DecimalStringSchema.refine((v) => v !== '0' && v !== '0.00', 'Quantity delta cannot be zero'),
  unitCost: NonNegativeDecimalSchema.optional(),
  reason: z.string().trim().min(5).max(300),
});

export const WarehouseTransferSchema = z.object({
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  productId: z.string().uuid(),
  quantity: PositiveDecimalSchema,
  notes: z.string().trim().max(300).optional(),
}).refine((v) => v.fromWarehouseId !== v.toWarehouseId, {
  message: 'Source and destination warehouses must be different',
  path: ['toWarehouseId'],
});

// Procurement
export const OrderLineInputSchema = z.object({
  productId: z.string().uuid(),
  quantity: PositiveDecimalSchema,
  unitPrice: PositiveDecimalSchema,
  taxRatePercent: NonNegativeDecimalSchema.default('18.00'),
  description: z.string().trim().max(240).optional(),
});

export const CreatePurchaseRequisitionSchema = z.object({
  departmentId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  justification: z.string().trim().min(5).max(500),
  currencyCode: z.string().length(3).default('INR'),
  neededBy: z.string().datetime().optional(),
  lines: z.array(OrderLineInputSchema).min(1).max(50),
});

export const CreatePurchaseOrderSchema = z.object({
  vendorId: z.string().uuid(),
  departmentId: z.string().uuid(),
  branchId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  requisitionId: z.string().uuid().optional(),
  currencyCode: z.string().length(3).default('INR'),
  expectedDate: z.string().datetime().optional(),
  notes: z.string().trim().max(500).optional(),
  lines: z.array(OrderLineInputSchema).min(1).max(50),
});

export const CreateGoodsReceiptSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  referenceNumber: z.string().trim().min(2).max(64).optional(),
  notes: z.string().trim().max(400).optional(),
  lines: z.array(z.object({
    purchaseOrderLineId: z.string().uuid(),
    quantityReceived: PositiveDecimalSchema,
  })).min(1).max(50),
});

export const CreateVendorInvoiceSchema = z.object({
  vendorId: z.string().uuid(),
  purchaseOrderId: z.string().uuid().optional(),
  goodsReceiptId: z.string().uuid().optional(),
  invoiceNumber: z.string().trim().min(2).max(64),
  invoiceDate: z.string().datetime().optional(),
  dueDate: z.string().datetime().optional(),
  currencyCode: z.string().length(3).default('INR'),
  notes: z.string().trim().max(400).optional(),
  lines: z.array(z.object({
    productId: z.string().uuid().optional(),
    purchaseOrderLineId: z.string().uuid().optional(),
    description: z.string().trim().min(2).max(240),
    quantity: PositiveDecimalSchema,
    unitPrice: PositiveDecimalSchema,
    taxRatePercent: NonNegativeDecimalSchema.default('18.00'),
  })).min(1).max(50),
});

// Sales / O2C
export const CreateSalesQuotationSchema = z.object({
  customerId: z.string().uuid(),
  branchId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  currencyCode: z.string().length(3).default('INR'),
  validUntil: z.string().datetime().optional(),
  notes: z.string().trim().max(400).optional(),
  lines: z.array(OrderLineInputSchema).min(1).max(50),
});

export const CreateSalesOrderSchema = z.object({
  customerId: z.string().uuid(),
  branchId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  quotationId: z.string().uuid().optional(),
  currencyCode: z.string().length(3).default('INR'),
  notes: z.string().trim().max(400).optional(),
  lines: z.array(OrderLineInputSchema).min(1).max(50),
});

export const CreateShipmentSchema = z.object({
  salesOrderId: z.string().uuid(),
  carrier: z.string().trim().max(80).default('EnterpriseX Logistics (Sandbox)'),
  trackingNumber: z.string().trim().max(80).optional(),
  lines: z.array(z.object({
    salesOrderLineId: z.string().uuid(),
    quantityShipped: PositiveDecimalSchema,
  })).min(1).max(50),
});

export const CreateCreditNoteSchema = z.object({
  customerInvoiceId: z.string().uuid(),
  reason: z.string().trim().min(5).max(300),
  amount: PositiveDecimalSchema,
  restockProductId: z.string().uuid().optional(),
  restockQuantity: PositiveDecimalSchema.optional(),
});

// Accounting
export const JournalLineInputSchema = z.object({
  accountId: z.string().uuid(),
  description: z.string().trim().max(240).optional(),
  debit: NonNegativeDecimalSchema.default('0.00'),
  credit: NonNegativeDecimalSchema.default('0.00'),
  departmentId: z.string().uuid().optional(),
}).refine(
  (l) => {
    const d = Number(l.debit);
    const c = Number(l.credit);
    return (d > 0 && c === 0) || (c > 0 && d === 0);
  },
  'Each journal line must have either a positive debit or a positive credit, not both'
);

export const CreateJournalEntrySchema = z.object({
  entryDate: z.string().datetime().optional(),
  description: z.string().trim().min(4).max(300),
  sourceType: z.string().trim().max(48).default('MANUAL'),
  sourceId: z.string().trim().max(80).optional(),
  currencyCode: z.string().length(3).default('INR'),
  postImmediately: z.boolean().default(false),
  lines: z.array(JournalLineInputSchema).min(2).max(100),
});

export const RecordPaymentSchema = z.object({
  direction: z.enum(['OUTBOUND', 'INBOUND']),
  vendorId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  vendorInvoiceId: z.string().uuid().optional(),
  customerInvoiceId: z.string().uuid().optional(),
  amount: PositiveDecimalSchema,
  currencyCode: z.string().length(3).default('INR'),
  method: z.enum(['SANDBOX_BANK_TRANSFER', 'SANDBOX_ACH', 'SANDBOX_UPI', 'SANDBOX_CARD']).default('SANDBOX_BANK_TRANSFER'),
  reference: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().trim().max(500).optional(),
});

// AI
export const AiChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
  language: z.enum(['en', 'hi', 'hinglish', 'auto']).default('auto'),
});

export const AiFeedbackSchema = z.object({
  rating: z.enum(['POSITIVE', 'NEGATIVE']),
  comment: z.string().trim().max(400).optional(),
});

export const AgentProposalRequestSchema = z.object({
  prompt: z.string().trim().min(5).max(1500),
  departmentId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
});
