"""
EnterpriseX Deterministic Python Finance Engine.

Uses Python's exact `decimal.Decimal` with explicit ROUND_HALF_UP rounding.
Never uses binary floating-point arithmetic for authoritative financial results.
Notice: Educational ERP engine — NOT certified accounting or tax software.
"""

from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from typing import Any

MONEY_QUANT = Decimal("0.01")
UNIT_QUANT = Decimal("0.0001")
PERCENT_QUANT = Decimal("0.0001")
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def to_decimal(value: Any, field_name: str = "value") -> Decimal:
    """Safely parse any scalar into an exact Decimal."""
    if isinstance(value, Decimal):
        return value
    if isinstance(value, bool):
        raise ValueError(f"{field_name} cannot be boolean")
    if isinstance(value, float):
        # Convert through repr/str carefully, preferring string inputs
        return Decimal(str(value))
    try:
        parsed = Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid decimal for {field_name}: {value!r}") from exc
    if parsed.is_nan() or parsed.is_infinite():
        raise ValueError(f"Non-finite decimal for {field_name}: {value!r}")
    return parsed


def quant_money(value: Decimal) -> Decimal:
    return value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def quant_unit(value: Decimal) -> Decimal:
    return value.quantize(UNIT_QUANT, rounding=ROUND_HALF_UP)


def sanitize_csv_cell(value: Any) -> str:
    """Prevent CSV formula injection (OWASP CSV Injection Mitigation)."""
    text = "" if value is None else str(value)
    if text and text[0] in FORMULA_PREFIXES:
        return "'" + text
    return text


def validate_journal(lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Validate double-entry journal lines for balance and XOR debit/credit."""
    if len(lines) < 2:
        return {
            "balanced": False,
            "valid": False,
            "total_debit": "0.00",
            "total_credit": "0.00",
            "difference": "0.00",
            "errors": ["Journal entry must contain at least 2 lines."],
        }

    total_debit = Decimal("0.00")
    total_credit = Decimal("0.00")
    errors: list[str] = []

    with localcontext() as ctx:
        ctx.prec = 28
        for idx, line in enumerate(lines, start=1):
            account = str(line.get("account_code") or line.get("account_id") or "").strip()
            if not account:
                errors.append(f"Line {idx}: missing account identifier.")
            try:
                debit = quant_money(to_decimal(line.get("debit", "0"), f"line[{idx}].debit"))
                credit = quant_money(to_decimal(line.get("credit", "0"), f"line[{idx}].credit"))
            except ValueError as exc:
                errors.append(f"Line {idx}: {exc}")
                continue

            if debit < 0 or credit < 0:
                errors.append(f"Line {idx}: debit and credit must be non-negative.")
            if (debit > 0 and credit > 0) or (debit == 0 and credit == 0):
                errors.append(f"Line {idx}: must specify either positive debit or positive credit, not both/neither.")

            total_debit += debit
            total_credit += credit

    diff = quant_money(total_debit - total_credit)
    balanced = diff == Decimal("0.00") and total_debit > Decimal("0.00")
    if not balanced and not errors:
        errors.append(f"Unbalanced journal: debit ({total_debit:.2f}) != credit ({total_credit:.2f}), diff={diff:.2f}")

    return {
        "balanced": balanced,
        "valid": balanced and len(errors) == 0,
        "total_debit": f"{quant_money(total_debit):.2f}",
        "total_credit": f"{quant_money(total_credit):.2f}",
        "difference": f"{diff:.2f}",
        "errors": errors,
        "rounding_mode": "ROUND_HALF_UP",
        "disclaimer": "Educational calculation only — not certified accounting or tax software.",
    }


def calculate_tax(amount: Any, rate_percent: Any, inclusive: bool = False) -> dict[str, str]:
    """Educational configurable GST/tax calculator using Decimal."""
    amt = quant_money(to_decimal(amount, "amount"))
    rate = to_decimal(rate_percent, "rate_percent")
    if amt < 0 or rate < 0:
        raise ValueError("Amount and tax rate must be non-negative.")

    divisor = Decimal("100")
    with localcontext() as ctx:
        ctx.prec = 28
        if inclusive and rate > 0:
            base = quant_money(amt * divisor / (divisor + rate))
            tax = quant_money(amt - base)
            gross = amt
        else:
            base = amt
            tax = quant_money(amt * rate / divisor)
            gross = quant_money(base + tax)

    return {
        "base_amount": f"{base:.2f}",
        "rate_percent": f"{rate.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP):.2f}",
        "tax_amount": f"{tax:.2f}",
        "gross_amount": f"{gross:.2f}",
        "inclusive": str(inclusive).lower(),
        "rounding_mode": "ROUND_HALF_UP",
    }


def calculate_invoice(lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute exact subtotal, tax total, grand total and per-line totals."""
    subtotal = Decimal("0.00")
    tax_total = Decimal("0.00")
    computed_lines: list[dict[str, str]] = []

    with localcontext() as ctx:
        ctx.prec = 28
        for idx, line in enumerate(lines, start=1):
            qty = quant_unit(to_decimal(line.get("quantity", "0"), f"line[{idx}].quantity"))
            price = quant_unit(to_decimal(line.get("unit_price", "0"), f"line[{idx}].unit_price"))
            rate = to_decimal(line.get("tax_rate_percent", "18"), f"line[{idx}].tax_rate_percent")
            if qty <= 0 or price < 0 or rate < 0:
                raise ValueError(f"Line {idx}: quantity must be > 0, price and tax >= 0.")

            line_sub = quant_money(qty * price)
            line_tax = quant_money(line_sub * rate / Decimal("100"))
            line_gross = quant_money(line_sub + line_tax)
            subtotal += line_sub
            tax_total += line_tax
            computed_lines.append({
                "description": str(line.get("description", f"Line {idx}")),
                "quantity": f"{qty:.4f}",
                "unit_price": f"{price:.4f}",
                "line_subtotal": f"{line_sub:.2f}",
                "tax_rate_percent": f"{quant_money(rate):.2f}",
                "line_tax": f"{line_tax:.2f}",
                "line_total": f"{line_gross:.2f}",
            })

    grand = quant_money(subtotal + tax_total)
    return {
        "subtotal": f"{quant_money(subtotal):.2f}",
        "tax_total": f"{quant_money(tax_total):.2f}",
        "grand_total": f"{grand:.2f}",
        "lines": computed_lines,
        "rounding_mode": "ROUND_HALF_UP",
    }


def reconcile_three_way(
    po_total: Any,
    gr_total: Any,
    invoice_total: Any,
    tolerance_percent: Any = "2.0",
) -> dict[str, Any]:
    """Perform deterministic 3-way match (PO vs Goods Receipt vs Vendor Invoice)."""
    po = quant_money(to_decimal(po_total, "po_total"))
    gr = quant_money(to_decimal(gr_total, "gr_total"))
    inv = quant_money(to_decimal(invoice_total, "invoice_total"))
    tol = to_decimal(tolerance_percent, "tolerance_percent")

    discrepancies: list[str] = []
    # Compare invoice against PO and GR
    base = gr if gr > 0 else po
    variance = quant_money(inv - base)
    abs_var = abs(variance)
    variance_pct = (
        (abs_var * Decimal("100") / base).quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP)
        if base > 0
        else Decimal("100.0000")
    )

    po_var = quant_money(inv - po)
    if po_var != Decimal("0.00"):
        discrepancies.append(f"Invoice vs PO variance: {po_var:.2f}")
    if quant_money(inv - gr) != Decimal("0.00"):
        discrepancies.append(f"Invoice vs Goods Receipt variance: {quant_money(inv - gr):.2f}")

    if abs_var == Decimal("0.00") and po_var == Decimal("0.00"):
        status = "MATCHED"
    elif variance_pct <= tol:
        status = "TOLERANCE_WARNING"
    else:
        status = "MISMATCH_BLOCKED"

    return {
        "status": status,
        "po_total": f"{po:.2f}",
        "gr_total": f"{gr:.2f}",
        "invoice_total": f"{inv:.2f}",
        "variance_amount": f"{variance:.2f}",
        "variance_percent": f"{variance_pct:.4f}",
        "tolerance_percent": f"{quant_money(tol):.2f}",
        "discrepancies": discrepancies,
        "payable_allowed": status in ("MATCHED", "TOLERANCE_WARNING"),
    }


def compute_weighted_average_cost(
    existing_qty: Any,
    existing_avg_cost: Any,
    movements: list[dict[str, Any]],
) -> dict[str, Any]:
    """Compute Weighted-Average Cost (WAC) across sequential receipts and issues."""
    qty = quant_unit(to_decimal(existing_qty, "existing_qty"))
    avg = quant_unit(to_decimal(existing_avg_cost, "existing_avg_cost"))
    history: list[dict[str, str]] = []

    with localcontext() as ctx:
        ctx.prec = 28
        for idx, mv in enumerate(movements, start=1):
            mv_type = str(mv.get("type", "RECEIPT")).upper()
            mv_qty = quant_unit(to_decimal(mv.get("quantity", "0"), f"movement[{idx}].quantity"))
            if mv_qty <= 0:
                raise ValueError(f"Movement {idx}: quantity must be > 0.")

            if mv_type in ("RECEIPT", "RETURN_IN", "ADJUSTMENT_IN", "TRANSFER_IN"):
                mv_cost = quant_unit(to_decimal(mv.get("unit_cost", "0"), f"movement[{idx}].unit_cost"))
                new_qty = qty + mv_qty
                total_val = (qty * avg) + (mv_qty * mv_cost)
                avg = quant_unit(total_val / new_qty)
                qty = new_qty
                cogs_or_val = quant_money(mv_qty * mv_cost)
            elif mv_type in ("ISSUE", "SHIPMENT_ISSUE", "ADJUSTMENT_OUT", "TRANSFER_OUT"):
                if mv_qty > qty:
                    raise ValueError(f"Movement {idx}: insufficient stock ({qty} < {mv_qty}).")
                cogs_or_val = quant_money(mv_qty * avg)
                qty = qty - mv_qty
            else:
                raise ValueError(f"Movement {idx}: unsupported type {mv_type!r}")

            history.append({
                "type": mv_type,
                "quantity": f"{mv_qty:.4f}",
                "balance_qty": f"{qty:.4f}",
                "avg_unit_cost": f"{avg:.4f}",
                "movement_value": f"{cogs_or_val:.2f}",
                "total_value": f"{quant_money(qty * avg):.2f}",
            })

    return {
        "method": "WEIGHTED_AVERAGE_COST",
        "ending_quantity": f"{qty:.4f}",
        "avg_unit_cost": f"{avg:.4f}",
        "total_valuation": f"{quant_money(qty * avg):.2f}",
        "history": history,
    }


def validate_import_csv(csv_text: str, required_columns: list[str] | None = None, unique_key: str = "invoice_number") -> dict[str, Any]:
    """Validate financial CSV imports: required columns, decimals, duplicates, malformed rows."""
    req = required_columns or ["invoice_number", "vendor_code", "amount", "currency"]
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    fieldnames = reader.fieldnames or []
    missing_cols = [c for c in req if c not in fieldnames]
    if missing_cols:
        return {
            "valid": False,
            "total_rows": 0,
            "valid_rows": 0,
            "duplicate_count": 0,
            "errors": [{"row": 0, "error": f"Missing required columns: {', '.join(missing_cols)}"}],
            "sanitized_rows": [],
        }

    seen_keys: set[str] = set()
    valid_rows: list[dict[str, str]] = []
    errors: list[dict[str, Any]] = []
    duplicates = 0
    total = 0

    for row_num, row in enumerate(reader, start=2):
        total += 1
        row_errors: list[str] = []
        key_val = (row.get(unique_key) or "").strip()
        if not key_val:
            row_errors.append(f"Missing {unique_key}")
        elif key_val in seen_keys:
            duplicates += 1
            row_errors.append(f"Duplicate {unique_key}: {key_val}")
        else:
            seen_keys.add(key_val)

        if "amount" in row:
            try:
                amt = quant_money(to_decimal(row.get("amount"), "amount"))
                if amt < 0:
                    row_errors.append("Negative amount not allowed")
            except ValueError as exc:
                row_errors.append(str(exc))

        if row_errors:
            errors.append({"row": row_num, "key": key_val, "error": "; ".join(row_errors)})
        else:
            valid_rows.append({k: sanitize_csv_cell(v) for k, v in row.items() if k is not None})

    return {
        "valid": len(errors) == 0,
        "total_rows": total,
        "valid_rows": len(valid_rows),
        "duplicate_count": duplicates,
        "errors": errors,
        "sanitized_rows": valid_rows,
    }


def export_safe_csv(rows: list[dict[str, Any]], columns: list[str] | None = None) -> str:
    """Export rows to CSV with OWASP formula-injection protection."""
    if not rows:
        return ""
    cols = columns or list(rows[0].keys())
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({col: sanitize_csv_cell(row.get(col, "")) for col in cols})
    return buf.getvalue()
