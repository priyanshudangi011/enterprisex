from __future__ import annotations

import os
import pytest
from fastapi.testclient import TestClient

os.environ["REQUIRE_SERVICE_AUTH"] = "false"

from app.engine import (
    calculate_invoice,
    calculate_tax,
    compute_weighted_average_cost,
    export_safe_csv,
    reconcile_three_way,
    sanitize_csv_cell,
    validate_import_csv,
    validate_journal,
)
from app.main import app

client = TestClient(app)


def test_journal_validation_balanced_and_unbalanced():
    ok = validate_journal([
        {"account_code": "1300", "debit": "100.10", "credit": "0.00"},
        {"account_code": "1400", "debit": "0.20", "credit": "0.00"},
        {"account_code": "2000", "debit": "0.00", "credit": "100.30"},
    ])
    assert ok["balanced"] is True
    assert ok["difference"] == "0.00"

    bad = validate_journal([
        {"account_code": "1300", "debit": "100.00", "credit": "0.00"},
        {"account_code": "2000", "debit": "0.00", "credit": "99.99"},
    ])
    assert bad["balanced"] is False
    assert bad["difference"] == "0.01"


def test_tax_and_invoice_exact_rounding():
    tax = calculate_tax("1000.00", "18.00", inclusive=False)
    assert tax["tax_amount"] == "180.00"
    assert tax["gross_amount"] == "1180.00"

    incl = calculate_tax("1180.00", "18.00", inclusive=True)
    assert incl["base_amount"] == "1000.00"
    assert incl["tax_amount"] == "180.00"

    inv = calculate_invoice([
        {"description": "Valve", "quantity": "3", "unit_price": "33.3333", "tax_rate_percent": "18"},
    ])
    assert inv["subtotal"] == "100.00"
    assert inv["tax_total"] == "18.00"
    assert inv["grand_total"] == "118.00"


def test_three_way_reconciliation_modes():
    matched = reconcile_three_way("1000.00", "1000.00", "1000.00", "2.0")
    assert matched["status"] == "MATCHED"
    assert matched["payable_allowed"] is True

    warn = reconcile_three_way("1000.00", "1000.00", "1015.00", "2.0")
    assert warn["status"] == "TOLERANCE_WARNING"
    assert warn["payable_allowed"] is True

    blocked = reconcile_three_way("1000.00", "1000.00", "1100.00", "2.0")
    assert blocked["status"] == "MISMATCH_BLOCKED"
    assert blocked["payable_allowed"] is False


def test_weighted_average_cost_and_oversell_guard():
    res = compute_weighted_average_cost("10", "100.0000", [
        {"type": "RECEIPT", "quantity": "10", "unit_cost": "120.0000"},
        {"type": "ISSUE", "quantity": "5"},
    ])
    assert res["ending_quantity"] == "15.0000"
    assert res["avg_unit_cost"] == "110.0000"
    assert res["total_valuation"] == "1650.00"

    with pytest.raises(ValueError, match="insufficient stock"):
        compute_weighted_average_cost("2", "50", [{"type": "ISSUE", "quantity": "5"}])


def test_csv_import_duplicates_malformed_and_formula_injection():
    sample = (
        "invoice_number,vendor_code,amount,currency,notes\n"
        "INV-1,V1,100.00,INR,ok\n"
        "INV-1,V1,100.00,INR,dup\n"
        "INV-2,V2,abc,INR,bad\n"
        "INV-3,V3,200.00,INR,=SUM(A1:A2)\n"
    )
    report = validate_import_csv(sample)
    assert report["total_rows"] == 4
    assert report["valid_rows"] == 2
    assert report["duplicate_count"] == 1
    assert report["sanitized_rows"][1]["notes"].startswith("'=SUM")
    assert sanitize_csv_cell("+1+1") == "'+1+1"

    exported = export_safe_csv([{"name": "=HYPERLINK(\"http://evil\")", "amt": "10.00"}])
    assert "'=HYPERLINK" in exported


def test_fastapi_endpoints():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    j = client.post("/v1/journal/validate", json={
        "lines": [
            {"account_code": "1000", "debit": "500.00", "credit": "0.00"},
            {"account_code": "3000", "debit": "0.00", "credit": "500.00"},
        ]
    })
    assert j.status_code == 200
    assert j.json()["balanced"] is True
