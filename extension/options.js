import { getSettings, normalizeServer, saveSettings } from "./lib/settings.js";
import { applyTheme } from "./ui/components.js";

const $ = (id) => document.getElementById(id);
const status = $("status");

function show(message, ok) {
  status.textContent = message;
  status.className = ok ? "text-success" : "text-danger";
}

function read() {
  return {
    engineMode: $("engineMode").value,
    serverUrl: normalizeServer($("serverUrl").value),
    apiKey: $("apiKey").value.trim(),
    warnAt: $("warnAt").value,
    autoScan: $("autoScan").checked,
    enrichmentEnabled: $("enrichmentEnabled").checked,
  };
}

function validateServer(values) {
  try {
    const u = new URL(values.serverUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
  } catch {
    return "Enter a valid server address, e.g. http://127.0.0.1:5000";
  }
  if (!values.apiKey.startsWith("pc_") || values.apiKey.length < 20) return "Paste the full API key (starts with pc_).";
  return "";
}

(async () => {
  const s = await getSettings();
  applyTheme(s.theme);
  $("engineMode").value = s.engineMode;
  $("serverUrl").value = s.serverUrl;
  $("apiKey").value = s.apiKey;
  $("warnAt").value = s.warnAt;
  $("autoScan").checked = s.autoScan;
  $("enrichmentEnabled").checked = s.enrichmentEnabled;
})();

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const values = read();
  if (values.engineMode !== "standalone") {
    const error = validateServer(values);
    if (error) return show(error, false);
  }
  await saveSettings(values);
  show("Settings saved.", true);
});

$("test").addEventListener("click", async () => {
  const values = read();
  const error = validateServer(values);
  if (error) return show(error, false);
  $("test").disabled = true;
  show("Testing…", true);
  const res = await chrome.runtime.sendMessage({ type: "ping", settings: values });
  $("test").disabled = false;
  if (res?.ok) show(`Connected as ${res.user}. Model: ${res.model_version || "not trained yet"}.`, true);
  else show(res?.error || "Connection failed.", false);
});
