'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Landmark,
  Lock,
  Package,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';

const WORKSPACES = [
  { title: 'Procurement', desc: 'Vendors, PRs, POs, approvals, supplier scorecards & 3-way matching.', icon: ShoppingCart, href: '/login' },
  { title: 'Warehouse & WMS', desc: 'Goods receipts, WAC valuation, transfers, adjustments & low-stock alerts.', icon: Package, href: '/login' },
  { title: 'Sales & O2C', desc: 'Quotations, sales orders, row-locked stock reservation, shipments & credit notes.', icon: TrendingUp, href: '/login' },
  { title: 'Finance & GL', desc: 'Double-entry engine, immutable posted journals, TB/P&L/BS & closed periods.', icon: Landmark, href: '/login' },
  { title: 'Department Manager', desc: 'Approval inbox, monetary limits, budget vs actual & executive BI.', icon: ClipboardCheck, href: '/login' },
  { title: 'ERP Administration', desc: 'RBAC, audit trail, outbox jobs, AI kill switch & prompt governance.', icon: ShieldCheck, href: '/login' },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-navy-950 text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-navy-800 bg-navy-950/85 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <BrandLogo size={32} />
          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-300">
            <a href="#workspaces" className="hover:text-tealx-400 transition">Workspaces</a>
            <a href="#architecture" className="hover:text-tealx-400 transition">Architecture</a>
            <a href="#ai" className="hover:text-tealx-400 transition">AI & Governance</a>
          </nav>
          <div className="flex items-center gap-3">
            <Link href="/login" className="ex-btn-primary inline-flex items-center gap-1.5">
              Launch ERP <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(20,184,166,0.16),transparent_45%),radial-gradient(circle_at_bottom_left,rgba(14,165,233,0.10),transparent_40%)]" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-16 pb-20 grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-tealx-500/15 text-tealx-400 border border-tealx-500/30">
              <CheckCircle2 className="w-3.5 h-3.5" /> Project 08 • Educational Enterprise ERP
            </span>
            <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight leading-tight mt-5">
              Integrated Finance, Procurement, Inventory &amp; Sales — <span className="text-tealx-400">Engineered for Integrity.</span>
            </h1>
            <p className="mt-5 text-slate-300 text-base sm:text-lg leading-relaxed max-w-xl">
              EnterpriseX unites double-entry PostgreSQL accounting, transactional Purchase-to-Pay &amp; Order-to-Cash workflows, a deterministic Python Decimal engine, FastAPI analytics, RBAC-scoped RAG, and a bounded human-in-the-loop PR agent.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login" className="ex-btn-primary px-6 py-3 text-base inline-flex items-center gap-2">
                Open Workspace Console <ArrowRight className="w-4 h-4" />
              </Link>
              <a href="#architecture" className="px-6 py-3 rounded-lg border border-navy-600 text-slate-200 hover:border-tealx-500 transition text-base font-medium">
                Explore Architecture
              </a>
            </div>
            <p className="mt-5 text-xs text-slate-500">
              Synthetic data only • Zero real banking transactions • Default deterministic mock AI provider (zero API cost).
            </p>
          </div>

          {/* Dashboard Preview Mock */}
          <div className="rounded-2xl border border-navy-700 bg-navy-900/90 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-navy-700 pb-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
                <span className="ml-2 text-xs text-slate-400 font-mono">meridian-industrial / FY2026-Q4</span>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold">
                LEDGER BALANCED
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Double-Entry Precision', val: 'Decimal(18,2)', sub: 'Zero float drift' },
                { label: 'Matching Tolerance', val: '2.00% Cap', sub: 'PO ↔ GR ↔ Invoice' },
                { label: 'Inventory Valuation', val: 'WAC Method', sub: 'Row-locked stock' },
                { label: 'Agent Governance', val: 'HITL Enforced', sub: '7 typed MCP tools' },
              ].map((card) => (
                <div key={card.label} className="rounded-xl bg-navy-800 border border-navy-700 p-3.5">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">{card.label}</p>
                  <p className="text-lg font-bold text-tealx-400 mt-1">{card.val}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{card.sub}</p>
                </div>
              ))}
            </div>
            <div className="rounded-xl bg-navy-800/70 border border-navy-700 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-slate-200">End-to-End Purchase-to-Pay Pipeline</p>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {['PR', 'PO', 'Manager Approval', 'Goods Receipt', 'WAC Post', '3-Way Match', 'Sandbox Payment', 'GL Journal'].map((step, i) => (
                  <React.Fragment key={step}>
                    <span className="px-2 py-1 rounded-md bg-tealx-500/15 text-tealx-300 border border-tealx-500/30">{step}</span>
                    {i < 7 && <span className="text-slate-500">→</span>}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6 Workspaces */}
      <section id="workspaces" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-navy-800">
        <div className="max-w-2xl mb-10">
          <h2 className="text-3xl font-bold tracking-tight">Six Dedicated Role Workspaces</h2>
          <p className="text-slate-400 mt-2">Every role operates inside strict organization, branch, department, and separation-of-duties boundaries.</p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {WORKSPACES.map((ws) => {
            const Icon = ws.icon;
            return (
              <Link key={ws.title} href={ws.href} className="group rounded-xl border border-navy-700 bg-navy-900 p-5 hover:border-tealx-500/60 transition">
                <div className="w-10 h-10 rounded-lg bg-tealx-500/15 text-tealx-400 flex items-center justify-center mb-4">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-semibold text-lg group-hover:text-tealx-400 transition">{ws.title}</h3>
                <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">{ws.desc}</p>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Architecture */}
      <section id="architecture" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-navy-800">
        <div className="grid md:grid-cols-3 gap-6">
          <div className="rounded-xl border border-navy-700 bg-navy-900 p-6">
            <Database className="w-6 h-6 text-tealx-400 mb-3" />
            <h3 className="font-semibold text-lg">PostgreSQL Authoritative Core</h3>
            <p className="text-sm text-slate-400 mt-2">
              50+ normalized relational models with composite tenant-aware foreign keys, CHECK constraints, immutable journal triggers, and closed-period guards.
            </p>
          </div>
          <div className="rounded-xl border border-navy-700 bg-navy-900 p-6">
            <Lock className="w-6 h-6 text-tealx-400 mb-3" />
            <h3 className="font-semibold text-lg">Zero-Trust ERP Security</h3>
            <p className="text-sm text-slate-400 mt-2">
              Short-lived JWTs, rotating refresh tokens with reuse detection, CSRF double-submit cookies, idempotency keys, HMAC webhooks, and non-bypassable SoD.
            </p>
          </div>
          <div id="ai" className="rounded-xl border border-navy-700 bg-navy-900 p-6">
            <Bot className="w-6 h-6 text-tealx-400 mb-3" />
            <h3 className="font-semibold text-lg">Grounded AI &amp; Bounded Agents</h3>
            <p className="text-sm text-slate-400 mt-2">
              English, Hindi &amp; Hinglish assistant, pre-retrieval RBAC-filtered RAG with prompt-injection sanitization, kill switch, and checkpointed PR agent.
            </p>
          </div>
        </div>
      </section>

      <footer className="border-t border-navy-800 py-8 text-center text-xs text-slate-500">
        EnterpriseX ERP • Integrated Finance, Procurement, Inventory &amp; Sales • Educational &amp; Synthetic Data Only
      </footer>
    </div>
  );
}
