'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, Landmark, Lock, RotateCcw, Scale } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, downloadCsv, formatINR } from '@/lib/api';
import { PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function FinanceWorkspace() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'reports' | 'journals' | 'coa' | 'periods' | 'payments'>('reports');
  const [msg, setMsg] = useState('');

  const { data: reports } = useQuery({
    queryKey: ['accounting-reports'],
    queryFn: () =>
      apiFetch<{
        trialBalance: { totalDebit: string; totalCredit: string; balanced: boolean; rows: Array<{ code: string; name: string; accountType: string; debit: string; credit: string; balance: string }> };
        profitAndLoss: { revenue: string; cogs: string; grossProfit: string; operatingExpenses: string; netIncome: string };
        balanceSheet: { assets: string; liabilities: string; equity: string; totalLiabilitiesAndEquity: string; balanced: boolean };
      }>('/accounting/reports'),
  });
  const { data: journals } = useQuery({
    queryKey: ['journals'],
    queryFn: () =>
      apiFetch<Array<{ id: string; number: string; description: string; status: string; sourceType: string; totalDebit: string; totalCredit: string; period: { code: string } }>>('/accounting/journals'),
  });
  const { data: accounts } = useQuery({
    queryKey: ['coa'],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string; accountType: string; isControl: boolean }>>('/accounting/accounts'),
  });
  const { data: periods } = useQuery({
    queryKey: ['periods'],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string; status: string; startDate: string; endDate: string }>>('/accounting/periods'),
  });
  const { data: payments } = useQuery({
    queryKey: ['payments'],
    queryFn: () =>
      apiFetch<Array<{ id: string; number: string; direction: string; amount: string; method: string; status: string; isSandbox: boolean; reference: string }>>('/payments'),
  });

  const reverseJe = useMutation({
    mutationFn: (id: string) => apiFetch(`/accounting/journals/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason: 'Authorized controller correction' }) }),
    onSuccess: () => {
      setMsg('Balanced reversal entry posted. Original journal remains immutable.');
      void qc.invalidateQueries({ queryKey: ['journals'] });
      void qc.invalidateQueries({ queryKey: ['accounting-reports'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const closePeriod = useMutation({
    mutationFn: (id: string) => apiFetch(`/accounting/periods/${id}/close`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Financial period closed. PostgreSQL trigger now blocks postings into this period.');
      void qc.invalidateQueries({ queryKey: ['periods'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const exportTb = async () => {
    try {
      const csv = await apiFetch<string>('/accounting/export/trial-balance.csv');
      downloadCsv('enterprisex-trial-balance.csv', csv);
    } catch (e) {
      setMsg(`Export error: ${e instanceof Error ? e.message : 'failed'}`);
    }
  };

  const plChart = reports
    ? [
        { name: 'Revenue', value: Number(reports.profitAndLoss.revenue) },
        { name: 'COGS', value: Number(reports.profitAndLoss.cogs) },
        { name: 'Gross Profit', value: Number(reports.profitAndLoss.grossProfit) },
        { name: 'OpEx', value: Number(reports.profitAndLoss.operatingExpenses) },
        { name: 'Net Income', value: Number(reports.profitAndLoss.netIncome) },
      ]
    : [];

  return (
    <div>
      <PageHeader
        title="Finance & Double-Entry Accounting"
        subtitle="Immutable general ledger, trial balance, P&L, balance sheet, period closing & sandbox payments."
        actions={
          <button onClick={() => void exportTb()} className="ex-btn-secondary inline-flex items-center gap-1.5">
            <Download className="w-4 h-4" /> Export Trial Balance CSV
          </button>
        }
      />

      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Revenue" value={formatINR(reports?.profitAndLoss.revenue)} icon={<Landmark className="w-5 h-5" />} />
        <StatCard label="Net Income" value={formatINR(reports?.profitAndLoss.netIncome)} icon={<Scale className="w-5 h-5" />} tone="emerald" />
        <StatCard
          label="Trial Balance"
          value={reports?.trialBalance.balanced ? 'BALANCED' : 'CHECK'}
          hint={`Dr = Cr: ${formatINR(reports?.trialBalance.totalDebit)}`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="blue"
        />
        <StatCard
          label="Balance Sheet"
          value={reports?.balanceSheet.balanced ? 'BALANCED' : 'CHECK'}
          hint={`Assets: ${formatINR(reports?.balanceSheet.assets)}`}
          icon={<Lock className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {[
          { id: 'reports', label: 'TB, P&L & Balance Sheet' },
          { id: 'journals', label: 'General Ledger Journals' },
          { id: 'coa', label: 'Chart of Accounts' },
          { id: 'periods', label: 'Financial Periods' },
          { id: 'payments', label: 'Sandbox Payments' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3.5 py-1.5 rounded-lg text-sm font-medium border ${tab === t.id ? 'bg-tealx-500/15 text-tealx-400 border-tealx-500/40' : 'border-[var(--border)]'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'reports' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="ex-card p-5">
            <h3 className="font-semibold mb-4">Profit &amp; Loss Overview (INR)</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={plChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.3} />
                  <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 12 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <Tooltip
                    formatter={(val: number) => formatINR(val)}
                    cursor={{ fill: 'rgba(20, 184, 166, 0.08)' }}
                    contentStyle={{ backgroundColor: '#0F1A2E', border: '1px solid #203354', borderRadius: '8px', color: '#F1F5F9' }}
                    labelStyle={{ color: '#2DD4BF', fontWeight: 600 }}
                  />
                  <Bar dataKey="value" fill="#14B8A6" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="ex-card overflow-x-auto">
            <div className="p-4 border-b border-[var(--border)] flex justify-between items-center">
              <h3 className="font-semibold text-sm">Trial Balance Summary</h3>
              <StatusBadge status={reports?.trialBalance.balanced ? 'MATCHED' : 'MISMATCH_BLOCKED'} />
            </div>
            <table className="w-full text-xs">
              <thead className="border-b border-[var(--border)] text-slate-400">
                <tr>
                  <th className="text-left p-2.5">Account</th>
                  <th className="text-right p-2.5">Debit</th>
                  <th className="text-right p-2.5">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(reports?.trialBalance.rows ?? []).filter((r) => Number(r.debit) > 0 || Number(r.credit) > 0).map((r) => (
                  <tr key={r.code}>
                    <td className="p-2.5">{r.code} — {r.name}</td>
                    <td className="p-2.5 text-right font-mono">{formatINR(r.debit)}</td>
                    <td className="p-2.5 text-right font-mono">{formatINR(r.credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journals' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">Journal #</th>
                <th className="text-left p-3">Period</th>
                <th className="text-left p-3">Description</th>
                <th className="text-right p-3">Debit</th>
                <th className="text-right p-3">Credit</th>
                <th className="text-left p-3">Status</th>
                <th className="text-right p-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(journals ?? []).map((j) => (
                <tr key={j.id}>
                  <td className="p-3 font-mono font-semibold text-tealx-500">{j.number}</td>
                  <td className="p-3 font-mono text-xs">{j.period.code}</td>
                  <td className="p-3">{j.description}</td>
                  <td className="p-3 text-right font-mono">{formatINR(j.totalDebit)}</td>
                  <td className="p-3 text-right font-mono">{formatINR(j.totalCredit)}</td>
                  <td className="p-3"><StatusBadge status={j.status} /></td>
                  <td className="p-3 text-right">
                    {j.status === 'POSTED' && (
                      <button onClick={() => reverseJe.mutate(j.id)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/15 text-amber-400 text-xs font-semibold">
                        <RotateCcw className="w-3 h-3" /> Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'coa' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr><th className="text-left p-3">Code</th><th className="text-left p-3">Account Name</th><th className="text-left p-3">Type</th><th className="text-left p-3">Control</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(accounts ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="p-3 font-mono text-tealx-500">{a.code}</td>
                  <td className="p-3 font-medium">{a.name}</td>
                  <td className="p-3 text-xs">{a.accountType}</td>
                  <td className="p-3 text-xs">{a.isControl ? 'Yes' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'periods' && (
        <div className="space-y-3">
          {(periods ?? []).map((p) => (
            <div key={p.id} className="ex-card p-4 flex items-center justify-between gap-3">
              <div>
                <p className="font-semibold">{p.code} — {p.name}</p>
                <p className="text-xs text-slate-400">{p.startDate.slice(0, 10)} → {p.endDate.slice(0, 10)}</p>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={p.status} />
                {p.status === 'OPEN' && (
                  <button onClick={() => closePeriod.mutate(p.id)} className="ex-btn-secondary text-xs">Close Period</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'payments' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr><th className="text-left p-3">Payment #</th><th className="text-left p-3">Direction</th><th className="text-left p-3">Method</th><th className="text-right p-3">Amount</th><th className="text-left p-3">Ref</th><th className="text-left p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(payments ?? []).map((p) => (
                <tr key={p.id}>
                  <td className="p-3 font-mono font-semibold text-tealx-500">{p.number}</td>
                  <td className="p-3 text-xs">{p.direction}</td>
                  <td className="p-3 text-xs">{p.method} (Sandbox)</td>
                  <td className="p-3 text-right font-mono">{formatINR(p.amount)}</td>
                  <td className="p-3 font-mono text-xs text-slate-400">{p.reference}</td>
                  <td className="p-3"><StatusBadge status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
