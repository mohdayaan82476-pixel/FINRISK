export interface User {
  id: string;
  email: string;
  full_name: string;
  role: 'user' | 'admin' | 'risk_analyst' | 'read_only_auditor';
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface Transaction {
  id: string;
  transaction_id: string;
  customer_id?: string | null;
  account_id: string;
  transaction_date: string;
  amount: number;
  currency?: string | null;
  transaction_type: 'debit' | 'credit';
  merchant: string;
  beneficiary_id?: string | null;
  location: string;
  channel?: string | null;
  transaction_status?: string | null;
  description: string;
  risk_score?: number | null;
  risk_category?: 'Low' | 'Medium' | 'High' | null;
  risk_explanation?: string | null;
  risk_triggered_rules?: TriggeredRule[] | null;
  user_id?: string;
  created_at?: string;
}

export interface ValidationErrorItem {
  row: number;
  transaction_id?: string;
  reason: string;
  field?: string;
}

export interface TransactionImportResponse {
  total_processed: number;
  imported_count: number;
  skipped_duplicates: number;
  invalid_count: number;
  errors: ValidationErrorItem[];
  analyzed_alerts_count: number;
}

export interface DemoLoadResponse extends TransactionImportResponse {
  documents_total: number;
  documents_indexed: number;
  documents_skipped: number;
  documents_failed: number;
}

export interface TriggeredRule {
  rule_id: string;
  rule_name: string;
  description: string;
  weight: number;
  details: string;
}

export interface RiskAlert {
  id: string;
  alert_id: string;
  transaction_id: string;
  account_id: string;
  amount: number;
  currency?: string;
  transaction_date: string;
  risk_score: number;
  risk_category: 'Low' | 'Medium' | 'High';
  triggered_rules: TriggeredRule[];
  explanation: string;
  status: 'Pending Review' | 'Under Investigation' | 'Resolved' | 'Dismissed';
  created_at: string;
  updated_at?: string;
  transaction_details?: Transaction;
}

export interface RiskRule {
  id: string;
  rule_id: string;
  name: string;
  description: string;
  category: string;
  weight: number;
  is_enabled: boolean;
  parameters: {
    high_amount_threshold?: number;
    rapid_window_minutes?: number;
    rapid_count_threshold?: number;
    repeated_window_hours?: number;
    timing_start_hour?: number;
    timing_end_hour?: number;
    daily_velocity_threshold?: number;
    [key: string]: any;
  };
}

export interface DocumentItem {
  id: string;
  document_id: string;
  filename: string;
  file_size: number;
  doc_type: string;
  total_pages: number;
  total_chunks: number;
  status: 'processing' | 'indexed' | 'failed';
  error_message?: string;
  created_at: string;
  updated_at?: string;
}

export interface Citation {
  document_name: string;
  page_number: number;
  chunk_id: string;
  content: string;
  relevance_score?: number;
}

export interface SupportingEvidence {
  transactions?: Transaction[];
  risk_indicators?: TriggeredRule[];
  transaction_id?: string;
  account_id?: string;
  investigations?: Array<Pick<Investigation, 'investigation_id' | 'transaction_id' | 'account_id' | 'status' | 'risk_score' | 'risk_category'>>;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  citations?: Citation[];
  supporting_evidence?: SupportingEvidence;
  error?: boolean;
  conversation_id?: string;
  intent?: string;
  model_used?: string;
  latency_ms?: number;
}

export interface ChatConversation {
  conversation_id: string;
  title: string;
  updated_at: string;
  message_count: number;
}

export interface Investigation {
  id: string;
  investigation_id: string;
  investigation_type?: 'Transaction' | 'Account';
  transaction_id?: string | null;
  account_id: string;
  alert_id?: string;
  risk_score?: number | null;
  risk_category?: 'Low' | 'Medium' | 'High' | null;
  status: 'Open' | 'Under Review' | 'Pending Review' | 'Under Investigation' | 'Resolved' | 'Closed' | 'Dismissed';
  notes: string;
  findings: string;
  recommendations: string;
  title?: string;
  description?: string;
  priority?: 'Low' | 'Medium' | 'High' | 'Critical';
  assigned_analyst?: string;
  resolved_by?: string;
  resolved_at?: string;
  resolution_summary?: string;
  evidence_document_ids?: string[];
  transaction_ids?: string[];
  alert_ids?: string[];
  account_risk_summary?: string;
  relevant_transaction_count?: number;
  combined_transaction_value?: number | null;
  combined_value_by_currency?: Record<string, number>;
  average_transaction_amount?: number | null;
  repeated_transaction_patterns?: Array<Record<string, unknown>>;
  frequency_observations?: string[];
  timing_observations?: string[];
  historical_comparison_available?: boolean;
  related_transactions?: Transaction[];
  related_alerts?: RiskAlert[];
  created_at: string;
  updated_at: string;
  transaction?: Transaction;
  alert?: RiskAlert;
}

export interface AuditEvent {
  id: string;
  event_id: string;
  user_id?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  timestamp: string;
  changes: Record<string, unknown>;
  category?: 'auth' | 'encryption' | 'upload' | 'risk' | 'report' | 'investigation' | 'system' | string;
  status?: 'success' | 'warning' | 'failed' | string;
  actor_name?: string;
  actor_email?: string | null;
  actor_role?: string;
}

export interface SecuritySummary {
  storage_mode: string;
  storage_encryption: string;
  encryption_configured: boolean;
  jwt_algorithm: string;
  access_token_expire_minutes: number;
  refresh_token_expire_days: number;
  mongodb_tls_enabled: boolean;
  event_counts: {
    total: number;
    auth: number;
    encryption: number;
    upload: number;
    risk: number;
    report: number;
    failed: number;
  };
}

export interface DashboardSummary {
  total_transactions: number;
  analyzed_transactions: number;
  successful_transactions: number;
  failed_transactions: number;
  flagged_transactions: number;
  low_risk_count: number;
  medium_risk_count: number;
  high_risk_count: number;
  total_investigations: number;
  active_investigations: number;
  resolved_investigations: number;
  uploaded_documents: number;
  indexed_documents: number;
  total_volume: number;
  total_volume_by_currency: Record<string, number>;
  duplicate_records: number;
  invalid_records: number;
  total_risk_alerts?: number;
  transaction_level_investigations?: number;
  account_level_investigations?: number;
  open_investigations?: number;
  under_review_investigations?: number;
}

export interface AccountInvestigationAnalysis {
  account_id: string;
  transactions: Transaction[];
  alerts: RiskAlert[];
  related_transaction_ids: string[];
  related_alert_ids: string[];
  account_risk_summary: string;
  relevant_transaction_count: number;
  combined_transaction_value: number | null;
  combined_value_by_currency: Record<string, number>;
  average_transaction_amount: number | null;
  repeated_transaction_patterns: Array<Record<string, unknown>>;
  frequency_observations: string[];
  timing_observations: string[];
  historical_comparison_available: boolean;
  risk_score: number;
  risk_category: 'Low' | 'Medium' | 'High';
}

export interface DashboardCharts {
  risk_distribution: Array<{ name: string; value: number; color: string }>;
  daily_volume: Array<{ date: string; amount: number; count: number }>;
  activity_timeline: Array<{ date: string; low: number; medium: number; high: number }>;
  category_comparison: Array<{ category: string; count: number; volume: number }>;
  risk_score_trend: Array<{ date: string; average_score: number; alert_count: number }>;
  transaction_type_distribution: Array<{ type: string; count: number }>;
  accounts: Array<{ account_id: string; transaction_count: number; first_transaction_date?: string | null; last_transaction_date?: string | null; has_sufficient_history: boolean }>;
  account_transaction_volume: Array<{ account_id: string; count: number }>;
  account_amount_comparison: Array<{ account_id: string; currency: string; total_amount: number }>;
  account_risk_distribution: Array<{ account_id: string; low: number; medium: number; high: number; unscored: number }>;
  account_risk_score_trends: Array<{ date: string; account_id: string; average_score: number; transaction_count: number }>;
  account_transaction_frequency: Array<{ date: string; account_id: string; count: number }>;
}
