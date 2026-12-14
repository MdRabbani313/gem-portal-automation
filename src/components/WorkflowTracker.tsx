import React from 'react';
import { AlertTriangle, Check, Clock, RotateCcw, XCircle } from 'lucide-react';
import type { WorkflowStage } from '../types';

const TRACKER_STAGES: { key: WorkflowStage; label: string; owner: string }[] = [
  { key: 'REGISTERED', label: 'Registration', owner: 'Executive' },
  { key: 'ELIGIBILITY_REVIEW', label: 'Eligibility', owner: 'Executive' },
  { key: 'GO_NOGO_DECISION', label: 'Go / No-Go', owner: 'Executive' },
  { key: 'OEM_COORDINATION', label: 'OEM Coord.', owner: 'Executive' },
  { key: 'PURCHASE_INQUIRY', label: 'Purchase Inquiry', owner: 'Purchase Mgr' },
  { key: 'QUOTATION_COLLECTION', label: 'Quotations', owner: 'Purchase Exec' },
  { key: 'PRICING_VERIFICATION_SE', label: 'SE Verify', owner: 'Senior Exec' },
  { key: 'PRICING_VERIFICATION_PM', label: 'PM Verify', owner: 'Purchase Mgr' },
  { key: 'COMPARATIVE_AND_SALE_PRICE', label: 'Comparative', owner: 'Purchase Mgr' },
  { key: 'BOSS_APPROVAL', label: 'Boss Approval', owner: 'Boss' },
  { key: 'SALES_REVIEW', label: 'Sales Review', owner: 'Sales' },
  { key: 'TENDER_PREPARATION', label: 'Preparation', owner: 'Bid & Sales' },
  { key: 'SUBMITTED', label: 'Submission', owner: 'Executive' },
  { key: 'EVALUATION', label: 'Evaluation', owner: 'Bid & Sales' },
  { key: 'PROCESS_COMPLETED', label: 'Completed', owner: 'Closure' },
];

interface WorkflowTrackerProps {
  currentStage: WorkflowStage;
  goNoGoDecision: 'PENDING' | 'GO' | 'NO_GO';
  noGoReason?: string | null;
  onSelectStage?: (stage: WorkflowStage) => void;
}

export function WorkflowTracker({
  currentStage,
  goNoGoDecision,
  noGoReason,
  onSelectStage,
}: WorkflowTrackerProps) {
  const isNoGo = goNoGoDecision === 'NO_GO' || currentStage === 'NO_GO_CLOSED';
  const isRevisionLoop = currentStage === 'PRICING_REVISION';
  const effectiveIndex = isRevisionLoop
    ? TRACKER_STAGES.findIndex((s) => s.key === 'COMPARATIVE_AND_SALE_PRICE')
    : TRACKER_STAGES.findIndex((s) => s.key === currentStage);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Tender Lifecycle Tracker</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isNoGo
              ? 'Closed via No-Go Decision Branch — Excluded from Purchase & Pricing Workflows'
              : isRevisionLoop
                ? 'Active Pricing Revision Loop — Returned from Sales Objection for Revised Sale Sheet'
                : 'End-to-end 14-stage GeM tender workflow state'}
          </p>
        </div>
        {isRevisionLoop && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Sales Objection Revision Active</span>
          </div>
        )}
      </div>

      {isNoGo ? (
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 border border-red-200 bg-red-50/60 rounded-lg p-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-red-100 text-red-700 flex items-center justify-center shrink-0">
              <XCircle className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-red-900">No-Go Closed Workflow</div>
              <div className="text-xs text-red-700 mt-0.5">
                Registration → Eligibility → Go / No-Go → <span className="font-semibold">Closed (No-Go)</span>
              </div>
            </div>
          </div>
          {noGoReason && (
            <div className="sm:ml-auto text-xs text-red-800 bg-white border border-red-200 rounded-md px-3 py-2">
              <span className="font-medium">Reason:</span> {noGoReason}
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto pb-1">
          <div className="flex items-start min-w-[980px] gap-1">
            {TRACKER_STAGES.map((stage, idx) => {
              const isCompleted =
                effectiveIndex > idx || (currentStage === 'PROCESS_COMPLETED' && idx === TRACKER_STAGES.length - 1);
              const isCurrent = !isCompleted && effectiveIndex === idx;
              const isReturnedTarget = isRevisionLoop && stage.key === 'COMPARATIVE_AND_SALE_PRICE';

              return (
                <button
                  key={stage.key}
                  type="button"
                  onClick={() => onSelectStage?.(stage.key)}
                  className="flex-1 group flex flex-col items-center text-center px-1 focus:outline-none"
                >
                  <div className="w-full flex items-center">
                    <div
                      className={`h-0.5 flex-1 ${
                        idx === 0 ? 'bg-transparent' : isCompleted || isCurrent ? 'bg-emerald-500' : 'bg-slate-200'
                      }`}
                    />
                    <div
                      className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-semibold border transition-colors shrink-0 ${
                        isReturnedTarget
                          ? 'bg-amber-100 border-amber-500 text-amber-800'
                          : isCompleted
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-blue-700 border-blue-700 text-white ring-4 ring-blue-100'
                              : 'bg-white border-slate-300 text-slate-500 group-hover:border-slate-400'
                      }`}
                    >
                      {isReturnedTarget ? (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      ) : isCompleted ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : isCurrent ? (
                        <Clock className="h-3.5 w-3.5" />
                      ) : (
                        <span className="font-mono text-[11px]">{idx + 1}</span>
                      )}
                    </div>
                    <div
                      className={`h-0.5 flex-1 ${
                        idx === TRACKER_STAGES.length - 1
                          ? 'bg-transparent'
                          : isCompleted
                            ? 'bg-emerald-500'
                            : 'bg-slate-200'
                      }`}
                    />
                  </div>
                  <div
                    className={`mt-2 text-[11px] leading-tight font-medium ${
                      isReturnedTarget
                        ? 'text-amber-800'
                        : isCurrent
                          ? 'text-blue-800 font-semibold'
                          : isCompleted
                            ? 'text-slate-800'
                            : 'text-slate-400'
                    }`}
                  >
                    {stage.label}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{stage.owner}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
