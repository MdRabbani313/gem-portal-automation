import { Router } from 'express';
import { db } from '../db.ts';
import { getClientIp, logAudit, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';

export const oemRouter = Router();
oemRouter.use(requireAuth);

oemRouter.get('/', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

  let sql = `
    SELECT o.*,
      (SELECT COUNT(*) FROM tender_oems to2 WHERE to2.oem_id = o.id) as linked_tenders_count,
      (SELECT COUNT(*) FROM oem_documents od WHERE od.oem_id = o.id AND od.status IN ('Requested','Pending')) as pending_docs_count
    FROM oems o
    WHERE 1=1
  `;
  const params: unknown[] = [];
  if (search) {
    sql += ' AND (o.oem_name LIKE ? OR o.contact_person LIKE ? OR o.product_categories LIKE ? OR o.email LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  if (status) {
    sql += ' AND o.status = ?';
    params.push(status);
  }
  sql += ' ORDER BY o.oem_name ASC';
  const oems = db.prepare(sql).all(...params);
  res.json({ oems });
});

oemRouter.post('/', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const {
    oem_name,
    company_details,
    contact_person,
    email,
    phone,
    address,
    product_categories,
    product_details,
    authorization_validity,
    status,
    remarks,
  } = req.body || {};

  if (!oem_name || typeof oem_name !== 'string' || !oem_name.trim()) {
    res.status(400).json({ error: 'OEM Name is required.' });
    return;
  }

  try {
    const info = db
      .prepare(
        `INSERT INTO oems (oem_name, company_details, contact_person, email, phone, address, product_categories, product_details, authorization_validity, status, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        oem_name.trim(),
        company_details || '',
        contact_person || '',
        email || '',
        phone || '',
        address || '',
        product_categories || '',
        product_details || '',
        authorization_validity || '',
        status || 'Active',
        remarks || ''
      );

    const created = db.prepare('SELECT * FROM oems WHERE id = ?').get(Number(info.lastInsertRowid));
    logAudit({
      user: req.authUser!,
      action: 'OEM_CREATED',
      module: 'OEM Master',
      newValue: created,
      remarks: `Created OEM: ${oem_name.trim()}`,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ oem: created });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'OEM already exists or invalid data.' });
  }
});

oemRouter.put('/:id', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM oems WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'OEM not found.' });
    return;
  }

  const {
    oem_name,
    company_details,
    contact_person,
    email,
    phone,
    address,
    product_categories,
    product_details,
    authorization_validity,
    status,
    remarks,
  } = req.body || {};

  db.prepare(
    `UPDATE oems
     SET oem_name = ?, company_details = ?, contact_person = ?, email = ?, phone = ?, address = ?,
         product_categories = ?, product_details = ?, authorization_validity = ?, status = ?, remarks = ?
     WHERE id = ?`
  ).run(
    oem_name ?? existing.oem_name,
    company_details ?? existing.company_details,
    contact_person ?? existing.contact_person,
    email ?? existing.email,
    phone ?? existing.phone,
    address ?? existing.address,
    product_categories ?? existing.product_categories,
    product_details ?? existing.product_details,
    authorization_validity ?? existing.authorization_validity,
    status ?? existing.status,
    remarks ?? existing.remarks,
    id
  );

  const updated = db.prepare('SELECT * FROM oems WHERE id = ?').get(id);
  logAudit({
    user: req.authUser!,
    action: 'OEM_UPDATED',
    module: 'OEM Master',
    previousValue: existing,
    newValue: updated,
    ipAddress: getClientIp(req),
  });
  res.json({ oem: updated });
});

oemRouter.delete('/:id', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const linked = db.prepare('SELECT COUNT(*) as c FROM tender_oems WHERE oem_id = ?').get(id) as { c: number };
  if (linked.c > 0) {
    res.status(400).json({ error: 'Cannot delete OEM linked to active or historical tenders. Set status to Inactive instead.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM oems WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'OEM not found.' });
    return;
  }
  db.prepare('DELETE FROM oems WHERE id = ?').run(id);
  logAudit({
    user: req.authUser!,
    action: 'OEM_DELETED',
    module: 'OEM Master',
    previousValue: existing,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});
