// Shared settings and risk constants for service worker, popup, side panel, app, and options.
export const DEFAULTS = {
  engineMode: "standalone", // "standalone" | "server" | "hybrid"
  serverUrl: "http://127.0.0.1:5000",
  apiKey: "",
  autoScan: true,
  warnAt: "high", // "suspicious" | "high" | "critical"
  enrichmentEnabled: true,
  safeBrowsingKey: "",
  httpsDriftCorrection: true,
  urlOnlyCap: true,
  batchMaxUrls: 50,
  theme: "system", // "system" | "light" | "dark"
  thresholds: { suspicious: 35, high: 65, critical: 85 },
};

export const LEVEL_RANK = { safe: 0, suspicious: 1, high: 2, critical: 3 };
export const LEVEL_LABEL = { safe: "Safe", suspicious: "Suspicious", high: "High Risk", critical: "Critical" };
export const LEVEL_COLOR = { safe: "#0ca30c", suspicious: "#fab219", high: "#ec835a", critical: "#d03b3b" };

export async function getSettings() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return { ...DEFAULTS };
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return {
    ...DEFAULTS,
    ...stored,
    thresholds: { ...DEFAULTS.thresholds, ...(stored.thresholds || {}) },
  };
}

export async function saveSettings(values) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set(values);
}

export function normalizeServer(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export function isServerConfigured(settings) {
  return Boolean(normalizeServer(settings.serverUrl) && (settings.apiKey || "").trim());
}
