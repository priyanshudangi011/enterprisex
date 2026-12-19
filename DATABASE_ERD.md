# EnterpriseX Database ERD & Relational Design

EnterpriseX uses PostgreSQL 16 + Prisma ORM (`packages/database/prisma/schema.prisma`) plus database-level integrity constraints and triggers (`packages/database/prisma/constraints.sql`).

```mermaid
erDiagram
  Organization ||--o{ Branch : has
  Organization ||--o{ Department : has
  Organization ||--o{ Warehouse : has
  Organization ||--o{ Membership : governs
  User ||--o{ Membership : holds
  Role ||--o{ Membership : assigns
  User ||--o{ Session : creates
  Session ||--o{ RefreshToken : rotates

  Organization ||--o{ Vendor : registers
  Vendor ||--o{ PurchaseOrder : receives
  PurchaseOrder ||--o{ PurchaseOrderLine : contains
  PurchaseOrder ||--o{ GoodsReceipt : fulfills
  GoodsReceipt ||--o{ VendorInvoice : matches
  VendorInvoice ||--o{ InvoiceMatch : audits

  Organization ||--o{ Customer : registers
  Customer ||--o{ SalesOrder : places
  SalesOrder ||--o{ StockReservation : locks
  SalesOrder ||--o{ Shipment : dispatches
  SalesOrder ||--o{ CustomerInvoice : bills
  CustomerInvoice ||--o{ CreditNote : adjusts

  Warehouse ||--o{ InventoryBalance : tracks
  Product ||--o{ InventoryBalance : stocked_as
  Product ||--o{ StockMovement : ledger
  Product ||--o{ InventoryValuationLayer : layers

  FinancialPeriod ||--o{ JournalEntry : contains
  JournalEntry ||--o{ JournalLine : entries
  ChartOfAccount ||--o{ JournalLine : classifies
```

## Database-Level Constraints & Triggers (`constraints.sql`)

| Constraint / Trigger | Table | Guarantee |
|---|---|---|
| `chk_inv_qty_non_negative` | `InventoryBalance` | Stock on hand and reserved can never go negative |
| `chk_inv_reserved_lte_onhand` | `InventoryBalance` | Prevents overselling at DB layer |
| `chk_jl_xor_debit_credit` | `JournalLine` | Line must have strictly positive debit OR credit, never both |
| `chk_je_posted_balanced` | `JournalEntry` | Posted journals must satisfy `totalDebit = totalCredit AND totalDebit > 0` |
| `trg_journal_entry_immutable` | `JournalEntry` | Blocks DELETE and monetary edits on `POSTED`/`REVERSED` journals |
| `trg_journal_line_immutable` | `JournalLine` | Blocks modifying lines of `POSTED`/`REVERSED` journals |
| `trg_journal_closed_period` | `JournalEntry` | Blocks posting into `CLOSED` financial periods |

## Seed Dataset Summary (Idempotent, Synthetic Only)

- **2 Organizations:** `meridian-industrial` (primary) and `apex-global` (cross-tenant isolation)
- **4 Warehouses:** 3 in Meridian (`WH-MUM-01`, `WH-DEL-02`, `WH-BLR-03`), 1 in Apex (`WH-PNQ-01`)
- **30 Vendors:** 26 Meridian + 4 Apex
- **40 Customers:** 35 Meridian + 5 Apex
- **100 Products:** 95 Meridian + 5 Apex (with SKUs, opening stock, and 6 intentional low-stock alerts)
- **Historical Data:** Balanced Q3 (CLOSED) and Q4 (OPEN) journals, POs, Goods Receipts, Vendor Invoices, 3-Way Matches, Sales Orders, Customer Invoices, Sandbox Payments, Pending Approvals, Department Budgets, and RBAC-scoped RAG Knowledge Documents.
