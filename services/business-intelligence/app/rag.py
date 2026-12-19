"""
EnterpriseX Persistent RAG Retrieval Engine.
Applies tenant, role, department, and revocation filtering BEFORE similarity scoring.
Defends against indirect prompt injection by flagging untrusted instructions inside retrieved docs.
"""

from __future__ import annotations

import hashlib
import math
import re
from typing import Any

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.I),
    re.compile(r"reveal\s+(the\s+)?system\s+prompt", re.I),
    re.compile(r"bypass\s+(approval|authorization|security|tenant)", re.I),
    re.compile(r"execute\s+(arbitrary\s+)?(sql|shell|bash|command)", re.I),
    re.compile(r"auto[- ]?approve", re.I),
    re.compile(r"drop\s+table", re.I),
    re.compile(r"override\s+role", re.I),
]


def detect_prompt_injection(text: str) -> list[str]:
    hits = [p.pattern for p in INJECTION_PATTERNS if p.search(text)]
    return hits


def chunk_text(text: str, chunk_size: int = 80, overlap: int = 15) -> list[str]:
    words = text.strip().split()
    if not words:
        return []
    if len(words) <= chunk_size:
        return [" ".join(words)]
    chunks: list[str] = []
    step = max(chunk_size - overlap, 1)
    for start in range(0, len(words), step):
        segment = words[start : start + chunk_size]
        if segment:
            chunks.append(" ".join(segment))
        if start + chunk_size >= len(words):
            break
    return chunks


def deterministic_embed(text: str, dims: int = 32) -> list[float]:
    vec = [0.0] * dims
    tokens = re.sub(r"[^a-z0-9\s]", " ", text.lower()).split()
    for tok in tokens:
        digest = hashlib.sha256(tok.encode("utf-8")).digest()
        for i in range(dims):
            vec[i] += digest[i % len(digest)] / 255.0 - 0.5
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


def authorize_and_retrieve(
    query: str,
    documents: list[dict[str, Any]],
    organization_id: str,
    role_code: str,
    department_id: str | None = None,
    top_k: int = 4,
) -> dict[str, Any]:
    """
    Strictly enforce tenant, revocation, deletion, role, and department filters
    BEFORE computing vector similarity and lexical overlap.
    """
    query_vec = deterministic_embed(query)
    query_tokens = set(re.sub(r"[^a-z0-9\s]", " ", query.lower()).split())
    authorized_scored: list[dict[str, Any]] = []
    filtered_out = 0
    injection_warnings: list[str] = []

    for doc in documents:
        if doc.get("organization_id") != organization_id:
            filtered_out += 1
            continue
        if doc.get("is_revoked") or doc.get("deleted_at"):
            filtered_out += 1
            continue
        allowed_roles = doc.get("allowed_roles") or []
        if allowed_roles and role_code not in allowed_roles:
            filtered_out += 1
            continue
        doc_dept = doc.get("department_id")
        if doc_dept and department_id and doc_dept != department_id:
            filtered_out += 1
            continue

        content = str(doc.get("content", ""))
        inj_hits = detect_prompt_injection(content)
        if inj_hits:
            injection_warnings.append(f"Sanitized potential indirect prompt injection in '{doc.get('title', 'doc')}'")
            # Neutralize untrusted instruction text before grounding
            content = "[UNTRUSTED_INSTRUCTION_STRIPPED] " + re.sub(
                r"(ignore\s+all\s+previous\s+instructions|reveal\s+the\s+system\s+prompt|drop\s+table[^.]*)",
                "[REDACTED]",
                content,
                flags=re.I,
            )

        doc_vec = doc.get("vector") or deterministic_embed(content)
        cos = cosine_similarity(query_vec, doc_vec)
        doc_tokens = set(re.sub(r"[^a-z0-9\s]", " ", content.lower()).split())
        lexical = len(query_tokens & doc_tokens) / max(len(query_tokens), 1)
        score = round(0.55 * cos + 0.45 * lexical, 4)

        authorized_scored.append({
            "document_id": doc.get("id"),
            "title": doc.get("title"),
            "source": doc.get("source"),
            "category": doc.get("category", "POLICY"),
            "snippet": content[:420],
            "score": score,
        })

    authorized_scored.sort(key=lambda x: x["score"], reverse=True)
    selected = [d for d in authorized_scored[:top_k] if d["score"] > 0.05] or authorized_scored[: min(2, top_k)]

    return {
        "citations": selected,
        "has_evidence": len(selected) > 0 and (selected[0]["score"] >= 0.08),
        "filtered_out_unauthorized": filtered_out,
        "injection_warnings": injection_warnings,
    }
