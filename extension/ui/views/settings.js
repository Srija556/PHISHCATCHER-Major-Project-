import { downloadTextFile } from "../../lib/reports.js";
import { getSettings, normalizeServer, saveSettings } from "../../lib/settings.js";
import { clearAllScans, exportAllData } from "../../lib/store.js";
import { $, applyTheme, confirmDialog, escapeHtml, toast } from "../components.js";
import { icon } from "../icons.js";

export async function renderSettings(root, { onThemeChange, onSettingsChange }) {
  const s = await getSettings();

  root.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Settings &amp; sync</h1><p class="page-sub">Configure the built-in ML engine, real-time browsing protection, enrichment lookups, and optional Flask server sync.</p></div>
    </div>

    <form data-settings-form class="grid-2" style="align-items:start">
      <section class="card card-pad" style="display:flex;flex-direction:column;gap:14px">
        <h2 class="panel-title">Detection &amp; Protection</h2>
        <div class="field">
          <label class="label" for="s-engine">Inference engine mode</label>
          <select id="s-engine" name="engineMode" class="select">
            <option value="standalone" ${s.engineMode === "standalone" ? "selected" : ""}>Standalone (100% in-browser ML — recommended)</option>
            <option value="hybrid" ${s.engineMode === "hybrid" ? "selected" : ""}>Hybrid (instant local ML + sync to Flask server)</option>
            <option value="server" ${s.engineMode === "server" ? "selected" : ""}>Server-first (Flask API with local fallback)</option>
          </select>
        </div>
        <div class="field">
          <label class="label" for="s-warn">Show full-screen warning overlay for</label>
          <select id="s-warn" name="warnAt" class="select">
            <option value="suspicious" ${s.warnAt === "suspicious" ? "selected" : ""}>Suspicious and above (≥ 35)</option>
            <option value="high" ${s.warnAt === "high" ? "selected" : ""}>High Risk and Critical (≥ 65)</option>
            <option value="critical" ${s.warnAt === "critical" ? "selected" : ""}>Critical only (≥ 85)</option>
          </select>
        </div>
        <div class="field">
          <label class="label" for="s-theme">Appearance</label>
          <select id="s-theme" name="theme" class="select">
            <option value="system" ${s.theme === "system" ? "selected" : ""}>Match browser / system</option>
            <option value="light" ${s.theme === "light" ? "selected" : ""}>Light</option>
            <option value="dark" ${s.theme === "dark" ? "selected" : ""}>Dark</option>
          </select>
        </div>
        <label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" name="autoScan" ${s.autoScan ? "checked" : ""}> Scan pages automatically as I browse</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" name="enrichmentEnabled" ${s.enrichmentEnabled ? "checked" : ""}> Enable RDAP domain age &amp; DNS-over-HTTPS checks</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" name="httpsDriftCorrection" ${s.httpsDriftCorrection ? "checked" : ""}> HTTPS drift correction (assess TLS in risk layer)</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" name="urlOnlyCap" ${s.urlOnlyCap ? "checked" : ""}> Cap URL-only scans below High Risk</label>
        <div class="field">
          <label class="label" for="s-sb">Google Safe Browsing API key (optional)</label>
          <input id="s-sb" name="safeBrowsingKey" type="password" class="input mono" value="${escapeHtml(s.safeBrowsingKey)}" placeholder="AIza…">
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="card card-pad" style="display:flex;flex-direction:column;gap:14px">
          <h2 class="panel-title">Optional Flask Server Sync</h2>
          <p class="panel-sub">Required only if you choose Hybrid or Server-first mode to sync with a PhishCatcher server.</p>
          <div class="field">
            <label class="label" for="s-url">Server address</label>
            <input id="s-url" name="serverUrl" type="url" class="input mono" value="${escapeHtml(s.serverUrl)}" placeholder="http://127.0.0.1:5000">
          </div>
          <div class="field">
            <label class="label" for="s-key">API key</label>
            <input id="s-key" name="apiKey" type="password" class="input mono" value="${escapeHtml(s.apiKey)}" placeholder="pc_…">
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-secondary" data-test>${icon("refresh", 14)} Test connection</button>
            <button type="submit" class="btn btn-primary">Save settings</button>
          </div>
          <p class="muted" data-ping-status style="font-size:13px"></p>
        </section>

        <section class="card card-pad" style="display:flex;flex-direction:column;gap:12px">
          <h2 class="panel-title">Local data &amp; backup</h2>
          <p class="panel-sub">All scan history, batches, reputation lists, feedback, and adversarial tests are stored locally in IndexedDB.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-secondary" data-backup>${icon("download", 14)} Export JSON backup</button>
            <button type="button" class="btn btn-danger-ghost" data-clear-db>${icon("trash", 14)} Clear scan history</button>
          </div>
        </section>
      </div>
    </form>`;

  const form = $("[data-settings-form]", root);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const next = {
      engineMode: fd.get("engineMode"),
      warnAt: fd.get("warnAt"),
      theme: fd.get("theme"),
      autoScan: form.querySelector("[name=autoScan]").checked,
      enrichmentEnabled: form.querySelector("[name=enrichmentEnabled]").checked,
      httpsDriftCorrection: form.querySelector("[name=httpsDriftCorrection]").checked,
      urlOnlyCap: form.querySelector("[name=urlOnlyCap]").checked,
      safeBrowsingKey: (fd.get("safeBrowsingKey") || "").trim(),
      serverUrl: normalizeServer(fd.get("serverUrl")),
      apiKey: (fd.get("apiKey") || "").trim(),
    };
    await saveSettings(next);
    applyTheme(next.theme);
    onThemeChange?.(next.theme);
    onSettingsChange?.(next);
    toast("Settings saved.", "success");
  });

  $("[data-test]", root).addEventListener("click", async () => {
    const statusEl = $("[data-ping-status]", root);
    statusEl.textContent = "Testing connection…";
    const testSettings = {
      serverUrl: normalizeServer($("#s-url", root).value),
      apiKey: $("#s-key", root).value.trim(),
    };
    const res = await chrome.runtime.sendMessage({ type: "ping", settings: testSettings });
    if (res?.ok) {
      statusEl.className = "text-success";
      statusEl.textContent = `Connected as ${res.user}. Server model: ${res.model_version || "none"}.`;
    } else {
      statusEl.className = "text-danger";
      statusEl.textContent = res?.error || "Connection failed.";
    }
  });

  $("[data-backup]", root).addEventListener("click", async () => {
    const dump = await exportAllData();
    downloadTextFile(`phishcatcher-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(dump, null, 2), "application/json");
    toast("Backup downloaded.", "success");
  });

  $("[data-clear-db]", root).addEventListener("click", async () => {
    if (!(await confirmDialog({ title: "Clear local scan history?", message: "This removes all scans, batches, feedback, and activity logs. Reputation lists are kept.", confirmLabel: "Clear history", danger: true }))) return;
    await clearAllScans();
    toast("Local history cleared.", "success");
  });
}
