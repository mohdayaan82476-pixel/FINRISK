import React, { FormEvent, useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FileSearch,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
} from 'recharts';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { dashboardService } from '../services/dashboardService';
import { investigationService } from '../services/investigationService';
import { riskService } from '../services/riskService';
import { getRiskReasonTags, reasonTagClasses } from '../utils/riskReasons';
import { AccountInvestigationAnalysis, DashboardCharts, DashboardSummary, RiskAlert, RiskRule } from '../types';

type RiskCategoryFilter = 'all' | 'High' | 'Medium' | 'Low';
type AlertStatus = RiskAlert['status'];

const pageSize = 20;
const riskColors: Record<string, string> = {
  Low: '#10B981',
  Medium: '#F59E0B',
  High: '#F43F5E',
};

const readErrorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    const data = error.response?.data;
    if (
      typeof data === 'object' &&
      data !== null &&
      'detail' in data &&
      typeof data.detail === 'string'
    ) {
      return data.detail;
    }
    if (!error.response) {
      return 'Could not reach the FinRisk service. Check the backend connection and try again.';
    }
  }
  return fallback;
};

const getAllAlerts = async (): Promise<RiskAlert[]> => {
  const alerts: RiskAlert[] = [];
  let skip = 0;
  let total = 0;

  do {
    const response = await riskService.getAlerts({ limit: 200, skip, sort_by: 'created_at' });
    total = response.total;
    if (response.alerts.length === 0) {
      if (skip < total) throw new Error('The risk service returned an incomplete alert page.');
      break;
    }
    alerts.push(...response.alerts);
    skip += response.alerts.length;
  } while (skip < total);

  return alerts;
};

const formatCurrency = (value: number, currency = 'INR'): string => {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }
};

const formatDateTime = (value: string): string => {
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(parsed)) return value || 'Time unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
};

const labelForStatus = (status: AlertStatus): string =>
  status === 'Under Investigation' ? 'Under Review' : status;

const statusVariant = (status: AlertStatus): 'success' | 'warning' | 'danger' | 'neutral' => {
  if (status === 'Resolved') return 'success';
  if (status === 'Under Investigation') return 'warning';
  if (status === 'Dismissed') return 'neutral';
  return 'danger';
};

export const RiskMonitoringPage: React.FC = () => {
  const { isAdmin, isAnalyst } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState<RiskAlert[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [loading, setLoading] = useState(true);
  const [alertsError, setAlertsError] = useState('');
  const [overviewError, setOverviewError] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<RiskCategoryFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AlertStatus>('all');
  const [page, setPage] = useState(1);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [updatingAlertId, setUpdatingAlertId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [feedbackTransactionId, setFeedbackTransactionId] = useState('');

  const [selectedAlert, setSelectedAlert] = useState<RiskAlert | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [investigationAlert, setInvestigationAlert] = useState<RiskAlert | null>(null);
  const [investigationNotes, setInvestigationNotes] = useState('');
  const [investigationLoading, setInvestigationLoading] = useState(false);
  const [accountAnalysis, setAccountAnalysis] = useState<AccountInvestigationAnalysis | null>(null);
  const [accountAnalysisLoading, setAccountAnalysisLoading] = useState(false);
  const [accountCaseLoading, setAccountCaseLoading] = useState(false);
  const [accountTransactionSelection, setAccountTransactionSelection] = useState<string[]>([]);
  const [accountAlertSelection, setAccountAlertSelection] = useState<string[]>([]);
  const [accountCaseNotes, setAccountCaseNotes] = useState('');

  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState('');
  const [rules, setRules] = useState<RiskRule[]>([]);
  const [editingRule, setEditingRule] = useState<RiskRule | null>(null);

  const isDark = theme === 'dark';
  const tooltipStyle = {
    backgroundColor: isDark ? '#1F2937' : '#FFFFFF',
    border: `1px solid ${isDark ? '#334155' : '#E2E8F0'}`,
    borderRadius: '8px',
    color: isDark ? '#F1F5F9' : '#172033',
    fontSize: '12px',
  };

  const loadWorkspace = async () => {
    setLoading(true);
    setAlertsError('');
    setOverviewError('');

    const [alertResult, summaryResult, chartResult] = await Promise.allSettled([
      getAllAlerts(),
      dashboardService.getSummary(),
      dashboardService.getCharts(),
    ]);

    if (alertResult.status === 'fulfilled') {
      setAlerts(alertResult.value);
    } else {
      console.error('Failed to load risk alerts:', alertResult.reason);
      setAlertsError(readErrorMessage(alertResult.reason, 'Risk alerts could not be loaded. Please retry.'));
    }

    if (summaryResult.status === 'fulfilled') {
      setSummary(summaryResult.value);
    } else {
      console.error('Failed to load risk summary:', summaryResult.reason);
      setOverviewError(readErrorMessage(summaryResult.reason, 'Risk summary is unavailable.'));
    }

    if (chartResult.status === 'fulfilled') {
      setCharts(chartResult.value);
    } else {
      console.error('Failed to load risk distribution chart:', chartResult.reason);
      const chartError = readErrorMessage(chartResult.reason, 'Risk distribution is unavailable.');
      setOverviewError((current) => current ? `${current} ${chartError}` : chartError);
    }

    setLoading(false);
  };

  const loadRules = async () => {
    setRulesLoading(true);
    setRulesError('');
    try {
      setRules(await riskService.getRules());
    } catch (error) {
      console.error('Failed to load risk rules:', error);
      setRulesError(readErrorMessage(error, 'Risk rules could not be loaded.'));
    } finally {
      setRulesLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
  }, []);

  const filteredAlerts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return alerts.filter((alert) => {
      const categoryMatches = categoryFilter === 'all' || alert.risk_category === categoryFilter;
      const statusMatches = statusFilter === 'all' || alert.status === statusFilter;
      const searchMatches =
        !query ||
        [
          alert.transaction_id,
          alert.account_id,
          alert.alert_id,
          alert.explanation,
          ...alert.triggered_rules.map((rule) => rule.rule_name),
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query);
      return categoryMatches && statusMatches && searchMatches;
    });
  }, [alerts, categoryFilter, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [categoryFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredAlerts.length / pageSize));
  const visibleAlerts = filteredAlerts.slice((page - 1) * pageSize, page * pageSize);
  const highRiskCount = alerts.filter((alert) => alert.risk_category === 'High').length;
  const mediumRiskCount = alerts.filter((alert) => alert.risk_category === 'Medium').length;
  const openReviewCount = alerts.filter(
    (alert) => alert.status === 'Pending Review' || alert.status === 'Under Investigation',
  ).length;
  const chartHasData = Boolean(charts?.risk_distribution.some((item) => item.value > 0));

  const handleRunAnalysis = async () => {
    try {
      setAnalysisLoading(true);
      setFeedback(null);
      setFeedbackTransactionId('');
      const result = await riskService.analyzeRisk();
      await loadWorkspace();
      setFeedback({
        type: 'success',
        message: `Deterministic analysis completed. ${result.total_analyzed.toLocaleString()} transactions evaluated; ${result.new_alerts.toLocaleString()} new alerts created.`,
      });
    } catch (error) {
      console.error('Failed to run risk analysis:', error);
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Risk analysis failed. Please try again.') });
    } finally {
      setAnalysisLoading(false);
    }
  };

  const handleStatusChange = async (alertId: string, newStatus: AlertStatus) => {
    const previousAlert = alerts.find((alert) => alert.alert_id === alertId);
    if (!previousAlert || previousAlert.status === newStatus) return;

    try {
      setUpdatingAlertId(alertId);
      setFeedback(null);
      const updatedAlert = await riskService.updateAlertStatus(alertId, newStatus);
      setAlerts((current) =>
        current.map((alert) => (alert.alert_id === alertId ? updatedAlert : alert)),
      );
      setSelectedAlert((current) =>
        current?.alert_id === alertId
          ? {
              ...current,
              ...updatedAlert,
              transaction_details: updatedAlert.transaction_details || current.transaction_details,
            }
          : current,
      );
      setFeedback({
        type: 'success',
        message: `Alert ${alertId} marked ${labelForStatus(updatedAlert.status).toLowerCase()}.`,
      });
      setFeedbackTransactionId('');
    } catch (error) {
      console.error('Failed to update alert status:', error);
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Alert status could not be updated.') });
    } finally {
      setUpdatingAlertId(null);
    }
  };

  const handleViewAlert = async (alert: RiskAlert) => {
    setSelectedAlert(alert);
    setDetailLoading(true);
    setDetailError('');
    try {
      setSelectedAlert(await riskService.getAlertById(alert.alert_id));
    } catch (error) {
      console.error(`Failed to load details for alert ${alert.alert_id}:`, error);
      setDetailError(readErrorMessage(error, 'Full alert details could not be loaded. The available alert data is shown.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const openInvestigationForm = (alert: RiskAlert) => {
    setSelectedAlert(null);
    setInvestigationAlert(alert);
    setInvestigationNotes('');
  };

  const handleCreateInvestigation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!investigationAlert || !investigationNotes.trim()) return;

    try {
      setInvestigationLoading(true);
      const created = await investigationService.createInvestigation({
        transaction_id: investigationAlert.transaction_id,
        account_id: investigationAlert.account_id,
        alert_id: investigationAlert.alert_id,
        status: 'Under Investigation',
        notes: investigationNotes.trim(),
      });
      setAlerts((current) =>
        current.map((alert) =>
          alert.alert_id === investigationAlert.alert_id
            ? { ...alert, status: 'Under Investigation' }
            : alert,
        ),
      );
      setFeedback({
        type: 'success',
        message: `Investigation ${created.investigation_id} created for alert ${investigationAlert.alert_id}.`,
      });
      setFeedbackTransactionId(investigationAlert.transaction_id);
      setInvestigationAlert(null);
      setInvestigationNotes('');
      navigate(`/investigations/${encodeURIComponent(created.investigation_id)}`);
      try {
        setSummary(await dashboardService.getSummary());
      } catch (error) {
        console.error('Investigation was created, but the risk summary could not be refreshed:', error);
        setOverviewError(readErrorMessage(error, 'Investigation created; risk summary refresh failed.'));
      }
    } catch (error) {
      console.error('Failed to create investigation:', error);
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Investigation could not be created.') });
      setFeedbackTransactionId('');
    } finally {
      setInvestigationLoading(false);
    }
  };

  const openAccountInvestigation = async (alert: RiskAlert) => {
    setAccountAnalysisLoading(true);
    setDetailError('');
    try {
      const analysis = await investigationService.getAccountAnalysis(alert.account_id);
      setAccountAnalysis(analysis);
      setAccountTransactionSelection(analysis.related_transaction_ids);
      setAccountAlertSelection(analysis.related_alert_ids);
      setAccountCaseNotes(`Account-level review initiated from alert ${alert.alert_id}. Review the attached account behaviour and related transactions.`);
      setSelectedAlert(null);
    } catch (error) {
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Account activity could not be loaded for investigation.') });
    } finally {
      setAccountAnalysisLoading(false);
    }
  };

  const handleCreateAccountInvestigation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accountAnalysis || !accountTransactionSelection.length || !accountCaseNotes.trim()) return;
    setAccountCaseLoading(true);
    try {
      const created = await investigationService.createInvestigation({
        investigation_type: 'Account', account_id: accountAnalysis.account_id,
        transaction_ids: accountTransactionSelection, alert_ids: accountAlertSelection,
        status: 'Under Review', notes: accountCaseNotes.trim(),
        title: `Account review: ${accountAnalysis.account_id}`,
        description: accountAnalysis.account_risk_summary,
      });
      setAccountAnalysis(null);
      setFeedback({ type: 'success', message: `Account investigation ${created.investigation_id} created.` });
      await loadWorkspace();
      navigate(`/investigations/${encodeURIComponent(created.investigation_id)}`);
    } catch (error) {
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Account investigation could not be created.') });
    } finally {
      setAccountCaseLoading(false);
    }
  };

  const handleLoadRules = () => {
    setRulesModalOpen(true);
    if (!rules.length) void loadRules();
  };

  const handleSaveRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingRule) return;

    try {
      await riskService.updateRule(editingRule.rule_id, {
        weight: editingRule.weight,
        is_enabled: editingRule.is_enabled,
        parameters: editingRule.parameters,
      });
      setFeedback({ type: 'success', message: `Rule '${editingRule.name}' updated. Re-running analysis with the new configuration.` });
      setEditingRule(null);
      await loadRules();
      await handleRunAnalysis();
    } catch (error) {
      console.error('Failed to update risk rule:', error);
      setFeedback({ type: 'error', message: readErrorMessage(error, 'Risk rule could not be updated.') });
    }
  };

  const scoreColor = (category: RiskAlert['risk_category']) =>
    category === 'High' ? '#DC2626' : category === 'Medium' ? '#D97706' : '#16A34A';

  return (
    <div className="page-content space-y-6">
      <section className="flex flex-col gap-4 border-b border-fintech-border pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-fintech-accent">
            <ShieldAlert className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">Risk &amp; compliance</span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-fintech-text">Risk Monitoring</h2>
          <p className="mt-1 max-w-2xl text-xs text-fintech-muted">
            Review deterministic rule-engine indicators, transaction evidence, and investigation status.
            Risk alerts are indicators for review, not findings of fraud.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleLoadRules}
            className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-fintech-accent" />
            Rule Configuration
          </button>
          <button
            type="button"
            onClick={() => void handleRunAnalysis()}
            disabled={!isAnalyst || analysisLoading}
            className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-fintech-accentHover disabled:opacity-50"
          >
            {analysisLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {analysisLoading ? 'Analyzing...' : 'Run Risk Engine'}
          </button>
        </div>
      </section>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-3 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <span className="flex shrink-0 items-center gap-3">
            {feedbackTransactionId && (
              <button
                type="button"
                onClick={() => navigate(`/investigations?tx=${encodeURIComponent(feedbackTransactionId)}`)}
                className="font-semibold underline"
              >
                View investigation
              </button>
            )}
            <button type="button" onClick={() => { setFeedback(null); setFeedbackTransactionId(''); }} aria-label="Dismiss message">
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
      )}

      {alertsError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" />{alertsError}</span>
          <button type="button" onClick={() => void loadWorkspace()} className="font-semibold underline">Retry</button>
        </div>
      )}
      {overviewError && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          <AlertCircle className="h-4 w-4 shrink-0" />Risk overview aggregates could not be loaded. {overviewError}
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { title: 'Total risk alerts', value: alerts.length, icon: ShieldAlert, note: 'Engine-generated records', tone: 'text-fintech-accent' },
          { title: 'High risk', value: highRiskCount, icon: AlertTriangle, note: 'Requires prioritized review', tone: 'text-rose-600 dark:text-rose-400' },
          { title: 'Medium risk', value: mediumRiskCount, icon: Clock3, note: 'Requires review', tone: 'text-amber-600 dark:text-amber-400' },
          { title: 'Low risk transactions', value: summary?.low_risk_count, icon: ShieldCheck, note: 'Backend dashboard aggregate', tone: 'text-emerald-600 dark:text-emerald-400' },
          { title: 'Open review', value: openReviewCount, icon: FileSearch, note: 'Pending or under review', tone: 'text-fintech-accent' },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.title} className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">{card.title}</p>
                <Icon className={`h-4 w-4 ${card.tone}`} />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-fintech-text">
                {loading || card.value === undefined ? '—' : card.value.toLocaleString()}
              </p>
              <p className="mt-1 text-[10px] text-fintech-muted">{card.note}</p>
            </div>
          );
        })}
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-fintech-text">Risk distribution</h3>
            <p className="mt-0.5 text-[10px] text-fintech-muted">Backend dashboard aggregate from analyzed ledger data</p>
          </div>
          {loading && !charts ? (
            <div className="h-60 animate-pulse rounded-lg bg-fintech-cardMuted" />
          ) : chartHasData ? (
            <div className="grid items-center gap-3 sm:grid-cols-[minmax(220px,0.8fr)_1fr]">
              <div className="h-60 min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={charts?.risk_distribution || []}
                      dataKey="value"
                      nameKey="name"
                      innerRadius="58%"
                      outerRadius="82%"
                      paddingAngle={2}
                      stroke="none"
                    >
                      {(charts?.risk_distribution || []).map((entry) => (
                        <Cell key={entry.name} fill={entry.color || riskColors[entry.name] || '#64748B'} />
                      ))}
                    </Pie>
                    <RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [value.toLocaleString(), 'Transactions']} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3">
                {(charts?.risk_distribution || []).map((item) => (
                  <div key={item.name} className="flex items-center justify-between gap-4 rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2.5">
                    <span className="flex items-center gap-2 text-xs text-fintech-text">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color || riskColors[item.name] }} />
                      {item.name} risk
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-fintech-text">{item.value.toLocaleString()}</span>
                  </div>
                ))}
                <p className="text-[10px] leading-relaxed text-fintech-muted">
                  Risk categories and alert scores are supplied by the backend risk engine. The chart summarizes backend classifications; it does not predict or confirm fraud.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex h-60 flex-col items-center justify-center text-center">
              <BarChart3 className="h-8 w-8 text-fintech-muted/60" />
              <p className="mt-3 text-xs font-semibold text-fintech-text">No analyzed transactions yet</p>
              <p className="mt-1 max-w-xs text-[10px] text-fintech-muted">Import ledger data and run the deterministic risk engine to populate this distribution.</p>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-fintech-text">Review queue</h3>
            <p className="mt-0.5 text-[10px] text-fintech-muted">Alerts awaiting analyst action</p>
          </div>
          <div className="space-y-2">
            {loading ? (
              [0, 1, 2].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-fintech-cardMuted" />)
            ) : alerts.filter((alert) => alert.status === 'Pending Review' || alert.status === 'Under Investigation').length > 0 ? (
              alerts
                .filter((alert) => alert.status === 'Pending Review' || alert.status === 'Under Investigation')
                .slice(0, 5)
                .map((alert) => (
                  <button
                    key={alert.alert_id}
                    type="button"
                    onClick={() => void handleViewAlert(alert)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-fintech-border px-3 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-xs font-semibold text-fintech-text">{alert.transaction_id}</span>
                      <span className="mt-0.5 block text-[10px] text-fintech-muted">{alert.risk_category} risk · {labelForStatus(alert.status)}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-fintech-text">{alert.risk_score}/100</span>
                  </button>
                ))
            ) : (
              <div className="flex h-44 flex-col items-center justify-center text-center">
                <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                <p className="mt-2 text-xs font-semibold text-fintech-text">Review queue is clear</p>
                <p className="mt-1 text-[10px] text-fintech-muted">No pending or in-review alerts.</p>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
        <div className="flex flex-col gap-3 border-b border-fintech-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-fintech-text">Risk alerts</h3>
            <p className="mt-0.5 text-[10px] text-fintech-muted">
              {filteredAlerts.length.toLocaleString()} matching alerts · scores and explanations returned by the deterministic rule engine
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fintech-muted" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search alerts..."
                aria-label="Search risk alerts"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-2.5 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
              />
            </label>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as 'all' | AlertStatus)}
              aria-label="Filter by investigation status"
              className="rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-1.5 text-xs text-fintech-text focus:border-fintech-accent focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="Pending Review">Pending review</option>
              <option value="Under Investigation">Under review</option>
              <option value="Resolved">Resolved</option>
              <option value="Dismissed">Dismissed</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-fintech-border px-4 py-3">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">Risk category</span>
          {(['all', 'High', 'Medium', 'Low'] as RiskCategoryFilter[]).map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setCategoryFilter(category)}
              aria-pressed={categoryFilter === category}
              className={`rounded-full border px-3 py-1 text-[10px] font-semibold transition-colors ${
                categoryFilter === category
                  ? 'border-fintech-accent bg-fintech-accent/10 text-fintech-accent'
                  : 'border-fintech-border text-fintech-muted hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {category === 'all' ? 'All risk levels' : `${category} risk`}
            </button>
          ))}
          <span className="ml-auto text-[10px] text-fintech-muted">{alerts.length.toLocaleString()} total alerts</span>
        </div>
        <p className="border-b border-fintech-border px-4 py-2 text-[10px] text-fintech-muted">
          Alerts are created when a configured rule score reaches the engine threshold. A qualifying alert can still be Low category; the distribution above counts every persisted assessment.
        </p>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1280px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-fintech-border bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted dark:bg-slate-800/40">
                <th scope="col" className="px-3 py-3">Transaction / Account</th>
                <th scope="col" className="px-3 py-3">Date and time</th>
                <th scope="col" className="px-3 py-3 text-right">Amount</th>
                <th scope="col" className="px-3 py-3">Risk score</th>
                <th scope="col" className="px-3 py-3">Category</th>
                <th scope="col" className="px-3 py-3">Triggered rules</th>
                <th scope="col" className="px-3 py-3">Reason for flagging</th>
                <th scope="col" className="px-3 py-3">Investigation status</th>
                <th scope="col" className="px-3 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fintech-border">
              {loading ? (
                [0, 1, 2, 3].map((row) => (
                  <tr key={row} className="animate-pulse">
                    <td colSpan={9} className="px-3 py-4"><div className="h-3 rounded bg-fintech-cardMuted" /></td>
                  </tr>
                ))
              ) : visibleAlerts.length > 0 ? (
                visibleAlerts.map((alert) => {
                  const reasonTags = getRiskReasonTags(alert.triggered_rules, alert.explanation);
                  return (
                  <tr key={alert.alert_id} className="align-top transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/25">
                    <td className="px-3 py-3">
                      <p className="font-mono font-semibold text-fintech-text">{alert.transaction_id}</p>
                      <p className="mt-1 font-mono text-[10px] text-fintech-muted">{alert.account_id}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-fintech-muted">{formatDateTime(alert.transaction_date)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-semibold text-fintech-text">{formatCurrency(alert.amount, alert.currency || 'INR')}</td>
                    <td className="min-w-[140px] px-3 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-fintech-text">{alert.risk_score}<span className="font-normal text-fintech-muted">/100</span></span>
                        <span className="text-[9px] text-fintech-muted">Engine score</span>
                      </div>
                      <div
                        role="meter"
                        aria-label={`Risk score ${alert.risk_score} out of 100`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={alert.risk_score}
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-fintech-cardMuted"
                      >
                        <div className="h-full rounded-full" style={{ width: `${alert.risk_score}%`, backgroundColor: scoreColor(alert.risk_category) }} />
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={alert.risk_category.toLowerCase() as 'low' | 'medium' | 'high'} size="sm">
                        {alert.risk_category}
                      </Badge>
                    </td>
                    <td className="max-w-[240px] px-3 py-3">
                      {reasonTags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {reasonTags.map((tag) => (
                            <span
                              key={tag.id}
                              title={tag.title}
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${reasonTagClasses(tag.tone)}`}
                            >
                              {tag.label}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[10px] text-fintech-muted">No rule details</span>
                      )}
                    </td>
                    <td className="max-w-[260px] px-3 py-3">
                      <p className="line-clamp-2 text-[10px] leading-relaxed text-fintech-muted" title={alert.explanation}>{alert.explanation}</p>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1.5">
                        <Badge variant={statusVariant(alert.status)} size="sm">{labelForStatus(alert.status)}</Badge>
                        <select
                          value={alert.status}
                          onChange={(event) => void handleStatusChange(alert.alert_id, event.target.value as AlertStatus)}
                          disabled={!isAnalyst || updatingAlertId === alert.alert_id}
                          aria-label={`Update status for ${alert.transaction_id}`}
                          className="max-w-[150px] rounded-md border border-fintech-border bg-fintech-card px-2 py-1 text-[10px] text-fintech-text disabled:opacity-50"
                        >
                          <option value="Pending Review">Pending review</option>
                          <option value="Under Investigation">Under review</option>
                          <option value="Resolved">Resolved</option>
                          <option value="Dismissed">Dismissed</option>
                        </select>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleViewAlert(alert)}
                        className="inline-flex items-center gap-1 rounded-md border border-fintech-border px-2 py-1.5 text-[10px] font-semibold text-fintech-text transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-3 w-3" /> View details
                      </button>
                    </td>
                  </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="px-4 py-14 text-center">
                    <ShieldCheck className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                    <p className="mt-3 text-sm font-semibold text-fintech-text">
                      {alerts.length === 0 ? 'No risk alerts available' : 'No alerts match these filters'}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-fintech-muted">
                      {alerts.length === 0
                        ? 'Run the deterministic risk engine after transactions are available to review engine-generated indicators.'
                        : 'Adjust the risk category, status, or search terms to see more alerts.'}
                    </p>
                    {alerts.length > 0 && (
                      <button type="button" onClick={() => { setCategoryFilter('all'); setStatusFilter('all'); setSearch(''); }} className="mt-3 text-xs font-semibold text-fintech-accent hover:underline">
                        Clear alert filters
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-fintech-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-fintech-muted">
            Showing {filteredAlerts.length === 0 ? 0 : (page - 1) * pageSize + 1}
            {' '}to {Math.min(page * pageSize, filteredAlerts.length)} of {filteredAlerts.length.toLocaleString()} alerts
          </span>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || loading}
              aria-label="Previous alert page"
              className="rounded-lg border border-fintech-border p-1.5 text-fintech-muted hover:text-fintech-text disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-24 text-center text-xs font-semibold text-fintech-text">Page {page} of {totalPages}</span>
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages || loading}
              aria-label="Next alert page"
              className="rounded-lg border border-fintech-border p-1.5 text-fintech-muted hover:text-fintech-text disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      <Modal
        isOpen={selectedAlert !== null}
        onClose={() => {
          setSelectedAlert(null);
          setDetailError('');
        }}
        title="Risk alert details"
        subtitle={selectedAlert ? `${selectedAlert.alert_id} · ${selectedAlert.transaction_id}` : undefined}
        maxWidth="2xl"
      >
        {selectedAlert && (
          <div className="space-y-5">
            {detailLoading && (
              <div className="flex items-center gap-2 text-xs text-fintech-muted">
                <Loader2 className="h-4 w-4 animate-spin text-fintech-accent" />Loading transaction evidence...
              </div>
            )}
            {detailError && (
              <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                {detailError}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { label: 'Transaction ID', value: selectedAlert.transaction_id, mono: true },
                { label: 'Account ID', value: selectedAlert.account_id, mono: true },
                { label: 'Amount', value: formatCurrency(selectedAlert.amount, selectedAlert.currency || 'INR'), mono: true },
                { label: 'Date and time', value: formatDateTime(selectedAlert.transaction_date), mono: true },
                { label: 'Risk category', value: `${selectedAlert.risk_category} risk`, mono: false },
                { label: 'Investigation status', value: labelForStatus(selectedAlert.status), mono: false },
              ].map(({ label, value, mono }) => (
                <div key={label} className="rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2.5">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-fintech-muted">{label}</p>
                  <p className={`mt-1 break-words text-xs font-semibold text-fintech-text ${mono ? 'font-mono' : ''}`}>{value}</p>
                </div>
              ))}
            </div>

            <section className="rounded-xl border border-fintech-border p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">Deterministic risk score</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-fintech-text">{selectedAlert.risk_score}<span className="text-sm font-medium text-fintech-muted"> / 100</span></p>
                </div>
                <Badge variant={selectedAlert.risk_category.toLowerCase() as 'low' | 'medium' | 'high'}>
                  {selectedAlert.risk_category} risk
                </Badge>
              </div>
              <div
                role="meter"
                aria-label={`Risk score ${selectedAlert.risk_score} out of 100`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={selectedAlert.risk_score}
                className="mt-3 h-2 overflow-hidden rounded-full bg-fintech-cardMuted"
              >
                <div className="h-full rounded-full" style={{ width: `${selectedAlert.risk_score}%`, backgroundColor: scoreColor(selectedAlert.risk_category) }} />
              </div>
              <p className="mt-2 text-[10px] text-fintech-muted">Score and category returned by the backend deterministic rule engine.</p>
            </section>

            <section>
              <h4 className="text-xs font-semibold text-fintech-text">Reason for flagging</h4>
              <p className="mt-1 rounded-lg border border-fintech-border bg-fintech-bg p-3 text-xs leading-relaxed text-fintech-muted">
                {selectedAlert.explanation}
              </p>
            </section>

            <section>
              <h4 className="mb-2 text-xs font-semibold text-fintech-text">Triggered rule explanations</h4>
              {selectedAlert.triggered_rules.length > 0 ? (
                <div className="space-y-2">
                  {selectedAlert.triggered_rules.map((rule) => (
                    <div key={rule.rule_id} className="rounded-lg border border-fintech-border bg-fintech-card p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-fintech-text">{rule.rule_name}</span>
                        <span className="rounded-full bg-fintech-accent/10 px-2 py-0.5 text-[10px] font-semibold text-fintech-accent">
                          Configured weight: {rule.weight}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-fintech-muted">{rule.description}</p>
                      {rule.details && <p className="mt-1 text-[10px] leading-relaxed text-fintech-muted">{rule.details}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-fintech-border p-3 text-xs text-fintech-muted">
                  No triggered rule details were included in this alert.
                </p>
              )}
            </section>

            <section>
              <h4 className="mb-2 text-xs font-semibold text-fintech-text">Transaction evidence</h4>
              {selectedAlert.transaction_details ? (
                <div className="grid gap-2 rounded-lg border border-fintech-border bg-fintech-bg p-3 sm:grid-cols-2">
                  {[
                    ['Transaction type', selectedAlert.transaction_details.transaction_type.toUpperCase()],
                    ['Merchant', selectedAlert.transaction_details.merchant],
                    ['Location', selectedAlert.transaction_details.location],
                    ['Description', selectedAlert.transaction_details.description],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <p className="text-[10px] font-medium uppercase tracking-wide text-fintech-muted">{label}</p>
                      <p className="mt-0.5 break-words text-xs text-fintech-text">{value || 'Not provided'}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-fintech-border bg-fintech-bg p-3 text-xs text-fintech-muted">
                  Transaction evidence is not attached to this alert record.
                </p>
              )}
            </section>

            <div className="flex flex-wrap justify-end gap-2 border-t border-fintech-border pt-4">
              {isAnalyst && selectedAlert.status !== 'Under Investigation' && selectedAlert.status !== 'Resolved' && (
                <button
                  type="button"
                  onClick={() => void handleStatusChange(selectedAlert.alert_id, 'Under Investigation')}
                  disabled={updatingAlertId === selectedAlert.alert_id}
                  className="rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-text hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-slate-800"
                >
                  Mark Under Review
                </button>
              )}
              {isAnalyst && selectedAlert.status !== 'Resolved' && (
                <button
                  type="button"
                  onClick={() => void handleStatusChange(selectedAlert.alert_id, 'Resolved')}
                  disabled={updatingAlertId === selectedAlert.alert_id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/30"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Mark Resolved
                </button>
              )}
              {isAnalyst && (
                <button
                  type="button"
                  onClick={() => openInvestigationForm(selectedAlert)}
                  className="rounded-lg bg-fintech-accent px-3 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover"
                >
                  Create Transaction Investigation
                </button>
              )}
              {isAnalyst && <button type="button" onClick={() => void openAccountInvestigation(selectedAlert)} disabled={accountAnalysisLoading} className="inline-flex items-center gap-2 rounded-lg border border-fintech-accent px-3 py-2 text-xs font-semibold text-fintech-accent hover:bg-fintech-accent/10 disabled:opacity-50">
                {accountAnalysisLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Create Account Investigation
              </button>}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={accountAnalysis !== null}
        onClose={() => { if (!accountCaseLoading) setAccountAnalysis(null); }}
        title="Create Account Investigation"
        subtitle={accountAnalysis ? `Account ${accountAnalysis.account_id} · ${accountAnalysis.relevant_transaction_count} related transactions` : undefined}
        maxWidth="2xl"
      >
        {accountAnalysis && <form onSubmit={handleCreateAccountInvestigation} className="space-y-4">
          <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3">
            <p className="text-xs font-semibold text-fintech-text">Deterministic account review</p>
            <p className="mt-1 text-[11px] leading-relaxed text-fintech-muted">{accountAnalysis.account_risk_summary}</p>
            {!accountAnalysis.historical_comparison_available && <p className="mt-2 rounded-md bg-amber-50 p-2 text-[10px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">Historical comparison is unavailable because the recorded date span is insufficient.</p>}
            <div className="mt-3 grid gap-2 sm:grid-cols-3 text-[10px] text-fintech-muted">
              <span>Peak stored risk: <b className="text-fintech-text">{accountAnalysis.risk_category} · {accountAnalysis.risk_score}</b></span>
              <span>Combined values: <b className="text-fintech-text">{Object.entries(accountAnalysis.combined_value_by_currency).map(([currency, value]) => `${currency} ${value.toLocaleString()}`).join(' · ')}</b></span>
              <span>Average: <b className="text-fintech-text">{accountAnalysis.average_transaction_amount == null ? 'Mixed currencies' : accountAnalysis.average_transaction_amount.toLocaleString()}</b></span>
            </div>
            {[...accountAnalysis.frequency_observations, ...accountAnalysis.timing_observations].map((item, index) => <p key={index} className="mt-1 text-[10px] text-fintech-muted">{item}</p>)}
          </div>
          <section className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-fintech-border p-3">
            <h4 className="text-xs font-semibold text-fintech-text">Select related transactions</h4>
            {accountAnalysis.transactions.map((txn) => <label key={txn.transaction_id} className="flex items-start gap-2 rounded-md border border-fintech-border p-2 text-[10px]">
              <input type="checkbox" checked={accountTransactionSelection.includes(txn.transaction_id)} onChange={(event) => setAccountTransactionSelection((items) => event.target.checked ? [...items, txn.transaction_id] : items.filter((id) => id !== txn.transaction_id))} />
              <span className="min-w-0 flex-1"><span className="font-mono font-semibold text-fintech-text">{txn.transaction_id}</span><span className="ml-2 text-fintech-muted">{txn.transaction_date}</span><span className="ml-2 text-fintech-text">{txn.currency || 'INR'} {Number(txn.amount).toLocaleString()}</span></span>
              <Badge variant={txn.risk_category?.toLowerCase() as 'low' | 'medium' | 'high'} size="sm">{txn.risk_category || 'N/A'} {txn.risk_score ?? ''}</Badge>
            </label>)}
          </section>
          {accountAnalysis.alerts.length > 0 && <section className="max-h-40 space-y-2 overflow-y-auto rounded-lg border border-fintech-border p-3"><h4 className="text-xs font-semibold text-fintech-text">Related alerts</h4>{accountAnalysis.alerts.map((alert) => <label key={alert.alert_id} className="flex items-center gap-2 text-[10px] text-fintech-text"><input type="checkbox" checked={accountAlertSelection.includes(alert.alert_id)} onChange={(event) => setAccountAlertSelection((items) => event.target.checked ? [...items, alert.alert_id] : items.filter((id) => id !== alert.alert_id))} /><span className="font-mono">{alert.alert_id}</span><span>{alert.transaction_id}</span><span>{alert.risk_category} · {alert.risk_score}</span></label>)}</section>}
          <label className="block"><span className="mb-1 block text-xs font-semibold text-fintech-text">Investigation reason and notes</span><textarea required value={accountCaseNotes} onChange={(event) => setAccountCaseNotes(event.target.value)} rows={3} className="w-full rounded-lg border border-fintech-border bg-fintech-bg p-3 text-xs text-fintech-text" /></label>
          <div className="flex justify-end gap-2 border-t border-fintech-border pt-3"><button type="button" disabled={accountCaseLoading} onClick={() => setAccountAnalysis(null)} className="rounded-lg border border-fintech-border px-3 py-2 text-xs text-fintech-muted">Cancel</button><button type="submit" disabled={accountCaseLoading || !accountTransactionSelection.length || !accountCaseNotes.trim()} className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{accountCaseLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Create Account Case</button></div>
        </form>}
      </Modal>

      <Modal
        isOpen={investigationAlert !== null}
        onClose={() => {
          if (!investigationLoading) setInvestigationAlert(null);
        }}
        title="Create investigation"
        subtitle={investigationAlert ? `Alert ${investigationAlert.alert_id} · Transaction ${investigationAlert.transaction_id}` : undefined}
        maxWidth="lg"
      >
        {investigationAlert && (
          <form onSubmit={handleCreateInvestigation} className="space-y-4">
            <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs font-semibold text-fintech-text">{investigationAlert.transaction_id}</span>
                <Badge variant={investigationAlert.risk_category.toLowerCase() as 'low' | 'medium' | 'high'}>
                  {investigationAlert.risk_category} · {investigationAlert.risk_score}/100
                </Badge>
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-fintech-muted">{investigationAlert.explanation}</p>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fintech-text">Investigation notes</span>
              <textarea
                value={investigationNotes}
                onChange={(event) => setInvestigationNotes(event.target.value)}
                rows={5}
                required
                placeholder="Record the review context, evidence considered, and next steps."
                className="w-full resize-y rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
              />
              <span className="mt-1 block text-[10px] text-fintech-muted">
                The note is saved with the investigation. The alert will be marked Under Review.
              </span>
            </label>
            <div className="flex justify-end gap-2 border-t border-fintech-border pt-4">
              <button
                type="button"
                disabled={investigationLoading}
                onClick={() => setInvestigationAlert(null)}
                className="rounded-lg border border-fintech-border px-3.5 py-2 text-xs font-semibold text-fintech-muted hover:text-fintech-text disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={investigationLoading || !investigationNotes.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50"
              >
                {investigationLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create investigation
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={rulesModalOpen}
        onClose={() => {
          if (!editingRule) setRulesModalOpen(false);
          setEditingRule(null);
        }}
        title="Deterministic rule engine"
        subtitle="Review active monitoring rules and configure thresholds."
        maxWidth="2xl"
      >
        {rulesLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-fintech-muted">
            <Loader2 className="h-4 w-4 animate-spin text-fintech-accent" />Loading rules...
          </div>
        ) : rulesError ? (
          <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
            {rulesError}
            <button type="button" onClick={() => void loadRules()} className="ml-3 font-semibold underline">Retry</button>
          </div>
        ) : editingRule ? (
          <form onSubmit={handleSaveRule} className="space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-fintech-border pb-3">
              <h4 className="text-sm font-semibold text-fintech-text">{editingRule.name}</h4>
              <span className="font-mono text-xs text-fintech-muted">{editingRule.rule_id}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-fintech-text">Score weight</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={editingRule.weight}
                  onChange={(event) => setEditingRule({ ...editingRule, weight: Number.parseInt(event.target.value, 10) || 1 })}
                  className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-fintech-text">Rule status</span>
                <select
                  value={editingRule.is_enabled ? 'true' : 'false'}
                  onChange={(event) => setEditingRule({ ...editingRule, is_enabled: event.target.value === 'true' })}
                  className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text"
                >
                  <option value="true">Enabled</option>
                  <option value="false">Disabled</option>
                </select>
              </label>
            </div>
            {Object.keys(editingRule.parameters || {}).length > 0 && (
              <div className="space-y-2 border-t border-fintech-border pt-3">
                <p className="text-xs font-semibold text-fintech-text">Threshold parameters</p>
                {Object.entries(editingRule.parameters).map(([key, value]) => (
                  <label key={key} className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono text-fintech-muted">{key}</span>
                    <input
                      type="number"
                      value={value}
                      onChange={(event) =>
                        setEditingRule({
                          ...editingRule,
                          parameters: { ...editingRule.parameters, [key]: Number.parseFloat(event.target.value) || 0 },
                        })
                      }
                      className="w-40 rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-1.5 text-right font-mono text-fintech-text"
                    />
                  </label>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2 border-t border-fintech-border pt-4">
              <button type="button" onClick={() => setEditingRule(null)} className="rounded-lg border border-fintech-border px-3.5 py-2 text-xs font-semibold text-fintech-muted">
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover">
                Save and re-analyze
              </button>
            </div>
          </form>
        ) : rules.length > 0 ? (
          <div className="space-y-2">
            {rules.map((rule) => (
              <div key={rule.rule_id} className="flex items-start justify-between gap-4 rounded-lg border border-fintech-border bg-fintech-bg p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-fintech-text">{rule.name}</span>
                    <Badge variant={rule.is_enabled ? 'success' : 'neutral'} size="sm">{rule.is_enabled ? 'Enabled' : 'Disabled'}</Badge>
                    <span className="text-[10px] font-semibold text-fintech-accent">Weight {rule.weight}</span>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-fintech-muted">{rule.description}</p>
                  {Object.keys(rule.parameters || {}).length > 0 && (
                    <p className="mt-1 text-[9px] font-mono text-fintech-muted">
                      {Object.entries(rule.parameters).map(([key, value]) => `${key}: ${String(value)}`).join(' · ')}
                    </p>
                  )}
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setEditingRule({ ...rule, parameters: { ...rule.parameters } })}
                    className="shrink-0 rounded-lg border border-fintech-border px-2.5 py-1.5 text-[10px] font-semibold text-fintech-accent hover:bg-fintech-accent/10"
                  >
                    Configure
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-xs text-fintech-muted">No risk rules are configured.</p>
        )}
      </Modal>
    </div>
  );
};
