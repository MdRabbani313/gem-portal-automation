import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db } from '../db.ts';
import { requireAuth, userHasPermission, type AuthedRequest } from '../auth.ts';

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth);

// Live Role-Aware Dashboard
analyticsRouter.get('/dashboard', (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const canViewFinancial = userHasPermission(user.role, 'pricing:view_confidential');

  const totalTenders = (db.prepare('SELECT COUNT(*) as c FROM tenders').get() as { c: number }).c;
  const activeTenders = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE is_completed = 0 AND stage != 'NO_GO_CLOSED'").get() as { c: number }
  ).c;
  const goCount = (db.prepare("SELECT COUNT(*) as c FROM tenders WHERE go_nogo_decision = 'GO'").get() as { c: number }).c;
  const noGoCount = (db.prepare("SELECT COUNT(*) as c FROM tenders WHERE go_nogo_decision = 'NO_GO'").get() as { c: number }).c;
  const pendingDecision = (db.prepare("SELECT COUNT(*) as c FROM tenders WHERE go_nogo_decision = 'PENDING'").get() as { c: number }).c;

  const oemPending = (
    db.prepare("SELECT COUNT(DISTINCT tender_id) as c FROM oem_documents WHERE status IN ('Requested','Pending')").get() as { c: number }
  ).c;
  const inquiryPending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'OEM_COORDINATION'").get() as { c: number }
  ).c;

  const newInquiries = (
    db.prepare("SELECT COUNT(*) as c FROM purchase_inquiries WHERE status = 'Pending Assignment'").get() as { c: number }
  ).c;
  const assignedInquiries = (
    db.prepare("SELECT COUNT(*) as c FROM purchase_inquiries WHERE status = 'Assigned'").get() as { c: number }
  ).c;
  const quotationsPending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'QUOTATION_COLLECTION'").get() as { c: number }
  ).c;
  const verificationPending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage IN ('PRICING_VERIFICATION_SE','PRICING_VERIFICATION_PM')").get() as { c: number }
  ).c;
  const comparativePending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'COMPARATIVE_AND_SALE_PRICE'").get() as { c: number }
  ).c;
  const pricingRevisions = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'PRICING_REVISION'").get() as { c: number }
  ).c;
  const bossApprovalPending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'BOSS_APPROVAL'").get() as { c: number }
  ).c;
  const salesReviewPending = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'SALES_REVIEW'").get() as { c: number }
  ).c;
  const salesAccepted = (
    db.prepare("SELECT COUNT(*) as c FROM sales_objections WHERE decision = 'ACCEPTED'").get() as { c: number }
  ).c;
  const salesObjections = (
    db.prepare("SELECT COUNT(*) as c FROM sales_objections WHERE decision = 'OBJECTION'").get() as { c: number }
  ).c;
  const readyForPrep = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage = 'TENDER_PREPARATION'").get() as { c: number }
  ).c;
  const submittedCount = (
    db.prepare("SELECT COUNT(*) as c FROM tenders WHERE stage IN ('SUBMITTED','EVALUATION','PROCESS_COMPLETED')").get() as { c: number }
  ).c;
  const awardedCount = (
    db.prepare("SELECT COUNT(*) as c FROM tender_results WHERE result_outcome = 'Awarded'").get() as { c: number }
  ).c;
  const lostCount = (
    db.prepare("SELECT COUNT(*) as c FROM tender_results WHERE result_outcome = 'Lost'").get() as { c: number }
  ).c;

  const pipelineByStage = db
    .prepare(
      `SELECT stage, COUNT(*) as count, COALESCE(SUM(estimated_value), 0) as total_value
       FROM tenders
       GROUP BY stage`
    )
    .all();

  const upcomingDeadlines = db
    .prepare(
      `SELECT t.id, t.internal_tender_id, t.gem_bid_number, t.title, t.department_org, t.bid_end_date, t.stage, t.status, t.estimated_value, u.name as assigned_executive_name
       FROM tenders t
       LEFT JOIN users u ON u.id = t.assigned_executive_id
       WHERE t.is_completed = 0 AND t.stage != 'NO_GO_CLOSED'
       ORDER BY date(t.bid_end_date) ASC
       LIMIT 8`
    )
    .all();

  const myTasks = db
    .prepare(
      `SELECT pt.id, pt.tender_id, pt.task_name, pt.due_date, pt.status, t.internal_tender_id, t.title
       FROM preparation_tasks pt
       JOIN tenders t ON t.id = pt.tender_id
       WHERE (pt.assigned_user_id = ? OR ? IN ('ADMIN','BOSS')) AND pt.status IN ('Pending','In Progress')
       ORDER BY date(pt.due_date) ASC
       LIMIT 8`
    )
    .all(user.id, user.role);

  const teamPerformance = db
    .prepare(
      `SELECT u.id, u.name, u.role,
        (SELECT COUNT(*) FROM tenders t WHERE t.assigned_executive_id = u.id) as assigned_tenders,
        (SELECT COUNT(*) FROM tenders t WHERE t.assigned_executive_id = u.id AND t.go_nogo_decision = 'GO') as go_tenders,
        (SELECT COUNT(*) FROM tenders t JOIN tender_results tr ON tr.tender_id = t.id WHERE t.assigned_executive_id = u.id AND tr.result_outcome = 'Awarded') as won_tenders
       FROM users u
       WHERE u.is_active = 1
       ORDER BY assigned_tenders DESC
       LIMIT 8`
    )
    .all();

  const valueOverview = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN is_completed = 0 AND stage != 'NO_GO_CLOSED' THEN estimated_value ELSE 0 END), 0) as active_pipeline_value,
        COALESCE(SUM(CASE WHEN stage IN ('SUBMITTED','EVALUATION','PROCESS_COMPLETED') THEN COALESCE(final_selling_price_with_tax, estimated_value) ELSE 0 END), 0) as submitted_value,
        COALESCE((SELECT SUM(awarded_value) FROM tender_results WHERE result_outcome = 'Awarded'), 0) as awarded_value
       FROM tenders`
    )
    .get();

  const expiringOems = db
    .prepare(
      `SELECT id, oem_name, authorization_validity, contact_person
       FROM oems
       WHERE status = 'Active' AND authorization_validity != '' AND date(authorization_validity) <= date('now', '+45 days')
       ORDER BY date(authorization_validity) ASC
       LIMIT 5`
    )
    .all();

  res.json({
    role: user.role,
    canViewFinancial,
    kpis: {
      totalTenders,
      activeTenders,
      goCount,
      noGoCount,
      pendingDecision,
      oemPending,
      inquiryPending,
      newInquiries,
      assignedInquiries,
      quotationsPending,
      verificationPending,
      comparativePending,
      pricingRevisions,
      bossApprovalPending,
      salesReviewPending,
      salesAccepted,
      salesObjections,
      readyForPrep,
      submittedCount,
      awardedCount,
      lostCount,
    },
    pipelineByStage,
    upcomingDeadlines,
    myTasks,
    teamPerformance,
    valueOverview,
    expiringOems,
  });
});

// Notifications & Reminders
analyticsRouter.get('/notifications', (req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT n.*, t.internal_tender_id as tender_internal_id
       FROM notifications n
       LEFT JOIN tenders t ON t.id = n.tender_id
       WHERE n.user_id = ?
       ORDER BY n.id DESC
       LIMIT 100`
    )
    .all(req.authUser!.id);
  const unreadRow = db
    .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.authUser!.id) as { c: number };
  res.json({ notifications: rows, unreadCount: unreadRow.c });
});

analyticsRouter.put('/notifications/:id/read', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    Number(req.params.id),
    req.authUser!.id
  );
  res.json({ ok: true });
});

analyticsRouter.put('/notifications/read-all', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.authUser!.id);
  res.json({ ok: true });
});

analyticsRouter.post('/notifications/scan-reminders', (req: AuthedRequest, res) => {
  const leadSetting = db
    .prepare("SELECT value FROM master_data WHERE type = 'NOTIFICATION_SETTING' AND label = 'Deadline Reminder Lead Days'")
    .get() as { value: string } | undefined;
  const leadDays = Number(leadSetting?.value || 3);

  const dueTenders = db
    .prepare(
      `SELECT id, internal_tender_id, title, bid_end_date, assigned_executive_id
       FROM tenders
       WHERE is_completed = 0 AND stage NOT IN ('SUBMITTED','EVALUATION','PROCESS_COMPLETED','NO_GO_CLOSED')
         AND date(bid_end_date) <= date('now', '+' || ? || ' days')
         AND date(bid_end_date) >= date('now')`
    )
    .all(leadDays) as { id: number; internal_tender_id: string; title: string; bid_end_date: string; assigned_executive_id: number | null }[];

  let createdCount = 0;
  for (const t of dueTenders) {
    const uid = t.assigned_executive_id || req.authUser!.id;
    const exists = db
      .prepare("SELECT id FROM notifications WHERE user_id = ? AND tender_id = ? AND event_type = 'DEADLINE_APPROACHING' AND date(created_at) = date('now')")
      .get(uid, t.id);
    if (!exists) {
      db.prepare(
        `INSERT INTO notifications (user_id, tender_id, event_type, title, message)
         VALUES (?, ?, 'DEADLINE_APPROACHING', ?, ?)`
      ).run(uid, t.id, `Bid Deadline Approaching: ${t.internal_tender_id}`, `${t.title} closes on ${t.bid_end_date}.`);
      createdCount++;
    }
  }

  res.json({ createdCount });
});

// Reports & Business Analytics
const CONFIDENTIAL_REPORTS = new Set([
  'oem-quotation-comparison',
  'purchase-cost-analysis',
  'gross-margin-analysis',
  'pricing-revision-history',
]);

function runReportQuery(type: string, fromDate: string, toDate: string, canViewFinancial: boolean) {
  if (CONFIDENTIAL_REPORTS.has(type) && !canViewFinancial) {
    throw new Error('FORBIDDEN_FINANCIAL');
  }

  const dateFilter = (col: string) => {
    const parts: string[] = [];
    const params: unknown[] = [];
    if (fromDate) {
      parts.push(`date(${col}) >= date(?)`);
      params.push(fromDate);
    }
    if (toDate) {
      parts.push(`date(${col}) <= date(?)`);
      params.push(toDate);
    }
    return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', params };
  };

  switch (type) {
    case 'tender-register': {
      const df = dateFilter('t.created_at');
      return {
        title: 'Tender Register Report',
        columns: ['Internal ID', 'GeM Bid No', 'Title', 'Category', 'Department', 'Location', 'Est. Value (INR)', 'Bid End Date', 'Stage', 'Decision', 'Executive'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.gem_bid_number, t.title, t.category, t.department_org,
                    t.delivery_location, t.estimated_value, t.bid_end_date, t.stage, t.go_nogo_decision,
                    COALESCE(u.name, '-') as executive
             FROM tenders t LEFT JOIN users u ON u.id = t.assigned_executive_id
             WHERE 1=1 ${df.sql} ORDER BY t.id DESC`
          )
          .all(...df.params),
      };
    }

    case 'go-nogo': {
      const df = dateFilter('t.created_at');
      return {
        title: 'GO / NO-GO Decision Report',
        columns: ['Internal ID', 'GeM Bid No', 'Title', 'Department', 'Est. Value', 'Decision', 'No-Go Reason', 'Eligibility %', 'Stage'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.gem_bid_number, t.title, t.department_org, t.estimated_value,
                    t.go_nogo_decision, COALESCE(t.no_go_reason, '-') as no_go_reason, t.eligibility_pct, t.stage
             FROM tenders t WHERE 1=1 ${df.sql} ORDER BY t.id DESC`
          )
          .all(...df.params),
      };
    }

    case 'active-tenders': {
      const df = dateFilter('t.created_at');
      return {
        title: 'Active Tenders Report',
        columns: ['Internal ID', 'GeM Bid No', 'Product', 'Department', 'Est. Value', 'Bid End Date', 'Current Stage', 'Status', 'Executive'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.gem_bid_number, t.product_name, t.department_org, t.estimated_value,
                    t.bid_end_date, t.stage, t.status, COALESCE(u.name, '-') as executive
             FROM tenders t LEFT JOIN users u ON u.id = t.assigned_executive_id
             WHERE t.is_completed = 0 AND t.stage != 'NO_GO_CLOSED' ${df.sql}
             ORDER BY date(t.bid_end_date) ASC`
          )
          .all(...df.params),
      };
    }

    case 'stage-wise': {
      return {
        title: 'Stage-Wise Tender Pipeline',
        columns: ['Stage', 'Tender Count', 'Total Estimated Value (INR)'],
        rows: db
          .prepare(
            `SELECT stage, COUNT(*) as tender_count, COALESCE(SUM(estimated_value), 0) as total_estimated_value
             FROM tenders GROUP BY stage ORDER BY tender_count DESC`
          )
          .all(),
      };
    }

    case 'department-wise': {
      return {
        title: 'Department-Wise Tender Breakdown',
        columns: ['Department / Organization', 'Total Tenders', 'GO Count', 'Awarded Count', 'Total Est. Value (INR)'],
        rows: db
          .prepare(
            `SELECT t.department_org, COUNT(*) as total_tenders,
                    SUM(CASE WHEN t.go_nogo_decision = 'GO' THEN 1 ELSE 0 END) as go_count,
                    SUM(CASE WHEN tr.result_outcome = 'Awarded' THEN 1 ELSE 0 END) as awarded_count,
                    COALESCE(SUM(t.estimated_value), 0) as total_est_value
             FROM tenders t LEFT JOIN tender_results tr ON tr.tender_id = t.id
             GROUP BY t.department_org ORDER BY total_est_value DESC`
          )
          .all(),
      };
    }

    case 'category-wise': {
      return {
        title: 'Category-Wise Tender Report',
        columns: ['Category', 'Total Tenders', 'GO Count', 'Total Est. Value (INR)'],
        rows: db
          .prepare(
            `SELECT category, COUNT(*) as total_tenders,
                    SUM(CASE WHEN go_nogo_decision = 'GO' THEN 1 ELSE 0 END) as go_count,
                    COALESCE(SUM(estimated_value), 0) as total_est_value
             FROM tenders GROUP BY category ORDER BY total_tenders DESC`
          )
          .all(),
      };
    }

    case 'location-wise': {
      return {
        title: 'Location-Wise Tender Report',
        columns: ['Delivery Location', 'Total Tenders', 'Total Est. Value (INR)'],
        rows: db
          .prepare(
            `SELECT COALESCE(NULLIF(delivery_location,''), 'Unspecified') as location,
                    COUNT(*) as total_tenders, COALESCE(SUM(estimated_value), 0) as total_est_value
             FROM tenders GROUP BY location ORDER BY total_tenders DESC`
          )
          .all(),
      };
    }

    case 'oem-quotation-comparison': {
      const df = dateFilter('q.created_at');
      return {
        title: 'OEM-Wise Quotation Comparison (Confidential)',
        columns: ['Tender ID', 'OEM Name', 'Product', 'Qty', 'Unit Price', 'GST %', 'Freight', 'Install + Addl', 'Total Purchase Cost', 'Delivery', 'Rev', 'Active'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, q.oem_name, q.product, q.quantity, q.unit_price, q.gst_pct,
                    q.freight, (q.installation_charges + q.additional_charges) as other_charges,
                    q.total_purchase_cost, q.delivery_period, q.revision_no,
                    CASE WHEN q.is_superseded = 0 THEN 'Active' ELSE 'Superseded' END as quote_status
             FROM oem_quotations q JOIN tenders t ON t.id = q.tender_id
             WHERE 1=1 ${df.sql} ORDER BY q.id DESC`
          )
          .all(...df.params),
      };
    }

    case 'purchase-cost-analysis': {
      return {
        title: 'Purchase Cost Analysis (Confidential)',
        columns: ['Internal ID', 'Title', 'Selected OEM', 'Total Purchase Cost', 'Proposed Selling Price', 'Final Incl. Tax'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.title, s.selected_oem_name, s.total_purchase_cost,
                    s.proposed_selling_price, s.final_proposed_price
             FROM sale_price_sheets s JOIN tenders t ON t.id = s.tender_id
             WHERE s.id IN (SELECT MAX(id) FROM sale_price_sheets GROUP BY tender_id)
             ORDER BY s.id DESC`
          )
          .all(),
      };
    }

    case 'selling-price-analysis': {
      return {
        title: 'Selling Price Analysis',
        columns: ['Internal ID', 'GeM Bid No', 'Title', 'Est. Tender Value', 'Final Selling Price (Ex-Tax)', 'Final Quoted Price (Incl. Tax)', 'Stage'],
        rows: db
          .prepare(
            `SELECT internal_tender_id, gem_bid_number, title, estimated_value,
                    COALESCE(final_selling_price, 0) as final_selling_price,
                    COALESCE(final_selling_price_with_tax, 0) as final_selling_price_with_tax, stage
             FROM tenders WHERE final_selling_price IS NOT NULL ORDER BY id DESC`
          )
          .all(),
      };
    }

    case 'gross-margin-analysis': {
      return {
        title: 'Gross Margin & Markup Analysis (Confidential)',
        columns: ['Internal ID', 'Selected OEM', 'Purchase Cost', 'Selling Price', 'Gross Profit', 'Gross Margin %', 'Markup %', 'Status'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, s.selected_oem_name, s.total_purchase_cost, s.proposed_selling_price,
                    s.gross_profit, s.gross_margin_pct, s.markup_pct, s.status
             FROM sale_price_sheets s JOIN tenders t ON t.id = s.tender_id
             WHERE s.id IN (SELECT MAX(id) FROM sale_price_sheets GROUP BY tender_id)
             ORDER BY s.gross_margin_pct DESC`
          )
          .all(),
      };
    }

    case 'pricing-revision-history': {
      return {
        title: 'Pricing Revision History (Confidential)',
        columns: ['Internal ID', 'Rev #', 'Selected OEM', 'Purchase Cost', 'Selling Price', 'Gross Margin %', 'Status', 'Prepared By', 'Approved By', 'Created At'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, s.revision_no, s.selected_oem_name, s.total_purchase_cost,
                    s.proposed_selling_price, s.gross_margin_pct, s.status,
                    u1.name as prepared_by, COALESCE(u2.name, '-') as approved_by, s.created_at
             FROM sale_price_sheets s
             JOIN tenders t ON t.id = s.tender_id
             LEFT JOIN users u1 ON u1.id = s.prepared_by
             LEFT JOIN users u2 ON u2.id = s.approved_by
             ORDER BY s.id DESC`
          )
          .all(),
      };
    }

    case 'executive-performance': {
      return {
        title: 'Executive-Wise Tender Performance',
        columns: ['Executive', 'Registered', 'GO Decisions', 'NO-GO Decisions', 'Submitted', 'Awarded', 'Win Rate %'],
        rows: db
          .prepare(
            `SELECT u.name as executive,
                    COUNT(t.id) as registered,
                    SUM(CASE WHEN t.go_nogo_decision = 'GO' THEN 1 ELSE 0 END) as go_count,
                    SUM(CASE WHEN t.go_nogo_decision = 'NO_GO' THEN 1 ELSE 0 END) as nogo_count,
                    SUM(CASE WHEN t.stage IN ('SUBMITTED','EVALUATION','PROCESS_COMPLETED') THEN 1 ELSE 0 END) as submitted,
                    SUM(CASE WHEN tr.result_outcome = 'Awarded' THEN 1 ELSE 0 END) as awarded,
                    CASE WHEN SUM(CASE WHEN tr.result_outcome IN ('Awarded','Lost') THEN 1 ELSE 0 END) > 0
                      THEN ROUND(100.0 * SUM(CASE WHEN tr.result_outcome = 'Awarded' THEN 1 ELSE 0 END) / SUM(CASE WHEN tr.result_outcome IN ('Awarded','Lost') THEN 1 ELSE 0 END), 1)
                      ELSE 0 END as win_rate_pct
             FROM users u
             LEFT JOIN tenders t ON t.assigned_executive_id = u.id
             LEFT JOIN tender_results tr ON tr.tender_id = t.id
             WHERE u.role IN ('EXECUTIVE','SENIOR_EXECUTIVE')
             GROUP BY u.id`
          )
          .all(),
      };
    }

    case 'purchase-performance': {
      return {
        title: 'Purchase Executive Performance',
        columns: ['Purchase Executive', 'Assigned Inquiries', 'Completed Inquiries', 'Quotations Logged'],
        rows: db
          .prepare(
            `SELECT u.name as purchase_executive,
                    COUNT(DISTINCT pi.id) as assigned_inquiries,
                    SUM(CASE WHEN pi.status = 'Completed' THEN 1 ELSE 0 END) as completed_inquiries,
                    (SELECT COUNT(*) FROM oem_quotations q WHERE q.entered_by = u.id AND q.is_superseded = 0) as quotations_logged
             FROM users u
             LEFT JOIN purchase_inquiries pi ON pi.assigned_purchase_exec_id = u.id
             WHERE u.role IN ('PURCHASE_EXECUTIVE','PURCHASE_MANAGER')
             GROUP BY u.id`
          )
          .all(),
      };
    }

    case 'sales-acceptance': {
      return {
        title: 'Sales Acceptance vs Objection Report',
        columns: ['Internal ID', 'Title', 'Decision', 'Expected L1 Price', 'Competitor Info', 'Reason', 'Reviewed By', 'Date'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.title, so.decision, COALESCE(so.expected_l1_price, 0) as expected_l1_price,
                    so.competitor_info, so.objection_reason, u.name as reviewed_by, so.created_at
             FROM sales_objections so
             JOIN tenders t ON t.id = so.tender_id
             LEFT JOIN users u ON u.id = so.reviewed_by
             ORDER BY so.id DESC`
          )
          .all(),
      };
    }

    case 'awarded-vs-lost':
    case 'historical-l1': {
      return {
        title: type === 'historical-l1' ? 'Historical L1 Price Intelligence' : 'Awarded vs Lost & L1 Results',
        columns: ['Internal ID', 'Product', 'Category', 'Department', 'Outcome', 'L1 Status', 'L1 Party', 'L1 Price', 'Our Quoted Price', 'Diff (INR)', 'Diff %', 'Awarded Value'],
        rows: db
          .prepare(
            `SELECT t.internal_tender_id, t.product_name, t.category, t.department_org,
                    tr.result_outcome, tr.l1_status, tr.l1_party_name,
                    COALESCE(tr.l1_price, 0) as l1_price,
                    COALESCE(tr.our_final_quoted_price, 0) as our_final_quoted_price,
                    COALESCE(tr.price_difference, 0) as price_difference,
                    COALESCE(tr.price_difference_pct, 0) as price_difference_pct,
                    COALESCE(tr.awarded_value, 0) as awarded_value
             FROM tender_results tr
             JOIN tenders t ON t.id = tr.tender_id
             ORDER BY tr.updated_at DESC`
          )
          .all(),
      };
    }

    default:
      throw new Error('Unknown report type.');
  }
}

analyticsRouter.get('/reports/:type', (req: AuthedRequest, res) => {
  const canViewFinancial = userHasPermission(req.authUser!.role, 'reports:financial') || userHasPermission(req.authUser!.role, 'pricing:view_confidential');
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';
  try {
    const report = runReportQuery(req.params.type, from, to, canViewFinancial);
    res.json(report);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Report error';
    if (msg === 'FORBIDDEN_FINANCIAL') {
      res.status(403).json({ error: 'You do not have permission to view confidential financial reports.' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

analyticsRouter.get('/reports/:type/export', async (req: AuthedRequest, res) => {
  const canViewFinancial = userHasPermission(req.authUser!.role, 'reports:financial') || userHasPermission(req.authUser!.role, 'pricing:view_confidential');
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';

  try {
    const report = runReportQuery(req.params.type, from, to, canViewFinancial);
    const rows = report.rows as Record<string, unknown>[];

    if (format === 'csv') {
      const escapeCsv = (v: unknown) => {
        const s = v === null || v === undefined ? '' : String(v);
        if (s.includes(',') || s.includes('"') || s.includes('\n')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };
      const keys = rows.length > 0 ? Object.keys(rows[0]) : report.columns;
      const csvLines = [report.columns.map(escapeCsv).join(',')];
      for (const r of rows) {
        csvLines.push(keys.map((k) => escapeCsv(r[k])).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="soni-group-${req.params.type}.csv"`);
      res.send(csvLines.join('\r\n'));
      return;
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(report.title.slice(0, 31));
    ws.addRow(report.columns);
    ws.getRow(1).font = { bold: true };
    const keys = rows.length > 0 ? Object.keys(rows[0]) : [];
    for (const r of rows) {
      ws.addRow(keys.map((k) => r[k]));
    }
    ws.columns.forEach((col) => {
      col.width = 20;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="soni-group-${req.params.type}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Export failed';
    res.status(msg === 'FORBIDDEN_FINANCIAL' ? 403 : 400).json({ error: msg });
  }
});
