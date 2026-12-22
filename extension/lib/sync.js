// Optional Flask server synchronization client (API-key auth).
import { isServerConfigured, normalizeServer } from "./settings.js";

export async function pingServer(settings) {
  if (!isServerConfigured(settings)) {
    return { ok: false, error: "Server URL and API key are required." };
  }
  const server = normalizeServer(settings.serverUrl);
  try {
    const res = await fetch(`${server}/api/v1/ping`, {
      headers: { "X-API-Key": settings.apiKey.trim() },
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, error: data.error || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: `Cannot reach server (${err.message}).` };
  }
}

export async function scanViaServer({ url, html = null, finalUrl = null, settings, source = "extension" }) {
  const server = normalizeServer(settings.serverUrl);
  const res = await fetch(`${server}/api/v1/scan`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": settings.apiKey.trim(),
    },
    body: JSON.stringify({ url, html, final_url: finalUrl || url }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Server responded ${res.status}`);
  }
  return {
    ...data.scan,
    source,
    engine: "server",
    server_scan_id: data.scan.id,
  };
}
