import { getSettings, LEVEL_COLOR, LEVEL_LABEL } from "./lib/settings.js";
import { saveReputationEntry } from "./lib/store.js";
import { applyTheme, escapeHtml } from "./ui/components.js";

const content = document.getElementById("content");
const rescanBtn = document.getElementById("rescan");
const reportBtn = document.getElementById("report");
const repActions = document.getElementById("rep-actions");
const allowBtn = document.getElementById("allow-btn");
const blockBtn = document.getElementById("block-btn");
const engineBadge = document.getElementById("engine-badge");

document.getElementById("options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html#settings") });
});

document.getElementById("open-app").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html#dashboard") });
});

document.getElementById("open-panel").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (chrome.sidePanel?.open && tab?.windowId) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      window.close();
      return;
    }
  } catch { /* fallback below */ }
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html?panel=1") });
});

function render(state) {
  reportBtn.hidden = true;
  repActions.hidden = true;
  if (!state) {
    content.innerHTML = `<p class="muted">This page hasn't been scanned yet. Click <strong>Re-scan page</strong> or open the Dashboard.</p>`;
    return;
  }
  switch (state.status) {
    case "scanning":
      content.innerHTML = `<p class="mono muted break-all" style="font-size:12px">${escapeHtml(state.url)}</p><p style="margin-top:8px">Analysing 48 features with stacked ensemble…</p>`;
      return;
    case "paused":
      content.innerHTML = `<p class="muted">Automatic scanning is paused. Click <strong>Re-scan page</strong> to inspect this page.</p>`;
      return;
    case "skipped":
      content.innerHTML = `<p class="muted">${escapeHtml(state.reason || "This page can't be scanned.")}</p>`;
      return;
    case "error":
      content.innerHTML = `<p><strong>Scan failed</strong></p><p class="muted" style="margin-top:4px">${escapeHtml(state.error)}</p>`;
      return;
    case "done": {
      const s = state.scan;
      const color = LEVEL_COLOR[s.risk_level] || "#5b4cf0";
      const label = LEVEL_LABEL[s.risk_level] || s.risk_label || s.risk_level;
      const reasons = (s.explanations || []).filter((e) => e.direction === "phishing").slice(0, 4)
        .map((e) => `<li>${escapeHtml(e.reason)}</li>`).join("")
        + (s.reputation?.adjustments || s.adjustments || []).map((a) => `<li>${escapeHtml(a.reason)}</li>`).join("");

      content.innerHTML = `
        <p class="mono muted break-all" style="font-size:12px">${escapeHtml(s.url)}</p>
        <div class="row">
          <span class="risk" style="border-color:${color}66;background:${color}22"><span class="risk-dot" style="background:${color}"></span>${escapeHtml(label)}</span>
          <span class="score">${Math.round(s.risk_score)}<span class="muted" style="font-size:13px;font-weight:500">/100</span></span>
        </div>
        <p class="muted" style="margin-top:6px;font-size:12px">Confidence ${(s.confidence * 100).toFixed(1)}% · ${s.page_fetched ? "live DOM" : "URL only"} · ${s.latency_ms} ms${state.cached ? " · cached" : ""}</p>
        ${reasons ? `<p class="section muted">Why</p><ul>${reasons}</ul>` : `<p class="muted" style="margin-top:12px">No strong phishing indicators found.</p>`}`;

      reportBtn.hidden = false;
      reportBtn.onclick = () => {
        const target = s.id
          ? chrome.runtime.getURL(`app.html#scan/${s.id}`)
          : s.report_url || chrome.runtime.getURL("app.html#history");
        chrome.tabs.create({ url: target });
      };

      if (s.domain) {
        repActions.hidden = false;
        allowBtn.onclick = async () => {
          await saveReputationEntry({ domain: s.domain, list_type: "allow", reason: "Allowed from popup" });
          await chrome.runtime.sendMessage({ type: "rescan" });
          load();
        };
        blockBtn.onclick = async () => {
          await saveReputationEntry({ domain: s.domain, list_type: "block", reason: "Blocked from popup" });
          await chrome.runtime.sendMessage({ type: "rescan" });
          load();
        };
      }
      return;
    }
    default:
      content.innerHTML = `<p class="muted">Nothing to show.</p>`;
  }
}

async function load() {
  const settings = await getSettings();
  applyTheme(settings.theme);
  engineBadge.textContent = settings.engineMode === "server" ? "Server" : "Standalone ML";

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/.test(tab.url || "")) {
    content.innerHTML = `<p class="muted">PhishCatcher scans web pages (http/https). Use the Dashboard to scan any URL manually, run batches, or test adversarial variants.</p>`;
    rescanBtn.disabled = true;
    return;
  }
  const key = `tab:${tab.id}`;
  render((await chrome.storage.session.get(key))[key]);
}

rescanBtn.addEventListener("click", async () => {
  rescanBtn.disabled = true;
  content.innerHTML = `<p>Scanning…</p>`;
  await chrome.runtime.sendMessage({ type: "rescan" });
  rescanBtn.disabled = false;
  load();
});

load();
