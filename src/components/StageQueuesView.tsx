import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { apiRequest, formatINR, formatShortDate, getDaysRemaining, STAGE_LABELS } from '../lib/api';
import type { Tender } from '../types';

interface StageQueuesViewProps {
  title: string;
  subtitle: string;
  stages: string[];
  targetTab: string;
  onOpenTender: (tenderId: number, initialTab: string) => void;
}

export function StageQueuesView({ title, subtitle, stages, targetTab, onOpenTender }: StageQueuesViewProps) {
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedStage, setSelectedStage] = useState('');

  useEffect(() => {
    setSelectedStage('');
  }, [stages.join(',')]);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ tenders: Tender[] }>('/api/tenders?limit=100')
      .then((res) => {
        const set = new Set(stages);
        setTenders(res.tenders.filter((t) => set.has(t.stage)));
      })
      .catch(() => setTenders([]))
      .finally(() => setLoading(false));
  }, [stages.join(',')]);

  const filtered = selectedStage ? tenders.filter((t) => t.stage === selectedStage) : tenders;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        {stages.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setSelectedStage('')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                selectedStage === '' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({tenders.length})
            </button>
            {stages.map((st) => {
              const count = tenders.filter((t) => t.stage === st).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSelectedStage(st)}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                    selectedStage === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {STAGE_LABELS[st] || st} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading workflow queue...</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No tenders are currently waiting in {title}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Tender &amp; Bid ID</th>
                  <th className="py-3 px-4">Title &amp; Department</th>
                  <th className="py-3 px-4 text-right">Est. Value</th>
                  <th className="py-3 px-4">Deadline</th>
                  <th className="py-3 px-4">Current Stage</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((t) => {
                  const days = getDaysRemaining(t.bid_end_date);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => onOpenTender(t.id, targetTab)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-blue-700">{t.internal_tender_id}</div>
                        <div className="font-mono text-[11px] text-slate-500">{t.gem_bid_number}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[300px]">
                        <div className="font-medium text-slate-900 truncate">{t.title}</div>
                        <div className="text-[11px] text-slate-500 truncate">{t.department_org}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatINR(t.estimated_value)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                        <div>{formatShortDate(t.bid_end_date)}</div>
                        {days !== null && !t.is_completed && (
                          <div className={`text-[11px] ${days <= 3 ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>
                            {days < 0 ? `${Math.abs(days)}d overdue` : `${days}d left`}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">{STAGE_LABELS[t.stage] || t.stage}</td>
                      <td className="py-3 px-4 text-right">
                        <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                          Open <ArrowRight className="h-3.5 w-3.5" />
                        </span>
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
  );
}
