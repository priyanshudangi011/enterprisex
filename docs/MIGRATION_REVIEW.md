# Database Migration Review Guide

All changes to `packages/database/prisma/schema.prisma` or `packages/database/prisma/constraints.sql` require review under these rules:

1. **Tenant Safety:** Every new tenant-owned model must include `organizationId` with appropriate indexes and composite unique keys.
2. **Monetary Precision:** Use `@db.Decimal(18, 2)` for currency amounts and `@db.Decimal(18, 4)` for quantities/unit costs — never `Float`.
3. **Immutability Preservation:** Do not drop or weaken `trg_journal_entry_immutable`, `trg_journal_line_immutable`, `trg_journal_closed_period`, or `chk_inv_reserved_lte_onhand`.
4. **Zero-Downtime Preference:** Add nullable columns first, backfill idempotently, then enforce `NOT NULL`.
5. **Seed Idempotency:** Seed updates must use `upsert` and must never overwrite existing production password hashes or configuration.
