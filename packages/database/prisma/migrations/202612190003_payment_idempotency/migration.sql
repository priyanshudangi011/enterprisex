BEGIN;
ALTER TABLE "Payment" ADD COLUMN "idempotencyFingerprint" VARCHAR(64);
CREATE UNIQUE INDEX "Payment_organizationId_idempotencyKey_key" ON "Payment"("organizationId", "idempotencyKey");
DROP INDEX "Payment_idempotencyKey_key";
COMMIT;
