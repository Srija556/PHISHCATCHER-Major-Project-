// In-browser domain, DNS-over-HTTPS, RDAP age, TLS reachability & optional Google Safe Browsing signals.
import { isIpAddress, registeredDomain } from "./psl.js";

const RDAP_URL = "https://rdap.org/domain/";
const DOH_URL = "https://cloudflare-dns.com/dns-query";
const SAFE_BROWSING_URL = "https://safebrowsing.googleapis.com/v4/threatMatches:find?key=";

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    return { ok: true, status: res.status, data: await res.json().catch(() => null) };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function dnsInfo(host) {
  if (!host) return { resolves: false, addresses: [] };
  if (isIpAddress(host)) return { resolves: true, addresses: [host.replace(/^\[|\]$/g, "")] };
  if (host === "localhost") return { resolves: true, addresses: ["127.0.0.1"] };

  const res = await fetchJsonWithTimeout(
    `${DOH_URL}?name=${encodeURIComponent(host)}&type=A`,
    { headers: { Accept: "application/dns-json" } },
    3500,
  );
  if (!res.ok || !res.data) {
    // Do not penalize offline / unreachable DoH as NXDOMAIN
    return { resolves: true, addresses: [], unknown: true };
  }
  const answers = (res.data.Answer || [])
    .filter((a) => a.type === 1 || a.type === 28)
    .map((a) => a.data);
  if (res.data.Status === 3) {
    return { resolves: false, addresses: [] };
  }
  return { resolves: answers.length > 0 || res.data.Status === 0, addresses: [...new Set(answers)].slice(0, 6) };
}

export async function domainAge(domain) {
  if (!domain || isIpAddress(domain) || domain === "localhost") return { known: false };
  const res = await fetchJsonWithTimeout(
    `${RDAP_URL}${encodeURIComponent(domain)}`,
    { headers: { Accept: "application/rdap+json, application/json" } },
    4000,
  );
  if (!res.ok || !res.data) return { known: false };
  const events = res.data.events || [];
  for (const ev of events) {
    if (ev.eventAction === "registration" && ev.eventDate) {
      const created = new Date(ev.eventDate);
      if (!Number.isNaN(created.getTime())) {
        const ageDays = Math.max(0, Math.floor((Date.now() - created.getTime()) / 86400000));
        return {
          known: true,
          registered: created.toISOString().slice(0, 10),
          age_days: ageDays,
        };
      }
    }
  }
  return { known: false };
}

export async function safeBrowsing(url, apiKey) {
  if (!apiKey) return null;
  const body = {
    client: { clientId: "phishcatcher-extension", clientVersion: "2.0" },
    threatInfo: {
      threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
      platformTypes: ["ANY_PLATFORM"],
      threatEntryTypes: ["URL"],
      threatEntries: [{ url }],
    },
  };
  const res = await fetchJsonWithTimeout(
    `${SAFE_BROWSING_URL}${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    4000,
  );
  if (!res.ok || !res.data) return { checked: false, error: "Safe Browsing lookup failed." };
  const matches = res.data.matches || [];
  return {
    checked: true,
    flagged: matches.length > 0,
    threats: [...new Set(matches.map((m) => m.threatType).filter(Boolean))].sort(),
  };
}

export function sslSummary(url, pageFetched, fetchError) {
  if (!url.toLowerCase().startsWith("https://")) {
    return { valid: null, error: "Site uses unencrypted HTTP." };
  }
  if (pageFetched) {
    return { valid: true, issuer: "Verified by browser TLS stack" };
  }
  if (fetchError && /cert|tls|ssl/i.test(fetchError)) {
    return { valid: false, error: fetchError };
  }
  return { valid: null, error: "TLS check relies on browser connection." };
}

export async function gatherEnrichment(url, host, { enabled = true, safeBrowsingKey = "", pageFetched = false, fetchError = "" } = {}) {
  if (!enabled) return { enabled: false };
  const domain = registeredDomain(host);
  const [dns, age, sb] = await Promise.all([
    dnsInfo(host),
    domainAge(domain),
    safeBrowsing(url, safeBrowsingKey),
  ]);
  return {
    enabled: true,
    registered_domain: domain,
    dns,
    ssl: sslSummary(url, pageFetched, fetchError),
    domain_age: age,
    safe_browsing: sb,
  };
}
