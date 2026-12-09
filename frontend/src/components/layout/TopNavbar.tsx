import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Sun,
  Moon,
  Menu,
  Bell,
  LogOut,
  User as UserIcon,
  ChevronDown,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { riskService } from '../../services/riskService';
import { RiskAlert } from '../../types';

interface TopNavbarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleMobile: () => void;
}

export const TopNavbar: React.FC<TopNavbarProps> = ({ collapsed, mobileOpen, onToggleMobile }) => {
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [alerts, setAlerts] = useState<RiskAlert[]>([]);
  const [alertTotal, setAlertTotal] = useState(0);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const notificationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setNotificationOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setProfileOpen(false);
    setNotificationOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!profileOpen && !notificationOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false);
        setNotificationOpen(false);
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [profileOpen, notificationOpen]);

  const loadAlerts = async () => {
    setAlertsLoading(true);
    setAlertsError(null);
    try {
      const response = await riskService.getAlerts({
        status: 'Pending Review',
        sort_by: 'created_at',
        limit: 5,
      });
      setAlerts(response.alerts);
      setAlertTotal(response.total);
    } catch (error) {
      console.error('Failed to load risk alerts:', error);
      setAlertsError('Unable to load current alerts. Please try again.');
    } finally {
      setAlertsLoading(false);
    }
  };

  const toggleNotifications = () => {
    const shouldOpen = !notificationOpen;
    setNotificationOpen(shouldOpen);
    if (shouldOpen) setProfileOpen(false);
    if (shouldOpen) void loadAlerts();
  };

  const goToAlerts = () => {
    setNotificationOpen(false);
    navigate('/risk');
  };

  const getPageTitle = () => {
    const path = location.pathname;
    if (path === '/') return 'Overview';
    if (path.startsWith('/transactions')) return 'Transactions';
    if (path.startsWith('/risk')) return 'Risk monitoring';
    if (path.startsWith('/assistant')) return 'AI Financial Assistant';
    if (path.startsWith('/documents')) return 'Document library';
    if (path.startsWith('/investigations')) return 'Investigations';
    if (path.startsWith('/reports')) return 'Reports';
    if (path.startsWith('/audit')) return 'Security & Audit Trail';
    if (path.startsWith('/settings')) return 'Settings';
    return 'Risk intelligence';
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <header
      className={`fixed top-0 right-0 z-20 h-16 bg-fintech-card border-b border-fintech-border transition-[left] duration-200 ${
        collapsed ? 'left-0 md:left-16' : 'left-0 md:left-64'
      }`}
    >
      <div className="h-full px-4 md:px-6 flex items-center justify-between">
        {/* Left: Mobile Toggle & Page Title / Breadcrumbs */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleMobile}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation"
            className="md:hidden p-2 rounded-lg text-fintech-muted hover:text-fintech-text hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div>
            <h1 className="text-sm md:text-base font-semibold text-fintech-text tracking-tight">
              {getPageTitle()}
            </h1>
            <p className="hidden md:block text-[11px] text-fintech-muted font-medium">
              FinRisk AI <span className="mx-1.5 text-fintech-border">/</span> Risk &amp; compliance workspace
            </p>
          </div>
        </div>

        {/* Right Actions: Theme Toggle, Risk Alerts, and User Menu */}
        <div className="flex items-center gap-2 md:gap-3">
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg text-fintech-muted hover:text-fintech-text hover:bg-slate-100 dark:hover:bg-slate-800 border border-fintech-border transition-colors"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>

          <div className="relative" ref={notificationRef}>
            <button
              type="button"
              onClick={toggleNotifications}
              aria-label="View pending risk alerts"
              aria-expanded={notificationOpen}
              aria-controls="risk-alerts-menu"
              className="relative rounded-lg border border-fintech-border p-2 text-fintech-muted transition-colors hover:bg-slate-100 hover:text-fintech-text dark:hover:bg-slate-800"
            >
              <Bell className="h-4 w-4" />
              {alertTotal > 0 && (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-fintech-danger px-1 text-[9px] font-semibold leading-4 text-white">
                  {alertTotal > 99 ? '99+' : alertTotal}
                </span>
              )}
            </button>
            {notificationOpen && (
              <div
                id="risk-alerts-menu"
                className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-fintech-border bg-fintech-card py-2 shadow-fintech-lg"
              >
                <div className="flex items-center justify-between border-b border-fintech-border px-4 py-2">
                  <span className="text-xs font-semibold text-fintech-text">Pending risk alerts</span>
                  {!alertsLoading && !alertsError && (
                    <span className="text-[10px] font-medium text-fintech-muted">{alertTotal} total</span>
                  )}
                </div>
                <div className="max-h-72 overflow-y-auto p-2">
                  {alertsLoading ? (
                    <p className="px-2 py-4 text-center text-xs text-fintech-muted">Loading alerts...</p>
                  ) : alertsError ? (
                    <div className="px-2 py-3 text-center">
                      <p role="alert" className="text-xs text-fintech-danger">{alertsError}</p>
                      <button
                        type="button"
                        onClick={() => void loadAlerts()}
                        className="mt-2 text-xs font-semibold text-fintech-accent hover:underline"
                      >
                        Retry
                      </button>
                    </div>
                  ) : alerts.length === 0 ? (
                    <p className="px-2 py-4 text-center text-xs text-fintech-muted">No pending risk alerts.</p>
                  ) : (
                    alerts.map((alert) => (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={goToAlerts}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-fintech-danger" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-fintech-text">
                            {alert.risk_category} risk alert
                          </span>
                          <span className="block truncate font-mono text-[10px] text-fintech-muted">
                            Transaction {alert.transaction_id}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-fintech-muted">
                          {alert.risk_score}
                        </span>
                      </button>
                    ))
                  )}
                </div>
                <div className="border-t border-fintech-border px-3 pt-2">
                  <button
                    type="button"
                    onClick={goToAlerts}
                    className="w-full rounded-lg px-2 py-1.5 text-xs font-semibold text-fintech-accent transition-colors hover:bg-fintech-accent/10"
                  >
                    View risk monitoring
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => {
                setProfileOpen(!profileOpen);
                setNotificationOpen(false);
              }}
              aria-expanded={profileOpen}
              aria-controls="account-menu"
              aria-label="Open account menu"
              className="flex items-center gap-2 p-1.5 md:px-3 md:py-1.5 rounded-lg border border-fintech-border hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
            >
              <div className="w-6 h-6 rounded-lg bg-fintech-accent text-white flex items-center justify-center text-xs font-bold">
                {user?.full_name ? user.full_name[0].toUpperCase() : 'U'}
              </div>
              <span className="hidden md:inline-block text-xs font-semibold text-fintech-text max-w-[100px] truncate">
                {user?.full_name?.split(' ')[0] || 'Account'}
              </span>
              <ChevronDown className="hidden md:inline-block w-3.5 h-3.5 text-fintech-muted" />
            </button>

            {profileOpen && (
              <div id="account-menu" className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-fintech-card border border-fintech-border rounded-xl shadow-fintech-lg py-1.5 z-50">
                <div className="px-4 py-2.5 border-b border-fintech-border">
                  <p className="text-xs font-bold text-fintech-text truncate">{user?.full_name}</p>
                  <p className="text-[11px] text-fintech-muted truncate">{user?.email}</p>
                  <div className="mt-1.5">
                    <span className="inline-block px-2 py-0.5 text-[10px] font-semibold rounded bg-fintech-accent/10 text-fintech-accent capitalize">
                      {user?.role === 'admin' ? 'Administrator' : 'Standard User'}
                    </span>
                  </div>
                </div>

                <div className="py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-fintech-text hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-fintech-muted" />
                    Account Settings
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
