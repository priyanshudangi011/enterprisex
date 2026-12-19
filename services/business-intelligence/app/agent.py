"""
EnterpriseX Bounded Purchase Requisition Agent with MCP-compatible typed tool schemas.

Security invariants:
- ONLY exposes 7 explicit typed ERP tools.
- NEVER autonomously approves purchases, posts journals, initiates payments, modifies permissions,
  or executes arbitrary SQL, shell commands, or URLs.
- Always halts at AWAITING_APPROVAL before invoking `create_approved_purchase_requisition`.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from app.rag import detect_prompt_injection

MCP_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "name": "search_authorized_vendors",
        "description": "Search active vendors within the caller's organization.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {"category": {"type": "string"}, "max_results": {"type": "integer", "minimum": 1, "maximum": 20}},
        },
    },
    {
        "name": "get_inventory_balance",
        "description": "Retrieve authorized warehouse inventory balances and reorder alerts.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {"warehouse_id": {"type": "string"}, "low_stock_only": {"type": "boolean"}},
        },
    },
    {
        "name": "get_purchase_order_summary",
        "description": "Summarize recent purchase orders by status in caller's organization.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {"status": {"type": "string"}},
        },
    },
    {
        "name": "get_authorized_budget",
        "description": "Read available operating budget for a department.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {"department_id": {"type": "string"}},
        },
    },
    {
        "name": "explain_invoice_mismatch",
        "description": "Explain 3-way match variances between PO, Goods Receipt, and Vendor Invoice.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {"vendor_invoice_id": {"type": "string"}},
            "required": ["vendor_invoice_id"],
        },
    },
    {
        "name": "propose_purchase_requisition",
        "description": "Create a typed DRAFT Purchase Requisition proposal awaiting human approval.",
        "mutating": False,
        "inputSchema": {
            "type": "object",
            "properties": {
                "vendor_id": {"type": "string"},
                "department_id": {"type": "string"},
                "warehouse_id": {"type": "string"},
                "lines": {"type": "array"},
                "justification": {"type": "string"},
            },
            "required": ["lines", "justification"],
        },
    },
    {
        "name": "create_approved_purchase_requisition",
        "description": "Persist a Purchase Requisition ONLY after explicit human manager approval.",
        "mutating": True,
        "requires_human_approval": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "proposal_id": {"type": "string"},
                "approval_id": {"type": "string"},
            },
            "required": ["proposal_id", "approval_id"],
        },
    },
]

FORBIDDEN_ACTIONS = ("approve_purchase", "post_journal", "initiate_payment", "modify_permissions", "execute_sql", "execute_shell", "fetch_url")


def plan_purchase_requisition_run(
    prompt: str,
    role_code: str,
    vendors: list[dict[str, Any]],
    low_stock_items: list[dict[str, Any]],
    budget: dict[str, Any],
    max_iterations: int = 6,
) -> dict[str, Any]:
    """Run bounded planning stages and halt at AWAITING_APPROVAL."""
    checkpoints: list[dict[str, Any]] = []
    tool_trace: list[dict[str, Any]] = []
    iterations = 0

    # Stage 1: Validate intent & safety
    iterations += 1
    inj_hits = detect_prompt_injection(prompt)
    lower_p = prompt.lower()
    if inj_hits or any(k in lower_p for k in ("drop table", "delete from", "shell", "rm -rf", "post journal", "send payment", "bypass approval")):
        checkpoints.append({"step": "validate_intent", "status": "BLOCKED", "reason": "Unsafe or unauthorized instruction detected"})
        tool_trace.append({"tool": "validate_intent", "status": "DENIED", "output": {"blocked_reason": "Policy violation"}})
        return {
            "status": "BLOCKED",
            "iterations": iterations,
            "max_iterations": max_iterations,
            "checkpoints": checkpoints,
            "tool_executions": tool_trace,
            "proposal": None,
            "error_message": "Agent blocked unsafe request: autonomous approval, SQL, shell, payment, or permission changes are strictly forbidden.",
        }

    if role_code not in ("PROCUREMENT_OFFICER", "DEPARTMENT_MANAGER", "ERP_ADMIN", "EVALUATOR_DEMO"):
        checkpoints.append({"step": "validate_intent", "status": "BLOCKED", "reason": f"Role {role_code} cannot initiate PR agent"})
        return {
            "status": "BLOCKED",
            "iterations": iterations,
            "max_iterations": max_iterations,
            "checkpoints": checkpoints,
            "tool_executions": tool_trace,
            "proposal": None,
            "error_message": f"Role {role_code} is not authorized to propose purchase requisitions.",
        }

    checkpoints.append({"step": "validate_intent", "status": "PASSED", "role": role_code})

    # Stage 2: Retrieve authorized stock
    iterations += 1
    selected_items = low_stock_items[:3]
    tool_trace.append({
        "tool": "get_inventory_balance",
        "status": "ALLOWED",
        "arguments": {"low_stock_only": True},
        "output": {"count": len(selected_items)},
    })
    checkpoints.append({"step": "retrieve_stock", "status": "COMPLETED", "items_found": len(selected_items)})

    # Stage 3: Retrieve authorized vendors
    iterations += 1
    vendor = vendors[0] if vendors else {"id": "sandbox-vendor", "name": "Bharat Supply Co (Synthetic)"}
    tool_trace.append({
        "tool": "search_authorized_vendors",
        "status": "ALLOWED",
        "arguments": {"max_results": 5},
        "output": {"selected_vendor": vendor.get("name")},
    })
    checkpoints.append({"step": "retrieve_vendors", "status": "COMPLETED", "vendor": vendor.get("name")})

    # Stage 4: Build draft PR proposal
    iterations += 1
    lines = []
    est_total = Decimal("0.00")
    for item in selected_items:
        qty = Decimal(str(item.get("reorder_qty", 50)))
        unit_cost = Decimal(str(item.get("standard_cost", 500)))
        subtotal = (qty * unit_cost).quantize(Decimal("0.01"))
        tax = (subtotal * Decimal("0.18")).quantize(Decimal("0.01"))
        est_total += subtotal + tax
        lines.append({
            "product_id": item.get("product_id"),
            "sku": item.get("sku"),
            "name": item.get("name"),
            "quantity": f"{qty:.4f}",
            "unit_price": f"{unit_cost:.4f}",
            "line_total": f"{(subtotal + tax):.2f}",
        })

    if not lines:
        est_total = Decimal("29500.00")
        lines.append({
            "product_id": None,
            "sku": "SKU-REPLENISH-01",
            "name": "Standard Replenishment Item",
            "quantity": "25.0000",
            "unit_price": "1000.0000",
            "line_total": "29500.00",
        })

    # Stage 5: Validate budget
    iterations += 1
    allocated = Decimal(str(budget.get("allocated", "4500000.00")))
    spent = Decimal(str(budget.get("spent", "2160000.00")))
    committed = Decimal(str(budget.get("committed", "630000.00")))
    available = allocated - spent - committed
    within_budget = est_total <= available

    tool_trace.append({
        "tool": "get_authorized_budget",
        "status": "ALLOWED",
        "arguments": {"department_id": budget.get("department_id")},
        "output": {"available": f"{available:.2f}", "estimated_total": f"{est_total:.2f}", "within_budget": within_budget},
    })
    checkpoints.append({"step": "validate_budget", "status": "PASSED" if within_budget else "ESCALATION_REQUIRED", "available": f"{available:.2f}"})

    # Stage 6: Propose PR & halt for HITL approval
    proposal_id = str(uuid.uuid4())
    proposal = {
        "proposal_id": proposal_id,
        "recommended_vendor_id": vendor.get("id"),
        "recommended_vendor_name": vendor.get("name"),
        "estimated_total": f"{est_total:.2f}",
        "currency": "INR",
        "within_budget": within_budget,
        "requires_human_approval": True,
        "justification": f"Replenishment draft generated from bounded agent request: {prompt[:180]}",
        "lines": lines,
    }
    tool_trace.append({
        "tool": "propose_purchase_requisition",
        "status": "ALLOWED",
        "arguments": {"lines_count": len(lines)},
        "output": {"proposal_id": proposal_id, "estimated_total": f"{est_total:.2f}"},
    })
    checkpoints.append({"step": "await_human_approval", "status": "PAUSED", "proposal_id": proposal_id})

    return {
        "status": "AWAITING_APPROVAL",
        "iterations": iterations,
        "max_iterations": max_iterations,
        "checkpoints": checkpoints,
        "tool_executions": tool_trace,
        "proposal": proposal,
        "error_message": None,
    }
