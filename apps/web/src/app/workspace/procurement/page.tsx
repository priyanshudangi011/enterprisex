'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Building2, FileCheck2, Plus, Send, ShoppingCart } from 'lucide-react';
import { apiFetch, formatINR } from '@/lib/api';
import { EmptyState, LoadingRows, PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function ProcurementWorkspace() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'orders' | 'vendors' | 'invoices' | 'agent'>('orders');
  const [msg, setMsg] = useState('');
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState('Replenish low-stock items for Mumbai Central Depot within operating budget');
  const [poForm, setPoForm] = useState({ vendorId: '', productId: '', departmentId: '', branchId: '', warehouseId: '', quantity: '10', unitPrice: '500.00' });

  const { data: ctx } = useQuery({
    queryKey: ['org-context'],
    queryFn: () => apiFetch<{ branches: Array<{ id: string; name: string }>; departments: Array<{ id: string; name: string }>; warehouses: Array<{ id: string; name: string; code: string }> }>('/org/context'),
  });
  const { data: vendors } = useQuery({
    queryKey: ['vendors'],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string; category: string; rating: string; onTimeDelivery: string; paymentTermsDays: number }>>('/vendors?pageSize=50'),
  });
  const { data: products } = useQuery({
    queryKey: ['products'],
    queryFn: () => apiFetch<Array<{ id: string; sku: string; name: string; standardCost: string }>>('/products?pageSize=50'),
  });
  const { data: pos, isLoading: posLoading } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiFetch<Array<{ id: string; number: string; status: string; totalAmount: string; vendor: { name: string }; warehouse: { code: string }; goodsReceipts: Array<{ number: string }>; vendorInvoices: Array<{ invoiceNumber: string; matchStatus: string }> }>>('/purchase-orders'),
  });
  const { data: invoices } = useQuery({
    queryKey: ['vendor-invoices'],
    queryFn: () => apiFetch<Array<{ id: string; invoiceNumber: string; matchStatus: string; status: string; totalAmount: string; paidAmount: string; vendor: { name: string }; purchaseOrder?: { number: string } }>>('/vendor-invoices'),
  });
  const { data: agentRuns } = useQuery({
    queryKey: ['agent-runs'],
    queryFn: () => apiFetch<Array<{ id: string; prompt: string; status: string; iterations: number; proposal?: { estimated_total?: string; recommended_vendor_name?: string; requires_human_approval?: boolean }; errorMessage?: string; checkpoints: Array<{ stepName: string }> }>>('/ai/agent/runs'),
  });

  const draftReady = Boolean(
    vendors?.length && products?.length && ctx?.departments.length && ctx.branches.length && ctx.warehouses.length
    && Number(poForm.quantity) > 0 && Number(poForm.unitPrice) > 0
  );

  const createPo = useMutation({
    mutationFn: () =>
      apiFetch('/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          vendorId: poForm.vendorId || vendors?.[0]?.id,
          departmentId: poForm.departmentId || ctx?.departments?.[0]?.id,
          branchId: poForm.branchId || ctx?.branches?.[0]?.id,
          warehouseId: poForm.warehouseId || ctx?.warehouses?.[0]?.id,
          lines: [{ productId: poForm.productId || products?.[0]?.id, quantity: poForm.quantity, unitPrice: poForm.unitPrice, taxRatePercent: '18.00' }],
        }),
      }),
    onSuccess: () => {
      setMsg('Purchase Order created in DRAFT status.');
      setShowCreatePo(false);
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const submitPo = useMutation({
    mutationFn: (id: string) => apiFetch(`/purchase-orders/${id}/submit`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('PO submitted for independent Department Manager approval.');
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const runAgent = useMutation({
    mutationFn: () => apiFetch<{ status: string; errorMessage?: string }>('/ai/agent/runs', { method: 'POST', body: JSON.stringify({ prompt: agentPrompt }) }),
    onSuccess: (run) => {
      setMsg(run.status === 'AWAITING_APPROVAL'
        ? 'Bounded PR Agent completed planning and halted at AWAITING_APPROVAL.'
        : run.errorMessage || 'PR Agent did not produce a proposal.');
      void qc.invalidateQueries({ queryKey: ['agent-runs'] });
    },
    onError: (e: Error) => setMsg(`Agent notice: ${e.message}`),
  });

  const poList = pos ?? [];
  const pendingCount = poList.filter((p) => p.status === 'PENDING_APPROVAL').length;
  const matchedCount = (invoices ?? []).filter((i) => i.matchStatus === 'MATCHED').length;

  return (
    <div>
      <PageHeader
        title="Procurement Workspace"
        subtitle="Vendor directory, purchase orders, 3-way invoice matching & bounded PR Agent."
        actions={
          <button onClick={() => setShowCreatePo((v) => !v)} className="ex-btn-primary inline-flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> New Purchase Order
          </button>
        }
      />

      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between items-center">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400 hover:text-white">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Active Vendors" value={vendors?.length ?? 0} icon={<Building2 className="w-5 h-5" />} />
        <StatCard label="Purchase Orders" value={poList.length} hint={`${pendingCount} awaiting approval`} icon={<ShoppingCart className="w-5 h-5" />} tone="blue" />
        <StatCard label="3-Way Matched Invoices" value={matchedCount} icon={<FileCheck2 className="w-5 h-5" />} tone="emerald" />
        <StatCard label="PR Agent Runs" value={agentRuns?.length ?? 0} hint="Human-in-the-loop gated" icon={<Bot className="w-5 h-5" />} tone="amber" />
      </div>

      {showCreatePo && (
        <div className="ex-card p-5 mb-6 space-y-4">
          <h3 className="font-semibold text-sm">Create Draft Purchase Order</h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <select aria-label="Vendor" value={poForm.vendorId} onChange={(e) => setPoForm({ ...poForm, vendorId: e.target.value })} className="ex-input">
              {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
            </select>
            <select aria-label="Product" value={poForm.productId} onChange={(e) => setPoForm({ ...poForm, productId: e.target.value })} className="ex-input">
              {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
            <input type="number" min="1" value={poForm.quantity} onChange={(e) => setPoForm({ ...poForm, quantity: e.target.value })} placeholder="Quantity" className="ex-input" />
            <input type="number" min="1" step="0.01" value={poForm.unitPrice} onChange={(e) => setPoForm({ ...poForm, unitPrice: e.target.value })} placeholder="Unit Price (INR)" className="ex-input" />
          </div>
          <div className="flex gap-2">
            <button onClick={() => createPo.mutate()} disabled={createPo.isPending || !draftReady} className="ex-btn-primary">Create Draft PO</button>
            <button onClick={() => setShowCreatePo(false)} className="ex-btn-secondary">Cancel</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        {[
          { id: 'orders', label: 'Purchase Orders' },
          { id: 'vendors', label: 'Vendors & Performance' },
          { id: 'invoices', label: 'Invoice Matching' },
          { id: 'agent', label: 'Bounded PR Agent' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3.5 py-1.5 rounded-lg text-sm font-medium border transition ${
              tab === t.id ? 'bg-tealx-500/15 text-tealx-400 border-tealx-500/40' : 'border-[var(--border)] hover:border-tealx-500/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        <div className="ex-card overflow-x-auto">
          {posLoading ? <div className="p-4"><LoadingRows /></div> : poList.length === 0 ? <EmptyState message="No purchase orders found." /> : (
            <table className="w-full text-sm">
              <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
                <tr>
                  <th className="text-left p-3">PO Number</th>
                  <th className="text-left p-3">Vendor</th>
                  <th className="text-left p-3">Warehouse</th>
                  <th className="text-right p-3">Total (INR)</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Match</th>
                  <th className="text-right p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {poList.map((po) => (
                  <tr key={po.id} className="hover:bg-[var(--surface-muted)]/50">
                    <td className="p-3 font-mono font-semibold text-tealx-500">{po.number}</td>
                    <td className="p-3">{po.vendor.name}</td>
                    <td className="p-3 text-xs text-slate-400">{po.warehouse.code}</td>
                    <td className="p-3 text-right font-mono">{formatINR(po.totalAmount)}</td>
                    <td className="p-3"><StatusBadge status={po.status} /></td>
                    <td className="p-3">{po.vendorInvoices[0] ? <StatusBadge status={po.vendorInvoices[0].matchStatus} /> : <span className="text-xs text-slate-400">—</span>}</td>
                    <td className="p-3 text-right">
                      {po.status === 'DRAFT' && (
                        <button onClick={() => submitPo.mutate(po.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-tealx-500/15 text-tealx-400 text-xs font-semibold hover:bg-tealx-500/25">
                          <Send className="w-3 h-3" /> Submit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'vendors' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">Code</th>
                <th className="text-left p-3">Vendor</th>
                <th className="text-left p-3">Category</th>
                <th className="text-right p-3">Terms (days)</th>
                <th className="text-right p-3">On-Time %</th>
                <th className="text-right p-3">Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(vendors ?? []).map((v) => (
                <tr key={v.id}>
                  <td className="p-3 font-mono text-xs">{v.code}</td>
                  <td className="p-3 font-medium">{v.name}</td>
                  <td className="p-3 text-xs text-slate-400">{v.category}</td>
                  <td className="p-3 text-right">{v.paymentTermsDays}</td>
                  <td className="p-3 text-right font-mono text-emerald-400">{Number(v.onTimeDelivery).toFixed(1)}%</td>
                  <td className="p-3 text-right font-semibold">{Number(v.rating).toFixed(2)} / 5</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'invoices' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">Invoice #</th>
                <th className="text-left p-3">Vendor</th>
                <th className="text-left p-3">PO Ref</th>
                <th className="text-right p-3">Total</th>
                <th className="text-left p-3">3-Way Match</th>
                <th className="text-left p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(invoices ?? []).map((inv) => (
                <tr key={inv.id}>
                  <td className="p-3 font-mono font-semibold">{inv.invoiceNumber}</td>
                  <td className="p-3">{inv.vendor.name}</td>
                  <td className="p-3 font-mono text-xs">{inv.purchaseOrder?.number || '—'}</td>
                  <td className="p-3 text-right font-mono">{formatINR(inv.totalAmount)}</td>
                  <td className="p-3"><StatusBadge status={inv.matchStatus} /></td>
                  <td className="p-3"><StatusBadge status={inv.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'agent' && (
        <div className="space-y-4">
          <div className="ex-card p-5 space-y-3">
            <h3 className="font-semibold flex items-center gap-2"><Bot className="w-4 h-4 text-tealx-400" /> Stateful Purchase Requisition Agent (HITL)</h3>
            <p className="text-xs text-slate-400">
              Uses 7 typed MCP-compatible tools with checkpointing. Never autonomously approves purchases, posts journals, or runs arbitrary SQL/shell commands.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input value={agentPrompt} onChange={(e) => setAgentPrompt(e.target.value)} className="ex-input flex-1" />
              <button onClick={() => runAgent.mutate()} disabled={runAgent.isPending} className="ex-btn-primary">Propose Replenishment PR</button>
            </div>
          </div>
          <div className="space-y-3">
            {(agentRuns ?? []).map((run) => (
              <div key={run.id} className="ex-card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{run.prompt}</p>
                  <StatusBadge status={run.status} />
                </div>
                <p className="text-xs text-slate-400">
                  Iterations: {run.iterations} • Checkpoints: {run.checkpoints.map((c) => c.stepName).join(' → ')}
                </p>
                {run.proposal && (
                  <p className="text-xs text-tealx-400">
                    Proposed vendor: {run.proposal.recommended_vendor_name} • Est. Total: {formatINR(run.proposal.estimated_total)} • Human approval required: Yes
                  </p>
                )}
                {run.errorMessage && <p className="text-xs text-rose-400">{run.errorMessage}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
