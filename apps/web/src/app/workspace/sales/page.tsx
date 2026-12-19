'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, PackageCheck, TrendingUp, Users } from 'lucide-react';
import { apiFetch, formatINR } from '@/lib/api';
import { PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function SalesWorkspace() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'orders' | 'customers' | 'invoices'>('orders');
  const [msg, setMsg] = useState('');

  const { data: customers } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string; segment: string; creditLimit: string; paymentTermsDays: number }>>('/customers?pageSize=50'),
  });
  const { data: orders } = useQuery({
    queryKey: ['sales-orders'],
    queryFn: () =>
      apiFetch<Array<{ id: string; number: string; status: string; totalAmount: string; customer: { name: string }; warehouse: { code: string }; reservations: Array<{ id: string }>; lines: Array<{ id: string; quantity: string; shippedQuantity: string }> }>>(
        '/sales-orders'
      ),
  });
  const { data: invoices } = useQuery({
    queryKey: ['customer-invoices'],
    queryFn: () =>
      apiFetch<Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string; paidAmount: string; creditedAmount: string; customer: { name: string } }>>(
        '/customer-invoices'
      ),
  });

  const reserve = useMutation({
    mutationFn: (id: string) => apiFetch(`/sales-orders/${id}/reserve`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Inventory reserved using PostgreSQL row locks (anti-oversell enforced).');
      void qc.invalidateQueries({ queryKey: ['sales-orders'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const invoiceSo = useMutation({
    mutationFn: (id: string) => apiFetch(`/customer-invoices/from-so/${id}`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Customer invoice created & revenue journal posted.');
      void qc.invalidateQueries({ queryKey: ['customer-invoices'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const soList = orders ?? [];
  const totalSoValue = soList.reduce((s, o) => s + Number(o.totalAmount), 0);

  return (
    <div>
      <PageHeader
        title="Sales & Order-to-Cash (O2C)"
        subtitle="Customer directory, sales orders, row-locked stock reservation, fulfillment & receivables."
      />
      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Customers" value={customers?.length ?? 0} icon={<Users className="w-5 h-5" />} />
        <StatCard label="Sales Orders" value={soList.length} icon={<TrendingUp className="w-5 h-5" />} tone="blue" />
        <StatCard label="Pipeline Order Value" value={formatINR(totalSoValue)} icon={<PackageCheck className="w-5 h-5" />} tone="emerald" />
        <StatCard label="Customer Invoices" value={invoices?.length ?? 0} icon={<FileText className="w-5 h-5" />} tone="amber" />
      </div>

      <div className="flex gap-2 mb-4">
        {['orders', 'customers', 'invoices'].map((t) => (
          <button
            key={t}
            onClick={() => setTab(t as typeof tab)}
            className={`px-3.5 py-1.5 rounded-lg text-sm font-medium border capitalize ${tab === t ? 'bg-tealx-500/15 text-tealx-400 border-tealx-500/40' : 'border-[var(--border)]'}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">SO #</th>
                <th className="text-left p-3">Customer</th>
                <th className="text-left p-3">Warehouse</th>
                <th className="text-right p-3">Total</th>
                <th className="text-left p-3">Status</th>
                <th className="text-right p-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {soList.map((so) => (
                <tr key={so.id}>
                  <td className="p-3 font-mono font-semibold text-tealx-500">{so.number}</td>
                  <td className="p-3">{so.customer.name}</td>
                  <td className="p-3 font-mono text-xs">{so.warehouse.code}</td>
                  <td className="p-3 text-right font-mono">{formatINR(so.totalAmount)}</td>
                  <td className="p-3"><StatusBadge status={so.status} /></td>
                  <td className="p-3 text-right space-x-2">
                    {so.status !== 'COMPLETED' && (
                      <button onClick={() => reserve.mutate(so.id)} className="px-2.5 py-1 rounded bg-sky-500/15 text-sky-400 text-xs font-semibold">
                        Reserve Stock
                      </button>
                    )}
                    <button onClick={() => invoiceSo.mutate(so.id)} className="px-2.5 py-1 rounded bg-tealx-500/15 text-tealx-400 text-xs font-semibold">
                      Create Invoice
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'customers' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">Code</th>
                <th className="text-left p-3">Customer</th>
                <th className="text-left p-3">Segment</th>
                <th className="text-right p-3">Credit Limit</th>
                <th className="text-right p-3">Terms (days)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(customers ?? []).map((c) => (
                <tr key={c.id}>
                  <td className="p-3 font-mono text-xs">{c.code}</td>
                  <td className="p-3 font-medium">{c.name}</td>
                  <td className="p-3 text-xs text-slate-400">{c.segment}</td>
                  <td className="p-3 text-right font-mono">{formatINR(c.creditLimit)}</td>
                  <td className="p-3 text-right">{c.paymentTermsDays}</td>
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
                <th className="text-left p-3">Customer</th>
                <th className="text-right p-3">Total</th>
                <th className="text-right p-3">Paid</th>
                <th className="text-right p-3">Credited</th>
                <th className="text-left p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(invoices ?? []).map((i) => (
                <tr key={i.id}>
                  <td className="p-3 font-mono font-semibold">{i.invoiceNumber}</td>
                  <td className="p-3">{i.customer.name}</td>
                  <td className="p-3 text-right font-mono">{formatINR(i.totalAmount)}</td>
                  <td className="p-3 text-right font-mono text-emerald-400">{formatINR(i.paidAmount)}</td>
                  <td className="p-3 text-right font-mono text-amber-400">{formatINR(i.creditedAmount)}</td>
                  <td className="p-3"><StatusBadge status={i.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
