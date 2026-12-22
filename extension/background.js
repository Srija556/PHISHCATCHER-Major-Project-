// PhishCatcher service worker: orchestrates standalone in-browser ML scanning,
// optional Flask server sync, batch jobs, adversarial tests, tab badges, and URL caching.
import { runAdversarialTest } from "./lib/adversarial.js";
import { extractFeatures } from "./lib/features.js";
import { loadEnsembleModel } from "./lib/ml-engine.js";
import { fetchPageHtml, runLocalScan } from "./lib/scanner.js";
import {
  getSettings,
  isServerConfigured,
  LEVEL_COLOR,
  LEVEL_LABEL,
  LEVEL_RANK,
  normalizeServer,
} from "./lib/settings.js";
import {
  listReputation,
  logActivity,
  saveAdversarialRun,
  saveBatch,
  saveScan,
} from "./lib/store.js";
import { pingServer, scanViaServer } from "./lib/sync.js";
import { hostnameOf, normalizeUrl } from "./lib/urls.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const BADGE = { safe: "OK", suspicious: "!", high: "!!", critical: "X" };

async function cached(url) {
  const key = `cache:${url}`;
  const entry = (await chrome.storage.session.get(key))[key];
  return entry && Date.now() - entry.at < CACHE_TTL_MS ? entry.scan : null;
}

async function remember(url, scan) {
  await chrome.storage.session.set({ [`cache:${url}`]: { at: Date.now(), scan } });
}

async function setTabState(tabId, state) {
  if (!tabId) return;
  await chrome.storage.session.set({ [`tab:${tabId}`]: state });
  if (state.status === "done") {
    const level = state.scan.risk_level;
    const label = LEVEL_LABEL[level] || level;
    await chrome.action.setBadgeText({ tabId, text: BADGE[level] || "" });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: LEVEL_COLOR[level] || "#5b4cf0" });
    await chrome.action.setTitle({ tabId, title: `PhishCatcher: ${label} (${Math.round(state.scan.risk_score)}/100)` });
  } else if (state.status === "scanning") {
    await chrome.action.setBadgeText({ tabId, text: "…" });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#5b4cf0" });
  } else {
    await chrome.action.setBadgeText({ tabId, text: "" });
  }
}

function shouldWarn(scanResult, settings) {
  return (LEVEL_RANK[scanResult.risk_level] ?? 0) >= (LEVEL_RANK[settings.warnAt || "high"] ?? 2);
}

async function isBypassed(url) {
  const key = `bypass:${url}`;
  return Boolean((await chrome.storage.session.get(key))[key]);
}

async function performScan({ url, html = null, finalUrl = null, source = "extension", batchId = null, persist = true }) {
  const settings = await getSettings();
  const reputationEntries = await listReputation();
  let result;

  if (settings.engineMode === "server" && isServerConfigured(settings)) {
    try {
      result = await scanViaServer({ url, html, finalUrl, settings, source });
    } catch {
      // Automatic fallback to standalone in-browser ML engine if server is offline
      result = await runLocalScan({ rawUrl: url, source, html, finalUrl, settings, reputationEntries, batchId });
    }
  } else {
    result = await runLocalScan({ rawUrl: url, source, html, finalUrl, settings, reputationEntries, batchId });
    if (settings.engineMode === "hybrid" && isServerConfigured(settings)) {
      // Best-effort background sync to Flask server without blocking local response
      scanViaServer({ url, html, finalUrl, settings, source }).catch(() => {});
    }
  }

  if (persist) {
    result = await saveScan(result);
  }
  return { scan: result, settings };
}

export async function scanTab({ url, html, tabId, force = false }) {
  const settings = await getSettings();
  const server = normalizeServer(settings.serverUrl);
  if (isServerConfigured(settings) && url.startsWith(server)) {
    await setTabState(tabId, { status: "skipped", url, reason: "This is your PhishCatcher server." });
    return { status: "skipped" };
  }

  if (!force) {
    const hit = await cached(url);
    if (hit) {
      await setTabState(tabId, { status: "done", url, scan: hit, cached: true });
      return { status: "done", scan: hit, warn: shouldWarn(hit, settings) };
    }
  }

  await setTabState(tabId, { status: "scanning", url });
  try {
    const { scan } = await performScan({ url, html, finalUrl: url, source: "extension", persist: true });
    await remember(url, scan);
    await setTabState(tabId, { status: "done", url, scan });
    return { status: "done", scan, warn: shouldWarn(scan, settings) };
  } catch (err) {
    const errorMsg = String(err.message || err);
    await setTabState(tabId, { status: "error", url, error: errorMsg });
    return { status: "error", error: errorMsg };
  }
}

async function runBatchJob(job, urls) {
  let completed = 0;
  let failed = 0;
  await logActivity("batch_started", `${urls.length} URLs from ${job.filename}`);
  for (const url of urls) {
    try {
      await performScan({ url, source: "batch", batchId: job.id, persist: true });
      completed++;
    } catch {
      failed++;
    }
    await saveBatch({ ...job, completed, failed, status: "running" });
  }
  await saveBatch({ ...job, completed, failed, status: "completed", finished_at: new Date().toISOString() });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "page" && sender.tab) {
      const settings = await getSettings();
      if (!settings.autoScan) {
        await setTabState(sender.tab.id, { status: "paused", url: msg.url });
        return sendResponse({ status: "paused" });
      }
      const result = await scanTab({ url: msg.url, html: msg.html, tabId: sender.tab.id });
      if (result.warn && (await isBypassed(msg.url))) result.warn = false;
      if (result.scan) {
        result.reportUrl = chrome.runtime.getURL(`app.html#scan/${result.scan.id}`);
      }
      return sendResponse(result);
    }

    if (msg.type === "bypass") {
      await chrome.storage.session.set({ [`bypass:${msg.url}`]: true });
      return sendResponse({ ok: true });
    }

    if (msg.type === "rescan") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return sendResponse({ status: "error", error: "No active tab." });
      let html = null;
      try {
        html = (await chrome.tabs.sendMessage(tab.id, { type: "snapshot" }))?.html ?? null;
      } catch { /* content script unavailable */ }
      if (!/^https?:/.test(tab.url || "")) return sendResponse({ status: "skipped" });
      return sendResponse(await scanTab({ url: tab.url, html, tabId: tab.id, force: true }));
    }

    if (msg.type === "manual_scan") {
      try {
        const { scan } = await performScan({
          url: msg.url,
          html: msg.html ?? null,
          source: "manual",
          persist: true,
        });
        await remember(scan.url, scan);
        return sendResponse({ ok: true, scan });
      } catch (err) {
        return sendResponse({ ok: false, error: err.message });
      }
    }

    if (msg.type === "batch_start") {
      const job = await saveBatch({
        filename: msg.filename || "batch.txt",
        total: msg.urls.length,
        completed: 0,
        failed: 0,
        status: "running",
        created_at: new Date().toISOString(),
      });
      runBatchJob(job, msg.urls);
      return sendResponse({ ok: true, job });
    }

    if (msg.type === "run_adversarial") {
      try {
        const settings = await getSettings();
        const model = await loadEnsembleModel();
        const run = await runAdversarialTest({
          rawUrl: msg.url,
          model,
          fetchPage: fetchPageHtml,
          httpsDriftCorrection: settings.httpsDriftCorrection !== false,
          thresholds: settings.thresholds,
        });
        const saved = await saveAdversarialRun(run);
        return sendResponse({ ok: true, run: saved });
      } catch (err) {
        return sendResponse({ ok: false, error: err.message });
      }
    }

    if (msg.type === "extract_sample") {
      try {
        const url = normalizeUrl(msg.url);
        const fetched = await fetchPageHtml(url);
        const features = extractFeatures(url, fetched.html, fetched.finalUrl);
        return sendResponse({ ok: true, url, domain: hostnameOf(url), features });
      } catch (err) {
        return sendResponse({ ok: false, error: err.message });
      }
    }

    if (msg.type === "open_report") {
      const target = msg.scanId
        ? chrome.runtime.getURL(`app.html#scan/${msg.scanId}`)
        : chrome.runtime.getURL("app.html#history");
      await chrome.tabs.create({ url: target });
      return sendResponse({ ok: true });
    }

    if (msg.type === "ping") {
      const settings = { ...(await getSettings()), ...(msg.settings || {}) };
      return sendResponse(await pingServer(settings));
    }

    return sendResponse({});
  })();
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(`tab:${tabId}`));

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("app.html#dashboard") });
  }
});
