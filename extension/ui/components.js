// Shared UI components: theme, toasts, modals, risk badges, time formatting, and full Scan Result renderer.
import { FEATURE_INFO } from "../lib/features.js";
import { downloadScanJson, openPrintableReport } from "../lib/reports.js";
import { LEVEL_LABEL } from "../lib/settings.js";
import { getFeedbackForScan, saveReputationEntry, submitFeedback } from "../lib/store.js";
import { riskGauge } from "./charts.js";
import { icon } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const RTF = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function timeAgo(iso) {
  if (!iso) return "";
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const units = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, secs] of units) {
    if (Math.abs(diff) >= secs) return RTF.format(Math.round(diff / secs), unit);
  }
  return "just now";
}

export function formatDate(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function riskBadge(level, lg = false) {
  const label = LEVEL_LABEL[level] || level;
  return `<span class="risk risk-${escapeHtml(level)}${lg ? " risk-lg" : ""}"><span class="risk-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

export function applyTheme(mode = "system") {
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function toast(message, kind = "info", { title = "", duration = 3800 } = {}) {
  let region = document.getElementById("toasts");
  if (!region) {
    region = document.createElement("div");
    region.id = "toasts";
    region.className = "toasts";
    document.body.appendChild(region);
  }
  const colorCls = kind === "success" ? "text-success" : kind === "error" ? "text-danger" : "text-primary";
  const icoName = kind === "success" ? "check-circle" : kind === "error" ? "alert" : "info";
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `
    <span class="${colorCls}" style="margin-top:2px">${icon(icoName, 17)}</span>
    <div style="flex:1;min-width:0">
      ${title ? `<p style="font-weight:600">${escapeHtml(title)}</p>` : ""}
      <p class="${title ? "muted" : ""}">${escapeHtml(message)}</p>
    </div>
    <button type="button" class="btn btn-ghost btn-icon" style="width:26px;height:26px" aria-label="Dismiss">${icon("x", 14)}</button>`;
  region.appendChild(el);
  const remove = () => el.remove();
  el.querySelector("button").addEventListener("click", remove);
  setTimeout(remove, duration);
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.className = "modal-backdrop";
    root.innerHTML = `
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid rgb(var(--line))">
          <h2 style="font-size:16px;font-weight:600">${escapeHtml(title)}</h2>
          <button type="button" class="btn btn-ghost btn-icon" data-close aria-label="Close">${icon("x", 16)}</button>
        </div>
        <div style="padding:18px 20px"><p class="ink-2">${escapeHtml(message)}</p></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid rgb(var(--line))">
          <button type="button" class="btn btn-secondary" data-close>Cancel</button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-ok>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    const done = (val) => { root.remove(); resolve(val); };
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => done(false)));
    root.querySelector("[data-ok]").addEventListener("click", () => done(true));
    root.addEventListener("mousedown", (e) => { if (e.target === root) done(false); });
  });
}

const HEADLINE = {
  safe: "No significant phishing indicators found",
  suspicious: "Some indicators look suspicious",
  high: "This site shows strong signs of phishing",
  critical: "Do not enter information on this site",
};

export async function renderScanResult(container, scan, { onRescan, onDelete } = {}) {
  const enr = scan.enrichment || {};
  const adjustments = scan.reputation?.adjustments || [];
  const exps = scan.explanations || [];
  const maxEffect = exps.length ? Math.max(...exps.map((e) => Math.abs(e.effect))) : 0;
  const myFeedback = scan.id ? await getFeedbackForScan(scan.id) : null;
  const featureLabels = Object.fromEntries(Object.entries(FEATURE_INFO).map(([k, v]) => [k, v.label]));

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px">
      <section class="card" style="overflow:hidden">
        <div class="card-pad" style="display:flex;flex-wrap:wrap;gap:24px;align-items:center">
          <div style="position:relative;width:210px;margin:0 auto">
            <div data-gauge></div>
            <div style="position:absolute;inset-inline:0;bottom:4px;text-align:center">
              <p class="tabular" style="font-size:34px;font-weight:700;line-height:1">${Math.round(scan.risk_score)}</p>
              <p class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">risk score / 100</p>
            </div>
          </div>
          <div style="flex:1;min-width:240px">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
              ${riskBadge(scan.risk_level, true)}
              <span class="badge">${icon("cpu", 13)} Model ${escapeHtml(scan.model_version || "v2")}</span>
              <span class="badge">${escapeHtml(scan.source || "manual")}</span>
              <span class="badge badge-primary">${scan.engine === "server" ? "Server" : "In-Browser ML"}</span>
            </div>
            <h2 style="margin-top:12px;font-size:20px;font-weight:600">${escapeHtml(HEADLINE[scan.risk_level] || "")}</h2>
            <p class="mono ink-2 break-all" style="margin-top:6px;font-size:13px">${escapeHtml(scan.url)}</p>
            <dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px;margin-top:16px">
              <div><dt class="muted" style="font-size:12px">Phishing prob.</dt><dd class="tabular" style="font-size:17px;font-weight:600">${(scan.phishing_probability * 100).toFixed(1)}%</dd></div>
              <div><dt class="muted" style="font-size:12px">Confidence</dt><dd class="tabular" style="font-size:17px;font-weight:600">${(scan.confidence * 100).toFixed(1)}%</dd></div>
              <div><dt class="muted" style="font-size:12px">Page analysed</dt><dd style="font-size:17px;font-weight:600">${scan.page_fetched ? "Yes" : "URL only"}</dd></div>
              <div><dt class="muted" style="font-size:12px">Scan time</dt><dd class="tabular" style="font-size:17px;font-weight:600">${scan.latency_ms} ms</dd></div>
            </dl>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:16px">
              <button type="button" class="btn btn-secondary btn-sm" data-pdf>${icon("download", 14)} Print / PDF</button>
              <button type="button" class="btn btn-secondary btn-sm" data-json>${icon("file", 14)} JSON</button>
              <button type="button" class="btn btn-secondary btn-sm" data-rep-allow>${icon("shield-check", 14)} Allowlist</button>
              <button type="button" class="btn btn-secondary btn-sm" data-rep-block>${icon("ban", 14)} Blocklist</button>
              ${onRescan ? `<button type="button" class="btn btn-secondary btn-sm" data-rescan>${icon("refresh", 14)} Re-scan</button>` : ""}
              ${onDelete ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-del>${icon("trash", 14)} Delete</button>` : ""}
            </div>
          </div>
        </div>
        ${(scan.notes || []).length ? `<div style="border-top:1px solid rgb(var(--line));background:rgb(var(--surface-2) / 0.5);padding:10px 20px;display:flex;flex-direction:column;gap:4px">
          ${scan.notes.map((n) => `<p class="ink-2" style="display:flex;gap:8px;font-size:12px">${icon("info", 14)}<span>${escapeHtml(n)}</span></p>`).join("")}
        </div>` : ""}
      </section>

      <div class="grid-split">
        <section class="card card-pad">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <div>
              <h3 class="panel-title">Why this verdict</h3>
              <p class="panel-sub">Sampled Shapley contributions relative to a typical legitimate site</p>
            </div>
            <div class="legend" style="flex-direction:column;gap:4px;align-items:flex-end">
              <span style="display:inline-flex;align-items:center;gap:6px"><span class="legend-swatch" style="background:var(--div-phish)"></span>Toward phishing</span>
              <span style="display:inline-flex;align-items:center;gap:6px"><span class="legend-swatch" style="background:var(--div-safe)"></span>Toward safe</span>
            </div>
          </div>
          ${exps.length ? `<ul style="list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:12px">
            ${exps.map((e) => {
              const w = maxEffect ? (Math.abs(e.effect) / maxEffect) * 50 : 0;
              const side = e.direction === "phishing" ? "left:50%" : "right:50%";
              const bg = e.direction === "phishing" ? "var(--div-phish)" : "var(--div-safe)";
              return `<li>
                <div style="display:flex;justify-content:space-between;gap:10px">
                  <span style="font-size:13.5px;font-weight:500">${escapeHtml(e.reason)}</span>
                  <span class="tabular" style="font-size:12px;font-weight:600;white-space:nowrap">${e.effect >= 0 ? "+" : ""}${(e.effect * 100).toFixed(1)} pts</span>
                </div>
                <div style="position:relative;height:8px;border-radius:999px;background:rgb(var(--surface-2));margin-top:6px">
                  <span style="position:absolute;left:50%;top:-2px;height:12px;width:1px;background:rgb(var(--line-strong))"></span>
                  <span style="position:absolute;top:0;height:8px;border-radius:999px;width:${w}%;${side};background:${bg}"></span>
                </div>
                <p class="muted" style="font-size:11px;margin-top:4px">${escapeHtml(e.label)} = <span class="mono">${escapeHtml(e.value)}</span> · typical legit: <span class="mono">${escapeHtml(e.typical)}</span></p>
              </li>`;
            }).join("")}
          </ul>` : `<p class="muted" style="margin-top:16px;padding:18px;border-radius:12px;background:rgb(var(--surface-2));text-align:center">No single indicator changed the prediction noticeably.</p>`}
        </section>

        <section class="card card-pad">
          <h3 class="panel-title">Risk &amp; reputation</h3>
          <p class="panel-sub">Signals outside the model that adjusted the score</p>
          ${adjustments.length ? `<ul style="list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:8px">
            ${adjustments.map((a) => `<li style="display:flex;align-items:flex-start;gap:8px;border:1px solid rgb(var(--line));background:rgb(var(--surface-2) / 0.6);padding:9px 11px;border-radius:10px;font-size:13px">
              ${icon((a.delta ?? 0) >= 0 && !a.reason.includes("allowlist") ? "shield-alert" : "shield-check", 15)}
              <span style="flex:1">${escapeHtml(a.reason)}</span>
              ${a.delta !== null && a.delta !== undefined ? `<span class="tabular" style="font-weight:600">${a.delta >= 0 ? "+" : ""}${a.delta}</span>` : ""}
            </li>`).join("")}
          </ul>` : `<p class="muted" style="margin-top:12px;font-size:13px">No reputation signal changed the model's score.</p>`}
          ${enr.enabled ? `
            <dl style="margin-top:16px;font-size:13px;border-top:1px solid rgb(var(--line))">
              <div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid rgb(var(--line) / 0.6)"><dt class="muted">Registered domain</dt><dd class="mono">${escapeHtml(enr.registered_domain || scan.domain)}</dd></div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid rgb(var(--line) / 0.6)"><dt class="muted">Domain age</dt><dd>${enr.domain_age?.known ? `${enr.domain_age.age_days} days (${escapeHtml(enr.domain_age.registered)})` : `<span class="muted">Unknown</span>`}</dd></div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid rgb(var(--line) / 0.6)"><dt class="muted">TLS / HTTPS</dt><dd>${enr.ssl?.valid ? `<span class="text-success" style="font-weight:500">Trusted</span>` : enr.ssl?.valid === false ? `<span class="text-danger">Untrusted</span>` : `<span class="muted">${escapeHtml(enr.ssl?.error || "Unavailable")}</span>`}</dd></div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid rgb(var(--line) / 0.6)"><dt class="muted">DNS</dt><dd class="mono">${enr.dns?.resolves ? escapeHtml((enr.dns.addresses || []).join(", ") || "Resolves") : "Does not resolve"}</dd></div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0"><dt class="muted">Safe Browsing</dt><dd>${!enr.safe_browsing ? `<span class="muted">No API key</span>` : enr.safe_browsing.checked ? (enr.safe_browsing.flagged ? `<span class="text-danger">Flagged: ${escapeHtml(enr.safe_browsing.threats.join(", "))}</span>` : "No match") : `<span class="muted">Lookup failed</span>`}</dd></div>
            </dl>` : `<p class="muted" style="margin-top:14px;font-size:12px;padding:10px;border-radius:10px;background:rgb(var(--surface-2))">Domain, RDAP &amp; DNS enrichment is disabled in Settings.</p>`}
        </section>
      </div>

      <div class="grid-split">
        <details class="card">
          <summary style="display:flex;align-items:center;justify-content:space-between;padding:18px 20px;cursor:pointer;list-style:none">
            <div><span class="panel-title" style="display:block">All 48 extracted features</span><span class="panel-sub">Exact model input for this scan</span></div>
            ${icon("chevron-down", 16)}
          </summary>
          <div style="border-top:1px solid rgb(var(--line));max-height:380px;overflow-y:auto">
            <table class="table">
              <thead><tr><th>Feature</th><th>Group</th><th class="num">Value</th></tr></thead>
              <tbody>
                ${Object.entries(scan.features || {}).map(([name, val]) => `
                  <tr>
                    <td><span>${escapeHtml(featureLabels[name] || name)}</span><span class="mono muted" style="display:block;font-size:11px">${escapeHtml(name)}</span></td>
                    <td class="muted" style="font-size:12px;text-transform:uppercase">${escapeHtml(FEATURE_INFO[name]?.group || "")}</td>
                    <td class="num mono">${val === null || val === undefined ? "-" : escapeHtml(val)}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </details>

        <section class="card card-pad">
          <h3 class="panel-title">Was this verdict right?</h3>
          <p class="panel-sub">Approved reports become verified samples for retraining</p>
          ${myFeedback && myFeedback.status !== "pending"
            ? `<p style="margin-top:14px;padding:12px;border-radius:10px;background:rgb(var(--surface-2));font-size:13.5px">Reported as <strong>${escapeHtml(myFeedback.verdict)}</strong> · status: <strong>${escapeHtml(myFeedback.status)}</strong>.</p>`
            : `<form data-fb-form style="margin-top:14px;display:flex;flex-direction:column;gap:12px">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                  <label style="display:flex;align-items:center;gap:8px;padding:10px;border:1px solid rgb(var(--line));border-radius:10px;cursor:pointer">
                    <input type="radio" name="verdict" value="legitimate" ${myFeedback?.verdict === "legitimate" ? "checked" : ""}> Legitimate
                  </label>
                  <label style="display:flex;align-items:center;gap:8px;padding:10px;border:1px solid rgb(var(--line));border-radius:10px;cursor:pointer">
                    <input type="radio" name="verdict" value="phishing" ${myFeedback?.verdict === "phishing" ? "checked" : ""}> Phishing
                  </label>
                </div>
                <textarea class="textarea" name="comment" placeholder="Optional note (e.g. official bank login page)">${escapeHtml(myFeedback?.comment || "")}</textarea>
                <button type="submit" class="btn btn-primary">${myFeedback ? "Update report" : "Submit feedback"}</button>
              </form>`}
        </section>
      </div>
    </div>`;

  riskGauge($("[data-gauge]", container), scan.risk_score, scan.risk_level);

  $("[data-pdf]", container)?.addEventListener("click", () => openPrintableReport(scan, featureLabels));
  $("[data-json]", container)?.addEventListener("click", () => downloadScanJson(scan));
  $("[data-rep-allow]", container)?.addEventListener("click", async () => {
    await saveReputationEntry({ domain: scan.domain, list_type: "allow", reason: "Added from scan result" });
    toast(`${scan.domain} added to allowlist.`, "success");
  });
  $("[data-rep-block]", container)?.addEventListener("click", async () => {
    await saveReputationEntry({ domain: scan.domain, list_type: "block", reason: "Added from scan result" });
    toast(`${scan.domain} added to blocklist.`, "success");
  });
  if (onRescan) $("[data-rescan]", container)?.addEventListener("click", () => onRescan(scan));
  if (onDelete) $("[data-del]", container)?.addEventListener("click", () => onDelete(scan));

  $("[data-fb-form]", container)?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const verdict = e.target.querySelector("input[name=verdict]:checked")?.value;
    const comment = e.target.querySelector("textarea").value;
    if (!verdict) return toast("Choose Legitimate or Phishing.", "error");
    try {
      await submitFeedback({ scan, verdict, comment });
      toast("Feedback saved for review.", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  });
}
