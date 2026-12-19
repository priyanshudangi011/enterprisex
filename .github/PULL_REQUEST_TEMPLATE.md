## Summary
<!-- Describe the change and link the related assessment / issue -->

## Assessment Coverage
- [ ] Assessment # (specify):

## Type of Change
- [ ] Feature
- [ ] Bug fix
- [ ] Database migration (review `docs/MIGRATION_REVIEW.md`)
- [ ] AI prompt / agent version change (golden evals attached)
- [ ] Security / dependency update
- [ ] Documentation / tests

## Safety & Governance Checklist
- [ ] No real secrets, credentials, or PII committed
- [ ] No cross-tenant query leaks (tenant `organizationId` enforced)
- [ ] Monetary values use exact Decimal / minor units (no binary float)
- [ ] Posted journals remain immutable; corrections use reversals
- [ ] Consequential actions enforce approval limits & separation of duties
- [ ] AI changes keep deterministic fallback & zero unauthorized tool execution
- [ ] Lint, typecheck, unit, and relevant integration tests pass

## Test Evidence
<!-- Paste actual command outputs and counts. Never fabricate results. -->
