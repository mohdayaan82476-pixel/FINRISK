import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

# User Schemas
class UserCreate(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    full_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=72)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("A valid email address is required.")
        return normalized

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Full name cannot be blank.")
        return value

    @field_validator("password")
    @classmethod
    def validate_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must not exceed 72 UTF-8 bytes.")
        return value

class UserLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("A valid email address is required.")
        return normalized

class UserResponse(BaseModel):
    id: str
    email: str
    full_name: str
    role: str
    created_at: str

class UserRoleUpdate(BaseModel):
    role: Literal["admin", "risk_analyst", "read_only_auditor"]

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse

# Transaction Schemas
class TransactionCreate(BaseModel):
    transaction_id: str = Field(min_length=1, max_length=128)
    customer_id: Optional[str] = Field(default=None, max_length=128)
    account_id: str = Field(min_length=1, max_length=128)
    transaction_date: str
    amount: float = Field(gt=0, allow_inf_nan=False)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    transaction_type: Literal["debit", "credit"]
    merchant: Optional[str] = "Unknown"
    beneficiary_id: Optional[str] = Field(default=None, max_length=128)
    location: Optional[str] = "Online"
    channel: Optional[str] = Field(default=None, max_length=64)
    transaction_status: Optional[str] = Field(default=None, max_length=32)
    description: str

    @field_validator("transaction_date")
    @classmethod
    def normalize_transaction_date(cls, value: str) -> str:
        for date_format in (
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%dT%H:%M:%S",
            "%Y-%m-%d",
            "%d-%m-%Y %H:%M:%S",
            "%d/%m/%Y %H:%M",
        ):
            try:
                return datetime.strptime(value.strip(), date_format).strftime("%Y-%m-%d %H:%M:%S")
            except ValueError:
                continue
        raise ValueError("Transaction date must use a supported date and time format.")

    @field_validator("currency")
    @classmethod
    def normalize_currency(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        normalized = value.strip().upper()
        if not re.fullmatch(r"[A-Z]{3}", normalized):
            raise ValueError("Currency must be a three-letter ISO currency code.")
        return normalized

    @field_validator("transaction_status")
    @classmethod
    def normalize_transaction_status(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        normalized = value.strip().lower()
        if not normalized:
            return None
        return normalized

class TransactionResponse(BaseModel):
    id: str
    transaction_id: str
    customer_id: Optional[str] = None
    account_id: str
    transaction_date: str
    amount: float
    currency: Optional[str] = None
    transaction_type: str
    merchant: str
    beneficiary_id: Optional[str] = None
    location: str
    channel: Optional[str] = None
    transaction_status: Optional[str] = None
    description: str
    user_id: str
    created_at: str
    risk_score: Optional[int] = None
    risk_category: Optional[Literal["Low", "Medium", "High"]] = None
    risk_explanation: Optional[str] = None
    risk_triggered_rules: Optional[List[Dict[str, Any]]] = None

class ValidationErrorItem(BaseModel):
    row: int
    transaction_id: Optional[str] = None
    reason: str
    field: Optional[str] = None

class TransactionImportResponse(BaseModel):
    total_processed: int
    imported_count: int
    skipped_duplicates: int
    invalid_count: int
    errors: List[ValidationErrorItem]
    analyzed_alerts_count: int


class DemoLoadResponse(TransactionImportResponse):
    documents_total: int = 0
    documents_indexed: int = 0
    documents_skipped: int = 0
    documents_failed: int = 0

# Risk Monitoring Schemas
class TriggeredRuleResponse(BaseModel):
    rule_id: str
    rule_name: str
    description: str
    weight: int
    details: str

class RiskAlertResponse(BaseModel):
    id: str
    alert_id: str
    transaction_id: str
    account_id: str
    amount: float
    currency: Optional[str] = None
    transaction_date: str
    risk_score: int
    risk_category: str
    triggered_rules: List[TriggeredRuleResponse]
    explanation: str
    status: str
    created_at: str
    updated_at: Optional[str] = None
    transaction_details: Optional[TransactionResponse] = None

class RiskAlertUpdate(BaseModel):
    status: Literal["Pending Review", "Under Investigation", "Resolved", "Dismissed"]

class RiskRuleResponse(BaseModel):
    id: str
    rule_id: str
    name: str
    description: str
    category: str
    weight: int
    is_enabled: bool
    parameters: Dict[str, Any]

class RiskRuleUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    weight: Optional[int] = None
    is_enabled: Optional[bool] = None
    parameters: Optional[Dict[str, Any]] = None

# Document Schemas
class DocumentResponse(BaseModel):
    id: str
    document_id: str
    filename: str
    file_size: int
    doc_type: str
    total_pages: int
    total_chunks: int
    status: str # "processing", "indexed", "failed"
    error_message: Optional[str] = None
    created_at: str

# Assistant / RAG Schemas
class QuestionRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    transaction_id: Optional[str] = None
    account_id: Optional[str] = None
    conversation_id: Optional[str] = Field(default=None, max_length=128)
    model_preference: Optional[str] = Field(default=None, max_length=64)

    @field_validator("question")
    @classmethod
    def validate_question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Question cannot be blank.")
        return value

class ClearConversationRequest(BaseModel):
    conversation_id: Optional[str] = Field(default=None, max_length=128)

class CitationResponse(BaseModel):
    document_name: str
    page_number: int
    chunk_id: str
    content: str
    relevance_score: Optional[float] = None

class SupportingEvidenceResponse(BaseModel):
    transactions: Optional[List[Dict[str, Any]]] = None
    risk_indicators: Optional[List[Dict[str, Any]]] = None
    transaction_id: Optional[str] = None
    account_id: Optional[str] = None
    investigations: Optional[List[Dict[str, Any]]] = None

class ChatMessageResponse(BaseModel):
    id: str
    role: str
    content: str
    timestamp: str
    citations: Optional[List[CitationResponse]] = None
    supporting_evidence: Optional[SupportingEvidenceResponse] = None
    error: Optional[bool] = False
    conversation_id: Optional[str] = None
    intent: Optional[str] = None
    model_used: Optional[str] = None
    latency_ms: Optional[int] = None

# Investigation Schemas
class InvestigationCreate(BaseModel):
    investigation_type: Literal["Transaction", "Account"] = "Transaction"
    transaction_id: Optional[str] = Field(default=None, min_length=1, max_length=128)
    account_id: str = Field(min_length=1, max_length=128)
    alert_id: Optional[str] = None
    transaction_ids: List[str] = Field(default_factory=list, max_length=500)
    alert_ids: List[str] = Field(default_factory=list, max_length=500)
    notes: Optional[str] = ""
    status: Optional[Literal["Open", "Under Review", "Pending Review", "Under Investigation", "Resolved", "Closed", "Dismissed"]] = "Open"
    title: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=10000)
    priority: Optional[Literal["Low", "Medium", "High", "Critical"]] = "Medium"
    assigned_analyst: Optional[str] = Field(default=None, max_length=128)

class InvestigationUpdate(BaseModel):
    status: Optional[Literal["Open", "Under Review", "Pending Review", "Under Investigation", "Resolved", "Closed", "Dismissed"]] = None
    notes: Optional[str] = None
    findings: Optional[str] = None
    recommendations: Optional[str] = None
    resolution_summary: Optional[str] = None
    assigned_analyst: Optional[str] = Field(default=None, max_length=128)
    evidence_document_ids: Optional[List[str]] = None

class InvestigationResponse(BaseModel):
    id: str
    investigation_id: str
    investigation_type: Literal["Transaction", "Account"] = "Transaction"
    transaction_id: Optional[str] = None
    account_id: str
    alert_id: Optional[str] = None
    risk_score: Optional[int] = None
    risk_category: Optional[str] = None
    status: str
    notes: str
    findings: str
    recommendations: str
    title: Optional[str] = None
    description: Optional[str] = None
    priority: Optional[str] = "Medium"
    assigned_analyst: Optional[str] = None
    resolved_by: Optional[str] = None
    resolved_at: Optional[str] = None
    resolution_summary: Optional[str] = None
    evidence_document_ids: List[str] = Field(default_factory=list)
    transaction_ids: List[str] = Field(default_factory=list)
    alert_ids: List[str] = Field(default_factory=list)
    account_risk_summary: Optional[str] = None
    relevant_transaction_count: Optional[int] = None
    combined_transaction_value: Optional[float] = None
    combined_value_by_currency: Dict[str, float] = Field(default_factory=dict)
    average_transaction_amount: Optional[float] = None
    repeated_transaction_patterns: List[Dict[str, Any]] = Field(default_factory=list)
    frequency_observations: List[str] = Field(default_factory=list)
    timing_observations: List[str] = Field(default_factory=list)
    historical_comparison_available: Optional[bool] = None
    related_transactions: List[Dict[str, Any]] = Field(default_factory=list)
    related_alerts: List[Dict[str, Any]] = Field(default_factory=list)
    created_at: str
    updated_at: str
    transaction: Optional[TransactionResponse] = None
    alert: Optional[RiskAlertResponse] = None

# Dashboard Schemas
class DashboardSummaryResponse(BaseModel):
    total_transactions: int
    analyzed_transactions: int
    successful_transactions: int
    failed_transactions: int
    flagged_transactions: int
    low_risk_count: int
    medium_risk_count: int
    high_risk_count: int
    total_investigations: int
    active_investigations: int
    resolved_investigations: int
    uploaded_documents: int
    indexed_documents: int
    total_volume: float
    total_volume_by_currency: Dict[str, float]
    duplicate_records: int
    invalid_records: int
    total_risk_alerts: int = 0
    transaction_level_investigations: int = 0
    account_level_investigations: int = 0
    open_investigations: int = 0
    under_review_investigations: int = 0

class DashboardChartsResponse(BaseModel):
    risk_distribution: List[Dict[str, Any]]
    daily_volume: List[Dict[str, Any]]
    activity_timeline: List[Dict[str, Any]]
    category_comparison: List[Dict[str, Any]]
    risk_score_trend: List[Dict[str, Any]]
    transaction_type_distribution: List[Dict[str, Any]]
    accounts: List[Dict[str, Any]] = Field(default_factory=list)
    account_transaction_volume: List[Dict[str, Any]] = Field(default_factory=list)
    account_amount_comparison: List[Dict[str, Any]] = Field(default_factory=list)
    account_risk_distribution: List[Dict[str, Any]] = Field(default_factory=list)
    account_risk_score_trends: List[Dict[str, Any]] = Field(default_factory=list)
    account_transaction_frequency: List[Dict[str, Any]] = Field(default_factory=list)
