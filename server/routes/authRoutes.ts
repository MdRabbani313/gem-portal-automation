import { Router } from 'express';
import { db } from '../db.ts';
import {
  clearSessionCookie,
  getClientIp,
  getPermissionsForRole,
  hashPassword,
  logAudit,
  requireAuth,
  setSessionCookie,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from '../auth.ts';
import { ensureEnvAdminBootstrapped, seedSampleWorkspaceData } from '../seed.ts';
import type { User } from '../../src/types.ts';

export const authRouter = Router();

authRouter.get('/status', (_req, res) => {
  ensureEnvAdminBootstrapped();
  const row = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN'").get() as { c: number };
  const hasEnvAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  res.json({
    initialized: row.c > 0 || hasEnvAdminPasscode,
    hasEnvAdminPasscode,
  });
});

authRouter.post('/bootstrap', (req, res) => {
  ensureEnvAdminBootstrapped();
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
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: adminUser, permissions });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to initialize workspace.';
    res.status(400).json({ error: message });
  }
});

authRouter.post('/login', (req, res) => {
  ensureEnvAdminBootstrapped();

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
  setSessionCookie(req, res, token);
  res.json({ token, user, permissions });
});

authRouter.post('/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    token: req.authToken,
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
