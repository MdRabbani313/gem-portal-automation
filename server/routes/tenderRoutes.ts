import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db, generateInternalTenderId } from '../db.ts';
import {
  getClientIp,
  logAudit,
  notifyUsers,
  requireAuth,
  requirePermission,
  userHasPermission,
  type AuthedRequest,
} from '../auth.ts';
import { DEFAULT_ELIGIBILITY_ITEMS, DEFAULT_PREPARATION_ITEMS } from '../constants.ts';
import { memoryUploadMiddleware } from '../storage.ts';
import type { Tender } from '../../src/types.ts';

export const tenderRouter = Router();
tenderRouter.use(requireAuth);

function assertTenderMutable(tender: Tender): void {
  if (tender.is_completed === 1) {
    throw new Error('This tender process is completed and locked. Use Audited Post-Closure Correction if authorized.');
  }
}

function assertTenderIsGo(tender: Tender): void {
  if (tender.go_nogo_decision === 'NO_GO' || tender.stage === 'NO_GO_CLOSED') {
    throw new Error('No-Go closed tenders cannot proceed into OEM coordination, purchase, or pricing workflows.');
  }
  if (tender.go_nogo_decision !== 'GO') {
    throw new Error('Go / No-Go decision must be marked GO before proceeding to this stage.');
  }
}

function recalcEligibilityPct(tenderId: number): number {
  const items = db
    .prepare('SELECT applicability, compliance_status FROM eligibility_items WHERE tender_id = ?')
    .all(tenderId) as { applicability: string; compliance_status: string }[];
  const applicable = items.filter((i) => i.applicability === 'Applicable');
  if (applicable.length === 0) return 100;
  const completed = applicable.filter((i) => i.compliance_status !== 'Pending').length;
  const pct = Math.round((completed / applicable.length) * 100);
  db.prepare('UPDATE tenders SET eligibility_pct = ?, updated_at = datetime(\'now\') WHERE id = ?').run(pct, tenderId);
  return pct;
}

function getEligibilityTemplateItems(): { category: string; requirement: string }[] {
  const rows = db
    .prepare("SELECT label, metadata_json FROM master_data WHERE type = 'ELIGIBILITY_TEMPLATE' AND is_active = 1 ORDER BY sort_order ASC, id ASC")
    .all() as { label: string; metadata_json: string }[];
  if (rows.length === 0) return DEFAULT_ELIGIBILITY_ITEMS;
  return rows.map((r) => {
    let category = 'General';
    try {
      const parsed = JSON.parse(r.metadata_json || '{}');
      if (parsed.category) category = String(parsed.category);
    } catch {
      // ignore
    }
    return { category, requirement: r.label };
  });
}

function getPreparationTemplateItems(): { task_name: string; is_mandatory: number }[] {
  const rows = db
    .prepare("SELECT label, metadata_json FROM master_data WHERE type = 'PREPARATION_TEMPLATE' AND is_active = 1 ORDER BY sort_order ASC, id ASC")
    .all() as { label: string; metadata_json: string }[];
  if (rows.length === 0) {
    return DEFAULT_PREPARATION_ITEMS.map((t) => ({ task_name: t, is_mandatory: 1 }));
  }
  return rows.map((r) => {
    let isMandatory = 1;
    try {
      const parsed = JSON.parse(r.metadata_json || '{}');
      if (parsed.is_mandatory === false) isMandatory = 0;
    } catch {
      // ignore
    }
    return { task_name: r.label, is_mandatory: isMandatory };
  });
}

// Download Excel template for bulk tender import
tenderRouter.get('/import-template', async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('GeM Tender Import Template');
  ws.columns = [
    { header: 'gem_bid_number*', key: 'gem_bid_number', width: 24 },
    { header: 'title*', key: 'title', width: 42 },
    { header: 'product_name*', key: 'product_name', width: 28 },
    { header: 'category*', key: 'category', width: 24 },
    { header: 'quantity*', key: 'quantity', width: 12 },
    { header: 'department_org*', key: 'department_org', width: 32 },
    { header: 'estimated_value', key: 'estimated_value', width: 18 },
    { header: 'emd_amount', key: 'emd_amount', width: 15 },
    { header: 'tender_fee', key: 'tender_fee', width: 14 },
    { header: 'delivery_location', key: 'delivery_location', width: 22 },
    { header: 'consignee_details', key: 'consignee_details', width: 30 },
    { header: 'bid_start_date (YYYY-MM-DD)', key: 'bid_start_date', width: 24 },
    { header: 'bid_end_date* (YYYY-MM-DD)', key: 'bid_end_date', width: 24 },
    { header: 'technical_opening_date (YYYY-MM-DD)', key: 'technical_opening_date', width: 28 },
    { header: 'gem_url', key: 'gem_url', width: 36 },
    { header: 'remarks', key: 'remarks', width: 30 },
  ];
  ws.addRow({
    gem_bid_number: 'GEM/2026/B/5991001',
    title: 'Supply of Enterprise Rackmount Servers',
    product_name: '2U Dual-Socket Xeon Server',
    category: 'IT Hardware & Networking',
    quantity: 10,
    department_org: 'ISRO — SAC Ahmedabad',
    estimated_value: 4500000,
    emd_amount: 90000,
    tender_fee: 0,
    delivery_location: 'Ahmedabad, Gujarat',
    consignee_details: 'Purchase Officer, SAC ISRO Ahmedabad',
    bid_start_date: '2026-12-10',
    bid_end_date: '2026-12-28',
    technical_opening_date: '2026-12-29',
    gem_url: 'https://bidplus.gem.gov.in/bidding/bid/show/5991001',
    remarks: 'Imported via validated template',
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="soni-group-gem-import-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// Bulk import tenders from Excel/CSV
tenderRouter.post(
  '/import',
  requirePermission('tender:create'),
  (req, res, next) => {
    memoryUploadMiddleware.single('file')(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload error' });
        return;
      }
      next();
    });
  },
  async (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please upload an .xlsx or .csv file.' });
      return;
    }

    const rowsToImport: Record<string, string>[] = [];
    const ext = req.file.originalname.toLowerCase();

    try {
      if (ext.endsWith('.csv')) {
        const text = req.file.buffer.toString('utf8');
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          res.status(400).json({ error: 'CSV file must contain a header row and at least one data row.' });
          return;
        }
        const parseCsvLine = (line: string): string[] => {
          const out: string[] = [];
          let cur = '';
          let inQ = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (inQ && line[i + 1] === '"') {
                cur += '"';
                i++;
              } else {
                inQ = !inQ;
              }
            } else if (ch === ',' && !inQ) {
              out.push(cur.trim());
              cur = '';
            } else {
              cur += ch;
            }
          }
          out.push(cur.trim());
          return out;
        };
        const headers = parseCsvLine(lines[0]).map((h) => h.replace(/\*/g, '').split(' ')[0].trim());
        for (let r = 1; r < lines.length; r++) {
          const vals = parseCsvLine(lines[r]);
          const obj: Record<string, string> = {};
          headers.forEach((h, idx) => {
            obj[h] = vals[idx] || '';
          });
          rowsToImport.push(obj);
        }
      } else {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
        const ws = wb.worksheets[0];
        if (!ws || ws.rowCount < 2) {
          res.status(400).json({ error: 'Excel worksheet is empty.' });
          return;
        }
        const headerRow = ws.getRow(1);
        const headers: string[] = [];
        headerRow.eachCell((cell, colNum) => {
          headers[colNum] = String(cell.value || '').replace(/\*/g, '').split(' ')[0].trim();
        });
        for (let r = 2; r <= ws.rowCount; r++) {
          const row = ws.getRow(r);
          const obj: Record<string, string> = {};
          let hasData = false;
          headers.forEach((h, colNum) => {
            if (!h) return;
            const rawVal = row.getCell(colNum).value;
            let strVal = '';
            if (rawVal instanceof Date) {
              strVal = rawVal.toISOString().slice(0, 10);
            } else if (rawVal && typeof rawVal === 'object' && 'text' in rawVal) {
              strVal = String((rawVal as { text: unknown }).text);
            } else if (rawVal !== null && rawVal !== undefined) {
              strVal = String(rawVal).trim();
            }
            if (strVal) hasData = true;
            obj[h] = strVal;
          });
          if (hasData) rowsToImport.push(obj);
        }
      }
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse import file.' });
      return;
    }

    const errors: string[] = [];
    const importedIds: string[] = [];
    const eligTemplate = getEligibilityTemplateItems();

    const tx = db.transaction(() => {
      rowsToImport.forEach((row, idx) => {
        const rowNum = idx + 2;
        const bidNo = (row.gem_bid_number || '').trim();
        const title = (row.title || '').trim();
        const productName = (row.product_name || '').trim();
        const dept = (row.department_org || '').trim();
        const endDate = (row.bid_end_date || '').trim();

        if (!bidNo || !title || !productName || !dept || !endDate) {
          errors.push(`Row ${rowNum}: Missing required fields (gem_bid_number, title, product_name, department_org, bid_end_date).`);
          return;
        }
        const dup = db.prepare('SELECT id FROM tenders WHERE LOWER(gem_bid_number) = LOWER(?)').get(bidNo);
        if (dup) {
          errors.push(`Row ${rowNum}: Duplicate GeM Bid Number "${bidNo}".`);
          return;
        }

        const internalId = generateInternalTenderId();
        const info = db
          .prepare(
            `INSERT INTO tenders (
              internal_tender_id, gem_bid_number, title, product_name, category, quantity,
              department_org, estimated_value, emd_amount, tender_fee, delivery_location,
              consignee_details, bid_start_date, bid_end_date, technical_opening_date, gem_url,
              assigned_executive_id, stage, status, remarks, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REGISTERED', 'Registered', ?, ?)`
          )
          .run(
            internalId,
            bidNo,
            title,
            productName,
            row.category || 'IT Hardware & Networking',
            Number(row.quantity) || 1,
            dept,
            Number(row.estimated_value) || 0,
            Number(row.emd_amount) || 0,
            Number(row.tender_fee) || 0,
            row.delivery_location || '',
            row.consignee_details || '',
            row.bid_start_date || '',
            endDate,
            row.technical_opening_date || '',
            row.gem_url || '',
            req.authUser!.id,
            row.remarks || 'Bulk imported',
            req.authUser!.id
          );
        const tenderId = Number(info.lastInsertRowid);
        for (const el of eligTemplate) {
          db.prepare(
            `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
             VALUES (?, ?, ?, 'Applicable', 'Pending', 'Pending', '', ?)`
          ).run(tenderId, el.category, el.requirement, req.authUser!.id);
        }
        importedIds.push(internalId);
      });

      if (importedIds.length > 0) {
        logAudit({
          user: req.authUser!,
          action: 'TENDERS_BULK_IMPORTED',
          module: 'Tender Register',
          newValue: { count: importedIds.length, ids: importedIds },
          remarks: `Imported ${importedIds.length} tenders from ${req.file!.originalname}`,
          ipAddress: getClientIp(req),
        });
      }
    });

    tx();
    res.json({ importedCount: importedIds.length, importedIds, errors });
  }
);

// List tenders with full filtering, sorting, pagination, and role scoping
tenderRouter.get('/', (req: AuthedRequest, res) => {
  const {
    search,
    bid_number,
    category,
    department,
    location,
    status,
    stage,
    assigned_executive_id,
    min_value,
    max_value,
    deadline_from,
    deadline_to,
    sort_by = 'created_at',
    sort_dir = 'desc',
    page = '1',
    limit = '25',
  } = req.query;

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 25));
  const offset = (pageNum - 1) * limitNum;

  let where = 'WHERE 1=1';
  const params: unknown[] = [];

  // Role-based scope awareness: Sales Individuals see tenders from Boss Approval / Sales Review onward or assigned to them
  const role = req.authUser!.role;
  if (role === 'SALES_INDIVIDUAL') {
    where += ` AND (t.assigned_sales_id = ? OR t.stage IN ('SALES_REVIEW','TENDER_PREPARATION','SUBMITTED','EVALUATION','PROCESS_COMPLETED'))`;
    params.push(req.authUser!.id);
  } else if (role === 'PURCHASE_EXECUTIVE') {
    where += ` AND (t.go_nogo_decision = 'GO' AND (pi.assigned_purchase_exec_id = ? OR t.stage IN ('QUOTATION_COLLECTION','PRICING_VERIFICATION_SE','PRICING_VERIFICATION_PM','COMPARATIVE_AND_SALE_PRICE','BOSS_APPROVAL','PRICING_REVISION')))`;
    params.push(req.authUser!.id);
  }

  if (typeof search === 'string' && search.trim()) {
    where +=
      ' AND (t.internal_tender_id LIKE ? OR t.gem_bid_number LIKE ? OR t.title LIKE ? OR t.product_name LIKE ? OR t.department_org LIKE ?)';
    const q = `%${search.trim()}%`;
    params.push(q, q, q, q, q);
  }
  if (typeof bid_number === 'string' && bid_number.trim()) {
    where += ' AND t.gem_bid_number LIKE ?';
    params.push(`%${bid_number.trim()}%`);
  }
  if (typeof category === 'string' && category) {
    where += ' AND t.category = ?';
    params.push(category);
  }
  if (typeof department === 'string' && department.trim()) {
    where += ' AND t.department_org LIKE ?';
    params.push(`%${department.trim()}%`);
  }
  if (typeof location === 'string' && location.trim()) {
    where += ' AND t.delivery_location LIKE ?';
    params.push(`%${location.trim()}%`);
  }
  if (typeof status === 'string' && status) {
    where += ' AND t.status = ?';
    params.push(status);
  }
  if (typeof stage === 'string' && stage) {
    where += ' AND t.stage = ?';
    params.push(stage);
  }
  if (typeof assigned_executive_id === 'string' && assigned_executive_id) {
    where += ' AND t.assigned_executive_id = ?';
    params.push(Number(assigned_executive_id));
  }
  if (typeof min_value === 'string' && min_value !== '') {
    where += ' AND t.estimated_value >= ?';
    params.push(Number(min_value));
  }
  if (typeof max_value === 'string' && max_value !== '') {
    where += ' AND t.estimated_value <= ?';
    params.push(Number(max_value));
  }
  if (typeof deadline_from === 'string' && deadline_from) {
    where += ' AND date(t.bid_end_date) >= date(?)';
    params.push(deadline_from);
  }
  if (typeof deadline_to === 'string' && deadline_to) {
    where += ' AND date(t.bid_end_date) <= date(?)';
    params.push(deadline_to);
  }

  const allowedSorts: Record<string, string> = {
    created_at: 't.created_at',
    bid_end_date: 't.bid_end_date',
    estimated_value: 't.estimated_value',
    internal_tender_id: 't.internal_tender_id',
    stage: 't.stage',
  };
  const orderCol = allowedSorts[String(sort_by)] || 't.created_at';
  const orderDir = String(sort_dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const countRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM tenders t
       LEFT JOIN purchase_inquiries pi ON pi.tender_id = t.id
       ${where}`
    )
    .get(...params) as { c: number };

  const rows = db
    .prepare(
      `SELECT t.*, u1.name as assigned_executive_name, u2.name as assigned_sales_name
       FROM tenders t
       LEFT JOIN users u1 ON u1.id = t.assigned_executive_id
       LEFT JOIN users u2 ON u2.id = t.assigned_sales_id
       LEFT JOIN purchase_inquiries pi ON pi.tender_id = t.id
       ${where}
       ORDER BY ${orderCol} ${orderDir}
       LIMIT ? OFFSET ?`
    )
    .all(...params, limitNum, offset);

  res.json({ tenders: rows, total: countRow.c, page: pageNum, limit: limitNum });
});

// Stage 1: Register new tender
tenderRouter.post('/', requirePermission('tender:create'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  if (!b.gem_bid_number || !b.title || !b.product_name || !b.department_org || !b.bid_end_date) {
    res.status(400).json({
      error: 'GeM Bid Number, Tender Title, Product Name, Department/Organization, and Bid End Date are required.',
    });
    return;
  }

  const bidNo = String(b.gem_bid_number).trim();
  const dup = db.prepare('SELECT id, internal_tender_id FROM tenders WHERE LOWER(gem_bid_number) = LOWER(?)').get(bidNo) as
    | { id: number; internal_tender_id: string }
    | undefined;
  if (dup) {
    res.status(409).json({
      error: `Duplicate GeM Bid Number: already registered under ${dup.internal_tender_id}.`,
    });
    return;
  }

  const internalId = generateInternalTenderId();
  const assignedExecId = b.assigned_executive_id ? Number(b.assigned_executive_id) : req.authUser!.id;
  const assignedSalesId = b.assigned_sales_id ? Number(b.assigned_sales_id) : null;
  const eligTemplate = getEligibilityTemplateItems();

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO tenders (
          internal_tender_id, gem_bid_number, title, product_name, category, quantity,
          department_org, estimated_value, emd_amount, tender_fee, delivery_location,
          consignee_details, bid_start_date, bid_end_date, technical_opening_date, gem_url,
          assigned_executive_id, assigned_sales_id, stage, status, remarks, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REGISTERED', 'Registered', ?, ?)`
      )
      .run(
        internalId,
        bidNo,
        String(b.title).trim(),
        String(b.product_name).trim(),
        b.category || 'IT Hardware & Networking',
        Number(b.quantity) || 1,
        String(b.department_org).trim(),
        Number(b.estimated_value) || 0,
        Number(b.emd_amount) || 0,
        Number(b.tender_fee) || 0,
        b.delivery_location || '',
        b.consignee_details || '',
        b.bid_start_date || '',
        String(b.bid_end_date).trim(),
        b.technical_opening_date || '',
        b.gem_url || '',
        assignedExecId,
        assignedSalesId,
        b.remarks || '',
        req.authUser!.id
      );

    const tenderId = Number(info.lastInsertRowid);
    const insEl = db.prepare(
      `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
       VALUES (?, ?, ?, 'Applicable', 'Pending', 'Pending', '', ?)`
    );
    for (const el of eligTemplate) {
      insEl.run(tenderId, el.category, el.requirement, req.authUser!.id);
    }

    logAudit({
      user: req.authUser!,
      action: 'TENDER_REGISTERED',
      module: 'Tender Register',
      tenderId,
      newValue: { internal_tender_id: internalId, gem_bid_number: bidNo, title: b.title },
      remarks: 'New GeM tender registered.',
      ipAddress: getClientIp(req),
    });

    if (assignedExecId) {
      notifyUsers({
        userIds: [assignedExecId],
        tenderId,
        eventType: 'TENDER_ASSIGNED',
        title: `Tender Assigned: ${internalId}`,
        message: `You have been assigned GeM Bid ${bidNo} (${b.title}). Deadline: ${b.bid_end_date}.`,
      });
    }

    return tenderId;
  });

  const tenderId = tx();
  const created = db.prepare('SELECT * FROM tenders WHERE id = ?').get(tenderId);
  res.status(201).json({ tender: created });
});

// Get complete tender detail dossier (with backend confidentiality enforcement)
tenderRouter.get('/:id', (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db
    .prepare(
      `SELECT t.*, u1.name as assigned_executive_name, u2.name as assigned_sales_name
       FROM tenders t
       LEFT JOIN users u1 ON u1.id = t.assigned_executive_id
       LEFT JOIN users u2 ON u2.id = t.assigned_sales_id
       WHERE t.id = ?`
    )
    .get(id) as Tender | undefined;

  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }

  const confidentialAllowed = userHasPermission(req.authUser!.role, 'pricing:view_confidential');

  const documents = db
    .prepare(
      `SELECT d.id, d.tender_id, d.oem_id, d.category, d.original_name, d.mime_type, d.size_bytes,
              d.version, d.expiry_date, d.is_confidential, d.uploaded_by, d.created_at,
              u.name as uploaded_by_name, o.oem_name
       FROM documents d
       LEFT JOIN users u ON u.id = d.uploaded_by
       LEFT JOIN oems o ON o.id = d.oem_id
       WHERE d.tender_id = ? ${confidentialAllowed ? '' : 'AND d.is_confidential = 0'}
       ORDER BY d.id DESC`
    )
    .all(id);

  const eligibility = db
    .prepare(
      `SELECT e.*, d.original_name as supporting_document_name, u.name as updated_by_name
       FROM eligibility_items e
       LEFT JOIN documents d ON d.id = e.supporting_document_id
       LEFT JOIN users u ON u.id = e.updated_by
       WHERE e.tender_id = ?
       ORDER BY e.id ASC`
    )
    .all(id);

  const goNoGoHistory = db
    .prepare(
      `SELECT g.*, u.name as decided_by_name
       FROM go_nogo_history g
       LEFT JOIN users u ON u.id = g.decided_by
       WHERE g.tender_id = ?
       ORDER BY g.id DESC`
    )
    .all(id);

  const oems = db
    .prepare(
      `SELECT to2.*, o.oem_name, o.contact_person, o.email, o.phone, o.authorization_validity
       FROM tender_oems to2
       JOIN oems o ON o.id = to2.oem_id
       WHERE to2.tender_id = ?
       ORDER BY o.oem_name ASC`
    )
    .all(id);

  const oemDocs = db
    .prepare(
      `SELECT od.*, o.oem_name, d.original_name as document_name_file
       FROM oem_documents od
       JOIN oems o ON o.id = od.oem_id
       LEFT JOIN documents d ON d.id = od.document_id
       WHERE od.tender_id = ?
       ORDER BY od.id DESC`
    )
    .all(id);

  const inquiry = db
    .prepare(
      `SELECT pi.*, u1.name as submitted_by_name, u2.name as assigned_purchase_exec_name, d.original_name as supporting_document_name
       FROM purchase_inquiries pi
       LEFT JOIN users u1 ON u1.id = pi.submitted_by
       LEFT JOIN users u2 ON u2.id = pi.assigned_purchase_exec_id
       LEFT JOIN documents d ON d.id = pi.supporting_document_id
       WHERE pi.tender_id = ?`
    )
    .get(id) || null;

  // Confidential quotations strictly hidden when user lacks pricing:view_confidential
  const quotations = confidentialAllowed
    ? db
        .prepare(
          `SELECT q.*, u.name as entered_by_name, d.original_name as document_name
           FROM oem_quotations q
           LEFT JOIN users u ON u.id = q.entered_by
           LEFT JOIN documents d ON d.id = q.document_id
           WHERE q.tender_id = ?
           ORDER BY q.is_superseded ASC, q.id DESC`
        )
        .all(id)
    : null;

  const verifications = db
    .prepare(
      `SELECT pv.*, u.name as acted_by_name
       FROM pricing_verifications pv
       LEFT JOIN users u ON u.id = pv.acted_by
       WHERE pv.tender_id = ?
       ORDER BY pv.id DESC`
    )
    .all(id);

  const rawSheets = db
    .prepare(
      `SELECT s.*, u1.name as prepared_by_name, u2.name as approved_by_name
       FROM sale_price_sheets s
       LEFT JOIN users u1 ON u1.id = s.prepared_by
       LEFT JOIN users u2 ON u2.id = s.approved_by
       WHERE s.tender_id = ?
       ORDER BY s.revision_no DESC, s.id DESC`
    )
    .all(id) as Record<string, unknown>[];

  // Strip confidential purchase cost & margin fields from Sale Price Sheets for unauthorized roles (e.g. Sales Individual)
  const salePriceSheets = rawSheets.map((s) => {
    if (confidentialAllowed) return s;
    return {
      ...s,
      selected_oem_name: 'Confidential (Purchase Managed)',
      total_purchase_cost: 0,
      gross_profit: 0,
      gross_margin_pct: 0,
      markup_pct: 0,
    };
  });

  const salesReviews = db
    .prepare(
      `SELECT sr.*, u.name as reviewed_by_name
       FROM sales_objections sr
       LEFT JOIN users u ON u.id = sr.reviewed_by
       WHERE sr.tender_id = ?
       ORDER BY sr.id DESC`
    )
    .all(id);

  const preparationTasks = db
    .prepare(
      `SELECT pt.*, u.name as assigned_user_name, d.original_name as document_name
       FROM preparation_tasks pt
       LEFT JOIN users u ON u.id = pt.assigned_user_id
       LEFT JOIN documents d ON d.id = pt.document_id
       WHERE pt.tender_id = ?
       ORDER BY pt.id ASC`
    )
    .all(id);

  const submission = db
    .prepare(
      `SELECT ts.*, u.name as submitted_by_name, d.original_name as acknowledgement_doc_name
       FROM tender_submissions ts
       LEFT JOIN users u ON u.id = ts.submitted_by
       LEFT JOIN documents d ON d.id = ts.acknowledgement_doc_id
       WHERE ts.tender_id = ?`
    )
    .get(id) || null;

  const evaluations = db
    .prepare(
      `SELECT te.*, u.name as updated_by_name, d.original_name as document_name
       FROM tender_evaluations te
       LEFT JOIN users u ON u.id = te.updated_by
       LEFT JOIN documents d ON d.id = te.document_id
       WHERE te.tender_id = ?
       ORDER BY te.id DESC`
    )
    .all(id);

  const result = db
    .prepare(
      `SELECT tr.*, u.name as updated_by_name
       FROM tender_results tr
       LEFT JOIN users u ON u.id = tr.updated_by
       WHERE tr.tender_id = ?`
    )
    .get(id) || null;

  const auditTimeline = db
    .prepare(
      `SELECT a.* FROM audit_logs a
       WHERE a.tender_id = ?
       ORDER BY a.id DESC
       LIMIT 100`
    )
    .all(id);

  res.json({
    tender,
    confidentialAllowed,
    documents,
    eligibility,
    goNoGoHistory,
    oems,
    oemDocs,
    inquiry,
    quotations,
    verifications,
    salePriceSheets,
    salesReviews,
    preparationTasks,
    submission,
    evaluations,
    result,
    auditTimeline,
  });
});

// Update tender core metadata
tenderRouter.put('/:id', requirePermission('tender:edit'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(existing);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const b = req.body || {};
  if (b.gem_bid_number && String(b.gem_bid_number).trim().toLowerCase() !== existing.gem_bid_number.toLowerCase()) {
    const dup = db
      .prepare('SELECT id FROM tenders WHERE LOWER(gem_bid_number) = LOWER(?) AND id != ?')
      .get(String(b.gem_bid_number).trim(), id);
    if (dup) {
      res.status(409).json({ error: 'Another tender already uses this GeM Bid Number.' });
      return;
    }
  }

  db.prepare(
    `UPDATE tenders SET
      gem_bid_number = ?, title = ?, product_name = ?, category = ?, quantity = ?,
      department_org = ?, estimated_value = ?, emd_amount = ?, tender_fee = ?,
      delivery_location = ?, consignee_details = ?, bid_start_date = ?, bid_end_date = ?,
      technical_opening_date = ?, gem_url = ?, assigned_executive_id = ?, assigned_sales_id = ?,
      remarks = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    b.gem_bid_number ?? existing.gem_bid_number,
    b.title ?? existing.title,
    b.product_name ?? existing.product_name,
    b.category ?? existing.category,
    b.quantity !== undefined ? Number(b.quantity) : existing.quantity,
    b.department_org ?? existing.department_org,
    b.estimated_value !== undefined ? Number(b.estimated_value) : existing.estimated_value,
    b.emd_amount !== undefined ? Number(b.emd_amount) : existing.emd_amount,
    b.tender_fee !== undefined ? Number(b.tender_fee) : existing.tender_fee,
    b.delivery_location ?? existing.delivery_location,
    b.consignee_details ?? existing.consignee_details,
    b.bid_start_date ?? existing.bid_start_date,
    b.bid_end_date ?? existing.bid_end_date,
    b.technical_opening_date ?? existing.technical_opening_date,
    b.gem_url ?? existing.gem_url,
    b.assigned_executive_id !== undefined ? b.assigned_executive_id : existing.assigned_executive_id,
    b.assigned_sales_id !== undefined ? b.assigned_sales_id : existing.assigned_sales_id,
    b.remarks ?? existing.remarks,
    id
  );

  const updated = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id);
  logAudit({
    user: req.authUser!,
    action: 'TENDER_UPDATED',
    module: 'Tender Register',
    tenderId: id,
    previousValue: { title: existing.title, bid_end_date: existing.bid_end_date, estimated_value: existing.estimated_value },
    newValue: { title: b.title ?? existing.title, bid_end_date: b.bid_end_date ?? existing.bid_end_date, estimated_value: b.estimated_value ?? existing.estimated_value },
    remarks: 'Updated tender details.',
    ipAddress: getClientIp(req),
  });
  res.json({ tender: updated });
});

// STAGE 2: Eligibility checklist update & custom item addition
tenderRouter.put('/:id/eligibility', requirePermission('eligibility:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const { items, newItem } = req.body || {};
  const tx = db.transaction(() => {
    if (Array.isArray(items)) {
      const upd = db.prepare(
        `UPDATE eligibility_items
         SET applicability = ?, compliance_status = ?, verification_status = ?, supporting_document_id = ?, remarks = ?, updated_by = ?, updated_at = datetime('now')
         WHERE id = ? AND tender_id = ?`
      );
      for (const item of items) {
        upd.run(
          item.applicability || 'Applicable',
          item.compliance_status || 'Pending',
          item.verification_status || 'Pending',
          item.supporting_document_id || null,
          item.remarks || '',
          req.authUser!.id,
          item.id,
          id
        );
      }
    }

    if (newItem && typeof newItem.requirement === 'string' && newItem.requirement.trim()) {
      db.prepare(
        `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
         VALUES (?, ?, ?, 'Applicable', 'Pending', 'Pending', ?, ?)`
      ).run(id, newItem.category || 'Custom', newItem.requirement.trim(), newItem.remarks || '', req.authUser!.id);
    }

    if (tender.stage === 'REGISTERED') {
      db.prepare("UPDATE tenders SET stage = 'ELIGIBILITY_REVIEW', status = 'Eligibility Review' WHERE id = ?").run(id);
    }

    const pct = recalcEligibilityPct(id);
    logAudit({
      user: req.authUser!,
      action: 'ELIGIBILITY_UPDATED',
      module: 'Eligibility Analysis',
      tenderId: id,
      newValue: { eligibility_pct: pct },
      remarks: `Updated eligibility checklist (${pct}% evaluated).`,
      ipAddress: getClientIp(req),
    });
    return pct;
  });

  const eligibilityPct = tx();
  res.json({ eligibility_pct: eligibilityPct });
});

// STAGE 3: Go / No-Go Decision
tenderRouter.post('/:id/go-nogo', requirePermission('gonogo:decide'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const { decision, reason, remarks } = req.body || {};
  if (decision !== 'GO' && decision !== 'NO_GO') {
    res.status(400).json({ error: 'Decision must be GO or NO_GO.' });
    return;
  }
  if (decision === 'NO_GO' && (!reason || !String(reason).trim())) {
    res.status(400).json({ error: 'Mandatory No-Go reason is required.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO go_nogo_history (tender_id, decision, reason, remarks, decided_by)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, decision, reason || '', remarks || '', req.authUser!.id);

    if (decision === 'GO') {
      db.prepare(
        `UPDATE tenders SET go_nogo_decision = 'GO', no_go_reason = NULL, stage = 'OEM_COORDINATION', status = 'OEM Coordination', updated_at = datetime('now')
         WHERE id = ?`
      ).run(id);

      notifyUsers({
        roles: ['PURCHASE_MANAGER', 'SENIOR_EXECUTIVE'],
        tenderId: id,
        eventType: 'TENDER_GO_DECISION',
        title: `GO Decision: ${tender.internal_tender_id}`,
        message: `${tender.title} marked GO by ${req.authUser!.name}. Entered OEM Coordination.`,
      });
    } else {
      db.prepare(
        `UPDATE tenders SET go_nogo_decision = 'NO_GO', no_go_reason = ?, stage = 'NO_GO_CLOSED', status = 'Closed (No-Go)', is_completed = 1, closing_remarks = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(String(reason).trim(), remarks || `No-Go: ${reason}`, id);

      notifyUsers({
        roles: ['PURCHASE_MANAGER', 'BOSS'],
        tenderId: id,
        eventType: 'TENDER_NOGO_CLOSED',
        title: `NO-GO Closed: ${tender.internal_tender_id}`,
        message: `${tender.title} closed as NO-GO. Reason: ${reason}.`,
      });
    }

    logAudit({
      user: req.authUser!,
      action: decision === 'GO' ? 'GO_DECISION' : 'NO_GO_CLOSED',
      module: 'Go / No-Go',
      tenderId: id,
      previousValue: { stage: tender.stage, go_nogo_decision: tender.go_nogo_decision },
      newValue: { decision, reason, remarks },
      remarks: remarks || reason || decision,
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

// STAGE 4: OEM Coordination
tenderRouter.post('/:id/oems', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
    assertTenderIsGo(tender);
  } catch (err: unknown) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  const { oem_id, notes } = req.body || {};
  if (!oem_id) {
    res.status(400).json({ error: 'OEM selection is required.' });
    return;
  }

  try {
    db.prepare(`INSERT INTO tender_oems (tender_id, oem_id, notes, added_by) VALUES (?, ?, ?, ?)`).run(
      id,
      Number(oem_id),
      notes || '',
      req.authUser!.id
    );
    logAudit({
      user: req.authUser!,
      action: 'TENDER_OEM_LINKED',
      module: 'OEM Coordination',
      tenderId: id,
      newValue: { oem_id, notes },
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ ok: true });
  } catch {
    res.status(409).json({ error: 'This OEM is already linked to the tender.' });
  }
});

tenderRouter.post('/:id/oem-docs', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
    assertTenderIsGo(tender);
  } catch (err: unknown) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  const b = req.body || {};
  if (!b.oem_id || !b.document_name || !b.doc_type) {
    res.status(400).json({ error: 'OEM, Document Name, and Document Type are required.' });
    return;
  }

  const info = db
    .prepare(
      `INSERT INTO oem_documents (tender_id, oem_id, document_name, doc_type, requested_date, expected_date, received_date, expiry_date, status, document_id, remarks, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      Number(b.oem_id),
      String(b.document_name).trim(),
      String(b.doc_type).trim(),
      b.requested_date || new Date().toISOString().slice(0, 10),
      b.expected_date || '',
      b.received_date || null,
      b.expiry_date || null,
      b.status || 'Requested',
      b.document_id ? Number(b.document_id) : null,
      b.remarks || '',
      req.authUser!.id
    );

  logAudit({
    user: req.authUser!,
    action: 'OEM_DOCUMENT_TRACKED',
    module: 'OEM Coordination',
    tenderId: id,
    newValue: { oem_id: b.oem_id, document_name: b.document_name, status: b.status || 'Requested' },
    ipAddress: getClientIp(req),
  });

  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

tenderRouter.put('/:id/oem-docs/:docId', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const docId = Number(req.params.docId);
  const existing = db.prepare('SELECT * FROM oem_documents WHERE id = ? AND tender_id = ?').get(docId, id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'OEM document tracker entry not found.' });
    return;
  }

  const b = req.body || {};
  const nextStatus = b.status ?? existing.status;
  const receivedDate =
    b.received_date !== undefined
      ? b.received_date
      : nextStatus === 'Received' && !existing.received_date
        ? new Date().toISOString().slice(0, 10)
        : existing.received_date;

  db.prepare(
    `UPDATE oem_documents
     SET status = ?, expected_date = ?, received_date = ?, expiry_date = ?, document_id = ?, remarks = ?, updated_by = ?
     WHERE id = ? AND tender_id = ?`
  ).run(
    nextStatus,
    b.expected_date ?? existing.expected_date,
    receivedDate,
    b.expiry_date !== undefined ? b.expiry_date : existing.expiry_date,
    b.document_id !== undefined ? b.document_id : existing.document_id,
    b.remarks ?? existing.remarks,
    req.authUser!.id,
    docId,
    id
  );

  logAudit({
    user: req.authUser!,
    action: 'OEM_DOCUMENT_UPDATED',
    module: 'OEM Coordination',
    tenderId: id,
    previousValue: { status: existing.status },
    newValue: { status: nextStatus, document_id: b.document_id ?? existing.document_id },
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

tenderRouter.post('/:id/oem-docs/:docId/remind', requirePermission('oem:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const docId = Number(req.params.docId);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  const doc = db
    .prepare('SELECT od.*, o.oem_name FROM oem_documents od JOIN oems o ON o.id = od.oem_id WHERE od.id = ? AND od.tender_id = ?')
    .get(docId, id) as { document_name: string; oem_name: string } | undefined;

  if (!tender || !doc) {
    res.status(404).json({ error: 'Record not found.' });
    return;
  }

  db.prepare("UPDATE oem_documents SET last_reminded_at = datetime('now') WHERE id = ?").run(docId);

  if (tender.assigned_executive_id) {
    notifyUsers({
      userIds: [tender.assigned_executive_id],
      tenderId: id,
      eventType: 'OEM_FOLLOWUP_REMINDER',
      title: `OEM Follow-up Logged: ${tender.internal_tender_id}`,
      message: `Follow-up reminder dispatched for "${doc.document_name}" from ${doc.oem_name}.`,
    });
  }
  logAudit({
    user: req.authUser!,
    action: 'OEM_FOLLOWUP_REMINDER',
    module: 'OEM Coordination',
    tenderId: id,
    remarks: `Sent follow-up reminder for ${doc.document_name} (${doc.oem_name})`,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

tenderRouter.post('/:id/oem-exception', requirePermission('oem:exception'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { reason } = req.body || {};
  if (!reason || !String(reason).trim()) {
    res.status(400).json({ error: 'Exception justification reason is required.' });
    return;
  }
  db.prepare(
    `UPDATE tenders SET oem_exception_approved = 1, oem_exception_reason = ?, oem_exception_by = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(String(reason).trim(), req.authUser!.id, id);

  logAudit({
    user: req.authUser!,
    action: 'OEM_EXCEPTION_APPROVED',
    module: 'OEM Coordination',
    tenderId: id,
    newValue: { reason },
    remarks: String(reason).trim(),
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

// STAGE 5: Purchase Pricing Inquiry
tenderRouter.post('/:id/purchase-inquiry', requirePermission('inquiry:create'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
    assertTenderIsGo(tender);
  } catch (err: unknown) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  // Enforce Business Rule 6: Mandatory OEM docs received OR authorized exception
  const oemDocs = db.prepare('SELECT status FROM oem_documents WHERE tender_id = ?').all(id) as { status: string }[];
  const pendingDocs = oemDocs.filter((d) => d.status !== 'Received' && d.status !== 'Waived');
  if ((oemDocs.length === 0 || pendingDocs.length > 0) && tender.oem_exception_approved !== 1) {
    res.status(400).json({
      error:
        oemDocs.length === 0
          ? 'Track and receive at least one OEM coordination document (or record an authorized OEM exception) before submitting a Purchase Inquiry.'
          : `${pendingDocs.length} OEM coordination document(s) are still pending. Receive them or record an authorized OEM exception first.`,
    });
    return;
  }

  const existingInquiry = db.prepare('SELECT id FROM purchase_inquiries WHERE tender_id = ?').get(id);
  if (existingInquiry) {
    res.status(409).json({ error: 'Purchase inquiry has already been submitted for this tender.' });
    return;
  }

  const b = req.body || {};
  if (!b.required_quotation_date) {
    res.status(400).json({ error: 'Required quotation date is mandatory.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO purchase_inquiries (tender_id, product, quantity, oem_details, technical_requirements, required_quotation_date, priority, supporting_document_id, remarks, submitted_by, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Assignment')`
    ).run(
      id,
      b.product || tender.product_name,
      Number(b.quantity) || tender.quantity,
      b.oem_details || '',
      b.technical_requirements || '',
      b.required_quotation_date,
      b.priority || 'Medium',
      b.supporting_document_id ? Number(b.supporting_document_id) : null,
      b.remarks || '',
      req.authUser!.id
    );

    db.prepare("UPDATE tenders SET stage = 'PURCHASE_INQUIRY', status = 'Purchase Inquiry', updated_at = datetime('now') WHERE id = ?").run(id);

    notifyUsers({
      roles: ['PURCHASE_MANAGER'],
      tenderId: id,
      eventType: 'PURCHASE_INQUIRY_SUBMITTED',
      title: `New Purchase Inquiry: ${tender.internal_tender_id}`,
      message: `${tender.title} needs OEM quotation collection by ${b.required_quotation_date} (Priority: ${b.priority || 'Medium'}).`,
    });

    logAudit({
      user: req.authUser!,
      action: 'PURCHASE_INQUIRY_CREATED',
      module: 'Purchase Management',
      tenderId: id,
      newValue: { required_quotation_date: b.required_quotation_date, priority: b.priority },
      remarks: b.remarks || 'Submitted pricing inquiry to Purchase Department.',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.status(201).json({ ok: true });
});

tenderRouter.post('/:id/purchase-inquiry/assign', requirePermission('inquiry:assign'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }

  const { assigned_purchase_exec_id, expected_completion_date } = req.body || {};
  if (!assigned_purchase_exec_id) {
    res.status(400).json({ error: 'Please select a Purchase Executive.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE purchase_inquiries
       SET assigned_purchase_exec_id = ?, assigned_by = ?, assigned_at = datetime('now'), expected_completion_date = ?, status = 'Assigned'
       WHERE tender_id = ?`
    ).run(Number(assigned_purchase_exec_id), req.authUser!.id, expected_completion_date || null, id);

    db.prepare("UPDATE tenders SET stage = 'QUOTATION_COLLECTION', status = 'Quotation Collection', updated_at = datetime('now') WHERE id = ?").run(id);

    notifyUsers({
      userIds: [Number(assigned_purchase_exec_id)],
      tenderId: id,
      eventType: 'PURCHASE_INQUIRY_ASSIGNED',
      title: `Purchase Inquiry Assigned: ${tender.internal_tender_id}`,
      message: `Please collect OEM quotations for ${tender.product_name}. Expected by ${expected_completion_date || 'ASAP'}.`,
    });

    logAudit({
      user: req.authUser!,
      action: 'PURCHASE_EXEC_ASSIGNED',
      module: 'Purchase Management',
      tenderId: id,
      newValue: { assigned_purchase_exec_id, expected_completion_date },
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

// STAGE 6: OEM Quotation Collection (Append-only revisions, never overwrite)
function computeQuoteTotals(b: Record<string, unknown>) {
  const quantity = Math.max(0, Number(b.quantity) || 1);
  const unit_price = Math.max(0, Number(b.unit_price) || 0);
  const basic_amount = Number((quantity * unit_price).toFixed(2));
  const gst_pct = Math.max(0, Number(b.gst_pct) ?? 18);
  const gst_amount = Number(((basic_amount * gst_pct) / 100).toFixed(2));
  const freight = Math.max(0, Number(b.freight) || 0);
  const installation_charges = Math.max(0, Number(b.installation_charges) || 0);
  const additional_charges = Math.max(0, Number(b.additional_charges) || 0);
  const total_purchase_cost = Number((basic_amount + gst_amount + freight + installation_charges + additional_charges).toFixed(2));
  return { quantity, unit_price, basic_amount, gst_pct, gst_amount, freight, installation_charges, additional_charges, total_purchase_cost };
}

tenderRouter.post('/:id/quotations', requirePermission('quotation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
    assertTenderIsGo(tender);
  } catch (err: unknown) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  const b = req.body || {};
  if (!b.oem_name || !b.unit_price) {
    res.status(400).json({ error: 'OEM Name and Unit Price are required.' });
    return;
  }

  const calc = computeQuoteTotals(b);

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO oem_quotations (
          tender_id, oem_id, oem_name, product, quantity, unit_price, basic_amount,
          gst_pct, gst_amount, freight, installation_charges, additional_charges,
          total_purchase_cost, warranty, delivery_period, payment_terms, quotation_validity,
          document_id, remarks, revision_no, is_superseded, entered_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
      )
      .run(
        id,
        b.oem_id ? Number(b.oem_id) : null,
        String(b.oem_name).trim(),
        b.product || tender.product_name,
        calc.quantity,
        calc.unit_price,
        calc.basic_amount,
        calc.gst_pct,
        calc.gst_amount,
        calc.freight,
        calc.installation_charges,
        calc.additional_charges,
        calc.total_purchase_cost,
        b.warranty || '',
        b.delivery_period || '',
        b.payment_terms || '',
        b.quotation_validity || '',
        b.document_id ? Number(b.document_id) : null,
        b.remarks || '',
        req.authUser!.id
      );

    db.prepare("UPDATE purchase_inquiries SET status = 'Quotations Collected' WHERE tender_id = ? AND status = 'Assigned'").run(id);

    logAudit({
      user: req.authUser!,
      action: 'OEM_QUOTATION_ADDED',
      module: 'Purchase & Quotations',
      tenderId: id,
      newValue: { oem_name: b.oem_name, total_purchase_cost: calc.total_purchase_cost, revision_no: 1 },
      remarks: `Added quotation from ${b.oem_name} (Total ₹${calc.total_purchase_cost.toLocaleString('en-IN')})`,
      ipAddress: getClientIp(req),
    });

    return Number(info.lastInsertRowid);
  });

  const qId = tx();
  res.status(201).json({ id: qId });
});

// Revise an OEM quotation without overwriting history
tenderRouter.put('/:id/quotations/:qId', requirePermission('quotation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const qId = Number(req.params.qId);
  const existing = db.prepare('SELECT * FROM oem_quotations WHERE id = ? AND tender_id = ?').get(qId, id) as
    | (Record<string, unknown> & { revision_no: number; is_superseded: number; oem_name: string })
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Quotation not found.' });
    return;
  }
  if (existing.is_superseded === 1) {
    res.status(400).json({ error: 'Cannot revise a superseded quotation. Revise the latest active revision instead.' });
    return;
  }

  const b = req.body || {};
  const calc = computeQuoteTotals({
    quantity: b.quantity ?? existing.quantity,
    unit_price: b.unit_price ?? existing.unit_price,
    gst_pct: b.gst_pct ?? existing.gst_pct,
    freight: b.freight ?? existing.freight,
    installation_charges: b.installation_charges ?? existing.installation_charges,
    additional_charges: b.additional_charges ?? existing.additional_charges,
  });
  const nextRev = existing.revision_no + 1;

  const tx = db.transaction(() => {
    db.prepare('UPDATE oem_quotations SET is_superseded = 1 WHERE id = ?').run(qId);
    const info = db
      .prepare(
        `INSERT INTO oem_quotations (
          tender_id, oem_id, oem_name, product, quantity, unit_price, basic_amount,
          gst_pct, gst_amount, freight, installation_charges, additional_charges,
          total_purchase_cost, warranty, delivery_period, payment_terms, quotation_validity,
          document_id, remarks, revision_no, is_superseded, entered_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        id,
        b.oem_id !== undefined ? b.oem_id : existing.oem_id,
        b.oem_name ?? existing.oem_name,
        b.product ?? existing.product,
        calc.quantity,
        calc.unit_price,
        calc.basic_amount,
        calc.gst_pct,
        calc.gst_amount,
        calc.freight,
        calc.installation_charges,
        calc.additional_charges,
        calc.total_purchase_cost,
        b.warranty ?? existing.warranty,
        b.delivery_period ?? existing.delivery_period,
        b.payment_terms ?? existing.payment_terms,
        b.quotation_validity ?? existing.quotation_validity,
        b.document_id !== undefined ? b.document_id : existing.document_id,
        b.remarks ?? existing.remarks,
        nextRev,
        req.authUser!.id
      );

    logAudit({
      user: req.authUser!,
      action: 'OEM_QUOTATION_REVISED',
      module: 'Purchase & Quotations',
      tenderId: id,
      previousValue: { revision_no: existing.revision_no, total_purchase_cost: existing.total_purchase_cost },
      newValue: { revision_no: nextRev, total_purchase_cost: calc.total_purchase_cost },
      remarks: `Created quotation revision v${nextRev} for ${existing.oem_name} (previous preserved).`,
      ipAddress: getClientIp(req),
    });

    return Number(info.lastInsertRowid);
  });

  const newId = tx();
  res.json({ id: newId, revision_no: nextRev });
});

// STAGE 7: Pricing Verification Hierarchy (PE -> Senior Exec -> Purchase Manager)
tenderRouter.post('/:id/pricing/submit-verification', requirePermission('pricing:submit', 'quotation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  const activeQuotes = db.prepare('SELECT COUNT(*) as c FROM oem_quotations WHERE tender_id = ? AND is_superseded = 0').get(id) as { c: number };
  if (activeQuotes.c === 0) {
    res.status(400).json({ error: 'Add at least one OEM quotation before submitting for verification.' });
    return;
  }

  const revRow = db.prepare('SELECT MAX(revision_no) as m FROM pricing_verifications WHERE tender_id = ?').get(id) as { m: number | null };
  const nextRev = (revRow.m || 0) + 1;
  const { remarks } = req.body || {};

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO pricing_verifications (tender_id, stage_level, action, revision_no, remarks, acted_by, acted_by_role)
       VALUES (?, 'PURCHASE_EXEC_SUBMIT', 'Submitted', ?, ?, ?, ?)`
    ).run(id, nextRev, remarks || 'Submitted OEM quotations for Senior Executive verification.', req.authUser!.id, req.authUser!.role);

    db.prepare("UPDATE tenders SET stage = 'PRICING_VERIFICATION_SE', status = 'Senior Exec Verification', updated_at = datetime('now') WHERE id = ?").run(id);

    notifyUsers({
      roles: ['SENIOR_EXECUTIVE'],
      tenderId: id,
      eventType: 'PRICING_VERIFICATION_PENDING',
      title: `Pricing Verification Needed: ${tender.internal_tender_id}`,
      message: `${tender.title} quotations submitted by ${req.authUser!.name} for Senior Executive review.`,
    });

    logAudit({
      user: req.authUser!,
      action: 'PRICING_SUBMITTED_FOR_VERIFICATION',
      module: 'Pricing Verification',
      tenderId: id,
      newValue: { revision_no: nextRev },
      remarks: remarks || '',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

tenderRouter.post('/:id/pricing/verify-se', requirePermission('pricing:verify_se'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender || tender.stage !== 'PRICING_VERIFICATION_SE') {
    res.status(400).json({ error: 'Tender is not awaiting Senior Executive pricing verification.' });
    return;
  }
  const { action, remarks } = req.body || {};
  if (action !== 'Approved' && action !== 'Returned') {
    res.status(400).json({ error: 'Action must be Approved or Returned.' });
    return;
  }
  if (!remarks || !String(remarks).trim()) {
    res.status(400).json({ error: 'Mandatory remarks are required for verification review.' });
    return;
  }

  const revRow = db.prepare('SELECT MAX(revision_no) as m FROM pricing_verifications WHERE tender_id = ?').get(id) as { m: number | null };
  const rev = revRow.m || 1;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO pricing_verifications (tender_id, stage_level, action, revision_no, remarks, acted_by, acted_by_role)
       VALUES (?, 'SENIOR_EXEC_VERIFY', ?, ?, ?, ?, ?)`
    ).run(id, action, rev, String(remarks).trim(), req.authUser!.id, req.authUser!.role);

    if (action === 'Approved') {
      db.prepare("UPDATE tenders SET stage = 'PRICING_VERIFICATION_PM', status = 'Purchase Mgr Verification', updated_at = datetime('now') WHERE id = ?").run(id);
      notifyUsers({
        roles: ['PURCHASE_MANAGER'],
        tenderId: id,
        eventType: 'PM_VERIFICATION_PENDING',
        title: `Purchase Manager Review: ${tender.internal_tender_id}`,
        message: `Senior Executive verified pricing for ${tender.title}. Ready for Purchase Manager review.`,
      });
    } else {
      db.prepare("UPDATE tenders SET stage = 'QUOTATION_COLLECTION', status = 'Returned to Purchase Exec', updated_at = datetime('now') WHERE id = ?").run(id);
      const inq = db.prepare('SELECT assigned_purchase_exec_id FROM purchase_inquiries WHERE tender_id = ?').get(id) as
        | { assigned_purchase_exec_id: number | null }
        | undefined;
      if (inq?.assigned_purchase_exec_id) {
        notifyUsers({
          userIds: [inq.assigned_purchase_exec_id],
          tenderId: id,
          eventType: 'PRICING_RETURNED',
          title: `Pricing Returned: ${tender.internal_tender_id}`,
          message: `Senior Executive returned pricing: ${remarks}`,
        });
      }
    }

    logAudit({
      user: req.authUser!,
      action: `SE_PRICING_${action.toUpperCase()}`,
      module: 'Pricing Verification',
      tenderId: id,
      newValue: { action, revision_no: rev },
      remarks: String(remarks).trim(),
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

tenderRouter.post('/:id/pricing/verify-pm', requirePermission('pricing:verify_pm'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender || tender.stage !== 'PRICING_VERIFICATION_PM') {
    res.status(400).json({ error: 'Tender is not awaiting Purchase Manager pricing verification (Senior Executive must verify first).' });
    return;
  }

  const { action, remarks } = req.body || {};
  if (action !== 'Approved' && action !== 'Returned') {
    res.status(400).json({ error: 'Action must be Approved or Returned.' });
    return;
  }
  if (!remarks || !String(remarks).trim()) {
    res.status(400).json({ error: 'Remarks are required.' });
    return;
  }

  const revRow = db.prepare('SELECT MAX(revision_no) as m FROM pricing_verifications WHERE tender_id = ?').get(id) as { m: number | null };
  const rev = revRow.m || 1;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO pricing_verifications (tender_id, stage_level, action, revision_no, remarks, acted_by, acted_by_role)
       VALUES (?, 'PURCHASE_MANAGER_APPROVE', ?, ?, ?, ?, ?)`
    ).run(id, action, rev, String(remarks).trim(), req.authUser!.id, req.authUser!.role);

    if (action === 'Approved') {
      db.prepare("UPDATE tenders SET stage = 'COMPARATIVE_AND_SALE_PRICE', status = 'Comparative & Sale Sheet', updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare("UPDATE purchase_inquiries SET status = 'Completed' WHERE tender_id = ?").run(id);
    } else {
      db.prepare("UPDATE tenders SET stage = 'QUOTATION_COLLECTION', status = 'Returned to Purchase Exec', updated_at = datetime('now') WHERE id = ?").run(id);
      const inq = db.prepare('SELECT assigned_purchase_exec_id FROM purchase_inquiries WHERE tender_id = ?').get(id) as
        | { assigned_purchase_exec_id: number | null }
        | undefined;
      if (inq?.assigned_purchase_exec_id) {
        notifyUsers({
          userIds: [inq.assigned_purchase_exec_id],
          tenderId: id,
          eventType: 'PRICING_RETURNED',
          title: `Pricing Returned by PM: ${tender.internal_tender_id}`,
          message: `Purchase Manager returned pricing: ${remarks}`,
        });
      }
    }

    logAudit({
      user: req.authUser!,
      action: `PM_PRICING_${action.toUpperCase()}`,
      module: 'Pricing Verification',
      tenderId: id,
      newValue: { action, revision_no: rev },
      remarks: String(remarks).trim(),
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

// STAGE 8: Comparative Sheet & Sale Price Sheet -> Submit to Boss
tenderRouter.post('/:id/sale-price-sheet', requirePermission('comparative:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  const allowedStages = ['COMPARATIVE_AND_SALE_PRICE', 'PRICING_REVISION', 'BOSS_APPROVAL'];
  if (!allowedStages.includes(tender.stage)) {
    res.status(400).json({ error: 'Pricing verification must be completed before preparing Sale Price Sheet.' });
    return;
  }

  const { selected_quotation_id, proposed_selling_price, applicable_tax_pct = 18, remarks } = req.body || {};
  if (!selected_quotation_id || !proposed_selling_price || Number(proposed_selling_price) <= 0) {
    res.status(400).json({ error: 'Selected OEM quotation and positive Proposed Selling Price are required.' });
    return;
  }

  const quote = db
    .prepare('SELECT * FROM oem_quotations WHERE id = ? AND tender_id = ?')
    .get(Number(selected_quotation_id), id) as { id: number; oem_name: string; total_purchase_cost: number } | undefined;
  if (!quote) {
    res.status(404).json({ error: 'Selected OEM quotation not found.' });
    return;
  }

  const purchaseCost = Number(quote.total_purchase_cost);
  const sellingPrice = Number(Number(proposed_selling_price).toFixed(2));
  const grossProfit = Number((sellingPrice - purchaseCost).toFixed(2));
  const grossMarginPct = sellingPrice > 0 ? Number(((grossProfit / sellingPrice) * 100).toFixed(2)) : 0;
  const markupPct = purchaseCost > 0 ? Number(((grossProfit / purchaseCost) * 100).toFixed(2)) : 0;
  const taxPct = Math.max(0, Number(applicable_tax_pct) || 0);
  const taxAmount = Number(((sellingPrice * taxPct) / 100).toFixed(2));
  const finalProposedPrice = Number((sellingPrice + taxAmount).toFixed(2));

  const prevRev = db.prepare('SELECT MAX(revision_no) as m FROM sale_price_sheets WHERE tender_id = ?').get(id) as { m: number | null };
  const nextRev = (prevRev.m || 0) + 1;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO sale_price_sheets (
        tender_id, revision_no, selected_quotation_id, selected_oem_name, total_purchase_cost,
        proposed_selling_price, gross_profit, gross_margin_pct, markup_pct, applicable_tax_pct,
        tax_amount, final_proposed_price, status, is_locked, remarks, prepared_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Boss Approval', 0, ?, ?)`
    ).run(
      id,
      nextRev,
      quote.id,
      quote.oem_name,
      purchaseCost,
      sellingPrice,
      grossProfit,
      grossMarginPct,
      markupPct,
      taxPct,
      taxAmount,
      finalProposedPrice,
      remarks || '',
      req.authUser!.id
    );

    db.prepare("UPDATE tenders SET stage = 'BOSS_APPROVAL', status = 'Pending Boss Approval', updated_at = datetime('now') WHERE id = ?").run(id);

    notifyUsers({
      roles: ['BOSS'],
      tenderId: id,
      eventType: 'BOSS_APPROVAL_PENDING',
      title: `Boss Approval Needed (Rev ${nextRev}): ${tender.internal_tender_id}`,
      message: `${tender.title} Sale Price Sheet submitted by ${req.authUser!.name}. Proposed Selling Price: ₹${sellingPrice.toLocaleString('en-IN')} (Margin ${grossMarginPct}%).`,
    });

    logAudit({
      user: req.authUser!,
      action: 'SALE_PRICE_SHEET_SUBMITTED',
      module: 'Comparative & Pricing',
      tenderId: id,
      newValue: { revision_no: nextRev, selected_oem: quote.oem_name, proposed_selling_price: sellingPrice, gross_margin_pct: grossMarginPct, markup_pct: markupPct },
      remarks: remarks || '',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.status(201).json({ revision_no: nextRev });
});

// STAGE 9: Boss / Final Approval
tenderRouter.post('/:id/boss-approval', requirePermission('pricing:boss_approve'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender || tender.stage !== 'BOSS_APPROVAL') {
    res.status(400).json({ error: 'Tender is not awaiting Boss / Final Approval.' });
    return;
  }

  const latestSheet = db
    .prepare('SELECT * FROM sale_price_sheets WHERE tender_id = ? ORDER BY revision_no DESC, id DESC LIMIT 1')
    .get(id) as
    | {
        id: number;
        revision_no: number;
        total_purchase_cost: number;
        proposed_selling_price: number;
        applicable_tax_pct: number;
      }
    | undefined;

  if (!latestSheet) {
    res.status(400).json({ error: 'No Sale Price Sheet found for approval.' });
    return;
  }

  const { action, override_selling_price, remarks } = req.body || {};
  if (action !== 'Approved' && action !== 'Returned') {
    res.status(400).json({ error: 'Action must be Approved or Returned.' });
    return;
  }

  if (action === 'Returned' && (!remarks || !String(remarks).trim())) {
    res.status(400).json({ error: 'Remarks are required when returning pricing for revision.' });
    return;
  }

  const tx = db.transaction(() => {
    if (action === 'Approved') {
      const finalBase =
        override_selling_price && Number(override_selling_price) > 0
          ? Number(Number(override_selling_price).toFixed(2))
          : latestSheet.proposed_selling_price;
      const purchaseCost = latestSheet.total_purchase_cost;
      const grossProfit = Number((finalBase - purchaseCost).toFixed(2));
      const grossMarginPct = finalBase > 0 ? Number(((grossProfit / finalBase) * 100).toFixed(2)) : 0;
      const markupPct = purchaseCost > 0 ? Number(((grossProfit / purchaseCost) * 100).toFixed(2)) : 0;
      const taxAmount = Number(((finalBase * latestSheet.applicable_tax_pct) / 100).toFixed(2));
      const finalWithTax = Number((finalBase + taxAmount).toFixed(2));

      db.prepare(
        `UPDATE sale_price_sheets
         SET proposed_selling_price = ?, gross_profit = ?, gross_margin_pct = ?, markup_pct = ?,
             tax_amount = ?, final_proposed_price = ?, status = 'Approved', is_locked = 1,
             approved_by = ?, approved_at = datetime('now'), remarks = COALESCE(NULLIF(?, ''), remarks)
         WHERE id = ?`
      ).run(finalBase, grossProfit, grossMarginPct, markupPct, taxAmount, finalWithTax, req.authUser!.id, remarks || '', latestSheet.id);

      db.prepare(
        `UPDATE tenders
         SET final_selling_price = ?, final_selling_price_with_tax = ?, stage = 'SALES_REVIEW', status = 'Pending Sales Review', updated_at = datetime('now')
         WHERE id = ?`
      ).run(finalBase, finalWithTax, id);

      if (tender.assigned_sales_id) {
        notifyUsers({
          userIds: [tender.assigned_sales_id],
          tenderId: id,
          eventType: 'SALES_REVIEW_PENDING',
          title: `Sales Price Review: ${tender.internal_tender_id}`,
          message: `Approved selling price ₹${finalWithTax.toLocaleString('en-IN')} (incl. GST) is ready for your review.`,
        });
      } else {
        notifyUsers({
          roles: ['SALES_INDIVIDUAL'],
          tenderId: id,
          eventType: 'SALES_REVIEW_PENDING',
          title: `Sales Price Review: ${tender.internal_tender_id}`,
          message: `Approved selling price ₹${finalWithTax.toLocaleString('en-IN')} (incl. GST) is ready for Sales review.`,
        });
      }

      logAudit({
        user: req.authUser!,
        action: 'BOSS_PRICING_APPROVED',
        module: 'Boss Approval',
        tenderId: id,
        newValue: { revision_no: latestSheet.revision_no, final_selling_price: finalBase, final_with_tax: finalWithTax, gross_margin_pct: grossMarginPct },
        remarks: remarks || 'Final selling price approved and locked.',
        ipAddress: getClientIp(req),
      });
    } else {
      db.prepare("UPDATE sale_price_sheets SET status = 'Returned for Revision', remarks = ? WHERE id = ?").run(
        String(remarks).trim(),
        latestSheet.id
      );
      db.prepare("UPDATE tenders SET stage = 'COMPARATIVE_AND_SALE_PRICE', status = 'Returned by Boss', updated_at = datetime('now') WHERE id = ?").run(id);

      notifyUsers({
        roles: ['PURCHASE_MANAGER'],
        tenderId: id,
        eventType: 'PRICING_RETURNED',
        title: `Returned by Boss: ${tender.internal_tender_id}`,
        message: `Boss returned Sale Price Sheet Rev ${latestSheet.revision_no}: ${remarks}`,
      });

      logAudit({
        user: req.authUser!,
        action: 'BOSS_PRICING_RETURNED',
        module: 'Boss Approval',
        tenderId: id,
        newValue: { revision_no: latestSheet.revision_no },
        remarks: String(remarks).trim(),
        ipAddress: getClientIp(req),
      });
    }
  });

  tx();
  res.json({ ok: true });
});

// STAGE 10: Sales Individual Review (Accept or Raise Objection)
tenderRouter.post('/:id/sales-review', requirePermission('sales:review'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender || tender.stage !== 'SALES_REVIEW') {
    res.status(400).json({ error: 'Tender is not awaiting Sales Individual review.' });
    return;
  }

  const latestSheet = db
    .prepare("SELECT * FROM sale_price_sheets WHERE tender_id = ? AND status = 'Approved' ORDER BY revision_no DESC LIMIT 1")
    .get(id) as { id: number; revision_no: number } | undefined;
  if (!latestSheet) {
    res.status(400).json({ error: 'Approved Sale Price Sheet not found.' });
    return;
  }

  const b = req.body || {};
  if (b.decision !== 'ACCEPTED' && b.decision !== 'OBJECTION') {
    res.status(400).json({ error: 'Decision must be ACCEPTED or OBJECTION.' });
    return;
  }

  if (b.decision === 'OBJECTION') {
    if (!b.market_analysis || !b.expected_l1_price || !b.objection_reason) {
      res.status(400).json({
        error: 'Sales objection requires Market Analysis, Expected L1 Price, and Reason for Objection.',
      });
      return;
    }
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO sales_objections (
        tender_id, sale_price_sheet_id, decision, market_analysis, expected_l1_price,
        competitor_info, expected_winning_price, proposed_selling_price, objection_reason, remarks, reviewed_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      latestSheet.id,
      b.decision,
      b.market_analysis || '',
      b.expected_l1_price ? Number(b.expected_l1_price) : null,
      b.competitor_info || '',
      b.expected_winning_price ? Number(b.expected_winning_price) : null,
      b.proposed_selling_price ? Number(b.proposed_selling_price) : null,
      b.objection_reason || '',
      b.remarks || '',
      req.authUser!.id
    );

    if (b.decision === 'ACCEPTED') {
      db.prepare("UPDATE tenders SET stage = 'TENDER_PREPARATION', status = 'Tender Preparation', updated_at = datetime('now') WHERE id = ?").run(id);

      // Seed 13 default preparation tasks if none exist yet
      const existingTasks = db.prepare('SELECT COUNT(*) as c FROM preparation_tasks WHERE tender_id = ?').get(id) as { c: number };
      if (existingTasks.c === 0) {
        const prepTemplates = getPreparationTemplateItems();
        const insTask = db.prepare(
          `INSERT INTO preparation_tasks (tender_id, task_name, is_mandatory, assigned_user_id, due_date, status)
           VALUES (?, ?, ?, ?, ?, 'Pending')`
        );
        for (const pt of prepTemplates) {
          insTask.run(id, pt.task_name, pt.is_mandatory, tender.assigned_executive_id, tender.bid_end_date);
        }
      }

      if (tender.assigned_executive_id) {
        notifyUsers({
          userIds: [tender.assigned_executive_id],
          tenderId: id,
          eventType: 'SALES_ACCEPTED',
          title: `Sales Accepted Price: ${tender.internal_tender_id}`,
          message: `${req.authUser!.name} accepted the selling price. Tender moved to Preparation.`,
        });
      }

      logAudit({
        user: req.authUser!,
        action: 'SALES_PRICE_ACCEPTED',
        module: 'Sales Review',
        tenderId: id,
        newValue: { sale_price_sheet_id: latestSheet.id, revision_no: latestSheet.revision_no },
        remarks: b.remarks || 'Sales accepted approved selling price.',
        ipAddress: getClientIp(req),
      });
    } else {
      db.prepare("UPDATE sale_price_sheets SET status = 'Objected by Sales' WHERE id = ?").run(latestSheet.id);
      db.prepare("UPDATE tenders SET stage = 'PRICING_REVISION', status = 'Sales Objection / Pricing Revision', updated_at = datetime('now') WHERE id = ?").run(id);

      notifyUsers({
        roles: ['PURCHASE_MANAGER', 'BOSS'],
        tenderId: id,
        eventType: 'SALES_OBJECTION_RAISED',
        title: `Sales Objection Raised: ${tender.internal_tender_id}`,
        message: `${req.authUser!.name} objected to pricing (Expected L1: ₹${Number(b.expected_l1_price).toLocaleString('en-IN')}). Reason: ${b.objection_reason}`,
      });

      logAudit({
        user: req.authUser!,
        action: 'SALES_OBJECTION_RAISED',
        module: 'Sales Review',
        tenderId: id,
        newValue: { expected_l1_price: b.expected_l1_price, proposed_selling_price: b.proposed_selling_price, reason: b.objection_reason },
        remarks: b.remarks || b.objection_reason,
        ipAddress: getClientIp(req),
      });
    }
  });

  tx();
  res.json({ ok: true });
});

// STAGE 11: Tender Preparation Checklist
tenderRouter.post('/:id/preparation-tasks', requirePermission('preparation:custom_task', 'preparation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  const { task_name, is_mandatory = true, assigned_user_id, due_date, remarks } = req.body || {};
  if (!task_name || !String(task_name).trim()) {
    res.status(400).json({ error: 'Task name is required.' });
    return;
  }
  const info = db
    .prepare(
      `INSERT INTO preparation_tasks (tender_id, task_name, is_mandatory, assigned_user_id, due_date, status, remarks)
       VALUES (?, ?, ?, ?, ?, 'Pending', ?)`
    )
    .run(id, String(task_name).trim(), is_mandatory ? 1 : 0, assigned_user_id ? Number(assigned_user_id) : null, due_date || tender.bid_end_date, remarks || '');

  logAudit({
    user: req.authUser!,
    action: 'PREP_TASK_ADDED',
    module: 'Tender Preparation',
    tenderId: id,
    newValue: { task_name },
    ipAddress: getClientIp(req),
  });
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

tenderRouter.put('/:id/preparation-tasks/:taskId', requirePermission('preparation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const taskId = Number(req.params.taskId);
  const existing = db.prepare('SELECT * FROM preparation_tasks WHERE id = ? AND tender_id = ?').get(taskId, id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Preparation task not found.' });
    return;
  }

  const b = req.body || {};
  const nextStatus = b.status ?? existing.status;
  const completedAt =
    nextStatus === 'Completed' ? existing.completed_at || new Date().toISOString() : nextStatus === 'Pending' ? null : existing.completed_at;

  db.prepare(
    `UPDATE preparation_tasks
     SET status = ?, assigned_user_id = ?, due_date = ?, document_id = ?, remarks = ?, completed_at = ?
     WHERE id = ? AND tender_id = ?`
  ).run(
    nextStatus,
    b.assigned_user_id !== undefined ? b.assigned_user_id : existing.assigned_user_id,
    b.due_date !== undefined ? b.due_date : existing.due_date,
    b.document_id !== undefined ? b.document_id : existing.document_id,
    b.remarks ?? existing.remarks,
    completedAt,
    taskId,
    id
  );

  logAudit({
    user: req.authUser!,
    action: 'PREP_TASK_UPDATED',
    module: 'Tender Preparation',
    tenderId: id,
    previousValue: { task_name: existing.task_name, status: existing.status },
    newValue: { task_name: existing.task_name, status: nextStatus },
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

tenderRouter.post('/:id/preparation-exception', requirePermission('preparation:exception'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { reason } = req.body || {};
  if (!reason || !String(reason).trim()) {
    res.status(400).json({ error: 'Exception reason is required.' });
    return;
  }
  db.prepare(
    `UPDATE tenders SET prep_exception_approved = 1, prep_exception_reason = ?, prep_exception_by = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(String(reason).trim(), req.authUser!.id, id);

  logAudit({
    user: req.authUser!,
    action: 'PREP_EXCEPTION_APPROVED',
    module: 'Tender Preparation',
    tenderId: id,
    newValue: { reason },
    remarks: String(reason).trim(),
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

// STAGE 12: Tender Submission
tenderRouter.post('/:id/submit', requirePermission('submission:record'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender || tender.stage !== 'TENDER_PREPARATION') {
    res.status(400).json({ error: 'Tender must complete Sales Acceptance & Preparation before submission.' });
    return;
  }

  // Enforce Business Rule 13: Mandatory preparation tasks complete OR exception approved
  const incompleteMandatory = db
    .prepare("SELECT COUNT(*) as c FROM preparation_tasks WHERE tender_id = ? AND is_mandatory = 1 AND status NOT IN ('Completed', 'Waived')")
    .get(id) as { c: number };
  if (incompleteMandatory.c > 0 && tender.prep_exception_approved !== 1) {
    res.status(400).json({
      error: `${incompleteMandatory.c} mandatory preparation task(s) are still incomplete. Complete all mandatory tasks or obtain an authorized exception before recording submission.`,
    });
    return;
  }

  const b = req.body || {};
  if (!b.submission_date || !b.submission_time || !b.acknowledgement_number) {
    res.status(400).json({ error: 'Submission Date, Submission Time, and Acknowledgement Number are required.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO tender_submissions (tender_id, gem_bid_number, submission_date, submission_time, submitted_by, acknowledgement_number, acknowledgement_doc_id, submission_remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      b.gem_bid_number || tender.gem_bid_number,
      b.submission_date,
      b.submission_time,
      req.authUser!.id,
      String(b.acknowledgement_number).trim(),
      b.acknowledgement_doc_id ? Number(b.acknowledgement_doc_id) : null,
      b.submission_remarks || ''
    );

    db.prepare(
      `UPDATE tenders SET stage = 'SUBMITTED', status = 'Submitted', evaluation_status = 'Submitted', updated_at = datetime('now') WHERE id = ?`
    ).run(id);

    notifyUsers({
      roles: ['BOSS', 'PURCHASE_MANAGER', 'SALES_INDIVIDUAL'],
      tenderId: id,
      eventType: 'TENDER_SUBMITTED',
      title: `Tender Submitted on GeM: ${tender.internal_tender_id}`,
      message: `${tender.gem_bid_number} (${tender.title}) submitted. Ack #${b.acknowledgement_number}.`,
    });

    logAudit({
      user: req.authUser!,
      action: 'TENDER_SUBMITTED',
      module: 'Submission Tracking',
      tenderId: id,
      newValue: { acknowledgement_number: b.acknowledgement_number, submission_date: b.submission_date, submission_time: b.submission_time },
      remarks: b.submission_remarks || '',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.status(201).json({ ok: true });
});

// STAGE 13: Evaluation Status & L1 Result Tracking
tenderRouter.post('/:id/evaluation', requirePermission('evaluation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }
  if (!['SUBMITTED', 'EVALUATION'].includes(tender.stage)) {
    res.status(400).json({ error: 'Tender must be submitted before tracking evaluation progress.' });
    return;
  }

  const { evaluation_status, remarks, document_id } = req.body || {};
  if (!evaluation_status) {
    res.status(400).json({ error: 'Evaluation status is required.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO tender_evaluations (tender_id, evaluation_status, remarks, document_id, updated_by)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, evaluation_status, remarks || '', document_id ? Number(document_id) : null, req.authUser!.id);

    db.prepare(
      `UPDATE tenders SET stage = 'EVALUATION', status = ?, evaluation_status = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(evaluation_status, evaluation_status, id);

    notifyUsers({
      roles: ['BOSS', 'PURCHASE_MANAGER', 'SALES_INDIVIDUAL'],
      tenderId: id,
      eventType: 'EVALUATION_UPDATED',
      title: `Evaluation Update: ${tender.internal_tender_id}`,
      message: `${tender.title} status updated to "${evaluation_status}".`,
    });

    logAudit({
      user: req.authUser!,
      action: 'EVALUATION_UPDATED',
      module: 'Evaluation & Results',
      tenderId: id,
      previousValue: { evaluation_status: tender.evaluation_status },
      newValue: { evaluation_status },
      remarks: remarks || '',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

tenderRouter.post('/:id/result', requirePermission('evaluation:manage'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  try {
    assertTenderMutable(tender);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const b = req.body || {};
  const l1Price = b.l1_price !== undefined && b.l1_price !== '' ? Number(b.l1_price) : null;
  const ourPrice =
    b.our_final_quoted_price !== undefined && b.our_final_quoted_price !== ''
      ? Number(b.our_final_quoted_price)
      : tender.final_selling_price_with_tax ?? tender.final_selling_price;

  let priceDiff: number | null = null;
  let priceDiffPct: number | null = null;
  if (l1Price !== null && ourPrice !== null && l1Price > 0) {
    priceDiff = Number((ourPrice - l1Price).toFixed(2));
    priceDiffPct = Number(((priceDiff / l1Price) * 100).toFixed(2));
  }

  const outcome = b.result_outcome || 'Pending';

  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT id FROM tender_results WHERE tender_id = ?').get(id);
    if (existing) {
      db.prepare(
        `UPDATE tender_results
         SET l1_status = ?, l1_party_name = ?, l1_price = ?, our_final_quoted_price = ?,
             price_difference = ?, price_difference_pct = ?, reverse_auction_details = ?,
             awarded_company = ?, awarded_value = ?, result_outcome = ?, result_remarks = ?,
             updated_by = ?, updated_at = datetime('now')
         WHERE tender_id = ?`
      ).run(
        b.l1_status || 'Unknown',
        b.l1_party_name || '',
        l1Price,
        ourPrice,
        priceDiff,
        priceDiffPct,
        b.reverse_auction_details || '',
        b.awarded_company || '',
        b.awarded_value !== undefined && b.awarded_value !== '' ? Number(b.awarded_value) : null,
        outcome,
        b.result_remarks || '',
        req.authUser!.id,
        id
      );
    } else {
      db.prepare(
        `INSERT INTO tender_results (
          tender_id, l1_status, l1_party_name, l1_price, our_final_quoted_price,
          price_difference, price_difference_pct, reverse_auction_details,
          awarded_company, awarded_value, result_outcome, result_remarks, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        b.l1_status || 'Unknown',
        b.l1_party_name || '',
        l1Price,
        ourPrice,
        priceDiff,
        priceDiffPct,
        b.reverse_auction_details || '',
        b.awarded_company || '',
        b.awarded_value !== undefined && b.awarded_value !== '' ? Number(b.awarded_value) : null,
        outcome,
        b.result_remarks || '',
        req.authUser!.id
      );
    }

    if (outcome === 'Awarded' || outcome === 'Lost' || outcome === 'Cancelled') {
      db.prepare("UPDATE tenders SET stage = 'EVALUATION', status = ?, evaluation_status = ?, updated_at = datetime('now') WHERE id = ?").run(
        outcome,
        outcome,
        id
      );
    }

    logAudit({
      user: req.authUser!,
      action: 'L1_RESULT_RECORDED',
      module: 'Evaluation & Results',
      tenderId: id,
      newValue: { l1_status: b.l1_status, l1_price: l1Price, our_price: ourPrice, outcome },
      remarks: b.result_remarks || '',
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true, price_difference: priceDiff, price_difference_pct: priceDiffPct });
});

// STAGE 14: Process Completed (Final Closure)
tenderRouter.post('/:id/complete', requirePermission('tender:close'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  if (tender.is_completed === 1) {
    res.status(400).json({ error: 'Tender is already completed.' });
    return;
  }

  const result = db.prepare('SELECT * FROM tender_results WHERE tender_id = ?').get(id) as
    | { result_outcome: string }
    | undefined;
  if (!result || !['Awarded', 'Lost', 'Cancelled'].includes(result.result_outcome)) {
    res.status(400).json({
      error: 'Record final tender result (Awarded, Lost, or Cancelled) in Evaluation & L1 Results before marking Process Completed.',
    });
    return;
  }

  const { closing_remarks } = req.body || {};
  if (!closing_remarks || !String(closing_remarks).trim()) {
    res.status(400).json({ error: 'Closing remarks are required to complete the tender lifecycle.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tenders
       SET stage = 'PROCESS_COMPLETED', status = ?, is_completed = 1, closing_remarks = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(`Completed (${result.result_outcome})`, String(closing_remarks).trim(), id);

    logAudit({
      user: req.authUser!,
      action: 'PROCESS_COMPLETED',
      module: 'Tender Closure',
      tenderId: id,
      newValue: { outcome: result.result_outcome, closing_remarks },
      remarks: String(closing_remarks).trim(),
      ipAddress: getClientIp(req),
    });
  });

  tx();
  res.json({ ok: true });
});

// Audited post-closure correction (only authorized users with mandatory reason)
tenderRouter.post('/:id/post-close-correction', requirePermission('tender:post_close_edit'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(id) as Tender | undefined;
  if (!tender) {
    res.status(404).json({ error: 'Tender not found.' });
    return;
  }
  const { correction_reason, remarks, closing_remarks, evaluation_status } = req.body || {};
  if (!correction_reason || !String(correction_reason).trim()) {
    res.status(400).json({ error: 'Mandatory correction reason is required for audited post-closure updates.' });
    return;
  }

  db.prepare(
    `UPDATE tenders SET remarks = ?, closing_remarks = ?, evaluation_status = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(
    remarks ?? tender.remarks,
    closing_remarks ?? tender.closing_remarks,
    evaluation_status ?? tender.evaluation_status,
    id
  );

  logAudit({
    user: req.authUser!,
    action: 'POST_CLOSURE_CORRECTION',
    module: 'Tender Closure',
    tenderId: id,
    previousValue: { remarks: tender.remarks, closing_remarks: tender.closing_remarks, evaluation_status: tender.evaluation_status },
    newValue: { remarks: remarks ?? tender.remarks, closing_remarks: closing_remarks ?? tender.closing_remarks, evaluation_status: evaluation_status ?? tender.evaluation_status },
    remarks: `AUDITED CORRECTION: ${String(correction_reason).trim()}`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});
