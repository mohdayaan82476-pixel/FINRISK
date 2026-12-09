import React, { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  History,
  Loader2,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { MarkdownContent } from '../components/common/MarkdownContent';
import { assistantService } from '../services/assistantService';
import { useAuth } from '../contexts/AuthContext';
import { ChatConversation, ChatMessage } from '../types';

const suggestedQuestions = [
  'What is FinRisk AI?',
  'Explain the Rule Engine.',
  'How is the risk score calculated?',
  'What are the highest-risk transactions?',
  'Analyze my latest transactions.',
  'Explain the risk alerts in my account.',
  'Explain AML in simple terms.',
  'Summarize my uploaded documents.',
  'Explain my latest investigation.',
];

const errorMessage = (error: unknown, fallback: string): string => {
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
      return 'Could not reach the FinRisk assistant. Check the backend connection and try again.';
    }
  }
  return fallback;
};

const formatTimestamp = (value: string): string => {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value || 'Time unavailable';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
};

export const AssistantPage: React.FC = () => {
  const { isAnalyst } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [targetTx, setTargetTx] = useState('');
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [actionError, setActionError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedCitation, setExpandedCitation] = useState<string | null>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [aiStatus, setAiStatus] = useState<{
    gemini_configured: boolean;
    model: string;
    qwen_configured?: boolean;
    qwen_model?: string;
    mode: string;
    available_providers?: string[];
  } | null>(null);
  const [modelPreference, setModelPreference] = useState<'auto' | 'qwen' | 'gemini'>('auto');
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const autoSentLocationKeyRef = useRef<string | null>(null);
  const messageRefs = useRef(new Map<string, HTMLElement>());

  interface AssistantNavigationState {
    autoAskPrompt?: string;
    transactionId?: string;
    newChat?: boolean;
  }

  const navState = (location.state as AssistantNavigationState | null) ?? null;

  const loadHistory = async (conversationId?: string) => {
    setInitialLoading(true);
    setHistoryError('');
    try {
      setMessages(await assistantService.getHistory(conversationId));
    } catch (error) {
      console.error('Failed to load assistant history:', error);
      setHistoryError(errorMessage(error, 'Conversation history could not be loaded.'));
    } finally {
      setInitialLoading(false);
    }
  };

  const loadConversations = async (skipInitialHistory: boolean) => {
    setInitialLoading(true);
    try {
      const items = await assistantService.getConversations();
      setConversations(items);
      if (skipInitialHistory) {
        setActiveConversationId(null);
        setMessages([]);
      } else if (items.length) {
        setActiveConversationId(items[0].conversation_id);
        await loadHistory(items[0].conversation_id);
      } else {
        setMessages([]);
      }
    } catch (error) {
      console.error('Failed to load assistant conversations:', error);
      setHistoryError(errorMessage(error, 'Conversation history could not be loaded.'));
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    void loadConversations(Boolean(navState?.newChat || navState?.autoAskPrompt));
    assistantService.getStatus().then(setAiStatus).catch(() => undefined);
  }, []);

  useEffect(() => {
    const transactionId = navState?.transactionId || searchParams.get('tx') || '';
    const accountId = searchParams.get('account') || '';
    setTargetTx(transactionId);

    if (navState?.autoAskPrompt) {
      if (autoSentLocationKeyRef.current === location.key) return;
      autoSentLocationKeyRef.current = location.key;
      const promptToSend = navState.autoAskPrompt;
      setActiveConversationId(null);
      setMessages([]);
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
      window.setTimeout(() => composerRef.current?.focus(), 0);
      void handleSendMessage(promptToSend, { transactionId, conversationIdOverride: null, bypassInitialGate: true });
      return;
    }

    if (transactionId) {
      setInput(`Explain the risk alert and available evidence for transaction ${transactionId}.`);
      window.setTimeout(() => composerRef.current?.focus(), 0);
    } else if (accountId) {
      setInput(`Review the account-level investigation context for account ${accountId}, including transaction patterns and available evidence.`);
      window.setTimeout(() => composerRef.current?.focus(), 0);
    }
  }, [searchParams, location.key]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  const handleSendMessage = async (
    textToSend?: string,
    options?: {
      transactionId?: string;
      conversationIdOverride?: string | null;
      bypassInitialGate?: boolean;
    },
  ) => {
    const question = (textToSend ?? input).trim();
    if (!question || loading || (initialLoading && !options?.bypassInitialGate)) return;

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: question,
      timestamp: new Date().toISOString(),
    };

    setMessages((current) => [...current, userMessage]);
    setInput('');
    setActionError('');
    setLoading(true);

    const scopedTx = (options?.transactionId ?? targetTx).trim() || undefined;
    const scopedConversationId =
      options?.conversationIdOverride === undefined
        ? activeConversationId || undefined
        : options.conversationIdOverride || undefined;

    try {
      const answer = await assistantService.ask(question, {
        transaction_id: scopedTx,
        conversation_id: scopedConversationId,
        model_preference: modelPreference,
      });
      if (answer.conversation_id) setActiveConversationId(answer.conversation_id);
      setMessages((current) => [...current, answer]);
      void assistantService.getConversations().then(setConversations).catch(() => undefined);
    } catch (error) {
      console.error('Assistant request failed:', error);
      const failedAnswer: ChatMessage = {
        id: `error-${Date.now()}`,
        role: 'assistant',
        content: errorMessage(error, 'The assistant could not complete this request. Please try again.'),
        timestamp: new Date().toISOString(),
        error: true,
      };
      setMessages((current) => [...current, failedAnswer]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void handleSendMessage();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const handleClearHistory = async () => {
    if (loading || !messages.length || !window.confirm('Clear the saved assistant conversation for this account?')) return;

    try {
      setActionError('');
      await assistantService.clearHistory(activeConversationId || undefined);
      setMessages([]);
      setActiveConversationId(null);
      setConversations((current) => current.filter((conversation) => conversation.conversation_id !== activeConversationId));
      setHistoryError('');
      setExpandedCitation(null);
    } catch (error) {
      console.error('Failed to clear assistant history:', error);
      setActionError(errorMessage(error, 'Conversation history could not be cleared.'));
    }
  };

  const startNewChat = () => {
    if (loading) return;
    setActiveConversationId(null);
    setMessages([]);
    setInput('');
    setActionError('');
    setHistoryError('');
    setExpandedCitation(null);
    setMobileHistoryOpen(false);
  };

  const selectConversation = async (conversation: ChatConversation) => {
    setActiveConversationId(conversation.conversation_id);
    setMobileHistoryOpen(false);
    await loadHistory(conversation.conversation_id);
  };

  const handleCopy = async (messageId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(messageId);
      window.setTimeout(() => setCopiedId((current) => current === messageId ? null : current), 1800);
    } catch (error) {
      console.error('Failed to copy assistant response:', error);
      setActionError('Copy was unavailable. Check clipboard permissions and try again.');
    }
  };

  const jumpToMessage = (messageId: string) => {
    messageRefs.current.get(messageId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setMobileHistoryOpen(false);
  };

  const renderHistoryPanel = (mobile = false) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-fintech-border px-4 py-3">
        <div>
          <h3 className="text-xs font-semibold text-fintech-text">Conversation history</h3>
          <p className="mt-0.5 text-[10px] text-fintech-muted">Your saved conversations</p>
        </div>
        {mobile && (
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(false)}
            aria-label="Close conversation history"
            className="rounded-lg p-1.5 text-fintech-muted hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="border-b border-fintech-border p-2">
        <button type="button" onClick={startNewChat} className="flex w-full items-center justify-center gap-2 rounded-lg bg-fintech-accent px-3 py-2 text-xs font-semibold text-white hover:bg-fintech-accentHover">
          <Plus className="h-3.5 w-3.5" />New chat
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {initialLoading ? (
          <div className="space-y-2 p-2">
            {[0, 1, 2].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-fintech-cardMuted" />)}
          </div>
        ) : conversations.length > 0 ? (
          <div className="space-y-1">
            {conversations.map((conversation) => (
              <button
                key={conversation.conversation_id}
                type="button"
                onClick={() => void selectConversation(conversation)}
                className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/70 ${activeConversationId === conversation.conversation_id ? 'bg-fintech-accent/10' : ''}`}
              >
                <span className="flex items-start gap-2">
                  <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fintech-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-[11px] leading-relaxed text-fintech-text">{conversation.title}</span>
                    <span className="mt-1 block text-[9px] text-fintech-muted">{formatTimestamp(conversation.updated_at)} · {conversation.message_count} messages</span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <History className="h-6 w-6 text-fintech-muted/60" />
            <p className="mt-2 text-xs font-medium text-fintech-text">No saved conversations yet</p>
            <p className="mt-1 text-[10px] leading-relaxed text-fintech-muted">Start a chat to keep a conversation here.</p>
          </div>
        )}
      </div>
      <div className="border-t border-fintech-border p-3">
        <button
          type="button"
          onClick={() => void handleClearHistory()}
          disabled={!isAnalyst || !messages.length || loading || initialLoading}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-fintech-muted transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear conversation
        </button>
      </div>
    </div>
  );

  return (
    <div className="page-content flex h-[calc(100vh-7rem)] min-h-[480px] max-h-[950px] flex-col overflow-hidden rounded-xl border border-fintech-border bg-fintech-card shadow-fintech-sm">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-fintech-border px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fintech-accent/10 text-fintech-accent">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-fintech-text">AI Financial Assistant</h2>
            <p className="hidden truncate text-[10px] text-fintech-muted sm:block">
              General conversation plus answers grounded in your account records and documents
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {aiStatus && (
            <div className="flex items-center gap-0.5 sm:gap-1 rounded-xl border border-fintech-border bg-fintech-bg/90 p-0.5 sm:p-1 text-xs">
              {aiStatus.qwen_configured && aiStatus.gemini_configured && (
                <button
                  type="button"
                  onClick={() => setModelPreference('auto')}
                  className={`flex items-center gap-1 rounded-lg px-1.5 sm:px-2 py-1 font-mono text-[9px] sm:text-[10px] font-semibold transition-all ${
                    modelPreference === 'auto'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shadow-xs'
                      : 'text-fintech-muted hover:text-fintech-text'
                  }`}
                  title="Dual-model race: calls Qwen & Gemini in parallel and returns the fastest answer"
                >
                  <Sparkles className="h-3 w-3 text-emerald-500 shrink-0" />
                  <span>⚡ Auto</span>
                </button>
              )}
              {aiStatus.qwen_configured && (
                <button
                  type="button"
                  onClick={() => setModelPreference('qwen')}
                  className={`flex items-center gap-1 rounded-lg px-1.5 sm:px-2 py-1 font-mono text-[9px] sm:text-[10px] font-semibold transition-all ${
                    modelPreference === 'qwen'
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                      : 'text-fintech-muted hover:text-fintech-text'
                  }`}
                  title="Use Qwen 3.8 on Groq (Ultra-fast LPU inference)"
                >
                  <span>🦙 Qwen</span>
                </button>
              )}
              {aiStatus.gemini_configured && (
                <button
                  type="button"
                  onClick={() => setModelPreference('gemini')}
                  className={`flex items-center gap-1 rounded-lg px-1.5 sm:px-2 py-1 font-mono text-[9px] sm:text-[10px] font-semibold transition-all ${
                    modelPreference === 'gemini'
                      ? 'bg-indigo-500/15 text-indigo-500 border border-indigo-500/30'
                      : 'text-fintech-muted hover:text-fintech-text'
                  }`}
                  title="Use Google Gemini 3.5 Flash-Lite"
                >
                  <span>✨ Gemini</span>
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setMobileHistoryOpen((open) => !open)}
            aria-label={mobileHistoryOpen ? 'Hide conversation history' : 'Show conversation history'}
            aria-expanded={mobileHistoryOpen}
            className="rounded-lg border border-fintech-border p-2 text-fintech-muted transition-colors hover:bg-slate-50 hover:text-fintech-text dark:hover:bg-slate-800 lg:hidden"
          >
            {mobileHistoryOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </button>
          {targetTx && (
            <div className="flex max-w-[190px] items-center gap-1.5 rounded-lg border border-fintech-border bg-fintech-bg px-2.5 py-1.5">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-fintech-accent" />
              <span className="truncate font-mono text-[10px] font-semibold text-fintech-text">{targetTx}</span>
              <button
                type="button"
                onClick={() => setTargetTx('')}
                aria-label="Clear transaction context"
                title="Clear transaction context"
                className="ml-0.5 rounded p-0.5 text-fintech-muted hover:text-fintech-text"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleClearHistory()}
            disabled={!isAnalyst || !messages.length || loading || initialLoading}
            aria-label="Clear conversation"
            title="Clear saved conversation"
            className="rounded-lg border border-fintech-border p-2 text-fintech-muted transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 border-r border-fintech-border bg-fintech-bg/50 lg:block">
          {renderHistoryPanel()}
        </aside>

        {mobileHistoryOpen && (
          <div className="absolute inset-0 z-30 bg-slate-950/35 lg:hidden" onClick={() => setMobileHistoryOpen(false)}>
            <aside
              className="h-full w-[min(19rem,88vw)] border-r border-fintech-border bg-fintech-card shadow-fintech-lg"
              onClick={(event) => event.stopPropagation()}
              aria-label="Conversation history"
            >
              {renderHistoryPanel(true)}
            </aside>
          </div>
        )}

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-5 lg:px-7">
            {initialLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-fintech-muted">
                <Loader2 className="h-4 w-4 animate-spin text-fintech-accent" />Loading conversation history...
              </div>
            ) : messages.length === 0 ? (
              <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center py-6">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-fintech-border bg-fintech-bg text-fintech-accent">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="mx-auto mt-4 max-w-xl text-center">
                  <h3 className="text-base font-semibold text-fintech-text">Financial intelligence, grounded in evidence</h3>
                  <p className="mt-2 text-xs leading-relaxed text-fintech-muted">
                    Ask naturally about financial concepts, this app, your transactions, investigations, or indexed documents. Account answers use your authorized data and show sources when available.
                  </p>
                </div>
                {historyError && (
                  <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
                    <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0" />{historyError}</span>
                    <button type="button" onClick={() => void loadHistory()} className="shrink-0 font-semibold underline">Retry</button>
                  </div>
                )}
                <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                  {suggestedQuestions.map((question) => (
                    <button
                      key={question}
                      type="button"
                      onClick={() => void handleSendMessage(question)}
                      disabled={loading || initialLoading}
                      className="group flex items-start gap-3 rounded-xl border border-fintech-border bg-fintech-card px-3.5 py-3 text-left transition-colors hover:border-fintech-accent/50 hover:bg-fintech-bg disabled:opacity-50"
                    >
                      <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-fintech-accent" />
                      <span className="text-xs leading-relaxed text-fintech-text">{question}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {historyError && (
                  <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    Saved history could not be loaded: {historyError}
                  </div>
                )}
                {messages.map((message, messageIndex) => (
                  <article
                    key={message.id}
                    id={`chat-message-${message.id}`}
                    ref={(element) => {
                      if (element) messageRefs.current.set(message.id, element);
                      else messageRefs.current.delete(message.id);
                    }}
                    className={`flex gap-2.5 sm:gap-3 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {message.role === 'assistant' && (
                      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-fintech-border bg-fintech-bg text-fintech-accent">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}
                    <div className={`min-w-0 max-w-[92%] sm:max-w-[85%] ${message.role === 'user' ? 'order-first' : ''}`}>
                      <div
                        className={`rounded-2xl px-4 py-3 ${
                          message.role === 'user'
                            ? 'rounded-br-md bg-fintech-accent text-white'
                            : message.error
                              ? 'rounded-bl-md border border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200'
                              : 'rounded-bl-md border border-fintech-border bg-fintech-card text-fintech-text shadow-fintech-sm'
                        }`}
                      >
                        {message.role === 'assistant' && (
                          <div className={`mb-2 flex items-center justify-between gap-3 border-b pb-2 ${
                            message.error ? 'border-rose-200 dark:border-rose-800' : 'border-fintech-border'
                          }`}>
                            <span className="flex items-center gap-1.5 text-[10px] font-semibold text-fintech-muted">
                              <Bot className="h-3.5 w-3.5 text-fintech-accent" /> FinRisk AI
                              {message.error && <Badge variant="danger" size="sm">Service error</Badge>}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(message.id, message.content)}
                              aria-label={copiedId === message.id ? 'Answer copied' : 'Copy answer'}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-fintech-muted transition-colors hover:bg-fintech-bg hover:text-fintech-text"
                            >
                              {copiedId === message.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              {copiedId === message.id ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        )}
                        <MarkdownContent content={message.content} />
                        {message.error && messageIndex > 0 && messages[messageIndex - 1].role === 'user' && (
                          <button type="button" onClick={() => void handleSendMessage(messages[messageIndex - 1].content)} className="mt-2 text-[10px] font-semibold text-fintech-accent underline">Retry response</button>
                        )}

                        {message.role === 'assistant' && message.citations && message.citations.length > 0 && (
                          <section className="mt-4 border-t border-fintech-border pt-3">
                            <h4 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">
                              <BookOpen className="h-3.5 w-3.5 text-fintech-accent" />
                              Retrieved source references ({message.citations.length})
                            </h4>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {message.citations.map((citation, index) => {
                                const citationKey = `${message.id}-${citation.chunk_id || index}`;
                                const expanded = expandedCitation === citationKey;
                                return (
                                  <div key={citationKey} className="min-w-0 rounded-lg border border-fintech-border bg-fintech-bg p-2.5">
                                    <div className="flex items-start gap-2">
                                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-fintech-accent" />
                                      <div className="min-w-0 flex-1">
                                        <p className="break-all text-[11px] font-semibold text-fintech-text">{citation.document_name}</p>
                                        <p className="mt-0.5 text-[10px] text-fintech-muted">Page {citation.page_number}</p>
                                      </div>
                                      <Badge variant="neutral" size="sm">PDF source</Badge>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setExpandedCitation(expanded ? null : citationKey)}
                                      aria-expanded={expanded}
                                      className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-fintech-accent hover:underline"
                                    >
                                      {expanded ? 'Hide excerpt' : 'View excerpt'}
                                      {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                    </button>
                                    {expanded && (
                                      <blockquote className="mt-2 max-h-40 overflow-y-auto rounded-md border border-fintech-border bg-fintech-card p-2 text-[10px] leading-relaxed text-fintech-muted">
                                        {citation.content}
                                      </blockquote>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </section>
                        )}

                        {message.role === 'assistant' && message.supporting_evidence?.transactions && message.supporting_evidence.transactions.length > 0 && (
                          <section className="mt-4 border-t border-fintech-border pt-3">
                            <h4 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">
                              <ShieldAlert className="h-3.5 w-3.5 text-fintech-accent" />
                              Retrieved transaction evidence
                            </h4>
                            <div className="space-y-2">
                              {message.supporting_evidence.transactions.map((transaction, index) => (
                                <div key={`${transaction.transaction_id}-${index}`} className="rounded-lg border border-fintech-border bg-fintech-bg p-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-[10px] font-semibold text-fintech-text">
                                      {transaction.transaction_id}
                                    </span>
                                    <span className="text-[10px] font-semibold text-fintech-text">
                                      {new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(transaction.amount)}
                                    </span>
                                  </div>
                                  <div className="mt-1.5 grid gap-x-3 gap-y-1 text-[10px] text-fintech-muted sm:grid-cols-2">
                                    <span>Account: {transaction.account_id}</span>
                                    <span>Type: {transaction.transaction_type}</span>
                                    <span>Date: {transaction.transaction_date}</span>
                                    <span>Merchant: {transaction.merchant || 'Not provided'}</span>
                                    <span>Location: {transaction.location || 'Not provided'}</span>
                                  </div>
                                  {transaction.description && (
                                    <p className="mt-1.5 text-[10px] leading-relaxed text-fintech-muted">{transaction.description}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </section>
                        )}

                        {message.role === 'assistant' && message.supporting_evidence?.risk_indicators && message.supporting_evidence.risk_indicators.length > 0 && (
                          <section className="mt-4 border-t border-fintech-border pt-3">
                            <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-fintech-muted">Retrieved risk indicators</h4>
                            <div className="space-y-1.5">
                              {message.supporting_evidence.risk_indicators.map((rule, index) => (
                                <div key={`${rule.rule_id}-${index}`} className="rounded-lg border border-fintech-border bg-fintech-bg p-2.5">
                                  <p className="text-[10px] font-semibold text-fintech-text">{rule.rule_name}</p>
                                  <p className="mt-0.5 text-[10px] leading-relaxed text-fintech-muted">{rule.description}</p>
                                </div>
                              ))}
                            </div>
                          </section>
                        )}
                      </div>
                      <div className={`mt-1 flex items-center gap-2 px-1 text-[9px] text-fintech-muted ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                        <time>{formatTimestamp(message.timestamp)}</time>
                        {message.role === 'assistant' && message.model_used && (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-slate-800/80 px-1.5 py-0.5 font-mono text-[9px] font-medium text-fintech-text border border-fintech-border/50">
                            ⚡ {message.model_used}
                            {message.latency_ms ? ` · ${(message.latency_ms / 1000).toFixed(1)}s` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                ))}

                {loading && (
                  <div aria-live="polite" className="flex items-start gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-fintech-border bg-fintech-bg text-fintech-accent">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-fintech-border bg-fintech-card px-4 py-3 text-xs text-fintech-muted shadow-fintech-sm">
                      <Loader2 className="h-4 w-4 animate-spin text-fintech-accent" />
                      Thinking through your question and checking relevant evidence...
                    </div>
                  </div>
                )}
                {actionError && (
                  <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
                    <span>{actionError}</span>
                    <button type="button" onClick={() => setActionError('')} aria-label="Dismiss error"><X className="h-4 w-4" /></button>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          <footer className="shrink-0 border-t border-fintech-border bg-fintech-card px-3 py-3 sm:px-5 lg:px-7">
            {targetTx && (
              <p className="mx-auto mb-2 flex max-w-3xl items-center gap-1.5 text-[10px] text-fintech-muted">
                <ShieldAlert className="h-3 w-3 text-fintech-accent" />
                This request is scoped to transaction <span className="font-mono font-semibold text-fintech-text">{targetTx}</span>.
              </p>
            )}
            <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
              <div className="flex items-end gap-2 rounded-xl border border-fintech-border bg-fintech-bg p-2 transition-colors focus-within:border-fintech-accent">
                <textarea
                  ref={composerRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder="Ask about account activity, risk indicators, or indexed guidance..."
                  aria-label="Message the AI Financial Assistant"
                  rows={1}
                  disabled={loading || initialLoading}
                  className="max-h-36 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-xs leading-relaxed text-fintech-text placeholder:text-fintech-muted focus:outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || loading || initialLoading}
                  aria-label="Send message"
                  title="Send message"
                  className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-fintech-accent text-white transition-colors hover:bg-fintech-accentHover disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between px-1">
                <span className="text-[9px] text-fintech-muted">Enter to send · Shift+Enter for a new line</span>
                <span className="inline-flex items-center gap-1 text-[9px] text-fintech-muted">
                  <ShieldAlert className="h-3 w-3" /> Evidence-based responses
                </span>
              </div>
            </form>
          </footer>
        </section>
      </div>
    </div>
  );
};
