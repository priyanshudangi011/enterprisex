from __future__ import annotations

import hmac
import os
import time
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Response
from pydantic import BaseModel, Field

from app.engine import (
    calculate_invoice,
    calculate_tax,
    compute_weighted_average_cost,
    export_safe_csv,
    reconcile_three_way,
    validate_import_csv,
    validate_journal,
)

SERVICE_TOKEN = os.getenv("SERVICE_AUTH_SECRET", "change_me_internal_service_secret_min_32_chars_0004")
REQUIRE_AUTH = os.getenv("REQUIRE_SERVICE_AUTH", "true").lower() == "true"

app = FastAPI(
    title="EnterpriseX Finance Processing Engine",
    version="1.0.0",
    description="Deterministic Decimal-based financial validation, tax, reconciliation, WAC valuation & safe CSV/JSON exports. Educational only.",
)

METRICS = {"requests_total": 0, "journal_validations": 0, "reconciliations": 0, "started_at": time.time()}


def verify_service_token(x_service_token: str | None = Header(default=None)) -> None:
    if not REQUIRE_AUTH:
        return
    if not x_service_token or not hmac.compare_digest(x_service_token, SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Invalid or missing service-to-service authentication token.")


class JournalValidationRequest(BaseModel):
    lines: list[dict[str, Any]] = Field(..., min_length=1)


class TaxRequest(BaseModel):
    amount: str
    rate_percent: str = "18.00"
    inclusive: bool = False


class InvoiceCalcRequest(BaseModel):
    lines: list[dict[str, Any]] = Field(..., min_length=1)


class ReconcileRequest(BaseModel):
    po_total: str
    gr_total: str
    invoice_total: str
    tolerance_percent: str = "2.0"


class WacRequest(BaseModel):
    existing_qty: str = "0"
    existing_avg_cost: str = "0"
    movements: list[dict[str, Any]] = Field(default_factory=list)


class CsvImportRequest(BaseModel):
    csv_content: str
    unique_key: str = "invoice_number"
    required_columns: list[str] | None = None


class CsvExportRequest(BaseModel):
    rows: list[dict[str, Any]]
    columns: list[str] | None = None


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "finance-engine", "decimal_mode": "exact", "disclaimer": "Educational ERP engine"}


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ready"}


@app.get("/metrics")
def metrics() -> dict[str, Any]:
    return {
        **METRICS,
        "uptime_seconds": round(time.time() - METRICS["started_at"], 2),
    }


@app.post("/v1/journal/validate", dependencies=[Depends(verify_service_token)])
def api_validate_journal(req: JournalValidationRequest) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    METRICS["journal_validations"] += 1
    return validate_journal(req.lines)


@app.post("/v1/tax/calculate", dependencies=[Depends(verify_service_token)])
def api_calculate_tax(req: TaxRequest) -> dict[str, str]:
    METRICS["requests_total"] += 1
    try:
        return calculate_tax(req.amount, req.rate_percent, req.inclusive)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/invoice/calculate", dependencies=[Depends(verify_service_token)])
def api_calculate_invoice(req: InvoiceCalcRequest) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    try:
        return calculate_invoice(req.lines)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/reconcile/three-way", dependencies=[Depends(verify_service_token)])
def api_reconcile(req: ReconcileRequest) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    METRICS["reconciliations"] += 1
    try:
        return reconcile_three_way(req.po_total, req.gr_total, req.invoice_total, req.tolerance_percent)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/inventory/wac", dependencies=[Depends(verify_service_token)])
def api_wac(req: WacRequest) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    try:
        return compute_weighted_average_cost(req.existing_qty, req.existing_avg_cost, req.movements)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/import/validate", dependencies=[Depends(verify_service_token)])
def api_validate_import(req: CsvImportRequest) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    return validate_import_csv(req.csv_content, req.required_columns, req.unique_key)


@app.post("/v1/export/csv", dependencies=[Depends(verify_service_token)])
def api_export_csv(req: CsvExportRequest) -> Response:
    METRICS["requests_total"] += 1
    csv_text = export_safe_csv(req.rows, req.columns)
    return Response(content=csv_text, media_type="text/csv; charset=utf-8")
