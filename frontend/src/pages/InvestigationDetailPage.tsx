import React, { FormEvent, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Save,
  ShieldAlert,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { AccountLinkGraph } from '../components/investigations/AccountLinkGraph';
import { investigationService } from '../services/investigationService';
import { reportService } from '../services/reportService';
import { AuditEvent, DocumentItem, Investigation, RiskAlert, Transaction } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { auditService } from '../services/auditService';
import { documentService } from '../services/documentService';

const errorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    const data = error.response?.data;
    if (typeof data === 'object' && data !== null && 'detail' in data && typeof data.detail === 'string') {
      return data.detail;
    }
    if (!error.response) return 'Could not reach the FinRisk service. Check the backend connection and try again.';
  }
  return fallback;
};

const formatDate = (value: string): string => {
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  return Number.isNaN(parsed) ? value || 'Date unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
};

const downloadBlob = (blob: Blob, filename: string) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
};

export const InvestigationDetailPage: React.FC = () => {
  const { isAnalyst } = useAuth();
  const { investigationId = '' } = useParams();
  const navigate = useNavigate();
  const [investigation, setInvestigation] = useState<Investigation | null>(null);
  const [accountTransactions, setAccountTransactions] = useState<Transaction[]>([]);
  const [accountAlerts, setAccountAlerts] = useState<RiskAlert[]>([]);
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notes, setNotes] = useState('');
  const [findings, setFindings] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [status, setStatus] = useState<Investigation['status']>('Under Investigation');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [assignedAnalyst, setAssignedAnalyst] = useState('');
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadInvestigation = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await investigationService.getInvestigationById(investigationId);
      setInvestigation(result);
      setNotes(result.notes || '');
      setFindings(result.findings || '');
      setRecommendations(result.recommendations || '');
      setStatus(result.status);
      setResolutionSummary(result.resolution_summary || '');
      setEvidenceIds(result.evidence_document_ids || []);
      setAssignedAnalyst(result.assigned_analyst || '');
      if (result.related_transactions?.length) {
        setAccountTransactions(result.related_transactions);
        setAccountAlerts(result.related_alerts || []);
      } else {
        try {
          const analysis = await investigationService.getAccountAnalysis(result.account_id);
          setAccountTransactions(analysis.transactions || []);
          setAccountAlerts(analysis.alerts || []);
        } catch {
          setAccountTransactions(result.transaction ? [result.transaction] : []);
          setAccountAlerts(result.alert ? [result.alert] : []);
        }
      }
      try { setDocuments(await documentService.getDocuments()); } catch { setDocuments([]); }
      try {
        const audit = await auditService.getEvents({
          entity_type: 'investigation',
          entity_id: result.investigation_id,
          limit: 100,
        });
        setHistory(audit.events.reverse());
        setHistoryError('');
      } catch (error) {
        console.error(`Failed to load investigation history for ${investigationId}:`, error);
        setHistoryError(errorMessage(error, 'Investigation history could not be loaded.'));
      }
    } catch (error) {
      console.error(`Failed to load investigation ${investigationId}:`, error);
      setLoadError(errorMessage(error, 'Investigation details could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInvestigation();
  }, [investigationId]);

  const saveChanges = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!investigation) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await investigationService.updateInvestigation(investigation.investigation_id, {
        status,
        notes,
        findings,
        recommendations,
        resolution_summary: status === 'Resolved' ? resolutionSummary : undefined,
        evidence_document_ids: evidenceIds,
        assigned_analyst: assignedAnalyst,
      });
      setInvestigation(updated);
      setFeedback({ type: 'success', message: 'Investigation workpaper saved.' });
    } catch (error) {
      console.error('Failed to update investigation:', error);
      setFeedback({ type: 'error', message: errorMessage(error, 'Investigation could not be saved.') });
    } finally {
      setSaving(false);
    }
  };

  const downloadReport = async () => {
    if (!investigation) return;
    setDownloading(true);
    setFeedback(null);
    try {
      const blob = await reportService.downloadInvestigationReport(investigation.investigation_id);
      downloadBlob(blob, `FinRisk_Investigation_${investigation.investigation_id}.pdf`);
      setFeedback({ type: 'success', message: 'Investigation report generated by the backend and downloaded.' });
    } catch (error) {
      console.error('Failed to generate investigation report:', error);
      setFeedback({ type: 'error', message: errorMessage(error, 'The backend could not generate this report.') });
    } finally {
      setDownloading(false);
    }
  };

  const alert = investigation?.alert;
  const statusTone = investigation?.status === 'Resolved'
    ? 'success'
    : investigation?.status === 'Dismissed'
      ? 'neutral'
      : investigation?.status === 'Under Investigation'
        ? 'warning'
        : 'danger';

  return (
    <div className="page-content space-y-5">
      <header className="flex flex-col gap-3 border-b border-fintech-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link to="/investigations" className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-fintech-accent hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" /> All investigations
          </Link>
          <div className="flex items-center gap-2 text-fintech-accent">
            <ShieldAlert className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">Investigation workpaper</span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-fintech-text">
            {investigation ? investigation.investigation_id : 'Investigation details'}
          </h2>
        </div>
        {investigation && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => navigate(investigation.transaction_id ? `/assistant?tx=${encodeURIComponent(investigation.transaction_id)}` : `/assistant?account=${encodeURIComponent(investigation.account_id)}`)} className="inline-flex items-center gap-2 rounded-lg border border-fintech-border px-3 py-2 text-xs font-semibold text-fintech-text hover:bg-slate-50 dark:hover:bg-slate-800">
              <Bot className="h-3.5 w-3.5 text-fintech-accent" /> Ask AI Assistant
            </button>
            <button type="button" onClick={() => void downloadReport()} disabled={downloading} className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50">
              {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Generate PDF report
            </button>
          </div>
        )}
      </header>

      {feedback && (
        <div role={feedback.type === 'error' ? 'alert' : 'status'} className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${feedback.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300' : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'}`}>
          {feedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}{feedback.message}
        </div>
      )}

      {loadError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
          <p>{loadError}</p>
          <button type="button" onClick={() => void loadInvestigation()} className="mt-2 font-semibold underline">Retry</button>
        </div>
      ) : loading ? (
        <div className="flex min-h-64 items-center justify-center gap-2 rounded-xl border border-fintech-border bg-fintech-card text-xs text-fintech-muted">
          <Loader2 className="h-4 w-4 animate-spin text-fintech-accent" />Loading investigation from the backend...
        </div>
      ) : investigation && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: investigation.investigation_type === 'Account' ? 'Related account activity' : 'Related transaction', value: investigation.investigation_type === 'Account' ? `${investigation.relevant_transaction_count ?? investigation.transaction_ids?.length ?? 0} transactions` : investigation.transaction_id || 'Unavailable', mono: true },
              { label: 'Account', value: investigation.account_id, mono: true },
              { label: 'Created', value: formatDate(investigation.created_at), mono: true },
              { label: 'Review status', value: investigation.status, mono: false },
            ].map(({ label, value, mono }) => (
              <div key={label} className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">{label}</p>
                <p className={`mt-1 break-words text-sm font-semibold text-fintech-text ${mono ? 'font-mono' : ''}`}>{value}</p>
              </div>
            ))}
          </section>

          <section className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
            <div className="space-y-4">
              <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-fintech-text">Backend risk assessment</p>
                    <p className="mt-1 text-[10px] text-fintech-muted">Existing engine classification attached to this case</p>
                  </div>
                  <Badge variant={(investigation.risk_category || 'low').toLowerCase() as 'low' | 'medium' | 'high'}>
                    {investigation.risk_category || 'N/A'} · {investigation.risk_score ?? 'N/A'}{investigation.investigation_type === 'Account' ? ' peak' : '/100'}
                  </Badge>
                </div>
                {alert ? (
                  <div className="mt-4 space-y-3">
                    <p className="rounded-lg border border-fintech-border bg-fintech-bg p-3 text-xs leading-relaxed text-fintech-muted">{alert.explanation}</p>
                    {alert.triggered_rules.length > 0 ? alert.triggered_rules.map((rule) => (
                      <div key={rule.rule_id} className="rounded-lg border border-fintech-border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-fintech-text">{rule.rule_name}</span>
                          <span className="text-[10px] font-medium text-fintech-muted">Weight {rule.weight}</span>
                        </div>
                        <p className="mt-1 text-[10px] leading-relaxed text-fintech-muted">{rule.description}</p>
                        {rule.details && <p className="mt-1 text-[10px] text-fintech-muted">{rule.details}</p>}
                      </div>
                    )) : <p className="text-xs text-fintech-muted">No triggered rule details are attached.</p>}
                  </div>
                ) : (
                  <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    No risk alert is attached to this investigation. The case’s stored risk score is shown above; no additional evidence is available.
                  </p>
                )}
              </div>

              {investigation.investigation_type === 'Account' ? (
                <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
                  <h3 className="text-xs font-semibold text-fintech-text">Account investigation evidence</h3>
                  <p className="mt-2 text-[11px] leading-relaxed text-fintech-muted">{investigation.account_risk_summary || 'Account review summary is unavailable.'}</p>
                  {!investigation.historical_comparison_available && <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">Historical comparison is unavailable because recorded transaction dates do not span 30 days.</p>}
                  <div className="mt-3 grid gap-2 text-[10px] text-fintech-muted sm:grid-cols-2"><p>Transactions: <b className="text-fintech-text">{investigation.relevant_transaction_count ?? investigation.transaction_ids?.length ?? 0}</b></p><p>Combined value: <b className="text-fintech-text">{Object.entries(investigation.combined_value_by_currency || {}).map(([currency, value]) => `${currency} ${Number(value).toLocaleString()}`).join(' · ') || 'Unavailable'}</b></p><p>Average: <b className="text-fintech-text">{investigation.average_transaction_amount == null ? 'Mixed currencies / unavailable' : investigation.average_transaction_amount.toLocaleString()}</b></p></div>
                  {[...(investigation.frequency_observations || []), ...(investigation.timing_observations || [])].map((item, index) => <p key={index} className="mt-2 text-[10px] text-fintech-muted">{item}</p>)}
                  {(investigation.repeated_transaction_patterns || []).length > 0 && <div className="mt-3"><p className="text-[10px] font-semibold text-fintech-text">Repeated amounts and configured high value observations</p>{investigation.repeated_transaction_patterns?.map((pattern, index) => <p key={index} className="mt-1 text-[10px] text-fintech-muted">{String(pattern.pattern || `${pattern.currency || ''} ${pattern.amount ?? ''}`)} · {String(pattern.count ?? pattern.transaction_count ?? 0)} transactions</p>)}</div>}
                  <div className="mt-4 overflow-x-auto rounded-lg border border-fintech-border"><table className="w-full text-left text-[10px]"><thead className="bg-fintech-bg text-fintech-muted"><tr><th className="p-2">Transaction</th><th className="p-2">Date</th><th className="p-2">Amount</th><th className="p-2">Risk</th><th className="p-2">Alerts</th></tr></thead><tbody>{(investigation.related_transactions || []).map((txn) => <tr key={txn.transaction_id} className="border-t border-fintech-border"><td className="p-2 font-mono text-fintech-text">{txn.transaction_id}</td><td className="p-2 text-fintech-muted">{txn.transaction_date}</td><td className="p-2 text-fintech-text">{txn.currency || 'INR'} {Number(txn.amount).toLocaleString()}</td><td className="p-2 text-fintech-text">{txn.risk_category || 'N/A'} {txn.risk_score ?? ''}</td><td className="p-2 text-fintech-text">{(investigation.related_alerts || []).filter((item) => item.transaction_id === txn.transaction_id).map((item) => item.alert_id).join(', ') || '—'}</td></tr>)}</tbody></table>{!investigation.related_transactions?.length && <p className="p-3 text-[10px] text-fintech-muted">No linked transactions are available.</p>}</div>
                </div>
              ) : <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
                <h3 className="text-xs font-semibold text-fintech-text">Related transaction evidence</h3>
                {investigation.transaction ? (
                  <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
                    {[
                      { label: 'Amount', value: new Intl.NumberFormat('en-IN', { style: 'currency', currency: investigation.transaction.currency || 'INR', maximumFractionDigits: 2 }).format(investigation.transaction.amount), mono: true },
                      { label: 'Type', value: investigation.transaction.transaction_type.toUpperCase(), mono: false },
                      { label: 'Date', value: formatDate(investigation.transaction.transaction_date), mono: true },
                      { label: 'Merchant', value: investigation.transaction.merchant, mono: false },
                      { label: 'Location', value: investigation.transaction.location, mono: false },
                      { label: 'Description', value: investigation.transaction.description, mono: false },
                    ].map(({ label, value, mono }) => (
                      <div key={label}>
                        <p className="text-[10px] font-medium uppercase tracking-wide text-fintech-muted">{label}</p>
                        <p className={`mt-1 break-words text-xs text-fintech-text ${mono ? 'font-mono font-semibold' : ''}`}>{value || 'Not provided'}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-fintech-muted">Transaction evidence is not attached to this case.</p>
                )}
              </div>}
            </div>

            <form onSubmit={saveChanges} className="space-y-4 rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
              <div>
                <h3 className="text-xs font-semibold text-fintech-text">Investigation notes and status</h3>
                <p className="mt-1 text-[10px] text-fintech-muted">Edits are saved to the backend case record and audit trail.</p>
              </div>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-semibold text-fintech-muted">Case status</span>
                <select value={status} onChange={(event) => setStatus(event.target.value as Investigation['status'])} disabled={!isAnalyst} className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text disabled:opacity-60">
                  <option value="Open">Open</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Pending Review">Pending Review</option>
                  <option value="Under Investigation">Under Investigation</option>
                  <option value="Resolved">Resolved</option>
                  <option value="Closed">Closed</option>
                  <option value="Dismissed">Dismissed</option>
                </select>
                <span className="mt-1 block"><Badge variant={statusTone} size="sm">{status}</Badge></span>
              </label>
              {status === 'Resolved' && <label className="block">
                <span className="mb-1.5 block text-[10px] font-semibold text-fintech-muted">Resolution summary (required)</span>
                <textarea value={resolutionSummary} onChange={(event) => setResolutionSummary(event.target.value)} required rows={3} placeholder="Summarize the evidence reviewed and resolution rationale." className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text" />
              </label>}
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-semibold text-fintech-muted">Assigned analyst account ID</span>
                <input value={assignedAnalyst} onChange={(event) => setAssignedAnalyst(event.target.value)} disabled={!isAnalyst} className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs text-fintech-text disabled:opacity-60" />
              </label>
              <fieldset className="rounded-lg border border-fintech-border p-3">
                <legend className="px-1 text-[10px] font-semibold text-fintech-muted">Supporting documents from Document Library</legend>
                {documents.filter((document) => document.status === 'indexed').length ? documents.filter((document) => document.status === 'indexed').map((document) => (
                  <label key={document.document_id} className="flex items-center gap-2 py-1 text-xs text-fintech-text">
                    <input type="checkbox" checked={evidenceIds.includes(document.document_id)} onChange={(event) => setEvidenceIds((current) => event.target.checked ? [...current, document.document_id] : current.filter((id) => id !== document.document_id))} />
                    {document.filename}
                  </label>
                )) : <p className="text-xs text-fintech-muted">No indexed documents are available to attach.</p>}
              </fieldset>
              {[
                { label: 'Investigator notes', value: notes, set: setNotes, placeholder: 'Document review context and actions taken.' },
                { label: 'Findings', value: findings, set: setFindings, placeholder: 'Record findings supported by the evidence.' },
                { label: 'Recommendations', value: recommendations, set: setRecommendations, placeholder: 'Record next steps for review.' },
              ].map((field) => (
                <label key={field.label} className="block">
                  <span className="mb-1.5 block text-[10px] font-semibold text-fintech-muted">{field.label}</span>
                  <textarea value={field.value} onChange={(event) => field.set(event.target.value)} disabled={!isAnalyst} rows={field.label === 'Investigator notes' ? 4 : 3} placeholder={field.placeholder} className="w-full resize-y rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2 text-xs leading-relaxed text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none disabled:opacity-60" />
                </label>
              ))}
              <div className="flex justify-end border-t border-fintech-border pt-3">
                <button type="submit" disabled={!isAnalyst || saving} className="inline-flex items-center gap-2 rounded-lg bg-fintech-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover disabled:opacity-50">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save workpaper
                </button>
              </div>
            </form>
          </section>

          <AccountLinkGraph
            accountId={investigation.account_id}
            transactions={accountTransactions}
            alerts={accountAlerts}
          />

          <section className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
            <h3 className="text-xs font-semibold text-fintech-text">Investigation history</h3>
            <p className="mt-1 text-[10px] text-fintech-muted">Append-only activity recorded by the backend.</p>
            {historyError ? (
              <p role="alert" className="mt-3 text-xs text-rose-700 dark:text-rose-300">{historyError}</p>
            ) : history.length ? (
              <ol className="mt-3 space-y-3">
                {history.map((event) => {
                  const statusChange = event.changes?.status;
                  const detail = statusChange && typeof statusChange === 'object'
                    ? `Status changed from ${(statusChange as Record<string, unknown>).from || 'unknown'} to ${(statusChange as Record<string, unknown>).to || 'unknown'}.`
                    : Array.isArray(event.changes?.fields)
                      ? `Updated ${(event.changes.fields as string[]).join(', ')}.`
                      : 'Case activity recorded.';
                  return (
                    <li key={event.event_id} className="flex flex-col gap-1 border-l-2 border-fintech-accent/40 pl-3 sm:flex-row sm:items-start sm:justify-between">
                      <span className="text-xs font-medium capitalize text-fintech-text">{event.action.replace(/[._]/g, ' ')}</span>
                      <span className="text-[10px] text-fintech-muted">{formatDate(event.timestamp)}</span>
                      <span className="text-[10px] text-fintech-muted sm:basis-full">{detail}</span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="mt-3 text-xs text-fintech-muted">No audit events have been recorded for this case yet.</p>
            )}
          </section>

          {alert?.transaction_details && (
            <div className="rounded-xl border border-fintech-border bg-fintech-card p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-fintech-text"><FileText className="h-4 w-4 text-fintech-accent" />Alert source evidence</div>
              <p className="mt-2 text-xs text-fintech-muted">
                {alert.transaction_details.transaction_id} · {alert.transaction_details.merchant} · {alert.transaction_details.location}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
};
