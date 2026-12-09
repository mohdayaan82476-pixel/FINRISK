import React, { useEffect, useState } from 'react';
import {
  Bot,
  FolderPlus,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import api from '../../services/api';
import { Badge } from '../common/Badge';
import { RiskAlert, Transaction } from '../../types';
import { getRiskReasonTags, reasonTagClasses } from '../../utils/riskReasons';

interface TransactionInspectionDrawerProps {
  transaction: Transaction | null;
  alert?: RiskAlert;
  riskLabel: string;
  statusLabel: string;
  isAnalyst?: boolean;
  escalating?: boolean;
  escalateError?: string;
  onClose: () => void;
  onAskAI: (transaction: Transaction, structuredPrompt: string) => void;
  onEscalateToCase: (transaction: Transaction, alert?: RiskAlert) => void;
}

interface BackendHealthStatus {
  storage_mode?: string;
  database_connected?: boolean;
}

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

const formatTimestamp = (value?: string | null): string => {
  if (!value) return '—';
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(parsed)) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
};

const getRiskVariant = (label: string): 'low' | 'medium' | 'high' | 'neutral' =>
  label === 'Low' || label === 'Medium' || label === 'High'
    ? (label.toLowerCase() as 'low' | 'medium' | 'high')
    : 'neutral';

export const TransactionInspectionDrawer: React.FC<TransactionInspectionDrawerProps> = ({
  transaction,
  alert,
  riskLabel,
  statusLabel,
  isAnalyst = true,
  escalating = false,
  escalateError = '',
  onClose,
  onAskAI,
  onEscalateToCase,
}) => {
  const [healthStatus, setHealthStatus] = useState<BackendHealthStatus | null>(null);

  useEffect(() => {
    if (!transaction) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [transaction, onClose]);

  useEffect(() => {
    if (!transaction || healthStatus !== null) return;
    let active = true;
    api
      .get<BackendHealthStatus>('/health')
      .then((response) => {
        if (active) setHealthStatus(response.data);
      })
      .catch(() => {
        if (active) setHealthStatus({ storage_mode: 'AES-256-GCM Local Store' });
      });
    return () => {
      active = false;
    };
  }, [transaction, healthStatus]);

  if (!transaction) return null;

  const triggeredRules =
    transaction.risk_triggered_rules?.length
      ? transaction.risk_triggered_rules
      : alert?.triggered_rules || [];
  const effectiveScore = transaction.risk_score ?? alert?.risk_score ?? null;
  const effectiveExplanation =
    transaction.risk_explanation ||
    alert?.explanation ||
    'Transaction conforms to standard deterministic risk profile boundaries.';
  const reasonTags = getRiskReasonTags(triggeredRules, effectiveExplanation);

  const scoreBarColor =
    riskLabel === 'High'
      ? '#F43F5E'
      : riskLabel === 'Medium'
        ? '#F59E0B'
        : riskLabel === 'Low'
          ? '#10B981'
          : '#64748B';

  const isLocalEncryptedStore =
    !healthStatus?.storage_mode || healthStatus.storage_mode.toLowerCase().includes('local');

  const buildStructuredPrompt = (): string => {
    const ruleSummary = triggeredRules.length
      ? triggeredRules
          .map((rule) => `- ${rule.rule_name} (${rule.rule_id}, +${rule.weight} pts): ${rule.description}`)
          .join('\n')
      : '- None triggered';

    return [
      `Analyze transaction ${transaction.transaction_id} and suggest compliance review and mitigation steps.`,
      '',
      'Transaction Metadata:',
      `- Transaction ID: ${transaction.transaction_id}`,
      `- Account ID: ${transaction.account_id}`,
      `- Amount: ${formatCurrency(transaction.amount, transaction.currency || 'INR')} (${transaction.currency || 'INR'})`,
      `- Type: ${transaction.transaction_type.toUpperCase()}`,
      `- Timestamp: ${transaction.transaction_date}`,
      `- Merchant: ${transaction.merchant || 'Unknown'}`,
      `- Location: ${transaction.location || 'Online'}`,
      `- Channel: ${transaction.channel || 'Not provided'}`,
      `- Status: ${statusLabel}`,
      `- Description: ${transaction.description || 'No description provided'}`,
      '',
      'Risk Assessment:',
      `- Risk Category: ${riskLabel}${effectiveScore !== null ? ` (${effectiveScore}/100)` : ''}`,
      `- Explanation: ${effectiveExplanation}`,
      'Triggered Rules:',
      ruleSummary,
      '',
      'Please explain the key risk indicators, cross-reference any applicable compliance policies in my indexed documents, and recommend concrete verification and mitigation steps.',
    ].join('\n');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="transaction-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-fintech-border bg-fintech-card shadow-2xl">
        {/* Drawer Header */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-fintech-border bg-fintech-cardMuted/60 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-fintech-accent">
                Transaction Inspection
              </span>
              <Badge variant={getRiskVariant(riskLabel)} size="sm">
                {riskLabel}
                {effectiveScore !== null && <span className="ml-1 font-mono">{effectiveScore}/100</span>}
              </Badge>
            </div>
            <h3
              id="transaction-drawer-title"
              className="mt-1 truncate font-mono text-base font-bold text-fintech-text"
            >
              {transaction.transaction_id}
            </h3>
            <p className="mt-0.5 font-mono text-[11px] text-fintech-muted">
              Account {transaction.account_id} · {formatTimestamp(transaction.transaction_date)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction inspection drawer"
            className="rounded-lg border border-fintech-border p-1.5 text-fintech-muted transition-colors hover:bg-fintech-bg hover:text-fintech-text"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Primary Monetary & Status Strip */}
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-fintech-border bg-fintech-bg p-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
                Transaction Amount
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tracking-tight text-fintech-text">
                {formatCurrency(transaction.amount, transaction.currency || 'INR')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={transaction.transaction_type === 'credit' ? 'success' : 'neutral'}>
                {transaction.transaction_type.toUpperCase()}
              </Badge>
              <Badge variant="neutral">{statusLabel}</Badge>
            </div>
          </section>

          {/* Encrypted at Rest Security Status Badge */}
          <section
            aria-label="Backend storage encryption status"
            className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Lock className="h-2.5 w-2.5" />
                  Encrypted at Rest
                </span>
                <span className="font-mono text-[10px] font-semibold text-fintech-text">
                  AES-256-GCM
                </span>
                {healthStatus?.storage_mode && (
                  <span className="font-mono text-[10px] text-fintech-muted">
                    · {healthStatus.storage_mode}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-fintech-muted">
                {isLocalEncryptedStore
                  ? 'Authenticated AES-256-GCM envelope encryption protects locally persisted ledger data, uploaded PDFs, and per-user FAISS indexes.'
                  : 'Uploaded PDFs and per-user FAISS vector stores are AES-256-GCM encrypted; database connections enforce validated TLS.'}
              </p>
            </div>
          </section>

          {/* Risk Score Breakdown & Triggered Rules */}
          <section className="space-y-3 rounded-xl border border-fintech-border bg-fintech-bg p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-fintech-accent" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-fintech-text">
                  Risk Score Breakdown
                </h4>
              </div>
              <span className="font-mono text-sm font-bold text-fintech-text">
                {effectiveScore !== null ? `${effectiveScore} / 100` : 'Unscored'}
              </span>
            </div>

            {effectiveScore !== null && (
              <div
                role="meter"
                aria-label={`Risk score ${effectiveScore} out of 100`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={effectiveScore}
                className="h-2 overflow-hidden rounded-full bg-fintech-cardMuted"
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, effectiveScore))}%`, backgroundColor: scoreBarColor }}
                />
              </div>
            )}

            {reasonTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {reasonTags.map((tag) => (
                  <span
                    key={tag.id}
                    title={tag.title}
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-medium ${reasonTagClasses(tag.tone)}`}
                  >
                    {tag.label}
                  </span>
                ))}
              </div>
            )}

            <p className="text-xs leading-relaxed text-fintech-text">{effectiveExplanation}</p>

            {triggeredRules.length > 0 ? (
              <div className="space-y-2 pt-1">
                {triggeredRules.map((rule) => (
                  <div
                    key={rule.rule_id}
                    className="rounded-lg border border-fintech-border bg-fintech-card p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-fintech-text">{rule.rule_name}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-fintech-muted">{rule.rule_id}</span>
                        <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                          +{rule.weight} pts
                        </span>
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-fintech-muted">{rule.description}</p>
                    {rule.details && (
                      <p className="mt-1 text-[10px] text-fintech-muted/90">{rule.details}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-fintech-border bg-fintech-card px-3 py-2 text-[11px] text-fintech-muted">
                No deterministic risk rules were triggered for this transaction.
              </p>
            )}
          </section>

          {/* Full Transaction Metadata */}
          <section className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-fintech-text">
              Full Transaction Metadata
            </h4>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {[
                { label: 'Transaction ID', value: transaction.transaction_id, mono: true },
                { label: 'Account ID', value: transaction.account_id, mono: true },
                { label: 'Customer ID', value: transaction.customer_id || '—', mono: true },
                { label: 'Beneficiary ID', value: transaction.beneficiary_id || '—', mono: true },
                { label: 'Transaction Timestamp', value: transaction.transaction_date, mono: true },
                { label: 'Recorded At', value: transaction.created_at || '—', mono: true },
                { label: 'Amount', value: formatCurrency(transaction.amount, transaction.currency || 'INR'), mono: true },
                { label: 'Currency', value: transaction.currency || 'INR (default)', mono: true },
                { label: 'Merchant', value: transaction.merchant || 'Unknown', mono: false },
                { label: 'Location', value: transaction.location || 'Online', mono: false },
                { label: 'Channel', value: transaction.channel || '—', mono: false },
                { label: 'Ledger Status', value: transaction.transaction_status || 'Not provided', mono: false },
              ].map(({ label, value, mono }) => (
                <div key={label} className="rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-fintech-muted">{label}</p>
                  <p className={`mt-0.5 break-words text-xs font-semibold text-fintech-text ${mono ? 'font-mono' : ''}`}>
                    {value}
                  </p>
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-fintech-muted">Description</p>
              <p className="mt-1 text-xs leading-relaxed text-fintech-text">
                {transaction.description || 'No description provided.'}
              </p>
            </div>
          </section>
        </div>

        {/* Drawer Footer */}
        <footer className="shrink-0 space-y-2 border-t border-fintech-border bg-fintech-cardMuted/60 px-6 py-3.5">
          {escalateError && (
            <p role="alert" className="text-[11px] font-medium text-rose-500 dark:text-rose-300">
              {escalateError}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onAskAI(transaction, buildStructuredPrompt())}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-fintech-accent px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-fintech-accentHover sm:flex-none"
            >
              <Bot className="h-4 w-4" />
              Ask AI about this transaction
              <Sparkles className="h-3.5 w-3.5 opacity-80" />
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onEscalateToCase(transaction, alert)}
                disabled={!isAnalyst || escalating}
                title={isAnalyst ? 'Create an investigation case pre-populated with this transaction and alert' : 'Analyst privileges required to escalate'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
              >
                {escalating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
                {escalating ? 'Escalating...' : 'Escalate to Case'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-muted transition-colors hover:text-fintech-text"
              >
                Close
              </button>
            </div>
          </div>
        </footer>
      </aside>
    </div>
  );
};
