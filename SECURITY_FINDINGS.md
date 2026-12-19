# EnterpriseX security findings and remediation

The original full npm audit reported 12 affected dependencies, including 2 critical, 6 high and 4 moderate findings. After upgrading Vitest to 5.1.2, Zod to 4.6.7 and Next.js to 16.5.3, and pinning patched transitive resolutions for the Prisma CLI and BullMQ, `npm audit --audit-level=high` reported zero vulnerabilities. The original moderate Vitest mocker, PostCSS and semver findings were included in the remediation. The full audit also ran in the hosted CI. A separate `npm audit --omit=dev` invocation received a registry tree error and is excluded as evidence.

The identical Python requirements for both services initially resolved pytest 8.4.2. pip-audit reported CVE-2025-71176 twice under the same advisory. Both requirements now require pytest 9.0.3 or later within the 9.x line. A fresh pip-audit resolved pytest 9.2.0 and reported zero known vulnerabilities.

## Application controls reviewed

- PostgreSQL enforces journal balance and immutable posted lines. Service transactions use exact arithmetic. Live tests exercise denied closed-period posts, tenant isolation, duplicate invoices and rollback.
- Payment keys are unique per tenant. The payment transaction serializes an identical key before checking available balance, and rejects a key reused with different input. HTTP cache keys bind a replay to the authenticated actor, role, route and payload.
- Encrypted database archives authenticate before restore, and the backup scripts avoid plaintext on disk.
- LLM inputs include only permitted module metrics and role- and department-scoped policy chunks. The external model path excludes requests flagged by the existing input guard. The agent fails closed if its planning service is unavailable. The default model is deterministic mock.
- The read-only evaluator uses a dedicated server-side authentication entry point. Privileged synthetic role passwords and service tokens remain in deployment configuration.

## Open risks

The advisory scans cover resolved dependencies at the time of verification. Container base packages and all application routes require separate review. Resource-level authorization across all normal APIs and all agent operations is incomplete. The current model guard is heuristic, conversation data retention requires a policy, and hosted adversarial evaluation and independent human review remain open. Keep the public deployment limited to synthetic data and sandbox transactions.
