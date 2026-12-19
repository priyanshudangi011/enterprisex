# Order-to-Cash (O2C) Workflow

Workflow: **Sales Quotation → Sales Order → Row-Locked Stock Reservation → Shipment & Fulfillment (COGS Journal) → Customer Invoice (Revenue + GST Journal) → Credit Note / Return → Inbound Sandbox Payment (AR Settlement)**.

## Controls
- **Anti-Oversell Row Locks:** `reserveStockForSalesOrder` locks `InventoryBalance` rows with `FOR UPDATE` and verifies `quantityOnHand - quantityReserved >= needed`.
- **Reservation Expiry:** Active reservations carry a TTL (`expiresAt`, default 24h) and are reclaimed cleanly by `apps/api/src/worker.ts`.
- **Partial Fulfillment:** Supported per line item (`shippedQuantity <= quantity`). Order transitions `APPROVED -> PARTIAL -> COMPLETED`.
- **Consistent Revenue & COGS:** Shipment posts `Dr 5000 COGS / Cr 1300 Inventory`; Customer Invoice posts `Dr 1200 AR / Cr 4000 Revenue + Cr 2200 Output GST`.
- **Credit Notes:** Reduce open AR balance (`creditedAmount`) and post `Dr 4100 Sales Returns / Cr 1200 AR`.
