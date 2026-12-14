import { Router } from 'express';
import { db } from '../db.ts';
import { getClientIp, hashPassword, logAudit, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { ALL_PERMISSIONS, ROLES } from '../constants.ts';
import type { User } from '../../src/types.ts';

export const adminRouter = Router();

adminRouter.use(requireAuth);

// Directory list available to all signed-in users for assignment dropdowns
adminRouter.get('/users', (req: AuthedRequest, res) => {
  const isAdmin = req.authUser!.role === 'ADMIN' || req.authPermissions?.includes('users:manage');
  if (isAdmin) {
    const rows = db
      .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active, created_at FROM users ORDER BY id ASC')
      .all();
    res.json({ users: rows });
    return;
  }
  const rows = db
    .prepare('SELECT id, username, name, email, role, department, designation, is_active FROM users WHERE is_active = 1 ORDER BY name ASC')
    .all();
  res.json({ users: rows });
});

adminRouter.post('/users', requirePermission('users:manage'), (req: AuthedRequest, res) => {
  const { username, name, email, password, role, department, designation, phone } = req.body || {};
  if (!name || (!email && !username) || !password || !role) {
    res.status(400).json({ error: 'Name, username or email, password, and role are required.' });
    return;
  }
  if (!ROLES.includes(role)) {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }
  if (typeof password !== 'string' || password.length < 4) {
    res.status(400).json({ error: 'Password must be at least 4 characters.' });
    return;
  }

  const normalizedUsername = String(username || String(email).split('@')[0])
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const normalizedEmail = String(email || `${normalizedUsername}@sonigroup.in`)
    .trim()
    .toLowerCase();

  const exists = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)')
    .get(normalizedEmail, normalizedUsername);
  if (exists) {
    res.status(409).json({ error: 'A user with this username or email already exists.' });
    return;
  }

  const pwdHash = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users (username, name, email, password_hash, role, department, designation, phone, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      normalizedUsername,
      String(name).trim(),
      normalizedEmail,
      pwdHash,
      role,
      department || 'Bid & Tender Operations',
      designation || 'Executive',
      phone || ''
    );

  const created = db
    .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active, created_at FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as User;

  logAudit({
    user: req.authUser!,
    action: 'USER_CREATED',
    module: 'User Management',
    newValue: { id: created.id, username: created.username, email: created.email, role: created.role },
    remarks: `Created user ${created.name} (${created.role})`,
    ipAddress: getClientIp(req),
  });

  res.status(201).json({ user: created });
});

adminRouter.put('/users/:id', requirePermission('users:manage'), (req: AuthedRequest, res) => {
  const userId = Number(req.params.id);
  const existing = db
    .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active FROM users WHERE id = ?')
    .get(userId) as User | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const { username, name, role, department, designation, phone, is_active, password } = req.body || {};
  if (role && !ROLES.includes(role)) {
    res.status(400).json({ error: 'Invalid role.' });
    return;
  }

  const tx = db.transaction(() => {
    const nextUsername = username ? String(username).trim().toLowerCase() : existing.username;
    db.prepare(
      `UPDATE users SET username = ?, name = ?, role = ?, department = ?, designation = ?, phone = ?, is_active = ? WHERE id = ?`
    ).run(
      nextUsername,
      name ?? existing.name,
      role ?? existing.role,
      department ?? existing.department,
      designation ?? existing.designation,
      phone ?? existing.phone ?? '',
      typeof is_active === 'number' ? is_active : existing.is_active,
      userId
    );

    if (typeof password === 'string' && password.trim().length > 0) {
      if (password.trim().length < 4) {
        throw new Error('Reset password must be at least 4 characters.');
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password.trim()), userId);
    }

    const updated = db
      .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active, created_at FROM users WHERE id = ?')
      .get(userId) as User;

    logAudit({
      user: req.authUser!,
      action: 'USER_UPDATED',
      module: 'User Management',
      previousValue: existing,
      newValue: updated,
      remarks: `Updated profile/role for ${updated.username || updated.email}`,
      ipAddress: getClientIp(req),
    });

    return updated;
  });

  try {
    const updated = tx();
    res.json({ user: updated });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update user.' });
  }
});

adminRouter.get('/permissions', requirePermission('users:manage', 'settings:manage'), (_req, res) => {
  const rows = db.prepare('SELECT role, permission_key, enabled FROM role_permissions').all() as {
    role: string;
    permission_key: string;
    enabled: number;
  }[];
  const matrix: Record<string, string[]> = {};
  for (const r of ROLES) {
    matrix[r] = [];
  }
  for (const row of rows) {
    if (row.enabled === 1) {
      if (!matrix[row.role]) matrix[row.role] = [];
      matrix[row.role].push(row.permission_key);
    }
  }
  res.json({ permissionsCatalog: ALL_PERMISSIONS, matrix });
});

adminRouter.put('/permissions/:role', requirePermission('users:manage'), (req: AuthedRequest, res) => {
  const role = req.params.role;
  if (!ROLES.includes(role as (typeof ROLES)[number])) {
    res.status(400).json({ error: 'Unknown role.' });
    return;
  }
  if (role === 'ADMIN') {
    res.status(400).json({ error: 'Admin permissions are locked to full access.' });
    return;
  }
  const { permissions } = req.body || {};
  if (!Array.isArray(permissions)) {
    res.status(400).json({ error: 'Permissions array is required.' });
    return;
  }

  const validKeys = new Set<string>(ALL_PERMISSIONS.map((p) => p.key));
  const sanitized = permissions.filter((k) => typeof k === 'string' && validKeys.has(k));

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM role_permissions WHERE role = ?').run(role);
    const ins = db.prepare('INSERT INTO role_permissions (role, permission_key, enabled) VALUES (?, ?, 1)');
    for (const k of sanitized) {
      ins.run(role, k);
    }
    logAudit({
      user: req.authUser!,
      action: 'ROLE_PERMISSIONS_UPDATED',
      module: 'Settings',
      newValue: { role, permissions: sanitized },
      remarks: `Updated permissions for role ${role}`,
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ role, permissions: sanitized });
});

adminRouter.get('/master-data', (req, res) => {
  const type = typeof req.query.type === 'string' ? req.query.type : null;
  const includeInactive = req.query.includeInactive === 'true';
  let sql = 'SELECT * FROM master_data WHERE 1=1';
  const params: unknown[] = [];
  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  if (!includeInactive) {
    sql += ' AND is_active = 1';
  }
  sql += ' ORDER BY type ASC, sort_order ASC, id ASC';
  const items = db.prepare(sql).all(...params);
  res.json({ items });
});

adminRouter.post('/master-data', requirePermission('settings:manage'), (req: AuthedRequest, res) => {
  const { type, label, value, metadata_json, sort_order } = req.body || {};
  if (!type || !label || !value) {
    res.status(400).json({ error: 'Type, label, and value are required.' });
    return;
  }
  try {
    const info = db
      .prepare(
        `INSERT INTO master_data (type, label, value, metadata_json, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(
        String(type).trim().toUpperCase(),
        String(label).trim(),
        String(value).trim(),
        typeof metadata_json === 'string' ? metadata_json : JSON.stringify(metadata_json || {}),
        Number(sort_order || 99)
      );
    const created = db.prepare('SELECT * FROM master_data WHERE id = ?').get(Number(info.lastInsertRowid));
    logAudit({
      user: req.authUser!,
      action: 'MASTER_DATA_CREATED',
      module: 'Settings',
      newValue: created,
      remarks: `Added master data item ${label}`,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ item: created });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Duplicate or invalid master data entry.' });
  }
});

adminRouter.put('/master-data/:id', requirePermission('settings:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM master_data WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Master data entry not found.' });
    return;
  }
  const { label, value, metadata_json, sort_order, is_active } = req.body || {};
  db.prepare(
    `UPDATE master_data SET label = ?, value = ?, metadata_json = ?, sort_order = ?, is_active = ? WHERE id = ?`
  ).run(
    label ?? existing.label,
    value ?? existing.value,
    typeof metadata_json === 'string' ? metadata_json : existing.metadata_json,
    typeof sort_order === 'number' ? sort_order : existing.sort_order,
    typeof is_active === 'number' ? is_active : existing.is_active,
    id
  );
  const updated = db.prepare('SELECT * FROM master_data WHERE id = ?').get(id);
  logAudit({
    user: req.authUser!,
    action: 'MASTER_DATA_UPDATED',
    module: 'Settings',
    previousValue: existing,
    newValue: updated,
    ipAddress: getClientIp(req),
  });
  res.json({ item: updated });
});

adminRouter.delete('/master-data/:id', requirePermission('settings:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM master_data WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Master data entry not found.' });
    return;
  }
  db.prepare('DELETE FROM master_data WHERE id = ?').run(id);
  logAudit({
    user: req.authUser!,
    action: 'MASTER_DATA_DELETED',
    module: 'Settings',
    previousValue: existing,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

adminRouter.get('/audit-logs', requirePermission('audit:view'), (req, res) => {
  const { module, tender_id, search, page = '1', limit = '50' } = req.query;
  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(200, Math.max(1, Number(limit) || 50));
  const offset = (pageNum - 1) * limitNum;

  let where = 'WHERE 1=1';
  const params: unknown[] = [];

  if (typeof module === 'string' && module) {
    where += ' AND a.module = ?';
    params.push(module);
  }
  if (typeof tender_id === 'string' && tender_id) {
    where += ' AND a.tender_id = ?';
    params.push(Number(tender_id));
  }
  if (typeof search === 'string' && search.trim()) {
    where += ' AND (a.action LIKE ? OR a.user_name LIKE ? OR a.remarks LIKE ? OR t.internal_tender_id LIKE ?)';
    const q = `%${search.trim()}%`;
    params.push(q, q, q, q);
  }

  const totalRow = db
    .prepare(`SELECT COUNT(*) as c FROM audit_logs a LEFT JOIN tenders t ON t.id = a.tender_id ${where}`)
    .get(...params) as { c: number };

  const rows = db
    .prepare(
      `SELECT a.*, t.internal_tender_id as tender_internal_id
       FROM audit_logs a
       LEFT JOIN tenders t ON t.id = a.tender_id
       ${where}
       ORDER BY a.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limitNum, offset);

  res.json({ logs: rows, total: totalRow.c, page: pageNum, limit: limitNum });
});

adminRouter.get('/admin/backup', requirePermission('settings:manage'), (req: AuthedRequest, res) => {
  const snapshot = {
    exportedAt: new Date().toISOString(),
    exportedBy: req.authUser!.email,
    users: db.prepare('SELECT id, name, email, role, department, designation, phone, is_active, created_at FROM users').all(),
    oems: db.prepare('SELECT * FROM oems').all(),
    tenders: db.prepare('SELECT * FROM tenders').all(),
    eligibility_items: db.prepare('SELECT * FROM eligibility_items').all(),
    go_nogo_history: db.prepare('SELECT * FROM go_nogo_history').all(),
    oem_documents: db.prepare('SELECT * FROM oem_documents').all(),
    purchase_inquiries: db.prepare('SELECT * FROM purchase_inquiries').all(),
    oem_quotations: db.prepare('SELECT * FROM oem_quotations').all(),
    sale_price_sheets: db.prepare('SELECT * FROM sale_price_sheets').all(),
    sales_objections: db.prepare('SELECT * FROM sales_objections').all(),
    preparation_tasks: db.prepare('SELECT * FROM preparation_tasks').all(),
    tender_submissions: db.prepare('SELECT * FROM tender_submissions').all(),
    tender_evaluations: db.prepare('SELECT * FROM tender_evaluations').all(),
    tender_results: db.prepare('SELECT * FROM tender_results').all(),
    master_data: db.prepare('SELECT * FROM master_data').all(),
  };

  logAudit({
    user: req.authUser!,
    action: 'SYSTEM_BACKUP_EXPORTED',
    module: 'Settings',
    remarks: 'Full JSON database backup downloaded.',
    ipAddress: getClientIp(req),
  });

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="soni-group-gem-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(snapshot, null, 2));
});
