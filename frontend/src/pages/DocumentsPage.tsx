import React, { DragEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { documentService } from '../services/documentService';
import { DocumentItem } from '../types';
import { useAuth } from '../contexts/AuthContext';

const readError = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    const data = error.response?.data;
    if (typeof data === 'object' && data !== null && 'detail' in data && typeof data.detail === 'string') {
      return data.detail;
    }
    if (!error.response) return 'Could not reach the document service. Check the backend connection and try again.';
  }
  return fallback;
};

const formatDate = (value: string): string => {
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
  return Number.isNaN(parsed)
    ? value || 'Date unavailable'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
};

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const DocumentsPage: React.FC = () => {
  const { isAnalyst } = useAuth();
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docType, setDocType] = useState('Regulatory Circular');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadDocuments = async () => {
    setLoading(true);
    setLoadError('');
    try {
      setDocuments(await documentService.getDocuments());
    } catch (error) {
      console.error('Failed to load document library:', error);
      setLoadError(readError(error, 'The document library could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDocuments();
  }, []);

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return documents.filter((document) =>
      !query || `${document.filename} ${document.doc_type} ${document.status}`.toLocaleLowerCase().includes(query),
    );
  }, [documents, search]);

  const indexedCount = documents.filter((document) => document.status === 'indexed').length;
  const failedCount = documents.filter((document) => document.status === 'failed').length;
  const totalChunks = documents.reduce((sum, document) => sum + (document.total_chunks || 0), 0);

  const chooseFile = (file?: File) => {
    if (!file) return;
    setFeedback(null);
    if (!file.name.toLocaleLowerCase().endsWith('.pdf')) {
      setSelectedFile(null);
      setFeedback({ type: 'error', message: 'Select a PDF file. Other formats are not supported.' });
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setSelectedFile(null);
      setFeedback({ type: 'error', message: 'This PDF exceeds the 25 MB upload limit.' });
      return;
    }
    setSelectedFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragActive(false);
    chooseFile(event.dataTransfer.files[0]);
  };

  const pollIndexingStatus = async (document: DocumentItem): Promise<DocumentItem> => {
    let current = document;
    for (let attempt = 0; current.status === 'processing' && attempt < 60; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      current = await documentService.getDocumentStatus(document.document_id);
      setDocuments((items) => items.map((item) => item.document_id === current.document_id ? current : item));
    }
    if (current.status === 'processing') {
      throw new Error('Document indexing is still in progress. Refresh the library to check its current status.');
    }
    return current;
  };

  const handleUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setUploadProgress(0);
    setFeedback(null);
    try {
      const uploaded = await documentService.uploadDocument(selectedFile, docType, setUploadProgress);
      setDocuments((items) => [uploaded, ...items.filter((item) => item.document_id !== uploaded.document_id)]);
      setSelectedFile(null);
      const indexed = await pollIndexingStatus(uploaded);
      if (indexed.status === 'failed') {
        setFeedback({
          type: 'error',
          message: `Indexing failed for "${indexed.filename}": ${indexed.error_message || 'The document could not be indexed.'}`,
        });
      } else {
        setFeedback({
          type: 'success',
          message: `Indexed "${indexed.filename}" using the document service (${indexed.total_pages} pages, ${indexed.total_chunks} chunks).`,
        });
      }
    } catch (error) {
      console.error('Failed to upload or index PDF:', error);
      await loadDocuments();
      setFeedback({
        type: 'error',
        message: readError(error, 'The PDF could not be uploaded or indexed. Check failed documents for details.'),
      });
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDelete = async (document: DocumentItem) => {
    if (!window.confirm(`Delete "${document.filename}" and remove its indexed vectors?`)) return;
    setDeletingId(document.document_id);
    setFeedback(null);
    try {
      await documentService.deleteDocument(document.document_id);
      setDocuments((items) => items.filter((item) => item.document_id !== document.document_id));
      setFeedback({ type: 'success', message: `"${document.filename}" and its indexed vectors were deleted.` });
    } catch (error) {
      console.error(`Failed to delete document ${document.document_id}:`, error);
      setFeedback({ type: 'error', message: readError(error, `Could not delete "${document.filename}".`) });
    } finally {
      setDeletingId(null);
    }
  };

  const handleReindex = async (document: DocumentItem) => {
    setReindexingId(document.document_id);
    setFeedback(null);
    try {
      const reindexed = await documentService.reindexDocument(document.document_id);
      setDocuments((items) => items.map((item) => item.document_id === reindexed.document_id ? reindexed : item));
      const result = await pollIndexingStatus(reindexed);
      if (result.status === 'failed') {
        setFeedback({ type: 'error', message: `Re-indexing failed: ${result.error_message || 'The document could not be indexed.'}` });
      } else {
        setFeedback({ type: 'success', message: `Re-indexed "${result.filename}" (${result.total_pages} pages, ${result.total_chunks} chunks).` });
      }
    } catch (error) {
      console.error(`Failed to re-index document ${document.document_id}:`, error);
      setFeedback({ type: 'error', message: readError(error, `Could not re-index "${document.filename}".`) });
      await loadDocuments();
    } finally {
      setReindexingId(null);
    }
  };

  const statusVariant = (status: DocumentItem['status']) =>
    status === 'indexed' ? 'success' : status === 'processing' ? 'warning' : 'danger';

  return (
    <div className="page-content space-y-6">
      <header className="flex flex-col gap-4 border-b border-fintech-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-fintech-accent">
            <FileText className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">Knowledge base</span>
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-fintech-text">Document Library</h2>
          <p className="mt-1 text-xs text-fintech-muted">Manage the PDF sources indexed for grounded assistant responses.</p>
        </div>
      </header>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 rounded-lg border px-3.5 py-3 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
          }`}
        >
          <span className="flex items-start gap-2">
            {feedback.type === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            {feedback.message}
          </span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss message"><X className="h-4 w-4" /></button>
        </div>
      )}
      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadDocuments()} className="font-semibold underline">Retry</button>
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Indexed documents', value: indexedCount.toLocaleString(), detail: 'Available to document retrieval' },
          { label: 'Vector chunks', value: totalChunks.toLocaleString(), detail: 'Indexed by the document service' },
          { label: 'Indexing failures', value: failedCount.toLocaleString(), detail: failedCount ? 'Open failed records below' : 'No failed documents' },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">{item.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-fintech-text">{loading ? '—' : item.value}</p>
            <p className="mt-1 text-[10px] text-fintech-muted">{item.detail}</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-fintech-border bg-fintech-card p-4 shadow-fintech-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-fintech-text">Add a source document</h3>
            <p className="mt-1 text-xs text-fintech-muted">PDF files are extracted, chunked, and indexed by the existing backend pipeline.</p>
          </div>
          <span className="text-[10px] text-fintech-muted">PDF · up to 25 MB</span>
        </div>

        <form onSubmit={handleUpload} className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px_auto]">
          <label
            htmlFor="document-pdf-file"
            onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
            }}
            onDrop={handleDrop}
            className={`flex min-h-24 cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed px-4 py-3 transition-colors ${
              dragActive ? 'border-fintech-accent bg-fintech-accent/5' : 'border-fintech-border hover:border-fintech-accent/60'
            }`}
          >
            <input
              id="document-pdf-file"
              type="file"
              accept=".pdf,application/pdf"
              disabled={!isAnalyst}
              className="sr-only"
              onChange={(event) => {
                chooseFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-fintech-accent/10 text-fintech-accent">
              <FileUp className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-fintech-text">
                {selectedFile ? selectedFile.name : 'Drop a PDF here or browse files'}
              </span>
              <span className="mt-1 block text-[10px] text-fintech-muted">
                {selectedFile ? formatFileSize(selectedFile.size) : 'PDF only, maximum file size 25 MB'}
              </span>
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[10px] font-medium text-fintech-muted">Document category</span>
            <select
              value={docType}
              disabled={!isAnalyst}
              onChange={(event) => setDocType(event.target.value)}
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg px-3 py-2.5 text-xs text-fintech-text"
            >
              <option value="Regulatory Circular">Regulatory Circular</option>
              <option value="Financial Policy">Internal Financial Policy</option>
              <option value="Fraud Typology">Fraud Awareness Typology</option>
              <option value="AML/CFT Guideline">AML/CFT Compliance Guideline</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={!isAnalyst || !selectedFile || uploading}
            className="inline-flex items-center justify-center gap-2 self-end rounded-lg bg-fintech-accent px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-fintech-accentHover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? 'Indexing...' : 'Upload and index'}
          </button>
        </form>

        {uploading && (
          <div aria-live="polite" className="mt-3 space-y-1.5">
            <div className="flex justify-between text-[10px] text-fintech-muted">
              <span>{uploadProgress >= 100 ? 'Upload complete · backend is extracting and indexing PDF pages' : 'Uploading PDF to the document service'}</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-fintech-cardMuted">
              <div className="h-full rounded-full bg-fintech-accent transition-[width]" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
        <div className="flex flex-col gap-3 border-b border-fintech-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-fintech-text">Uploaded documents</h3>
            <p className="mt-0.5 text-[10px] text-fintech-muted">Search by filename, category, or indexing status.</p>
          </div>
          <label className="relative block w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fintech-muted" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search documents"
              placeholder="Search documents..."
              className="w-full rounded-lg border border-fintech-border bg-fintech-bg py-1.5 pl-8 pr-2.5 text-xs text-fintech-text placeholder:text-fintech-muted focus:border-fintech-accent focus:outline-none"
            />
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-fintech-border bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted dark:bg-slate-800/40">
                <th scope="col" className="px-4 py-3">Document</th>
                <th scope="col" className="px-4 py-3">Category</th>
                <th scope="col" className="px-4 py-3">Pages / chunks</th>
                <th scope="col" className="px-4 py-3">Indexing status</th>
                <th scope="col" className="px-4 py-3">Uploaded</th>
                <th scope="col" className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fintech-border">
              {loading ? (
                [0, 1, 2].map((row) => (
                  <tr key={row} className="animate-pulse">
                    <td colSpan={6} className="px-4 py-4"><div className="h-3 rounded bg-fintech-cardMuted" /></td>
                  </tr>
                ))
              ) : filteredDocuments.length > 0 ? (
                filteredDocuments.map((document) => (
                  <tr key={document.document_id} className="align-top transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/25">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <FileText className={`mt-0.5 h-4 w-4 shrink-0 ${document.status === 'failed' ? 'text-fintech-danger' : 'text-fintech-accent'}`} />
                        <div className="min-w-0">
                          <p className="break-all font-semibold text-fintech-text">{document.filename}</p>
                          <p className="mt-0.5 text-[10px] text-fintech-muted">{formatFileSize(document.file_size)}</p>
                          {document.status === 'failed' && document.error_message && (
                            <p role="alert" className="mt-1.5 flex max-w-lg items-start gap-1.5 text-[10px] leading-relaxed text-fintech-danger">
                              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>Indexing failed: {document.error_message}</span>
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-fintech-muted">{document.doc_type}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-fintech-text">
                      {document.total_pages} pages <span className="text-fintech-muted">· {document.total_chunks} chunks</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusVariant(document.status)} size="sm">
                        {document.status === 'processing' && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        {document.status}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-fintech-muted">{formatDate(document.created_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {isAnalyst && document.status === 'failed' && (
                          <button
                            type="button"
                            onClick={() => void handleReindex(document)}
                            disabled={reindexingId === document.document_id}
                            aria-label={`Re-index ${document.filename}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-fintech-border px-2.5 py-1.5 text-[10px] font-semibold text-fintech-muted transition-colors hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
                          >
                            {reindexingId === document.document_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                            Re-index
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(document)}
                          disabled={!isAnalyst || deletingId === document.document_id || reindexingId === document.document_id}
                          aria-label={`Delete ${document.filename}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-fintech-border px-2.5 py-1.5 text-[10px] font-semibold text-fintech-muted transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 dark:hover:border-rose-800 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
                        >
                          {deletingId === document.document_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="px-4 py-14 text-center">
                    <FileText className="mx-auto h-8 w-8 text-fintech-muted/60" />
                    <p className="mt-3 text-sm font-semibold text-fintech-text">
                      {documents.length === 0 ? 'No documents uploaded' : 'No documents match your search'}
                    </p>
                    <p className="mt-1 text-xs text-fintech-muted">
                      {documents.length === 0
                        ? 'Add a PDF source above to enable document-grounded assistant answers.'
                        : 'Try a different filename, category, or status.'}
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!loading && filteredDocuments.length > 0 && (
          <div className="border-t border-fintech-border px-4 py-2.5 text-[10px] text-fintech-muted">
            Showing {filteredDocuments.length} of {documents.length} documents · FAISS indexing and document status are managed by the backend.
          </div>
        )}
      </section>
    </div>
  );
};
