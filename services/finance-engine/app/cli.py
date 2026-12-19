"""Standalone CLI for EnterpriseX Finance Processing Engine."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from app.engine import (
    compute_weighted_average_cost,
    reconcile_three_way,
    validate_import_csv,
    validate_journal,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="EnterpriseX Decimal Finance Engine CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_j = sub.add_parser("validate-journal", help="Validate journal JSON file")
    p_j.add_argument("file", type=Path)

    p_r = sub.add_parser("reconcile", help="Run 3-way match")
    p_r.add_argument("--po", required=True)
    p_r.add_argument("--gr", required=True)
    p_r.add_argument("--inv", required=True)
    p_r.add_argument("--tol", default="2.0")

    p_i = sub.add_parser("validate-import", help="Validate financial CSV file")
    p_i.add_argument("file", type=Path)

    p_b = sub.add_parser("benchmark", help="Run correctness & throughput benchmark")
    p_b.add_argument("--iterations", type=int, default=5000)

    args = parser.parse_args()

    if args.cmd == "validate-journal":
        data = json.loads(args.file.read_text(encoding="utf-8"))
        print(json.dumps(validate_journal(data["lines"]), indent=2))
    elif args.cmd == "reconcile":
        print(json.dumps(reconcile_three_way(args.po, args.gr, args.inv, args.tol), indent=2))
    elif args.cmd == "validate-import":
        print(json.dumps(validate_import_csv(args.file.read_text(encoding="utf-8")), indent=2))
    elif args.cmd == "benchmark":
        lines = [
            {"account_code": "1300", "debit": "12345.67", "credit": "0.00"},
            {"account_code": "1400", "debit": "2222.22", "credit": "0.00"},
            {"account_code": "2000", "debit": "0.00", "credit": "14567.89"},
        ]
        t0 = time.perf_counter()
        for _ in range(args.iterations):
            res = validate_journal(lines)
            assert res["balanced"] is True
        elapsed = time.perf_counter() - t0
        wac = compute_weighted_average_cost("100", "250.5000", [
            {"type": "RECEIPT", "quantity": "50", "unit_cost": "280.0000"},
            {"type": "ISSUE", "quantity": "30"},
        ])
        print(json.dumps({
            "iterations": args.iterations,
            "elapsed_seconds": round(elapsed, 4),
            "ops_per_second": round(args.iterations / max(elapsed, 0.0001), 1),
            "sample_wac_ending_qty": wac["ending_quantity"],
            "sample_wac_unit_cost": wac["avg_unit_cost"],
        }, indent=2))


if __name__ == "__main__":
    main()
