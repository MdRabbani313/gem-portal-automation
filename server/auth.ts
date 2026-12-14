import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { User } from '../src/types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

interface TokenPayload {
  uid: number;
  role: string;
  exp: number;
}

export function signToken(userId: number, role: string): string {
  const payload: TokenPayload = {
    uid: userId,
    role,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = 'sg_session';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return Boolean(process.env.VERCEL);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 12}`,
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function passesCookieCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      return new URL(origin).host === host.split(',')[0].trim();
    } catch {
      return false;
    }
  }
  return false;
}

export function extractRequestToken(req: Request): { token: string | null; viaCookie: boolean } {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const bearer = header.slice('Bearer '.length).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function getPermissionsForRole(role: string): string[] {
  const rows = db
    .prepare('SELECT permission_key FROM role_permissions WHERE role = ? AND enabled = 1')
    .all(role) as { permission_key: string }[];
  return rows.map((r) => r.permission_key);
}

export function userHasPermission(role: string, permissionKey: string): boolean {
  if (role === 'ADMIN') return true;
  const row = db
    .prepare('SELECT enabled FROM role_permissions WHERE role = ? AND permission_key = ?')
    .get(role, permissionKey) as { enabled: number } | undefined;
  return Boolean(row && row.enabled === 1);
}

export interface AuthedRequest extends Request {
  authUser?: User;
  authPermissions?: string[];
  authToken?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractRequestToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (viaCookie && !passesCookieCsrfCheck(req)) {
    res.status(403).json({ error: 'Cross-site request verification failed.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = db
    .prepare('SELECT id, username, name, email, role, department, designation, phone, is_active, created_at FROM users WHERE id = ?')
    .get(payload.uid) as User | undefined;

  if (!user || user.is_active !== 1) {
    res.status(401).json({ error: 'Account is inactive or not found.' });
    return;
  }
  req.authUser = user;
  req.authPermissions = getPermissionsForRole(user.role);
  req.authToken = token;
  next();
}

export function requirePermission(...keys: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const allowed = keys.some((k) => userHasPermission(req.authUser!.role, k));
    if (!allowed) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '';
}

export function logAudit(params: {
  user: User | { id: number | null; name: string; role: string };
  action: string;
  module: string;
  tenderId?: number | null;
  previousValue?: unknown;
  newValue?: unknown;
  remarks?: string;
  ipAddress?: string;
}): void {
  const prevStr =
    params.previousValue === undefined || params.previousValue === null
      ? null
      : typeof params.previousValue === 'string'
        ? params.previousValue
        : JSON.stringify(params.previousValue);
  const newStr =
    params.newValue === undefined || params.newValue === null
      ? null
      : typeof params.newValue === 'string'
        ? params.newValue
        : JSON.stringify(params.newValue);

  db.prepare(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, module, tender_id, previous_value, new_value, remarks, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.user.id,
    params.user.name,
    params.user.role,
    params.action,
    params.module,
    params.tenderId ?? null,
    prevStr,
    newStr,
    params.remarks ?? '',
    params.ipAddress ?? ''
  );
}

export function notifyUsers(params: {
  userIds?: number[];
  roles?: string[];
  tenderId?: number | null;
  eventType: string;
  title: string;
  message: string;
}): void {
  const recipientIds = new Set<number>(params.userIds || []);
  if (params.roles && params.roles.length > 0) {
    const placeholders = params.roles.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT id FROM users WHERE role IN (${placeholders}) AND is_active = 1`)
      .all(...params.roles) as { id: number }[];
    for (const r of rows) {
      recipientIds.add(r.id);
    }
  }
  if (recipientIds.size === 0) return;
  const stmt = db.prepare(
    `INSERT INTO notifications (user_id, tender_id, event_type, title, message) VALUES (?, ?, ?, ?, ?)`
  );
  for (const uid of recipientIds) {
    stmt.run(uid, params.tenderId ?? null, params.eventType, params.title, params.message);
  }
}
