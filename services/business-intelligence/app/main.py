from __future__ import annotations

import hmac
import os
import time
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from app.agent import MCP_TOOL_SCHEMAS, plan_purchase_requisition_run
from app.ai_assistant import PROMPT_VERSION, generate_assistant_reply
from app.analytics import compute_aging_buckets, compute_kpi_snapshot, compute_supplier_scorecard
from app.ingestion import MAX_BATCH_SIZE, prepare_ingestion_batch
from app.rag import authorize_and_retrieve, chunk_text, deterministic_embed

SERVICE_TOKEN = os.getenv("SERVICE_AUTH_SECRET", "change_me_internal_service_secret_min_32_chars_0004")
REQUIRE_AUTH = os.getenv("REQUIRE_SERVICE_AUTH", "true").lower() == "true"

app = FastAPI(
    title="EnterpriseX Business Intelligence, AI, RAG & Agent Service",
    version="1.0.0",
    description="Analytics formulas, provider-agnostic AI assistant (mock default), authorized RAG retrieval, and bounded HITL PR agent.",
)

METRICS = {"requests_total": 0, "ai_chats": 0, "agent_runs": 0, "rag_queries": 0, "started_at": time.time()}


def verify_service_token(x_service_token: str | None = Header(default=None)) -> None:
    if not REQUIRE_AUTH:
        return
    if not x_service_token or not hmac.compare_digest(x_service_token, SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Invalid or missing service-to-service token.")


class AiChatInput(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    organization_id: str
    role_code: str
    department_id: str | None = None
    language: str = "auto"
    documents: list[dict[str, Any]] = Field(default_factory=list)
    context: dict[str, Any] = Field(default_factory=dict)


class RagRetrieveInput(BaseModel):
    query: str
    organization_id: str
    role_code: str
    department_id: str | None = None
    documents: list[dict[str, Any]] = Field(default_factory=list)
    top_k: int = 4


class RagChunkInput(BaseModel):
    text: str
    chunk_size: int = 80
    overlap: int = 15


class RagIngestionBatchInput(BaseModel):
    sources: list[Any] = Field(..., min_length=1, max_length=500)
    cursor: int = Field(default=0, ge=0)
    batch_size: int = Field(default=20, ge=1, le=MAX_BATCH_SIZE)


class AgentPlanInput(BaseModel):
    prompt: str
    role_code: str
    vendors: list[dict[str, Any]] = Field(default_factory=list)
    low_stock_items: list[dict[str, Any]] = Field(default_factory=list)
    budget: dict[str, Any] = Field(default_factory=dict)
    max_iterations: int = Field(default=6, ge=1, le=10)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "business-intelligence",
        "ai_provider": os.getenv("AI_PROVIDER", "mock"),
        "prompt_version": PROMPT_VERSION,
    }


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ready"}


@app.get("/metrics")
def metrics() -> dict[str, Any]:
    return {**METRICS, "uptime_seconds": round(time.time() - METRICS["started_at"], 2)}


@app.get("/v1/agent/tools", dependencies=[Depends(verify_service_token)])
def list_mcp_tools() -> dict[str, Any]:
    return {"protocol": "mcp-compatible", "tools": MCP_TOOL_SCHEMAS}


@app.post("/v1/analytics/kpis", dependencies=[Depends(verify_service_token)])
def api_kpis(payload: dict[str, Any]) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    return compute_kpi_snapshot(payload)


@app.post("/v1/analytics/aging", dependencies=[Depends(verify_service_token)])
def api_aging(payload: dict[str, Any]) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    return compute_aging_buckets(payload.get("invoices", []))


@app.post("/v1/analytics/suppliers", dependencies=[Depends(verify_service_token)])
def api_suppliers(payload: dict[str, Any]) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    return {"suppliers": compute_supplier_scorecard(payload.get("suppliers", []))}


@app.post("/v1/rag/chunk", dependencies=[Depends(verify_service_token)])
def api_rag_chunk(req: RagChunkInput) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    chunks = chunk_text(req.text, req.chunk_size, req.overlap)
    return {
        "chunks": [{"index": i, "content": c, "vector": deterministic_embed(c)} for i, c in enumerate(chunks)],
    }


@app.post("/v1/rag/ingest/prepare", dependencies=[Depends(verify_service_token)])
def api_rag_ingest_prepare(req: RagIngestionBatchInput) -> dict[str, Any]:
    """Prepare deterministic, tenant-tagged chunks for the Express-owned store."""
    METRICS["requests_total"] += 1
    try:
        return prepare_ingestion_batch(req.sources, cursor=req.cursor, batch_size=req.batch_size)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/rag/retrieve", dependencies=[Depends(verify_service_token)])
def api_rag_retrieve(req: RagRetrieveInput) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    METRICS["rag_queries"] += 1
    return authorize_and_retrieve(
        query=req.query,
        documents=req.documents,
        organization_id=req.organization_id,
        role_code=req.role_code,
        department_id=req.department_id,
        top_k=req.top_k,
    )


@app.post("/v1/ai/chat", dependencies=[Depends(verify_service_token)])
async def api_ai_chat(req: AiChatInput) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    METRICS["ai_chats"] += 1
    return await generate_assistant_reply(
        message=req.message,
        organization_id=req.organization_id,
        role_code=req.role_code,
        language=req.language,
        documents=req.documents,
        context=req.context,
        department_id=req.department_id,
    )


@app.post("/v1/agent/plan", dependencies=[Depends(verify_service_token)])
def api_agent_plan(req: AgentPlanInput) -> dict[str, Any]:
    METRICS["requests_total"] += 1
    METRICS["agent_runs"] += 1
    return plan_purchase_requisition_run(
        prompt=req.prompt,
        role_code=req.role_code,
        vendors=req.vendors,
        low_stock_items=req.low_stock_items,
        budget=req.budget,
        max_iterations=req.max_iterations,
    )
