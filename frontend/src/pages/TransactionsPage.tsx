import React, { DragEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { TransactionInspectionDrawer } from '../components/transactions/TransactionInspectionDrawer';
import { useAuth } from '../contexts/AuthContext';
import { dashboardService } from '../services/dashboardService';
import { investigationService } from '../services/investigationService';
import { riskService } from '../services/riskService';
import { transactionService } from '../services/transactionService';
import { getRiskReasonTags, reasonTagClasses } from '../utils/riskReasons';
import { DashboardSummary, RiskAlert, Transaction, TransactionImportResponse } from '../types';

type RiskFilter = 'all' | 'High' | 'Medium' | 'Low' | 'unscored' | 'unavailable';
type SortKey =
  | 'transaction_id'
  | 'account_id'
  | 'transaction_date'
  | 'amount'
  | 'transaction_type'
  | 'merchant'
  | 'location'
  | 'risk'
  | 'status';
type SortDirection = 'asc' | 'desc';

const pageSize = 20;

const initialManualForm = {
  transaction_id: '',
  customer_id: '',
  account_id: '',
  amount: '',
  currency: '',
  transaction_type: 'debit',
  transaction_date: '',
  merchant: '',
  beneficiary_id: '',
  location: '',
  channel: '',
  transaction_status: '',
  description: '',
};

const getErrorMessage = (error: unknown, fallback: string): string => {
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

const getAllTransactions = async (): Promise<Transaction[]> => {
  const records: Transaction[] = [];
  let skip = 0;
  let total = 0;

  do {
    const response = await transactionService.getTransactions({ limit: 500, skip });
    total = response.total;
    if (response.transactions.length === 0) {
      if (skip < total) {
        throw new Error('The transaction service returned an incomplete ledger page.');
      }
      break;
    }
    records.push(...response.transactions);
    skip += response.transactions.length;
  } while (skip < total);

  return records;
};

const getAllRiskAlerts = async (): Promise<RiskAlert[]> => {
  const alerts: RiskAlert[] = [];
  let skip = 0;
  let total = 0;

  do {
    const response = await riskService.getAlerts({
      limit: 200,
      skip,
      sort_by: 'created_at',
    });
    total = response.total;
    if (response.alerts.length === 0) {
      if (skip < total) {
        throw new Error('The risk service returned an incomplete alert page.');
      }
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

const formatTimestamp = (value: string): string => {
  const timestamp = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(timestamp)) return value || 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp);
};

const csvCell = (value: string | number): string =>
  `"${String(value).replace(/"/g, '""')}"`;

export const TransactionsPage: React.FC = () => {
  const { isAnalyst } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [riskAlerts, setRiskAlerts] = useState<RiskAlert[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [riskLoadError, setRiskLoadError] = useState('');
  const [summaryLoadError, setSummaryLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [amountMin, setAmountMin] = useState('');
  const [amountMax, setAmountMax] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('transaction_date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [validationModalOpen, setValidationModalOpen] = useState(false);
  const [importReport, setImportReport] = useState<TransactionImportResponse | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [escalatingCase, setEscalatingCase] = useState(false);
  const [escalateError, setEscalateError] = useState('');
  const [manualForm, setManualForm] = useState(initialManualForm);
  const navigate = useNavigate();

  const loadTransactions = async () => {
    setLoading(true);
    setLoadError('');
    setRiskLoadError('');
    setSummaryLoadError('');

    try {
      const records = await getAllTransactions();
      setTransactions(records);
    } catch (error) {
      console.error('Failed to load transactions:', error);
      setLoadError(getErrorMessage(error, 'Could not load transaction records. Please try again.'));
    }

    try {
      setRiskAlerts(await getAllRiskAlerts());
    } catch (error) {
      console.error('Failed to load transaction risk details:', error);
      setRiskAlerts([]);
      setRiskLoadError(getErrorMessage(error, 'Risk levels and review statuses are unavailable.'));
    }

    try {
      setSummary(await dashboardService.getSummary());
    } catch (error) {
      console.error('Failed to load transaction summary:', error);
      setSummary(null);
      setSummaryLoadError(getErrorMessage(error, 'Transaction summary metrics are unavailable.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTransactions();
  }, []);

  const riskByTransaction = useMemo(() => {
    const lookup = new Map<string, RiskAlert>();
    for (const alert of riskAlerts) {
      const current = lookup.get(alert.transaction_id);
      if (!current || alert.risk_score > current.risk_score) {
        lookup.set(alert.transaction_id, alert);
      }
    }
    return lookup;
  }, [riskAlerts]);

  const filteredTransactions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const minimum = amountMin === '' ? null : Number(amountMin);
    const maximum = amountMax === '' ? null : Number(amountMax);

    const rows = transactions.filter((transaction) => {
      const alert = riskByTransaction.get(transaction.transaction_id);
      const riskCategory = transaction.risk_category || alert?.risk_category;
      const searchMatches =
        !query ||
        [
          transaction.transaction_id,
          transaction.customer_id,
          transaction.account_id,
          transaction.beneficiary_id,
          transaction.merchant,
          transaction.location,
          transaction.channel,
          transaction.transaction_status,
          transaction.description,
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query);
      const typeMatches = typeFilter === 'all' || transaction.transaction_type === typeFilter;
      const riskMatches =
        riskFilter === 'all' ||
        (riskFilter === 'unscored' && !riskCategory && !riskLoadError) ||
        (riskFilter === 'unavailable' && !riskCategory && Boolean(riskLoadError)) ||
        riskCategory === riskFilter;
      const transactionDay = transaction.transaction_date.slice(0, 10);
      const dateMatches = (!dateFrom || transactionDay >= dateFrom) && (!dateTo || transactionDay <= dateTo);
      const amountMatches =
        (minimum === null || !Number.isFinite(minimum) || transaction.amount >= minimum) &&
        (maximum === null || !Number.isFinite(maximum) || transaction.amount <= maximum);

      return searchMatches && typeMatches && riskMatches && dateMatches && amountMatches;
    });

    const compare = (left: Transaction, right: Transaction): number => {
      const leftAlert = riskByTransaction.get(left.transaction_id);
      const rightAlert = riskByTransaction.get(right.transaction_id);
      let result: number;

      if (sortKey === 'amount') {
        result = left.amount - right.amount;
      } else if (sortKey === 'risk') {
        result = (left.risk_score ?? leftAlert?.risk_score ?? -1) - (right.risk_score ?? rightAlert?.risk_score ?? -1);
      } else {
        const getValue = (transaction: Transaction, alert?: RiskAlert): string => {
          if (sortKey === 'status') return alert?.status || (riskLoadError ? 'Unavailable' : 'Not flagged');
          return String(transaction[sortKey]);
        };
        result = getValue(left, leftAlert).localeCompare(getValue(right, rightAlert), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }

      return sortDirection === 'asc' ? result : -result;
    };

    return rows.sort(compare);
  }, [
    transactions,
    riskByTransaction,
    search,
    typeFilter,
    riskFilter,
    dateFrom,
    dateTo,
    amountMin,
    amountMax,
    riskLoadError,
    sortKey,
    sortDirection,
  ]);

  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, riskFilter, dateFrom, dateTo, amountMin, amountMax]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const visibleTransactions = filteredTransactions.slice((page - 1) * pageSize, page * pageSize);

  const getRiskLabel = (transaction: Transaction): string => {
    const category = transaction.risk_category || riskByTransaction.get(transaction.transaction_id)?.risk_category;
    if (category) return category;
    return riskLoadError ? 'Unavailable' : 'Unscored';
  };

  const getStatusLabel = (transaction: Transaction): string => {
    if (riskLoadError) return 'Unavailable';
    return riskByTransaction.get(transaction.transaction_id)?.status || 'Not flagged';
  };

  const getRiskVariant = (label: string): 'low' | 'medium' | 'high' | 'neutral' =>
    label === 'Low' || label === 'Medium' || label === 'High' ? label.toLowerCase() as 'low' | 'medium' | 'high' : 'neutral';

  const getStatusVariant = (status: string): 'success' | 'warning' | 'danger' | 'neutral' | 'info' => {
    if (status === 'Resolved') return 'success';
    if (status === 'Under Investigation') return 'warning';
    if (status === 'Pending Review') return 'danger';
    if (status === 'Dismissed' || status === 'Not flagged') return 'neutral';
    return 'info';
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  };

  const sortHeader = (key: SortKey, label: string) => (
    <button
      type="button"
      onClick={() => toggleSort(key)}
      className="inline-flex items-center gap-1 whitespace-nowrap font-semibold hover:text-fintech-text"
      aria-label={`Sort by ${label}${sortKey === key ? `, currently ${sortDirection === 'asc' ? 'ascending' : 'descending'}` : ''}`}
    >
      {label}
      {sortKey === key ? (
        sortDirection === 'asc' ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />
      ) : (
        <ChevronDown className="h-3.5 w-3.5 opacity-30" />
      )}
    </button>
  );

  const clearFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setRiskFilter('all');
    setDateFrom('');
    setDateTo('');
    setAmountMin('');
    setAmountMax('');
  };

  const handleDownloadSampleCSV = async () => {
    try {
      setActionError('');
      const blob = await transactionService.downloadSampleCSV();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'sample_transactions.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
    } catch (error) {
      console.error('Failed to download sample CSV:', error);
      setActionError(getErrorMessage(error, 'Failed to download the sample CSV.'));
    }
  };

  const handleLoadDemoData = async () => {
    try {
      setIsUploading(true);
      setActionError('');
      setActionSuccess('');
      const report = await transactionService.loadDemoData();
      setImportReport(report);
      setValidationModalOpen(true);
      setActionSuccess(`Demo dataset processed: ${report.imported_count} transactions imported.`);
      await loadTransactions();
    } catch (error) {
      console.error('Failed to load demo transactions:', error);
      setActionError(getErrorMessage(error, 'Failed to load the official demo dataset.'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFile) return;

    try {
      setIsUploading(true);
      setUploadProgress(0);
      setActionError('');
      setActionSuccess('');
      const report = await transactionService.uploadCSV(selectedFile, setUploadProgress);
      setImportReport(report);
      setUploadModalOpen(false);
      setValidationModalOpen(true);
      setSelectedFile(null);
      setPage(1);
      setActionSuccess(`Import completed: ${report.imported_count} transactions imported.`);
      await loadTransactions();
    } catch (error) {
      console.error('Failed to upload transaction CSV:', error);
      setActionError(getErrorMessage(error, 'Failed to upload the CSV file.'));
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleAnalyzeTransactions = async () => {
    try {
      setIsAnalyzing(true);
      setActionError('');
      setActionSuccess('');
      const result = await riskService.analyzeRisk();
      await loadTransactions();
      setActionSuccess(
        `Risk analysis completed for ${result.total_analyzed} transactions. ${result.new_alerts} new alerts created.`,
      );
    } catch (error) {
      console.error('Failed to analyze transactions:', error);
      setActionError(getErrorMessage(error, 'Risk analysis failed. Please try again.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  const selectCsvFile = (file?: File) => {
    if (!file) return;
    setActionError('');
    if (!file.name.toLocaleLowerCase().endsWith('.csv')) {
      setSelectedFile(null);
      setActionError('Choose a CSV file. Other file formats are not supported.');
      return;
    }
    setSelectedFile(file);
  };

  const handleFileDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    selectCsvFile(event.dataTransfer.files[0]);
  };

  const exportFilteredCSV = () => {
    const headers = [
      'Transaction ID',
      'Customer ID',
      'Account ID',
      'Date',
      'Amount',
      'Currency',
      'Transaction Type',
      'Merchant',
      'Beneficiary ID',
      'Location',
      'Channel',
      'Transaction Status',
      'Risk Level',
      'Risk Score',
      'Status',
      'Description',
    ];
    const rows = filteredTransactions.map((transaction) => {
      const alert = riskByTransaction.get(transaction.transaction_id);
      return [
        transaction.transaction_id,
        transaction.customer_id || '',
        transaction.account_id,
        transaction.transaction_date,
        transaction.amount,
        transaction.currency || 'INR',
        transaction.transaction_type,
        transaction.merchant,
        transaction.beneficiary_id || '',
        transaction.location,
        transaction.channel || '',
        transaction.transaction_status || '',
        getRiskLabel(transaction),
        transaction.risk_score ?? alert?.risk_score ?? '',
        getStatusLabel(transaction),
        transaction.description,
      ];
    });
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'finrisk-filtered-transactions.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const handleManualSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number.parseFloat(manualForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError('Amount must be greater than zero.');
      return;
    }

    try {
      setIsUploading(true);
      setActionError('');
      setActionSuccess('');
      const transactionId = manualForm.transaction_id;
      await transactionService.createTransaction({
        transaction_id: manualForm.transaction_id.trim(),
        customer_id: manualForm.customer_id.trim() || undefined,
        account_id: manualForm.account_id.trim(),
        amount,
        currency: manualForm.currency.trim().toUpperCase() || undefined,
        transaction_type: manualForm.transaction_type as 'debit' | 'credit',
        transaction_date:
          manualForm.transaction_date || new Date().toISOString().replace('T', ' ').substring(0, 19),
        merchant: manualForm.merchant.trim() || undefined,
        beneficiary_id: manualForm.beneficiary_id.trim() || undefined,
        location: manualForm.location.trim() || undefined,
        channel: manualForm.channel.trim() || undefined,
        transaction_status: manualForm.transaction_status.trim() || undefined,
        description: manualForm.description.trim(),
      });
      setManualModalOpen(false);
      setManualForm(initialManualForm);
      setPage(1);
      setActionSuccess(`Transaction ${transactionId} added and analyzed.`);
      await loadTransactions();
    } catch (error) {
      console.error('Failed to create transaction:', error);
      setActionError(getErrorMessage(error, 'Failed to create the transaction.'));
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="page-content space-y-6">
      <section className="flex flex-col gap-4 border-b border-fintech-border pb-5 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <div className="flex items-center gap-2 text-fintech-accent">
            <ArrowLeftRight className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">Ledger management</span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-fintech-text">Transactions</h2>
          <p className="mt-1 max-w-2xl text-xs text-fintech-muted">
            Review, validate, and investigate financial activity from your account ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadSampleCSV()}
            className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 dark:hover:bg-slate-800"
            title="Download the official 130-record synthetic CSV"
          >
            <Download className="h-3.5 w-3.5 text-fintech-accent" />
            Sample CSV
          </button>
          <button
            type="button"
            onClick={() => void handleLoadDemoData()}
            disabled={!isAnalyst || isUploading || isAnalyzing}
            className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-slate-800"
            title="Import the official demo dataset from the backend"
          >
            {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5 text-fintech-accent" />}
            Load Demo Data
          </button>
          <button
            type="button"
            onClick={() => void handleAnalyzeTransactions()}
            disabled={!isAnalyst || isAnalyzing || isUploading}
            className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-slate-800"
          >
            {isAnalyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5 text-fintech-accent" />}
            Analyze Transactions
          </button>
          <button
            type="button"
            onClick={() => {
              setActionError('');
              setUploadModalOpen(true);
            }}
            disabled={!isAnalyst || isUploading || isAnalyzing}
            className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-fintech-accentHover disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload CSV
          </button>
          <button
            type="button"
            onClick={() => setManualModalOpen(true)}
            disabled={!isAnalyst || isUploading || isAnalyzing}
            className="inline-flex items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Transaction
          </button>
        </div>
      </section>

      {(actionSuccess || actionError || loadError || riskLoadError || summaryLoadError) && (
        <div className="space-y-2">
          {actionSuccess && (
            <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
              <span className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{actionSuccess}</span>
              <button type="button" onClick={() => setActionSuccess('')} aria-label="Dismiss success message"><X className="h-4 w-4" /></button>
            </div>
          )}
          {(actionError || loadError) && (
            <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
              <span className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{actionError || loadError}</span>
              <button type="button" onClick={() => { setActionError(''); setLoadError(''); }} aria-label="Dismiss error message"><X className="h-4 w-4" /></button>
            </div>
          )}
          {riskLoadError && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Transactions loaded, but risk and review data could not be retrieved. {riskLoadError}</span>
            </div>
          )}
          {summaryLoadError && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{summaryLoadError}</span>
            </div>
          )}
        </div>
      )}

      <section aria-label="Transaction ledger metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Transactions in ledger</p>
          <p className="mt-1 font-mono text-2xl font-bold text-fintech-text">{loading ? '—' : transactions.length.toLocaleString()}</p>
          <p className="mt-1 text-[10px] text-fintech-muted">Loaded from your account</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Transaction value by currency</p>
          <p className="mt-1 font-mono text-sm font-bold text-fintech-text">
            {loading ? '—' : Object.keys(summary?.total_volume_by_currency || {}).length
              ? Object.entries(summary?.total_volume_by_currency || {})
                .map(([currency, value]) => formatCurrency(value, currency))
                .join(' · ')
              : 'No transaction value'}
          </p>
          <p className="mt-1 text-[10px] text-fintech-muted">Currencies are not combined</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Successful status</p>
          <p className="mt-1 text-2xl font-bold text-fintech-text">{loading || !summary ? '—' : summary.successful_transactions.toLocaleString()}</p>
          <p className="mt-1 text-[10px] text-fintech-muted">Completed or settled transactions</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Failed status</p>
          <p className="mt-1 text-2xl font-bold text-fintech-text">{loading || !summary ? '—' : summary.failed_transactions.toLocaleString()}</p>
          <p className="mt-1 text-[10px] text-fintech-muted">Failed, declined or rejected</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Import duplicates / invalid</p>
          <p className="mt-1 text-2xl font-bold text-fintech-text">
            {loading || !summary ? '—' : `${summary.duplicate_records.toLocaleString()} / ${summary.invalid_records.toLocaleString()}`}
          </p>
          <p className="mt-1 text-[10px] text-fintech-muted">Cumulative import outcomes</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Matching filters</p>
          <p className="mt-1 text-2xl font-bold text-fintech-text">{loading ? '—' : filteredTransactions.length.toLocaleString()}</p>
          <p className="mt-1 text-[10px] text-fintech-muted">Records in the current result set</p>
        </div>
        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">Most recent import</p>
          <p className="mt-1 text-2xl font-bold text-fintech-text">
            {importReport ? importReport.imported_count.toLocaleString() : '—'}
          </p>
          <p className="mt-1 text-[10px] text-fintech-muted">
            {importReport ? 'Transactions accepted from the last import' : 'No import result in this session'}
          </p>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="relative block w-full lg:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fintech-muted" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search ID, account, merchant, location..."
              aria-label="Search transactions"
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-2 pl-9 pr-3 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none focus:ring-1 focus:ring-fintech-accent"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fintech-muted">
              <Filter className="h-3.5 w-3.5" /> Filters
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-md px-2 py-1.5 text-xs font-semibold text-fintech-accent hover:bg-fintech-accent/10"
            >
              Clear filters
            </button>
            <button
              type="button"
              onClick={exportFilteredCSV}
              disabled={filteredTransactions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-text transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5 text-fintech-accent" />
              Export filtered CSV
            </button>
            <button
              type="button"
              onClick={() => void loadTransactions()}
              disabled={loading}
              aria-label="Refresh transaction data"
              className="rounded-lg border border-fintech-border p-2 text-fintech-muted transition-colors hover:bg-slate-50 hover:text-fintech-text disabled:opacity-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Risk level</span>
            <select
              value={riskFilter}
              onChange={(event) => setRiskFilter(event.target.value as RiskFilter)}
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text focus:border-fintech-accent focus:outline-none"
            >
              <option value="all">All risk levels</option>
              <option value="High">High risk</option>
              <option value="Medium">Medium risk</option>
              <option value="Low">Low risk</option>
              <option value="unscored">Unscored</option>
              {riskLoadError && <option value="unavailable">Unavailable</option>}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Transaction type</span>
            <select
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text focus:border-fintech-accent focus:outline-none"
            >
              <option value="all">All types</option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Date from</span>
            <span className="relative block">
              <CalendarDays className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fintech-muted" />
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => setDateFrom(event.target.value)}
                aria-label="Date from"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-2 text-xs text-fintech-text focus:border-fintech-accent focus:outline-none"
              />
            </span>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Date to</span>
            <span className="relative block">
              <CalendarDays className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fintech-muted" />
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => setDateTo(event.target.value)}
                aria-label="Date to"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-2 text-xs text-fintech-text focus:border-fintech-accent focus:outline-none"
              />
            </span>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Amount min (native currency units)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amountMin}
              onChange={(event) => setAmountMin(event.target.value)}
              placeholder="No minimum"
              aria-label="Minimum transaction amount"
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium text-fintech-muted">Amount max (native currency units)</span>
            <input
              type="number"
              min={amountMin || '0'}
              step="0.01"
              value={amountMax}
              onChange={(event) => setAmountMax(event.target.value)}
              placeholder="No maximum"
              aria-label="Maximum transaction amount"
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-2 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
            />
          </label>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
        <div className="flex flex-col gap-1 border-b border-fintech-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-fintech-text">Transaction ledger</h3>
            <p className="mt-0.5 text-[10px] text-fintech-muted">
              {loading ? 'Loading account activity...' : `${filteredTransactions.length.toLocaleString()} matching records`}
            </p>
          </div>
          <span className="text-[10px] text-fintech-muted">Select a transaction ID to inspect its details</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-fintech-border bg-slate-50/70 text-fintech-muted dark:bg-slate-800/40">
                <th scope="col" className="px-4 py-3">{sortHeader('transaction_id', 'Transaction ID')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('account_id', 'Account ID')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('transaction_date', 'Date')}</th>
                <th scope="col" className="px-4 py-3 text-right">{sortHeader('amount', 'Amount')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('transaction_type', 'Type')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('merchant', 'Merchant')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('location', 'Location')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('risk', 'Risk level')}</th>
                <th scope="col" className="px-4 py-3">{sortHeader('status', 'Status')}</th>
                <th scope="col" className="px-4 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fintech-border">
              {loading ? (
                Array.from({ length: 5 }, (_, index) => (
                  <tr key={index} className="animate-pulse">
                    <td colSpan={10} className="px-4 py-4">
                      <div className="h-3 rounded bg-fintech-cardMuted" />
                    </td>
                  </tr>
                ))
              ) : visibleTransactions.length > 0 ? (
                visibleTransactions.map((transaction) => {
                  const riskLabel = getRiskLabel(transaction);
                  const statusLabel = getStatusLabel(transaction);
                  const linkedAlert = riskByTransaction.get(transaction.transaction_id);
                  const effectiveScore = transaction.risk_score ?? linkedAlert?.risk_score;
                  const reasonTags = getRiskReasonTags(
                    transaction.risk_triggered_rules?.length ? transaction.risk_triggered_rules : linkedAlert?.triggered_rules,
                    transaction.risk_explanation || linkedAlert?.explanation,
                  );
                  return (
                    <tr
                      key={transaction.id || transaction.transaction_id}
                      onClick={() => setSelectedTransaction(transaction)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 font-mono font-medium text-fintech-text">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedTransaction(transaction);
                          }}
                          className="text-left text-fintech-accent hover:underline"
                        >
                          {transaction.transaction_id}
                        </button>
                      </td>
                      <td className="px-4 py-3 font-mono text-fintech-muted">{transaction.account_id}</td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-fintech-muted">{formatTimestamp(transaction.transaction_date)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-fintech-text">{formatCurrency(transaction.amount, transaction.currency || 'INR')}</td>
                      <td className="px-4 py-3">
                        <Badge variant={transaction.transaction_type === 'credit' ? 'success' : 'neutral'} size="sm">
                          {transaction.transaction_type.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="max-w-[180px] truncate px-4 py-3 font-medium text-fintech-text" title={transaction.merchant}>{transaction.merchant}</td>
                      <td className="max-w-[140px] truncate px-4 py-3 text-fintech-muted" title={transaction.location}>{transaction.location}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={getRiskVariant(riskLabel)} size="sm">
                            {riskLabel}
                            {effectiveScore !== null && effectiveScore !== undefined && (
                              <span className="ml-1 font-mono opacity-80">{effectiveScore}</span>
                            )}
                          </Badge>
                          {reasonTags.slice(0, 2).map((tag) => (
                            <span
                              key={tag.id}
                              title={tag.title}
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${reasonTagClasses(tag.tone)}`}
                            >
                              {tag.label}
                            </span>
                          ))}
                          {reasonTags.length > 2 && (
                            <span
                              className="font-mono text-[10px] text-fintech-muted"
                              title={reasonTags.slice(2).map((t) => t.label).join(', ')}
                            >
                              +{reasonTags.length - 2}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3"><Badge variant={getStatusVariant(statusLabel)} size="sm">{statusLabel}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedTransaction(transaction);
                          }}
                          aria-label={`View details for ${transaction.transaction_id}`}
                          className="inline-flex items-center gap-1 rounded-md border border-fintech-border px-2 py-1 text-[10px] font-semibold text-fintech-muted transition-colors hover:bg-slate-100 hover:text-fintech-text dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3 w-3" /> View
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={10} className="px-4 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center">
                      <FileSpreadsheet className="h-8 w-8 text-fintech-muted/60" />
                      <p className="mt-3 text-sm font-semibold text-fintech-text">
                        {transactions.length === 0 ? 'No transactions in this ledger' : 'No matching transactions'}
                      </p>
                      <p className="mt-1 text-xs text-fintech-muted">
                        {transactions.length === 0
                          ? 'Upload a CSV or load the official demo dataset to populate this account.'
                          : 'Adjust or clear the search and filters to view other records.'}
                      </p>
                      {transactions.length > 0 ? (
                        <button type="button" onClick={clearFilters} className="mt-3 text-xs font-semibold text-fintech-accent hover:underline">
                          Clear all filters
                        </button>
                      ) : (
                        <button type="button" onClick={() => setUploadModalOpen(true)} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-fintech-accent px-3 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover">
                          <Upload className="h-3.5 w-3.5" /> Upload CSV
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-3 border-t border-fintech-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-fintech-muted">
            Showing {filteredTransactions.length === 0 ? 0 : (page - 1) * pageSize + 1}
            {' '}to {Math.min(page * pageSize, filteredTransactions.length)}
            {' '}of {filteredTransactions.length.toLocaleString()} records
          </span>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || loading}
              aria-label="Previous page"
              className="rounded-lg border border-fintech-border p-1.5 text-fintech-muted transition-colors hover:text-fintech-text disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-24 text-center text-xs font-semibold text-fintech-text">Page {page} of {totalPages}</span>
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages || loading}
              aria-label="Next page"
              className="rounded-lg border border-fintech-border p-1.5 text-fintech-muted transition-colors hover:text-fintech-text disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      <Modal
        isOpen={uploadModalOpen}
        onClose={() => {
          if (!isUploading) {
            setUploadModalOpen(false);
            setSelectedFile(null);
          }
        }}
        title="Import transactions"
        subtitle="Upload a CSV file to validate and add records to your ledger."
        maxWidth="lg"
      >
        <form onSubmit={handleFileUpload} className="space-y-4">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
            }}
            onDrop={handleFileDrop}
            className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
              dragActive ? 'border-fintech-accent bg-fintech-accent/5' : 'border-fintech-border hover:border-fintech-accent/60'
            }`}
          >
            <input
              id="transaction-csv-file"
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(event) => {
                selectCsvFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <FileSpreadsheet className="mx-auto h-8 w-8 text-fintech-accent" />
            <p className="mt-3 text-sm font-semibold text-fintech-text">Drag and drop your CSV file here</p>
            <p className="mt-1 text-xs text-fintech-muted">or choose a file from your device</p>
            <label
              htmlFor="transaction-csv-file"
              className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-text hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" /> Browse files
            </label>
            <p className="mt-4 text-left text-[10px] leading-relaxed text-fintech-muted">
              Expected columns include transaction_id, account_id, transaction_date, amount, transaction_type, merchant, location, and description.
            </p>
          </div>

          {selectedFile && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2.5 text-xs">
              <span className="min-w-0 truncate font-semibold text-fintech-text">{selectedFile.name}</span>
              <div className="flex shrink-0 items-center gap-3 text-fintech-muted">
                <span>{(selectedFile.size / 1024).toFixed(1)} KB</span>
                <button type="button" onClick={() => setSelectedFile(null)} aria-label="Remove selected file" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-700">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {actionError && <p role="alert" className="text-xs text-fintech-danger">{actionError}</p>}

          {isUploading && selectedFile && (
            <div aria-live="polite" className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-fintech-muted">
                <span>{uploadProgress >= 100 ? 'Upload complete; validating and importing rows...' : 'Uploading CSV...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-fintech-cardMuted">
                <div className="h-full rounded-full bg-fintech-accent transition-[width]" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-fintech-border pt-4">
            <button
              type="button"
              onClick={() => {
                setUploadModalOpen(false);
                setSelectedFile(null);
              }}
              disabled={isUploading}
              className="rounded-lg border border-fintech-border px-3.5 py-2 text-xs font-semibold text-fintech-muted hover:text-fintech-text disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || isUploading}
              className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-fintech-accentHover disabled:opacity-50"
            >
              {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {isUploading ? 'Importing...' : 'Import CSV'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={validationModalOpen}
        onClose={() => setValidationModalOpen(false)}
        title="Import results"
        subtitle="The backend validation report for this import."
        maxWidth="2xl"
      >
        {importReport && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Rows processed', value: importReport.total_processed, tone: 'text-fintech-text' },
                { label: 'Imported', value: importReport.imported_count, tone: 'text-emerald-700 dark:text-emerald-300' },
                { label: 'Duplicates', value: importReport.skipped_duplicates, tone: 'text-amber-700 dark:text-amber-300' },
                { label: 'Rejected', value: importReport.invalid_count, tone: 'text-rose-700 dark:text-rose-300' },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-fintech-border bg-fintech-bg p-3 text-center">
                  <span className="text-[10px] font-semibold uppercase text-fintech-muted">{item.label}</span>
                  <p className={`mt-1 text-lg font-bold ${item.tone}`}>{item.value.toLocaleString()}</p>
                </div>
              ))}
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-[11px] leading-relaxed text-blue-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Accepted transactions are saved to your account and analyzed by the backend risk engine. Duplicate IDs are skipped; invalid rows are excluded and listed below.
                {' '}New alerts created: <strong>{importReport.analyzed_alerts_count}</strong>.
              </p>
            </div>

            {importReport.errors.length > 0 ? (
              <div>
                <h4 className="mb-2 font-semibold text-fintech-text">Validation issues ({importReport.errors.length})</h4>
                <div className="max-h-64 overflow-auto rounded-lg border border-fintech-border">
                  <table className="w-full min-w-[480px] text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-fintech-muted dark:bg-slate-800">
                      <tr>
                        <th className="px-3 py-2">CSV row</th>
                        <th className="px-3 py-2">Transaction ID</th>
                        <th className="px-3 py-2">Field</th>
                        <th className="px-3 py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-fintech-border">
                      {importReport.errors.map((error, index) => (
                        <tr key={`${error.row}-${error.transaction_id || 'missing'}-${index}`}>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-fintech-muted">{error.row}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-fintech-text">{error.transaction_id || '—'}</td>
                          <td className="px-3 py-2 text-fintech-muted">{error.field || '—'}</td>
                          <td className="px-3 py-2 text-rose-700 dark:text-rose-300">{error.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
                No validation issues were reported.
              </p>
            )}

            <div className="flex justify-end border-t border-fintech-border pt-3">
              <button type="button" onClick={() => setValidationModalOpen(false)} className="rounded-lg bg-fintech-accent px-4 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover">
                Close results
              </button>
            </div>
          </div>
        )}
      </Modal>

      <TransactionInspectionDrawer
        transaction={selectedTransaction}
        alert={selectedTransaction ? riskByTransaction.get(selectedTransaction.transaction_id) : undefined}
        riskLabel={selectedTransaction ? getRiskLabel(selectedTransaction) : 'Unscored'}
        statusLabel={selectedTransaction ? getStatusLabel(selectedTransaction) : 'Not flagged'}
        isAnalyst={isAnalyst}
        escalating={escalatingCase}
        escalateError={escalateError}
        onClose={() => {
          setEscalateError('');
          setSelectedTransaction(null);
        }}
        onAskAI={(transaction, structuredPrompt) => {
          setSelectedTransaction(null);
          navigate(`/assistant?tx=${encodeURIComponent(transaction.transaction_id)}`, {
            state: {
              autoAskPrompt: structuredPrompt,
              transactionId: transaction.transaction_id,
              newChat: true,
            },
          });
        }}
        onEscalateToCase={async (transaction, alert) => {
          setEscalatingCase(true);
          setEscalateError('');
          try {
            let currentTx = transaction;
            let currentAlert = alert;
            if (currentTx.risk_score === null || currentTx.risk_score === undefined) {
              await riskService.analyzeRisk();
              currentTx = await transactionService.getTransactionById(transaction.transaction_id);
              const alertRes = await riskService.getAlerts({ search: transaction.transaction_id, limit: 10 });
              currentAlert = alertRes.alerts.find((a) => a.transaction_id === transaction.transaction_id);
            }
            const triggered = currentTx.risk_triggered_rules?.length
              ? currentTx.risk_triggered_rules
              : currentAlert?.triggered_rules || [];
            const effectiveCategory = currentTx.risk_category || currentAlert?.risk_category || 'Medium';
            const effectiveScore = currentTx.risk_score ?? currentAlert?.risk_score ?? 0;
            const rulesNote = triggered.length
              ? triggered.map((r) => `- ${r.rule_name} (${r.rule_id}, +${r.weight} pts): ${r.description}`).join('\n')
              : 'No triggered rules attached.';

            const created = await investigationService.createInvestigation({
              investigation_type: 'Transaction',
              transaction_id: currentTx.transaction_id,
              account_id: currentTx.account_id,
              alert_id: currentAlert?.alert_id,
              status: 'Under Investigation',
              priority: effectiveCategory === 'High' ? 'High' : effectiveCategory === 'Medium' ? 'Medium' : 'Low',
              title: `Escalated Review: ${currentTx.transaction_id} (${effectiveCategory} ${effectiveScore}/100)`,
              description: currentTx.risk_explanation || currentAlert?.explanation || `Escalated from transaction ledger inspection for ${currentTx.transaction_id}.`,
              notes: `Escalated via 1-Click Drawer.\nRisk Score: ${effectiveScore}/100 (${effectiveCategory})\nTriggered Rules:\n${rulesNote}`,
            });
            setSelectedTransaction(null);
            navigate(`/investigations/${encodeURIComponent(created.investigation_id)}`);
          } catch (error) {
            if (isAxiosError(error) && error.response?.status === 409) {
              try {
                const existing = await investigationService.getInvestigations({ search: transaction.transaction_id, limit: 10 });
                const match = existing.investigations.find((item) => item.transaction_id === transaction.transaction_id);
                if (match) {
                  setSelectedTransaction(null);
                  navigate(`/investigations/${encodeURIComponent(match.investigation_id)}`);
                  return;
                }
              } catch {
                // Fall through to error message
              }
            }
            setEscalateError(getErrorMessage(error, 'Could not escalate transaction to an investigation case.'));
          } finally {
            setEscalatingCase(false);
          }
        }}
      />

      <Modal
        isOpen={manualModalOpen}
        onClose={() => setManualModalOpen(false)}
        title="Add transaction"
        subtitle="Create a ledger entry and run automated risk analysis."
        maxWidth="lg"
      >
        <form onSubmit={handleManualSubmit} className="space-y-3 text-xs">
          <label className="block">
            <span className="mb-1 block font-semibold text-fintech-text">Transaction ID</span>
            <input
              type="text"
              value={manualForm.transaction_id}
              onChange={(event) => setManualForm({ ...manualForm, transaction_id: event.target.value })}
              placeholder="e.g. TXN-9999"
              required
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Customer ID (optional)</span>
              <input
                type="text"
                value={manualForm.customer_id}
                onChange={(event) => setManualForm({ ...manualForm, customer_id: event.target.value })}
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Currency code (optional)</span>
              <input
                type="text"
                maxLength={3}
                value={manualForm.currency}
                onChange={(event) => setManualForm({ ...manualForm, currency: event.target.value.toUpperCase() })}
                placeholder="INR"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Account ID</span>
              <input
                type="text"
                value={manualForm.account_id}
                onChange={(event) => setManualForm({ ...manualForm, account_id: event.target.value })}
                placeholder="e.g. DEMO-ACC-002"
                required
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Amount</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={manualForm.amount}
                onChange={(event) => setManualForm({ ...manualForm, amount: event.target.value })}
                required
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Type</span>
              <select
                value={manualForm.transaction_type}
                onChange={(event) => setManualForm({ ...manualForm, transaction_type: event.target.value })}
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              >
                <option value="debit">Debit</option>
                <option value="credit">Credit</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Date and time</span>
              <input
                type="text"
                value={manualForm.transaction_date}
                onChange={(event) => setManualForm({ ...manualForm, transaction_date: event.target.value })}
                placeholder="YYYY-MM-DD HH:MM:SS"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Beneficiary ID (optional)</span>
              <input
                type="text"
                value={manualForm.beneficiary_id}
                onChange={(event) => setManualForm({ ...manualForm, beneficiary_id: event.target.value })}
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Channel (optional)</span>
              <input
                type="text"
                value={manualForm.channel}
                onChange={(event) => setManualForm({ ...manualForm, channel: event.target.value })}
                placeholder="Online, branch, ATM..."
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Transaction status (optional)</span>
              <input
                type="text"
                value={manualForm.transaction_status}
                onChange={(event) => setManualForm({ ...manualForm, transaction_status: event.target.value })}
                placeholder="successful, failed, pending..."
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Merchant</span>
              <input
                type="text"
                value={manualForm.merchant}
                onChange={(event) => setManualForm({ ...manualForm, merchant: event.target.value })}
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold text-fintech-text">Location</span>
              <input
                type="text"
                value={manualForm.location}
                onChange={(event) => setManualForm({ ...manualForm, location: event.target.value })}
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block font-semibold text-fintech-text">Description</span>
            <input
              type="text"
              value={manualForm.description}
              onChange={(event) => setManualForm({ ...manualForm, description: event.target.value })}
              required
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"
            />
          </label>
          {actionError && <p role="alert" className="text-xs text-fintech-danger">{actionError}</p>}
          <div className="flex justify-end gap-2 border-t border-fintech-border pt-4">
            <button type="button" onClick={() => setManualModalOpen(false)} className="rounded-lg border border-fintech-border px-3.5 py-2 text-xs font-semibold text-fintech-muted hover:text-fintech-text">
              Cancel
            </button>
            <button type="submit" disabled={isUploading} className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50">
              {isUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Save transaction
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
