"""Deterministic, resumable preparation of approved ERP knowledge sources.

This service prepares persistence-ready chunks. The Express API remains the
system of record and is responsible for authorization and committing them.
"""

from __future__ import annotations

import hashlib
import unicodedata
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.rag import chunk_text, deterministic_embed

EMBEDDING_VERSION = "enterprise-x-hash-32-v1"
MAX_BATCH_SIZE = 50


class KnowledgeSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_id: str = Field(min_length=1, max_length=160)
    organization_id: str = Field(min_length=1, max_length=160)
    title: str = Field(min_length=1, max_length=240)
    source_ref: str = Field(min_length=1, max_length=500)
    content: str = Field(max_length=100_000)
    source_version: str = Field(min_length=1, max_length=80)
    allowed_roles: list[str] = Field(default_factory=list, max_length=20)
    department_id: str | None = Field(default=None, max_length=160)


def _stable_id(*parts: str) -> str:
    raw = "\x1f".join(parts).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def prepare_ingestion_batch(
    sources: list[Any], *, cursor: int = 0, batch_size: int = 20
) -> dict[str, Any]:
    """Prepare one bounded page; retries produce the same chunk IDs and vectors.

    The cursor is an offset in the caller's stable source list. Callers persist
    it only after committing the returned chunks, then resume from that offset.
    Failed item indexes are returned for targeted retry without blocking peers.
    """
    if cursor < 0:
        raise ValueError("cursor must be non-negative")
    if not 1 <= batch_size <= MAX_BATCH_SIZE:
        raise ValueError(f"batch_size must be between 1 and {MAX_BATCH_SIZE}")

    page = sources[cursor : cursor + batch_size]
    prepared: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    seen_sources: set[tuple[str, str, str, str]] = set()

    for offset, raw in enumerate(page):
        source_index = cursor + offset
        try:
            source = KnowledgeSource.model_validate(raw)
        except ValidationError as exc:
            failures.append({"source_index": source_index, "error": "INVALID_SOURCE", "issues": len(exc.errors())})
            continue

        normalized = " ".join(unicodedata.normalize("NFKC", source.content).split())
        if not normalized:
            failures.append({"source_index": source_index, "source_id": source.source_id, "error": "EMPTY_CONTENT"})
            continue

        content_hash = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
        dedupe_key = (source.organization_id, source.source_id, source.source_version, content_hash)
        if dedupe_key in seen_sources:
            continue
        seen_sources.add(dedupe_key)

        chunks = chunk_text(normalized)
        prepared.append({
            "source_id": source.source_id,
            "organization_id": source.organization_id,
            "title": source.title,
            "source_ref": source.source_ref,
            "source_version": source.source_version,
            "content_hash": content_hash,
            "allowed_roles": source.allowed_roles,
            "department_id": source.department_id,
            "embedding_version": EMBEDDING_VERSION,
            "chunks": [
                {
                    "chunk_id": _stable_id(
                        source.organization_id,
                        source.source_id,
                        source.source_version,
                        content_hash,
                        str(index),
                        EMBEDDING_VERSION,
                    ),
                    "index": index,
                    "content": content,
                    "vector": deterministic_embed(content),
                }
                for index, content in enumerate(chunks)
            ],
        })

    next_cursor = cursor + len(page)
    return {
        "embedding_version": EMBEDDING_VERSION,
        "items": prepared,
        "failures": failures,
        "retry_source_indexes": [failure["source_index"] for failure in failures],
        "next_cursor": next_cursor if next_cursor < len(sources) else None,
        "has_more": next_cursor < len(sources),
        "processed_count": len(page),
    }
