# EnterpriseX Backup & Restore Verification

## Automated Backup Scripts
- Linux/macOS/CI: `scripts/backup.sh` — creates `pg_dump --clean --if-exists --no-owner --no-privileges`, encrypts with `openssl enc -aes-256-cbc -pbkdf2 -salt` using `BACKUP_ENCRYPTION_KEY`, and deletes the plaintext dump.
- Windows PowerShell: `scripts/backup.ps1` — dumps PostgreSQL from `enterprisex-postgres` and outputs SHA-256 checksum.

## Post-Restore Reconciliation Checklist
After restoring into an isolated verification database, compare before vs. after counts and totals:
1. `Vendor` count (expected: 30 across 2 orgs)
2. `Customer` count (expected: 40 across 2 orgs)
3. `Product` count (expected: 100 across 2 orgs)
4. `InventoryBalance` sum of `quantityOnHand` and `totalValue`
5. `PurchaseOrder` & `SalesOrder` counts and `totalAmount` sums
6. `VendorInvoice` & `CustomerInvoice` open balances
7. `JournalEntry` sum of `totalDebit` == sum of `totalCredit` (must match to `0.00`)
8. Trial Balance & Balance Sheet `balanced === true`
