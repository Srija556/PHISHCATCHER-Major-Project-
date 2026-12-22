// Export helpers: CSV (scans, model metrics, verified samples), JSON backup, and printable PDF report.
import { FEATURE_NAMES } from "./features.js";

function csvCell(val) {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(rows) {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export function downloadTextFile(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadScansCsv(scans) {
  const rows = [
    ["id", "url", "domain", "risk_level", "risk_score", "phishing_probability", "confidence", "page_fetched", "source", "model_version", "latency_ms", "created_at"],
    ...scans.map((s) => [
      s.id,
      s.url,
      s.domain,
      s.risk_level,
      s.risk_score,
      s.phishing_probability,
      s.confidence,
      s.page_fetched,
      s.source,
      s.model_version || "",
      s.latency_ms,
      s.created_at,
    ]),
  ];
  downloadTextFile("phishcatcher-scans.csv", toCsv(rows), "text/csv;charset=utf-8");
}

export function downloadModelMetricsCsv(version) {
  const models = version.metrics?.models || {};
  const rows = [["model", "accuracy", "precision", "recall", "f1", "auc", "tp", "fp", "tn", "fn"]];
  for (const [name, m] of Object.entries(models)) {
    const cm = m.confusion || {};
    rows.push([name, m.accuracy, m.precision, m.recall, m.f1, m.auc, cm.tp ?? "", cm.fp ?? "", cm.tn ?? "", cm.fn ?? ""]);
  }
  downloadTextFile(`phishcatcher-${version.version}-metrics.csv`, toCsv(rows), "text/csv;charset=utf-8");
}

export function downloadVerifiedSamplesCsv(samples) {
  const rows = [
    ["url", ...FEATURE_NAMES, "CLASS_LABEL"],
    ...samples.filter((s) => s.features).map((s) => [
      s.url,
      ...FEATURE_NAMES.map((n) => (s.features[n] === null || s.features[n] === undefined ? "" : s.features[n])),
      s.label ? 1 : 0,
    ]),
  ];
  downloadTextFile("phishcatcher-verified-samples.csv", toCsv(rows), "text/csv;charset=utf-8");
}

export function downloadScanJson(scan) {
  downloadTextFile(`phishcatcher-scan-${scan.id}.json`, JSON.stringify(scan, null, 2), "application/json;charset=utf-8");
}

const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function openPrintableReport(scan, featureLabels = {}) {
  const win = window.open("", "_blank");
  if (!win) return;
  const exps = (scan.explanations || []).map((e) => `
    <tr>
      <td>${escape(e.label)}</td>
      <td>${escape(e.value)}</td>
      <td>${escape(e.typical)}</td>
      <td>${e.effect >= 0 ? "+" : ""}${(e.effect * 100).toFixed(1)} pts</td>
      <td>${escape(e.reason)}</td>
    </tr>`).join("");
  const adjs = (scan.reputation?.adjustments || []).map((a) => `<li>${escape(a.reason)}${a.delta !== null && a.delta !== undefined ? ` (${a.delta >= 0 ? "+" : ""}${a.delta})` : ""}</li>`).join("");
  const feats = Object.entries(scan.features || {}).map(([k, v]) => `
    <tr><td>${escape(featureLabels[k] || k)} <small>(${escape(k)})</small></td><td>${v === null || v === undefined ? "-" : escape(v)}</td></tr>`).join("");

  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>PhishCatcher Report #${scan.id}</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;color:#0c0d16;margin:32px;line-height:1.45;max-width:860px}
      h1{margin:0 0 4px;font-size:22px} h2{margin:22px 0 8px;font-size:15px;border-bottom:1px solid #e4e5ed;padding-bottom:4px}
      .meta{color:#646a80;font-size:12px;margin-bottom:16px}
      .score{font-size:18px;font-weight:700;margin:8px 0 14px}
      table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}
      th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e4e5ed;vertical-align:top}
      th{color:#646a80;font-size:11px;text-transform:uppercase}
      .mono{font-family:ui-monospace,monospace;word-break:break-all}
      @media print{body{margin:12mm}}
    </style></head><body>
    <h1>PhishCatcher — Scan Report</h1>
    <div class="meta">Report #${scan.id} · ${escape(new Date(scan.created_at).toLocaleString())} · Model ${escape(scan.model_version || "v2")}</div>
    <div class="score">Risk: ${escape(scan.risk_level.toUpperCase())} (${Math.round(scan.risk_score)}/100)</div>
    <table>
      <tr><th>URL</th><td class="mono">${escape(scan.url)}</td></tr>
      <tr><th>Domain</th><td class="mono">${escape(scan.domain)}</td></tr>
      <tr><th>Phishing Probability</th><td>${(scan.phishing_probability * 100).toFixed(1)}%</td></tr>
      <tr><th>Model Confidence</th><td>${(scan.confidence * 100).toFixed(1)}%</td></tr>
      <tr><th>Page Analysed</th><td>${scan.page_fetched ? "Yes" : "No (URL features only)"}</td></tr>
      <tr><th>Scan Latency</th><td>${scan.latency_ms} ms</td></tr>
    </table>
    <h2>Why This Verdict (Shapley Explanations)</h2>
    ${exps ? `<table><thead><tr><th>Indicator</th><th>Observed</th><th>Typical</th><th>Effect</th><th>Explanation</th></tr></thead><tbody>${exps}</tbody></table>` : "<p>No single indicator changed the prediction noticeably.</p>"}
    <h2>Risk & Reputation Signals</h2>
    ${adjs ? `<ul>${adjs}</ul>` : "<p>No reputation signal adjusted the model score.</p>"}
    <h2>All 48 Extracted Features</h2>
    <table><thead><tr><th>Feature</th><th>Value</th></tr></thead><tbody>${feats}</tbody></table>
    <script>window.onload=()=>setTimeout(()=>window.print(),250);</script>
  </body></html>`);
  win.document.close();
}
