# EnterpriseX Architecture

EnterpriseX enforces a strict authoritative-core pattern: **Express (`apps/api`) is the primary business API** and **PostgreSQL (`packages/database`) is the single authoritative system of record**. Python services (`finance-engine` and `business-intelligence`) are stateless, authenticated compute/analytics/AI services that never mutate authoritative ERP tables directly.

```mermaid
flowchart LR
  Web["Next.js Web App<br/>(Port 3080)"] -->|JWT / HttpOnly Cookie + CSRF| API["Express.js ERP API<br/>(Port 4080)"]
  API -->|Prisma + Row Locks + Triggers| PG[("PostgreSQL 16<br/>(Port 5438)")]
  API -->|Queue / Cache| Redis[("Redis 7<br/>(Port 6388)")]
  Worker["Durable Outbox Worker"] -->|Atomic Claim + Retry| PG
  API -->|X-Service-Token| Fin["Python Finance Engine<br/>FastAPI + Decimal (8081)"]
  API -->|X-Service-Token| BI["Python BI / AI / RAG / Agent<br/>FastAPI (8082)"]
  BI -.->|Optional OpenAI-Compatible<br/>Default: Deterministic Mock| LLM["External LLM Provider"]
```

## Key Architectural Guarantees

1. **Tenant Isolation:** Every business entity scopes to `organizationId` with composite unique constraints (`@@unique([organizationId, id])`) and composite foreign keys preventing cross-tenant references.
2. **Exact Monetary Arithmetic:** TypeScript uses `BigInt` scaled minor units (`@enterprisex/shared/money.ts`). Python uses `decimal.Decimal` with `ROUND_HALF_UP`. PostgreSQL uses `DECIMAL(18,2)` and `DECIMAL(18,4)`.
3. **Transactional Integrity:** Multi-step state transitions (Goods Receipt, 3-Way Match, Payment Settlement, Shipment COGS) execute inside PostgreSQL transactions using `SELECT ... FOR UPDATE` row locks.
4. **Durable Async Processing:** Outbox events are persisted in the same transaction as business mutations. A durable background worker polls, claims, executes, retries with backoff, and routes permanent failures to `DEAD_LETTER` status with admin replay support.
5. **Graceful Degradation:** Core ERP operations continue functioning if Redis, the Python services, or external AI providers are disabled or unreachable.
