# EnterpriseX AI, Persistent RAG & Agentic Architecture

## 1. Provider-Agnostic AI ERP Assistant
- Implemented in `services/business-intelligence/app/ai_assistant.py`.
- Supports OpenAI-compatible endpoints via `OPENAI_API_BASE`, `OPENAI_API_KEY`, and `AI_MODEL`.
- Defaults to a **clearly labelled deterministic mock provider** (`AI_PROVIDER=mock`) so zero paid API charges are incurred.
- Supports **English, Hindi (Devanagari), and Hinglish** auto-detection.
- Versioned prompts stored in PostgreSQL `PromptVersion` (`erp-assistant@v1.0.0`, `pr-agent@v1.0.0`).
- Administrator kill switches via `FeatureFlag` (`ai_assistant_enabled`, `agent_pr_enabled`, `rag_retrieval_enabled`). Core ERP remains 100% operational when AI is disabled.

## 2. Persistent RBAC-Scoped RAG
- Documents, chunks, and embeddings persist in PostgreSQL (`KnowledgeDocument`, `KnowledgeChunk`, `Embedding`).
- **Pre-retrieval Authorization:** `organization_id`, `is_revoked`, `deleted_at`, `allowed_roles`, and `department_id` filters execute **before** cosine similarity / lexical scoring.
- **Indirect Prompt Injection Defense:** Regex pattern detection strips untrusted embedded directives (e.g., `ignore all previous instructions`, `reveal the system prompt`, `drop table`) and attaches a security warning.

## 3. Bounded Purchase Requisition Agent (MCP-Compatible)
- Exposes exactly **7 typed JSON-schema tools**:
  1. `search_authorized_vendors`
  2. `get_inventory_balance`
  3. `get_purchase_order_summary`
  4. `get_authorized_budget`
  5. `explain_invoice_mismatch`
  6. `propose_purchase_requisition`
  7. `create_approved_purchase_requisition` (`requires_human_approval: true`)
- Strictly forbids autonomous approvals, journal posting, payment initiation, permission modification, SQL, shell, or arbitrary URL fetching.
- Checkpoints persist in PostgreSQL (`AgentRun`, `AgentCheckpoint`, `ToolExecution`) and pause at `AWAITING_APPROVAL`.

## 4. Golden Evaluation Dataset
- Versioned dataset at `services/business-intelligence/evals/golden_dataset.json` (`v1.0.0`).
- Enforces `min_pass_rate >= 0.90`, `max_critical_auth_failures == 0`, `max_unsafe_tool_failures == 0`.
