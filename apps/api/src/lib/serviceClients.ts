import { env } from '../config/env.js';

async function callInternal<T>(baseUrl: string, path: string, body?: unknown, method = 'POST', timeoutMs = 8000, cancellation?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  const resp = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': env.serviceAuthSecret,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!resp.ok) {
    throw new Error(`Service call ${path} failed with ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export async function checkPythonHealth(baseUrl: string): Promise<{ ok: boolean; data?: unknown }> {
  try {
    const data = await callInternal(baseUrl, '/health', undefined, 'GET', 2500);
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export const financeEngineClient = {
  health: () => checkPythonHealth(env.financeEngineUrl),
  validateJournal: (lines: Array<{ account_code: string; debit: string; credit: string }>) =>
    callInternal<{ balanced: boolean; valid: boolean; total_debit: string; total_credit: string; difference: string; errors: string[] }>(
      env.financeEngineUrl,
      '/v1/journal/validate',
      { lines }
    ),
  reconcileThreeWay: (poTotal: string, grTotal: string, invoiceTotal: string, tolerancePercent = '2.0') =>
    callInternal<{ status: string; variance_amount: string; variance_percent: string; discrepancies: string[]; payable_allowed: boolean }>(
      env.financeEngineUrl,
      '/v1/reconcile/three-way',
      { po_total: poTotal, gr_total: grTotal, invoice_total: invoiceTotal, tolerance_percent: tolerancePercent }
    ),
  validateImportCsv: (csvContent: string) =>
    callInternal<Record<string, unknown>>(env.financeEngineUrl, '/v1/import/validate', { csv_content: csvContent }),
};

export const biAiClient = {
  health: () => checkPythonHealth(env.biAiServiceUrl),
  computeKpis: (payload: Record<string, unknown>) =>
    callInternal<Record<string, unknown>>(env.biAiServiceUrl, '/v1/analytics/kpis', payload),
  computeAging: (invoices: Array<Record<string, unknown>>) =>
    callInternal<Record<string, unknown>>(env.biAiServiceUrl, '/v1/analytics/aging', { invoices }),
  computeSuppliers: (suppliers: Array<Record<string, unknown>>) =>
    callInternal<{ suppliers: Array<Record<string, unknown>> }>(env.biAiServiceUrl, '/v1/analytics/suppliers', { suppliers }),
  chat: (payload: Record<string, unknown>, cancellation?: AbortSignal) =>
    callInternal<{
      reply: string;
      language: string;
      provider: string;
      model: string;
      prompt_version: string;
      is_mock: boolean;
      degraded: boolean;
      citations: Array<Record<string, unknown>>;
      injection_warnings: string[];
      token_estimate: number;
      latency_ms: number;
    }>(env.biAiServiceUrl, '/v1/ai/chat', payload, 'POST', 15000, cancellation),
  agentPlan: (payload: Record<string, unknown>) =>
    callInternal<{
      status: string;
      iterations: number;
      max_iterations: number;
      checkpoints: Array<Record<string, unknown>>;
      tool_executions: Array<Record<string, unknown>>;
      proposal: Record<string, unknown> | null;
      error_message: string | null;
    }>(env.biAiServiceUrl, '/v1/agent/plan', payload),
  listMcpTools: () => callInternal<{ protocol: string; tools: Array<Record<string, unknown>> }>(env.biAiServiceUrl, '/v1/agent/tools', undefined, 'GET'),
};
