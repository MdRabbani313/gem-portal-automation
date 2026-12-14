import fs from 'node:fs';
import { Router } from 'express';
import { db } from '../db.ts';
import { getClientIp, logAudit, requireAuth, requirePermission, userHasPermission, type AuthedRequest } from '../auth.ts';
import { resolveSafeDocPath, uploadMiddleware } from '../storage.ts';

export const documentRouter = Router();
documentRouter.use(requireAuth);

documentRouter.get('/', (req: AuthedRequest, res) => {
  const canViewConf = userHasPermission(req.authUser!.role, 'pricing:view_confidential');
  const { tender_id, oem_id, category, search, expiring_soon } = req.query;

  let where = 'WHERE 1=1';
  const params: unknown[] = [];

  if (!canViewConf) {
    where += ' AND d.is_confidential = 0';
  }
  if (typeof tender_id === 'string' && tender_id) {
    where += ' AND d.tender_id = ?';
    params.push(Number(tender_id));
  }
  if (typeof oem_id === 'string' && oem_id) {
    where += ' AND d.oem_id = ?';
    params.push(Number(oem_id));
  }
  if (typeof category === 'string' && category) {
    where += ' AND d.category = ?';
    params.push(category);
  }
  if (typeof search === 'string' && search.trim()) {
    where += ' AND (d.original_name LIKE ? OR d.category LIKE ? OR t.internal_tender_id LIKE ?)';
    const q = `%${search.trim()}%`;
    params.push(q, q, q);
  }
  if (expiring_soon === 'true') {
    where += " AND d.expiry_date IS NOT NULL AND d.expiry_date != '' AND date(d.expiry_date) <= date('now', '+30 days')";
  }

  const rows = db
    .prepare(
      `SELECT d.id, d.tender_id, d.oem_id, d.category, d.original_name, d.mime_type, d.size_bytes,
              d.version, d.expiry_date, d.is_confidential, d.uploaded_by, d.created_at,
              u.name as uploaded_by_name, t.internal_tender_id as tender_internal_id, o.oem_name
       FROM documents d
       LEFT JOIN users u ON u.id = d.uploaded_by
       LEFT JOIN tenders t ON t.id = d.tender_id
       LEFT JOIN oems o ON o.id = d.oem_id
       ${where}
       ORDER BY d.id DESC`
    )
    .all(...params);

  res.json({ documents: rows });
});

documentRouter.post(
  '/upload',
  requirePermission('documents:upload'),
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
        return;
      }
      next();
    });
  },
  (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file attached.' });
      return;
    }

    const tenderId = req.body.tender_id ? Number(req.body.tender_id) : null;
    const oemId = req.body.oem_id ? Number(req.body.oem_id) : null;
    const category = typeof req.body.category === 'string' && req.body.category.trim() ? req.body.category.trim() : 'Bid Document';
    const expiryDate = typeof req.body.expiry_date === 'string' && req.body.expiry_date.trim() ? req.body.expiry_date.trim() : null;
    const isConfidential =
      req.body.is_confidential === '1' ||
      req.body.is_confidential === 'true' ||
      category.toLowerCase().includes('quotation') ||
      category.toLowerCase().includes('pricing')
        ? 1
        : 0;

    // Determine version number for same tender + category + original filename
    const prev = db
      .prepare(
        `SELECT MAX(version) as max_ver FROM documents
         WHERE COALESCE(tender_id, 0) = COALESCE(?, 0) AND category = ? AND original_name = ?`
      )
      .get(tenderId, category, file.originalname) as { max_ver: number | null };

    const version = (prev?.max_ver || 0) + 1;

    const info = db
      .prepare(
        `INSERT INTO documents (tender_id, oem_id, category, original_name, storage_key, mime_type, size_bytes, version, expiry_date, is_confidential, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tenderId,
        oemId,
        category,
        file.originalname,
        file.filename,
        file.mimetype || 'application/octet-stream',
        file.size,
        version,
        expiryDate,
        isConfidential,
        req.authUser!.id
      );

    const created = db
      .prepare(
        `SELECT d.id, d.tender_id, d.oem_id, d.category, d.original_name, d.mime_type, d.size_bytes,
                d.version, d.expiry_date, d.is_confidential, d.uploaded_by, d.created_at,
                u.name as uploaded_by_name
         FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.id = ?`
      )
      .get(Number(info.lastInsertRowid));

    logAudit({
      user: req.authUser!,
      action: 'DOCUMENT_UPLOADED',
      module: 'Document Management',
      tenderId,
      newValue: { id: Number(info.lastInsertRowid), name: file.originalname, category, version, isConfidential },
      remarks: `Uploaded ${file.originalname} (v${version}) in ${category}`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ document: created });
  }
);

documentRouter.get('/:id/download', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as
    | {
        id: number;
        storage_key: string;
        original_name: string;
        mime_type: string;
        is_confidential: number;
      }
    | undefined;

  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  if (doc.is_confidential === 1 && !userHasPermission(req.authUser!.role, 'pricing:view_confidential')) {
    res.status(403).json({ error: 'Access denied to confidential commercial document.' });
    return;
  }

  const resolved = resolveSafeDocPath(doc.storage_key);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Stored file not found on server.' });
    return;
  }

  const safeDownloadName = doc.original_name.replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
  fs.createReadStream(resolved).pipe(res);
});
