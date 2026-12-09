import React, { useEffect, useRef } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bot,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ArrowLeftRight,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

interface SidebarProps {
  collapsed: boolean;
  setCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  mobileOpen: boolean;
  setMobileOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const navigation = [
  { label: 'Overview', to: '/', icon: LayoutDashboard, end: true },
  { label: 'Transactions', to: '/transactions', icon: ArrowLeftRight },
  { label: 'Risk Monitoring', to: '/risk', icon: ShieldAlert },
  { label: 'AI Financial Assistant', to: '/assistant', icon: Bot },
  { label: 'Document Library', to: '/documents', icon: FileText },
  { label: 'Investigations', to: '/investigations', icon: ClipboardList },
  { label: 'Reports', to: '/reports', icon: BarChart3 },
  { label: 'Audit Log', to: '/audit', icon: ShieldCheck },
  { label: 'Settings', to: '/settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  setCollapsed,
  mobileOpen,
  setMobileOpen,
}) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const mobileDrawerRef = useRef<HTMLElement>(null);
  const initials = user?.full_name
    ? user.full_name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join('')
        .toUpperCase()
    : 'U';

  useEffect(() => {
    if (!mobileOpen) return;

    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    document.body.style.overflow = 'hidden';
    const focusableElements = () =>
      mobileDrawerRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
    focusableElements()?.[0]?.focus();

    const handleDrawerKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const elements = focusableElements();
      if (!elements?.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleDrawerKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleDrawerKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [mobileOpen, setMobileOpen]);

  const handleLogout = async () => {
    setMobileOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const renderSidebarContent = (isCollapsed: boolean, isMobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className={`flex h-16 shrink-0 items-center border-b border-fintech-border px-4 ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
        <div className={`flex min-w-0 items-center gap-3 ${isCollapsed ? 'justify-center' : ''}`}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fintech-accent text-sm font-bold text-white">
            FR
          </div>
          {!isCollapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-fintech-text">FinRisk AI</p>
              <p className="truncate text-[10px] font-medium text-fintech-muted">Financial intelligence</p>
            </div>
          )}
        </div>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-2 text-fintech-muted transition-colors hover:bg-slate-100 hover:text-fintech-text dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`absolute -right-3 top-5 hidden h-6 w-6 items-center justify-center rounded-full border border-fintech-border bg-fintech-card text-fintech-muted shadow-sm transition-colors hover:text-fintech-text md:flex`}
          >
            {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-5">
        {!isCollapsed && (
          <p className="mb-3 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-fintech-muted">
            Workspace
          </p>
        )}
        {navigation.map(({ label, to, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => isMobile && setMobileOpen(false)}
            aria-label={isCollapsed ? label : undefined}
            title={isCollapsed ? label : undefined}
            className={({ isActive }) =>
              `group relative flex min-h-10 items-center gap-3 rounded-lg border-l-2 px-3 text-xs font-medium transition-colors duration-150 ${
                isCollapsed ? 'justify-center px-0' : ''
              } ${
                isActive
                  ? 'border-fintech-accent bg-fintech-accent/10 text-fintech-accent'
                  : 'border-transparent text-fintech-muted hover:bg-slate-100 hover:text-fintech-text dark:hover:bg-slate-800/70'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!isCollapsed && <span className="truncate">{label}</span>}
            {isCollapsed && (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs font-medium text-fintech-text opacity-0 shadow-fintech transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              >
                {label}
              </span>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="shrink-0 border-t border-fintech-border p-3">
        <NavLink
          to="/settings"
          onClick={() => isMobile && setMobileOpen(false)}
          aria-label={isCollapsed ? 'Account settings' : undefined}
          title={isCollapsed ? 'Account settings' : undefined}
          className={`group relative mb-2 flex min-w-0 items-center gap-3 rounded-lg p-2 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/70 ${
            isCollapsed ? 'justify-center px-0' : ''
          }`}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fintech-accent/10 text-xs font-semibold text-fintech-accent">
            {initials}
          </span>
          {!isCollapsed && (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold text-fintech-text">{user?.full_name || 'Account'}</span>
              <span className="block truncate text-[10px] text-fintech-muted">{user?.email || 'Account settings'}</span>
            </span>
          )}
          {isCollapsed && (
            <span
              role="tooltip"
              className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs font-medium text-fintech-text opacity-0 shadow-fintech transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            >
              Account settings
            </span>
          )}
        </NavLink>

        <button
          type="button"
          onClick={handleLogout}
          aria-label={isCollapsed ? 'Sign out' : undefined}
          title={isCollapsed ? 'Sign out' : undefined}
          className={`group relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-xs font-medium text-fintech-muted transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30 dark:hover:text-rose-400 ${
            isCollapsed ? 'justify-center px-0' : ''
          }`}
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!isCollapsed && <span>Sign out</span>}
          {isCollapsed && (
            <span
              role="tooltip"
              className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs font-medium text-fintech-text opacity-0 shadow-fintech transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            >
              Sign out
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        aria-label="Sidebar navigation"
        className={`fixed inset-y-0 left-0 z-30 hidden border-r border-fintech-border bg-fintech-sidebar transition-[width] duration-200 md:block ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderSidebarContent(collapsed, false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 h-full w-full bg-slate-950/40"
          />
          <aside
            ref={mobileDrawerRef}
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            className="relative h-full w-[min(18rem,calc(100vw-2.5rem))] border-r border-fintech-border bg-fintech-sidebar shadow-fintech-lg"
          >
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
};
