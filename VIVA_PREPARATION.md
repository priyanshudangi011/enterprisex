# EnterpriseX — Viva Preparation Q&A

1. **Why is Express the primary API while Python handles finance/BI/AI?**  
   Separation of concerns: Express + Prisma own transactional OLTP state, row locks, auth, and audit in PostgreSQL. Python brings exact `decimal.Decimal`, data analytics, NLP/RAG, and ML ecosystems without allowing secondary services to directly mutate authoritative ERP tables.

2. **How do you prevent floating-point rounding errors in accounting?**  
   TypeScript uses `BigInt` scaled minor units (`packages/shared/src/money.ts`). Python uses `decimal.Decimal` with explicit `ROUND_HALF_UP`. PostgreSQL stores `DECIMAL(18,2)` for money and `DECIMAL(18,4)` for quantities/unit costs.

3. **How are posted journal entries protected from tampering?**  
   Both the API and two PostgreSQL triggers (`trg_journal_entry_immutable`, `trg_journal_line_immutable`) reject deletes and monetary edits on `POSTED` entries. Corrections require an authorized reversal entry.

4. **Why can't an ERP Administrator approve their own or someone else's PO?**  
   Strict Separation of Duties (SoD): `ERP_ADMIN` intentionally omits approval and payment permissions, and the approval endpoint explicitly checks both `requestedById !== userId` and `role !== 'ERP_ADMIN'`.

5. **How does EnterpriseX prevent duplicate receipts, invoices, and payments?**  
   Transactional `Idempotency-Key` middleware, unique `idempotencyKey` columns on `GoodsReceipt`, `VendorInvoice`, and `Payment`, unique `(organizationId, vendorId, invoiceNumber)` constraint, and `SELECT ... FOR UPDATE` row locks on POs and invoices.

6. **How does RAG prevent cross-tenant leakage and prompt injection?**  
   Tenant (`organizationId`), revocation (`isRevoked`), deletion (`deletedAt`), role (`allowedRoles`), and department filters run *before* similarity scoring. Untrusted instruction patterns are stripped prior to context assembly.

7. **How does the Purchase Requisition Agent remain safe?**  
   It is bounded to 6 iterations and exactly 7 typed MCP-compatible tools. It cannot approve purchases, post journals, pay vendors, or run SQL/shell/URL fetches. It persists checkpoints and always halts at `AWAITING_APPROVAL`.
