'use client';

import React from 'react';
import { Inbox } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'teal',
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ReactNode;
  tone?: 'teal' | 'blue' | 'amber' | 'rose' | 'emerald';
}) {
  const toneClass: Record<string, string> = {
    teal: 'bg-tealx-500/10 text-tealx-500',
    blue: 'bg-sky-500/10 text-sky-400',
    amber: 'bg-amber-500/10 text-amber-400',
    rose: 'bg-rose-500/10 text-rose-400',
    emerald: 'bg-emerald-500/10 text-emerald-400',
  };
  return (
    <div className="ex-card p-4 flex items-start justify-between gap-3 hover:border-tealx-500/40 transition">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
        <p className="text-2xl font-bold mt-1.5 tracking-tight">{value}</p>
        {hint && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{hint}</p>}
      </div>
      <div className={`p-2.5 rounded-xl shrink-0 ${toneClass[tone]}`}>{icon}</div>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  let cls = 'bg-slate-500/15 text-slate-400 border-slate-500/30';
  if (['APPROVED', 'COMPLETED', 'MATCHED', 'POSTED', 'SETTLED', 'OK', 'PUBLISHED', 'PASSED'].includes(s)) {
    cls = 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
  } else if (['PENDING', 'PENDING_APPROVAL', 'AWAITING_APPROVAL', 'PARTIAL', 'TOLERANCE_WARNING', 'RUNNING'].includes(s)) {
    cls = 'bg-amber-500/15 text-amber-400 border-amber-500/30';
  } else if (['REJECTED', 'MISMATCH_BLOCKED', 'BLOCKED', 'FAILED', 'DEAD_LETTER', 'CLOSED', 'REVOKED'].includes(s)) {
    cls = 'bg-rose-500/15 text-rose-400 border-rose-500/30';
  } else if (['DRAFT', 'OPEN', 'ACTIVE', 'INFO'].includes(s)) {
    cls = 'bg-sky-500/15 text-sky-400 border-sky-500/30';
  }
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cls}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}

export function LoadingRows({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2.5 animate-pulse">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-10 rounded-lg bg-slate-200 dark:bg-navy-800" />
      ))}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-slate-400 text-sm gap-2">
      <Inbox className="w-8 h-8 opacity-50" />
      <p>{message}</p>
    </div>
  );
}
