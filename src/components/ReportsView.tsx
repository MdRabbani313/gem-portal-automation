import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile, hasPerm } from '../lib/api';
import type { AuthSession } from '../types';

const REPORT_CATALOG = [
  { key: 'tender-register', group: 'Tender Reports', label: 'Tender Register', confidential: false },
  { key: 'go-nogo', group: 'Tender Reports', label: 'GO / NO-GO Report', confidential: false },
  { key: 'active-tenders', group: 'Tender Reports', label: 'Active Tender Report', confidential: false },
  { key: 'stage-wise', group: 'Tender Reports', label: 'Stage-wise Pipeline Report', confidential: false },
  { key: 'department-wise', group: 'Tender Reports', label: 'Department-wise Breakdown', confidential: false },
  { key: 'category-wise', group: 'Tender Reports', label: 'Category-wise Breakdown', confidential: false },
  { key: 'location-wise', group: 'Tender Reports', label: 'Location-wise Report', confidential: false },
  { key: 'oem-quotation-comparison', group: 'Commercial Reports', label: 'OEM Quotation Comparison', confidential: true },
  { key: 'purchase-cost-analysis', group: 'Commercial Reports', label: 'Purchase Cost Analysis', confidential: true },
  { key: 'selling-price-analysis', group: 'Commercial Reports', label: 'Selling Price Analysis', confidential: false },
  { key: 'gross-margin-analysis', group: 'Commercial Reports', label: 'Gross Margin & Markup Analysis', confidential: true },
  { key: 'pricing-revision-history', group: 'Commercial Reports', label: 'Pricing Revision History', confidential: true },
  { key: 'executive-performance', group: 'Performance Reports', label: 'Executive Tender Performance', confidential: false },
  { key: 'purchase-performance', group: 'Performance Reports', label: 'Purchase Executive Performance', confidential: false },
  { key: 'sales-acceptance', group: 'Performance Reports', label: 'Sales Acceptance vs Objection', confidential: false },
  { key: 'awarded-vs-lost', group: 'Result & L1 Reports', label: 'Awarded vs Lost & Win Rate', confidential: false },
  { key: 'historical-l1', group: 'Result & L1 Reports', label: 'Historical L1 Price Intelligence', confidential: false },
];

export function ReportsView({ session }: { session: AuthSession }) {
  const canFinancial = hasPerm(session, 'reports:financial') || hasPerm(session, 'pricing:view_confidential');
  const availableReports = REPORT_CATALOG.filter((r) => !r.confidential || canFinancial);

  const [selectedType, setSelectedType] = useState(availableReports[0]?.key || 'tender-register');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reportData, setReportData] = useState<{ title: string; columns: string[]; rows: Record<string, unknown>[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams();
    if (fromDate) qs.set('from', fromDate);
    if (toDate) qs.set('to', toDate);
    apiRequest<{ title: string; columns: string[]; rows: Record<string, unknown>[] }>(
      `/api/reports/${selectedType}?${qs.toString()}`
    )
      .then((res) => setReportData(res))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to run report.'))
      .finally(() => setLoading(false));
  }, [selectedType, fromDate, toDate]);

  const exportUrl = (format: 'xlsx' | 'csv') => {
    const qs = new URLSearchParams({ format });
    if (fromDate) qs.set('from', fromDate);
    if (toDate) qs.set('to', toDate);
    return `/api/reports/${selectedType}/export?${qs.toString()}`;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Reports &amp; Business Analytics</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Role-restricted operational, commercial, performance, and L1 intelligence exports
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => downloadAuthorizedFile(exportUrl('xlsx'), `soni-group-${selectedType}.xlsx`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => downloadAuthorizedFile(exportUrl('csv'), `soni-group-${selectedType}.csv`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" /> Print / PDF
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-4 print:hidden">
        <div className="flex-1 min-w-[240px]">
          <label className="block text-xs font-medium text-slate-700 mb-1">Report Dataset</label>
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {['Tender Reports', 'Commercial Reports', 'Performance Reports', 'Result & L1 Reports'].map((grp) => {
              const items = availableReports.filter((r) => r.group === grp);
              if (items.length === 0) return null;
              return (
                <optgroup key={grp} label={grp}>
                  {items.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">From Date</label>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">To Date</label>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        </div>
      </div>

      {/* Output Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Generating report...</div>
        ) : error ? (
          <div className="p-6 text-sm text-red-700">{error}</div>
        ) : reportData ? (
          <div>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">{reportData.title}</h2>
              <span className="text-xs font-mono text-slate-500">{reportData.rows.length} rows</span>
            </div>
            {reportData.rows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">No records match the selected date range.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      {reportData.columns.map((col) => (
                        <th key={col} className="py-2.5 px-3 whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportData.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        {Object.values(row).map((val, cIdx) => (
                          <td key={cIdx} className="py-2.5 px-3 font-mono tabular-nums text-slate-700 max-w-[260px] truncate">
                            {val === null || val === undefined ? '—' : String(val)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
