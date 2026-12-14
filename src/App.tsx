import React, { useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Building,
  Building2,
  Calculator,
  CheckSquare,
  ClipboardCheck,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
  Settings,
  ShoppingCart,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, hasPerm, ROLE_DISPLAY, setAuthToken } from './lib/api';
import type { AuthSession } from './types';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { TenderListView } from './components/TenderListView';
import { TenderDetailView } from './components/TenderDetailView';
import { StageQueuesView } from './components/StageQueuesView';
import { OemMasterView } from './components/OemMasterView';
import { ReportsView } from './components/ReportsView';
import { AuditLogsView, NotificationsView, SettingsView, UserManagementView } from './components/AdminViews';

type NavModule =
  | 'dashboard'
  | 'tenders'
  | 'oems'
  | 'purchase'
  | 'pricing'
  | 'approvals'
  | 'sales-review'
  | 'preparation'
  | 'submissions'
  | 'evaluation'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'audit-logs'
  | 'settings';

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [selectedTenderId, setSelectedTenderId] = useState<number | null>(null);
  const [selectedTenderTab, setSelectedTenderTab] = useState<string>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearchInput, setGlobalSearchInput] = useState('');
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    apiRequest<AuthSession>('/api/auth/me')
      .then((res) => {
        if (res?.token) setAuthToken(res.token);
        setSession(res);
      })
      .catch(() => {
        setAuthToken(null);
      })
      .finally(() => setRestoringSession(false));
  }, []);

  useEffect(() => {
    if (!session) return;
    apiRequest<{ unreadCount: number }>('/api/notifications')
      .then((r) => setUnreadCount(r.unreadCount))
      .catch(() => {});
  }, [session, activeModule, selectedTenderId]);

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">Restoring Soni Group GeM Tender Suite session...</div>
      </div>
    );
  }

  if (!session) {
    return <AuthGate onAuthenticated={(s) => setSession(s)} />;
  }

  const navItems: {
    id: NavModule;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
    badge?: number;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, visible: true },
    { id: 'tenders', label: 'Tender Management', icon: FileText, visible: true },
    { id: 'oems', label: 'OEM Management', icon: Building, visible: true },
    {
      id: 'purchase',
      label: 'Purchase Management',
      icon: ShoppingCart,
      visible: hasPerm(session, 'pricing:view_confidential') || hasPerm(session, 'inquiry:create'),
    },
    {
      id: 'pricing',
      label: 'Pricing & Comparative',
      icon: Calculator,
      visible: hasPerm(session, 'pricing:view_confidential'),
    },
    {
      id: 'approvals',
      label: 'Approvals',
      icon: CheckSquare,
      visible:
        hasPerm(session, 'pricing:verify_se') ||
        hasPerm(session, 'pricing:verify_pm') ||
        hasPerm(session, 'pricing:boss_approve'),
    },
    {
      id: 'sales-review',
      label: 'Sales Review',
      icon: ThumbsUp,
      visible: hasPerm(session, 'sales:review') || hasPerm(session, 'pricing:boss_approve') || hasPerm(session, 'comparative:manage'),
    },
    { id: 'preparation', label: 'Tender Preparation', icon: ClipboardCheck, visible: true },
    { id: 'submissions', label: 'Submission Tracking', icon: Send, visible: true },
    { id: 'evaluation', label: 'Evaluation & Results', icon: Award, visible: true },
    { id: 'reports', label: 'Reports & Analytics', icon: BarChart3, visible: hasPerm(session, 'reports:view') },
    { id: 'notifications', label: 'Notifications', icon: Bell, visible: true, badge: unreadCount },
    { id: 'users', label: 'User Management', icon: Users, visible: hasPerm(session, 'users:manage') },
    { id: 'audit-logs', label: 'Audit Logs', icon: History, visible: hasPerm(session, 'audit:view') },
    { id: 'settings', label: 'Settings', icon: Settings, visible: true },
  ];

  const visibleNav = navItems.filter((item) => item.visible);

  const navigateTo = (mod: string) => {
    setSelectedTenderId(null);
    setActiveModule(mod as NavModule);
    setMobileMenuOpen(false);
  };

  const openTender = (tenderId: number, initialTab = 'overview') => {
    setSelectedTenderId(tenderId);
    setSelectedTenderTab(initialTab);
    setMobileMenuOpen(false);
  };

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setGlobalSearchQuery(globalSearchInput);
    setSelectedTenderId(null);
    setActiveModule('tenders');
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout network errors
    }
    setAuthToken(null);
    setSession(null);
    setSelectedTenderId(null);
    setActiveModule('dashboard');
  };

  const currentModuleLabel = visibleNav.find((n) => n.id === activeModule)?.label || 'Workspace';

  const renderSidebarLinks = (collapsed: boolean) => (
    <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        const isActive = activeModule === item.id && selectedTenderId === null;
        return (
          <button
            key={item.id}
            type="button"
            title={collapsed ? item.label : undefined}
            onClick={() => navigateTo(item.id)}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-blue-700 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
            {!collapsed && item.badge !== undefined && item.badge > 0 && (
              <span className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${isActive ? 'bg-blue-800 text-white' : 'bg-slate-200 text-slate-800'}`}>
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col bg-white border-r border-slate-200 transition-all duration-150 shrink-0 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between gap-2">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-7 w-7 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Building2 className="h-4 w-4" />
              </div>
              <span className="font-display font-bold text-sm text-slate-900 truncate">Soni Group</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
            title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        {renderSidebarLinks(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-md bg-slate-900 text-white flex items-center justify-center">
                  <Building2 className="h-4 w-4" />
                </div>
                <span className="font-display font-bold text-sm text-slate-900">Soni Group</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarLinks(false)}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-xs text-slate-500 flex items-center gap-1.5 truncate">
              <span className="font-medium text-slate-800 whitespace-nowrap">Soni Group GeM</span>
              <span>/</span>
              <span className="truncate">{currentModuleLabel}</span>
              {selectedTenderId !== null && (
                <>
                  <span>/</span>
                  <span className="font-mono text-blue-700 font-semibold">Tender #{selectedTenderId}</span>
                </>
              )}
            </div>
          </div>

          <form onSubmit={handleGlobalSearchSubmit} className="hidden md:flex items-center relative w-72">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3" />
            <input
              type="text"
              value={globalSearchInput}
              onChange={(e) => setGlobalSearchInput(e.target.value)}
              placeholder="Global search GeM Bid / Tender..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
            />
          </form>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              className="relative p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
              title="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 text-[10px] font-mono font-bold bg-blue-700 text-white rounded-full px-1 leading-tight">
                  {unreadCount}
                </span>
              )}
            </button>
            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">{session.user.name}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">{ROLE_DISPLAY[session.user.role]}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {selectedTenderId !== null ? (
            <TenderDetailView
              tenderId={selectedTenderId}
              session={session}
              initialTab={selectedTenderTab}
              onBack={() => setSelectedTenderId(null)}
            />
          ) : (
            <>
              {activeModule === 'dashboard' && (
                <DashboardView session={session} onOpenTender={openTender} onNavigate={navigateTo} />
              )}
              {activeModule === 'tenders' && (
                <TenderListView
                  session={session}
                  onOpenTender={(id) => openTender(id, 'overview')}
                  globalSearch={globalSearchQuery}
                />
              )}
              {activeModule === 'oems' && <OemMasterView session={session} />}
              {activeModule === 'purchase' && (
                <StageQueuesView
                  title="Purchase Management Queue"
                  subtitle="Tenders awaiting Purchase Executive assignment or OEM quotation collection"
                  stages={['OEM_COORDINATION', 'PURCHASE_INQUIRY', 'QUOTATION_COLLECTION']}
                  targetTab="purchase"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'pricing' && (
                <StageQueuesView
                  title="Pricing & Comparative Queue"
                  subtitle="Quotations ready for verification, OEM comparative statement, and Sale Price Sheet preparation"
                  stages={['PRICING_VERIFICATION_SE', 'PRICING_VERIFICATION_PM', 'COMPARATIVE_AND_SALE_PRICE', 'PRICING_REVISION']}
                  targetTab="comparative"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'approvals' && (
                <StageQueuesView
                  title="Pricing Approvals Queue"
                  subtitle="Pending Senior Executive verification, Purchase Manager approval, and Boss Final Approval"
                  stages={['PRICING_VERIFICATION_SE', 'PRICING_VERIFICATION_PM', 'BOSS_APPROVAL']}
                  targetTab="comparative"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'sales-review' && (
                <StageQueuesView
                  title="Sales Individual Price Review"
                  subtitle="Boss-approved selling prices awaiting Sales validation or active objection revisions"
                  stages={['SALES_REVIEW', 'PRICING_REVISION']}
                  targetTab="sales"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'preparation' && (
                <StageQueuesView
                  title="Tender Preparation Queue"
                  subtitle="Sales-accepted bids with active 13-point preparation checklists"
                  stages={['TENDER_PREPARATION']}
                  targetTab="preparation"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'submissions' && (
                <StageQueuesView
                  title="GeM Submission Tracking"
                  subtitle="Submitted tenders with acknowledgement receipts and WhatsApp group sharing"
                  stages={['SUBMITTED']}
                  targetTab="preparation"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'evaluation' && (
                <StageQueuesView
                  title="Evaluation, L1 Analysis & Closure"
                  subtitle="Technical/Financial evaluation progression, Reverse Auction, L1 tracking, and Process Closure"
                  stages={['SUBMITTED', 'EVALUATION', 'PROCESS_COMPLETED']}
                  targetTab="evaluation"
                  onOpenTender={openTender}
                />
              )}
              {activeModule === 'reports' && <ReportsView session={session} />}
              {activeModule === 'notifications' && (
                <NotificationsView onOpenTender={(id) => openTender(id, 'overview')} />
              )}
              {activeModule === 'users' && <UserManagementView />}
              {activeModule === 'audit-logs' && <AuditLogsView />}
              {activeModule === 'settings' && <SettingsView />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
