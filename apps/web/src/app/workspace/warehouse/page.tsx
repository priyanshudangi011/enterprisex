'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, Package, Warehouse } from 'lucide-react';
import { apiFetch, formatINR } from '@/lib/api';
import { LoadingRows, PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function WarehouseWorkspace() {
  const qc = useQueryClient();
  const [lowOnly, setLowOnly] = useState(false);
  const [tab, setTab] = useState<'balances' | 'movements' | 'receipts'>('balances');
  const [msg, setMsg] = useState('');

  const { data: balances, isLoading } = useQuery({
    queryKey: ['inventory-balances', lowOnly],
    queryFn: () =>
      apiFetch<Array<{ id: string; quantityOnHand: string; quantityReserved: string; avgUnitCost: string; totalValue: string; warehouse: { id: string; code: string; name: string }; product: { id: string; sku: string; name: string; category: string; reorderPoint: string } }>>(
        `/inventory/balances?lowStockOnly=${lowOnly}`
      ),
  });
  const { data: movements } = useQuery({
    queryKey: ['inventory-movements'],
    queryFn: () =>
      apiFetch<Array<{ id: string; movementType: string; quantityDelta: string; unitCost: string; totalCost: string; balanceAfter: string; referenceId: string; createdAt: string; warehouse: { code: string }; product: { sku: string; name: string } }>>(
        '/inventory/movements'
      ),
  });
  const { data: pos } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiFetch<Array<{ id: string; number: string; status: string; vendor: { name: string }; lines: Array<{ id: string; quantity: string; receivedQuantity: string; product: { sku: string; name: string } }> }>>('/purchase-orders'),
  });

  const receivePo = useMutation({
    mutationFn: (po: { id: string; lines: Array<{ id: string; quantity: string; receivedQuantity: string }> }) => {
      const remainingLines = po.lines
        .map((l) => ({ purchaseOrderLineId: l.id, quantityReceived: String(Number(l.quantity) - Number(l.receivedQuantity)) }))
        .filter((l) => Number(l.quantityReceived) > 0);
      return apiFetch('/goods-receipts', {
        method: 'POST',
        headers: { 'Idempotency-Key': `ui-gr-${po.id}-${Date.now()}` },
        body: JSON.stringify({ purchaseOrderId: po.id, lines: remainingLines }),
      });
    },
    onSuccess: () => {
      setMsg('Goods receipt posted! Weighted-average cost updated & balanced GL journal created.');
      void qc.invalidateQueries({ queryKey: ['inventory-balances'] });
      void qc.invalidateQueries({ queryKey: ['inventory-movements'] });
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const rows = balances ?? [];
  const totalVal = rows.reduce((s, r) => s + Number(r.totalValue), 0);
  const lowCount = rows.filter((r) => Number(r.quantityOnHand) <= Number(r.product.reorderPoint)).length;
  const approvedPos = (pos ?? []).filter((p) => p.status === 'APPROVED' || p.status === 'PARTIAL');

  return (
    <div>
      <PageHeader
        title="Warehouse & Inventory (WMS)"
        subtitle="Real-time Weighted-Average Cost (WAC) valuation, goods receipts, low-stock alerts & stock ledger."
        actions={
          <label className="inline-flex items-center gap-2 text-xs px-3 py-2 rounded-lg ex-card cursor-pointer">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="accent-tealx-500" />
            Low-stock only
          </label>
        }
      />

      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Tracked SKU Balances" value={rows.length} icon={<Package className="w-5 h-5" />} />
        <StatCard label="Inventory Valuation (WAC)" value={formatINR(totalVal)} icon={<Warehouse className="w-5 h-5" />} tone="blue" />
        <StatCard label="Low-Stock Alerts" value={lowCount} hint="At or below reorder point" icon={<AlertTriangle className="w-5 h-5" />} tone="amber" />
        <StatCard label="POs Ready to Receive" value={approvedPos.length} icon={<ArrowLeftRight className="w-5 h-5" />} tone="emerald" />
      </div>

      <div className="flex gap-2 mb-4">
        {[
          { id: 'balances', label: 'Stock Balances & Valuation' },
          { id: 'receipts', label: 'Receive Approved POs' },
          { id: 'movements', label: 'Immutable Stock Ledger' },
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

      {tab === 'balances' && (
        <div className="ex-card overflow-x-auto">
          {isLoading ? <div className="p-4"><LoadingRows /></div> : (
            <table className="w-full text-sm">
              <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
                <tr>
                  <th className="text-left p-3">Warehouse</th>
                  <th className="text-left p-3">SKU</th>
                  <th className="text-left p-3">Product</th>
                  <th className="text-right p-3">On Hand</th>
                  <th className="text-right p-3">Reserved</th>
                  <th className="text-right p-3">WAC Unit Cost</th>
                  <th className="text-right p-3">Total Value</th>
                  <th className="text-left p-3">Health</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {rows.slice(0, 60).map((b) => {
                  const isLow = Number(b.quantityOnHand) <= Number(b.product.reorderPoint);
                  return (
                    <tr key={b.id}>
                      <td className="p-3 font-mono text-xs">{b.warehouse.code}</td>
                      <td className="p-3 font-mono text-xs text-tealx-500">{b.product.sku}</td>
                      <td className="p-3">{b.product.name}</td>
                      <td className="p-3 text-right font-mono">{Number(b.quantityOnHand).toFixed(0)}</td>
                      <td className="p-3 text-right font-mono text-slate-400">{Number(b.quantityReserved).toFixed(0)}</td>
                      <td className="p-3 text-right font-mono">{formatINR(b.avgUnitCost)}</td>
                      <td className="p-3 text-right font-mono font-semibold">{formatINR(b.totalValue)}</td>
                      <td className="p-3">{isLow ? <StatusBadge status="PENDING" /> : <StatusBadge status="OK" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'receipts' && (
        <div className="space-y-3">
          {approvedPos.length === 0 ? (
            <div className="ex-card p-8 text-center text-sm text-slate-400">No approved purchase orders waiting for goods receipt.</div>
          ) : (
            approvedPos.map((po) => (
              <div key={po.id} className="ex-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="font-mono font-semibold text-tealx-400">{po.number}</p>
                  <p className="text-xs text-slate-400">{po.vendor.name} • {po.lines.length} line(s)</p>
                </div>
                <button onClick={() => receivePo.mutate(po)} disabled={receivePo.isPending} className="ex-btn-primary">
                  Post Goods Receipt (WAC + GL)
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'movements' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr>
                <th className="text-left p-3">Type</th>
                <th className="text-left p-3">Warehouse</th>
                <th className="text-left p-3">SKU</th>
                <th className="text-right p-3">Delta</th>
                <th className="text-right p-3">Balance After</th>
                <th className="text-right p-3">Value</th>
                <th className="text-left p-3">Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(movements ?? []).slice(0, 50).map((m) => (
                <tr key={m.id}>
                  <td className="p-3"><StatusBadge status={m.movementType} /></td>
                  <td className="p-3 font-mono text-xs">{m.warehouse.code}</td>
                  <td className="p-3 font-mono text-xs">{m.product.sku}</td>
                  <td className={`p-3 text-right font-mono font-semibold ${Number(m.quantityDelta) < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {Number(m.quantityDelta) > 0 ? '+' : ''}{Number(m.quantityDelta).toFixed(0)}
                  </td>
                  <td className="p-3 text-right font-mono">{Number(m.balanceAfter).toFixed(0)}</td>
                  <td className="p-3 text-right font-mono">{formatINR(m.totalCost)}</td>
                  <td className="p-3 font-mono text-xs text-slate-400">{m.referenceId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
