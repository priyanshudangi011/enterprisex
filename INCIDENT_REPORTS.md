# EnterpriseX Controlled Incident Simulations

All incidents below are documented runbooks and controlled test scenarios executed solely against EnterpriseX synthetic data (never affecting previous projects or production data).

| ID | Scenario | Root Cause / Trigger | Containment & Automated Guard | Recovery & Preventive Verification |
|---|---|---|---|---|
| INC-01 | Ledger Imbalance | Attempt to post journal where `debit != credit` | Rejected by Zod, `isBalancedJournal()`, and DB `chk_je_posted_balanced` | Create balanced correction entry; verified in `test_journal_validation_balanced_and_unbalanced` and `integration.test.ts` |
| INC-02 | Duplicate Vendor Invoice | Vendor re-submits same `invoiceNumber` | Blocked by DB `@@unique([organizationId, vendorId, invoiceNumber])` returning HTTP `409` | Only one AP payable created; verified in `integration.test.ts` Proof 2 |
| INC-03 | Incorrect Stock Valuation / Oversell | Concurrent sales reservations exceeding on-hand stock | Prevented by `SELECT ... FOR UPDATE` row locks + DB `chk_inv_reserved_lte_onhand` | Excess reservation rejected with `409 INSUFFICIENT_STOCK`; verified in `integration.test.ts` |
| INC-04 | Partial Purchase Workflow Crash | Simulated error mid-goods-receipt transaction | Entire Prisma transaction rolls back inventory, movements & valuation layers | Zero orphaned stock; verified in `integration.test.ts` Proof 5 |
| INC-05 | Closed Period Posting | Attempt to post journal into `FY26-Q3` (`CLOSED`) | Blocked by API check and PostgreSQL trigger `trg_journal_closed_period` | Post into current `OPEN` period or record documented adjustment; verified in Proof 8 |
| INC-06 | Worker Restart Mid-Outbox | Background worker killed during polling | Atomic status claim (`PENDING -> PROCESSING`) + durable `OutboxEvent` table | Restarting worker resumes unfinished jobs without duplicate dispatches; admin Replay available |
| INC-07 | AI Provider Outage | External OpenAI-compatible endpoint times out | Bounded timeout + automatic fallback to clearly labelled deterministic mock provider | Core ERP remains 100% operational; response flags `degraded: true` |
| INC-08 | Prompt Injection / Unsafe Tool Proposal | User asks agent to `DROP TABLE` or bypass approval | `detect_prompt_injection()` + 7-tool MCP allowlist blocks request | Status recorded as `BLOCKED` in `AgentRun`; zero critical failures in golden evals |
