// Offline Public Suffix List (PSL) subset and IP/domain helpers matching tldextract behavior.
const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk", "ltd.uk", "plc.uk",
  "co.in", "net.in", "org.in", "gov.in", "ac.in", "edu.in", "res.in", "firm.in", "gen.in", "ind.in",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "ad.jp", "ed.jp", "go.jp", "gr.jp", "lg.jp",
  "com.br", "net.br", "org.br", "gov.br", "edu.br",
  "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn",
  "co.za", "org.za", "gov.za", "ac.za", "net.za",
  "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz",
  "com.sg", "org.sg", "edu.sg", "gov.sg", "net.sg",
  "com.hk", "org.hk", "edu.hk", "gov.hk", "net.hk",
  "com.tw", "org.tw", "edu.tw", "gov.tw", "net.tw",
  "com.mx", "org.mx", "gob.mx", "edu.mx", "net.mx",
  "com.ar", "org.ar", "gov.ar", "edu.ar", "net.ar",
  "co.kr", "or.kr", "ne.kr", "go.kr", "ac.kr",
  "com.tr", "org.tr", "gov.tr", "edu.tr", "net.tr",
  "com.my", "org.my", "gov.my", "edu.my", "net.my",
  "com.ph", "org.ph", "gov.ph", "edu.ph", "net.ph",
  "com.pk", "org.pk", "gov.pk", "edu.pk", "net.pk",
  "com.bd", "org.bd", "gov.bd", "edu.bd", "net.bd",
  "com.ng", "org.ng", "gov.ng", "edu.ng", "net.ng",
  "co.ke", "or.ke", "go.ke", "ac.ke", "ne.ke",
  "co.il", "org.il", "gov.il", "ac.il", "net.il",
  "com.sa", "org.sa", "gov.sa", "edu.sa", "net.sa",
  "com.eg", "org.eg", "gov.eg", "edu.eg", "net.eg",
  "com.vn", "org.vn", "gov.vn", "edu.vn", "net.vn",
  "co.th", "or.th", "in.th", "go.th", "ac.th",
  "co.id", "or.id", "web.id", "go.id", "ac.id",
  "com.ua", "org.ua", "gov.ua", "edu.ua", "net.ua",
  "com.pl", "org.pl", "gov.pl", "edu.pl", "net.pl",
  "co.cc", "eu.org", "us.com", "uk.com", "uk.net",
  "github.io", "gitlab.io", "herokuapp.com", "appspot.com", "pages.dev",
  "workers.dev", "netlify.app", "vercel.app", "web.app", "firebaseapp.com",
  "blogspot.com", "wordpress.com", "azurewebsites.net", "cloudfront.net",
  "s3.amazonaws.com", "pythonanywhere.com", "onrender.com", "fly.dev",
]);

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function isIpAddress(host) {
  const clean = String(host || "").trim().replace(/^\[|\]$/g, "");
  if (!clean) return false;
  if (IPV4_RE.test(clean)) return true;
  // IPv6 check (contains colons and valid hex/colon groups)
  if (clean.includes(":") && /^[0-9a-fA-F:]+$/.test(clean)) return true;
  // Hex / decimal encoded IPv4 such as 0x7f000001 or 3232235777
  return /^(0x[0-9a-f]+|\d{8,10})$/i.test(clean);
}

/**
 * Split hostname into { subdomain, domain, suffix, registeredDomain }.
 * Mirrors tldextract behavior offline.
 */
export function splitDomain(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.+$/, "");
  if (!host || isIpAddress(host) || host === "localhost") {
    return { subdomain: "", domain: host, suffix: "", registeredDomain: host };
  }
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) {
    return { subdomain: "", domain: host, suffix: "", registeredDomain: host };
  }

  let suffixLen = 1;
  if (parts.length >= 3) {
    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (MULTI_PART_SUFFIXES.has(lastTwo)) suffixLen = 2;
  }
  if (parts.length >= 4) {
    const lastThree = `${parts[parts.length - 3]}.${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (MULTI_PART_SUFFIXES.has(lastThree)) suffixLen = 3;
  }

  if (parts.length <= suffixLen) {
    const suffix = parts.join(".");
    return { subdomain: "", domain: "", suffix, registeredDomain: host };
  }

  const suffix = parts.slice(-suffixLen).join(".");
  const domain = parts[parts.length - suffixLen - 1];
  const subdomain = parts.slice(0, -(suffixLen + 1)).join(".");
  const registeredDomain = `${domain}.${suffix}`;
  return { subdomain, domain, suffix, registeredDomain };
}

export function registeredDomain(hostname) {
  return splitDomain(hostname).registeredDomain || String(hostname || "");
}
