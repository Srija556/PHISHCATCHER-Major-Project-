// URL validation and normalization matching app/utils/urls.py.
export const MAX_URL_LENGTH = 2048;
const CONTROL_RE = /[\x00-\x1f\x7f\s]/;

export class InvalidURL extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidURL";
  }
}

export function normalizeUrl(raw) {
  if (raw === null || raw === undefined) {
    throw new InvalidURL("Enter a URL to scan.");
  }
  let url = String(raw).trim();
  if (!url) throw new InvalidURL("Enter a URL to scan.");
  if (url.length > MAX_URL_LENGTH) {
    throw new InvalidURL(`URL is too long (maximum ${MAX_URL_LENGTH} characters).`);
  }
  if (CONTROL_RE.test(url)) {
    throw new InvalidURL("URL must not contain spaces or control characters.");
  }
  if (!url.includes("://")) {
    url = "https://" + url;
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(url);
  if (!schemeMatch || !["http", "https"].includes(schemeMatch[1].toLowerCase())) {
    throw new InvalidURL("Only http:// and https:// URLs can be scanned.");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new InvalidURL("URL has an invalid host or port.");
  }

  const host = parsed.hostname;
  if (!host || (!host.includes(".") && host !== "localhost" && !host.startsWith("["))) {
    throw new InvalidURL("URL must include a valid domain name, e.g. example.com.");
  }
  return parsed.href;
}

export function hostnameOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeDomain(raw) {
  let domain = String(raw || "").trim().toLowerCase();
  for (const prefix of ["https://", "http://"]) {
    if (domain.startsWith(prefix)) domain = domain.slice(prefix.length);
  }
  domain = domain.split("/")[0].split(":")[0].replace(/^\.+|\.+$/g, "");
  if (!domain || !domain.includes(".") || domain.length > 253 || /\s/.test(domain)) {
    throw new Error("Enter a valid domain such as example.com.");
  }
  return domain;
}
