import type { AuthSession } from '../types';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-json
    }
    throw new Error(msg);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return undefined as T;
}

export async function downloadAuthorizedFile(path: string, fallbackFilename: string): Promise<void> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(path, { credentials: 'same-origin', headers });
  if (!res.ok) {
    let msg = 'Download failed.';
    try {
      const err = await res.json();
      if (err?.error) msg = err.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatINR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function getDaysRemaining(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export function hasPerm(session: AuthSession | null, perm: string): boolean {
  if (!session) return false;
  if (session.user.role === 'ADMIN') return true;
  return session.permissions.includes(perm);
}

export const STAGE_LABELS: Record<string, string> = {
  REGISTERED: 'Tender Registration',
  ELIGIBILITY_REVIEW: 'Eligibility Review',
  GO_NOGO_DECISION: 'Go / No-Go Decision',
  NO_GO_CLOSED: 'Closed (No-Go)',
  OEM_COORDINATION: 'OEM Coordination',
  PURCHASE_INQUIRY: 'Purchase Inquiry',
  QUOTATION_COLLECTION: 'OEM Quotations',
  PRICING_VERIFICATION_SE: 'Senior Exec Verification',
  PRICING_VERIFICATION_PM: 'Purchase Mgr Verification',
  COMPARATIVE_AND_SALE_PRICE: 'Comparative & Sale Sheet',
  BOSS_APPROVAL: 'Boss Final Approval',
  SALES_REVIEW: 'Sales Individual Review',
  PRICING_REVISION: 'Pricing Revision (Objection)',
  TENDER_PREPARATION: 'Tender Preparation',
  SUBMITTED: 'Submitted on GeM',
  EVALUATION: 'Evaluation & L1 Result',
  PROCESS_COMPLETED: 'Process Completed',
};

export const ROLE_DISPLAY: Record<string, string> = {
  EXECUTIVE: 'Executive',
  SENIOR_EXECUTIVE: 'Senior Executive',
  PURCHASE_MANAGER: 'Purchase Manager',
  PURCHASE_EXECUTIVE: 'Purchase Executive',
  BOSS: 'Boss / Final Approver',
  SALES_INDIVIDUAL: 'Sales Individual',
  ADMIN: 'Admin',
};
