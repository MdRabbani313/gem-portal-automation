import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Calendar, CheckCircle2, Clock, FileWarning, Plus, RefreshCw } from 'lucide-react';
import { apiRequest, formatINR, formatShortDate, getDaysRemaining, ROLE_DISPLAY, STAGE_LABELS } from '../lib/api';
import type { AuthSession } from '../types';

interface DashboardPayload {
  role: string;
  canViewFinancial: boolean;
  kpis: Record<string, number>;
  pipelineByStage: { stage: string; count: number; total_value: number }[];
  upcomingDeadlines: {
    id: number;
    internal_tender_id: string;
    gem_bid_number: string;
    title: string;
    department_org: string;
    bid_end_date: string;
    stage: string;
    status: string;
    estimated_value: number;
    assigned_executive_name: string | null;
  }[];
  myTasks: {
    id: number;
    tender_id: number;
    task_name: string;
    due_date: string | null;
    status: string;
    internal_tender_id: string;
    title: string;
  }[];
  teamPerformance: {
    id: number;
    name: string;
    role: string;
    assigned_tenders: number;
    go_tenders: number;
    won_tenders: number;
  }[];
  valueOverview: {
    active_pipeline_value: number;
    submitted_value: number;
    awarded_value: number;
  };
  expiringOems: {
    id: number;
    oem_name: string;
    authorization_validity: string;
    contact_person: string;
  }[];
}

interface DashboardViewProps {
  session: AuthSession;
  onOpenTender: (tenderId: number, initialTab?: string) => void;
  onNavigate: (module: string) => void;
}

export function DashboardView({ session, onOpenTender, onNavigate }: DashboardViewProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<DashboardPayload>('/api/dashboard');
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-5 text-sm">
        {error || 'Dashboard data unavailable.'}
      </div>
    );
  }

  const role = session.user.role;
  const k = data.kpis;

  // Build role-specific KPI cards
  let kpiCards: { label: string; value: number | string; sub: string; actionModule?: string }[] = [];

  if (role === 'EXECUTIVE' || role === 'SENIOR_EXECUTIVE') {
    kpiCards = [
      { label: 'Tenders Registered', value: k.totalTenders, sub: `${k.pendingDecision} awaiting Go/No-Go`, actionModule: 'tenders' },
      { label: 'GO / NO-GO Split', value: `${k.goCount} / ${k.noGoCount}`, sub: 'Approved vs Closed No-Go', actionModule: 'tenders' },
      { label: 'OEM Coordination Pending', value: k.oemPending, sub: `${k.inquiryPending} awaiting inquiry`, actionModule: 'oems' },
      { label: role === 'SENIOR_EXECUTIVE' ? 'SE Verifications Pending' : 'Ready for Preparation', value: role === 'SENIOR_EXECUTIVE' ? k.verificationPending : k.readyForPrep, sub: 'Active execution queue', actionModule: role === 'SENIOR_EXECUTIVE' ? 'pricing' : 'preparation' },
    ];
  } else if (role === 'PURCHASE_MANAGER' || role === 'PURCHASE_EXECUTIVE') {
    kpiCards = [
      { label: 'New Purchase Inquiries', value: k.newInquiries, sub: `${k.assignedInquiries} currently assigned`, actionModule: 'purchase' },
      { label: 'Quotations Pending', value: k.quotationsPending, sub: 'Awaiting OEM pricing input', actionModule: 'purchase' },
      { label: 'Pricing Verification', value: k.verificationPending, sub: 'SE & PM review queue', actionModule: 'pricing' },
      { label: 'Comparative & Revisions', value: k.comparativePending + k.pricingRevisions, sub: `${k.pricingRevisions} from Sales objections`, actionModule: 'pricing' },
    ];
  } else if (role === 'SALES_INDIVIDUAL') {
    kpiCards = [
      { label: 'Pending Price Reviews', value: k.salesReviewPending, sub: 'Boss-approved selling prices', actionModule: 'sales-review' },
      { label: 'Accepted Prices', value: k.salesAccepted, sub: 'Cleared for bid preparation', actionModule: 'preparation' },
      { label: 'Objections Raised', value: k.salesObjections, sub: `${k.pricingRevisions} in revision loop`, actionModule: 'sales-review' },
      { label: 'Ready for Preparation', value: k.readyForPrep, sub: 'Active bid assembly stage', actionModule: 'preparation' },
    ];
  } else {
    // BOSS / ADMIN Management Dashboard
    const totalDecided = k.goCount + k.noGoCount;
    const goRatio = totalDecided > 0 ? Math.round((k.goCount / totalDecided) * 100) : 0;
    kpiCards = [
      { label: 'Active Tenders', value: k.activeTenders, sub: `${k.totalTenders} total · ${goRatio}% GO ratio`, actionModule: 'tenders' },
      { label: 'Pending Approvals', value: k.bossApprovalPending + k.verificationPending, sub: `${k.bossApprovalPending} awaiting Boss final sign-off`, actionModule: 'approvals' },
      { label: 'Submitted on GeM', value: k.submittedCount, sub: `${k.salesReviewPending} in Sales review`, actionModule: 'submissions' },
      { label: 'Awarded vs Lost', value: `${k.awardedCount} / ${k.lostCount}`, sub: 'Closed & evaluated outcomes', actionModule: 'evaluation' },
    ];
  }

  const maxStageCount = Math.max(1, ...data.pipelineByStage.map((s) => s.count));

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {ROLE_DISPLAY[role] || role} Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live operational overview for {session.user.name} · {session.user.department}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
          {(role === 'EXECUTIVE' || role === 'SENIOR_EXECUTIVE' || role === 'ADMIN') && (
            <button
              type="button"
              onClick={() => onNavigate('tenders')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Register Tender</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => card.actionModule && onNavigate(card.actionModule)}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">{card.label}</span>
              <ArrowUpRight className="h-4 w-4 text-slate-300 group-hover:text-blue-600 transition-colors" />
            </div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">{card.value}</div>
            <div className="text-xs text-slate-500 mt-1">{card.sub}</div>
          </button>
        ))}
      </div>

      {/* Value Overview Strip (Visible to Management / Executive / Purchase, hidden raw margins from Sales) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 gap-4 md:gap-0">
        <div className="md:pr-6">
          <div className="text-xs font-medium text-slate-500">Active Tender Pipeline Value</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
            {formatINR(data.valueOverview.active_pipeline_value)}
          </div>
        </div>
        <div className="pt-3 md:pt-0 md:px-6">
          <div className="text-xs font-medium text-slate-500">Submitted Bid Portfolio</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
            {formatINR(data.valueOverview.submitted_value)}
          </div>
        </div>
        <div className="pt-3 md:pt-0 md:pl-6">
          <div className="text-xs font-medium text-slate-500">Awarded Contract Value</div>
          <div className="text-lg font-bold text-emerald-700 font-mono tabular-nums mt-1">
            {formatINR(data.valueOverview.awarded_value)}
          </div>
        </div>
      </div>

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Pipeline by Stage */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Tender Pipeline by Stage</h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums">{k.totalTenders} total</span>
          </div>
          {data.pipelineByStage.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No tenders registered yet.</p>
          ) : (
            <div className="space-y-3">
              {data.pipelineByStage.map((row) => {
                const widthPct = Math.max(6, Math.round((row.count / maxStageCount) * 100));
                const isNoGo = row.stage === 'NO_GO_CLOSED';
                return (
                  <div key={row.stage} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 truncate pr-2">
                        {STAGE_LABELS[row.stage] || row.stage}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">
                        {row.count} · {formatINR(row.total_value)}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isNoGo
                            ? 'bg-red-500'
                            : row.stage === 'PROCESS_COMPLETED'
                              ? 'bg-emerald-600'
                              : 'bg-blue-700'
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Upcoming Bid Deadlines */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Upcoming Bid Deadlines</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tenders')}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              View All Tenders
            </button>
          </div>
          {data.upcomingDeadlines.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No active upcoming deadlines.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-2.5 px-4">Tender</th>
                    <th className="py-2.5 px-4">Department</th>
                    <th className="py-2.5 px-4">Stage</th>
                    <th className="py-2.5 px-4 text-right">Deadline</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.upcomingDeadlines.map((t) => {
                    const days = getDaysRemaining(t.bid_end_date);
                    const urgent = days !== null && days <= 3;
                    const overdue = days !== null && days < 0;
                    return (
                      <tr
                        key={t.id}
                        onClick={() => onOpenTender(t.id)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-mono font-medium text-slate-900">{t.internal_tender_id}</div>
                          <div className="text-slate-500 truncate max-w-[230px]">{t.title}</div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 truncate max-w-[160px]">{t.department_org}</td>
                        <td className="py-2.5 px-4 text-slate-700">{STAGE_LABELS[t.stage] || t.stage}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-800">{formatShortDate(t.bid_end_date)}</div>
                          <div className={overdue ? 'text-red-600 font-semibold' : urgent ? 'text-amber-700 font-medium' : 'text-slate-400'}>
                            {days === null ? '—' : overdue ? `${Math.abs(days)}d overdue` : `${days}d left`}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Assigned Tasks + Team Performance + Expiring OEM Authorizations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">Pending Assigned Tasks</h2>
          </div>
          {data.myTasks.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 mx-auto mb-2" />
              All assigned preparation tasks are complete.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.myTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onOpenTender(task.tender_id, 'preparation')}
                  className="w-full text-left px-5 py-3 hover:bg-slate-50 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{task.task_name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {task.internal_tender_id} · {task.title}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                    {formatShortDate(task.due_date)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Team Activity Overview</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2 px-4">Member</th>
                  <th className="py-2 px-3 text-right">Assigned</th>
                  <th className="py-2 px-3 text-right">GO</th>
                  <th className="py-2 px-4 text-right">Won</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {data.teamPerformance.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-800">{m.name}</div>
                      <div className="text-[11px] text-slate-400">{ROLE_DISPLAY[m.role] || m.role}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{m.assigned_tenders}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">{m.go_tenders}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">{m.won_tenders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <FileWarning className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-slate-900">OEM Auth Validity</h2>
          </div>
          {data.expiringOems.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">No OEM authorizations expiring within 45 days.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.expiringOems.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => onNavigate('oems')}
                  className="w-full text-left px-4 py-3 hover:bg-slate-50"
                >
                  <div className="text-xs font-medium text-slate-900 truncate">{o.oem_name}</div>
                  <div className="text-[11px] text-amber-700 font-mono mt-0.5">
                    Expires {formatShortDate(o.authorization_validity)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
