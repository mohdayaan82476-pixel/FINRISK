import React, { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Bot,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Database,
  Download,
  FileText,
  FileUp,
  FolderPlus,
  Loader2,
  Radio,
  RefreshCw,
  SearchCode,
  ShieldAlert,
  Sparkles,
  Square,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatCard } from '../components/common/StatCard';
import { Badge } from '../components/common/Badge';
import { WhatIfPanel } from '../components/dashboard/WhatIfPanel';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { dashboardService } from '../services/dashboardService';
import { investigationService } from '../services/investigationService';
import { reportService } from '../services/reportService';
import { riskService } from '../services/riskService';
import { transactionService } from '../services/transactionService';
import { getRiskReasonTags, reasonTagClasses } from '../utils/riskReasons';
import {
  DEFAULT_WHAT_IF_CONFIG,
  evaluateTransactionWithConfig,
  generateLiveMockTransaction,
  parseSampleCsvTemplates,
  SampleTxTemplate,
  simulateDashboardState,
  WhatIfConfig,
} from '../utils/whatIfRiskEngine';
import { DashboardCharts, DashboardSummary, Investigation, RiskAlert, Transaction } from '../types';

type DashboardAction = 'upload' | 'analyze' | 'demo' | 'report' | 'export' | null;
type ActivityKind = 'transaction' | 'alert' | 'investigation';

interface ActivityItem {
  id: string;
  transactionId?: string;
  kind: ActivityKind;
  title: string;
  detail: string;
  timestamp: string;
  href: string;
}

interface HighRiskToast {
  id: string;
  transaction: Transaction;
  transactionId: string;
  accountId: string;
  amount: number;
  currency: string;
  riskScore: number;
  reasonLabels: string[];
}

const riskColors = {
  Low: '#10B981',
  Medium: '#F59E0B',
  High: '#F43F5E',
};

const readErrorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    const responseData = error.response?.data;
    if (
      typeof responseData === 'object' &&
      responseData !== null &&
      'detail' in responseData &&
      typeof responseData.detail === 'string'
    ) {
      return responseData.detail;
    }
    if (!error.response) {
      return 'Could not reach the FinRisk service. Check the backend connection and try again.';
    }
  }
  return fallback;
};

const toTime = (value?: string): number => {
  if (!value) return 0;
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  return Number.isNaN(parsed) ? 0 : parsed;
};

const formatTimestamp = (value: string): string => {
  const time = toTime(value);
  if (!time) return value || 'Time unavailable';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(time);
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

const EmptyChart: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-fintech-muted">
    <Activity className="h-5 w-5 opacity-60" />
    <p className="text-xs">{message}</p>
  </div>
);

const ChartSkeleton: React.FC = () => (
  <div className="h-64 animate-pulse rounded-lg bg-fintech-cardMuted" />
);

const SummarySkeleton: React.FC = () => (
  <div className="h-32 animate-pulse rounded-xl border border-fintech-border bg-fintech-card" />
);

export const OverviewPage: React.FC = () => {
  const { user, isAnalyst, isAdmin } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [alerts, setAlerts] = useState<RiskAlert[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [investigations, setInvestigations] = useState<Investigation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeAction, setActiveAction] = useState<DashboardAction>(null);
  const [pageError, setPageError] = useState('');
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [accountFilterOpen, setAccountFilterOpen] = useState(false);
  const [chartStartDate, setChartStartDate] = useState('');
  const [chartEndDate, setChartEndDate] = useState('');

  const [baselineConfig, setBaselineConfig] = useState<WhatIfConfig>(DEFAULT_WHAT_IF_CONFIG);
  const [whatIfConfig, setWhatIfConfig] = useState<WhatIfConfig>(DEFAULT_WHAT_IF_CONFIG);
  const [applyingLiveRules, setApplyingLiveRules] = useState(false);
  const [escalatingToastId, setEscalatingToastId] = useState<string | null>(null);
  const [streamEnabled, setStreamEnabled] = useState(false);
  const [streamedTransactions, setStreamedTransactions] = useState<Transaction[]>([]);
  const [highlightedTxIds, setHighlightedTxIds] = useState<Record<string, boolean>>({});
  const [highRiskToasts, setHighRiskToasts] = useState<HighRiskToast[]>([]);

  const templatesRef = useRef<SampleTxTemplate[]>([]);
  const templatesLoadedRef = useRef(false);
  const streamSeqRef = useRef(0);
  const whatIfRef = useRef(whatIfConfig);
  const baseTransactionsRef = useRef(transactions);

  useEffect(() => {
    whatIfRef.current = whatIfConfig;
  }, [whatIfConfig]);

  useEffect(() => {
    baseTransactionsRef.current = transactions;
  }, [transactions]);

  const isDark = theme === 'dark';
  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const textFill = isDark ? '#94A3B8' : '#64748B';
  const tooltipBg = isDark ? '#111826' : '#FFFFFF';
  const tooltipBorder = isDark ? '#1E293B' : '#E2E8F0';
  const accentColor = isDark ? '#3B82F6' : '#315C85';
  const riskTrendColors = isDark
    ? { high: '#F43F5E', medium: '#F59E0B', low: '#10B981' }
    : { high: '#DC2626', medium: '#D97706', low: '#16A34A' };

  const loadDashboardData = async () => {
    if (summary) setRefreshing(true);
    else setLoading(true);
    setPageError('');

    try {
      const [summaryData, chartData, alertData, transactionData, investigationData, rulesData] = await Promise.all([
        dashboardService.getSummary(),
        dashboardService.getCharts({ start_date: chartStartDate || undefined, end_date: chartEndDate || undefined }),
        riskService.getAlerts({ limit: 200, sort_by: 'created_at' }),
        transactionService.getTransactions({ limit: 500, skip: 0 }),
        investigationService.getInvestigations({ limit: 50, skip: 0 }),
        riskService.getRules().catch(() => []),
      ]);
      setSummary(summaryData);
      setCharts(chartData);
      setAlerts(alertData.alerts);
      setTransactions(transactionData.transactions);
      setInvestigations(investigationData.investigations);

      if (rulesData.length > 0) {
        const highRule = rulesData.find((r) => r.rule_id === 'RULE-HIGH-AMOUNT');
        const vendorRule = rulesData.find((r) => r.rule_id === 'RULE-HIGH-RISK-VENDOR');
        const nextBaseline: WhatIfConfig = {
          highAmountThreshold: Number(highRule?.parameters?.high_amount_threshold ?? DEFAULT_WHAT_IF_CONFIG.highAmountThreshold),
          alertScoreCutoff: Number(highRule?.parameters?.alert_score_cutoff ?? DEFAULT_WHAT_IF_CONFIG.alertScoreCutoff),
          highRiskCutoff: Number(highRule?.parameters?.high_risk_cutoff ?? DEFAULT_WHAT_IF_CONFIG.highRiskCutoff),
          watchlistVendors: Array.isArray(vendorRule?.parameters?.watchlist_vendors)
            ? vendorRule.parameters.watchlist_vendors
            : DEFAULT_WHAT_IF_CONFIG.watchlistVendors,
          watchlistBeneficiaries: Array.isArray(vendorRule?.parameters?.watchlist_beneficiaries)
            ? vendorRule.parameters.watchlist_beneficiaries
            : DEFAULT_WHAT_IF_CONFIG.watchlistBeneficiaries,
        };
        setBaselineConfig(nextBaseline);
        setWhatIfConfig((current) =>
          current.highAmountThreshold === baselineConfig.highAmountThreshold &&
          current.alertScoreCutoff === baselineConfig.alertScoreCutoff &&
          current.highRiskCutoff === baselineConfig.highRiskCutoff
            ? nextBaseline
            : {
                ...current,
                watchlistVendors: nextBaseline.watchlistVendors,
                watchlistBeneficiaries: nextBaseline.watchlistBeneficiaries,
              },
        );
      }
    } catch (error) {
      setPageError(readErrorMessage(error, 'Dashboard data could not be loaded. Please retry.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadDashboardData();
  }, []);

  useEffect(() => {
    if (!charts) return;
    let active = true;
    dashboardService.getCharts({ start_date: chartStartDate || undefined, end_date: chartEndDate || undefined })
      .then((result) => { if (active) setCharts(result); })
      .catch((error) => { if (active) setPageError(readErrorMessage(error, 'Account comparison charts could not be updated.')); });
    return () => { active = false; };
  }, [chartStartDate, chartEndDate]);

  useEffect(() => {
    if (!streamEnabled) return;

    let cancelled = false;
    if (!templatesLoadedRef.current) {
      templatesLoadedRef.current = true;
      transactionService
        .downloadSampleCSV()
        .then((blob) => blob.text())
        .then((text) => {
          if (!cancelled) {
            templatesRef.current = parseSampleCsvTemplates(text);
          }
        })
        .catch(() => {
          // Falls back to built-in sample templates in generateLiveMockTransaction
        });
    }

    const pushStreamTransaction = () => {
      const seq = streamSeqRef.current++;
      setStreamedTransactions((prev) => {
        const mockTx = generateLiveMockTransaction(templatesRef.current, seq, prev);
        const combined = [mockTx, ...prev, ...baseTransactionsRef.current];
        const evalRes = evaluateTransactionWithConfig(mockTx, combined, whatIfRef.current);
        const scoredTx: Transaction = {
          ...mockTx,
          risk_score: evalRes.risk_score,
          risk_category: evalRes.risk_category,
          risk_explanation: evalRes.explanation,
          risk_triggered_rules: evalRes.triggered_rules,
        };

        setHighlightedTxIds((current) => ({ ...current, [scoredTx.transaction_id]: true }));
        window.setTimeout(() => {
          setHighlightedTxIds((current) => {
            if (!current[scoredTx.transaction_id]) return current;
            const next = { ...current };
            delete next[scoredTx.transaction_id];
            return next;
          });
        }, 2400);

        if (evalRes.risk_category === 'High') {
          const reasonLabels = getRiskReasonTags(evalRes.triggered_rules, evalRes.explanation).map((t) => t.label);
          const toastId = `toast-${scoredTx.transaction_id}-${Date.now()}`;
          setHighRiskToasts((current) => [
            {
              id: toastId,
              transaction: scoredTx,
              transactionId: scoredTx.transaction_id,
              accountId: scoredTx.account_id,
              amount: scoredTx.amount,
              currency: scoredTx.currency || 'INR',
              riskScore: evalRes.risk_score,
              reasonLabels,
            },
            ...current,
          ].slice(0, 3));

          window.setTimeout(() => {
            setHighRiskToasts((current) => current.filter((item) => item.id !== toastId));
          }, 6500);
        }

        return [scoredTx, ...prev].slice(0, 40);
      });
    };

    const intervalId = window.setInterval(pushStreamTransaction, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [streamEnabled]);

  const isWhatIfModified =
    whatIfConfig.highAmountThreshold !== baselineConfig.highAmountThreshold ||
    whatIfConfig.alertScoreCutoff !== baselineConfig.alertScoreCutoff ||
    whatIfConfig.highRiskCutoff !== baselineConfig.highRiskCutoff;

  const applyWhatIfToLiveRules = async () => {
    if (!isAdmin) return;
    try {
      setApplyingLiveRules(true);
      setActionMessage(null);
      await riskService.updateRule('RULE-HIGH-AMOUNT', {
        parameters: {
          high_amount_threshold: whatIfConfig.highAmountThreshold,
          alert_score_cutoff: whatIfConfig.alertScoreCutoff,
          high_risk_cutoff: whatIfConfig.highRiskCutoff,
        },
      });
      const analysis = await riskService.analyzeRisk();
      setBaselineConfig(whatIfConfig);
      await loadDashboardData();
      setActionMessage({
        type: 'success',
        text: `Live risk rules updated (High Amount >= ₹${whatIfConfig.highAmountThreshold.toLocaleString('en-IN')}, Alert Cutoff ${whatIfConfig.alertScoreCutoff}, High Cutoff ${whatIfConfig.highRiskCutoff}). Re-analyzed ${analysis.total_analyzed} transactions.`,
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'Could not apply What-If thresholds to live backend rules.'),
      });
    } finally {
      setApplyingLiveRules(false);
    }
  };

  const escalateToastTransaction = async (toast: HighRiskToast) => {
    if (!isAnalyst) return;
    try {
      setEscalatingToastId(toast.id);
      const txn = toast.transaction;
      if (txn.transaction_id.startsWith('TXN-LIVE-')) {
        try {
          await transactionService.createTransaction({
            transaction_id: txn.transaction_id,
            account_id: txn.account_id,
            amount: txn.amount,
            currency: txn.currency || 'INR',
            transaction_type: txn.transaction_type,
            transaction_date: txn.transaction_date,
            merchant: txn.merchant,
            location: txn.location,
            channel: txn.channel || 'online',
            transaction_status: txn.transaction_status || 'successful',
            description: txn.description || 'Live stream simulated high-risk transaction',
          });
        } catch (err) {
          if (!(isAxiosError(err) && err.response?.status === 400)) {
            throw err;
          }
        }
      }

      const triggered = txn.risk_triggered_rules || [];
      const rulesNote = triggered.length
        ? triggered.map((r) => `- ${r.rule_name} (${r.rule_id}, +${r.weight} pts): ${r.description}`).join('\n')
        : 'Flagged by live risk stream.';

      const created = await investigationService.createInvestigation({
        investigation_type: 'Transaction',
        transaction_id: txn.transaction_id,
        account_id: txn.account_id,
        status: 'Under Investigation',
        priority: 'High',
        title: `Live Stream Escalation: ${txn.transaction_id} (High ${toast.riskScore}/100)`,
        description: txn.risk_explanation || `High-risk live stream alert escalated for ${txn.transaction_id}.`,
        notes: `Escalated directly from High-Risk Stream Toast.\nRisk Score: ${toast.riskScore}/100 (High)\nTriggered Rules:\n${rulesNote}`,
      });
      setHighRiskToasts((current) => current.filter((item) => item.id !== toast.id));
      navigate(`/investigations/${encodeURIComponent(created.investigation_id)}`);
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'Could not escalate stream transaction to an investigation case.'),
      });
    } finally {
      setEscalatingToastId(null);
    }
  };

  const isSimulationActive = isWhatIfModified || streamedTransactions.length > 0;

  const simulatedState = useMemo(() => {
    if (!isSimulationActive) return null;
    return simulateDashboardState(
      [...streamedTransactions, ...transactions],
      alerts,
      summary,
      whatIfConfig,
    );
  }, [isSimulationActive, streamedTransactions, transactions, alerts, summary, whatIfConfig]);

  const effectiveSummary = simulatedState ? simulatedState.summary : summary;
  const effectiveCharts = simulatedState ? simulatedState.charts : charts;
  const effectiveAlerts = simulatedState ? simulatedState.alerts : alerts;
  const effectiveTransactions = simulatedState ? simulatedState.transactions : transactions;

  const latestAlerts = useMemo(
    () =>
      [...effectiveAlerts]
        .sort((a, b) => toTime(b.created_at || b.transaction_date) - toTime(a.created_at || a.transaction_date))
        .slice(0, 6),
    [effectiveAlerts],
  );

  const recentActivity = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [
      ...effectiveTransactions.map((transaction) => ({
        id: `transaction-${transaction.id}`,
        transactionId: transaction.transaction_id,
        kind: 'transaction' as const,
        title: transaction.transaction_id.startsWith('TXN-LIVE-')
          ? `Live stream ${transaction.transaction_id}`
          : `Transaction ${transaction.transaction_id} recorded`,
        detail: `${transaction.transaction_type.toUpperCase()} · ${formatCurrency(transaction.amount, transaction.currency || 'INR')}`,
        timestamp: transaction.created_at || transaction.transaction_date,
        href: '/transactions',
      })),
      ...effectiveAlerts.map((alert) => ({
        id: `alert-${alert.alert_id}`,
        transactionId: alert.transaction_id,
        kind: 'alert' as const,
        title: `${alert.risk_category} risk alert raised`,
        detail: `${alert.transaction_id} · Score ${alert.risk_score}/100`,
        timestamp: alert.created_at || alert.transaction_date,
        href: '/risk',
      })),
      ...investigations.map((investigation) => ({
        id: `investigation-${investigation.investigation_id}`,
        transactionId: investigation.transaction_id || undefined,
        kind: 'investigation' as const,
        title: `Investigation ${investigation.status.toLowerCase()}`,
        detail: `${investigation.investigation_id} · ${investigation.transaction_id}`,
        timestamp: investigation.created_at,
        href: `/investigations?tx=${investigation.transaction_id}`,
      })),
    ];
    return items
      .sort((a, b) => toTime(b.timestamp) - toTime(a.timestamp))
      .slice(0, 6);
  }, [effectiveAlerts, investigations, effectiveTransactions]);

  const runAnalysis = async () => {
    try {
      setActiveAction('analyze');
      setActionMessage(null);
      const result = await riskService.analyzeRisk();
      await loadDashboardData();
      setActionMessage({
        type: 'success',
        text: `Analysis complete. ${result.total_analyzed.toLocaleString()} transactions reviewed; ${result.new_alerts.toLocaleString()} new alerts identified.`,
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'Risk analysis could not be completed. Please try again.'),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const handleCsvUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      setActiveAction('upload');
      setActionMessage(null);
      const result = await transactionService.uploadCSV(file);
      await loadDashboardData();
      setActionMessage({
        type: 'success',
        text: result.imported_count
          ? `${result.imported_count.toLocaleString()} transactions imported and analyzed. ${result.skipped_duplicates.toLocaleString()} duplicates skipped.`
          : `CSV processed with no new transactions. ${result.skipped_duplicates.toLocaleString()} duplicates skipped and ${result.invalid_count.toLocaleString()} invalid rows found.`,
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'CSV upload failed. Verify the file format and try again.'),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const loadDemoData = async () => {
    try {
      setActiveAction('demo');
      setActionMessage(null);
      const result = await dashboardService.loadDemoData();
      await loadDashboardData();
      setActionMessage({
        type: 'success',
        text: `Demo mode active: ${result.imported_count.toLocaleString()} transactions imported (${result.skipped_duplicates.toLocaleString()} existing skipped), ${result.analyzed_alerts_count.toLocaleString()} new alerts generated, and ${result.documents_indexed.toLocaleString()} compliance PDFs indexed (${result.documents_skipped.toLocaleString()} already indexed).`,
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'Demo data could not be loaded. Please try again.'),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const exportComplianceReport = async () => {
    try {
      setActiveAction('export');
      setActionMessage(null);
      const report = await reportService.downloadComplianceSummaryReport();
      const url = window.URL.createObjectURL(report);
      const link = document.createElement('a');
      link.href = url;
      link.download = `FinRisk_Compliance_Summary_${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      setActionMessage({
        type: 'success',
        text: 'Executive Compliance Summary PDF exported and downloaded.',
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'Compliance summary report could not be exported. Please try again.'),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const generateLatestReport = async () => {
    const latestTransaction = transactions[0];
    if (!latestTransaction) {
      setActionMessage({ type: 'error', text: 'Import or add a transaction before generating a report.' });
      return;
    }

    try {
      setActiveAction('report');
      setActionMessage(null);
      const report = await reportService.downloadTransactionReport(latestTransaction.transaction_id);
      const url = window.URL.createObjectURL(report);
      const link = document.createElement('a');
      link.href = url;
      link.download = `FinRisk_Transaction_${latestTransaction.transaction_id}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      setActionMessage({
        type: 'success',
        text: `Compliance report for ${latestTransaction.transaction_id} downloaded.`,
      });
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: readErrorMessage(error, 'The transaction report could not be generated. Please try again.'),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date());
  const firstName = user?.full_name?.trim().split(/\s+/)[0] || 'there';
  const noTransactions = effectiveSummary?.total_transactions === 0;

  const cards = effectiveSummary
    ? [
        {
          title: 'Total Transactions',
          value: effectiveSummary.total_transactions,
          subtitle: Object.entries(effectiveSummary.total_volume_by_currency || {})
            .map(([currency, value]) => formatCurrency(value, currency))
            .join(' · ') || `INR volume ${formatCurrency(effectiveSummary.total_volume)}`,
          subtitleMono: true,
          icon: ArrowLeftRight,
          variant: 'default' as const,
        },
        {
          title: 'Transactions Analyzed',
          value: effectiveSummary.analyzed_transactions,
          subtitle: isSimulationActive ? 'Simulated in real time' : 'Records evaluated by risk monitoring',
          icon: CheckCircle2,
          variant: 'success' as const,
        },
        {
          title: 'High Risk Alerts',
          value: effectiveSummary.high_risk_count,
          subtitle: 'Priority review',
          icon: ShieldAlert,
          variant: 'danger' as const,
        },
        {
          title: 'Medium Risk Alerts',
          value: effectiveSummary.medium_risk_count,
          subtitle: 'Requires review',
          icon: TrendingUp,
          variant: 'warning' as const,
        },
        {
          title: 'Low Risk Transactions',
          value: effectiveSummary.low_risk_count,
          subtitle: 'Within standard thresholds',
          icon: ArrowDownLeft,
          variant: 'default' as const,
        },
        {
          title: 'Active Investigations',
          value: effectiveSummary.active_investigations,
          subtitle: 'Open compliance cases',
          icon: SearchCode,
          variant: 'default' as const,
        },
        {
          title: 'Total Alerts',
          value: effectiveSummary.flagged_transactions,
          subtitle: isWhatIfModified ? `Flagged at score ≥ ${whatIfConfig.alertScoreCutoff}` : 'Persisted deterministic risk alerts',
          icon: ShieldAlert,
          variant: 'warning' as const,
        },
        {
          title: 'Resolved Investigations',
          value: effectiveSummary.resolved_investigations,
          subtitle: 'Cases marked resolved',
          icon: CheckCircle2,
          variant: 'success' as const,
        },
        {
          title: 'Indexed Documents',
          value: effectiveSummary.indexed_documents,
          subtitle: 'Available to RAG retrieval',
          icon: FileText,
          variant: 'default' as const,
        },
      ]
    : [];

  const tooltipStyle = {
    backgroundColor: tooltipBg,
    borderColor: tooltipBorder,
    borderRadius: '10px',
    color: isDark ? '#F1F5F9' : '#172033',
    fontSize: '12px',
    boxShadow: isDark ? '0 8px 24px rgba(0,0,0,.24)' : '0 8px 24px rgba(15,23,42,.1)',
  };

  const accountIdsInChart = effectiveCharts?.accounts.map((item) => item.account_id) || [];
  const selectedAccounts = effectiveCharts?.accounts.filter((item) => selectedAccountIds.length === 0 || selectedAccountIds.includes(item.account_id)) || [];
  const displayedAccountIds = selectedAccounts.map((item) => item.account_id);
  const accountColors = ['#315C85', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0891B2', '#DB2777', '#64748B'];
  const amountRows = effectiveCharts?.account_amount_comparison.filter((item) => displayedAccountIds.includes(item.account_id)) || [];
  const accountCurrencies = [...new Set(amountRows.map((item) => item.currency))].sort();
  const accountAmountChart = selectedAccounts.map((account) => ({
    account_id: account.account_id,
    ...Object.fromEntries(accountCurrencies.map((currency) => [currency, amountRows.find((item) => item.account_id === account.account_id && item.currency === currency)?.total_amount || 0])),
  }));
  const accountRiskRows = effectiveCharts?.account_risk_distribution.filter((item) => displayedAccountIds.includes(item.account_id)) || [];
  const accountTrendRows = effectiveCharts?.account_risk_score_trends.filter((item) => displayedAccountIds.includes(item.account_id)) || [];
  const trendDates = [...new Set(accountTrendRows.map((item) => item.date))].sort();
  const accountTrendChart = trendDates.map((date) => ({
    date,
    ...Object.fromEntries(displayedAccountIds.map((accountId) => {
      const rows = accountTrendRows.filter((item) => item.date === date && item.account_id === accountId);
      const total = rows.reduce((sum, item) => sum + item.average_score * item.transaction_count, 0);
      const count = rows.reduce((sum, item) => sum + item.transaction_count, 0);
      return [accountId, count ? total / count : null];
    })),
  }));
  const frequencyRows = effectiveCharts?.account_transaction_frequency.filter((item) => displayedAccountIds.includes(item.account_id)) || [];
  const frequencyDates = [...new Set(frequencyRows.map((item) => item.date))].sort();
  const accountFrequencyChart = frequencyDates.map((date) => ({
    date,
    ...Object.fromEntries(displayedAccountIds.map((accountId) => [accountId, frequencyRows.find((item) => item.date === date && item.account_id === accountId)?.count || 0])),
  }));

  const isActionBusy = activeAction !== null;

  return (
    <div className="page-content space-y-6">
      <input
        ref={uploadInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={handleCsvUpload}
      />

      <section className="flex flex-col gap-5 border-0 pb-0 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-fintech-accent">
            Risk intelligence
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-fintech-text">
            Welcome back, {firstName}
          </h2>
          <p className="mt-1 flex items-center gap-2 text-xs text-fintech-muted">
            <CalendarDays className="h-3.5 w-3.5" />
            <span className="font-mono">{dateLabel}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setStreamEnabled((active) => !active)}
            aria-pressed={streamEnabled}
            className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 text-xs font-semibold shadow-sm transition-colors ${
              streamEnabled
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300'
                : 'border-blue-500/40 bg-blue-600 text-white hover:bg-blue-500 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25'
            }`}
            title="Stream simulated transactions every 2.5 seconds and score them in real time"
          >
            {streamEnabled ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                </span>
                <Square className="h-3.5 w-3.5" />
                Stop Live Stream
              </>
            ) : (
              <>
                <Radio className="h-4 w-4" />
                Start Live Stream
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => void loadDemoData()}
            disabled={!isAnalyst || loading || isActionBusy}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-500 disabled:opacity-60 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
            title="Load and analyze sample transactions and compliance documents from sample_data/"
          >
            {activeAction === 'demo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {activeAction === 'demo' ? 'Loading Demo Data...' : 'Load Demo Data'}
          </button>
          <button
            type="button"
            onClick={() => void exportComplianceReport()}
            disabled={loading || isActionBusy}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-4 text-xs font-semibold text-fintech-text shadow-sm transition-colors hover:border-fintech-accent hover:text-fintech-accent disabled:opacity-60"
            title="Export formatted Compliance Summary PDF with scan metrics, top flagged transactions, and mitigation recommendations"
          >
            {activeAction === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-fintech-accent" />}
            {activeAction === 'export' ? 'Exporting PDF...' : 'Export Report'}
          </button>
          <button
            onClick={() => void loadDashboardData()}
            disabled={loading || refreshing || isActionBusy}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-60 dark:hover:bg-slate-800/80"
            aria-label="Refresh dashboard data"
          >
            <RefreshCw className={`h-4 w-4 text-fintech-muted ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Updating' : 'Refresh'}
          </button>
        </div>
      </section>

      {pageError && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200 sm:flex-row sm:items-center sm:justify-between">
          <span>{pageError}</span>
          <button
            onClick={() => void loadDashboardData()}
            className="self-start font-semibold underline underline-offset-2 sm:self-auto"
          >
            Retry loading
          </button>
        </div>
      )}

      {actionMessage && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
            actionMessage.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200'
          }`}
        >
          <span>{actionMessage.text}</span>
          <button
            onClick={() => setActionMessage(null)}
            className="shrink-0 font-semibold underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {noTransactions && !loading && (
        <section className="flex flex-col justify-between gap-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-fintech-text">1-Click Demo Workspace Ready</h3>
              <p className="mt-0.5 text-xs text-fintech-muted">
                Populate the dashboard immediately with 130 synthetic transactions, automated risk alerts, and 3 AML/CFT compliance PDFs from <code className="font-mono text-[11px] text-fintech-text">sample_data/</code>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadDemoData()}
            disabled={!isAnalyst || isActionBusy}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
          >
            {activeAction === 'demo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Load Demo Data
          </button>
        </section>
      )}

      <section aria-label="Quick actions" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          onClick={() => uploadInputRef.current?.click()}
          disabled={!isAnalyst || isActionBusy}
          className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-fintech-accent px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-fintech-accentHover disabled:opacity-60"
        >
          {activeAction === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
          Upload CSV
        </button>
        <button
          onClick={() => void runAnalysis()}
          disabled={!isAnalyst || isActionBusy}
          className="flex min-h-12 items-center justify-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-60 dark:hover:bg-slate-800/80"
        >
          {activeAction === 'analyze' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4 text-fintech-accent" />}
          Analyze Transactions
        </button>
        <button
          onClick={() => navigate('/assistant')}
          className="flex min-h-12 items-center justify-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/80"
        >
          <Bot className="h-4 w-4 text-fintech-accent" />
          Ask AI Assistant
        </button>
        <button
          onClick={() => void generateLatestReport()}
          disabled={isActionBusy || transactions.length === 0}
          className="flex min-h-12 items-center justify-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-60 dark:hover:bg-slate-800/80"
          title={transactions.length === 0 ? 'Add or import a transaction to generate a report' : 'Download a report for the latest transaction'}
        >
          {activeAction === 'report' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4 text-fintech-accent" />}
          Generate Report
        </button>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-fintech-text">Portfolio snapshot</h3>
          <p className="mt-0.5 text-xs text-fintech-muted">Current activity across your transaction ledger and compliance cases.</p>
        </div>
        <button
          onClick={() => void loadDemoData()}
          disabled={!isAnalyst || isActionBusy}
          className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-1.5 text-xs font-semibold text-fintech-text transition-colors hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
        >
          {activeAction === 'demo' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUpRight className="h-3.5 w-3.5 text-emerald-500" />}
          Run Demo Import
        </button>
      </div>

      <WhatIfPanel
        config={whatIfConfig}
        baselineConfig={baselineConfig}
        onChange={setWhatIfConfig}
        onReset={() => setWhatIfConfig(baselineConfig)}
        onApplyToLive={() => void applyWhatIfToLiveRules()}
        isAdmin={isAdmin}
        applyingLive={applyingLiveRules}
        baselineFlagged={summary?.flagged_transactions ?? alerts.length}
        simulatedFlagged={effectiveSummary?.flagged_transactions ?? effectiveAlerts.length}
        simulatedHigh={effectiveSummary?.high_risk_count ?? 0}
        hasStreamedData={streamedTransactions.length > 0}
      />

      <section aria-label="Transaction and risk summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        {loading
          ? Array.from({ length: 6 }, (_, index) => <SummarySkeleton key={index} />)
          : cards.map((card) => <StatCard key={card.title} {...card} />)}
      </section>

      <section aria-label="Account comparison filters" className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h3 className="text-sm font-bold text-fintech-text">Account comparisons</h3>
            <p className="mt-0.5 text-xs text-fintech-muted">Account charts use your ledger records{chartStartDate || chartEndDate ? ' within the selected date range' : ' across all dates'}.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-[10px] font-semibold text-fintech-muted">From date<input aria-label="Account chart start date" type="date" value={chartStartDate} max={chartEndDate || undefined} onChange={(event) => setChartStartDate(event.target.value)} className="mt-1 block rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text" /></label>
            <label className="text-[10px] font-semibold text-fintech-muted">To date<input aria-label="Account chart end date" type="date" value={chartEndDate} min={chartStartDate || undefined} onChange={(event) => setChartEndDate(event.target.value)} className="mt-1 block rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text" /></label>
            {(chartStartDate || chartEndDate) && <button type="button" onClick={() => { setChartStartDate(''); setChartEndDate(''); }} className="rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-muted hover:text-fintech-text">Clear dates</button>}
            <details open={accountFilterOpen} onToggle={(event) => setAccountFilterOpen(event.currentTarget.open)} className="relative">
              <summary className="cursor-pointer list-none rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs font-semibold text-fintech-text">{selectedAccountIds.length ? `${selectedAccountIds.length} accounts selected` : 'All Accounts'} <span className="ml-1 text-fintech-muted">▾</span></summary>
              <div className="absolute right-0 z-20 mt-2 max-h-64 w-64 overflow-y-auto rounded-lg border border-fintech-border bg-fintech-card p-2 shadow-lg">
                <button type="button" onClick={() => setSelectedAccountIds([])} className="w-full rounded px-2 py-1.5 text-left text-xs font-semibold text-fintech-accent hover:bg-fintech-bg">All Accounts</button>
                {accountIdsInChart.map((accountId) => <label key={accountId} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-fintech-text hover:bg-fintech-bg"><input type="checkbox" checked={selectedAccountIds.includes(accountId)} onChange={(event) => setSelectedAccountIds((current) => event.target.checked ? [...current, accountId] : current.filter((item) => item !== accountId))} />{accountId}</label>)}
                {!accountIdsInChart.length && <p className="px-2 py-2 text-xs text-fintech-muted">No accounts in this ledger.</p>}
              </div>
            </details>
          </div>
        </div>
        <p className="mt-3 text-[10px] text-fintech-muted">Selected accounts: <span className="font-mono text-fintech-text">{displayedAccountIds.length ? displayedAccountIds.join(', ') : 'None'}</span></p>
      </section>

      <section aria-label="Account-wise financial analytics" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4"><h3 className="text-sm font-bold text-fintech-text">Transactions by account</h3><p className="mt-0.5 text-xs text-fintech-muted">Record count in the selected date range</p></div>
          <div className="h-64">{selectedAccounts.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={effectiveCharts?.account_transaction_volume.filter((item) => displayedAccountIds.includes(item.account_id)) || []} margin={{ top: 8, right: 8, left: 0, bottom: 25 }}><CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" /><XAxis dataKey="account_id" angle={-25} textAnchor="end" interval={0} height={55} stroke={textFill} tickLine={false} axisLine={false} fontSize={9} /><YAxis allowDecimals={false} stroke={textFill} tickLine={false} axisLine={false} fontSize={10} /><RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [value.toLocaleString(), 'Transactions']} /><Bar dataKey="count" name="Transactions" fill={accentColor} radius={[4, 4, 0, 0]} maxBarSize={42} /></BarChart></ResponsiveContainer> : <EmptyChart message="No accounts are available for this selection." />}</div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4"><h3 className="text-sm font-bold text-fintech-text">Transaction amounts by account</h3><p className="mt-0.5 text-xs text-fintech-muted">Separate currency series; totals are never combined across currencies</p></div>
          <div className="h-64">{accountAmountChart.length && accountCurrencies.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={accountAmountChart} margin={{ top: 8, right: 8, left: 0, bottom: 25 }}><CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" /><XAxis dataKey="account_id" angle={-25} textAnchor="end" interval={0} height={55} stroke={textFill} tickLine={false} axisLine={false} fontSize={9} /><YAxis stroke={textFill} tickLine={false} axisLine={false} fontSize={10} tickFormatter={(value: number) => value >= 1000 ? `${(value / 1000).toFixed(0)}k` : String(value)} /><RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [formatCurrency(value, name), name]} /><Legend /><>{accountCurrencies.map((currency, index) => <Bar key={currency} dataKey={currency} name={currency} fill={accountColors[index % accountColors.length]} maxBarSize={42} />)}</></BarChart></ResponsiveContainer> : <EmptyChart message="No transaction amounts match the account and date filters." />}</div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4"><h3 className="text-sm font-bold text-fintech-text">Risk distribution by account</h3><p className="mt-0.5 text-xs text-fintech-muted">Persisted risk engine classifications; unscored transactions are shown separately</p></div>
          <div className="h-64">{accountRiskRows.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={accountRiskRows} margin={{ top: 8, right: 8, left: 0, bottom: 25 }}><CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" /><XAxis dataKey="account_id" angle={-25} textAnchor="end" interval={0} height={55} stroke={textFill} tickLine={false} axisLine={false} fontSize={9} /><YAxis allowDecimals={false} stroke={textFill} tickLine={false} axisLine={false} fontSize={10} /><RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [value.toLocaleString(), name]} /><Legend /><Bar dataKey="low" name="Low" stackId="risk" fill={riskColors.Low} /><Bar dataKey="medium" name="Medium" stackId="risk" fill={riskColors.Medium} /><Bar dataKey="high" name="High" stackId="risk" fill={riskColors.High} /><Bar dataKey="unscored" name="Unscored" stackId="risk" fill="#94A3B8" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer> : <EmptyChart message="No transactions match the account and date filters." />}</div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4"><h3 className="text-sm font-bold text-fintech-text">Risk score trends by account</h3><p className="mt-0.5 text-xs text-fintech-muted">Daily average of stored risk scores on actual transaction dates</p></div>
          <div className="h-64">{accountTrendChart.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={accountTrendChart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}><CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" /><XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5)} stroke={textFill} tickLine={false} axisLine={false} fontSize={9} /><YAxis domain={[0, 100]} stroke={textFill} tickLine={false} axisLine={false} fontSize={10} /><RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [`${value.toFixed(1)} / 100`, name]} /><Legend />{displayedAccountIds.map((accountId, index) => <Line key={accountId} type="monotone" dataKey={accountId} name={accountId} stroke={accountColors[index % accountColors.length]} strokeWidth={2} dot={false} connectNulls={false} />)}</LineChart></ResponsiveContainer> : <EmptyChart message="No stored risk scores are available for the selected accounts and dates." />}</div>
          {selectedAccounts.some((account) => !account.has_sufficient_history) && <p className="mt-2 text-[10px] text-amber-700 dark:text-amber-300">Insufficient 14-day history: {selectedAccounts.filter((account) => !account.has_sufficient_history).map((account) => account.account_id).join(', ')}. Trend points, when available, show only recorded scores.</p>}
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm xl:col-span-2">
          <div className="mb-4"><h3 className="text-sm font-bold text-fintech-text">Transaction frequency by account</h3><p className="mt-0.5 text-xs text-fintech-muted">Daily transaction counts on actual ledger dates</p></div>
          <div className="h-64">{accountFrequencyChart.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={accountFrequencyChart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}><CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" /><XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5)} stroke={textFill} tickLine={false} axisLine={false} fontSize={9} /><YAxis allowDecimals={false} stroke={textFill} tickLine={false} axisLine={false} fontSize={10} /><RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [value.toLocaleString(), name]} /><Legend />{displayedAccountIds.map((accountId, index) => <Line key={accountId} type="monotone" dataKey={accountId} name={accountId} stroke={accountColors[index % accountColors.length]} strokeWidth={1.8} dot={false} />)}</LineChart></ResponsiveContainer> : <EmptyChart message="No dated transactions match the account and date filters." />}</div>
        </article>
      </section>

      <section aria-label="Financial analytics" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-fintech-text">Risk distribution</h3>
            <p className="mt-0.5 text-xs text-fintech-muted">Transactions across current risk tiers</p>
          </div>
          <div className="h-64">
            {loading ? <ChartSkeleton /> : noTransactions ? (
              <EmptyChart message="Risk distribution will appear after transactions are added." />
            ) : effectiveCharts?.risk_distribution?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={effectiveCharts.risk_distribution} dataKey="value" nameKey="name" innerRadius={66} outerRadius={94} paddingAngle={3} stroke={tooltipBg} strokeWidth={3}>
                    {effectiveCharts.risk_distribution.map((entry) => (
                      <Cell key={entry.name} fill={riskColors[entry.name as keyof typeof riskColors] || accentColor} />
                    ))}
                  </Pie>
                  <RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [value.toLocaleString(), 'Transactions']} />
                  <Legend verticalAlign="bottom" iconType="circle" formatter={(value) => <span style={{ color: textFill }}>{value}</span>} />
                </PieChart>
              </ResponsiveContainer>
            ) : <EmptyChart message="Risk distribution is not available yet." />}
          </div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-fintech-text">Transaction volume over time</h3>
            <p className="mt-0.5 text-xs text-fintech-muted">Daily ledger value · INR</p>
          </div>
          <div className="h-64">
            {loading ? <ChartSkeleton /> : effectiveCharts?.daily_volume?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={effectiveCharts.daily_volume} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="date" stroke={textFill} tickLine={false} axisLine={false} fontSize={11} />
                  <YAxis stroke={textFill} tickLine={false} axisLine={false} fontSize={11} tickFormatter={(value: number) => `₹${(value / 1000).toFixed(0)}k`} />
                  <RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [formatCurrency(value), 'Volume']} />
                  <Bar dataKey="amount" fill={accentColor} radius={[4, 4, 0, 0]} maxBarSize={38} />
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyChart message="Transaction volume will appear when ledger activity is available." />}
          </div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-fintech-text">Risk score trend</h3>
            <p className="mt-0.5 text-xs text-fintech-muted">Average score of alerts by transaction date</p>
          </div>
          <div className="h-64">
            {loading ? <ChartSkeleton /> : effectiveCharts?.risk_score_trend?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={effectiveCharts.risk_score_trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="date" stroke={textFill} tickLine={false} axisLine={false} fontSize={11} tickFormatter={(value: string) => value.slice(5)} />
                  <YAxis domain={[0, 100]} stroke={textFill} tickLine={false} axisLine={false} fontSize={11} />
                  <RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [`${value.toFixed(1)} / 100`, 'Average score']} />
                  <Line type="monotone" dataKey="average_score" name="Average score" stroke={riskTrendColors.high} strokeWidth={2.5} dot={{ r: 3, fill: riskTrendColors.high }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : <EmptyChart message="Risk score history will appear when alerts are generated." />}
          </div>
        </article>

        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-fintech-text">Transaction category distribution</h3>
            <p className="mt-0.5 text-xs text-fintech-muted">Debit and credit records in the ledger</p>
          </div>
          <div className="h-64">
            {loading ? <ChartSkeleton /> : effectiveCharts?.transaction_type_distribution?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={effectiveCharts.transaction_type_distribution} layout="vertical" margin={{ top: 8, right: 16, left: 12, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} horizontal={false} strokeDasharray="3 3" />
                  <XAxis type="number" stroke={textFill} tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
                  <YAxis type="category" dataKey="type" stroke={textFill} tickLine={false} axisLine={false} fontSize={11} width={62} />
                  <RechartsTooltip contentStyle={tooltipStyle} formatter={(value: number) => [value.toLocaleString(), 'Transactions']} />
                  <Bar dataKey="count" fill={accentColor} radius={[0, 4, 4, 0]} maxBarSize={34} />
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyChart message="Transaction categories will appear when ledger activity is available." />}
          </div>
        </article>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[0.8fr_1.7fr]">
        <article className="rounded-xl border border-fintech-border bg-fintech-card p-5 shadow-fintech-sm">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-fintech-text">Recent activity</h3>
              <p className="mt-0.5 text-xs text-fintech-muted">Latest ledger and case events</p>
            </div>
            <Clock3 className="h-4 w-4 text-fintech-muted" />
          </div>
          {loading ? (
            <div className="space-y-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="flex animate-pulse gap-3">
                  <div className="h-8 w-8 rounded-full bg-fintech-cardMuted" />
                  <div className="flex-1 space-y-2 py-1">
                    <div className="h-3 w-3/4 rounded bg-fintech-cardMuted" />
                    <div className="h-3 w-1/2 rounded bg-fintech-cardMuted" />
                  </div>
                </div>
              ))}
            </div>
          ) : recentActivity.length ? (
            <div className="divide-y divide-fintech-border">
              {recentActivity.map((item) => {
                const Icon = item.kind === 'alert' ? ShieldAlert : item.kind === 'investigation' ? SearchCode : ArrowLeftRight;
                const isHighlighted = Boolean(item.transactionId && highlightedTxIds[item.transactionId]);
                return (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.href)}
                    className={`flex w-full items-start gap-3 rounded-lg px-2 py-3 text-left first:pt-2 last:pb-2 ${isHighlighted ? 'animate-stream-highlight' : ''}`}
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fintech-cardMuted text-fintech-accent">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-fintech-text">{item.title}</span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-fintech-muted">{item.detail}</span>
                    </span>
                    <span className="shrink-0 pt-0.5 font-mono text-[10px] text-fintech-muted">{formatTimestamp(item.timestamp)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex min-h-40 flex-col items-center justify-center text-center">
              <Activity className="mb-2 h-5 w-5 text-fintech-muted" />
              <p className="text-xs font-semibold text-fintech-text">No recent activity</p>
              <p className="mt-1 max-w-xs text-[11px] text-fintech-muted">Import a transaction file to start populating your workspace.</p>
              <button onClick={() => uploadInputRef.current?.click()} className="mt-3 text-xs font-semibold text-fintech-accent hover:underline">
                Upload CSV
              </button>
            </div>
          )}
        </article>

        <article className="overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
          <div className="flex items-center justify-between gap-3 border-b border-fintech-border p-5">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-fintech-text">Latest risk alerts</h3>
                {streamEnabled && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    LIVE
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-fintech-muted">Recent cases requiring compliance attention</p>
            </div>
            <button
              onClick={() => navigate('/risk')}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-fintech-accent hover:underline"
            >
              View all <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-fintech-border">
                  <th className="px-4 py-3">Transaction</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Risk score</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-fintech-border">
                {loading ? (
                  Array.from({ length: 4 }, (_, index) => (
                    <tr key={index}>
                      {Array.from({ length: 6 }, (_, cell) => (
                        <td key={cell} className="px-4 py-4">
                          <div className="h-3 animate-pulse rounded bg-fintech-cardMuted" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : latestAlerts.length ? (
                  latestAlerts.map((alert) => {
                    const reasonTags = getRiskReasonTags(alert.triggered_rules, alert.explanation);
                    const isHighlighted = Boolean(highlightedTxIds[alert.transaction_id]);
                    return (
                      <tr
                        key={alert.id || alert.alert_id}
                        className={`transition-colors hover:bg-fintech-cardMuted/70 ${isHighlighted ? 'animate-stream-highlight' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <span className="block font-mono font-semibold text-fintech-text">{alert.transaction_id}</span>
                          <span className="mt-0.5 block font-mono text-[10px] text-fintech-muted">{alert.account_id}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-fintech-text">{formatCurrency(alert.amount, alert.currency || 'INR')}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={alert.risk_category === 'High' ? 'high' : alert.risk_category === 'Medium' ? 'medium' : 'low'} size="sm">
                              <span className="font-mono">{alert.risk_score}</span>&nbsp;· {alert.risk_category}
                            </Badge>
                            {reasonTags.slice(0, 2).map((tag) => (
                              <span
                                key={tag.id}
                                title={tag.title}
                                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${reasonTagClasses(tag.tone)}`}
                              >
                                {tag.label}
                              </span>
                            ))}
                            {reasonTags.length > 2 && (
                              <span className="font-mono text-[10px] text-fintech-muted" title={reasonTags.slice(2).map((t) => t.label).join(', ')}>
                                +{reasonTags.length - 2}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-fintech-muted">{alert.status}</td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-fintech-muted">{formatTimestamp(alert.updated_at || alert.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => navigate(`/investigations?tx=${alert.transaction_id}`)}
                            className="inline-flex items-center gap-1 rounded-md border border-fintech-border px-2.5 py-1.5 font-semibold text-fintech-accent hover:bg-fintech-cardMuted"
                          >
                            Review <ChevronRight className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="px-4 py-12">
                      <div className="flex flex-col items-center text-center">
                        <CheckCircle2 className="mb-2 h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                        <p className="text-xs font-semibold text-fintech-text">
                          {noTransactions ? 'No alerts yet' : 'No risk alerts found'}
                        </p>
                        <p className="mt-1 max-w-sm text-[11px] text-fintech-muted">
                          {noTransactions
                            ? 'Add transactions to begin risk monitoring.'
                            : 'No transactions currently meet the configured alert thresholds.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      {highRiskToasts.length > 0 && (
        <div
          aria-live="assertive"
          aria-label="Live high-risk alerts"
          className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
        >
          {highRiskToasts.map((toast) => (
            <div
              key={toast.id}
              role="alert"
              className="pointer-events-auto rounded-xl border border-rose-500/50 bg-fintech-card p-3.5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-500">
                    <ShieldAlert className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-rose-600 dark:text-rose-300">
                      High Risk Stream Alert · <span className="font-mono">{toast.riskScore}/100</span>
                    </p>
                    <p className="font-mono text-[11px] font-semibold text-fintech-text">
                      {toast.transactionId} · {formatCurrency(toast.amount, toast.currency)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHighRiskToasts((current) => current.filter((item) => item.id !== toast.id))}
                  aria-label="Dismiss high-risk toast"
                  className="rounded p-1 text-fintech-muted hover:text-fintech-text"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-fintech-muted">{toast.accountId}</span>
                {toast.reasonLabels.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {toast.reasonLabels.slice(0, 2).map((label) => (
                      <span
                        key={label}
                        className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="mt-2.5 flex justify-end border-t border-fintech-border pt-2">
                <button
                  type="button"
                  onClick={() => void escalateToastTransaction(toast)}
                  disabled={!isAnalyst || escalatingToastId === toast.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-600 transition-colors hover:bg-rose-500/25 disabled:opacity-50 dark:text-rose-300"
                >
                  {escalatingToastId === toast.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FolderPlus className="h-3 w-3" />}
                  {escalatingToastId === toast.id ? 'Escalating...' : 'Escalate to Case'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default OverviewPage;
