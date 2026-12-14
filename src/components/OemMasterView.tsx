import React, { useEffect, useState } from 'react';
import { Building, Edit2, Plus, Search, X } from 'lucide-react';
import { apiRequest, formatShortDate, getDaysRemaining, hasPerm } from '../lib/api';
import type { AuthSession, OemMaster } from '../types';

interface OemRow extends OemMaster {
  linked_tenders_count?: number;
  pending_docs_count?: number;
}

export function OemMasterView({ session }: { session: AuthSession }) {
  const [oems, setOems] = useState<OemRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<OemRow | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    oem_name: '',
    company_details: '',
    contact_person: '',
    email: '',
    phone: '',
    address: '',
    product_categories: '',
    product_details: '',
    authorization_validity: '',
    status: 'Active',
    remarks: '',
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ oems: OemRow[] }>(`/api/oems?search=${encodeURIComponent(search)}`);
      setOems(res.oems);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [search]);

  const openNew = () => {
    setEditing(null);
    setError('');
    setForm({
      oem_name: '',
      company_details: '',
      contact_person: '',
      email: '',
      phone: '',
      address: '',
      product_categories: '',
      product_details: '',
      authorization_validity: '',
      status: 'Active',
      remarks: '',
    });
    setShowModal(true);
  };

  const openEdit = (o: OemRow) => {
    setEditing(o);
    setError('');
    setForm({
      oem_name: o.oem_name,
      company_details: o.company_details,
      contact_person: o.contact_person,
      email: o.email,
      phone: o.phone,
      address: o.address,
      product_categories: o.product_categories,
      product_details: o.product_details,
      authorization_validity: o.authorization_validity,
      status: o.status,
      remarks: o.remarks,
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editing) {
        await apiRequest(`/api/oems/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest('/api/oems', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setShowModal(false);
      load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  const canManage = hasPerm(session, 'oem:manage');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">OEM Master Directory</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Authorized Original Equipment Manufacturers, contacts, product lines, and MAF validity tracking
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="h-3.5 w-3.5" /> Add OEM
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search OEM name, contact, or category..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading OEMs...</div>
        ) : oems.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No OEM records found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">OEM &amp; Categories</th>
                  <th className="py-3 px-4">Primary Contact</th>
                  <th className="py-3 px-4">Auth Validity</th>
                  <th className="py-3 px-4 text-right">Linked Tenders</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {oems.map((o) => {
                  const days = getDaysRemaining(o.authorization_validity);
                  const expiring = days !== null && days <= 30;
                  return (
                    <tr key={o.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 max-w-[260px]">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <Building className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{o.oem_name}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">{o.product_categories || o.company_details}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium">{o.contact_person || '—'}</div>
                        <div className="text-[11px] text-slate-500">{o.email} · {o.phone}</div>
                      </td>
                      <td className="py-3 px-4 font-mono">
                        <span className={expiring ? 'text-amber-700 font-semibold' : 'text-slate-700'}>
                          {formatShortDate(o.authorization_validity)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {o.linked_tenders_count || 0} tenders
                        {(o.pending_docs_count || 0) > 0 && (
                          <div className="text-[11px] text-amber-700">{o.pending_docs_count} pending docs</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className={o.status === 'Active' ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                          {o.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEdit(o)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                          >
                            <Edit2 className="h-3.5 w-3.5" /> Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">{editing ? 'Edit OEM Profile' : 'Add New OEM'}</h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-3 text-xs">
              {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded p-2.5">{error}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">OEM Name *</label>
                  <input required value={form.oem_name} onChange={(e) => setForm({ ...form, oem_name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Contact Person</label>
                  <input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email</label>
                  <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Authorization Validity</label>
                  <input type="date" value={form.authorization_validity} onChange={(e) => setForm({ ...form, authorization_validity: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Product Categories</label>
                  <input value={form.product_categories} onChange={(e) => setForm({ ...form, product_categories: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Company &amp; Product Details</label>
                  <input value={form.product_details} onChange={(e) => setForm({ ...form, product_details: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Office Address</label>
                  <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Remarks</label>
                  <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">Save OEM</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
