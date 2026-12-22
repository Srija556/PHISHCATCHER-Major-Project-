// Adversarial robustness testing (exact JS port of app/services/adversarial.py).
import { extractFeatures, HTML_DERIVED_RT, HTML_FEATURES } from "./features.js";
import { splitDomain } from "./psl.js";
import { assessRisk, DEFAULT_THRESHOLDS } from "./risk.js";
import { normalizeUrl } from "./urls.js";

const HOMOGLYPHS = { o: "0", l: "1", i: "1", e: "3", a: "4", s: "5" };

function randomHex(bytes = 12) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function homoglyph(word) {
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (HOMOGLYPHS[ch]) return word.slice(0, i) + HOMOGLYPHS[ch] + word.slice(i + 1);
  }
  return `${word}-${word.slice(-1)}`;
}

export function generateVariants(url) {
  const parsed = new URL(url);
  const host = (parsed.hostname || "").toLowerCase();
  const ext = splitDomain(host);
  const brand = ext.domain || host.split(".")[0] || "login";
  const path = parsed.pathname || "/";
  const q = parsed.search || "";
  const token = randomHex(12);
  const httpVariant = new URL(url);
  httpVariant.protocol = "http:";

  return [
    {
      name: "Subdomain padding",
      technique: "Real domain placed in front of an attacker domain",
      url: `https://${host}.account-verify.com${path}${q}`,
    },
    {
      name: "@ symbol masking",
      technique: "Browser ignores everything before '@'",
      url: `https://${host}@secure-${brand}-portal.net${path}${q}`,
    },
    {
      name: "Raw IP host",
      technique: "Domain replaced by an IP address",
      url: `http://203.0.113.24${path}${q}`,
    },
    {
      name: "Homoglyph typosquat",
      technique: "Look-alike characters in the brand name",
      url: `https://${homoglyph(brand)}.com${path}${q}`,
    },
    {
      name: "Hyphenated brand",
      technique: "Brand combined with trust words",
      url: `https://${brand}-secure-login-verify.com${path}${q}`,
    },
    {
      name: "HTTP downgrade",
      technique: "Same address served without TLS",
      url: httpVariant.href,
    },
    {
      name: "Obfuscated path",
      technique: "Percent-encoding and random tokens",
      url: `https://${brand}-cdn.net/%2Fsession%2F${token}/${brand}/signin.php?id=${token}&redir=%2F%2F${host}`,
    },
    {
      name: "Credential keywords",
      technique: "Sensitive words added to the path",
      url: `https://${host}/account/secure/login/confirm${q}`,
    },
    {
      name: "Domain in path",
      technique: "Real domain moved into the path of another host",
      url: `https://web-${token.slice(0, 6)}.xyz/${host}/webscr/signin`,
    },
    {
      name: "Deep subdomains",
      technique: "Many nested subdomains to bury the real domain",
      url: `https://www.${brand}.com.login.secure.update.${token.slice(0, 8)}.info${path}`,
    },
  ];
}

export async function runAdversarialTest({ rawUrl, model, fetchPage, httpsDriftCorrection = true, thresholds = DEFAULT_THRESHOLDS }) {
  const url = normalizeUrl(rawUrl);
  const page = await fetchPage(url);
  const base = extractFeatures(url, page.html, page.finalUrl);
  const pageKeys = [...HTML_FEATURES, ...HTML_DERIVED_RT];
  const pageValues = {};
  for (const k of pageKeys) pageValues[k] = base[k];

  const cases = generateVariants(url);
  const rows = [base];
  for (const c of cases) {
    const feats = extractFeatures(c.url, null);
    Object.assign(feats, pageValues);
    rows.push(feats);
  }

  const withDrift = rows.map((r) => (httpsDriftCorrection ? { ...r, NoHttps: 1 } : r));
  const probs = model.predictProba(withDrift);

  const scoreOf = (targetUrl, p) => {
    const r = assessRisk(p, {
      url: targetUrl,
      pageFetched: true,
      enrichment: { enabled: false },
      reputation: null,
      thresholds,
    });
    return { score: r.score, level: r.level };
  };

  const baseOutcome = scoreOf(url, probs[0]);
  const results = cases.map((c, idx) => {
    const { score, level } = scoreOf(c.url, probs[idx + 1]);
    return {
      ...c,
      score,
      level,
      detected: level !== "safe",
      delta: Number((score - baseOutcome.score).toFixed(1)),
    };
  });

  const detected = results.filter((r) => r.detected).length;
  return {
    base_url: url,
    base_score: baseOutcome.score,
    model_version: model.version,
    detection_rate: Number((detected / results.length).toFixed(4)),
    page_fetched: page.ok,
    results,
    created_at: new Date().toISOString(),
  };
}
