import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import {
  SearchCode,
  FileBarChart,
  Bot,
  Save,
  CheckCircle,
  Clock,
  AlertTriangle,
  Loader2,
  Download,
  Filter,
  Plus,
  ArrowRight,
  Search,
  CalendarDays,
  ShieldAlert,
} from 'lucide-react';
import { isAxiosError } from 'axios';
import { investigationService } from '../services/investigationService';
import { reportService } from '../services/reportService';
import { Investigation } from '../types';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../contexts/AuthContext';

export const InvestigationsPage: React.FC = () => {
  const { isAnalyst } = useAuth();
  const [investigations, setInvestigations] = useState<Investigation[]>([]);
  const [selectedCase, setSelectedCase] = useState<Investigation | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [riskFilter, setRiskFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [stats, setStats] = useState({ total: 0, transaction_investigations: 0, account_investigations: 0, total_transactions_analyzed: 0, total_risk_alerts: 0, open: 0, under_review: 0, under_investigation: 0, high_risk: 0, resolved: 0 });
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Case edit state
  const [notes, setNotes] = useState('');
  const [findings, setFindings] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [caseStatus, setCaseStatus] = useState('Under Investigation');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // New Case Modal
  const [newCaseModalOpen, setNewCaseModalOpen] = useState(false);
  const [newTxId, setNewTxId] = useState('');
  const [newAccId, setNewAccId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPriority, setNewPriority] = useState('Medium');

  const loadInvestigations = async () => {
    try {
      setLoading(true);
      setLoadError('');
      const [statsResult, firstPage] = await Promise.all([
        investigationService.getStats(),
        investigationService.getInvestigations({ status: statusFilter !== 'all' ? statusFilter : undefined, investigation_type: typeFilter !== 'all' ? typeFilter as 'Transaction' | 'Account' : undefined, limit: 200, skip: 0 }),
      ]);
      setStats(statsResult);
      const all = [...firstPage.investigations];
      for (let skip = all.length; skip < firstPage.total; skip += 200) {
        const page = await investigationService.getInvestigations({ status: statusFilter !== 'all' ? statusFilter : undefined, investigation_type: typeFilter !== 'all' ? typeFilter as 'Transaction' | 'Account' : undefined, limit: 200, skip });
        all.push(...page.investigations);
        if (!page.investigations.length) break;
      }
      setInvestigations(all);

      // Select case from URL if provided or default to first
      const queryTx = searchParams.get('tx');
      const queryAccount = searchParams.get('account');
      const matched = (queryTx ? all.find((i) => i.transaction_id === queryTx) : undefined)
        || (queryAccount ? all.find((i) => i.investigation_type === 'Account' && i.account_id === queryAccount) : undefined)
        || all.find((i) => i.investigation_id === selectedCase?.investigation_id)
        || all[0];
      if (matched) selectInvestigation(matched);
      else setSelectedCase(null);
    } catch (err) {
      console.error('Failed to load investigations:', err);
      if (isAxiosError(err)) {
        const detail = err.response?.data?.detail;
        setLoadError(typeof detail === 'string' ? detail : 'Investigations could not be loaded. Please try again.');
      } else {
        setLoadError('Investigations could not be loaded. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvestigations();
  }, [statusFilter, typeFilter]);

  const selectInvestigation = (inv: Investigation) => {
    setSelectedCase(inv);
    setNotes(inv.notes || '');
    setFindings(inv.findings || '');
    setRecommendations(inv.recommendations || '');
    setCaseStatus(inv.status || 'Under Investigation');
    setResolutionSummary(inv.resolution_summary || '');
  };

  const visibleInvestigations = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return investigations.filter((item) =>
      (riskFilter === 'all' || item.risk_category === riskFilter) &&
      (priorityFilter === 'all' || (item.priority || 'Medium') === priorityFilter) &&
      (!query || `${item.investigation_id} ${item.transaction_id} ${(item.transaction_ids || []).join(' ')} ${item.account_id} ${item.status} ${item.risk_category}`
        .toLocaleLowerCase().includes(query)),
    );
  }, [investigations, search, riskFilter, priorityFilter]);


  const handleSaveInvestigation = async () => {
    if (!selectedCase) return;
    try {
      setIsSaving(true);
      setFeedback(null);
      const updated = await investigationService.updateInvestigation(selectedCase.investigation_id, {
        status: caseStatus,
        notes,
        findings,
        recommendations,
        resolution_summary: caseStatus === 'Resolved' ? resolutionSummary : undefined,
      });
      setSelectedCase(updated);
      setFeedback({ type: 'success', message: 'Investigation notes and case findings saved successfully.' });
      await loadInvestigations();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.response?.data?.detail || 'Failed to update case.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadReport = async (invId: string) => {
    try {
      setIsDownloading(true);
      const blob = await reportService.downloadInvestigationReport(invId);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `FinRisk_Investigation_${invId}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      setFeedback({ type: 'error', message: 'Failed to download report PDF.' });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCreateNewCase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const inv = await investigationService.createInvestigation({
        transaction_id: newTxId.trim(),
        account_id: newAccId.trim(),
        status: 'Under Investigation',
        notes: `Investigation initiated manually for transaction ${newTxId.trim()}.`,
        title: newTitle.trim() || undefined,
        description: newDescription.trim() || undefined,
        priority: newPriority,
      });
      setNewCaseModalOpen(false);
      setNewTxId('');
      setNewAccId('');
      setNewTitle('');
      setNewDescription('');
      setNewPriority('Medium');
      setFeedback({ type: 'success', message: `Case ${inv.investigation_id} opened successfully.` });
      await loadInvestigations();
      selectInvestigation(inv);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.response?.data?.detail || 'Failed to open case.' });
    }
  };

  return (
    <div className="page-content space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-fintech-border">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-fintech-text">
            Case Investigations & Audit Trail
          </h2>
          <p className="text-xs text-fintech-muted mt-0.5">
            Compliance investigation workflows &bull; Audit-ready PDF report generation &bull; Case resolution tracking
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {isAnalyst && (
            <button
              onClick={() => setNewCaseModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-fintech-accent hover:bg-fintech-accentHover text-white transition-colors shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Open New Case
            </button>
          )}
        </div>
      </div>

      {/* Feedback Alert */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="underline font-bold ml-2">Dismiss</button>
        </div>
      )}

      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadInvestigations()} className="font-semibold underline">Retry</button>
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Transactions analyzed', value: stats.total_transactions_analyzed, icon: SearchCode, detail: 'Persisted deterministic assessments' },
          { label: 'Risk alerts', value: stats.total_risk_alerts, icon: AlertTriangle, detail: 'Alerts in this user account' },
          { label: 'Transaction cases', value: stats.transaction_investigations, icon: ShieldAlert, detail: 'Individual transaction investigations' },
          { label: 'Account cases', value: stats.account_investigations, icon: Filter, detail: 'Multi-transaction account reviews' },
          { label: 'Open cases', value: stats.open, icon: Clock, detail: 'Open or awaiting review' },
          { label: 'Under review', value: stats.under_review, icon: Filter, detail: 'Analyst review in progress' },
          { label: 'Resolved cases', value: stats.resolved, icon: CheckCircle, detail: 'Cases resolved by an analyst' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">{item.label}</p>
                <Icon className="h-4 w-4 text-fintech-accent" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-fintech-text">{loading ? '—' : item.value.toLocaleString()}</p>
              <p className="mt-1 text-[10px] text-fintech-muted">{item.detail}</p>
            </div>
          );
        })}
      </section>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Investigation List (4 Cols) */}
        <div className="lg:col-span-4 space-y-3">
          <div className="bg-fintech-card border border-fintech-border rounded-xl p-3 shadow-fintech-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-fintech-text uppercase tracking-wider">
                Cases ({visibleInvestigations.length})
              </span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter investigations by status"
                className="text-xs py-1 px-2 rounded-lg bg-fintech-bg border border-fintech-border text-fintech-text"
              >
                <option value="all">All Statuses</option>
                <option value="Open">Open</option>
                <option value="Under Investigation">Under Investigation</option>
                <option value="Pending Review">Pending Review</option>
                <option value="Resolved">Resolved</option>
                <option value="Closed">Closed</option>
                <option value="Dismissed">Dismissed</option>
              </select>
            </div>
            <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label="Filter investigations by type" className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-2 py-1.5 text-xs text-fintech-text">
              <option value="all">All Investigation Types</option><option value="Transaction">Transaction</option><option value="Account">Account</option>
            </select>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fintech-muted" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search ID, transaction, account..."
                aria-label="Search investigations"
                className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-2 text-xs text-fintech-text placeholder:text-fintech-muted"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select value={riskFilter} onChange={(event) => setRiskFilter(event.target.value)} aria-label="Filter by risk" className="rounded-lg border border-fintech-border bg-fintech-bg px-2 py-1.5 text-xs text-fintech-text">
                <option value="all">All Risk Levels</option><option>High</option><option>Medium</option><option>Low</option>
              </select>
              <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)} aria-label="Filter by priority" className="rounded-lg border border-fintech-border bg-fintech-bg px-2 py-1.5 text-xs text-fintech-text">
                <option value="all">All Priorities</option><option>Critical</option><option>High</option><option>Medium</option><option>Low</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 max-h-[calc(100vh-16rem)] overflow-y-auto pr-1">
            {loading ? (
              <div className="p-8 text-center text-xs text-fintech-muted">
                <Loader2 className="w-5 h-5 animate-spin mx-auto text-fintech-accent mb-2" />
                Loading cases...
              </div>
            ) : visibleInvestigations.length > 0 ? (
              visibleInvestigations.map((inv) => {
                const isSelected = selectedCase?.investigation_id === inv.investigation_id;
                return (
                  <div
                    key={inv.investigation_id}
                    onClick={() => selectInvestigation(inv)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer text-xs ${
                      isSelected
                        ? 'bg-[#315C85]/10 dark:bg-[#8AA9C5]/15 border-fintech-accent shadow-xs'
                        : 'bg-fintech-card border-fintech-border hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono font-bold text-fintech-text">
                        {inv.investigation_id}
                      </span>
                      <Badge variant="neutral" size="sm">{inv.investigation_type || 'Transaction'}</Badge>
                      <Badge
                        variant={
                          inv.risk_category === 'High'
                            ? 'high'
                            : inv.risk_category === 'Medium'
                            ? 'medium'
                            : 'low'
                        }
                        size="sm"
                      >
                        {inv.risk_category || 'Unclassified'}{inv.risk_score != null ? ` (${inv.risk_score})` : ''}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between text-fintech-muted text-[11px]">
                      <span className="font-mono">{inv.investigation_type === 'Account' ? `${inv.relevant_transaction_count ?? inv.transaction_ids?.length ?? 0} transactions` : inv.transaction_id || 'Transaction unavailable'}</span>
                      <span>{inv.status}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-fintech-border pt-2 text-[10px]">
                      <span className="inline-flex items-center gap-1 font-mono text-fintech-muted">
                        <CalendarDays className="h-3 w-3" />{inv.created_at}
                      </span>
                      <Link
                        to={`/investigations/${encodeURIComponent(inv.investigation_id)}`}
                        onClick={(event) => event.stopPropagation()}
                        className="font-semibold text-fintech-accent hover:underline"
                      >
                        Details
                      </Link>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="p-8 text-center text-xs text-fintech-muted bg-fintech-card border border-fintech-border rounded-xl">
                No active investigation cases. Open a case from Risk Monitoring or click "Open New Case".
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Case Details & Workpaper Editor (8 Cols) */}
        <div className="lg:col-span-8">
          {selectedCase ? (
            <div className="bg-fintech-card border border-fintech-border rounded-xl p-6 shadow-fintech-sm space-y-6">
              {/* Case Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-fintech-border">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-fintech-text">
                      Case {selectedCase.investigation_id}
                    </h3>
                    <Badge variant="neutral" size="sm">{selectedCase.investigation_type || 'Transaction'}</Badge>
                    <Badge
                      variant={
                        selectedCase.risk_category === 'High'
                          ? 'high'
                          : selectedCase.risk_category === 'Medium'
                          ? 'medium'
                          : 'low'
                      }
                    >
                      {selectedCase.risk_category ? `${selectedCase.risk_category} Risk` : 'Account review'}{selectedCase.risk_score != null ? ` (${selectedCase.risk_score}/100)` : ''}
                    </Badge>
                  </div>
                  <p className="text-xs text-fintech-muted mt-0.5 font-mono">
                    {selectedCase.investigation_type === 'Account' ? `${selectedCase.relevant_transaction_count ?? selectedCase.transaction_ids?.length ?? 0} selected transactions` : `Target: ${selectedCase.transaction_id || 'N/A'}`} &bull; Account: {selectedCase.account_id}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigate(selectedCase.transaction_id ? `/assistant?tx=${encodeURIComponent(selectedCase.transaction_id)}` : `/assistant?account=${encodeURIComponent(selectedCase.account_id)}`)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-fintech-border text-xs font-semibold text-fintech-accent hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    Ask AI Assistant
                  </button>

                  <button
                    onClick={() => handleDownloadReport(selectedCase.investigation_id)}
                    disabled={isDownloading}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-fintech-accent text-white text-xs font-semibold hover:bg-fintech-accentHover transition-colors disabled:opacity-50"
                  >
                    {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    Download PDF Report
                  </button>
                </div>
              </div>

              {selectedCase.investigation_type === 'Account' && (
                <section className="rounded-xl border border-fintech-border bg-fintech-bg p-4 space-y-3">
                  <div>
                    <h4 className="text-xs font-bold text-fintech-text">Account-level behaviour review</h4>
                    <p className="mt-1 text-[11px] leading-relaxed text-fintech-muted">{selectedCase.account_risk_summary}</p>
                  </div>
                  {!selectedCase.historical_comparison_available && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">Insufficient date span for recent-versus-historical comparison.</p>}
                  <div className="grid gap-2 sm:grid-cols-3 text-[10px]">
                    <p className="text-fintech-muted">Transactions: <b className="text-fintech-text">{selectedCase.relevant_transaction_count ?? selectedCase.transaction_ids?.length ?? 0}</b></p>
                    <p className="text-fintech-muted">Combined value: <b className="text-fintech-text">{selectedCase.combined_transaction_value == null ? Object.entries(selectedCase.combined_value_by_currency || {}).map(([currency, value]) => `${currency} ${value.toLocaleString()}`).join(' · ') : selectedCase.combined_transaction_value.toLocaleString()}</b></p>
                    <p className="text-fintech-muted">Average: <b className="text-fintech-text">{selectedCase.average_transaction_amount == null ? 'Mixed currencies / unavailable' : selectedCase.average_transaction_amount.toLocaleString()}</b></p>
                  </div>
                  {[...(selectedCase.frequency_observations || []), ...(selectedCase.timing_observations || [])].map((observation, index) => <p key={index} className="text-[10px] leading-relaxed text-fintech-muted">{observation}</p>)}
                  {selectedCase.repeated_transaction_patterns?.length ? <div className="space-y-1"><p className="text-[10px] font-semibold text-fintech-text">Repeated or configured high-value patterns</p>{selectedCase.repeated_transaction_patterns.map((pattern, index) => <p key={index} className="text-[10px] text-fintech-muted">{JSON.stringify(pattern)}</p>)}</div> : <p className="text-[10px] text-fintech-muted">No repeated amount patterns were observed.</p>}
                  <div className="overflow-x-auto rounded-lg border border-fintech-border">
                    <table className="w-full text-left text-[10px]"><thead className="bg-fintech-card text-fintech-muted"><tr><th className="p-2">Transaction</th><th className="p-2">Date</th><th className="p-2">Amount</th><th className="p-2">Risk</th><th className="p-2">Alerts</th></tr></thead><tbody>{(selectedCase.related_transactions || []).map((txn) => <tr key={txn.transaction_id} className="border-t border-fintech-border"><td className="p-2 font-mono text-fintech-text">{txn.transaction_id}</td><td className="p-2 text-fintech-muted">{txn.transaction_date}</td><td className="p-2 text-fintech-text">{txn.currency || 'INR'} {Number(txn.amount).toLocaleString()}</td><td className="p-2 text-fintech-text">{txn.risk_category || 'N/A'} {txn.risk_score ?? ''}</td><td className="p-2 text-fintech-text">{(selectedCase.related_alerts || []).filter((alert) => alert.transaction_id === txn.transaction_id).map((alert) => alert.alert_id).join(', ') || '—'}</td></tr>)}</tbody></table>
                  </div>
                </section>
              )}

              {/* Transaction Context Particulars */}
              {selectedCase.transaction && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-fintech-cardMuted border border-fintech-border text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-fintech-muted">Amount</span>
                    <p className="text-sm font-bold text-fintech-text mt-0.5">
                      ₹{Number(selectedCase.transaction.amount).toLocaleString()}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-fintech-muted">Type</span>
                    <p className="font-semibold text-fintech-text mt-0.5 uppercase">
                      {selectedCase.transaction.transaction_type}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-fintech-muted">Counterparty</span>
                    <p className="font-semibold text-fintech-text mt-0.5 truncate">
                      {selectedCase.transaction.merchant}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-fintech-muted">Execution Date</span>
                    <p className="text-fintech-muted mt-0.5">
                      {selectedCase.transaction.transaction_date}
                    </p>
                  </div>
                </div>
              )}

              {/* Status Selector */}
              <div>
                <label className="block text-xs font-bold text-fintech-text mb-1">
                  Case Investigation Status
                </label>
                <select
                  value={caseStatus}
                  onChange={(e) => setCaseStatus(e.target.value)}
                  disabled={!isAnalyst}
                  className="w-full sm:w-64 px-3 py-2 rounded-xl bg-fintech-bg border border-fintech-border text-xs font-semibold text-fintech-text"
                >
                  <option value="Open">Open</option>
                  <option value="Under Investigation">Under Investigation</option>
                  <option value="Pending Review">Pending Review</option>
                  <option value="Resolved">Resolved (Cleared)</option>
                  <option value="Closed">Closed</option>
                  <option value="Dismissed">Dismissed (False Positive)</option>
                </select>
              </div>

              {caseStatus === 'Resolved' && <label className="block">
                <span className="mb-1 block text-xs font-bold text-fintech-text">Resolution summary (required)</span>
                <textarea value={resolutionSummary} onChange={(event) => setResolutionSummary(event.target.value)} required rows={3} className="w-full rounded-xl border border-fintech-border bg-fintech-bg p-3 text-xs text-fintech-text" placeholder="Summarize the evidence reviewed and resolution rationale." />
              </label>}

              {/* Analyst Notes Editor */}
              <div>
                <label className="block text-xs font-bold text-fintech-text mb-1">
                  Investigator Notes & Background Review
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={!isAnalyst}
                  placeholder="Record verification notes, counterparty checks, and customer contact notes..."
                  className="w-full p-3 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent"
                />
              </div>

              {/* Case Findings */}
              <div>
                <label className="block text-xs font-bold text-fintech-text mb-1">
                  Compliance Findings
                </label>
                <textarea
                  rows={3}
                  value={findings}
                  onChange={(e) => setFindings(e.target.value)}
                  disabled={!isAnalyst}
                  placeholder="Detail whether observed behavior aligns with structuring, velocity typologies, or commercial operations..."
                  className="w-full p-3 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent"
                />
              </div>

              {/* Recommendations */}
              <div>
                <label className="block text-xs font-bold text-fintech-text mb-1">
                  Recommended Action & Next Steps
                </label>
                <textarea
                  rows={2}
                  value={recommendations}
                  onChange={(e) => setRecommendations(e.target.value)}
                  disabled={!isAnalyst}
                  placeholder="e.g. Request source of funds documentation, initiate Enhanced Due Diligence (EDD), or file SAR."
                  className="w-full p-3 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent"
                />
              </div>

              {/* Save Button */}
              <div className="flex justify-end pt-2">
                <button
                  onClick={handleSaveInvestigation}
                  disabled={!isAnalyst || isSaving}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-fintech-accent hover:bg-fintech-accentHover text-white shadow-xs disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Investigation Findings
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-fintech-card border border-fintech-border rounded-xl p-16 text-center text-fintech-muted">
              <SearchCode className="w-10 h-10 mx-auto text-fintech-muted mb-2 opacity-50" />
              <p className="font-semibold text-fintech-text">No Case Selected</p>
              <p className="text-xs text-fintech-muted mt-1">
                Select an investigation case from the left panel to inspect findings and audit details.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* New Case Modal */}
      <Modal
        isOpen={newCaseModalOpen}
        onClose={() => setNewCaseModalOpen(false)}
        title="Open Case Investigation"
        subtitle="Initiate compliance surveillance on a specific transaction"
        maxWidth="md"
      >
        <form onSubmit={handleCreateNewCase} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-fintech-text mb-1">Transaction ID</label>
            <input
              type="text"
              value={newTxId}
              onChange={(e) => setNewTxId(e.target.value)}
              placeholder="e.g. TXN-0111"
              required
              className="w-full px-3 py-2 rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text"
            />
          </div>
          <div>
            <label className="block font-semibold text-fintech-text mb-1">Account Number</label>
            <input
              type="text"
              value={newAccId}
              onChange={(e) => setNewAccId(e.target.value)}
              placeholder="e.g. DEMO-ACC-002"
              required
              className="w-full px-3 py-2 rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="mb-1 block font-semibold text-fintech-text">Case title</span><input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} maxLength={200} className="w-full rounded-xl border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text" placeholder="Transaction review" /></label>
            <label className="block"><span className="mb-1 block font-semibold text-fintech-text">Priority</span><select value={newPriority} onChange={(event) => setNewPriority(event.target.value)} className="w-full rounded-xl border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text"><option>Low</option><option>Medium</option><option>High</option><option>Critical</option></select></label>
          </div>
          <label className="block"><span className="mb-1 block font-semibold text-fintech-text">Investigation description</span><textarea value={newDescription} onChange={(event) => setNewDescription(event.target.value)} rows={3} maxLength={10000} className="w-full rounded-xl border border-fintech-border bg-fintech-bg px-3 py-2 text-fintech-text" placeholder="Reason for opening this investigation" /></label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewCaseModalOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold border border-fintech-border text-fintech-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-fintech-accent text-white"
            >
              Open Case
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
