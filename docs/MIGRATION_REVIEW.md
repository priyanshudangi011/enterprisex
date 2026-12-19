# EnterpriseX migration review

On a new PostgreSQL database, run `npm run db:migrate` then `npm run db:seed` for synthetic data. Migration `202612190001_initial` creates the relational schema. Migration `202612190002_integrity` adds the CHECK constraints and triggers. CI deploys migrations twice to prove the second run has no pending work.

For an existing database created with Prisma schema push:

1. Take an authenticated encrypted backup, restore it into an isolated copy, and reconcile its contents.
2. Compare that schema to the initial migration and independently verify the CHECK constraints and triggers against the integrity migration.
3. Once verified, mark the baseline applied on the copy with `npm exec --workspace=@enterprisex/database -- prisma migrate resolve --applied 202612190001_initial`. Mark the integrity migration applied only if its full contents are present and verified. Otherwise apply it with `npm run db:migrate` on that copy.
4. Run the integration suite before requesting an independent review of equivalent changes to the original database.

Create new forward migrations for changes to applied SQL. Review tenant keys, decimal precision, protected ledger history, effects on existing rows and rollback.
