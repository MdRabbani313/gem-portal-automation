import { Router } from 'express';
import { db, generateInternalTenderId } from '../db.ts';
import {
  getClientIp,
  getPermissionsForRole,
  hashPassword,
  logAudit,
  notifyUsers,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from '../auth.ts';
import { DEFAULT_ELIGIBILITY_ITEMS, DEFAULT_PREPARATION_ITEMS } from '../constants.ts';
import type { User } from '../../src/types.ts';

export const authRouter = Router();

authRouter.get('/status', (_req, res) => {
  const row = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN'").get() as { c: number };
  const hasEnvAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  res.json({
    initialized: row.c > 0,
    hasEnvAdminPasscode,
  });
});

authRouter.post('/bootstrap', (req, res) => {
  const existing = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN'").get() as { c: number };
  if (existing.c > 0) {
    res.status(403).json({ error: 'Workspace is already initialized. Please sign in.' });
    return;
  }

  const { username = 'admin', name = 'Administrator', email, password, seedDemoWorkspace, teamPassword } = req.body || {};
  const cleanUsername = String(username).trim().toLowerCase().replace(/\s+/g, '');
  if (!cleanUsername) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }

  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const chosenPassword = typeof password === 'string' ? password : '';
  if (envPass) {
    if (chosenPassword !== envPass) {
      res.status(403).json({ error: 'Password must match the configured ADMIN_PASSCODE environment secret.' });
      return;
    }
  } else if (chosenPassword.length < 4) {
    res.status(400).json({ error: 'Admin password must be at least 4 characters.' });
    return;
  }

  const effectiveTeamPassword =
    typeof teamPassword === 'string' && teamPassword.length >= 4 ? teamPassword : chosenPassword;

  const cleanName = String(name || 'Administrator').trim() || 'Administrator';
  const normalizedEmail =
    typeof email === 'string' && email.trim()
      ? email.trim().toLowerCase()
      : `${cleanUsername}@sonigroup.in`;
  const adminHash = hashPassword(chosenPassword);

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO users (username, name, email, password_hash, role, department, designation, phone, is_active)
         VALUES (?, ?, ?, ?, 'ADMIN', 'IT & Administration', 'System Administrator', '+91-98100-00001', 1)`
      )
      .run(cleanUsername, cleanName, normalizedEmail, adminHash);
    const adminId = Number(info.lastInsertRowid);

    const adminUser: User = db
      .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active, created_at FROM users WHERE id = ?')
      .get(adminId) as User;

    logAudit({
      user: adminUser,
      action: 'WORKSPACE_BOOTSTRAP',
      module: 'Auth',
      newValue: { username: cleanUsername, email: normalizedEmail, seedDemoWorkspace: Boolean(seedDemoWorkspace) },
      remarks: 'Initial Admin account claimed and workspace initialized.',
      ipAddress: getClientIp(req),
    });

    if (seedDemoWorkspace) {
      seedSampleWorkspaceData(adminId, effectiveTeamPassword);
    }

    return adminUser;
  });

  try {
    const adminUser = tx();
    const token = signToken(adminUser.id, adminUser.role);
    const permissions = getPermissionsForRole(adminUser.role);
    res.status(201).json({ token, user: adminUser, permissions });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to initialize workspace.';
    res.status(400).json({ error: message });
  }
});

authRouter.post('/login', (req, res) => {
  const { identifier, username, email, password } = req.body || {};
  const rawIdent = identifier || username || email;
  if (!rawIdent || typeof rawIdent !== 'string' || !password || typeof password !== 'string') {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  const normalizedIdent = rawIdent.trim().toLowerCase();
  const userRow = db
    .prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?')
    .get(normalizedIdent, normalizedIdent) as (User & { password_hash: string }) | undefined;

  if (!userRow) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }
  if (userRow.is_active !== 1) {
    res.status(403).json({ error: 'Your account has been deactivated. Contact Admin.' });
    return;
  }

  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const isEnvAdminMatch = Boolean(envPass && userRow.role === 'ADMIN' && password === envPass);

  if (!isEnvAdminMatch && !verifyPassword(password, userRow.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  const user: User = {
    id: userRow.id,
    username: userRow.username,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    department: userRow.department,
    designation: userRow.designation,
    phone: userRow.phone,
    is_active: userRow.is_active,
    created_at: userRow.created_at,
  };

  logAudit({
    user,
    action: 'LOGIN',
    module: 'Auth',
    remarks: 'User signed in.',
    ipAddress: getClientIp(req),
  });

  const token = signToken(user.id, user.role);
  const permissions = getPermissionsForRole(user.role);
  res.json({ token, user, permissions });
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    user: req.authUser,
    permissions: req.authPermissions || [],
  });
});

authRouter.post('/change-password', requireAuth, (req: AuthedRequest, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 4) {
    res.status(400).json({ error: 'New password must be at least 4 characters.' });
    return;
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.authUser!.id) as
    | { password_hash: string }
    | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.authUser!.id);
  logAudit({
    user: req.authUser!,
    action: 'PASSWORD_CHANGED',
    module: 'Auth',
    remarks: 'User updated account password.',
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

function seedSampleWorkspaceData(adminId: number, teamPassword: string): void {
  const teamHash = hashPassword(teamPassword);
  const insertUser = db.prepare(
    `INSERT INTO users (username, name, email, password_hash, role, department, designation, phone, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );

  const execId = Number(
    insertUser.run('executive', 'Rohan Kulkarni', 'executive@sonigroup.in', teamHash, 'EXECUTIVE', 'Bid & Tender Operations', 'Tender Executive', '+91-98101-11002').lastInsertRowid
  );
  const seniorExecId = Number(
    insertUser.run('seniorexec', 'Meera Deshmukh', 'seniorexec@sonigroup.in', teamHash, 'SENIOR_EXECUTIVE', 'Bid & Tender Operations', 'Senior Tender Executive', '+91-98101-11003').lastInsertRowid
  );
  const pmId = Number(
    insertUser.run('purchasemgr', 'Vikramaditya Nair', 'purchasemgr@sonigroup.in', teamHash, 'PURCHASE_MANAGER', 'Purchase & Procurement', 'Purchase Manager', '+91-98101-11004').lastInsertRowid
  );
  const peId = Number(
    insertUser.run('purchaseexec', 'Ananya Sharma', 'purchaseexec@sonigroup.in', teamHash, 'PURCHASE_EXECUTIVE', 'Purchase & Procurement', 'Purchase Executive', '+91-98101-11005').lastInsertRowid
  );
  const bossId = Number(
    insertUser.run('boss', 'Rajeshwar Soni', 'boss@sonigroup.in', teamHash, 'BOSS', 'Executive Management', 'Managing Director', '+91-98101-11006').lastInsertRowid
  );
  const salesId = Number(
    insertUser.run('sales', 'Siddharth Verma', 'sales@sonigroup.in', teamHash, 'SALES_INDIVIDUAL', 'Enterprise Sales', 'Sales Manager', '+91-98101-11007').lastInsertRowid
  );

  // Sample OEMs
  const insertOem = db.prepare(
    `INSERT INTO oems (oem_name, company_details, contact_person, email, phone, address, product_categories, product_details, authorization_validity, status, remarks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`
  );
  const oem1 = Number(
    insertOem.run(
      'Hewlett Packard Enterprise India',
      'Enterprise Servers, Storage & Aruba Networking Division',
      'Karan Malhotra',
      'gem-desk@hpe-partner.example',
      '+91-124-4567890',
      'CyberHub Tower B, Gurugram, Haryana',
      'IT Hardware & Networking',
      'ProLiant DL380 Gen11 Servers, Aruba CX Switches',
      '2027-06-30',
      'Gold Tier GeM MAF Partner'
    ).lastInsertRowid
  );
  const oem2 = Number(
    insertOem.run(
      'Schneider Electric IT India',
      'APC Critical Power, Precision Cooling & UPS Systems',
      'Priya Nair',
      'gov-tenders@schneider-partner.example',
      '+91-80-66778899',
      'Bearys Global Research Triangle, Bengaluru',
      'Electrical & Power Systems',
      'Smart-UPS On-Line 10kVA-100kVA, Modular Racks',
      '2027-03-31',
      'Fast-track MAF turnaround within 48h'
    ).lastInsertRowid
  );
  const oem3 = Number(
    insertOem.run(
      'Mindray Medical India',
      'Patient Monitoring, ICU Ventilators & Diagnostic Systems',
      'Dr. Amit Joshi',
      'institutional@mindray-partner.example',
      '+91-22-40998877',
      'BKC Trade Center, Mumbai',
      'Medical & Lab Equipment',
      'Multipara Monitors, BeneHeart Defibrillators',
      '2027-01-10',
      'Requires tender-specific MAF for AIIMS/State Health'
    ).lastInsertRowid
  );
  const oem4 = db.prepare(
    `INSERT INTO oems (oem_name, company_details, contact_person, email, phone, address, product_categories, product_details, authorization_validity, status, remarks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`
  ).run(
    'Hikvision Prama India',
    'AI Video Surveillance, Thermal Cameras & NVR Systems',
    'Nikhil Kapoor',
    'bid-support@prama-partner.example',
    '+91-22-61122334',
    'Andheri East, Mumbai',
    'Security & Surveillance',
    'STQC Certified IP Cameras, Enterprise VMS',
    '2027-09-15',
    'STQC & Make in India Class-I compliant'
  );
  const oem4Id = Number(oem4.lastInsertRowid);

  const today = new Date();
  const addDays = (d: number) => new Date(today.getTime() + d * 86400000).toISOString().slice(0, 10);

  const insertTender = db.prepare(
    `INSERT INTO tenders (
      internal_tender_id, gem_bid_number, title, product_name, category, quantity,
      department_org, estimated_value, emd_amount, tender_fee, delivery_location,
      consignee_details, bid_start_date, bid_end_date, technical_opening_date, gem_url,
      assigned_executive_id, assigned_sales_id, stage, status, go_nogo_decision,
      no_go_reason, eligibility_pct, final_selling_price, final_selling_price_with_tax,
      evaluation_status, is_completed, remarks, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // Tender 1: At Boss Approval (complete commercial flow ready for Boss to inspect!)
  const t1Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5482910',
      'Supply & Installation of Modular Online UPS 20kVA with SMF Battery Bank',
      '20kVA Online UPS System with 60-Min Backup',
      'Electrical & Power Systems',
      12,
      'NTPC Limited — Dadri Thermal Power Station',
      4800000,
      96000,
      0,
      'Dadri, Uttar Pradesh',
      'Senior Manager (C&M), NTPC Dadri, Gautam Budh Nagar - 201008',
      addDays(-10),
      addDays(6),
      addDays(7),
      'https://bidplus.gem.gov.in/bidding/bid/show/5482910',
      execId,
      salesId,
      'BOSS_APPROVAL',
      'Pending Boss Approval',
      'GO',
      null,
      100,
      null,
      null,
      null,
      0,
      'High-priority NTPC power infrastructure tender. OEM MAF & technical compliance verified.',
      execId
    ).lastInsertRowid
  );

  // Seed eligibility, Go decision, OEM links, Inquiry, Quotations, Verifications, Sale Price Sheet for T1
  for (const el of DEFAULT_ELIGIBILITY_ITEMS) {
    db.prepare(
      `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
       VALUES (?, ?, ?, 'Applicable', 'Compliant', 'Verified', 'Verified against Soni Group FY25 CA certificate & GeM profile.', ?)`
    ).run(t1Id, el.category, el.requirement, execId);
  }
  db.prepare(
    `INSERT INTO go_nogo_history (tender_id, decision, reason, remarks, decided_by) VALUES (?, 'GO', 'All Eligibility Met', 'Strong OEM partnership with Schneider Electric.', ?)`
  ).run(t1Id, execId);
  db.prepare(`INSERT INTO tender_oems (tender_id, oem_id, notes, added_by) VALUES (?, ?, 'Primary OEM', ?)`).run(t1Id, oem2, execId);
  db.prepare(
    `INSERT INTO oem_documents (tender_id, oem_id, document_name, doc_type, requested_date, expected_date, received_date, expiry_date, status, remarks, updated_by)
     VALUES (?, ?, 'Schneider MAF for NTPC Dadri', 'OEM Authorization Letter', ?, ?, ?, '2027-03-31', 'Received', 'Signed & stamped MAF received.', ?)`
  ).run(t1Id, oem2, addDays(-9), addDays(-7), addDays(-7), execId);
  db.prepare(
    `INSERT INTO purchase_inquiries (tender_id, product, quantity, oem_details, technical_requirements, required_quotation_date, priority, remarks, submitted_by, assigned_purchase_exec_id, assigned_by, assigned_at, expected_completion_date, status)
     VALUES (?, '20kVA Online UPS System with 60-Min Backup', 12, 'Schneider Electric IT India', 'IGBT Rectifier, Isolation Transformer, 60-min VRLA SMF Backup', ?, 'High', 'Include 3-year comprehensive onsite warranty.', ?, ?, ?, ?, ?, 'Completed')`
  ).run(t1Id, addDays(-5), execId, peId, pmId, addDays(-6), addDays(-4));

  const q1 = Number(
    db.prepare(
      `INSERT INTO oem_quotations (tender_id, oem_id, oem_name, product, quantity, unit_price, basic_amount, gst_pct, gst_amount, freight, installation_charges, additional_charges, total_purchase_cost, warranty, delivery_period, payment_terms, quotation_validity, remarks, revision_no, is_superseded, entered_by)
       VALUES (?, ?, 'Schneider Electric IT India', 'APC Smart-UPS VT 20kVA + Exide Battery Rack', 12, 265000, 3180000, 18, 572400, 85000, 95000, 25000, 3957400, '36 Months Onsite', '21 Days', '30 Days against CRAC', '60 Days', 'Best enterprise institutional discount applied.', 1, 0, ?)`
    ).run(t1Id, oem2, peId).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO oem_quotations (tender_id, oem_id, oem_name, product, quantity, unit_price, basic_amount, gst_pct, gst_amount, freight, installation_charges, additional_charges, total_purchase_cost, warranty, delivery_period, payment_terms, quotation_validity, remarks, revision_no, is_superseded, entered_by)
     VALUES (?, NULL, 'Vertiv Energy India (Alternate)', 'Liebert ITA2 20kVA UPS Package', 12, 278000, 3336000, 18, 600480, 90000, 110000, 20000, 4156480, '36 Months Onsite', '28 Days', '45 Days Credit', '45 Days', 'Higher cost and longer delivery lead time.', 1, 0, ?)`
  ).run(t1Id, peId);

  db.prepare(
    `INSERT INTO pricing_verifications (tender_id, stage_level, action, revision_no, remarks, acted_by, acted_by_role)
     VALUES (?, 'PURCHASE_EXEC_SUBMIT', 'Submitted', 1, 'Submitted Schneider and Vertiv quotes for verification.', ?, 'PURCHASE_EXECUTIVE'),
            (?, 'SENIOR_EXEC_VERIFY', 'Approved', 1, 'GST 18%, freight, and installation schedules verified against BOQ.', ?, 'SENIOR_EXECUTIVE'),
            (?, 'PURCHASE_MANAGER_APPROVE', 'Approved', 1, 'Schneider quote selected for L1 competitiveness.', ?, 'PURCHASE_MANAGER')`
  ).run(t1Id, peId, t1Id, seniorExecId, t1Id, pmId);

  db.prepare(
    `INSERT INTO sale_price_sheets (tender_id, revision_no, selected_quotation_id, selected_oem_name, total_purchase_cost, proposed_selling_price, gross_profit, gross_margin_pct, markup_pct, applicable_tax_pct, tax_amount, final_proposed_price, status, is_locked, remarks, prepared_by)
     VALUES (?, 1, ?, 'Schneider Electric IT India', 3957400, 4450000, 492600, 11.07, 12.45, 18, 801000, 5251000, 'Pending Boss Approval', 0, 'Competitive margin factoring NTPC EMD & 30-day payment cycle.', ?)`
  ).run(t1Id, q1, pmId);

  // Tender 2: At Sales Review (Boss already approved price)
  const t2Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5510422',
      'Procurement of Rack Servers & Top-of-Rack Switches for Campus Data Center',
      'Dual Xeon Rack Server + 48-Port 10G Switch',
      'IT Hardware & Networking',
      8,
      'IIT Bombay — Computer Centre',
      6400000,
      128000,
      5000,
      'Powai, Mumbai, Maharashtra',
      'Head, Computer Centre, IIT Bombay, Mumbai - 400076',
      addDays(-12),
      addDays(4),
      addDays(5),
      'https://bidplus.gem.gov.in/bidding/bid/show/5510422',
      execId,
      salesId,
      'SALES_REVIEW',
      'Pending Sales Review',
      'GO',
      null,
      100,
      5420000,
      6395600,
      null,
      0,
      'Boss approved selling price. Awaiting Sales Individual market validation.',
      execId
    ).lastInsertRowid
  );
  for (const el of DEFAULT_ELIGIBILITY_ITEMS) {
    db.prepare(
      `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
       VALUES (?, ?, ?, 'Applicable', 'Compliant', 'Verified', 'Checked.', ?)`
    ).run(t2Id, el.category, el.requirement, execId);
  }
  db.prepare(`INSERT INTO tender_oems (tender_id, oem_id, notes, added_by) VALUES (?, ?, 'HPE Primary', ?)`).run(t2Id, oem1, execId);
  db.prepare(
    `INSERT INTO sale_price_sheets (tender_id, revision_no, selected_quotation_id, selected_oem_name, total_purchase_cost, proposed_selling_price, gross_profit, gross_margin_pct, markup_pct, applicable_tax_pct, tax_amount, final_proposed_price, status, is_locked, remarks, prepared_by, approved_by, approved_at)
     VALUES (?, 1, NULL, 'Hewlett Packard Enterprise India', 4790000, 5420000, 630000, 11.62, 13.15, 18, 975600, 6395600, 'Approved', 1, 'Approved for IIT Bombay bid submission.', ?, ?, datetime('now'))`
  ).run(t2Id, pmId, bossId);

  // Tender 3: At OEM Coordination
  const t3Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5523109',
      'Supply of 25 Multipara ICU Patient Monitors with Central Nursing Station',
      'ICU Multipara Patient Monitor 15-inch',
      'Medical & Lab Equipment',
      25,
      'AIIMS New Delhi — Hospital Store',
      7500000,
      150000,
      0,
      'Ansari Nagar, New Delhi',
      'Medical Superintendent, AIIMS New Delhi - 110029',
      addDays(-4),
      addDays(11),
      addDays(12),
      'https://bidplus.gem.gov.in/bidding/bid/show/5523109',
      execId,
      salesId,
      'OEM_COORDINATION',
      'OEM Coordination',
      'GO',
      null,
      100,
      null,
      null,
      null,
      0,
      'Waiting for Mindray MAF & USFDA compliance certificate.',
      execId
    ).lastInsertRowid
  );
  for (const el of DEFAULT_ELIGIBILITY_ITEMS) {
    db.prepare(
      `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
       VALUES (?, ?, ?, 'Applicable', 'Compliant', 'Verified', 'Eligible under Make in India Class-II norms.', ?)`
    ).run(t3Id, el.category, el.requirement, execId);
  }
  db.prepare(`INSERT INTO tender_oems (tender_id, oem_id, notes, added_by) VALUES (?, ?, 'Medical OEM', ?)`).run(t3Id, oem3, execId);
  db.prepare(
    `INSERT INTO oem_documents (tender_id, oem_id, document_name, doc_type, requested_date, expected_date, received_date, expiry_date, status, remarks, updated_by)
     VALUES (?, ?, 'Mindray Tender Specific MAF', 'OEM Authorization Letter', ?, ?, NULL, '2027-01-10', 'Pending', 'Followed up with Dr. Amit Joshi.', ?),
            (?, ?, 'BeneVision N15 Technical Datasheet', 'Technical Datasheets', ?, ?, ?, NULL, 'Received', 'Matched with AIIMS specs.', ?)`
  ).run(t3Id, oem3, addDays(-3), addDays(1), execId, t3Id, oem3, addDays(-3), addDays(-1), addDays(-1), execId);

  // Tender 4: At Evaluation / Result Tracking (Submitted & L1 Recorded -> ready to close or inspect L1)
  const t4Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5398811',
      'CCTV Surveillance Upgrade with 120 IP Cameras & Enterprise VMS',
      '4MP IP Dome & Bullet Cameras + 64CH NVR',
      'Security & Surveillance',
      120,
      'Pune Municipal Corporation — Smart City Cell',
      3200000,
      64000,
      2500,
      'Pune, Maharashtra',
      'Executive Engineer (IT), PMC Main Building, Shivajinagar, Pune',
      addDays(-30),
      addDays(-12),
      addDays(-11),
      'https://bidplus.gem.gov.in/bidding/bid/show/5398811',
      execId,
      salesId,
      'EVALUATION',
      'Financial Evaluation',
      'GO',
      null,
      100,
      2520000,
      2973600,
      'Awarded',
      0,
      'Soni Group emerged as L1 in Reverse Auction.',
      execId
    ).lastInsertRowid
  );
  db.prepare(`INSERT INTO tender_oems (tender_id, oem_id, notes, added_by) VALUES (?, ?, 'Hikvision Prama', ?)`).run(t4Id, oem4Id, execId);
  for (const taskName of DEFAULT_PREPARATION_ITEMS) {
    db.prepare(
      `INSERT INTO preparation_tasks (tender_id, task_name, is_mandatory, assigned_user_id, due_date, status, completed_at)
       VALUES (?, ?, 1, ?, ?, 'Completed', datetime('now'))`
    ).run(t4Id, taskName, execId, addDays(-14));
  }
  db.prepare(
    `INSERT INTO tender_submissions (tender_id, gem_bid_number, submission_date, submission_time, submitted_by, acknowledgement_number, submission_remarks)
     VALUES (?, 'GEM/2026/B/5398811', ?, '15:42', ?, 'GEM-ACK-88492014', 'Submitted cleanly 2 hours prior to GeM closing window.')`
  ).run(t4Id, addDays(-12), execId);
  db.prepare(
    `INSERT INTO tender_evaluations (tender_id, evaluation_status, remarks, updated_by)
     VALUES (?, 'Technical Qualified', 'All 3 bidders technically qualified.', ?),
            (?, 'Reverse Auction', 'RA conducted; Soni Group matched L1 benchmark.', ?),
            (?, 'Awarded', 'GeM Contract GEMC-51168779921 issued in favour of Soni Group.', ?)`
  ).run(t4Id, execId, t4Id, execId, t4Id, execId);
  db.prepare(
    `INSERT INTO tender_results (tender_id, l1_status, l1_party_name, l1_price, our_final_quoted_price, price_difference, price_difference_pct, reverse_auction_details, awarded_company, awarded_value, result_outcome, result_remarks, updated_by)
     VALUES (?, 'Yes', 'Soni Group', 2910000, 2910000, 0, 0, 'RA lowered price by 2.1% from ₹29,73,600 to ₹29,10,000', 'Soni Group', 2910000, 'Awarded', 'Contract received; ready for Process Closure.', ?)`
  ).run(t4Id, execId);

  // Tender 5: No-Go Closed example
  const t5Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5441007',
      'Supply of Proprietary Defense Radar Calibration Bench',
      'RF Calibration Bench 40GHz',
      'Industrial Machinery',
      2,
      'DRDO — LRDE Bengaluru',
      18500000,
      370000,
      10000,
      'Bengaluru, Karnataka',
      'Director, LRDE, CV Raman Nagar, Bengaluru',
      addDays(-18),
      addDays(-2),
      addDays(-1),
      'https://bidplus.gem.gov.in/bidding/bid/show/5441007',
      execId,
      salesId,
      'NO_GO_CLOSED',
      'Closed (No-Go)',
      'NO_GO',
      'Restrictive / Proprietary Specifications',
      55,
      null,
      null,
      null,
      1,
      'OEM exclusivity granted only to a single foreign subsidiary.',
      execId
    ).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO go_nogo_history (tender_id, decision, reason, remarks, decided_by)
     VALUES (?, 'NO_GO', 'Restrictive / Proprietary Specifications', 'Closed after OEM refused MAF due to proprietary defense clause.', ?)`
  ).run(t5Id, execId);

  // Tender 6: At Eligibility Review
  const t6Id = Number(
    insertTender.run(
      generateInternalTenderId(),
      'GEM/2026/B/5530198',
      'Enterprise Laser Printers & Multifunction Copiers Annual Supply',
      'A3/A4 Network Duplex Laser MFP',
      'Office Automation & Furniture',
      45,
      'Indian Railways — Western Railway HQ',
      2150000,
      43000,
      0,
      'Churchgate, Mumbai',
      'Principal Chief Material Manager, Western Railway, Mumbai',
      addDays(-1),
      addDays(14),
      addDays(15),
      'https://bidplus.gem.gov.in/bidding/bid/show/5530198',
      execId,
      salesId,
      'ELIGIBILITY_REVIEW',
      'Eligibility Review',
      'PENDING',
      null,
      33,
      null,
      null,
      null,
      0,
      'Newly discovered GeM bid. Reviewing MII local content & turnover clauses.',
      execId
    ).lastInsertRowid
  );
  DEFAULT_ELIGIBILITY_ITEMS.forEach((el, idx) => {
    const status = idx < 3 ? 'Compliant' : 'Pending';
    const ver = idx < 3 ? 'Verified' : 'Pending';
    db.prepare(
      `INSERT INTO eligibility_items (tender_id, category, requirement, applicability, compliance_status, verification_status, remarks, updated_by)
       VALUES (?, ?, ?, 'Applicable', ?, ?, '', ?)`
    ).run(t6Id, el.category, el.requirement, status, ver, execId);
  });

  // Notifications for the team
  notifyUsers({
    userIds: [bossId],
    tenderId: t1Id,
    eventType: 'BOSS_APPROVAL_PENDING',
    title: 'Final Price Approval Required',
    message: 'NTPC Dadri 20kVA UPS tender comparative & sale price sheet (₹52.51L incl. GST) is awaiting your approval.',
  });
  notifyUsers({
    userIds: [salesId],
    tenderId: t2Id,
    eventType: 'SALES_REVIEW_PENDING',
    title: 'Approved Selling Price Ready for Sales Review',
    message: 'IIT Bombay Rack Servers tender selling price has been approved by Management. Please accept or raise objection.',
  });
  notifyUsers({
    userIds: [execId],
    tenderId: t3Id,
    eventType: 'OEM_DOC_PENDING',
    title: 'Pending OEM Authorization Document',
    message: 'Mindray Tender Specific MAF is pending for AIIMS New Delhi ICU Monitors tender.',
  });
}
