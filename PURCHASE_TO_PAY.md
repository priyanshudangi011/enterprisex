# Purchase-to-Pay (P2P) Capstone Workflow

```mermaid
sequenceDiagram
  participant PO as Procurement Officer
  participant MGR as Department Manager
  participant WH as Warehouse Operator
  participant FIN as Finance Officer
  participant DB as PostgreSQL

  PO->>DB: Create Draft PO
  PO->>DB: Submit PO -> ApprovalRequest + OutboxEvent
  MGR->>DB: Approve (SoD + Monetary Limit Checked)
  WH->>DB: Post Goods Receipt (Row Lock + Idempotency Key)
  DB-->>DB: Update InventoryBalance (WAC) + StockMovement + Dr 1300 / Cr 2100
  FIN->>DB: Submit Vendor Invoice (Duplicate Check)
  DB-->>DB: 3-Way Match (PO vs GR vs Invoice, 2% Tolerance)
  DB-->>DB: If Matched/Warning: Post Dr 2100+1400 / Cr 2000
  FIN->>DB: Record Sandbox Payment (Idempotency Key)
  DB-->>DB: Settle AP: Dr 2000 / Cr 1000
```

## Transaction Boundaries & Compensation Rules
- **Single Atomic Boundary:** Each stage (`GoodsReceipt`, `VendorInvoice + Match + AP Journal`, `Payment + Settlement Journal`) runs in a single PostgreSQL transaction. Any injected failure inside a stage rolls back **all** associated inventory, balance, and journal mutations.
- **Post-Commit Compensation:** Once committed, accounting journals are immutable. Corrections use balanced reversal entries and audited adjustment documents — posted history is never deleted.
- **Three-Way Match Tolerance:** Default tolerance is `2.00%` against Goods Receipt cost. Variances exceeding `2.00%` set `matchStatus = MISMATCH_BLOCKED` and automatically block payment release.
- **Idempotency & Concurrency:** Verified in `apps/api/src/tests/integration.test.ts` covering all 9 mandatory proofs.
