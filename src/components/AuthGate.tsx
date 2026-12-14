import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Eye, EyeOff, Lock, RefreshCw, ShieldCheck, User as UserIcon } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { AuthSession } from '../types';

interface AuthGateProps {
  onAuthenticated: (session: AuthSession) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [initialized, setInitialized] = useState(true);
  const [hasEnvAdminPasscode, setHasEnvAdminPasscode] = useState(false);

  // Simple login fields
  const [identifier, setIdentifier] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // First-run setup fields
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminName, setAdminName] = useState('Administrator');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [seedDemoWorkspace, setSeedDemoWorkspace] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadStatus = useCallback(() => {
    setLoadingStatus(true);
    setStatusError('');
    apiRequest<{ initialized: boolean; hasEnvAdminPasscode: boolean }>('/api/auth/status')
      .then((res) => {
        setInitialized(res.initialized);
        setHasEnvAdminPasscode(res.hasEnvAdminPasscode);
      })
      .catch((err: unknown) => {
        setStatusError(err instanceof Error ? err.message : 'Unable to reach server.');
      })
      .finally(() => setLoadingStatus(false));
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await apiRequest<AuthSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      setAuthToken(session.token);
      onAuthenticated(session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const session = await apiRequest<AuthSession>('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          username: adminUsername.trim() || 'admin',
          name: adminName.trim() || 'Administrator',
          password: adminPassword,
          seedDemoWorkspace,
        }),
      });
      setAuthToken(session.token);
      onAuthenticated(session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Workspace setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">Connecting to Soni Group GeM Tender Suite...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex items-center justify-center gap-3 mb-6">
          <div className="h-10 w-10 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">Soni Group</h1>
            <p className="text-xs text-slate-500">GeM Tender Management &amp; Automation System</p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-8">
          {statusError ? (
            <div className="space-y-4 text-center">
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3.5 py-3 text-left">
                <div className="font-semibold mb-0.5">Server connection issue</div>
                <div>{statusError}</div>
              </div>
              <button
                type="button"
                onClick={loadStatus}
                className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <RefreshCw className="h-4 w-4" />
                Retry Connection
              </button>
            </div>
          ) : !initialized ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Initial Admin Setup</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Set your admin username and password once to activate the workspace.
                </p>
              </div>

              {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Username</label>
                <div className="relative">
                  <UserIcon className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {hasEnvAdminPasscode ? 'Environment Admin Passcode' : 'Password (min 4 characters)'}
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type={showAdminPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    minLength={4}
                    autoComplete="new-password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter admin password"
                    className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword(!showAdminPassword)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 p-0.5"
                    aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                  >
                    {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Display Name</label>
                <input
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="border-t border-slate-200 pt-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={seedDemoWorkspace}
                    onChange={(e) => setSeedDemoWorkspace(e.target.checked)}
                    className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span className="text-xs text-slate-600 leading-relaxed">
                    <strong className="font-semibold text-slate-900 block">
                      Include department accounts &amp; sample tenders
                    </strong>
                    Creates accounts (<span className="font-mono">executive</span>, <span className="font-mono">seniorexec</span>,{' '}
                    <span className="font-mono">purchasemgr</span>, <span className="font-mono">purchaseexec</span>,{' '}
                    <span className="font-mono">boss</span>, <span className="font-mono">sales</span>) using the same password.
                  </span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
              >
                {submitting ? 'Setting Up...' : 'Create Admin & Enter Workspace'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Sign In</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Enter your username and password to access Soni Group GeM Tender Suite.
                </p>
              </div>

              {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">User Name</label>
                <div className="relative">
                  <UserIcon className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="admin"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 p-0.5"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </button>

              <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
                <ShieldCheck className="h-4 w-4 text-slate-400 shrink-0" />
                <span>Sign in with your username (e.g. admin) or work email.</span>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
