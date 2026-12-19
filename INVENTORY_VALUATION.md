# EnterpriseX Inventory Valuation Method

EnterpriseX uses **Weighted-Average Cost (WAC)** valuation consistently across TypeScript (`@enterprisex/shared/money.ts`), PostgreSQL (`InventoryBalance` + `InventoryValuationLayer`), and Python (`services/finance-engine/app/engine.py`).

## Formula

$$\text{New Avg Unit Cost} = \frac{(\text{Existing Qty} \times \text{Existing Avg Cost}) + (\text{Receipt Qty} \times \text{Receipt Unit Cost})}{\text{Existing Qty} + \text{Receipt Qty}}$$

- Unit costs and quantities use 4 decimal places (`Decimal(18,4)`).
- Total inventory value and COGS round half-up to 2 decimal places (`Decimal(18,2)`).
- Outbound issues (shipments, transfers out) reduce quantity at the **current weighted-average unit cost** without changing the unit cost.

## Anti-Oversell Protection
1. `InventoryBalance` rows are locked with `SELECT ... FOR UPDATE` inside transactions during stock reservation, shipment, and warehouse transfer.
2. PostgreSQL `CHECK` constraint `chk_inv_reserved_lte_onhand` enforces `quantityReserved <= quantityOnHand` at all times.
3. PostgreSQL `CHECK` constraint `chk_inv_qty_non_negative` guarantees quantities never become negative.
4. Expired reservations are automatically released by the durable background worker (`apps/api/src/worker.ts`).
