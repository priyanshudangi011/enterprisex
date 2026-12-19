'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  Building2,
  ClipboardCheck,
  Command,
  Landmark,
  LogOut,
  Menu,
  Moon,
  Package,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, setAccessToken, type UserProfile } from '@/lib/api';
import { BrandLogo } from './BrandLogo';
import { useTheme } from './Providers';
import { AiAssistantDrawer } from './AiAssistantDrawer';

const NAV_ITEMS = [
  { href: '/workspace/procurement', label: 'Procurement', icon: ShoppingCart, role: 'P2P' },
  { href: '/workspace/warehouse', label: 'Warehouse', icon: Package, role: 'WMS' },
  { href: '/workspace/sales', label: 'Sales & O2C', icon: TrendingUp, role: 'O2C' },
  { href: '/workspace/finance', label: 'Finance & GL', icon: Landmark, role: 'FIN' },
  { href: '/workspace/manager', label: 'Approvals & BI', icon: ClipboardCheck, role: 'MGR' },
  { href: '/workspace/admin', label: 'Administration', icon: ShieldCheck, role: 'ADM' },
];

export function ErpShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedWh, setSelectedWh] = useState('ALL');

  const { data: user, isLoading, isError } = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<UserProfile>('/auth/me'),
    retry: false,
  });

  const { data: notifications } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<Array<{ id: string; title: string; message: string; severity: string; isRead: boolean }>>('/notifications'),
    enabled: Boolean(user),
  });

  const { data: searchResults } = useQuery({
    queryKey: ['global-search', searchTerm],
    queryFn: () =>
      apiFetch<{
        vendors: Array<{ id: string; name: string; code: string }>;
        customers: Array<{ id: string; name: string; code: string }>;
        products: Array<{ id: string; name: string; sku: string }>;
        purchaseOrders: Array<{ id: string; number: string }>;
      }>(`/search?q=${encodeURIComponent(searchTerm)}`),
    enabled: cmdOpen && searchTerm.trim().length >= 2,
  });

  useEffect(() => {
    if (isError) {
      router.replace('/login');
    }
  }, [isError, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAccessToken(null);
    router.replace('/login');
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-navy-950 text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <BrandLogo size={42} />
          <p className="text-sm text-slate-400">Loading EnterpriseX workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text)]">
      {/* Mobile overlay */}
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-navy-900 text-slate-200 border-r border-navy-700 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-navy-700">
          <Link href="/" className="hover:opacity-90">
            <BrandLogo size={30} />
          </Link>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden p-1 text-slate-400" aria-label="Close sidebar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-3 py-3 border-b border-navy-800">
          <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-navy-800/80 border border-navy-700">
            <Building2 className="w-4 h-4 text-tealx-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{user.organization.name}</p>
              <p className="text-[10px] text-slate-400 truncate">{user.branch?.name || 'All Branches'}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" aria-label="Workspace navigation">
          <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">Workspaces</p>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-tealx-500/15 text-tealx-400 border border-tealx-500/30'
                    : 'text-slate-300 hover:bg-navy-800 hover:text-white border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-navy-800 text-slate-400">{item.role}</span>
              </Link>
            );
          })}

          <div className="pt-4">
            <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">Intelligence</p>
            <button
              onClick={() => {
                setSidebarOpen(false);
                setAiOpen(true);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-tealx-300 bg-tealx-500/10 hover:bg-tealx-500/20 border border-tealx-500/25 transition"
            >
              <Sparkles className="w-4 h-4" />
              AI ERP Assistant
            </button>
          </div>
        </nav>

        <div className="p-3 border-t border-navy-700 space-y-2">
          <div className="px-2.5 py-2 rounded-lg bg-navy-800/60">
            <p className="text-xs font-semibold truncate">{user.fullName}</p>
            <p className="text-[11px] text-tealx-400 truncate">{user.role.replaceAll('_', ' ')}</p>
          </div>
          <button
            onClick={() => void logout()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-rose-500/15 hover:text-rose-400 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 bg-[var(--surface)]/95 backdrop-blur border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg hover:bg-slate-200/50 dark:hover:bg-navy-800" aria-label="Open menu">
              <Menu className="w-5 h-5" />
            </button>
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] text-xs text-slate-500 dark:text-slate-400 hover:border-tealx-500 transition w-64"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="flex-1 text-left">Search orders, SKUs, vendors...</span>
              <kbd className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-navy-900 border border-[var(--border)]">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {user.warehouses && user.warehouses.length > 0 && (
              <select
                value={selectedWh}
                onChange={(e) => setSelectedWh(e.target.value)}
                aria-label="Select warehouse"
                className="hidden md:block ex-input py-1.5 text-xs"
              >
                <option value="ALL">All Authorized Warehouses</option>
                {user.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={() => setAiOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-tealx-500/15 text-tealx-600 dark:text-tealx-400 border border-tealx-500/30 hover:bg-tealx-500/25"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI</span>
            </button>

            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="p-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-navy-800 relative"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {(user.unreadNotifications ?? 0) > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-tealx-500" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 ex-card shadow-xl p-3 z-50">
                  <p className="text-xs font-semibold mb-2">Notifications</p>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {(notifications ?? []).length === 0 ? (
                      <p className="text-xs text-slate-400 py-3 text-center">No notifications</p>
                    ) : (
                      (notifications ?? []).map((n) => (
                        <div key={n.id} className="p-2 rounded-lg bg-[var(--surface-muted)] text-xs">
                          <p className="font-semibold">{n.title}</p>
                          <p className="text-slate-500 dark:text-slate-400 mt-0.5">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button onClick={toggleTheme} className="p-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-navy-800" aria-label="Toggle theme">
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Educational Banner */}
        <div className="px-4 sm:px-6 py-1.5 bg-tealx-600/10 border-b border-tealx-500/20 text-[11px] text-tealx-700 dark:text-tealx-300 flex items-center justify-between gap-2">
          <span>Educational ERP Sandbox — synthetic business data only. Not certified accounting/tax software; no real payments.</span>
          <span className="hidden md:inline font-mono opacity-80">v1.0.0 • {user.organization.slug}</span>
        </div>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {/* Command Palette */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4 bg-black/50 backdrop-blur-[1px]" onClick={() => setCmdOpen(false)}>
          <div className="w-full max-w-xl ex-card shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border)]">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                autoFocus
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search vendors, customers, SKUs, PO numbers or jump to workspace..."
                className="flex-1 bg-transparent outline-none text-sm"
              />
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] text-slate-400">ESC</kbd>
            </div>
            <div className="p-2 max-h-80 overflow-y-auto space-y-1">
              <p className="px-2 py-1 text-[10px] uppercase tracking-wider text-slate-400">Quick Navigation</p>
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.href}
                  onClick={() => {
                    setCmdOpen(false);
                    router.push(item.href);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-tealx-500/10 flex items-center justify-between"
                >
                  <span>{item.label}</span>
                  <span className="text-xs text-slate-400">{item.role}</span>
                </button>
              ))}
              {searchResults && (
                <div className="pt-2 border-t border-[var(--border)]">
                  {searchResults.vendors.map((v) => (
                    <div key={v.id} className="px-3 py-1.5 text-xs flex justify-between">
                      <span>Vendor: {v.name}</span>
                      <span className="text-slate-400 font-mono">{v.code}</span>
                    </div>
                  ))}
                  {searchResults.products.map((p) => (
                    <div key={p.id} className="px-3 py-1.5 text-xs flex justify-between">
                      <span>Product: {p.name}</span>
                      <span className="text-slate-400 font-mono">{p.sku}</span>
                    </div>
                  ))}
                  {searchResults.purchaseOrders.map((po) => (
                    <div key={po.id} className="px-3 py-1.5 text-xs flex justify-between">
                      <span>PO: {po.number}</span>
                      <span className="text-tealx-400">Order</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(false)} />
    </div>
  );
}
