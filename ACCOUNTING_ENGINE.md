# EnterpriseX Double-Entry Accounting Engine

> **Disclaimer:** Educational double-entry accounting engine using synthetic data only. Not certified accounting, audit, or tax software.

## Core Invariants
1. **Balance Equation:** Every posted journal must satisfy `SUM(debit) == SUM(credit) > 0` to exact 2-decimal precision (`0.01`).
2. **Line Polarity:** Each `JournalLine` carries strictly a positive debit OR positive credit (enforced by Zod, service code, and DB `CHECK` constraint `chk_jl_xor_debit_credit`).
3. **Immutability:** Once `JournalEntry.status` is `POSTED`, PostgreSQL triggers reject `DELETE` and monetary updates. Errors are corrected solely by posting a balanced reversal entry (`POST /api/v1/accounting/journals/:id/reverse`).
4. **Closed Periods:** Journals cannot be posted into a `CLOSED` `FinancialPeriod` (enforced at both API layer and trigger `trg_journal_closed_period`).
5. **Duplicate Prevention:** `JournalEntry` enforces `@@unique([organizationId, sourceType, sourceId])` and `idempotencyKey`.

## Standard Chart of Accounts & Posting Rules

| Event | Debit Account | Credit Account |
|---|---|---|
| Goods Receipt (`GR`) | `1300` Inventory Asset | `2100` GR/IR Clearing |
| Vendor Invoice Matched (`VI`) | `2100` GR/IR Clearing + `1400` Input GST | `2000` Accounts Payable |
| Outbound AP Payment (Sandbox) | `2000` Accounts Payable | `1000` Cash & Bank (Sandbox) |
| Shipment Fulfillment (`COGS`) | `5000` Cost of Goods Sold | `1300` Inventory Asset |
| Customer Invoice (`AR`) | `1200` Accounts Receivable | `4000` Product Sales Revenue + `2200` Output GST |
| Credit Note / Return | `4100` Sales Returns | `1200` Accounts Receivable |
| Inbound AR Payment (Sandbox) | `1000` Cash & Bank (Sandbox) | `1200` Accounts Receivable |

## Tax, Valuation & Rounding Assumptions
- Rounding mode: explicit **ROUND_HALF_UP** to `0.01` for currency ledger amounts and `0.0001` for unit costs/quantities.
- Tax calculation supports educational configurable GST rates (`0%`, `5%`, `12%`, `18%`, `28%`) with both exclusive and inclusive modes in the Python Finance Engine.
