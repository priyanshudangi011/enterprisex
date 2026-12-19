# EnterpriseX — Integrated Finance, Procurement, Inventory & Sales ERP

**Project 08 (Orion LMS)** — An independent, educational, full-stack enterprise ERP monorepo built with Next.js, Express, PostgreSQL/Prisma, Python FastAPI (Decimal finance engine + BI/AI/RAG/Agent), Redis/BullMQ with durable PostgreSQL outbox fallback, Docker, and GitHub Actions.

> **Educational Notice:** EnterpriseX uses **synthetic business and financial data only**. It is **not certified accounting or tax software** and never executes real payments or banking transactions.

## Monorepo Architecture

```
EnterpriseX/
├── apps/
│   ├── web/                       # Next.js 16 App Router, React 19, Tailwind, Recharts (Port 3080)
│   └── api/                       # Express.js TypeScript ERP API + Worker + OpenAPI (Port 4080)
├── packages/
│   ├── shared/                    # Zod schemas, BigInt exact money helpers, RBAC permissions
│   └── database/                  # Prisma schema (50+ models), integrity SQL triggers, idempotent seed
├── services/
│   ├── finance-engine/            # Python Decimal FastAPI engine, CLI, benchmarks, pytest (Port 8081)
│   └── business-intelligence/     # FastAPI BI analytics, EN/HI/Hinglish AI, RAG, PR Agent (Port 8082)
├── infra/docker/                  # Non-root multi-stage Dockerfiles
├── scripts/                       # Encrypted backup scripts (bash & PowerShell)
├── docs/                          # Diagrams, Postman collection, screenshots, submission PDF
└── .github/workflows/ci.yml       # Full CI: Python, Node, real Postgres/Redis integration, Docker
```

## Six Dedicated Role Workspaces

| Role | Workspace Route | Core Capabilities |
|---|---|---|
| Procurement Officer | `/workspace/procurement` | Vendors, PRs, POs, approval submission, 3-way matching, bounded PR Agent |
| Warehouse Operator | `/workspace/warehouse` | Stock balances, WAC valuation, low-stock alerts, goods receipt, transfers, ledger |
| Sales User | `/workspace/sales` | Customers, quotations, sales orders, row-locked reservation, invoices, credit notes |
| Finance Officer | `/workspace/finance` | Chart of Accounts, immutable GL journals, reversals, TB/P&L/BS, period close, sandbox payments |
| Department Manager | `/workspace/manager` | Approval inbox (SoD + limits), budget vs actual chart, executive BI |
| ERP Administrator | `/workspace/admin` | Users/RBAC, audit logs, outbox jobs/replay, AI kill switch, prompts, system health |

## Local Quickstart (Docker Compose)

Use Node 22.12+ in the 22.x series, Node 24.x or Node 26+, npm 10+, and Docker Compose. New databases use versioned Prisma migrations. Review [the baseline procedure](docs/MIGRATION_REVIEW.md) before migrating any existing database created with schema push.

```bash
cp .env.example .env
docker compose up -d --build
```

Services start on isolated Project 08 ports:
- Frontend: http://localhost:3080
- Express API: http://localhost:4080/api/v1
- Swagger UI: http://localhost:4080/api/docs
- Python Finance Engine: http://localhost:8081/health
- Python BI & AI Service: http://localhost:8082/health
- PostgreSQL 16: `localhost:5438`
- Redis 7: `localhost:6388`

The public synthetic demo uses the Render Free web service with Neon PostgreSQL and a durable PostgreSQL outbox. [Deployment and HTTPS endpoints](DEPLOYMENT.md)

## Documentation Index

- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [DATABASE_ERD.md](./DATABASE_ERD.md)
- [SECURITY.md](./SECURITY.md)
- [ACCOUNTING_ENGINE.md](./ACCOUNTING_ENGINE.md)
- [INVENTORY_VALUATION.md](./INVENTORY_VALUATION.md)
- [PURCHASE_TO_PAY.md](./PURCHASE_TO_PAY.md)
- [ORDER_TO_CASH.md](./ORDER_TO_CASH.md)
- [AI_ARCHITECTURE.md](./AI_ARCHITECTURE.md)
- [TEST_RESULTS.md](./TEST_RESULTS.md)
- [SECURITY_FINDINGS.md](./SECURITY_FINDINGS.md)
- [DEPLOYMENT.md](./DEPLOYMENT.md)
- [BACKUP_RESTORE.md](./BACKUP_RESTORE.md)
- [INCIDENT_REPORTS.md](./INCIDENT_REPORTS.md)
- [VIVA_PREPARATION.md](./VIVA_PREPARATION.md)
- [SUBMISSION_TRACEABILITY_REPORT.md](./SUBMISSION_TRACEABILITY_REPORT.md)
- [PROGRESS.md](./PROGRESS.md)
