import { LEVEL_LABEL } from "../../lib/settings.js";
import { getDashboardStats, listActivity } from "../../lib/store.js";
import { RISK_META, RISK_ORDER, riskProportion, stackedRiskBars } from "../charts.js";
import { $, $$, escapeHtml, riskBadge, timeAgo } from "../components.js";
import { icon } from "../icons.js";

export async function renderDashboard(root, { navigate }) {
  let days = 30;
  let stats = await getDashboardStats(days);
  const feed = await listActivity(10);

  if (stats.total === 0) {
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Dashboard</h1><p class="page-sub">Your real-time browser protection at a glance.</p></div>
        <button type="button" class="btn btn-primary" data-go-scan>${icon("scan", 16)} New scan</button>
      </div>
      <div class="card"><div class="empty-state">
        <div class="empty-icon">${icon("scan", 22)}</div>
        <p style="font-weight:600">No scans yet</p>
        <p class="muted" style="max-width:380px">Browse the web with auto-scan enabled or paste any URL to run the 48-feature stacked ensemble.</p>
        <button type="button" class="btn btn-primary" data-go-scan>${icon("scan", 16)} Scan your first URL</button>
      </div></div>`;
    $$("[data-go-scan]", root).forEach((btn) => btn.addEventListener("click", () => navigate("scan")));
    return;
  }

  const sources = Object.entries(stats.by_source || {}).map(([k, v]) => `${v} ${k}`).join(", ") || "None in window";

  root.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Dashboard</h1><p class="page-sub">Your phishing protection and detection analytics.</p></div>
      <button type="button" class="btn btn-primary" data-go-scan>${icon("scan", 16)} New scan</button>
    </div>

    <section class="grid-3">
      <div class="card card-pad">
        <p class="muted" style="font-size:13px;font-weight:500">Threats caught · last <span data-win>${days}</span> days</p>
        <div style="display:flex;align-items:baseline;gap:10px;margin-top:8px">
          <p class="tabular" style="font-size:40px;font-weight:700;line-height:1">${stats.threats}</p>
          <p class="muted" style="font-size:13px">of ${stats.in_window} scans · ${(stats.threat_rate * 100).toFixed(1)}% High/Critical</p>
        </div>
        <div style="margin-top:16px" data-prop></div>
        <ul class="legend" style="list-style:none;padding:0;margin:12px 0 0">
          ${RISK_ORDER.map((l) => `<li style="display:inline-flex;align-items:center;gap:6px"><span class="legend-swatch" style="background:${RISK_META[l].color}"></span>${LEVEL_LABEL[l]} <span class="muted tabular">${stats.by_level[l] || 0}</span></li>`).join("")}
        </ul>
      </div>
      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <p class="muted" style="font-size:13px;font-weight:500">Total scans</p>
          <span class="muted">${icon("history", 18)}</span>
        </div>
        <p class="tabular" style="font-size:32px;font-weight:700;margin-top:10px">${stats.total}</p>
        <p class="muted" style="font-size:12px;margin-top:6px">${escapeHtml(sources)}</p>
      </div>
      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <p class="muted" style="font-size:13px;font-weight:500">Avg. scan time</p>
          <span class="muted">${icon("zap", 18)}</span>
        </div>
        <p class="tabular" style="font-size:32px;font-weight:700;margin-top:10px">${stats.avg_latency_ms ? `${stats.avg_latency_ms} ms` : "-"}</p>
        <p class="muted" style="font-size:12px;margin-top:6px">Features, ANN + Bagging KNN &amp; Shapley</p>
      </div>
    </section>

    <section class="grid-split" style="margin-top:16px">
      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
          <div><h2 class="panel-title">Scans per day</h2><p class="panel-sub">Stacked by risk level · hover for details</p></div>
          <div class="tabs" role="tablist" data-range-tabs>
            ${[7, 30, 90].map((d) => `<button type="button" role="tab" class="tab" data-days="${d}" aria-selected="${d === 30}">${d}d</button>`).join("")}
          </div>
        </div>
        <div style="margin-top:16px;min-height:220px" data-daily-chart></div>
      </div>

      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h2 class="panel-title">Most-flagged domains</h2>
          <span class="badge">High + Critical</span>
        </div>
        ${stats.top_domains.length ? `<ol style="list-style:none;margin:14px 0 0;padding:0">
          ${stats.top_domains.map((d, idx) => `
            <li style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid rgb(var(--line) / 0.6)">
              <span style="width:24px;height:24px;border-radius:7px;background:rgb(var(--danger)/0.1);color:rgb(var(--danger));display:grid;place-items:center;font-size:12px;font-weight:600">${idx + 1}</span>
              <a href="#history?q=${encodeURIComponent(d.domain)}" class="mono truncate" style="flex:1;font-size:13px">${escapeHtml(d.domain)}</a>
              <span class="muted tabular" style="font-size:12px">${d.count}×</span>
              <span class="tabular" style="font-weight:600;width:30px;text-align:right">${Math.round(d.max_score)}</span>
            </li>`).join("")}
        </ol>` : `<div class="empty-state" style="padding:28px 10px"><p class="muted">No High Risk or Critical sites flagged yet.</p></div>`}
      </div>
    </section>

    <section class="grid-split" style="margin-top:16px">
      <div class="card" style="overflow:hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid rgb(var(--line))">
          <h2 class="panel-title">Recent scans</h2>
          <a href="#history" class="btn btn-ghost btn-sm">View all ${icon("arrow-right", 14)}</a>
        </div>
        <ul style="list-style:none;margin:0;padding:0">
          ${stats.recent.map((s) => `
            <li style="border-bottom:1px solid rgb(var(--line) / 0.6)">
              <a href="#scan/${s.id}" style="display:flex;align-items:center;gap:14px;padding:11px 20px">
                <span class="tabular" style="width:34px;text-align:right;font-weight:600;font-size:16px">${Math.round(s.risk_score)}</span>
                <span style="flex:1;min-width:0">
                  <span class="mono truncate" style="display:block;font-size:13px">${escapeHtml(s.url)}</span>
                  <span class="muted" style="font-size:11.5px">${escapeHtml(timeAgo(s.created_at))} · ${escapeHtml(s.source)}</span>
                </span>
                ${riskBadge(s.risk_level)}
              </a>
            </li>`).join("")}
        </ul>
      </div>

      <div class="card card-pad">
        <h2 class="panel-title">Activity</h2>
        ${feed.length ? `<ol style="list-style:none;margin:14px 0 0;padding:0 0 0 16px;border-left:1px solid rgb(var(--line));display:flex;flex-direction:column;gap:12px">
          ${feed.map((a) => `
            <li style="position:relative">
              <span style="position:absolute;left:-21px;top:5px;width:9px;height:9px;border-radius:50%;background:${a.action === "threat_detected" ? "rgb(var(--danger))" : "rgb(var(--primary))"}"></span>
              <p style="font-size:13px"><strong>${escapeHtml(a.action.replace(/_/g, " "))}</strong>${a.detail ? ` <span class="muted">· ${escapeHtml(a.detail)}</span>` : ""}</p>
              <p class="muted" style="font-size:11px">${escapeHtml(timeAgo(a.created_at))}</p>
            </li>`).join("")}
        </ol>` : `<p class="muted" style="margin-top:12px;font-size:13px">Events and threat alerts appear here.</p>`}
      </div>
    </section>`;

  $("[data-go-scan]", root)?.addEventListener("click", () => navigate("scan"));
  riskProportion($("[data-prop]", root), stats.by_level);
  stackedRiskBars($("[data-daily-chart]", root), stats.daily);

  root.querySelectorAll("[data-days]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      days = Number(btn.dataset.days);
      root.querySelectorAll("[data-days]").forEach((b) => b.setAttribute("aria-selected", b === btn ? "true" : "false"));
      stats = await getDashboardStats(days);
      stackedRiskBars($("[data-daily-chart]", root), stats.daily);
    });
  });
}
