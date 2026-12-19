# EnterpriseX Security Findings & Remediation Log

## Scope
Initial automated and architectural security review of EnterpriseX before public deployment.

| ID | Category | Finding / Risk | Severity | Status | Notes |
|---|---|---|---|---|---|
| SEC-01 | Monetary Arithmetic | Binary floats risk penny drift in ERP ledgers | High | Mitigated | Replaced with `BigInt` (TS), `Decimal` (Python), `DECIMAL(18,2)` (PostgreSQL) |
| SEC-02 | CSV Export | Formula injection (`=CMD`, `+`, `-`, `@`) | Medium | Mitigated | `sanitizeCsvCell` / `sanitize_csv_cell` neutralize leading formula chars |
| SEC-03 | AI Rendering | XSS via rendered Markdown from AI/RAG | High | Mitigated | Pure React `SafeMarkdown` component (no `dangerouslySetInnerHTML`) |
| SEC-04 | Auth Sessions | Stolen refresh token replay | High | Mitigated | SHA-256 hashed tokens + reuse detection revoking full family & session |
| SEC-05 | Cross-Tenant RAG | Retrieval leaking another org or revoked doc | Critical | Mitigated | Pre-retrieval auth filter verified by `test_rag_cross_tenant_revocation_and_prompt_injection` |
| SEC-06 | Agentic Safety | Autonomous approval / SQL injection via agent | Critical | Mitigated | 7-tool MCP allowlist + HITL pause verified by `test_golden_eval_dataset` |
| SEC-07 | Dependency Audit | `npm audit --audit-level=high`: 12 advisories (4 moderate, 6 high, 2 critical) in `vitest/tinypool`, `next/postcss`, `prisma/@prisma/config`, `effect`, `deepmerge-ts`, `zod`, `bullmq/semver` | High (Dev/Transitive) | Logged / Remediation Planned | Major-version upgrades (`next@16`, `vitest@5`, `zod@4`) deferred to a dedicated migration PR after baseline submission to prevent breaking changes |
| SEC-08 | Default Dev Secrets | `.env.example` uses placeholder secrets | High (in prod) | Documented | Must replace with CSPRNG secrets (`openssl rand -hex 32`) prior to cloud deploy |
