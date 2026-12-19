'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, ClipboardCheck, IndianRupee, TrendingUp, X } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, formatINR } from '@/lib/api';
import { EmptyState, PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function ManagerWorkspace() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');

  const { data: summary } = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () =>
      apiFetch<{
        counts: { pendingApprovals: number; lowStockAlerts: number; vendors: number; customers: number };
        financials: { revenue: string; grossProfit: string; inventoryValue: string; apOpen: string; arOpen: string };
        budgets: { departments: Array<{ department: { code: string; name: string }; allocated: string; committed: string; spent: string }> };
      }>('/dashboard/summary'),
  });

  const { data: approvals } = useQuery({
    queryKey: ['approvals'],
    queryFn: () =>
      apiFetch<Array<{ id: string; entityType: string; entityNumber: string; amount: string; summary: string; status: string; requiredRole: string; requestedBy: { fullName: string } }>>('/approvals'),
  });

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiFetch(`/approvals/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision, comment: `Reviewed in Manager Inbox` }) }),
    onSuccess: () => {
      setMsg('Decision recorded with audit log & separation-of-duties verification.');
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
    onError: (e: Error) => setMsg(`Policy block: ${e.message}`),
  });

  const budgetChart = (summary?.budgets.departments ?? []).map((b) => ({
    dept: b.department.code,
    Allocated: Number(b.allocated),
    Spent: Number(b.spent),
    Committed: Number(b.committed),
  }));

  const pending = (approvals ?? []).filter((a) => a.status === 'PENDING');

  return (
    <div>
      <PageHeader
        title="Manager Approvals & Executive BI"
        subtitle="Separation-of-duties approval inbox, budget versus actual tracking & cross-module KPIs."
      />

      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Pending Approvals" value={summary?.counts.pendingApprovals ?? 0} icon={<ClipboardCheck className="w-5 h-5" />} tone="amber" />
        <StatCard label="Total Revenue" value={formatINR(summary?.financials.revenue)} icon={<TrendingUp className="w-5 h-5" />} />
        <StatCard label="Inventory Valuation" value={formatINR(summary?.financials.inventoryValue)} icon={<IndianRupee className="w-5 h-5" />} tone="blue" />
        <StatCard label="Low-Stock Alerts" value={summary?.counts.lowStockAlerts ?? 0} icon={<AlertCircle className="w-5 h-5" />} tone="rose" />
      </div>

      <div className="grid lg:grid-cols-5 gap-5">
        <div className="lg:col-span-3 ex-card p-5">
          <h3 className="font-semibold mb-4">Department Budget vs Actual (FY2026)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={budgetChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.3} />
                <XAxis dataKey="dept" tick={{ fill: '#94a3b8', fontSize: 12 }} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip
                  formatter={(val: number) => formatINR(val)}
                  cursor={{ fill: 'rgba(20, 184, 166, 0.08)' }}
                  contentStyle={{ backgroundColor: '#0F1A2E', border: '1px solid #203354', borderRadius: '8px', color: '#F1F5F9' }}
                  labelStyle={{ color: '#2DD4BF', fontWeight: 600 }}
                />
                <Legend />
                <Bar dataKey="Allocated" fill="#334155" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Committed" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Spent" fill="#14B8A6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-2 ex-card p-5">
          <h3 className="font-semibold mb-4">Approval Inbox ({pending.length} pending)</h3>
          {pending.length === 0 ? (
            <EmptyState message="All approval requests are cleared!" />
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {pending.map((a) => (
                <div key={a.id} className="p-3.5 rounded-lg bg-[var(--surface-muted)] border border-[var(--border)] space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <p className="font-mono text-xs text-tealx-400 font-semibold">{a.entityNumber || a.entityType}</p>
                      <p className="text-xs font-medium mt-0.5">{a.summary}</p>
                      <p className="text-[11px] text-slate-400">Requested by {a.requestedBy.fullName}</p>
                    </div>
                    <span className="font-mono text-xs font-bold shrink-0">{formatINR(a.amount)}</span>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => decide.mutate({ id: a.id, decision: 'APPROVED' })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25">
                      <Check className="w-3 h-3" /> Approve
                    </button>
                    <button onClick={() => decide.mutate({ id: a.id, decision: 'REJECTED' })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/15 text-rose-400 text-xs font-semibold hover:bg-rose-500/25">
                      <X className="w-3 h-3" /> Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="ex-card mt-5 overflow-x-auto">
        <div className="p-4 border-b border-[var(--border)]">
          <h3 className="font-semibold text-sm">Approval History</h3>
        </div>
        <table className="w-full text-sm">
          <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
            <tr><th className="text-left p-3">Reference</th><th className="text-left p-3">Type</th><th className="text-left p-3">Requester</th><th className="text-right p-3">Amount</th><th className="text-left p-3">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {(approvals ?? []).map((a) => (
              <tr key={a.id}>
                <td className="p-3 font-mono text-xs">{a.entityNumber}</td>
                <td className="p-3 text-xs">{a.entityType}</td>
                <td className="p-3">{a.requestedBy.fullName}</td>
                <td className="p-3 text-right font-mono">{formatINR(a.amount)}</td>
                <td className="p-3"><StatusBadge status={a.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
