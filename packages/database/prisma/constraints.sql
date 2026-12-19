-- EnterpriseX Database-Level Integrity Constraints & Triggers
-- Applied idempotently after Prisma schema migration.

-- 1. Inventory balance non-negative & anti-oversell constraints
DO $$ BEGIN
  ALTER TABLE "InventoryBalance"
    ADD CONSTRAINT chk_inv_qty_non_negative CHECK ("quantityOnHand" >= 0 AND "quantityReserved" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "InventoryBalance"
    ADD CONSTRAINT chk_inv_reserved_lte_onhand CHECK ("quantityReserved" <= "quantityOnHand");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "InventoryBalance"
    ADD CONSTRAINT chk_inv_cost_non_negative CHECK ("avgUnitCost" >= 0 AND "totalValue" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Double-entry journal line & header constraints
DO $$ BEGIN
  ALTER TABLE "JournalLine"
    ADD CONSTRAINT chk_jl_non_negative CHECK ("debit" >= 0 AND "credit" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "JournalLine"
    ADD CONSTRAINT chk_jl_xor_debit_credit CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "JournalEntry"
    ADD CONSTRAINT chk_je_posted_balanced CHECK (
      "status" <> 'POSTED' OR ("totalDebit" = "totalCredit" AND "totalDebit" > 0)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Monetary amount sanity constraints
DO $$ BEGIN
  ALTER TABLE "Payment"
    ADD CONSTRAINT chk_payment_positive CHECK ("amount" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "VendorInvoice"
    ADD CONSTRAINT chk_vi_amounts_valid CHECK ("totalAmount" >= 0 AND "paidAmount" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "CustomerInvoice"
    ADD CONSTRAINT chk_ci_amounts_valid CHECK ("totalAmount" >= 0 AND "paidAmount" >= 0 AND "creditedAmount" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4. Immutability trigger for POSTED journal entries
CREATE OR REPLACE FUNCTION prevent_posted_journal_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'Cannot delete a % journal entry (%). Use an authorized reversal entry.', OLD."status", OLD."number";
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" = 'POSTED' THEN
    -- Only allow transitioning status to REVERSED; no monetary or description changes
    IF NEW."status" = 'REVERSED'
       AND NEW."totalDebit" = OLD."totalDebit"
       AND NEW."totalCredit" = OLD."totalCredit"
       AND NEW."periodId" = OLD."periodId"
       AND NEW."description" = OLD."description" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Posted journal entry (%) is immutable. Create a reversal entry instead.', OLD."number";
  END IF;

  IF OLD."status" = 'REVERSED' THEN
    RAISE EXCEPTION 'Reversed journal entry (%) is immutable.', OLD."number";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_entry_immutable ON "JournalEntry";
CREATE TRIGGER trg_journal_entry_immutable
  BEFORE UPDATE OR DELETE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION prevent_posted_journal_mutation();

-- 5. Immutability trigger for lines belonging to POSTED journal entries
CREATE OR REPLACE FUNCTION prevent_posted_journal_line_mutation()
RETURNS TRIGGER AS $$
DECLARE
  parent_status "JournalStatus";
BEGIN
  SELECT "status" INTO parent_status
  FROM "JournalEntry"
  WHERE "id" = COALESCE(OLD."journalEntryId", NEW."journalEntryId");

  IF parent_status IN ('POSTED', 'REVERSED') THEN
    RAISE EXCEPTION 'Cannot modify lines of a % journal entry.', parent_status;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_line_immutable ON "JournalLine";
CREATE TRIGGER trg_journal_line_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON "JournalLine"
  FOR EACH ROW EXECUTE FUNCTION prevent_posted_journal_line_mutation();

-- 6. Closed financial period posting guard
CREATE OR REPLACE FUNCTION prevent_closed_period_posting()
RETURNS TRIGGER AS $$
DECLARE
  p_status "PeriodStatus";
  p_code TEXT;
BEGIN
  IF NEW."status" = 'POSTED' THEN
    SELECT "status", "code" INTO p_status, p_code
    FROM "FinancialPeriod"
    WHERE "id" = NEW."periodId";

    IF p_status = 'CLOSED' THEN
      RAISE EXCEPTION 'Cannot post journal entry (%) into closed financial period (%).', NEW."number", p_code;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_closed_period ON "JournalEntry";
CREATE TRIGGER trg_journal_closed_period
  BEFORE INSERT OR UPDATE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION prevent_closed_period_posting();

-- 7. Useful performance indexes for reporting & search
CREATE INDEX IF NOT EXISTS idx_audit_action_created ON "AuditLog" ("organizationId", "action", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_po_org_created ON "PurchaseOrder" ("organizationId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_so_org_created ON "SalesOrder" ("organizationId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS idx_movement_org_created ON "StockMovement" ("organizationId", "createdAt" DESC);
