import React, { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  User as UserIcon,
  Shield,
  Sliders,
  Moon,
  Sun,
  Cpu,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { riskService } from '../services/riskService';
import { RiskRule } from '../types';
import { Badge } from '../components/common/Badge';
import { authService } from '../services/authService';
import { User } from '../types';

export const SettingsPage: React.FC = () => {
  const { user, isAdmin, updateUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [rules, setRules] = useState<RiskRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [rulesError, setRulesError] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [usersError, setUsersError] = useState('');
  const [usersLoading, setUsersLoading] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [ruleToast, setRuleToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [newVendor, setNewVendor] = useState('');
  const [newBeneficiary, setNewBeneficiary] = useState('');
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, { weight: number; is_enabled: boolean; threshold?: number }>>({});

  useEffect(() => {
    const fetchRules = async () => {
      try {
        setLoadingRules(true);
        const data = await riskService.getRules();
        setRules(data);
        const drafts: Record<string, { weight: number; is_enabled: boolean; threshold?: number }> = {};
        for (const r of data) {
          drafts[r.rule_id] = {
            weight: r.weight,
            is_enabled: r.is_enabled,
            threshold: r.rule_id === 'RULE-HIGH-AMOUNT' ? Number(r.parameters?.high_amount_threshold ?? 50000) : undefined,
          };
        }
        setRuleDrafts(drafts);
      } catch (err) {
        console.error('Failed to load rules:', err);
        const detail = isAxiosError(err) ? err.response?.data?.detail : undefined;
        setRulesError(typeof detail === 'string'
          ? detail
          : 'Risk rule configuration could not be loaded. Please try again later.');
      } finally {
        setLoadingRules(false);
      }
    };
    fetchRules();
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const fetchUsers = async () => {
      try {
        setUsersLoading(true);
        setUsersError('');
        setUsers(await authService.getUsers());
      } catch (error) {
        console.error('Failed to load user roles:', error);
        const detail = isAxiosError(error) ? error.response?.data?.detail : undefined;
        setUsersError(typeof detail === 'string' ? detail : 'User accounts could not be loaded.');
      } finally {
        setUsersLoading(false);
      }
    };
    void fetchUsers();
  }, [isAdmin]);

  const handleRoleChange = async (target: User, role: User['role']) => {
    if (target.role === role) return;
    try {
      setUpdatingUserId(target.id);
      setUsersError('');
      const updated = await authService.updateUserRole(target.id, role);
      setUsers((current) => current.map((item) => item.id === updated.id ? updated : item));
      if (user?.id === updated.id) updateUser(updated);
    } catch (error) {
      console.error(`Failed to update role for ${target.id}:`, error);
      const detail = isAxiosError(error) ? error.response?.data?.detail : undefined;
      setUsersError(typeof detail === 'string' ? detail : 'The user role could not be updated.');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const vendorRule = rules.find((r) => r.rule_id === 'RULE-HIGH-RISK-VENDOR');
  const watchlistVendors: string[] = Array.isArray(vendorRule?.parameters?.watchlist_vendors)
    ? vendorRule.parameters.watchlist_vendors
    : [];
  const watchlistBeneficiaries: string[] = Array.isArray(vendorRule?.parameters?.watchlist_beneficiaries)
    ? vendorRule.parameters.watchlist_beneficiaries
    : [];

  const updateWatchlistRule = async (nextVendors: string[], nextBeneficiaries: string[]) => {
    if (!vendorRule || !isAdmin) return;
    try {
      setSavingRuleId('RULE-HIGH-RISK-VENDOR');
      setRuleToast(null);
      const updated = await riskService.updateRule('RULE-HIGH-RISK-VENDOR', {
        parameters: {
          ...vendorRule.parameters,
          watchlist_vendors: nextVendors,
          watchlist_beneficiaries: nextBeneficiaries,
        },
      });
      setRules((current) => current.map((item) => (item.rule_id === updated.rule_id ? updated : item)));
      setRuleToast({ type: 'success', text: 'High-Risk Vendor watchlist updated in live backend rules.' });
    } catch (error) {
      const detail = isAxiosError(error) ? error.response?.data?.detail : undefined;
      setRuleToast({ type: 'error', text: typeof detail === 'string' ? detail : 'Could not update watchlist.' });
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleAddWatchlistVendor = () => {
    const trimmed = newVendor.trim();
    if (!trimmed) return;
    if (watchlistVendors.some((v) => v.toLowerCase() === trimmed.toLowerCase())) {
      setNewVendor('');
      return;
    }
    setNewVendor('');
    void updateWatchlistRule([...watchlistVendors, trimmed], watchlistBeneficiaries);
  };

  const handleAddWatchlistBeneficiary = () => {
    const trimmed = newBeneficiary.trim();
    if (!trimmed) return;
    if (watchlistBeneficiaries.some((b) => b.toLowerCase() === trimmed.toLowerCase())) {
      setNewBeneficiary('');
      return;
    }
    setNewBeneficiary('');
    void updateWatchlistRule(watchlistVendors, [...watchlistBeneficiaries, trimmed]);
  };

  const handleSaveRule = async (rule: RiskRule) => {
    if (!isAdmin) return;
    const draft = ruleDrafts[rule.rule_id];
    if (!draft) return;
    try {
      setSavingRuleId(rule.rule_id);
      setRuleToast(null);
      const nextParams =
        rule.rule_id === 'RULE-HIGH-AMOUNT' && draft.threshold !== undefined
          ? { ...rule.parameters, high_amount_threshold: draft.threshold }
          : undefined;
      const updated = await riskService.updateRule(rule.rule_id, {
        weight: draft.weight,
        is_enabled: draft.is_enabled,
        ...(nextParams ? { parameters: nextParams } : {}),
      });
      setRules((current) => current.map((item) => (item.rule_id === updated.rule_id ? updated : item)));
      setRuleToast({ type: 'success', text: `Saved live rule configuration for ${updated.name}.` });
    } catch (error) {
      const detail = isAxiosError(error) ? error.response?.data?.detail : undefined;
      setRuleToast({ type: 'error', text: typeof detail === 'string' ? detail : 'Could not save rule configuration.' });
    } finally {
      setSavingRuleId(null);
    }
  };

  return (
    <div className="page-content space-y-6">
      {/* Header */}
      <div className="pb-2 border-b border-fintech-border">
        <h2 className="text-xl font-bold tracking-tight text-fintech-text">
          System & Account Settings
        </h2>
        <p className="text-xs text-fintech-muted mt-0.5">
          User profiles, interface preferences, deterministic rule thresholds and Gemini API configuration
        </p>
      </div>

      {/* Profile Card */}
      <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-fintech-border">
          <UserIcon className="w-4 h-4 text-fintech-accent" />
          <h3 className="text-sm font-bold text-fintech-text">Analyst Identity & Roles</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <span className="text-fintech-muted font-medium">Full Name</span>
            <p className="text-sm font-bold text-fintech-text mt-0.5">{user?.full_name}</p>
          </div>
          <div>
            <span className="text-fintech-muted font-medium">Corporate Email</span>
            <p className="text-sm font-bold text-fintech-text mt-0.5">{user?.email}</p>
          </div>
          <div>
            <span className="text-fintech-muted font-medium">Privilege Authorization</span>
            <div className="mt-1">
              <Badge variant={isAdmin ? 'high' : user?.role === 'read_only_auditor' ? 'neutral' : 'info'}>
                {user?.role === 'admin'
                  ? 'System Administrator'
                  : user?.role === 'read_only_auditor'
                    ? 'Read-only Auditor'
                    : 'Risk Analyst'}
              </Badge>
            </div>
          </div>
          <div>
            <span className="text-fintech-muted font-medium">Account Identifier</span>
            <p className="font-mono text-fintech-muted mt-0.5">{user?.id}</p>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-fintech-border">
            <Shield className="w-4 h-4 text-fintech-accent" />
            <h3 className="text-sm font-bold text-fintech-text">User access roles</h3>
          </div>
          <p className="text-xs text-fintech-muted">
            New registrations are analysts. Only administrators can assign access roles; the last administrator cannot be demoted.
          </p>
          {usersError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{usersError}</p>}
          {usersLoading ? (
            <p role="status" className="text-xs text-fintech-muted">Loading user accounts…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead className="border-b border-fintech-border text-fintech-muted">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">User</th>
                    <th className="py-2 pr-3 font-semibold">Email</th>
                    <th className="py-2 font-semibold">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-fintech-border">
                  {users.map((account) => (
                    <tr key={account.id}>
                      <td className="py-2 pr-3 text-fintech-text">{account.full_name}</td>
                      <td className="py-2 pr-3 text-fintech-muted">{account.email}</td>
                      <td className="py-2">
                        <select
                          aria-label={`Role for ${account.email}`}
                          value={account.role}
                          disabled={updatingUserId === account.id}
                          onChange={(event) => void handleRoleChange(account, event.target.value as User['role'])}
                          className="rounded-lg border border-fintech-border bg-fintech-bg px-2 py-1.5 text-fintech-text disabled:opacity-50"
                        >
                          <option value="admin">Administrator</option>
                          <option value="risk_analyst">Risk Analyst</option>
                          <option value="read_only_auditor">Read-only Auditor</option>
                          {account.role === 'user' && <option value="user">Legacy Analyst</option>}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Appearance Settings */}
      <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-fintech-border">
          {theme === 'dark' ? <Moon className="w-4 h-4 text-amber-400" /> : <Sun className="w-4 h-4 text-slate-600" />}
          <h3 className="text-sm font-bold text-fintech-text">Interface Theme Preference</h3>
        </div>

        <div className="flex items-center justify-between text-xs">
          <div>
            <p className="font-semibold text-fintech-text">Theme Mode</p>
            <p className="text-fintech-muted mt-0.5">
              Currently active: <b className="capitalize text-fintech-text">{theme} Mode</b>. Persisted in localStorage.
            </p>
          </div>
          <button
            onClick={toggleTheme}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-fintech-border text-xs font-semibold text-fintech-text hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-xs"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                Switch to Light
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-600" />
                Switch to Dark
              </>
            )}
          </button>
        </div>
      </div>

      {/* AI & RAG Configuration Info */}
      <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-fintech-border">
          <Cpu className="w-4 h-4 text-fintech-accent" />
          <h3 className="text-sm font-bold text-fintech-text">RAG Architecture & Gemini Configuration</h3>
        </div>

        <div className="space-y-3 text-xs leading-relaxed text-fintech-muted">
          <p>
            <b className="text-fintech-text">Generative LLM Engine:</b> Powered by Google Gemini API. Set your API key in <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-fintech-text">backend/.env</code> as <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-fintech-text">GEMINI_API_KEY</code>.
          </p>
          <p>
            <b className="text-fintech-text">Vector Embedding Engine:</b> Local dense representations computed using <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-fintech-text">sentence-transformers/all-MiniLM-L6-v2</code> (384 dimensions).
          </p>
          <p>
            <b className="text-fintech-text">Vector Similarity Store:</b> Normalized Inner Product (Cosine Similarity) index managed by Facebook AI Similarity Search (<code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-fintech-text">FAISS</code>), persisted per user in <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-fintech-text">backend/storage/faiss_indexes/</code>.
          </p>
        </div>
      </div>

      {/* High-Risk Vendor & Beneficiary Watchlist Editor */}
      <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-fintech-border">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            <div>
              <h3 className="text-sm font-bold text-fintech-text">High-Risk Vendor &amp; Beneficiary Watchlist</h3>
              <p className="text-[11px] text-fintech-muted">
                Matches against <code className="font-mono text-fintech-text">RULE-HIGH-RISK-VENDOR</code> and triggers the High-Risk Vendor badge.
              </p>
            </div>
          </div>
          <Badge variant={isAdmin ? 'high' : 'neutral'} size="sm">
            {isAdmin ? 'Admin Editable' : 'Read-Only'}
          </Badge>
        </div>

        {ruleToast && (
          <div
            role={ruleToast.type === 'error' ? 'alert' : 'status'}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${
              ruleToast.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            {ruleToast.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
            <span>{ruleToast.text}</span>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3.5 space-y-3">
            <p className="text-xs font-semibold text-fintech-text">Watchlisted Merchants / Vendors ({watchlistVendors.length})</p>
            {isAdmin && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newVendor}
                  onChange={(e) => setNewVendor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWatchlistVendor();
                    }
                  }}
                  placeholder="Add vendor/merchant name..."
                  aria-label="Add watchlisted merchant"
                  className="flex-1 rounded-lg border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs text-fintech-text"
                />
                <button
                  type="button"
                  onClick={handleAddWatchlistVendor}
                  disabled={!newVendor.trim() || savingRuleId === 'RULE-HIGH-RISK-VENDOR'}
                  className="inline-flex items-center gap-1 rounded-lg bg-fintech-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {watchlistVendors.length ? watchlistVendors.map((vendor) => (
                <span key={vendor} className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  {vendor}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void updateWatchlistRule(watchlistVendors.filter((v) => v !== vendor), watchlistBeneficiaries)}
                      disabled={savingRuleId === 'RULE-HIGH-RISK-VENDOR'}
                      aria-label={`Remove ${vendor} from watchlist`}
                      className="text-rose-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </span>
              )) : <p className="text-[11px] text-fintech-muted">No watchlisted vendors configured.</p>}
            </div>
          </div>

          <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3.5 space-y-3">
            <p className="text-xs font-semibold text-fintech-text">Watchlisted Beneficiary IDs ({watchlistBeneficiaries.length})</p>
            {isAdmin && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newBeneficiary}
                  onChange={(e) => setNewBeneficiary(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWatchlistBeneficiary();
                    }
                  }}
                  placeholder="Add beneficiary ID (e.g. BEN-999)..."
                  aria-label="Add watchlisted beneficiary ID"
                  className="flex-1 rounded-lg border border-fintech-border bg-fintech-card px-2.5 py-1.5 font-mono text-xs text-fintech-text"
                />
                <button
                  type="button"
                  onClick={handleAddWatchlistBeneficiary}
                  disabled={!newBeneficiary.trim() || savingRuleId === 'RULE-HIGH-RISK-VENDOR'}
                  className="inline-flex items-center gap-1 rounded-lg bg-fintech-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {watchlistBeneficiaries.length ? watchlistBeneficiaries.map((ben) => (
                <span key={ben} className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  {ben}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void updateWatchlistRule(watchlistVendors, watchlistBeneficiaries.filter((b) => b !== ben))}
                      disabled={savingRuleId === 'RULE-HIGH-RISK-VENDOR'}
                      aria-label={`Remove ${ben} from watchlist`}
                      className="text-rose-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </span>
              )) : <p className="text-[11px] text-fintech-muted">No watchlisted beneficiary IDs configured.</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Rule Engine Active Parameters Summary */}
      <div className="bg-fintech-card border border-fintech-border rounded-xl p-5 shadow-fintech-sm space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-fintech-border">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-fintech-accent" />
            <h3 className="text-sm font-bold text-fintech-text">Deterministic Risk Rules ({rules.length})</h3>
          </div>
          <Badge variant="neutral">{isAdmin ? 'Admin Live Editing' : 'Configurable'}</Badge>
        </div>

        <div className="divide-y divide-fintech-border text-xs">
          {rulesError && (
            <p role="alert" className="py-3 text-sm text-rose-700 dark:text-rose-300">
              {rulesError}
            </p>
          )}
          {loadingRules && (
            <p role="status" className="py-3 text-fintech-muted">Loading risk rules…</p>
          )}
          {!loadingRules && !rulesError && rules.length === 0 && (
            <p className="py-3 text-fintech-muted">No risk rules are configured.</p>
          )}
          {rules.map((rule) => {
            const draft = ruleDrafts[rule.rule_id] || { weight: rule.weight, is_enabled: rule.is_enabled };
            const isSavingThis = savingRuleId === rule.rule_id;
            return (
              <div key={rule.rule_id} className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-fintech-text">{rule.name}</span>
                    <span className="font-mono text-[10px] text-fintech-muted">{rule.rule_id}</span>
                  </div>
                  <p className="text-[11px] text-fintech-muted mt-0.5">{rule.description}</p>
                  {rule.parameters && Object.keys(rule.parameters).length > 0 && (
                    <span className="text-[10px] font-mono text-fintech-accent mt-1 block break-all">
                      {JSON.stringify(rule.parameters)}
                    </span>
                  )}
                </div>
                {isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {rule.rule_id === 'RULE-HIGH-AMOUNT' && (
                      <label className="flex items-center gap-1 text-[10px] text-fintech-muted">
                        INR ≥
                        <input
                          type="number"
                          min={1000}
                          step={1000}
                          value={draft.threshold ?? 50000}
                          onChange={(e) => setRuleDrafts((prev) => ({
                            ...prev,
                            [rule.rule_id]: { ...draft, threshold: Number(e.target.value) },
                          }))}
                          className="w-24 rounded-md border border-fintech-border bg-fintech-bg px-2 py-1 font-mono text-xs text-fintech-text"
                        />
                      </label>
                    )}
                    <label className="flex items-center gap-1 text-[10px] text-fintech-muted">
                      Pts
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={draft.weight}
                        onChange={(e) => setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.rule_id]: { ...draft, weight: Number(e.target.value) },
                        }))}
                        className="w-16 rounded-md border border-fintech-border bg-fintech-bg px-2 py-1 font-mono text-xs text-fintech-text"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-fintech-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.is_enabled}
                        onChange={(e) => setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.rule_id]: { ...draft, is_enabled: e.target.checked },
                        }))}
                      />
                      Active
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleSaveRule(rule)}
                      disabled={isSavingThis}
                      className="inline-flex items-center gap-1 rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-1.5 text-[11px] font-semibold text-fintech-text hover:border-fintech-accent hover:text-fintech-accent disabled:opacity-50"
                    >
                      {isSavingThis ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400">+{rule.weight} pts</span>
                    <Badge variant={rule.is_enabled ? 'low' : 'neutral'} size="sm">
                      {rule.is_enabled ? 'Active' : 'Disabled'}
                    </Badge>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
