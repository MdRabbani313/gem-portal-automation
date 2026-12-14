import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ELIGIBILITY_ITEMS,
  DEFAULT_MASTER_DATA,
  DEFAULT_PREPARATION_ITEMS,
  DEFAULT_ROLE_PERMISSIONS,
} from './constants.ts';

function resolveStorageDir(): string {
  const candidates = [
    process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : null,
    process.env.VERCEL ? path.join(os.tmpdir(), 'soni-gem-storage') : null,
    path.resolve(process.cwd(), 'storage'),
    path.join(os.tmpdir(), 'soni-gem-storage'),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Fall back to next candidate (e.g., /tmp on read-only serverless filesystems)
    }
  }
  return os.tmpdir();
}

export const STORAGE_DIR = resolveStorageDir();
const DB_PATH = path.join(STORAGE_DIR, 'soni_gem.db');

export const db = new Database(DB_PATH);
try {
  db.pragma('journal_mode = WAL');
} catch {
  // Ignore WAL errors on constrained filesystems
}
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'Bid & Tender Operations',
      designation TEXT NOT NULL DEFAULT 'Executive',
      phone TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      permission_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      UNIQUE(role, permission_key)
    );

    CREATE TABLE IF NOT EXISTS master_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      value TEXT NOT NULL,
      metadata_json TEXT DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(type, value)
    );

    CREATE TABLE IF NOT EXISTS oems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      oem_name TEXT NOT NULL UNIQUE,
      company_details TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      product_categories TEXT DEFAULT '',
      product_details TEXT DEFAULT '',
      authorization_validity TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active',
      remarks TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tenders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      internal_tender_id TEXT NOT NULL UNIQUE,
      gem_bid_number TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      product_name TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      department_org TEXT NOT NULL,
      estimated_value REAL NOT NULL DEFAULT 0,
      emd_amount REAL NOT NULL DEFAULT 0,
      tender_fee REAL NOT NULL DEFAULT 0,
      delivery_location TEXT DEFAULT '',
      consignee_details TEXT DEFAULT '',
      bid_start_date TEXT DEFAULT '',
      bid_end_date TEXT NOT NULL,
      technical_opening_date TEXT DEFAULT '',
      gem_url TEXT DEFAULT '',
      assigned_executive_id INTEGER REFERENCES users(id),
      assigned_sales_id INTEGER REFERENCES users(id),
      stage TEXT NOT NULL DEFAULT 'REGISTERED',
      status TEXT NOT NULL DEFAULT 'Registered',
      go_nogo_decision TEXT NOT NULL DEFAULT 'PENDING',
      no_go_reason TEXT,
      oem_exception_approved INTEGER NOT NULL DEFAULT 0,
      oem_exception_reason TEXT,
      oem_exception_by INTEGER REFERENCES users(id),
      prep_exception_approved INTEGER NOT NULL DEFAULT 0,
      prep_exception_reason TEXT,
      prep_exception_by INTEGER REFERENCES users(id),
      eligibility_pct REAL NOT NULL DEFAULT 0,
      final_selling_price REAL,
      final_selling_price_with_tax REAL,
      evaluation_status TEXT,
      is_completed INTEGER NOT NULL DEFAULT 0,
      closing_remarks TEXT,
      remarks TEXT DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER REFERENCES tenders(id) ON DELETE CASCADE,
      oem_id INTEGER REFERENCES oems(id) ON DELETE SET NULL,
      category TEXT NOT NULL DEFAULT 'General',
      original_name TEXT NOT NULL,
      storage_key TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      expiry_date TEXT,
      is_confidential INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS eligibility_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      requirement TEXT NOT NULL,
      applicability TEXT NOT NULL DEFAULT 'Applicable',
      compliance_status TEXT NOT NULL DEFAULT 'Pending',
      verification_status TEXT NOT NULL DEFAULT 'Pending',
      supporting_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      remarks TEXT DEFAULT '',
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS go_nogo_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      decision TEXT NOT NULL,
      reason TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      decided_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_oems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      oem_id INTEGER NOT NULL REFERENCES oems(id) ON DELETE CASCADE,
      notes TEXT DEFAULT '',
      added_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(tender_id, oem_id)
    );

    CREATE TABLE IF NOT EXISTS oem_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      oem_id INTEGER NOT NULL REFERENCES oems(id) ON DELETE CASCADE,
      document_name TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      requested_date TEXT NOT NULL,
      expected_date TEXT DEFAULT '',
      received_date TEXT,
      expiry_date TEXT,
      status TEXT NOT NULL DEFAULT 'Requested',
      document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      remarks TEXT DEFAULT '',
      last_reminded_at TEXT,
      updated_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      product TEXT NOT NULL,
      quantity REAL NOT NULL,
      oem_details TEXT DEFAULT '',
      technical_requirements TEXT DEFAULT '',
      required_quotation_date TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'Medium',
      supporting_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      remarks TEXT DEFAULT '',
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      assigned_purchase_exec_id INTEGER REFERENCES users(id),
      assigned_by INTEGER REFERENCES users(id),
      assigned_at TEXT,
      expected_completion_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending Assignment',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS oem_quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      oem_id INTEGER REFERENCES oems(id) ON DELETE SET NULL,
      oem_name TEXT NOT NULL,
      product TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      basic_amount REAL NOT NULL DEFAULT 0,
      gst_pct REAL NOT NULL DEFAULT 18,
      gst_amount REAL NOT NULL DEFAULT 0,
      freight REAL NOT NULL DEFAULT 0,
      installation_charges REAL NOT NULL DEFAULT 0,
      additional_charges REAL NOT NULL DEFAULT 0,
      total_purchase_cost REAL NOT NULL DEFAULT 0,
      warranty TEXT DEFAULT '',
      delivery_period TEXT DEFAULT '',
      payment_terms TEXT DEFAULT '',
      quotation_validity TEXT DEFAULT '',
      document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      remarks TEXT DEFAULT '',
      revision_no INTEGER NOT NULL DEFAULT 1,
      is_superseded INTEGER NOT NULL DEFAULT 0,
      entered_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pricing_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      stage_level TEXT NOT NULL,
      action TEXT NOT NULL,
      revision_no INTEGER NOT NULL DEFAULT 1,
      remarks TEXT DEFAULT '',
      acted_by INTEGER NOT NULL REFERENCES users(id),
      acted_by_role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sale_price_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      revision_no INTEGER NOT NULL DEFAULT 1,
      selected_quotation_id INTEGER REFERENCES oem_quotations(id) ON DELETE SET NULL,
      selected_oem_name TEXT NOT NULL,
      total_purchase_cost REAL NOT NULL,
      proposed_selling_price REAL NOT NULL,
      gross_profit REAL NOT NULL,
      gross_margin_pct REAL NOT NULL,
      markup_pct REAL NOT NULL,
      applicable_tax_pct REAL NOT NULL DEFAULT 18,
      tax_amount REAL NOT NULL,
      final_proposed_price REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending Boss Approval',
      is_locked INTEGER NOT NULL DEFAULT 0,
      remarks TEXT DEFAULT '',
      prepared_by INTEGER NOT NULL REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales_objections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      sale_price_sheet_id INTEGER NOT NULL REFERENCES sale_price_sheets(id) ON DELETE CASCADE,
      decision TEXT NOT NULL,
      market_analysis TEXT DEFAULT '',
      expected_l1_price REAL,
      competitor_info TEXT DEFAULT '',
      expected_winning_price REAL,
      proposed_selling_price REAL,
      objection_reason TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      reviewed_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS preparation_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      task_name TEXT NOT NULL,
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      assigned_user_id INTEGER REFERENCES users(id),
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      remarks TEXT DEFAULT '',
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      gem_bid_number TEXT NOT NULL,
      submission_date TEXT NOT NULL,
      submission_time TEXT NOT NULL,
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      acknowledgement_number TEXT NOT NULL,
      acknowledgement_doc_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      submission_remarks TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
      evaluation_status TEXT NOT NULL,
      remarks TEXT DEFAULT '',
      document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      updated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tender_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tender_id INTEGER NOT NULL UNIQUE REFERENCES tenders(id) ON DELETE CASCADE,
      l1_status TEXT NOT NULL DEFAULT 'Unknown',
      l1_party_name TEXT DEFAULT '',
      l1_price REAL,
      our_final_quoted_price REAL,
      price_difference REAL,
      price_difference_pct REAL,
      reverse_auction_details TEXT DEFAULT '',
      awarded_company TEXT DEFAULT '',
      awarded_value REAL,
      result_outcome TEXT NOT NULL DEFAULT 'Pending',
      result_remarks TEXT DEFAULT '',
      updated_by INTEGER NOT NULL REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tender_id INTEGER REFERENCES tenders(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      tender_id INTEGER REFERENCES tenders(id) ON DELETE SET NULL,
      previous_value TEXT,
      new_value TEXT,
      remarks TEXT DEFAULT '',
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tenders_stage ON tenders(stage);
    CREATE INDEX IF NOT EXISTS idx_tenders_exec ON tenders(assigned_executive_id);
    CREATE INDEX IF NOT EXISTS idx_tenders_bid ON tenders(gem_bid_number);
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_audit_tender ON audit_logs(tender_id, created_at);
  `);

  // Idempotent migration for username column on existing databases
  const userCols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!userCols.some((c) => c.name === 'username')) {
    db.exec(`
      ALTER TABLE users ADD COLUMN username TEXT;
      UPDATE users SET username = CASE WHEN role = 'ADMIN' THEN 'admin' ELSE LOWER(SUBSTR(email, 1, INSTR(email, '@') - 1)) END WHERE username IS NULL;
    `);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);');

  seedDefaults();
}

function seedDefaults(): void {
  const permCount = db.prepare('SELECT COUNT(*) as c FROM role_permissions').get() as { c: number };
  if (permCount.c === 0) {
    const insertPerm = db.prepare(
      'INSERT OR IGNORE INTO role_permissions (role, permission_key, enabled) VALUES (?, ?, 1)'
    );
    const tx = db.transaction(() => {
      for (const [role, keys] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
        for (const k of keys) {
          insertPerm.run(role, k);
        }
      }
    });
    tx();
  }

  const mdCount = db.prepare('SELECT COUNT(*) as c FROM master_data').get() as { c: number };
  if (mdCount.c === 0) {
    const insertMd = db.prepare(
      'INSERT OR IGNORE INTO master_data (type, label, value, metadata_json, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    const tx = db.transaction(() => {
      let i = 1;
      for (const item of DEFAULT_MASTER_DATA) {
        insertMd.run(item.type, item.label, item.value, '{}', i++);
      }
      i = 1;
      for (const elig of DEFAULT_ELIGIBILITY_ITEMS) {
        insertMd.run('ELIGIBILITY_TEMPLATE', elig.requirement, elig.requirement, JSON.stringify({ category: elig.category }), i++);
      }
      i = 1;
      for (const prep of DEFAULT_PREPARATION_ITEMS) {
        insertMd.run('PREPARATION_TEMPLATE', prep, prep, JSON.stringify({ is_mandatory: true }), i++);
      }
    });
    tx();
  }
}

export function generateInternalTenderId(): string {
  const year = new Date().getFullYear();
  const prefix = `SG-GEM-${year}-`;
  const row = db
    .prepare('SELECT internal_tender_id FROM tenders WHERE internal_tender_id LIKE ? ORDER BY id DESC LIMIT 1')
    .get(`${prefix}%`) as { internal_tender_id?: string } | undefined;
  let nextNum = 1;
  if (row?.internal_tender_id) {
    const suffix = row.internal_tender_id.slice(prefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isFinite(parsed)) {
      nextNum = parsed + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}
