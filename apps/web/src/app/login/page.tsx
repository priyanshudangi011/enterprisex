'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, ShieldAlert } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { apiFetch, roleRoute, setAccessToken, type UserProfile } from '@/lib/api';

const ROLE_EMAILS = [
  { label: 'Procurement Officer', email: 'procurement@meridian.example.com' },
  { label: 'Warehouse Operator', email: 'warehouse@meridian.example.com' },
  { label: 'Sales User', email: 'sales@meridian.example.com' },
  { label: 'Finance Officer', email: 'finance@meridian.example.com' },
  { label: 'Department Manager', email: 'manager@meridian.example.com' },
  { label: 'ERP Administrator', email: 'admin@meridian.example.com' },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('evaluator@meridian.example.com');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e: React.FormEvent, overrideEmail?: string, overridePassword?: string) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ accessToken: string; user: UserProfile }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: overrideEmail ?? email,
          password: overridePassword ?? password,
        }),
      });
      setAccessToken(data.accessToken);
      router.push(roleRoute(data.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy-950 text-slate-100 flex flex-col justify-center items-center px-4 py-10">
      <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-tealx-400 mb-6">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to EnterpriseX Home
      </Link>

      <div className="w-full max-w-md rounded-2xl border border-navy-700 bg-navy-900 p-7 shadow-2xl">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandLogo size={38} />
          <h1 className="text-xl font-bold mt-4">Sign in to your ERP Workspace</h1>
          <p className="text-xs text-slate-400 mt-1">
            Protected by short-lived JWTs, rotating refresh cookies &amp; CSRF defense
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-300 mb-1.5">Work Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-navy-800 border border-navy-600 text-sm text-white outline-none focus:border-tealx-500"
                placeholder="name@meridian.example.com"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                id="password"
                type={showPw ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-10 py-2 rounded-lg bg-navy-800 border border-navy-600 text-sm text-white outline-none focus:border-tealx-500"
                placeholder="Enter password"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-200"
                aria-label="Toggle password visibility"
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button type="submit" disabled={loading} className="w-full ex-btn-primary py-2.5">
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-5 pt-5 border-t border-navy-700 space-y-3">
          <button
            type="button"
            disabled={loading}
            onClick={(e) => void handleLogin(e, 'evaluator@meridian.example.com', 'ChangeMe_Eval2026!')}
            className="w-full py-2 px-3 rounded-lg border border-tealx-500/40 bg-tealx-500/10 text-tealx-300 hover:bg-tealx-500/20 text-xs font-semibold transition"
          >
            Continue as Synthetic Evaluator (Read-Only Demo)
          </button>

          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-2">Role account emails (select to prefill email)</p>
            <div className="grid grid-cols-2 gap-1.5">
              {ROLE_EMAILS.map((r) => (
                <button
                  key={r.email}
                  type="button"
                  onClick={() => setEmail(r.email)}
                  className="text-left text-[11px] px-2 py-1.5 rounded bg-navy-800 hover:bg-navy-700 border border-navy-700 text-slate-300 truncate"
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
