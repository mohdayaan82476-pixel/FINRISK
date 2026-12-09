import os
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, HRFlowable
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

def generate_sample_pdfs():
    backend_dir = Path(__file__).resolve().parent
    repo_root = backend_dir.parent
    out_dirs = [
        backend_dir / "sample_data" / "sample_documents",
        repo_root / "sample_data" / "sample_documents",
    ]
    for d in out_dirs:
        d.mkdir(parents=True, exist_ok=True)

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'DocTitle', parent=styles['Heading1'], fontName='Helvetica-Bold', fontSize=16, leading=20, textColor=colors.HexColor('#172033')
    )
    h2_style = ParagraphStyle(
        'DocH2', parent=styles['Heading2'], fontName='Helvetica-Bold', fontSize=12, leading=16, textColor=colors.HexColor('#315C85'), spaceBefore=10, spaceAfter=4
    )
    body = ParagraphStyle(
        'DocBody', parent=styles['Normal'], fontName='Helvetica', fontSize=9.5, leading=14, textColor=colors.HexColor('#334155')
    )
    bullet = ParagraphStyle(
        'DocBullet', parent=body, leftIndent=15, firstLineIndent=-10
    )

    # 1. AML_CFT_Transaction_Monitoring_Guidelines.pdf
    for base in out_dirs:
        doc1_path = base / "AML_CFT_Transaction_Monitoring_Guidelines.pdf"
        doc1 = SimpleDocTemplate(str(doc1_path), pagesize=letter, leftMargin=40, rightMargin=40, topMargin=40, bottomMargin=40)
        story1 = [
            Paragraph("AML/CFT Transaction Monitoring & Risk Typologies Framework", title_style),
            Paragraph("<b>Standard Operating Procedure for Banking & Fintech Operations — Circular AML-2026/04</b>", h2_style),
            HRFlowable(width="100%", thickness=1, color=colors.HexColor('#315C85'), spaceAfter=12),
            Paragraph("<b>1. Purpose & Scope</b>", h2_style),
            Paragraph(
                "This guideline outlines the automated surveillance and post-transaction monitoring thresholds applicable to financial transactions. "
                "Financial institutions must implement deterministic rule sets to detect unusual monetary activity, transactional velocity spikes, "
                "and timing anomalies across all customer accounts.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>2. High-Value Transaction Surveillance (Rule Ref: RULE-HIGH-AMOUNT)</b>", h2_style),
            Paragraph(
                "A baseline threshold of INR 50,000 is established as a potential risk indicator for individual retail accounts. Transactions equaling "
                "or exceeding this threshold require automated flagging for review. A single large debit or credit does not automatically indicate fraud, "
                "but necessitates verification against the customer's stated occupation, historical monthly turnover, and counterparty authenticity.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>3. Velocity and Rapid Succession Anomalies (Rule Ref: RULE-RAPID-SUCCESSION)</b>", h2_style),
            Paragraph(
                "Rapid multi-transaction behavior is defined as three or more successive transactions executed on the same account within a 15-minute window. "
                "Such behavior often indicates automated script execution, card testing, account compromise, or deliberate transaction structuring (smurfing) "
                "intended to bypass per-transaction velocity controls.",
                body
            ),
            PageBreak(), # Page 2
            Paragraph("AML/CFT Monitoring Guidelines — Section II: Operational Protocols", title_style),
            HRFlowable(width="100%", thickness=1, color=colors.HexColor('#315C85'), spaceAfter=12),
            Paragraph("<b>4. Temporal Risk Indicators (Rule Ref: RULE-UNUSUAL-TIMING)</b>", h2_style),
            Paragraph(
                "Transactions initiated between 23:00 hours (11:00 PM) and 05:00 hours (5:00 AM) are classified as unusual nocturnal operations. "
                "While consumer electronic commerce operates 24/7, high-value transfers initiated during non-standard hours require heightened analyst scrutiny, "
                "particularly when paired with a new merchant location or device identifier.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>5. Investigator Action Framework</b>", h2_style),
            Paragraph("Upon triggering an automated monitoring alert, compliance analysts are required to:", body),
            Paragraph("&bull; Review the 30-day transactional baseline of the originating account.", bullet),
            Paragraph("&bull; Cross-reference the counterparty or merchant with verified commercial registries.", bullet),
            Paragraph("&bull; Evaluate whether the transaction pattern aligns with known structuring or velocity typologies.", bullet),
            Paragraph("&bull; Formulate objective notes using prudent language: 'Potential Risk Indicator' rather than unsubstantiated claims.", bullet),
        ]
        doc1.build(story1)

        # 2. Banking_Fraud_Indicators_Framework.pdf
        doc2_path = base / "Banking_Fraud_Indicators_Framework.pdf"
        doc2 = SimpleDocTemplate(str(doc2_path), pagesize=letter, leftMargin=40, rightMargin=40, topMargin=40, bottomMargin=40)
        story2 = [
            Paragraph("Banking Fraud Risk Indicators & Anomaly Detection Framework", title_style),
            Paragraph("<b>Compliance Risk Management Division — Operational Guidance Note</b>", h2_style),
            HRFlowable(width="100%", thickness=1, color=colors.HexColor('#315C85'), spaceAfter=12),
            Paragraph("<b>1. Overview of Automated Risk Scoring</b>", h2_style),
            Paragraph(
                "Risk scoring in FinRisk AI operates on an additive deterministic model capping total score between 0 and 100. "
                "Score ranges reflect tier-based review urgencies: 0 to 29 represents Low Risk (standard baseline activity), "
                "30 to 59 represents Medium Risk (alert requiring compliance review), and 60 to 100 represents High Risk (priority alert for immediate investigation).",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>2. Repeated Transaction Typology (Rule Ref: RULE-REPEATED-TXN)</b>", h2_style),
            Paragraph(
                "Repeated transactions are characterized by multiple debits or transfers of the identical amount to the exact same merchant or recipient "
                "occurring within a 24-hour window. This pattern frequently correlates with system retry loops, duplicate processing errors, or unauthorized "
                "subscription exploitation. Investigators must verify whether the customer intended multiple duplicate charges.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>3. Inconsistent & Incomplete Metadata (Rule Ref: RULE-DATA-INCONSISTENCY)</b>", h2_style),
            Paragraph(
                "Data quality is a crucial foundation of financial integrity. Transactions with omitted merchant names, missing payment descriptions, "
                "or blank geographic points of origin indicate flawed routing or attempted concealment. Such transactions carry a +10 weight penalty.",
                body
            ),
            PageBreak(), # Page 2
            Paragraph("Banking Fraud Framework — Part B: Case Investigation Procedure", title_style),
            HRFlowable(width="100%", thickness=1, color=colors.HexColor('#315C85'), spaceAfter=12),
            Paragraph("<b>4. Case Status Transitions</b>", h2_style),
            Paragraph(
                "Every generated alert transitions through defined investigative states: 'Pending Review' upon generation, 'Under Investigation' "
                "when assigned to an analyst, and finally 'Resolved' (if documented and cleared) or 'Dismissed' (if confirmed as an operational false positive). "
                "Auditors inspect case findings and formal recommendations prior to case closure.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>5. Ethical AI and Non-Accusatory Principles</b>", h2_style),
            Paragraph(
                "Under international compliance standards (FATF and national banking authorities), automated risk algorithms must remain non-accusatory. "
                "Flagged transactions represent potential risk indicators, not definitive proof of illegality. Human analysts must always corroborate "
                "automated signals with contextual business records.",
                body
            ),
        ]
        doc2.build(story2)

        # 3. Regulatory_Circular_High_Risk_Transactions.pdf
        doc3_path = base / "Regulatory_Circular_High_Risk_Transactions.pdf"
        doc3 = SimpleDocTemplate(str(doc3_path), pagesize=letter, leftMargin=40, rightMargin=40, topMargin=40, bottomMargin=40)
        story3 = [
            Paragraph("Regulatory Circular: High-Risk Transactions & Due Diligence", title_style),
            Paragraph("<b>Statutory Directive on Suspicious Activity Monitoring and Documentation</b>", h2_style),
            HRFlowable(width="100%", thickness=1, color=colors.HexColor('#315C85'), spaceAfter=12),
            Paragraph("<b>1. Mandatory Documentation Requirements</b>", h2_style),
            Paragraph(
                "Regulated entities are mandated to preserve complete audit trails of all high-risk transaction reviews. "
                "When a transaction triggers composite indicators (such as high monetary amount combined with nocturnal timing or rapid velocity), "
                "a formal Investigation Case must be opened within 48 hours of detection.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>2. Enhanced Due Diligence (EDD) Trigger Criteria</b>", h2_style),
            Paragraph(
                "EDD procedures are initiated when an account achieves a cumulative risk score of 60 or above. "
                "EDD includes requesting proof of source of funds, verifying merchant corporate credentials, and conducting adverse media screening. "
                "Analysts must compile their rationale into a downloadable Audit Report containing all triggered rules and citations.",
                body
            ),
            Spacer(1, 8),
            Paragraph("<b>3. Zero and Negative Value Anomalies</b>", h2_style),
            Paragraph(
                "Financial reporting systems must strictly reject transactions carrying zero or negative amounts as data validation failures. "
                "Zero-amount debits are frequently utilized by unauthorized automated probes to test card validity, while negative amounts represent "
                "reconciliation errors that must not be processed as normal customer debits.",
                body
            ),
        ]
        doc3.build(story3)

    print("Sample PDF documents generated successfully.")

if __name__ == "__main__":
    generate_sample_pdfs()
