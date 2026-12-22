// Local IndexedDB + chrome.storage persistence for the complete PhishCatcher extension app.
import { LEVEL_RANK } from "./settings.js";

const DB_NAME = "phishcatcher_ext";
const DB_VERSION = 1;
const REPUTATION_KEY = "pc_reputation_entries";

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("scans")) {
        const s = db.createObjectStore("scans", { keyPath: "id", autoIncrement: true });
        s.createIndex("created_at", "created_at");
        s.createIndex("domain", "domain");
        s.createIndex("risk_level", "risk_level");
        s.createIndex("batch_id", "batch_id");
      }
      if (!db.objectStoreNames.contains("batches")) {
        const b = db.createObjectStore("batches", { keyPath: "id", autoIncrement: true });
        b.createIndex("created_at", "created_at");
      }
      if (!db.objectStoreNames.contains("feedback")) {
        const f = db.createObjectStore("feedback", { keyPath: "id", autoIncrement: true });
        f.createIndex("scan_id", "scan_id");
        f.createIndex("status", "status");
      }
      if (!db.objectStoreNames.contains("samples")) {
        const vs = db.createObjectStore("samples", { keyPath: "id", autoIncrement: true });
        vs.createIndex("created_at", "created_at");
      }
      if (!db.objectStoreNames.contains("adversarial")) {
        const adv = db.createObjectStore("adversarial", { keyPath: "id", autoIncrement: true });
        adv.createIndex("created_at", "created_at");
      }
      if (!db.objectStoreNames.contains("activity")) {
        const act = db.createObjectStore("activity", { keyPath: "id", autoIncrement: true });
        act.createIndex("created_at", "created_at");
      }
      if (!db.objectStoreNames.contains("notifications")) {
        const n = db.createObjectStore("notifications", { keyPath: "id", autoIncrement: true });
        n.createIndex("created_at", "created_at");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAll(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, "readonly");
  return reqPromise(tx.objectStore(storeName).getAll());
}

async function getById(storeName, id) {
  const db = await openDb();
  const tx = db.transaction(storeName, "readonly");
  return reqPromise(tx.objectStore(storeName).get(Number(id)));
}

async function putRecord(storeName, record) {
  const db = await openDb();
  const tx = db.transaction(storeName, "readwrite");
  const key = await reqPromise(tx.objectStore(storeName).put(record));
  await txDone(tx);
  return { ...record, id: record.id ?? key };
}

async function deleteRecord(storeName, id) {
  const db = await openDb();
  const tx = db.transaction(storeName, "readwrite");
  await reqPromise(tx.objectStore(storeName).delete(Number(id)));
  await txDone(tx);
}

async function clearStore(storeName) {
  const db = await openDb();
  const tx = db.transaction(storeName, "readwrite");
  await reqPromise(tx.objectStore(storeName).clear());
  await txDone(tx);
}

// --------------------------------------------------------------- Activity & Notifications
export async function logActivity(action, detail = "") {
  const item = { action, detail, created_at: new Date().toISOString() };
  await putRecord("activity", item);
  return item;
}

export async function listActivity(limit = 12) {
  const all = await getAll("activity");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return all.slice(0, limit);
}

export async function pushNotification(title, body, route = "#dashboard") {
  return putRecord("notifications", {
    title,
    body,
    route,
    read_at: null,
    created_at: new Date().toISOString(),
  });
}

export async function listNotifications(limit = 20) {
  const all = await getAll("notifications");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  const unread = all.filter((n) => !n.read_at).length;
  return { items: all.slice(0, limit), unread };
}

export async function markNotificationsRead() {
  const all = await getAll("notifications");
  const now = new Date().toISOString();
  const db = await openDb();
  const tx = db.transaction("notifications", "readwrite");
  const store = tx.objectStore("notifications");
  for (const n of all) {
    if (!n.read_at) store.put({ ...n, read_at: now });
  }
  await txDone(tx);
}

// --------------------------------------------------------------- Scans
export async function saveScan(scan) {
  const saved = await putRecord("scans", {
    ...scan,
    created_at: scan.created_at || new Date().toISOString(),
  });
  if (saved.risk_level === "high" || saved.risk_level === "critical") {
    const label = saved.risk_level === "critical" ? "Critical" : "High Risk";
    await logActivity("threat_detected", `${label} (${Math.round(saved.risk_score)}) · ${saved.domain}`);
    await pushNotification(`${label} threat detected`, `${saved.domain} scored ${Math.round(saved.risk_score)}/100.`, `#scan/${saved.id}`);
  }
  return saved;
}

export async function getScan(id) {
  return getById("scans", id);
}

export async function deleteScan(id) {
  await deleteRecord("scans", id);
  const fbs = await getAll("feedback");
  for (const f of fbs) {
    if (f.scan_id === Number(id)) await deleteRecord("feedback", f.id);
  }
}

export async function queryScans({
  q = "",
  levels = [],
  source = "",
  from = "",
  to = "",
  sort = "newest",
  page = 1,
  perPage = 15,
} = {}) {
  let items = await getAll("scans");
  const query = q.trim().toLowerCase();
  if (query) {
    items = items.filter((s) => s.url.toLowerCase().includes(query) || s.domain.toLowerCase().includes(query));
  }
  if (levels.length) {
    const set = new Set(levels);
    items = items.filter((s) => set.has(s.risk_level));
  }
  if (source) {
    items = items.filter((s) => s.source === source);
  }
  if (from) {
    const fromIso = `${from}T00:00:00`;
    items = items.filter((s) => s.created_at >= fromIso);
  }
  if (to) {
    const toIso = `${to}T23:59:59.999Z`;
    items = items.filter((s) => s.created_at <= toIso);
  }

  if (sort === "oldest") items.sort((a, b) => a.created_at.localeCompare(b.created_at));
  else if (sort === "risk") items.sort((a, b) => b.risk_score - a.risk_score || b.created_at.localeCompare(a.created_at));
  else if (sort === "safest") items.sort((a, b) => a.risk_score - b.risk_score || b.created_at.localeCompare(a.created_at));
  else items.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, page), pages);
  const slice = items.slice((safePage - 1) * perPage, safePage * perPage);
  return { items: slice, allFiltered: items, page: safePage, pages, total, per_page: perPage };
}

export async function getDashboardStats(days = 30) {
  const all = await getAll("scans");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const inWin = all.filter((s) => s.created_at >= cutoff);
  const byLevel = { safe: 0, suspicious: 0, high: 0, critical: 0 };
  const bySource = {};
  let latencySum = 0;
  let latencyCount = 0;

  for (const s of inWin) {
    byLevel[s.risk_level] = (byLevel[s.risk_level] || 0) + 1;
    bySource[s.source] = (bySource[s.source] || 0) + 1;
    if (s.latency_ms) {
      latencySum += s.latency_ms;
      latencyCount++;
    }
  }

  const threats = byLevel.high + byLevel.critical;
  const today = new Date();
  const seriesMap = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    seriesMap.set(d, { date: d, safe: 0, suspicious: 0, high: 0, critical: 0 });
  }
  for (const s of inWin) {
    const day = s.created_at.slice(0, 10);
    const bucket = seriesMap.get(day);
    if (bucket) bucket[s.risk_level] = (bucket[s.risk_level] || 0) + 1;
  }

  const domainMap = new Map();
  for (const s of all) {
    if (LEVEL_RANK[s.risk_level] >= LEVEL_RANK.high) {
      const prev = domainMap.get(s.domain) || { domain: s.domain, count: 0, max_score: 0 };
      prev.count++;
      prev.max_score = Math.max(prev.max_score, s.risk_score);
      domainMap.set(s.domain, prev);
    }
  }
  const topDomains = [...domainMap.values()].sort((a, b) => b.count - a.count || b.max_score - a.max_score).slice(0, 5);

  return {
    total: all.length,
    window_days: days,
    in_window: inWin.length,
    threats,
    threat_rate: inWin.length ? threats / inWin.length : 0,
    by_level: byLevel,
    by_source: bySource,
    daily: [...seriesMap.values()],
    avg_latency_ms: latencyCount ? Math.round(latencySum / latencyCount) : null,
    top_domains: topDomains,
    recent: all.slice(0, 6),
  };
}

// --------------------------------------------------------------- Batches
export async function saveBatch(job) {
  return putRecord("batches", job);
}

export async function getBatch(id) {
  const job = await getById("batches", id);
  if (!job) return null;
  const allScans = await getAll("scans");
  const scans = allScans.filter((s) => s.batch_id === Number(id)).sort((a, b) => b.risk_score - a.risk_score);
  return { job, scans };
}

export async function listBatches(limit = 15) {
  const all = await getAll("batches");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return all.slice(0, limit);
}

// --------------------------------------------------------------- Reputation (allow/block lists)
export async function listReputation() {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    const res = await chrome.storage.local.get(REPUTATION_KEY);
    return (res[REPUTATION_KEY] || []).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  return [];
}

export async function saveReputationEntry({ domain, list_type, reason = "" }) {
  const list = await listReputation();
  const idx = list.findIndex((e) => e.domain === domain);
  const entry = {
    id: idx >= 0 ? list[idx].id : Date.now() + Math.floor(Math.random() * 1000),
    domain,
    list_type,
    reason: reason.trim() || null,
    created_at: idx >= 0 ? list[idx].created_at : new Date().toISOString(),
  };
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  await chrome.storage.local.set({ [REPUTATION_KEY]: list });
  await logActivity("reputation_updated", `${domain} -> ${list_type}list`);
  return entry;
}

export async function deleteReputationEntry(id) {
  const list = await listReputation();
  const next = list.filter((e) => String(e.id) !== String(id));
  await chrome.storage.local.set({ [REPUTATION_KEY]: next });
}

// --------------------------------------------------------------- Feedback & Verified Samples
export async function submitFeedback({ scan, verdict, comment = "" }) {
  const all = await getAll("feedback");
  const existing = all.find((f) => f.scan_id === scan.id);
  if (existing && existing.status !== "pending") {
    throw new Error("Feedback for this scan was already reviewed.");
  }
  const row = {
    ...(existing || {}),
    scan_id: scan.id,
    url: scan.url,
    domain: scan.domain,
    scan_risk_level: scan.risk_level,
    scan_risk_score: scan.risk_score,
    verdict,
    comment: comment.trim() || null,
    status: "pending",
    features: scan.features,
    created_at: existing ? existing.created_at : new Date().toISOString(),
  };
  const saved = await putRecord("feedback", row);
  if (!existing) await logActivity("feedback_submitted", `${scan.domain} reported as ${verdict}`);
  return saved;
}

export async function getFeedbackForScan(scanId) {
  const all = await getAll("feedback");
  return all.find((f) => f.scan_id === Number(scanId)) || null;
}

export async function listFeedback(status = "all") {
  const all = await getAll("feedback");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return status === "all" ? all : all.filter((f) => f.status === status);
}

export async function reviewFeedback(id, status) {
  const fb = await getById("feedback", id);
  if (!fb) throw new Error("Feedback not found.");
  const updated = await putRecord("feedback", {
    ...fb,
    status,
    reviewed_at: new Date().toISOString(),
  });
  if (status === "approved") {
    await putRecord("samples", {
      url: fb.url,
      domain: fb.domain,
      label: fb.verdict === "phishing" ? 1 : 0,
      source: "feedback",
      features: fb.features || null,
      created_at: new Date().toISOString(),
    });
    await logActivity("feedback_approved", `${fb.domain} added to verified samples`);
  } else {
    await logActivity("feedback_rejected", `${fb.domain}`);
  }
  return updated;
}

export async function listSamples() {
  const all = await getAll("samples");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return all;
}

export async function addVerifiedSample(sample) {
  const saved = await putRecord("samples", {
    ...sample,
    created_at: new Date().toISOString(),
  });
  await logActivity("sample_added", `${sample.domain} (${sample.label ? "phishing" : "legitimate"})`);
  return saved;
}

export async function deleteSample(id) {
  await deleteRecord("samples", id);
}

// --------------------------------------------------------------- Adversarial Runs
export async function saveAdversarialRun(run) {
  const saved = await putRecord("adversarial", run);
  await logActivity("adversarial_test", `${run.base_url} (${Math.round(run.detection_rate * 100)}% caught)`);
  return saved;
}

export async function listAdversarialRuns() {
  const all = await getAll("adversarial");
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return all;
}

export async function deleteAdversarialRun(id) {
  await deleteRecord("adversarial", id);
}

// --------------------------------------------------------------- Backup & Reset
export async function exportAllData() {
  const [scans, batches, feedback, samples, adversarial, activity, reputation] = await Promise.all([
    getAll("scans"),
    getAll("batches"),
    getAll("feedback"),
    getAll("samples"),
    getAll("adversarial"),
    getAll("activity"),
    listReputation(),
  ]);
  return {
    exported_at: new Date().toISOString(),
    version: 1,
    scans,
    batches,
    feedback,
    samples,
    adversarial,
    activity,
    reputation,
  };
}

export async function clearAllScans() {
  await Promise.all([
    clearStore("scans"),
    clearStore("batches"),
    clearStore("feedback"),
    clearStore("activity"),
    clearStore("notifications"),
  ]);
}
