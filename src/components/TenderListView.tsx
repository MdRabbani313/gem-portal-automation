import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Filter,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  downloadAuthorizedFile,
  formatINR,
  formatShortDate,
  getAuthToken,
  getDaysRemaining,
  hasPerm,
  STAGE_LABELS,
} from '../lib/api';
import type { AuthSession, MasterDataItem, Tender, User } from '../types';

interface TenderListViewProps {
  session: AuthSession;
  onOpenTender: (tenderId: number) => void;
  globalSearch?: string;
}

export function TenderListView({ session, onOpenTender, globalSearch = '' }: TenderListViewProps) {
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState(globalSearch);
  const [showFilters, setShowFilters] = useState(false);
  const [bidNumber, setBidNumber] = useState('');
  const [category, setCategory] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [stage, setStage] = useState('');
  const [execId, setExecId] = useState('');
  const [minValue, setMinValue] = useState('');
  const [maxValue, setMaxValue] = useState('');
  const [deadlineFrom, setDeadlineFrom] = useState('');
  const [deadlineTo, setDeadlineTo] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Reference data
  const [categories, setCategories] = useState<MasterDataItem[]>([]);
  const [users, setUsers] = useState<User[]>([]);

  // Modals: New Tender & Excel Import
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<{ importedCount: number; errors: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [form, setForm] = useState({
    gem_bid_number: '',
    title: '',
    product_name: '',
    category: 'IT Hardware & Networking',
    quantity: '1',
    department_org: '',
    estimated_value: '',
    emd_amount: '0',
    tender_fee: '0',
    delivery_location: '',
    consignee_details: '',
    bid_start_date: new Date().toISOString().slice(0, 10),
    bid_end_date: '',
    technical_opening_date: '',
    gem_url: '',
    assigned_executive_id: String(session.user.id),
    assigned_sales_id: '',
    remarks: '',
  });
  const [initialFiles, setInitialFiles] = useState<FileList | null>(null);

  useEffect(() => {
    setSearch(globalSearch);
    setPage(1);
  }, [globalSearch]);

  useEffect(() => {
    apiRequest<{ items: MasterDataItem[] }>('/api/master-data?type=PRODUCT_CATEGORY')
      .then((res) => setCategories(res.items))
      .catch(() => {});
    apiRequest<{ users: User[] }>('/api/users')
      .then((res) => setUsers(res.users))
      .catch(() => {});
  }, []);

  const loadTenders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '15',
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      if (search) qs.set('search', search);
      if (bidNumber) qs.set('bid_number', bidNumber);
      if (category) qs.set('category', category);
      if (department) qs.set('department', department);
      if (location) qs.set('location', location);
      if (stage) qs.set('stage', stage);
      if (execId) qs.set('assigned_executive_id', execId);
      if (minValue) qs.set('min_value', minValue);
      if (maxValue) qs.set('max_value', maxValue);
      if (deadlineFrom) qs.set('deadline_from', deadlineFrom);
      if (deadlineTo) qs.set('deadline_to', deadlineTo);

      const res = await apiRequest<{ tenders: Tender[]; total: number }>(`/api/tenders?${qs.toString()}`);
      setTenders(res.tenders);
      setTotal(res.total);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load tenders.');
    } finally {
      setLoading(false);
    }
  }, [page, sortBy, sortDir, search, bidNumber, category, department, location, stage, execId, minValue, maxValue, deadlineFrom, deadlineTo]);

  useEffect(() => {
    loadTenders();
  }, [loadTenders]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const handleCreateTender = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const created = await apiRequest<{ tender: Tender }>('/api/tenders', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          quantity: Number(form.quantity) || 1,
          estimated_value: Number(form.estimated_value) || 0,
          emd_amount: Number(form.emd_amount) || 0,
          tender_fee: Number(form.tender_fee) || 0,
          assigned_executive_id: form.assigned_executive_id ? Number(form.assigned_executive_id) : null,
          assigned_sales_id: form.assigned_sales_id ? Number(form.assigned_sales_id) : null,
        }),
      });

      // Upload any attached bid documents immediately
      if (initialFiles && initialFiles.length > 0) {
        const token = getAuthToken();
        for (let i = 0; i < initialFiles.length; i++) {
          const fd = new FormData();
          fd.append('file', initialFiles[i]);
          fd.append('tender_id', String(created.tender.id));
          fd.append('category', 'Bid Document');
          await fetch('/api/documents/upload', {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: fd,
          });
        }
      }

      setShowCreate(false);
      setForm({
        ...form,
        gem_bid_number: '',
        title: '',
        product_name: '',
        department_org: '',
        estimated_value: '',
        delivery_location: '',
        consignee_details: '',
        bid_end_date: '',
        gem_url: '',
        remarks: '',
      });
      setInitialFiles(null);
      await loadTenders();
      onOpenTender(created.tender.id);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to register tender.');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    setSaving(true);
    setImportResult(null);
    setFormError('');
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      const token = getAuthToken();
      const res = await fetch('/api/tenders/import', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setImportResult(data);
      loadTenders();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setSaving(false);
    }
  };

  const canCreate = hasPerm(session, 'tender:create');
  const totalPages = Math.max(1, Math.ceil(total / 15));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">GeM Tender Register</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Centralized discovery register, duplicate-checked GeM bids, and lifecycle tracking ({total} records)
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportResult(null);
                  setFormError('');
                  setShowImport(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Import Excel / CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormError('');
                  setShowCreate(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Register New Tender</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search Internal ID, GeM Bid No, Title, Product, Department..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={stage}
            onChange={(e) => {
              setStage(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="">All Workflow Stages</option>
            {Object.entries(STAGE_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap ${
              showFilters
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>Advanced Filters</span>
          </button>
        </div>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
            <input
              type="text"
              placeholder="Exact GeM Bid Number"
              value={bidNumber}
              onChange={(e) => setBidNumber(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Product Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Department / Organization"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Delivery Location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              placeholder="Min Value (INR)"
              value={minValue}
              onChange={(e) => setMinValue(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              placeholder="Max Value (INR)"
              value={maxValue}
              onChange={(e) => setMaxValue(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="date"
              title="Deadline From"
              value={deadlineFrom}
              onChange={(e) => setDeadlineFrom(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <select
              value={execId}
              onChange={(e) => setExecId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Assigned Executives</option>
              {users
                .filter((u) => ['EXECUTIVE', 'SENIOR_EXECUTIVE', 'ADMIN'].includes(u.role))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setBidNumber('');
                  setCategory('');
                  setDepartment('');
                  setLocation('');
                  setStage('');
                  setExecId('');
                  setMinValue('');
                  setMaxValue('');
                  setDeadlineFrom('');
                  setDeadlineTo('');
                  setPage(1);
                }}
                className="text-xs text-slate-600 hover:text-slate-900 px-3 py-1.5"
              >
                Reset Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      {error ? (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm">{error}</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">
                    <button type="button" onClick={() => toggleSort('internal_tender_id')} className="inline-flex items-center gap-1">
                      <span>Tender &amp; GeM Bid ID</span>
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Title &amp; Product</th>
                  <th className="py-3 px-4">Department &amp; Location</th>
                  <th className="py-3 px-4 text-right">
                    <button type="button" onClick={() => toggleSort('estimated_value')} className="inline-flex items-center gap-1">
                      <span>Est. Value</span>
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button type="button" onClick={() => toggleSort('bid_end_date')} className="inline-flex items-center gap-1">
                      <span>Deadline</span>
                      <ArrowDownUp className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Stage &amp; Executive</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      Loading tenders...
                    </td>
                  </tr>
                ) : tenders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      No tenders match your filter criteria.
                    </td>
                  </tr>
                ) : (
                  tenders.map((t) => {
                    const days = getDaysRemaining(t.bid_end_date);
                    return (
                      <tr
                        key={t.id}
                        onClick={() => onOpenTender(t.id)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="font-mono font-semibold text-blue-700">{t.internal_tender_id}</div>
                          <div className="font-mono text-[11px] text-slate-500 mt-0.5">{t.gem_bid_number}</div>
                        </td>
                        <td className="py-3 px-4 align-top max-w-[280px]">
                          <div className="font-medium text-slate-900 line-clamp-2">{t.title}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {t.product_name} · Qty {t.quantity} · {t.category}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top max-w-[210px]">
                          <div className="text-slate-800 truncate">{t.department_org}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">{t.delivery_location || '—'}</div>
                        </td>
                        <td className="py-3 px-4 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-medium text-slate-900">{formatINR(t.estimated_value)}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">EMD {formatINR(t.emd_amount)}</div>
                        </td>
                        <td className="py-3 px-4 align-top font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-800">{formatShortDate(t.bid_end_date)}</div>
                          {!t.is_completed && t.stage !== 'NO_GO_CLOSED' && days !== null && (
                            <div
                              className={`text-[11px] mt-0.5 ${
                                days < 0 ? 'text-red-600 font-semibold' : days <= 3 ? 'text-amber-700 font-medium' : 'text-slate-400'
                              }`}
                            >
                              {days < 0 ? `${Math.abs(days)}d overdue` : `${days}d remaining`}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div
                            className={`font-medium ${
                              t.stage === 'NO_GO_CLOSED'
                                ? 'text-red-700'
                                : t.stage === 'PROCESS_COMPLETED'
                                  ? 'text-emerald-700'
                                  : 'text-slate-900'
                            }`}
                          >
                            {STAGE_LABELS[t.stage] || t.stage}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {t.assigned_executive_name || 'Unassigned'} · {t.go_nogo_decision}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <div>
              Page <span className="font-mono font-medium">{page}</span> of{' '}
              <span className="font-mono font-medium">{totalPages}</span> ({total} tenders)
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="p-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="p-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register New Tender Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">Register New GeM Tender</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Internal Tender ID (SG-GEM-YYYY-NNNN) is generated automatically. Duplicate GeM Bid Numbers are blocked.
                </p>
              </div>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTender} className="mt-5 space-y-4">
              {formError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2">{formError}</div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GeM Bid Number *</label>
                  <input
                    required
                    type="text"
                    value={form.gem_bid_number}
                    onChange={(e) => setForm({ ...form, gem_bid_number: e.target.value })}
                    placeholder="e.g. GEM/2026/B/5600123"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Product Category *</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tender Title *</label>
                <input
                  required
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Full GeM tender description"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Product / Item Name *</label>
                  <input
                    required
                    type="text"
                    value={form.product_name}
                    onChange={(e) => setForm({ ...form, product_name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity *</label>
                  <input
                    required
                    type="number"
                    min="1"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department / Organization *</label>
                  <input
                    required
                    type="text"
                    value={form.department_org}
                    onChange={(e) => setForm({ ...form, department_org: e.target.value })}
                    placeholder="e.g. AIIMS New Delhi / NTPC"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Delivery Location</label>
                  <input
                    type="text"
                    value={form.delivery_location}
                    onChange={(e) => setForm({ ...form, delivery_location: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Estimated Tender Value (INR)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.estimated_value}
                    onChange={(e) => setForm({ ...form, estimated_value: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">EMD Amount (INR)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.emd_amount}
                    onChange={(e) => setForm({ ...form, emd_amount: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tender Fee (INR)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.tender_fee}
                    onChange={(e) => setForm({ ...form, tender_fee: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bid Start Date</label>
                  <input
                    type="date"
                    value={form.bid_start_date}
                    onChange={(e) => setForm({ ...form, bid_start_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bid Submission End Date *</label>
                  <input
                    required
                    type="date"
                    value={form.bid_end_date}
                    onChange={(e) => setForm({ ...form, bid_end_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Technical Opening Date</label>
                  <input
                    type="date"
                    value={form.technical_opening_date}
                    onChange={(e) => setForm({ ...form, technical_opening_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Executive</label>
                  <select
                    value={form.assigned_executive_id}
                    onChange={(e) => setForm({ ...form, assigned_executive_id: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {users
                      .filter((u) => ['EXECUTIVE', 'SENIOR_EXECUTIVE', 'ADMIN'].includes(u.role))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Sales Individual</label>
                  <select
                    value={form.assigned_sales_id}
                    onChange={(e) => setForm({ ...form, assigned_sales_id: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Any Sales Team Member</option>
                    {users
                      .filter((u) => u.role === 'SALES_INDIVIDUAL')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GeM Tender URL</label>
                  <input
                    type="url"
                    value={form.gem_url}
                    onChange={(e) => setForm({ ...form, gem_url: e.target.value })}
                    placeholder="https://bidplus.gem.gov.in/..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Consignee Details</label>
                  <input
                    type="text"
                    value={form.consignee_details}
                    onChange={(e) => setForm({ ...form, consignee_details: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Attach Bid Documents / BOQ / Tech Specs (Multiple allowed)
                </label>
                <input
                  type="file"
                  multiple
                  onChange={(e) => setInitialFiles(e.target.files)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 hover:file:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  {saving ? 'Registering...' : 'Register Tender'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Import Tenders via Excel / CSV</h2>
              <button type="button" onClick={() => setShowImport(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Download the validated Excel template, populate tender rows, and upload to bulk-register tenders with duplicate GeM Bid Number protection.
            </p>
            <button
              type="button"
              onClick={() => downloadAuthorizedFile('/api/tenders/import-template', 'soni-group-gem-import-template.xlsx')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Validated Excel Template (.xlsx)</span>
            </button>

            <form onSubmit={handleBulkImport} className="space-y-4 pt-2">
              {formError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2">{formError}</div>
              )}
              <input
                type="file"
                accept=".xlsx,.csv"
                required
                onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50"
              />
              {importResult && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                  <div className="font-semibold text-emerald-700">Imported {importResult.importedCount} tenders.</div>
                  {importResult.errors.length > 0 && (
                    <ul className="list-disc pl-4 text-red-700 space-y-0.5 max-h-28 overflow-y-auto">
                      {importResult.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving || !importFile}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{saving ? 'Importing...' : 'Run Import'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
