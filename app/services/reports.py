"""Downloadable reports: per-scan PDF, scan-history CSV and model evaluation CSV."""
from __future__ import annotations

import csv
import io
from typing import Iterable

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from ..ml.features import FEATURE_INFO
from ..models import ModelVersion, Scan

RISK_COLORS = {"safe": "#16a34a", "suspicious": "#d97706", "high": "#ea580c", "critical": "#dc2626"}
INK = colors.HexColor("#0b0d17")
MUTED = colors.HexColor("#5b6178")
LINE = colors.HexColor("#e3e5ef")


def _escape(text) -> str:
    return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _table(rows, widths, header=True):
    table = Table(rows, colWidths=widths, hAlign="LEFT")
    style = [
        ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("TEXTCOLOR", (0, 0), (-1, -1), INK),
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    if header:
        style += [("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("TEXTCOLOR", (0, 0), (-1, 0), MUTED)]
    table.setStyle(TableStyle(style))
    return table


def scan_pdf(scan: Scan) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                            topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"PhishCatcher scan report #{scan.id}", author="PhishCatcher")
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=styles["Title"], fontSize=18, alignment=0, textColor=INK, spaceAfter=2)
    h2 = ParagraphStyle("h2", parent=styles["Heading2"], fontSize=11.5, textColor=INK, spaceBefore=10, spaceAfter=4)
    body = ParagraphStyle("body", parent=styles["BodyText"], fontSize=9, leading=12.5, textColor=INK)
    small = ParagraphStyle("small", parent=body, fontSize=8, textColor=MUTED)
    risk_style = ParagraphStyle("risk", parent=body, fontSize=13, leading=16,
                                textColor=colors.HexColor(RISK_COLORS[scan.risk_level]))

    story = [
        Paragraph("PhishCatcher - Scan Report", h1),
        Paragraph(f"Report #{scan.id} &middot; {scan.created_at:%d %b %Y, %H:%M} UTC &middot; "
                  f"model {_escape(scan.model_version.version if scan.model_version else 'n/a')}", small),
        Spacer(1, 8),
        Paragraph(f"<b>{scan.risk_label}</b> &nbsp; risk score {scan.risk_score:.0f}/100", risk_style),
        Spacer(1, 4),
        _table([
            ["URL", Paragraph(_escape(scan.url), body)],
            ["Domain", scan.domain],
            ["Phishing probability (model)", f"{scan.phishing_probability:.1%}"],
            ["Model confidence", f"{scan.confidence:.1%}"],
            ["Page content analysed", "Yes" if scan.page_fetched else "No (URL features only)"],
            ["Scan time", f"{scan.latency_ms} ms"],
        ], [55 * mm, 119 * mm], header=False),
    ]

    story.append(Paragraph("Why this verdict", h2))
    story.append(Paragraph("Sampled Shapley contributions in probability points, relative to a typical "
                           "legitimate site (median feature values of legitimate training sites).", small))
    if scan.explanations:
        rows = [["Indicator", "Observed", "Typical (legit)", "Effect", "Explanation"]]
        for e in scan.explanations:
            rows.append([e["label"], str(e["value"]), str(e["typical"]),
                         f"{e['effect'] * 100:+.1f} pts", Paragraph(_escape(e["reason"]), body)])
        story.append(_table(rows, [34 * mm, 18 * mm, 22 * mm, 18 * mm, 82 * mm]))
    else:
        story.append(Paragraph("No single indicator changed the prediction noticeably.", body))

    adjustments = (scan.reputation or {}).get("adjustments") or []
    story.append(Paragraph("Risk &amp; reputation analysis", h2))
    if adjustments:
        for adj in adjustments:
            delta = f" ({adj['delta']:+.0f})" if adj.get("delta") is not None else ""
            story.append(Paragraph(f"&bull; {_escape(adj['reason'])}{delta}", body))
    else:
        story.append(Paragraph("No reputation signals changed the model score.", body))

    enr = scan.enrichment or {}
    if enr.get("enabled"):
        ssl_info, dns, age = enr.get("ssl") or {}, enr.get("dns") or {}, enr.get("domain_age") or {}
        story.append(Paragraph("Domain, SSL &amp; DNS", h2))
        story.append(_table([
            ["Registered domain", enr.get("registered_domain", "-")],
            ["DNS", ", ".join(dns.get("addresses", [])) or "Does not resolve"],
            ["TLS certificate", "Trusted" if ssl_info.get("valid") else (ssl_info.get("error") or "Unavailable")],
            ["Issuer", ssl_info.get("issuer") or "-"],
            ["Domain age", f"{age['age_days']} days (registered {age['registered']})" if age.get("known") else "Unknown"],
        ], [55 * mm, 119 * mm], header=False))

    if scan.notes:
        story.append(Paragraph("Notes", h2))
        for note in scan.notes:
            story.append(Paragraph(f"&bull; {_escape(note)}", body))

    story.append(Paragraph("Extracted features", h2))
    rows = [["Feature", "Value", "Feature", "Value"]]
    items = [(FEATURE_INFO[k].label, "-" if v is None else str(v)) for k, v in (scan.features or {}).items()]
    half = (len(items) + 1) // 2
    for left, right in zip(items[:half], items[half:] + [("", "")]):
        rows.append([left[0], left[1], right[0], right[1]])
    story.append(_table(rows, [52 * mm, 35 * mm, 52 * mm, 35 * mm]))
    story.append(Spacer(1, 10))
    story.append(Paragraph(
        "Generated by PhishCatcher. Predictions come from a stacked ensemble (ANN + Bagging KNN with a "
        "Logistic Regression meta-learner) trained on the dataset cited by the base paper. Automated "
        "verdicts can be wrong; use them as one input to your judgement.", small))
    doc.build(story)
    return buf.getvalue()


SCAN_CSV_COLUMNS = ["id", "created_at", "url", "domain", "source", "risk_level", "risk_score",
                    "phishing_probability", "confidence", "page_fetched", "latency_ms", "model_version"]


def scans_csv(scans: Iterable[Scan]) -> Iterable[str]:
    buf = io.StringIO()
    writer = csv.writer(buf)

    def flush():
        value = buf.getvalue()
        buf.seek(0)
        buf.truncate(0)
        return value

    writer.writerow(SCAN_CSV_COLUMNS)
    yield flush()
    for s in scans:
        writer.writerow([s.id, s.created_at.isoformat(), s.url, s.domain, s.source, s.risk_level,
                         s.risk_score, round(s.phishing_probability, 4), round(s.confidence, 4),
                         s.page_fetched, s.latency_ms, s.model_version.version if s.model_version else ""])
        yield flush()


def model_metrics_csv(version: ModelVersion) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["model", "accuracy", "precision", "recall", "f1", "auc", "tn", "fp", "fn", "tp"])
    for name, m in (version.metrics or {}).get("models", {}).items():
        c = m["confusion"]
        writer.writerow([name, m["accuracy"], m["precision"], m["recall"], m["f1"], m["auc"],
                         c["tn"], c["fp"], c["fn"], c["tp"]])
    return buf.getvalue()
