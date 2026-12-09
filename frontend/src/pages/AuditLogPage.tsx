import React, { useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  AlertCircle,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { auditService } from '../services/auditService';
import { AuditEvent, SecuritySummary } from '../types';

type CategoryFilter = 'all' | 'auth' | 'encryption' | 'upload' | 'risk' | 'report' | 'investigation';

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All Events' },
  { id: 'auth', label: 'Auth & Login' },
  { id: 'encryption', label: 'Encryption & Docs' },
  { id: 'upload', label: 'Data Uploads' },
  { id: 'risk', label: 'Risk Engine' },
  { id: 'report', label: 'Reports' },
];

const formatTimestamp = (value: string): string => {
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(parsed)) return value || 'Time unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(parsed);
};

const formatRole = (role?: string): string => {
  switch (role) {
    case 'admin':
      return 'Administrator';
    case 'risk_analyst':
    case 'user':
      return 'Risk Analyst';
    case 'read_only_auditor':
      return 'Read-only Auditor';
    case 'unauthenticated':
      return 'Unauthenticated';
    default:
      return role || 'System';
  }
};

const statusBadgeVariant = (status?: string): 'success' | 'warning' | 'danger' | 'neutral' => {
  if (status === 'failed') return 'danger';
  if (status === 'warning') return 'warning';
  if (status === 'success') return 'success';
  return 'neutral';
};

const categoryBadgeVariant = (category?: string): 'info' | 'success' | 'warning' | 'danger' | 'neutral' => {
  if (category === 'encryption') return 'success';
  if (category === 'auth') return 'info';
  if (category === 'risk') return 'warning';
  return 'neutral';
};

const formatChanges = (changes: Record<string, unknown>): string => {
  const entries = Object.entries(changes || {});
  if (!entries.length) return '—';
  return entries
    .map(([key, val]) => `${key}: ${typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val)}`)
    .join(' · ');
};

const csvCell = (value: string | number | null | undefined): string =>
  `"${String(value ?? '').replace(/"/g, '""')}"`;

export const AuditLogPage: React.FC = () => {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<SecuritySummary | null>(null);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAuditData = async (selectedCategory: CategoryFilter = category) => {
    setLoading(true);
    setError('');
    try {
      const [eventsRes, summaryRes] = await Promise.all([
        auditService.getEvents({
          category: selectedCategory === 'all' ? undefined : selectedCategory,
          limit: 200,
          skip: 0,
        }),
        auditService.getSecuritySummary(),
      ]);
      setEvents(eventsRes.events);
      setTotal(eventsRes.total);
      setSummary(summaryRes);
    } catch (err) {
      const detail = isAxiosError(err) ? err.response?.data?.detail : undefined;
      setError(typeof detail === 'string' ? detail : 'Audit trail events could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAuditData(category);
  }, [category]);

  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return events;
    return events.filter((event) =>
      [
        event.event_id,
        event.action,
        event.entity_type,
        event.entity_id,
        event.actor_name,
        event.actor_email,
        event.actor_role,
        event.category,
        event.status,
        JSON.stringify(event.changes || {}),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
    );
  }, [events, search]);

  const exportAuditCsv = () => {
    const headers = [
      'Event ID',
      'Timestamp',
      'Action',
      'Category',
      'Status',
      'Entity Type',
      'Entity ID',
      'Actor Name',
      'Actor Email',
      'Actor Role',
      'Details',
    ];
    const rows = filteredEvents.map((event) => [
      event.event_id,
      event.timestamp,
      event.action,
      event.category || 'system',
      event.status || 'success',
      event.entity_type,
      event.entity_id || '',
      event.actor_name || '',
      event.actor_email || '',
      formatRole(event.actor_role),
      formatChanges(event.changes),
    ]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `finrisk-audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="page-content space-y-6">
      <header className="flex flex-col gap-4 border-b border-fintech-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-fintech-accent">
            <ShieldCheck className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">
              Security &amp; Compliance Telemetry
            </span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-fintech-text">Audit Log</h2>
          <p className="mt-1 max-w-2xl text-xs text-fintech-muted">
            Tamper-evident ledger of authentication checks, AES-256-GCM encryption/decryption operations, data imports, and compliance exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={exportAuditCsv}
            disabled={loading || filteredEvents.length === 0}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3.5 text-xs font-semibold text-fintech-text transition-colors hover:border-fintech-accent hover:text-fintech-accent disabled:opacity-50"
          >
            <Download className="h-4 w-4 text-fintech-accent" />
            Export Audit CSV
          </button>
          <button
            type="button"
            onClick={() => void loadAuditData(category)}
            disabled={loading}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-fintech-border bg-fintech-card px-3.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-fintech-cardMuted disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 text-fintech-muted ${loading ? 'animate-spin' : ''}`} />
            Refresh Trail
          </button>
        </div>
      </header>

      {/* Security Posture Cards */}
      <section aria-label="Security architecture status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 shadow-fintech-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
              Storage Encryption
            </span>
            <Lock className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 font-mono text-lg font-bold text-fintech-text">
            {summary?.storage_encryption || 'AES-256-GCM'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
            {summary?.storage_mode || 'Local Resilient Store'} · {summary?.encryption_configured ? 'Key Active' : 'Check Key'}
          </p>
        </div>

        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
              Auth &amp; Session Policy
            </span>
            <KeyRound className="h-4 w-4 text-fintech-accent" />
          </div>
          <p className="mt-1.5 font-mono text-lg font-bold text-fintech-text">
            {summary ? `${summary.jwt_algorithm} · ${summary.access_token_expire_minutes}m JWT` : 'HS256 · 15m JWT'}
          </p>
          <p className="mt-1 text-[11px] text-fintech-muted">
            HttpOnly SameSite=Strict refresh rotation ({summary?.refresh_token_expire_days ?? 7}d)
          </p>
        </div>

        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
              Auth &amp; Encryption Events
            </span>
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 font-mono text-lg font-bold text-fintech-text">
            {summary ? `${summary.event_counts.auth} auth · ${summary.event_counts.encryption} crypto` : '—'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-fintech-muted">
            {summary ? `${summary.event_counts.failed} failed auth check(s)` : 'Loading counts...'}
          </p>
        </div>

        <div className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-fintech-muted">
              Data Imports &amp; Reports
            </span>
            <Upload className="h-4 w-4 text-fintech-accent" />
          </div>
          <p className="mt-1.5 font-mono text-lg font-bold text-fintech-text">
            {summary ? `${summary.event_counts.upload} imports · ${summary.event_counts.report} exports` : '—'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-fintech-muted">
            {summary ? `${summary.event_counts.total.toLocaleString()} total events logged` : 'Loading counts...'}
          </p>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter & Search Bar */}
      <section className="overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
        <div className="flex flex-col gap-3 border-b border-fintech-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Audit event categories">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={category === tab.id}
                onClick={() => setCategory(tab.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  category === tab.id
                    ? 'border-fintech-accent bg-fintech-accent/15 text-fintech-accent'
                    : 'border-fintech-border bg-fintech-bg text-fintech-muted hover:text-fintech-text'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <label className="relative block w-full lg:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-fintech-muted" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter actor, action, entity ID..."
              aria-label="Filter audit events"
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-3 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
            />
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-fintech-border bg-fintech-cardMuted text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">
                <th scope="col" className="px-4 py-3">Timestamp</th>
                <th scope="col" className="px-4 py-3">Event &amp; Entity</th>
                <th scope="col" className="px-4 py-3">Category</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Actor / Role</th>
                <th scope="col" className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fintech-border">
              {loading ? (
                Array.from({ length: 5 }, (_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={6} className="px-4 py-4">
                      <div className="h-3 rounded bg-fintech-cardMuted" />
                    </td>
                  </tr>
                ))
              ) : filteredEvents.length > 0 ? (
                filteredEvents.map((event) => (
                  <tr key={event.event_id} className="align-top transition-colors hover:bg-fintech-cardMuted/60">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-fintech-muted">
                      {formatTimestamp(event.timestamp)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-mono font-semibold text-fintech-text">{event.action}</p>
                      <p className="mt-0.5 font-mono text-[10px] text-fintech-muted">
                        {event.event_id}
                        {event.entity_id ? ` · ${event.entity_type}:${event.entity_id}` : ` · ${event.entity_type}`}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={categoryBadgeVariant(event.category)} size="sm">
                        {(event.category || 'system').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusBadgeVariant(event.status)} size="sm">
                        {(event.status || 'success').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-fintech-text">{event.actor_name || 'Authorized User'}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        {event.actor_email && (
                          <span className="font-mono text-[10px] text-fintech-muted">{event.actor_email}</span>
                        )}
                        <span className="rounded border border-fintech-border bg-fintech-bg px-1.5 py-0.5 text-[10px] font-medium text-fintech-muted">
                          {formatRole(event.actor_role)}
                        </span>
                      </div>
                    </td>
                    <td className="max-w-[300px] px-4 py-3 font-mono text-[10px] leading-relaxed text-fintech-muted">
                      {formatChanges(event.changes)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <ShieldCheck className="mx-auto h-7 w-7 text-fintech-muted/60" />
                    <p className="mt-2 text-xs font-semibold text-fintech-text">No audit events match this filter</p>
                    <p className="mt-1 text-[11px] text-fintech-muted">
                      Authentication checks, document encryption, and CSV uploads appear here automatically.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-fintech-border px-4 py-2.5 font-mono text-[10px] text-fintech-muted">
          Showing {filteredEvents.length.toLocaleString()} of {total.toLocaleString()} scoped audit events
        </div>
      </section>
    </div>
  );
};
