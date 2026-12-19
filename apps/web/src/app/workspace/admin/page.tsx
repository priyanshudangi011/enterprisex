'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, Cpu, RotateCw, ShieldCheck, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { PageHeader, StatCard, StatusBadge } from '@/components/UiPrimitives';

export default function AdminWorkspace() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'governance' | 'users' | 'audit' | 'jobs'>('governance');
  const [msg, setMsg] = useState('');

  const { data: health } = useQuery({
    queryKey: ['system-health'],
    queryFn: () =>
      apiFetch<{ api: { ok: boolean; uptimeSeconds: number }; database: { ok: boolean }; financeEngine: { ok: boolean }; biAiService: { ok: boolean }; redisConfigured: boolean }>('/admin/system-health'),
  });
  const { data: governance } = useQuery({
    queryKey: ['governance'],
    queryFn: () =>
      apiFetch<{
        featureFlags: Array<{ id: string; key: string; enabled: boolean; description: string }>;
        promptVersions: Array<{ id: string; name: string; version: string; isActive: boolean; description: string }>;
        knowledgeDocs: Array<{ id: string; title: string; category: string; allowedRoles: string[]; isRevoked: boolean }>;
      }>('/admin/governance'),
  });
  const { data: users } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<Array<{ id: string; user: { fullName: string; email: string; jobTitle: string }; role: { code: string }; branch?: { code: string } }>>('/admin/users'),
  });
  const { data: audit } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<Array<{ id: string; action: string; entityType: string; actorRole: string; createdAt: string; actor?: { fullName: string } }>>('/admin/audit-logs'),
  });
  const { data: jobsData } = useQuery({
    queryKey: ['admin-jobs'],
    queryFn: () =>
      apiFetch<{
        outbox: Array<{ id: string; eventType: string; status: string; attempts: number; lastError?: string }>;
        jobs: Array<{ id: string; queueName: string; jobName: string; status: string; attempts: number }>;
      }>('/admin/jobs'),
  });

  const toggleFlag = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiFetch(`/admin/feature-flags/${key}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
    onSuccess: () => {
      setMsg('Feature flag updated and recorded in Audit Log.');
      void qc.invalidateQueries({ queryKey: ['governance'] });
    },
    onError: (e: Error) => setMsg(`Error: ${e.message}`),
  });

  const replayOutbox = useMutation({
    mutationFn: (id: string) => apiFetch(`/admin/outbox/${id}/replay`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Outbox event re-queued for durable worker replay.');
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
    },
  });

  return (
    <div>
      <PageHeader
        title="ERP Administration & Governance"
        subtitle="System health, AI kill switch, prompt versioning, RBAC users, audit trail & outbox jobs."
      />
      {msg && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-tealx-500/10 border border-tealx-500/30 text-sm flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-xs text-slate-400">Dismiss</button>
        </div>
      )}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Express API" value={health?.api.ok ? 'HEALTHY' : 'CHECK'} hint={`Uptime ${health?.api.uptimeSeconds ?? 0}s`} icon={<Activity className="w-5 h-5" />} tone="emerald" />
        <StatCard label="PostgreSQL DB" value={health?.database.ok ? 'CONNECTED' : 'CHECK'} icon={<ShieldCheck className="w-5 h-5" />} tone="blue" />
        <StatCard label="Python Finance" value={health?.financeEngine.ok ? 'ONLINE' : 'FALLBACK'} icon={<Cpu className="w-5 h-5" />} tone={health?.financeEngine.ok ? 'emerald' : 'amber'} />
        <StatCard label="BI & AI Service" value={health?.biAiService.ok ? 'ONLINE' : 'FALLBACK'} icon={<Bot className="w-5 h-5" />} tone={health?.biAiService.ok ? 'emerald' : 'amber'} />
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {[
          { id: 'governance', label: 'AI Kill Switch & Prompts' },
          { id: 'users', label: 'Users & Roles' },
          { id: 'audit', label: 'Audit Logs' },
          { id: 'jobs', label: 'Outbox & Jobs' },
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

      {tab === 'governance' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="ex-card p-5 space-y-3">
            <h3 className="font-semibold">Feature Flags &amp; AI Kill Switches</h3>
            {(governance?.featureFlags ?? []).map((f) => (
              <div key={f.id} className="p-3 rounded-lg bg-[var(--surface-muted)] flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-xs font-semibold">{f.key}</p>
                  <p className="text-xs text-slate-400">{f.description}</p>
                </div>
                <button
                  onClick={() => toggleFlag.mutate({ key: f.key, enabled: !f.enabled })}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                    f.enabled ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                  }`}
                >
                  {f.enabled ? 'ENABLED' : 'KILLED'}
                </button>
              </div>
            ))}
          </div>

          <div className="ex-card p-5 space-y-3">
            <h3 className="font-semibold">Versioned AI Prompts &amp; RAG Library</h3>
            {(governance?.promptVersions ?? []).map((p) => (
              <div key={p.id} className="p-3 rounded-lg bg-[var(--surface-muted)] flex items-center justify-between">
                <div>
                  <p className="font-mono text-xs font-semibold">{p.name}@{p.version}</p>
                  <p className="text-xs text-slate-400">{p.description}</p>
                </div>
                <StatusBadge status={p.isActive ? 'ACTIVE' : 'DRAFT'} />
              </div>
            ))}
            <div className="pt-2 border-t border-[var(--border)]">
              <p className="text-xs font-semibold mb-2">Authorized Knowledge Documents ({governance?.knowledgeDocs.length ?? 0})</p>
              <div className="space-y-1.5">
                {(governance?.knowledgeDocs ?? []).map((d) => (
                  <div key={d.id} className="text-xs flex justify-between gap-2 py-1">
                    <span className="truncate">{d.title}</span>
                    <span className="text-slate-400 shrink-0">{d.allowedRoles.length} roles</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr><th className="text-left p-3">Name</th><th className="text-left p-3">Email</th><th className="text-left p-3">Role</th><th className="text-left p-3">Branch</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(users ?? []).map((m) => (
                <tr key={m.id}>
                  <td className="p-3 font-medium flex items-center gap-2"><Users className="w-3.5 h-3.5 text-tealx-500" /> {m.user.fullName}</td>
                  <td className="p-3 font-mono text-xs">{m.user.email}</td>
                  <td className="p-3"><StatusBadge status={m.role.code} /></td>
                  <td className="p-3 text-xs">{m.branch?.code || 'ALL'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr><th className="text-left p-3">Time</th><th className="text-left p-3">Action</th><th className="text-left p-3">Entity</th><th className="text-left p-3">Actor</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(audit ?? []).map((l) => (
                <tr key={l.id}>
                  <td className="p-3 font-mono text-xs text-slate-400">{new Date(l.createdAt).toLocaleString()}</td>
                  <td className="p-3 font-mono text-xs text-tealx-400">{l.action}</td>
                  <td className="p-3 text-xs">{l.entityType}</td>
                  <td className="p-3 text-xs">{l.actor?.fullName || l.actorRole || 'system'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'jobs' && (
        <div className="ex-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[var(--border)] text-xs uppercase text-slate-400">
              <tr><th className="text-left p-3">Event Type</th><th className="text-left p-3">Status</th><th className="text-right p-3">Attempts</th><th className="text-right p-3">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {(jobsData?.outbox ?? []).map((ev) => (
                <tr key={ev.id}>
                  <td className="p-3 font-mono text-xs">{ev.eventType}</td>
                  <td className="p-3"><StatusBadge status={ev.status} /></td>
                  <td className="p-3 text-right font-mono">{ev.attempts}</td>
                  <td className="p-3 text-right">
                    <button onClick={() => replayOutbox.mutate(ev.id)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/15 text-sky-400 text-xs font-semibold">
                      <RotateCw className="w-3 h-3" /> Replay
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
