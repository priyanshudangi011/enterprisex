"""
EnterpriseX Business Intelligence Analytics Engine.
Documents formulas, denominators, reporting periods, and assumptions explicitly.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any


def _d(v: Any) -> Decimal:
    return Decimal(str(v or "0"))


def _q2(v: Decimal) -> str:
    return f"{v.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


def _pct(num: Decimal, den: Decimal) -> str:
    if den == 0:
        return "0.00"
    return f"{(num * Decimal('100') / den).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


def compute_kpi_snapshot(payload: dict[str, Any]) -> dict[str, Any]:
    """Compute consolidated ERP KPIs with explicit formula metadata."""
    revenue = _d(payload.get("revenue"))
    cogs = _d(payload.get("cogs"))
    opex = _d(payload.get("operating_expenses"))
    inventory_value = _d(payload.get("inventory_value"))
    avg_inventory = _d(payload.get("average_inventory") or inventory_value)
    ap_open = _d(payload.get("ap_open"))
    ar_open = _d(payload.get("ar_open"))
    po_total = _d(payload.get("po_total_count"))
    po_completed = _d(payload.get("po_completed_count"))
    budget_allocated = _d(payload.get("budget_allocated"))
    budget_spent = _d(payload.get("budget_spent"))

    gross_profit = revenue - cogs
    net_operating_income = gross_profit - opex
    turnover = (cogs / avg_inventory).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if avg_inventory > 0 else Decimal("0.00")

    return {
        "reporting_period": payload.get("reporting_period", "FY2026"),
        "metrics": {
            "revenue": _q2(revenue),
            "cogs": _q2(cogs),
            "operating_expenses": _q2(opex),
            "gross_profit": _q2(gross_profit),
            "gross_margin_percent": _pct(gross_profit, revenue),
            "net_operating_income": _q2(net_operating_income),
            "net_margin_percent": _pct(net_operating_income, revenue),
            "inventory_value": _q2(inventory_value),
            "inventory_turnover": f"{turnover:.2f}",
            "ap_open": _q2(ap_open),
            "ar_open": _q2(ar_open),
            "po_completion_rate_percent": _pct(po_completed, po_total),
            "budget_utilization_percent": _pct(budget_spent, budget_allocated),
        },
        "formulas": {
            "gross_profit": "revenue - cogs",
            "gross_margin_percent": "(gross_profit / revenue) * 100 (0 when revenue = 0)",
            "net_operating_income": "gross_profit - operating_expenses",
            "inventory_turnover": "cogs / average_inventory (annualized when full year)",
            "po_completion_rate_percent": "(po_completed_count / po_total_count) * 100",
            "budget_utilization_percent": "(budget_spent / budget_allocated) * 100",
        },
        "disclaimer": "Educational analytics computed from synthetic EnterpriseX records.",
    }


def compute_aging_buckets(invoices: list[dict[str, Any]]) -> dict[str, Any]:
    """Bucket AP or AR open invoices into 0-30, 31-60, 61-90, and 90+ days."""
    buckets = {
        "current_0_30": Decimal("0.00"),
        "days_31_60": Decimal("0.00"),
        "days_61_90": Decimal("0.00"),
        "days_90_plus": Decimal("0.00"),
    }
    for inv in invoices:
        balance = _d(inv.get("total_amount")) - _d(inv.get("paid_amount")) - _d(inv.get("credited_amount"))
        if balance <= 0:
            continue
        days_overdue = int(inv.get("days_overdue", 0))
        if days_overdue <= 30:
            buckets["current_0_30"] += balance
        elif days_overdue <= 60:
            buckets["days_31_60"] += balance
        elif days_overdue <= 90:
            buckets["days_61_90"] += balance
        else:
            buckets["days_90_plus"] += balance

    total = sum(buckets.values(), Decimal("0.00"))
    return {
        "buckets": {k: _q2(v) for k, v in buckets.items()},
        "total_open": _q2(total),
    }


def compute_supplier_scorecard(suppliers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Rank suppliers deterministically: 40% on-time delivery, 30% rating, 30% match accuracy."""
    ranked: list[dict[str, Any]] = []
    for s in suppliers:
        otd = _d(s.get("on_time_delivery", 90))
        rating_pct = (_d(s.get("rating", 4.0)) / Decimal("5")) * Decimal("100")
        match_acc = _d(s.get("match_accuracy", 95))
        score = (otd * Decimal("0.4")) + (rating_pct * Decimal("0.3")) + (match_acc * Decimal("0.3"))
        ranked.append({
            "vendor_id": s.get("id"),
            "name": s.get("name"),
            "on_time_delivery": _q2(otd),
            "rating": _q2(_d(s.get("rating", 4.0))),
            "match_accuracy": _q2(match_acc),
            "composite_score": _q2(score),
            "spend": _q2(_d(s.get("spend", 0))),
        })
    ranked.sort(key=lambda x: Decimal(x["composite_score"]), reverse=True)
    return ranked
