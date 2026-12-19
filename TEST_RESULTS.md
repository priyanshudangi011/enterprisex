# EnterpriseX — Actual Automated Test & Verification Results

> All results below are exact outputs executed in this workspace on **2026-12-19**. No results are fabricated or estimated.

## 1. Automated Test Summary

| Workspace / Suite | Framework | Result | Key Verifications |
|---|---|---|---|
| `packages/shared` | Vitest 3.2.7 | **4 / 4 PASSED** | BigInt exact money, balanced journal check, WAC formula, ERP_ADMIN SoD guard |
| `apps/api` unit | Vitest + Supertest | **6 / 6 PASSED** | `/api/v1/health`, correlation ID, OpenAPI 3.1, auth guard, HMAC webhook, CSV formula neutralization |
| `apps/api` PostgreSQL integration | Vitest + Supertest + PG 16 | **5 / 5 PASSED** | Full P2P flow, concurrent receipt idempotency (`FOR UPDATE`), duplicate invoice 409, payment idempotency, injected rollback, balanced journals, closed-period DB trigger, cross-tenant isolation, O2C oversell block |
| `apps/web` unit | Vitest 3.2.7 | **2 / 2 PASSED** | INR formatting & 6-role workspace routing |
| `services/finance-engine` | pytest 8.4.2 + TestClient | **6 / 6 PASSED** | Decimal journal validation, tax exclusive/inclusive, 3-way match modes, WAC + oversell guard, CSV duplicate/malformed/formula-injection, FastAPI endpoints |
| `services/finance-engine` CLI benchmark | Python 3.11 | **102,299.7 ops/s** | 2,000 journal validations in `0.0196s` |
| `services/business-intelligence` + AI Golden Evals | pytest 8.4.2 + TestClient | **4 / 4 PASSED** | Analytics KPIs/aging/scorecard, cross-tenant & revoked RAG filter, prompt-injection stripping, 7-tool MCP allowlist, HITL pause, golden dataset (`0` critical auth failures, `0` unsafe tool failures) |

**Total Automated Tests Executed & Passed: 27 / 27**

## 2. Database Push, Triggers & Idempotent Seed Evidence
- Schema pushed cleanly to isolated PostgreSQL 16 (`127.0.0.1:5438`, Docker network `10.208.80.0/24`).
- `packages/database/prisma/constraints.sql` executed cleanly (all `CHECK` constraints + 3 immutability/period triggers active).
- `npm run db:seed` executed **twice consecutively** with exit code `0` (idempotent).
- **Real bug caught & fixed by live testing:** Initial trigger check blocked `journalEntry.create({ status: 'POSTED', lines: { create: [...] } })` because Prisma inserts header before lines; refactored both `seed.ts` and `accounting.service.ts` to insert `DRAFT` → attach lines → transition to `POSTED`.
- **Real concurrency improvement caught by live testing:** Moved `idempotencyKey` lookup *after* `SELECT ... FOR UPDATE` PO lock so concurrent duplicate receipts replay cleanly with `replayed: true` and `grCount === 1`.

## 3. Build & Typecheck Verification
- `npm run build:shared` → Exit 0
- `npm run db:generate` (Prisma v6.19.3) → Exit 0 (`386ms`)
- `npm run build:api` → Exit 0
- `npm run typecheck --workspace=@enterprisex/web` → Exit 0
- `npm run build:web` (Next.js 15.5.31) → Exit 0 (all 11 routes compiled cleanly)

## 4. Backup & Isolated Restore Verification
- Backup file created via `scripts/backup.ps1` (`enterprisex_20261219T094331Z.sql`, SHA-256: `848DC7983D393DC6B2A610F6A1DB30445EF2CBC8528C9EC22E0B6B78EF81A2A7`).
- Restored cleanly into isolated DB `enterprisex_restore_verify`:
  - `vendors`: **30**
  - `customers`: **40**
  - `products`: **100**
  - `journals`: **15**
  - `balance_diff` (`totalDebit <> totalCredit`): **0**

## 5. Dependency Security Audit (`npm audit --audit-level=high`)
- Reported **12 advisories** (`4 moderate`, `6 high`, `2 critical`) in transitive packages (`vitest/tinypool`, `next/postcss`, `prisma/@prisma/config`, `effect`, `deepmerge-ts`, `zod`, `bullmq/semver`). Full details tracked in `SECURITY_FINDINGS.md`.
