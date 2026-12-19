# EnterpriseX verified results

## Core suites

31 core automated tests passed across shared utilities (4), Express unit and contract checks (7), Next.js utilities (2), PostgreSQL integration (7), Python Finance (6), and Python BI, AI and golden evaluations (5). All used synthetic records.

PostgreSQL tests verified concurrent receipt, duplicate invoice prevention, exact ledger balance, rollback, tenant isolation, and closed-period rejection. Sales tests verified a repeatable reservation, partial shipments at weighted-average cost, and one receivable and payment under concurrent retries. Two concurrent journal reversal requests created one compensating journal with exact swapped debit and credit lines.

The local finance benchmark completed 2,000 validations in 0.0229 seconds (87,401.9 validations/second on this host).

## Migrations and recovery

The two baseline migrations applied to an empty PostgreSQL 16 database. A second deploy had no pending work. Both synthetic seed runs passed. The later tenant-scoped payment migration passed locally and in the fresh hosted CI provision. The encrypted archive rejected a wrong key and restored to an empty database with an exact normalized logical checksum.

With Redis omitted, the local worker was killed while its sandbox notification transaction was open. The event remained PENDING with zero attempts. Two replacement workers processed it once. The hosted outbox also published one event with one attempt and one sandbox delivery.

## Browser and hosted evidence

16 local Playwright cases passed. On the final deployed release, Playwright passed all 18 cases in 2.8 minutes, covering the landing page, all six role dashboards, purchase-to-pay and order-to-cash on desktop Chromium and a Pixel 5 viewport. The browser drove available UI actions and used authenticated API calls for the remaining steps. Nine public screenshots passed. The purchase form now waits for required reference data, correcting the race found in the first public run.

The frontend, Express health, Swagger, both FastAPI health and docs endpoints returned HTTP 200. Two authenticated requests verified a balanced Finance validation and a BI calculation. Neon reports all three versioned migrations applied.

Hosted CI passed all three jobs on the hardening branch. The original run failed during Python test collection. Using the Python module entry point corrected the Linux import path.

- https://github.com/priyanshudangi011/enterprisex/actions/runs/50478546132
- https://github.com/priyanshudangi011/enterprisex/pull/1

## Security audits

The full npm audit and pip-audit reported zero known vulnerabilities after remediation. See SECURITY_FINDINGS.md for advisory scope and open risks.
# AI ingestion follow-up

The Business Intelligence service suite was rerun after adding `/v1/rag/ingest/prepare`: **8 passed**. The three new cases cover deterministic retry output and tenant metadata, duplicate-source suppression with partial errors and cursor resume, and bounded batch validation. One upstream Starlette/httpx deprecation warning remains.

The endpoint produces persistence-ready data only. Express remains the system of record; callers must commit chunks and the returned cursor together for durable resume. No claim of durable pipeline checkpointing is made.
