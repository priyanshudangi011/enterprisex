export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4080/api/v1').replace(/\/$/, '');

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  jobTitle?: string | null;
  role: string;
  permissions: string[];
  organization: { id: string; slug: string; name: string; currencyCode: string };
  branch?: { id: string; code: string; name: string } | null;
  department?: { id: string; code: string; name: string } | null;
  allowedWarehouseIds?: string[];
  warehouses?: Array<{ id: string; code: string; name: string; branchId: string }>;
  unreadNotifications?: number;
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem('ex_access_token');
}

export function setAccessToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) window.sessionStorage.setItem('ex_access_token', token);
  else window.sessionStorage.removeItem('ex_access_token');
}

function getCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(/(?:^|;\s*)ex_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export class ApiClientError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const csrf = getCsrfCookie();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (csrf && init.method && !['GET', 'HEAD', 'OPTIONS'].includes(init.method.toUpperCase())) {
    headers.set('X-CSRF-Token', csrf);
  }

  const res = await fetch(`${API_BASE}${path.startsWith('/') ? path : '/' + path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 204) return undefined as T;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    if (!res.ok) throw new ApiClientError(res.status, 'EXPORT_ERROR', 'Failed to export CSV.');
    return (await res.text()) as unknown as T;
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const err = json.error || {};
    throw new ApiClientError(res.status, err.code || 'API_ERROR', err.message || `Request failed (${res.status})`);
  }
  return json.data as T;
}

export function formatINR(value: string | number | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '₹0.00';
  return '₹' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function roleRoute(role: string): string {
  const map: Record<string, string> = {
    PROCUREMENT_OFFICER: '/workspace/procurement',
    WAREHOUSE_OPERATOR: '/workspace/warehouse',
    SALES_USER: '/workspace/sales',
    FINANCE_OFFICER: '/workspace/finance',
    DEPARTMENT_MANAGER: '/workspace/manager',
    ERP_ADMIN: '/workspace/admin',
    EVALUATOR_DEMO: '/workspace/manager',
  };
  return map[role] || '/workspace/manager';
}

export function downloadCsv(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
