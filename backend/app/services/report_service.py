import io
from datetime import datetime
from typing import Any, Dict
from xml.sax.saxutils import escape
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    HRFlowable,
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch

class ReportService:
    @staticmethod
    def generate_account_investigation_pdf(
        investigation: Dict[str, Any], transactions: list[Dict[str, Any]],
        alerts: list[Dict[str, Any]], document_citations: list[Dict[str, Any]] | None = None,
    ) -> io.BytesIO:
        """Build an account case report from its user-scoped linked evidence."""
        buffer = io.BytesIO()
        doc = SimpleDocTemplate(buffer, pagesize=letter, rightMargin=36, leftMargin=36, topMargin=36, bottomMargin=36)
        styles = getSampleStyleSheet()
        title = ParagraphStyle('AccountTitle', parent=styles['Heading1'], textColor=colors.HexColor('#172033'))
        body = ParagraphStyle('AccountBody', parent=styles['Normal'], fontSize=8, leading=11)
        heading = ParagraphStyle('AccountHeading', parent=styles['Heading2'], fontSize=12, textColor=colors.HexColor('#315C85'))
        label = ParagraphStyle('AccountLabel', parent=body, fontName='Helvetica-Bold')
        esc = lambda value: escape(str(value if value is not None else 'N/A'))
        elements = [Paragraph('FinRisk AI - Account Investigation Report', title),
                    Paragraph('CONFIDENTIAL // REGULATORY RISK & AUDIT INTELLIGENCE', body), Spacer(1, 10)]
        meta = [
            [Paragraph('Investigation ID', label), Paragraph(esc(investigation.get('investigation_id')), body), Paragraph('Account', label), Paragraph(esc(investigation.get('account_id')), body)],
            [Paragraph('Status', label), Paragraph(esc(investigation.get('status')), body), Paragraph('Transactions', label), Paragraph(str(len(transactions)), body)],
            [Paragraph('Peak transaction assessment', label), Paragraph(f"{esc(investigation.get('risk_category'))} · {esc(investigation.get('risk_score'))}/100", body), Paragraph('Generated', label), Paragraph(datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC'), body)],
        ]
        elements.append(Table(meta, colWidths=[1.45*inch, 2.15*inch, 1.25*inch, 2.1*inch], style=TableStyle([('BOX',(0,0),(-1,-1),.5,colors.HexColor('#CBD5E1')),('INNERGRID',(0,0),(-1,-1),.4,colors.HexColor('#E2E8F0')),('BACKGROUND',(0,0),(-1,-1),colors.HexColor('#F8FAFC')),('VALIGN',(0,0),(-1,-1),'TOP'),('PADDING',(0,0),(-1,-1),6)])))
        elements += [Spacer(1, 10), Paragraph('Account review summary', heading), Paragraph(esc(investigation.get('account_risk_summary') or investigation.get('description') or 'No summary recorded.'), body)]
        if not investigation.get('historical_comparison_available', False):
            elements.append(Paragraph('Historical comparison is unavailable because recorded dates do not span the required period.', body))
        elements += [Paragraph('Investigator notes and findings', heading), Paragraph(f"<b>Notes:</b> {esc(investigation.get('notes') or 'None recorded')}", body), Paragraph(f"<b>Findings:</b> {esc(investigation.get('findings') or 'None recorded')}", body), Paragraph(f"<b>Recommendations:</b> {esc(investigation.get('recommendations') or 'None recorded')}", body), Paragraph('Linked transactions', heading)]
        rows = [[Paragraph('Transaction', label), Paragraph('Date', label), Paragraph('Amount', label), Paragraph('Risk', label), Paragraph('Alert IDs', label)]]
        for txn in transactions:
            txn_alerts = [a.get('alert_id') for a in alerts if a.get('transaction_id') == txn.get('transaction_id')]
            rows.append([Paragraph(esc(txn.get('transaction_id')), body), Paragraph(esc(txn.get('transaction_date')), body), Paragraph(f"{esc(txn.get('currency') or 'INR')} {float(txn.get('amount') or 0):,.2f}", body), Paragraph(f"{esc(txn.get('risk_category'))} · {esc(txn.get('risk_score'))}", body), Paragraph(esc(', '.join(txn_alerts) or 'None'), body)])
        tx_table = Table(rows, colWidths=[1.35*inch, 1.55*inch, 1.25*inch, 1.1*inch, 1.65*inch], repeatRows=1)
        tx_table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#EDF2F7')),('BOX',(0,0),(-1,-1),.5,colors.HexColor('#CBD5E1')),('INNERGRID',(0,0),(-1,-1),.4,colors.HexColor('#E2E8F0')),('VALIGN',(0,0),(-1,-1),'TOP'),('PADDING',(0,0),(-1,-1),4)]))
        elements.append(tx_table)
        if document_citations:
            elements.append(Paragraph('Retrieved document references', heading))
            for citation in document_citations:
                elements.append(Paragraph(f"<b>{esc(citation.get('document_name'))} · Page {esc(citation.get('page_number'))}</b>", body))
        elements += [Spacer(1, 12), HRFlowable(width='100%', thickness=.5, color=colors.HexColor('#94A3B8')), Paragraph('Automated assessments are indicators for human analyst review and do not constitute an accusation of fraudulent conduct.', body)]
        doc.build(elements)
        buffer.seek(0)
        return buffer

    @staticmethod
    def generate_investigation_pdf(
        investigation: Dict[str, Any],
        transaction: Dict[str, Any],
        alert: Dict[str, Any],
        document_citations: list[Dict[str, Any]] | None = None,
    ) -> io.BytesIO:
        """
        Builds a comprehensive, professional compliance investigation PDF report.
        """
        buffer = io.BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=letter,
            rightMargin=36,
            leftMargin=36,
            topMargin=36,
            bottomMargin=36,
        )

        styles = getSampleStyleSheet()

        # Custom typography styles
        title_style = ParagraphStyle(
            'ReportTitle',
            parent=styles['Heading1'],
            fontName='Helvetica-Bold',
            fontSize=18,
            leading=22,
            textColor=colors.HexColor('#172033'),
        )
        subtitle_style = ParagraphStyle(
            'ReportSubtitle',
            parent=styles['Normal'],
            fontName='Helvetica',
            fontSize=9,
            leading=12,
            textColor=colors.HexColor('#64748B'),
        )
        section_heading = ParagraphStyle(
            'SectionHeading',
            parent=styles['Heading2'],
            fontName='Helvetica-Bold',
            fontSize=12,
            leading=15,
            textColor=colors.HexColor('#315C85'),
            spaceBefore=12,
            spaceAfter=6,
        )
        body_style = ParagraphStyle(
            'Body',
            parent=styles['Normal'],
            fontName='Helvetica',
            fontSize=9,
            leading=13,
            textColor=colors.HexColor('#172033'),
        )
        label_style = ParagraphStyle(
            'Label',
            parent=styles['Normal'],
            fontName='Helvetica-Bold',
            fontSize=9,
            leading=13,
            textColor=colors.HexColor('#475569'),
        )

        elements = []

        # Header Block
        elements.append(Paragraph("FinRisk AI - Compliance Investigation Report", title_style))
        elements.append(Paragraph("CONFIDENTIAL // REGULATORY RISK & AUDIT INTELLIGENCE", subtitle_style))
        elements.append(Spacer(1, 6))
        elements.append(HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#315C85'), spaceAfter=10))

        # Case Metadata Summary Table
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S UTC")
        inv_id = investigation.get("investigation_id", "N/A")
        tx_id = transaction.get("transaction_id", "N/A")
        acc_id = transaction.get("account_id", "N/A")
        score = alert.get("risk_score", investigation.get("risk_score", transaction.get("risk_score")))
        cat = alert.get("risk_category", investigation.get("risk_category", transaction.get("risk_category")))
        score_text = f"<b>{escape(str(score))} / 100</b> ({escape(str(cat))})" if score is not None and cat else "Not analyzed"
        status = investigation.get("status", "No investigation opened")

        meta_data = [
            [
                Paragraph("<b>Investigation ID:</b>", label_style),                 Paragraph(escape(str(inv_id)), body_style),
                Paragraph("<b>Generated Date:</b>", label_style), Paragraph(escape(now_str), body_style)
            ],
            [
                Paragraph("<b>Target Transaction:</b>", label_style),                 Paragraph(escape(str(tx_id)), body_style),
                Paragraph("<b>Account Number:</b>", label_style), Paragraph(escape(str(acc_id)), body_style)
            ],
            [
                Paragraph("<b>Calculated Risk Score:</b>", label_style), Paragraph(score_text, body_style),
                Paragraph("<b>Review Status:</b>", label_style), Paragraph(f"<b>{escape(str(status))}</b>", body_style)
            ],
        ]
        meta_table = Table(meta_data, colWidths=[1.5 * inch, 2.0 * inch, 1.5 * inch, 2.5 * inch])
        meta_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
            ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
            ('TOPPADDING', (0, 0), (-1, -1), 5),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
            ('LEFTPADDING', (0, 0), (-1, -1), 8),
            ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        ]))
        elements.append(meta_table)
        elements.append(Spacer(1, 10))

        elements.append(Paragraph("Case Description & Assignment", section_heading))
        elements.append(Paragraph(f"<b>Title:</b> {escape(str(investigation.get('title') or 'N/A'))}", body_style))
        elements.append(Paragraph(f"<b>Assigned analyst:</b> {escape(str(investigation.get('assigned_analyst') or 'N/A'))}", body_style))
        elements.append(Paragraph(f"<b>Description:</b> {escape(str(investigation.get('description') or 'No description recorded.'))}", body_style))
        elements.append(Spacer(1, 8))

        # Section 1: Transaction Particulars
        elements.append(Paragraph("1. Transaction Particulars", section_heading))
        amount_val = float(transaction.get("amount", 0.0))
        currency = str(transaction.get("currency") or "INR").upper()
        amount_text = f"INR {amount_val:,.2f}" if currency == "INR" else f"{currency} {amount_val:,.2f}"
        tx_data = [
            [Paragraph("Field", label_style), Paragraph("Detail", label_style)],
            [Paragraph("Amount", label_style), Paragraph(escape(amount_text), body_style)],
            [Paragraph("Customer ID", label_style), Paragraph(escape(str(transaction.get("customer_id") or "N/A")), body_style)],
            [Paragraph("Transaction Type", label_style), Paragraph(escape(str(transaction.get("transaction_type", "N/A")).upper()), body_style)],
            [Paragraph("Execution Timestamp", label_style), Paragraph(escape(str(transaction.get("transaction_date", "N/A"))), body_style)],
            [Paragraph("Counterparty / Merchant", label_style), Paragraph(escape(str(transaction.get("merchant", "N/A"))), body_style)],
            [Paragraph("Beneficiary ID", label_style), Paragraph(escape(str(transaction.get("beneficiary_id") or "N/A")), body_style)],
            [Paragraph("Geographic Location", label_style), Paragraph(escape(str(transaction.get("location", "N/A"))), body_style)],
            [Paragraph("Channel", label_style), Paragraph(escape(str(transaction.get("channel") or "N/A")), body_style)],
            [Paragraph("Transaction Status", label_style), Paragraph(escape(str(transaction.get("transaction_status") or "N/A")), body_style)],
            [Paragraph("Description / Narration", label_style), Paragraph(escape(str(transaction.get("description", "N/A"))), body_style)],
        ]
        tx_table = Table(tx_data, colWidths=[2.2 * inch, 5.3 * inch])
        tx_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
            ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ]))
        elements.append(tx_table)
        elements.append(Spacer(1, 10))

        # Section 2: Triggered Deterministic Risk Rules
        elements.append(Paragraph("2. Triggered Deterministic Risk Rules", section_heading))
        rules = alert.get("triggered_rules") or transaction.get("risk_triggered_rules", [])
        if rules:
            rule_data = [[
                Paragraph("Rule Code", label_style),
                Paragraph("Rule Name", label_style),
                Paragraph("Weight", label_style),
                Paragraph("Observed Indicator Details", label_style),
            ]]
            for r in rules:
                rule_data.append([
                    Paragraph(escape(str(r.get("rule_id", "N/A"))), body_style),
                    Paragraph(escape(str(r.get("rule_name", "N/A"))), body_style),
                    Paragraph(f"+{escape(str(r.get('weight', 'N/A')))}", body_style),
                    Paragraph(escape(str(r.get("description", "N/A")).replace("₹", "INR ")), body_style),
                ])
            rule_table = Table(rule_data, colWidths=[1.5 * inch, 2.0 * inch, 0.8 * inch, 3.2 * inch])
            rule_table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
                ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
                ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
            ]))
            elements.append(rule_table)
        else:
            if alert:
                elements.append(Paragraph("The persisted alert does not contain triggered-rule details.", body_style))
            else:
                elements.append(Paragraph("No risk alert record is available for this transaction.", body_style))
        elements.append(Spacer(1, 10))

        # Section 3: Risk explanation from the persisted backend evaluation
        elements.append(Paragraph("3. Risk Assessment Explanation", section_heading))
        risk_explanation = alert.get("explanation") or transaction.get("risk_explanation")
        if risk_explanation:
            elements.append(Paragraph(escape(str(risk_explanation)), body_style))
        elif score is not None and cat:
            elements.append(Paragraph(
                f"The stored investigation assessment is {escape(str(score))} / 100 ({escape(str(cat))}). "
                "No current risk alert explanation is available.",
                body_style,
            ))
        else:
            elements.append(Paragraph("No risk score or explanation is available for this transaction.", body_style))
        elements.append(Spacer(1, 10))

        # Section 4: Compliance Findings & Investigator Notes
        elements.append(Paragraph("4. Compliance Case Notes & Analysis", section_heading))
        notes_text = investigation.get("notes") or "No investigator notes recorded."
        elements.append(Paragraph(escape(str(notes_text)), body_style))
        elements.append(Spacer(1, 8))

        findings_text = investigation.get("findings") or "No investigation findings recorded."
        elements.append(Paragraph("<b>Key Findings:</b>", label_style))
        elements.append(Paragraph(escape(str(findings_text)), body_style))
        elements.append(Spacer(1, 8))

        recs_text = investigation.get("recommendations") or "No recommendations recorded."
        elements.append(Paragraph("<b>Recommended Next Actions:</b>", label_style))
        elements.append(Paragraph(escape(str(recs_text)), body_style))
        evidence_docs = investigation.get("evidence_documents") or []
        elements.append(Spacer(1, 8))
        elements.append(Paragraph("Supporting Document References", label_style))
        if evidence_docs:
            for evidence_doc in evidence_docs:
                elements.append(Paragraph(
                    f"{escape(str(evidence_doc.get('filename') or evidence_doc.get('document_id') or 'Document'))} "
                    f"({escape(str(evidence_doc.get('document_id') or 'ID unavailable'))}; status: {escape(str(evidence_doc.get('status') or 'unknown'))})",
                    body_style,
                ))
        else:
            elements.append(Paragraph("No supporting documents are attached to this case.", body_style))
        resolution = investigation.get("resolution_summary")
        if resolution:
            elements.append(Spacer(1, 8))
            elements.append(Paragraph("<b>Resolution Summary:</b>", label_style))
            elements.append(Paragraph(escape(str(resolution)), body_style))
            elements.append(Paragraph(
                f"Resolved by {escape(str(investigation.get('resolved_by') or 'N/A'))} on {escape(str(investigation.get('resolved_at') or 'N/A'))}.",
                body_style,
            ))
        elements.append(Spacer(1, 15))

        history = investigation.get("history") or []
        if history:
            elements.append(Paragraph("5. Investigation History", section_heading))
            for event in history:
                changes = event.get("changes") or {}
                if "status" in changes and isinstance(changes["status"], dict):
                    summary = f"Status changed from {changes['status'].get('from', 'unknown')} to {changes['status'].get('to', 'unknown')}."
                elif changes.get("fields"):
                    summary = f"Updated case fields: {', '.join(str(field) for field in changes['fields'])}."
                else:
                    summary = str(event.get("action", "Case activity recorded."))
                elements.append(Paragraph(
                    f"<b>{escape(str(event.get('timestamp', 'Time unavailable')))}</b> - {escape(summary)}",
                    body_style,
                ))
                elements.append(Spacer(1, 4))
            elements.append(Spacer(1, 8))

        if document_citations:
            elements.append(Paragraph("6. Retrieved Document References", section_heading))
            for citation in document_citations:
                document_name = escape(str(citation.get("document_name", "Unknown document")))
                page_number = escape(str(citation.get("page_number", "N/A")))
                content = escape(str(citation.get("content", "")))
                elements.append(Paragraph(f"<b>{document_name} - Page {page_number}</b>", label_style))
                if content:
                    elements.append(Paragraph(content, body_style))
                elements.append(Spacer(1, 5))
            elements.append(Spacer(1, 8))

        # Footer Signoff Block
        elements.append(HRFlowable(width="100%", thickness=0.5, color=colors.HexColor('#94A3B8'), spaceAfter=8))
        elements.append(Paragraph(
            "Notice: This document is an automated compliance risk workpaper generated by FinRisk AI. "
            "Automated risk scores represent potential indicators requiring human analyst review and do not constitute an accusation of fraudulent conduct.",
            subtitle_style
        ))

        doc.build(elements)
        buffer.seek(0)
        return buffer

    @staticmethod
    def generate_compliance_summary_pdf(
        summary: Dict[str, Any],
        top_flagged: list[Dict[str, Any]],
        mitigation_recommendations: list[str],
        recommendation_source: str = "Deterministic Compliance Playbook",
        actor_info: Dict[str, Any] | None = None,
    ) -> io.BytesIO:
        """Build an executive compliance summary PDF covering scan totals, top flagged items, and mitigation guidance."""
        buffer = io.BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=letter,
            rightMargin=36,
            leftMargin=36,
            topMargin=36,
            bottomMargin=36,
        )
        styles = getSampleStyleSheet()
        title_style = ParagraphStyle(
            'ComplianceTitle',
            parent=styles['Heading1'],
            fontName='Helvetica-Bold',
            fontSize=17,
            leading=21,
            textColor=colors.HexColor('#172033'),
        )
        subtitle_style = ParagraphStyle(
            'ComplianceSubtitle',
            parent=styles['Normal'],
            fontName='Helvetica',
            fontSize=9,
            leading=12,
            textColor=colors.HexColor('#64748B'),
        )
        section_heading = ParagraphStyle(
            'ComplianceHeading',
            parent=styles['Heading2'],
            fontName='Helvetica-Bold',
            fontSize=12,
            leading=15,
            textColor=colors.HexColor('#315C85'),
            spaceBefore=12,
            spaceAfter=6,
        )
        body_style = ParagraphStyle(
            'ComplianceBody',
            parent=styles['Normal'],
            fontName='Helvetica',
            fontSize=8.5,
            leading=12,
            textColor=colors.HexColor('#172033'),
        )
        label_style = ParagraphStyle(
            'ComplianceLabel',
            parent=body_style,
            fontName='Helvetica-Bold',
            textColor=colors.HexColor('#475569'),
        )

        esc = lambda value: escape(str(value if value is not None else 'N/A').replace('₹', 'INR '))
        now_str = datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')
        actor = actor_info or {}
        actor_label = f"{actor.get('full_name') or 'Authorized Analyst'} ({actor.get('role') or 'risk_analyst'})"

        elements = [
            Paragraph("FinRisk AI - Executive Compliance Summary Report", title_style),
            Paragraph("CONFIDENTIAL // PORTFOLIO RISK SCAN & MITIGATION BRIEF", subtitle_style),
            Spacer(1, 6),
            HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#315C85'), spaceAfter=10),
        ]

        volumes = summary.get("total_volume_by_currency") or {}
        volume_text = " | ".join(
            f"{cur} {float(val):,.2f}" for cur, val in sorted(volumes.items())
        ) or f"INR {float(summary.get('total_volume') or 0):,.2f}"

        kpi_rows = [
            [
                Paragraph("Generated (UTC)", label_style),
                Paragraph(esc(now_str), body_style),
                Paragraph("Prepared By", label_style),
                Paragraph(esc(actor_label), body_style),
            ],
            [
                Paragraph("Total Transactions Scanned", label_style),
                Paragraph(f"<b>{int(summary.get('total_transactions') or 0):,}</b>", body_style),
                Paragraph("High-Risk Count", label_style),
                Paragraph(f"<b>{int(summary.get('high_risk_count') or 0):,}</b>", body_style),
            ],
            [
                Paragraph("Medium / Low Risk", label_style),
                Paragraph(
                    f"{int(summary.get('medium_risk_count') or 0):,} Medium / {int(summary.get('low_risk_count') or 0):,} Low",
                    body_style,
                ),
                Paragraph("Active Flagged Alerts", label_style),
                Paragraph(f"<b>{int(summary.get('flagged_transactions') or 0):,}</b>", body_style),
            ],
            [
                Paragraph("Ledger Volume by Currency", label_style),
                Paragraph(esc(volume_text), body_style),
                Paragraph("Indexed Policy Docs", label_style),
                Paragraph(f"{int(summary.get('indexed_documents') or 0):,}", body_style),
            ],
        ]
        kpi_table = Table(kpi_rows, colWidths=[1.7 * inch, 2.0 * inch, 1.5 * inch, 2.3 * inch])
        kpi_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
            ('INNERGRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#E2E8F0')),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('PADDING', (0, 0), (-1, -1), 6),
        ]))
        elements.append(kpi_table)
        elements.append(Spacer(1, 10))

        elements.append(Paragraph("1. Top Flagged Transactions & Reason Tags", section_heading))
        if top_flagged:
            rows = [[
                Paragraph("Transaction ID", label_style),
                Paragraph("Account", label_style),
                Paragraph("Amount", label_style),
                Paragraph("Score / Tier", label_style),
                Paragraph("Reason Tags", label_style),
            ]]
            for item in top_flagged:
                cur = str(item.get("currency") or "INR").upper()
                amt = float(item.get("amount") or 0.0)
                tags = ", ".join(item.get("reason_tags") or []) or "Potential Risk Indicator"
                rows.append([
                    Paragraph(esc(item.get("transaction_id")), body_style),
                    Paragraph(esc(item.get("account_id")), body_style),
                    Paragraph(esc(f"{cur} {amt:,.2f}"), body_style),
                    Paragraph(esc(f"{item.get('risk_score', 0)}/100 ({item.get('risk_category', 'N/A')})"), body_style),
                    Paragraph(esc(tags), body_style),
                ])
            flagged_table = Table(
                rows,
                colWidths=[1.25 * inch, 1.15 * inch, 1.25 * inch, 1.2 * inch, 2.65 * inch],
                repeatRows=1,
            )
            flagged_table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
                ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
                ('INNERGRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#E2E8F0')),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('PADDING', (0, 0), (-1, -1), 5),
            ]))
            elements.append(flagged_table)
        else:
            elements.append(Paragraph("No flagged transactions are currently recorded in this ledger.", body_style))

        elements.append(Spacer(1, 10))
        elements.append(Paragraph("2. AI-Generated Risk Mitigation Recommendations", section_heading))
        elements.append(Paragraph(f"<i>Guidance source: {esc(recommendation_source)}</i>", subtitle_style))
        elements.append(Spacer(1, 4))
        for idx, rec in enumerate(mitigation_recommendations, start=1):
            elements.append(Paragraph(f"{idx}. {esc(rec)}", body_style))
            elements.append(Spacer(1, 4))

        elements.append(Spacer(1, 12))
        elements.append(HRFlowable(width="100%", thickness=0.5, color=colors.HexColor('#94A3B8'), spaceAfter=8))
        elements.append(Paragraph(
            "Notice: This compliance summary reflects persisted deterministic rule-engine outputs and grounded mitigation guidance. "
            "Flagged transactions represent potential risk indicators requiring analyst verification.",
            subtitle_style,
        ))

        doc.build(elements)
        buffer.seek(0)
        return buffer
