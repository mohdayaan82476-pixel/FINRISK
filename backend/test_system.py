import asyncio
import io
import os
import sys
from pathlib import Path

# Add backend directory to path
backend_dir = Path(__file__).resolve().parent
sys.path.insert(0, str(backend_dir))

from app.config import settings
from app.database import db_manager, get_database
from app.services.auth_service import get_password_hash, verify_password, create_access_token
from app.services.transaction_service import TransactionService
from app.services.risk_engine import RiskRuleEngine
from app.services.document_service import DocumentService
from app.services.embedding_service import embedding_service
from app.services.retrieval_service import get_vector_store
from app.services.rag_service import rag_service
from app.services.report_service import ReportService
from app.schemas.schemas import UserCreate

async def run_comprehensive_tests():
    print("=" * 70)
    print("STARTING COMPREHENSIVE END-TO-END TEST SUITE: FINRISK AI")
    print("=" * 70)

    # 1. Database Initialization
    print("\n[TEST 1] Initializing Database Connection & Seeding...")
    await db_manager.connect()
    db = get_database()
    assert db is not None, "Database instance should not be None"
    rules_count = await db.risk_rules.count_documents({})
    print(f"  -> Database active. Mode: {'Local Resilient Store' if db_manager.using_fallback else 'MongoDB Native'}")
    print(f"  -> Default deterministic risk rules in DB: {rules_count}")
    assert rules_count >= 5, "At least 5 default deterministic rules should be seeded"
    print("  [PASS] Test 1: Database & Rule Seeding Verified.")

    # 2. Authentication & JWT
    print("\n[TEST 2] Testing Password Hashing & JWT Token Generation...")
    plain_pw = "SecureFinPass@2026"
    hashed = get_password_hash(plain_pw)
    assert verify_password(plain_pw, hashed), "Password verification failed"
    assert not verify_password("WrongPassword", hashed), "Invalid password should fail verification"

    token = create_access_token({"sub": "TEST-USER-001", "role": "user"})
    assert isinstance(token, str) and len(token) > 20, "JWT token should be valid string"
    print("  -> Bcrypt hashing and JWT generation verified.")
    print("  [PASS] Test 2: Authentication Security Verified.")

    # 3. Transaction CSV Parser & Data Validation
    print("\n[TEST 3] Testing Transaction Import & Banking Data Quality Validation...")
    sample_csv_path = settings.SAMPLE_DATA_DIR / "sample_transactions.csv"
    assert sample_csv_path.exists(), f"Sample CSV file not found at {sample_csv_path}"

    with open(sample_csv_path, "r", encoding="utf-8") as f:
        csv_content = f.read()

    test_user_id = "USR-TEST-ANALYST"
    # Clean previous test transactions for idempotency
    await db.transactions.delete_many({"user_id": test_user_id})
    await db.risk_alerts.delete_many({"user_id": test_user_id})

    tx_service = TransactionService()
    report = await tx_service.import_csv_file(csv_content, test_user_id)

    print(f"  -> Total CSV Rows Processed: {report['total_processed']}")
    print(f"  -> Successfully Imported Records: {report['imported_count']}")
    print(f"  -> Rejected Records: {report['invalid_count']}")

    # Verify that zero-amount and negative-amount rows were strictly rejected
    rejected_reasons = [e["reason"] for e in report["errors"]]
    has_zero_rejection = any("0.0" in r or "greater than zero" in r or "strictly positive" in r for r in rejected_reasons)
    has_negative_rejection = any("-250" in r or "strictly positive" in r for r in rejected_reasons)

    assert has_zero_rejection, "Row with zero amount (TXN-0124) MUST be rejected by validation!"
    assert has_negative_rejection, "Row with negative amount (TXN-0125) MUST be rejected by validation!"
    print(f"  -> Verified zero and negative amount records were caught and rejected with error feedback.")

    # Test Deduplication: Re-importing should import 0 and flag duplicates
    dup_report = await tx_service.import_csv_file(csv_content, test_user_id)
    assert dup_report["imported_count"] == 0, "Duplicate transactions must not be re-imported!"
    assert dup_report["skipped_duplicates"] > 0, "Deduplication must report skipped duplicates!"
    print(f"  -> Duplicate import prevention confirmed: {dup_report['skipped_duplicates']} duplicates skipped.")
    print("  [PASS] Test 3: Transaction Validation & Deduplication Verified.")

    # 4. Deterministic Risk Engine Evaluation
    print("\n[TEST 4] Testing Deterministic Risk Rule Scoring & Alert Generation...")
    engine = RiskRuleEngine(db)
    analysis_res = await engine.analyze_user_transactions(test_user_id)
    alerts_cursor = db.risk_alerts.find({"user_id": test_user_id})
    alerts = await alerts_cursor.to_list(100)

    print(f"  -> Total transactions evaluated: {analysis_res['total_analyzed']}")
    print(f"  -> Risk alerts generated: {len(alerts)}")
    assert len(alerts) > 0, "Risk engine should have generated alerts for test dataset!"

    # Verify high value detection
    high_val_alert = next((a for a in alerts if a["transaction_id"] in ("TXN-0111", "TXN-0112")), None)
    assert high_val_alert is not None, "TXN-0111 or TXN-0112 (high value) must be flagged!"
    assert high_val_alert["risk_score"] >= 25, "High value alert must contribute weight"
    print(f"  -> High Amount Rule Flagged: {high_val_alert['transaction_id']} (Score: {high_val_alert['risk_score']})")

    # Verify non-accusatory phrasing
    for a in alerts:
        assert "fraudulent person" not in a["explanation"].lower(), "Engine must not accuse individuals"
        assert "Potential Risk Indicator" in a["explanation"] or "Requires review" in a["explanation"]
    print("  -> Confirmed non-accusatory compliance phrasing on all alerts.")
    print("  [PASS] Test 4: Deterministic Risk Rule Engine Verified.")

    # 5. NLP PDF Processing, Embeddings & FAISS Retrieval
    print("\n[TEST 5] Testing NLP Document Processing, SentenceTransformers & FAISS Vector Index...")
    sample_doc_path = settings.SAMPLE_DATA_DIR / "sample_documents" / "AML_CFT_Transaction_Monitoring_Guidelines.pdf"
    assert sample_doc_path.exists(), f"Sample PDF guideline not found at {sample_doc_path}"

    # Extract text with PyMuPDF
    import pymupdf
    pdf_doc = pymupdf.open(str(sample_doc_path))
    pages = pdf_doc.page_count
    assert pages >= 2, "Sample PDF should have at least 2 pages"
    raw_text = pdf_doc.load_page(0).get_text("text")
    pdf_doc.close()
    assert len(raw_text) > 100, "PyMuPDF text extraction should return readable text"
    print(f"  -> PyMuPDF extracted {len(raw_text)} chars from page 1 of {sample_doc_path.name}")

    # Test Embedding Generation
    test_chunks = [
        "A baseline threshold of INR 50,000 is established as a potential risk indicator for individual retail accounts.",
        "Rapid multi-transaction behavior is defined as three or more successive transactions within a 15-minute window.",
        "Transactions initiated between 23:00 hours and 05:00 hours are classified as nocturnal operations requiring scrutiny."
    ]
    vectors = embedding_service.embed_texts(test_chunks)
    assert vectors.shape == (3, 384), f"Embeddings shape should be (3, 384), got {vectors.shape}"
    print(f"  -> SentenceTransformers generated normalized vectors: shape {vectors.shape}")

    # Test FAISS Vector Indexing & Search
    vector_store = get_vector_store(test_user_id)
    chunk_metadata = [
        {"chunk_id": f"TEST_C_{i}", "document_id": "DOC-AML-01", "document_name": "AML_CFT_Guidelines.pdf", "page_number": i + 1, "content": text}
        for i, text in enumerate(test_chunks)
    ]
    vector_store.add_documents(chunk_metadata, vectors)

    query = "What is the threshold for rapid multi-transaction frequency?"
    query_vector = embedding_service.embed_query(query)
    search_results = vector_store.search(query_vector, top_k=2)
    assert len(search_results) > 0, "FAISS search should return matched chunks"
    top_match = search_results[0]
    print(f"  -> FAISS Top Match: [{top_match['document_name']} Page {top_match['page_number']}] Relevance Score: {top_match['relevance_score']:.4f}")
    assert "rapid" in top_match["content"].lower() or "successive" in top_match["content"].lower()

    # Test Document Deletion Vector Purge
    vector_store.remove_document("DOC-AML-01")
    post_delete_results = vector_store.search(query_vector, top_k=2)
    assert len(post_delete_results) == 0, "Purged document vectors must not appear in subsequent searches!"
    print("  -> Confirmed document deletion successfully purges vectors from FAISS index.")
    print("  [PASS] Test 5: NLP Extraction, Embeddings & FAISS Indexing Verified.")

    # 6. RAG Pipeline Context Construction & Grounding
    print("\n[TEST 6] Testing RAG Context Assembly & Gemini Prompt Construction...")
    # Add back chunks for RAG test
    vector_store.add_documents(chunk_metadata, vectors)
    rag_response = await rag_service.generate_response(
        question="Why was transaction TXN-0111 flagged and what guidelines apply?",
        user_id=test_user_id,
        transaction_id="TXN-0111",
    )
    assert rag_response["role"] == "assistant"
    assert len(rag_response["content"]) > 50, "Assistant should return response"
    print(f"  -> Citations Returned: {len(rag_response['citations'])}")
    for cite in rag_response["citations"]:
        print(f"     * {cite['document_name']} (Page {cite['page_number']})")
    assert len(rag_response["citations"]) > 0, "RAG assistant must return document citations"
    print("  [PASS] Test 6: RAG Context Assembly & Grounding Verified.")

    # 7. Investigation Case Management
    print("\n[TEST 7] Testing Case Investigation Lifecycle...")
    inv_id = "INV-TEST-001"
    inv_doc = {
        "investigation_id": inv_id,
        "transaction_id": "TXN-0111",
        "account_id": "DEMO-ACC-002",
        "risk_score": 85,
        "risk_category": "High",
        "status": "Under Investigation",
        "notes": "Analyst verified counterparty invoice.",
        "findings": "High-value acquisition pattern detected.",
        "recommendations": "Request proof of business authorization.",
        "user_id": test_user_id,
        "created_at": "2026-11-14 21:00:00",
        "updated_at": "2026-11-14 21:00:00",
    }
    await db.investigations.delete_many({"investigation_id": inv_id})
    await db.investigations.insert_one(inv_doc)

    fetched_inv = await db.investigations.find_one({"investigation_id": inv_id})
    assert fetched_inv is not None and fetched_inv["status"] == "Under Investigation"
    print(f"  -> Investigation case {inv_id} created and verified in database.")
    print("  [PASS] Test 7: Case Management Verified.")

    # 8. ReportLab PDF Audit Report Generation
    print("\n[TEST 8] Testing ReportLab PDF Report Generation...")
    sample_tx = {"transaction_id": "TXN-0111", "account_id": "DEMO-ACC-002", "amount": 98500.0, "transaction_type": "debit", "transaction_date": "2026-11-05 14:20:00", "merchant": "BluePeak Electronics", "location": "Bengaluru", "description": "High-value demo purchase"}
    sample_alert = {"risk_score": 85, "risk_category": "High", "triggered_rules": [{"rule_id": "RULE-HIGH-AMOUNT", "rule_name": "High Transaction Amount", "description": "Amount exceeds threshold of ₹50,000", "weight": 25}], "explanation": "Potential Risk Indicator: Triggered High Transaction Amount."}
    pdf_buffer = ReportService.generate_investigation_pdf(inv_doc, sample_tx, sample_alert)
    pdf_bytes = pdf_buffer.getvalue()
    assert pdf_bytes.startswith(b"%PDF"), "Generated report buffer must be a valid PDF beginning with %PDF header!"
    assert len(pdf_bytes) > 2000, f"PDF report size ({len(pdf_bytes)} bytes) should be non-trivial"
    print(f"  -> Generated compliant PDF audit report: {len(pdf_bytes)} bytes with valid %PDF header.")
    print("  [PASS] Test 8: ReportLab PDF Generation Verified.")

    # Clean up test artifacts
    await db.transactions.delete_many({"user_id": test_user_id})
    await db.risk_alerts.delete_many({"user_id": test_user_id})
    await db.investigations.delete_many({"user_id": test_user_id})
    vector_store.remove_document("DOC-AML-01")

    print("\n" + "=" * 70)
    print("ALL 8 END-TO-END VERIFICATION TESTS PASSED SUCCESSFULLY! (100% GREEN)")
    print("=" * 70)

if __name__ == "__main__":
    asyncio.run(run_comprehensive_tests())
