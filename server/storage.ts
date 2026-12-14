import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { STORAGE_DIR } from './db.ts';

export const DOCS_DIR = path.join(STORAGE_DIR, 'documents');

if (!fs.existsSync(DOCS_DIR)) {
  fs.mkdirSync(DOCS_DIR, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.txt',
  '.zip',
]);

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25MB

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, DOCS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const key = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, key);
  },
});

export const uploadMiddleware = multer({
  storage: diskStorage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file type "${ext}". Allowed: PDF, Office, CSV, PNG/JPG, TXT, ZIP.`));
      return;
    }
    cb(null, true);
  },
});

export const memoryUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB for Excel/CSV import
  },
});

export function resolveSafeDocPath(storageKey: string): string | null {
  const safeBase = path.basename(storageKey);
  const resolved = path.resolve(DOCS_DIR, safeBase);
  if (!resolved.startsWith(DOCS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}
