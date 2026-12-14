import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, DatabaseBackup, KeyRound, Plus, Shield, UserCheck, X } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile, ROLE_DISPLAY } from '../lib/api';
import type { AuditLogItem, MasterDataItem, NotificationItem, User, UserRole } from '../types';

// 1. NOTIFICATIONS CENTER
export function NotificationsView({ onOpenTender }: { onOpenTender: (tenderId: number) => void }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanMsg, setScanMsg] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Notifications &amp; Deadline Reminders</h1>
          <p className="text-sm text-slate-500 mt-0.5">Workflow alerts, approval requests, and bid deadline notifications</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              const res = await apiRequest<{ createdCount: number }>('/api/notifications/scan-reminders', { method: 'POST' });
              setScanMsg(`Scanned upcoming deadlines (${res.createdCount} new alerts generated).`);
              load();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Bell className="h-3.5 w-3.5" /> Scan Deadlines
          </button>
          <button
            type="button"
            onClick={async () => {
              await apiRequest('/api/notifications/read-all', { method: 'PUT' });
              load();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark All Read
          </button>
        </div>
      </div>

      {scanMsg && <div className="bg-blue-50 border border-blue-200 text-blue-800 text-xs rounded-lg px-4 py-2.5">{scanMsg}</div>}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading notifications...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No notifications yet.</div>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex flex-wrap items-start justify-between gap-4 ${n.is_read === 0 ? 'bg-blue-50/40' : ''}`}
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-900">
                  {n.title}{' '}
                  {n.is_read === 0 && <span className="text-blue-700 font-medium">· Unread</span>}
                </div>
                <div className="text-xs text-slate-600">{n.message}</div>
                <div className="text-[11px] font-mono text-slate-400">
                  {n.event_type} · {n.created_at}
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs">
                {n.tender_id && (
                  <button
                    type="button"
                    onClick={() => onOpenTender(n.tender_id!)}
                    className="text-blue-700 font-medium hover:underline"
                  >
                    Open {n.tender_internal_id || 'Tender'}
                  </button>
                )}
                {n.is_read === 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/notifications/${n.id}/read`, { method: 'PUT' });
                      load();
                    }}
                    className="text-slate-600 hover:text-slate-900"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// 2. USER MANAGEMENT (ADMIN)
export function UserManagementView() {
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<MasterDataItem[]>([]);
  const [designations, setDesignations] = useState<MasterDataItem[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    username: '',
    name: '',
    email: '',
    password: '',
    role: 'EXECUTIVE' as UserRole,
    department: 'Bid & Tender Operations',
    designation: 'Tender Executive',
    phone: '',
    is_active: 1,
  });

  const load = async () => {
    const res = await apiRequest<{ users: User[] }>('/api/users');
    setUsers(res.users);
  };

  useEffect(() => {
    load();
    apiRequest<{ items: MasterDataItem[] }>('/api/master-data?type=DEPARTMENT').then((r) => setDepartments(r.items));
    apiRequest<{ items: MasterDataItem[] }>('/api/master-data?type=DESIGNATION').then((r) => setDesignations(r.items));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editing) {
        await apiRequest(`/api/users/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest('/api/users', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setShowModal(false);
      load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save user.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">User &amp; Role Management</h1>
          <p className="text-sm text-slate-500 mt-0.5">Manage Soni Group personnel, department assignments, and role access</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setError('');
            setForm({
              username: '',
              name: '',
              email: '',
              password: '',
              role: 'EXECUTIVE',
              department: departments[0]?.value || 'Bid & Tender Operations',
              designation: designations[0]?.value || 'Tender Executive',
              phone: '',
              is_active: 1,
            });
            setShowModal(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
        >
          <Plus className="h-3.5 w-3.5" /> Create User
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-4">Name &amp; Email</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Department &amp; Designation</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{u.name}</div>
                    <div className="text-slate-500 font-mono text-[11px]">
                      {u.username ? `${u.username} · ` : ''}{u.email}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-medium text-blue-700">{ROLE_DISPLAY[u.role] || u.role}</td>
                  <td className="py-3 px-4 text-slate-700">
                    <div>{u.department}</div>
                    <div className="text-[11px] text-slate-500">{u.designation}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span className={u.is_active === 1 ? 'text-emerald-700 font-medium' : 'text-red-600 font-medium'}>
                      {u.is_active === 1 ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(u);
                        setError('');
                        setForm({
                          username: u.username || '',
                          name: u.name,
                          email: u.email,
                          password: '',
                          role: u.role,
                          department: u.department,
                          designation: u.designation,
                          phone: u.phone || '',
                          is_active: u.is_active,
                        });
                        setShowModal(true);
                      }}
                      className="text-blue-700 hover:underline font-medium"
                    >
                      Edit / Reset Password
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">{editing ? 'Edit User' : 'Create User'}</h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-3 text-xs">
              {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded p-2.5">{error}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Username *</label>
                  <input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. rohan" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email (optional)</label>
                  <input disabled={Boolean(editing)} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="auto-generated if blank" className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-100" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Role *</label>
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    {Object.entries(ROLE_DISPLAY).map(([k, lbl]) => (
                      <option key={k} value={k}>{lbl}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {editing ? 'Reset Password (leave blank to keep)' : 'Initial Password *'}
                  </label>
                  <input type="password" required={!editing} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Department</label>
                  <select value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    {departments.map((d) => <option key={d.id} value={d.value}>{d.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Designation</label>
                  <select value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    {designations.map((d) => <option key={d.id} value={d.value}>{d.label}</option>)}
                  </select>
                </div>
                {editing && (
                  <div className="sm:col-span-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.is_active === 1} onChange={(e) => setForm({ ...form, is_active: e.target.checked ? 1 : 0 })} />
                      <span className="font-medium text-slate-700">Account Active</span>
                    </label>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">Save User</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// 3. SYSTEM AUDIT LOGS
export function AuditLogsView() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams({ limit: '100' });
    if (search) qs.set('search', search);
    if (moduleFilter) qs.set('module', moduleFilter);
    apiRequest<{ logs: AuditLogItem[] }>(`/api/audit-logs?${qs.toString()}`).then((r) => setLogs(r.logs));
  }, [search, moduleFilter]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Immutable System Audit Trail</h1>
        <p className="text-sm text-slate-500 mt-0.5">Complete trace of workflow transitions, approvals, document actions, and corrections</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search user, action, tender ID, remarks..."
          className="flex-1 min-w-[240px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
        />
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Modules</option>
          {['Auth', 'Tender Register', 'Eligibility Analysis', 'Go / No-Go', 'OEM Coordination', 'Purchase Management', 'Pricing Verification', 'Boss Approval', 'Sales Review', 'Submission Tracking', 'Evaluation & Results', 'Tender Closure', 'Document Management', 'User Management', 'Settings'].map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">User &amp; Role</th>
                <th className="py-2.5 px-4">Action &amp; Module</th>
                <th className="py-2.5 px-4">Tender</th>
                <th className="py-2.5 px-4">Remarks / IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">{l.created_at}</td>
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900">{l.user_name}</div>
                    <div className="text-[11px] text-slate-400">{l.user_role}</div>
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-mono font-semibold text-slate-800">{l.action}</div>
                    <div className="text-[11px] text-slate-500">{l.module}</div>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-blue-700">{l.tender_internal_id || '—'}</td>
                  <td className="py-2.5 px-4 text-slate-600 max-w-md">
                    <div>{l.remarks || '—'}</div>
                    {l.ip_address && <div className="text-[10px] font-mono text-slate-400">IP: {l.ip_address}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// 4. MASTER DATA, ROLE PERMISSIONS & SYSTEM SETTINGS
export function SettingsView() {
  const [activeTab, setActiveTab] = useState<'master' | 'permissions' | 'password'>('master');
  const [masterType, setMasterType] = useState('PRODUCT_CATEGORY');
  const [items, setItems] = useState<MasterDataItem[]>([]);
  const [newLabel, setNewLabel] = useState('');

  // Permissions state
  const [catalog, setCatalog] = useState<{ key: string; label: string; category: string }[]>([]);
  const [matrix, setMatrix] = useState<Record<string, string[]>>({});
  const [selectedRole, setSelectedRole] = useState('EXECUTIVE');
  const [msg, setMsg] = useState('');

  // Change own password
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  const loadMaster = () => {
    apiRequest<{ items: MasterDataItem[] }>(`/api/master-data?type=${masterType}`).then((r) => setItems(r.items));
  };

  useEffect(() => {
    loadMaster();
  }, [masterType]);

  useEffect(() => {
    if (activeTab === 'permissions') {
      apiRequest<{ permissionsCatalog: typeof catalog; matrix: typeof matrix }>('/api/permissions')
        .then((r) => {
          setCatalog(r.permissionsCatalog);
          setMatrix(r.matrix);
        })
        .catch(() => {});
    }
  }, [activeTab]);

  const togglePerm = async (permKey: string) => {
    if (selectedRole === 'ADMIN') return;
    const current = new Set(matrix[selectedRole] || []);
    if (current.has(permKey)) current.delete(permKey);
    else current.add(permKey);
    const updated = Array.from(current);
    setMatrix({ ...matrix, [selectedRole]: updated });
    await apiRequest(`/api/permissions/${selectedRole}`, {
      method: 'PUT',
      body: JSON.stringify({ permissions: updated }),
    });
    setMsg(`Updated permissions for ${ROLE_DISPLAY[selectedRole]}.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">System Settings &amp; Master Data</h1>
          <p className="text-sm text-slate-500 mt-0.5">Configure master catalogs, checklist templates, role permissions, and backups</p>
        </div>
        <button
          type="button"
          onClick={() => downloadAuthorizedFile('/api/admin/backup', 'soni-group-backup.json')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          <DatabaseBackup className="h-3.5 w-3.5" /> Export JSON Backup
        </button>
      </div>

      {msg && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg px-4 py-2.5">{msg}</div>}

      <div className="flex gap-2 border-b border-slate-200 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('master')}
          className={`px-4 py-2.5 font-medium border-b-2 ${activeTab === 'master' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600'}`}
        >
          Master Data &amp; Templates
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('permissions')}
          className={`px-4 py-2.5 font-medium border-b-2 inline-flex items-center gap-1.5 ${activeTab === 'permissions' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600'}`}
        >
          <Shield className="h-3.5 w-3.5" /> Role Permissions Matrix
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('password')}
          className={`px-4 py-2.5 font-medium border-b-2 inline-flex items-center gap-1.5 ${activeTab === 'password' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600'}`}
        >
          <KeyRound className="h-3.5 w-3.5" /> My Security
        </button>
      </div>

      {activeTab === 'master' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={masterType}
              onChange={(e) => setMasterType(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-medium"
            >
              <option value="DEPARTMENT">Departments</option>
              <option value="DESIGNATION">Designations</option>
              <option value="PRODUCT_CATEGORY">Product Categories</option>
              <option value="TENDER_CATEGORY">Tender Categories</option>
              <option value="DOCUMENT_TYPE">Document Types</option>
              <option value="REJECTION_REASON">No-Go Rejection Reasons</option>
              <option value="ELIGIBILITY_TEMPLATE">Eligibility Checklist Template</option>
              <option value="PREPARATION_TEMPLATE">Preparation Checklist Template</option>
              <option value="NOTIFICATION_SETTING">Notification Reminder Settings</option>
            </select>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="New master value..."
              className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              disabled={!newLabel.trim()}
              onClick={async () => {
                await apiRequest('/api/master-data', {
                  method: 'POST',
                  body: JSON.stringify({ type: masterType, label: newLabel.trim(), value: newLabel.trim() }),
                });
                setNewLabel('');
                loadMaster();
              }}
              className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg disabled:opacity-50"
            >
              + Add Entry
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {items.map((it) => (
              <div key={it.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-medium text-slate-900">{it.label}</span>
                  {it.value !== it.label && <span className="ml-2 font-mono text-slate-500">({it.value})</span>}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/master-data/${it.id}`, { method: 'DELETE' });
                    loadMaster();
                  }}
                  className="text-red-600 hover:underline"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'permissions' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {Object.entries(ROLE_DISPLAY).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSelectedRole(k)}
                className={`px-3 py-1.5 rounded-lg font-medium border ${
                  selectedRole === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2">
            {catalog.map((p) => {
              const enabled = selectedRole === 'ADMIN' || (matrix[selectedRole] || []).includes(p.key);
              return (
                <label
                  key={p.key}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                    enabled ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={selectedRole === 'ADMIN'}
                    checked={enabled}
                    onChange={() => togglePerm(p.key)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-medium text-slate-900">{p.label}</div>
                    <div className="text-[11px] text-slate-400">{p.category}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'password' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md space-y-4 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <UserCheck className="h-4 w-4 text-blue-700" />
            <span>Change Your Account Password</span>
          </div>
          <input
            type="password"
            placeholder="Current Password"
            value={curPwd}
            onChange={(e) => setCurPwd(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
          <input
            type="password"
            placeholder="New Password (min 6 chars)"
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
          <button
            type="button"
            onClick={async () => {
              try {
                await apiRequest('/api/auth/change-password', {
                  method: 'POST',
                  body: JSON.stringify({ currentPassword: curPwd, newPassword: newPwd }),
                });
                setCurPwd('');
                setNewPwd('');
                setMsg('Password updated successfully.');
              } catch (err: unknown) {
                setMsg(err instanceof Error ? err.message : 'Unable to change password.');
              }
            }}
            className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg"
          >
            Update Password
          </button>
        </div>
      )}
    </div>
  );
}
