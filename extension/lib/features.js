// Exact JS port of app/ml/features.py (all 48 URL, HTML, and rule-based ternary features).
import { parseHtmlSummary } from "./html-parser.js";
import { isIpAddress, registeredDomain, splitDomain } from "./psl.js";

export const SENSITIVE_WORDS = [
  "secure", "account", "webscr", "login", "ebayisapi", "signin", "banking", "confirm",
];

export const NULL_LINKS = new Set([
  "#", "#skip", "#content", "javascript:void(0)", "javascript:void(0);", "javascript::void(0)", "",
]);

export const ABNORMAL_FORM_ACTIONS = new Set([
  "#", "about:blank", "", "javascript:true", "javascript:void(0)", "javascript:void(0);",
]);

const KNOWN_SUFFIXES = new Set([
  "com", "net", "org", "info", "biz", "edu", "gov", "co", "io",
  "uk", "in", "us", "de", "ru", "cn", "br", "au", "fr", "jp",
]);

export const FEATURES = [
  ["NumDots", "url", "Dots in URL", "Unusually many dots in the address", "Normal number of dots in the address"],
  ["SubdomainLevel", "url", "Subdomain depth", "Deeply nested subdomains, often used to hide the real domain", "Shallow, ordinary subdomain structure"],
  ["PathLevel", "url", "Path depth", "Unusually deep URL path", "Ordinary URL path depth"],
  ["UrlLength", "url", "URL length", "Long URL that can hide the true destination", "URL length is typical"],
  ["NumDash", "url", "Dashes in URL", "Many dashes, common in look-alike addresses", "Few dashes in the URL"],
  ["NumDashInHostname", "url", "Dashes in hostname", "Dashes in the hostname (e.g. brand-secure-login)", "No suspicious dashes in the hostname"],
  ["AtSymbol", "url", "'@' symbol", "'@' in URL makes browsers ignore everything before it", "No '@' redirection trick"],
  ["TildeSymbol", "url", "'~' symbol", "'~' in URL, typical of user-hosted pages", "No '~' in URL"],
  ["NumUnderscore", "url", "Underscores", "Many underscores in the URL", "Few underscores"],
  ["NumPercent", "url", "Percent-encoding", "Heavy percent-encoding can obfuscate the URL", "Little or no URL encoding"],
  ["NumQueryComponents", "url", "Query parameters", "Many query parameters", "Few query parameters"],
  ["NumAmpersand", "url", "Ampersands", "Many '&' separators in the query", "Few '&' separators"],
  ["NumHash", "url", "'#' fragments", "Fragment identifier present", "No fragment trickery"],
  ["NumNumericChars", "url", "Digits in URL", "Many digits in the URL", "Few digits in the URL"],
  ["NoHttps", "url", "HTTPS", "Site does not use HTTPS", "Site uses HTTPS"],
  ["RandomString", "url", "Random-looking string", "Random-looking token in the URL", "No random-looking tokens"],
  ["IpAddress", "url", "IP address host", "Raw IP address used instead of a domain name", "Uses a domain name, not a raw IP"],
  ["DomainInSubdomains", "url", "TLD inside subdomain", "A TLD such as '.com' appears in the subdomain (e.g. paypal.com.evil.net)", "No TLD hidden in subdomains"],
  ["DomainInPaths", "url", "TLD inside path", "A TLD such as '.com' appears in the path", "No TLD hidden in the path"],
  ["HttpsInHostname", "url", "'https' in hostname", "'https' written inside the hostname to look secure", "No fake 'https' in hostname"],
  ["HostnameLength", "url", "Hostname length", "Unusually long hostname", "Hostname length is typical"],
  ["PathLength", "url", "Path length", "Long URL path", "Path length is typical"],
  ["QueryLength", "url", "Query length", "Long query string", "Query length is typical"],
  ["DoubleSlashInPath", "url", "'//' in path", "'//' inside the path can redirect elsewhere", "No '//' redirection in path"],
  ["NumSensitiveWords", "url", "Sensitive words", "Contains words like 'login', 'secure', 'account', 'confirm'", "No credential-bait words in URL"],
  ["EmbeddedBrandName", "html", "Embedded brand name", "A brand name from the page appears in the subdomain or path, not the domain", "No borrowed brand name in URL"],
  ["PctExtHyperlinks", "html", "External links %", "Most links point to other domains", "Most links stay on this site"],
  ["PctExtResourceUrls", "html", "External resources %", "Most images/scripts load from other domains", "Resources mostly load from this site"],
  ["ExtFavicon", "html", "External favicon", "Favicon is loaded from another domain", "Favicon is hosted locally"],
  ["InsecureForms", "html", "Insecure forms", "A form submits data without HTTPS", "Forms submit over HTTPS"],
  ["RelativeFormAction", "html", "Relative form action", "Form posts to a relative address", "No relative form actions"],
  ["ExtFormAction", "html", "External form action", "Form sends data to a different domain", "Forms submit to this site"],
  ["AbnormalFormAction", "html", "Abnormal form action", "Form action is empty, '#' or about:blank", "Form actions look normal"],
  ["PctNullSelfRedirectHyperlinks", "html", "Null/self links %", "Many links go nowhere ('#', javascript:void)", "Links lead to real pages"],
  ["FrequentDomainNameMismatch", "html", "Domain mismatch", "Most linked domain differs from the site's own domain", "Most links match the site's domain"],
  ["FakeLinkInStatusBar", "html", "Fake status-bar link", "Script rewrites the status bar to fake the link target", "No status-bar spoofing"],
  ["RightClickDisabled", "html", "Right-click disabled", "Right-click is disabled to block inspection", "Right-click works normally"],
  ["PopUpWindow", "html", "Pop-up windows", "Page opens pop-up windows", "No pop-up windows"],
  ["SubmitInfoToEmail", "html", "Submits to email", "Form data is sent to an email address (mailto:)", "No mailto form submission"],
  ["IframeOrFrame", "html", "Iframes/frames", "Page uses iframes or frames", "No hidden frames"],
  ["MissingTitle", "html", "Missing title", "Page has no title", "Page has a title"],
  ["ImagesOnlyInForm", "html", "Image-only form", "Form contains only images (no text), common in cloned pages", "Forms contain real text"],
  ["SubdomainLevelRT", "rt", "Subdomain rule", "Subdomain depth rule flags this URL", "Subdomain depth rule passes"],
  ["UrlLengthRT", "rt", "URL length rule", "URL length rule flags this URL", "URL length rule passes"],
  ["PctExtResourceUrlsRT", "rt", "Resource rule", "External-resource rule flags this page", "External-resource rule passes"],
  ["AbnormalExtFormActionR", "rt", "Form action rule", "Form-action rule flags this page", "Form-action rule passes"],
  ["ExtMetaScriptLinkRT", "rt", "Meta/script/link rule", "Most meta/script/link tags load externally", "Meta/script/link tags mostly local"],
  ["PctExtNullSelfRedirectHyperlinksRT", "rt", "Anchor rule", "Anchor rule flags many external or null links", "Anchor rule passes"],
].map(([name, group, label, phishing_reason, safe_reason]) => ({
  name, group, label, phishing_reason, safe_reason,
}));

export const FEATURE_NAMES = FEATURES.map((f) => f.name);
export const FEATURE_INFO = Object.fromEntries(FEATURES.map((f) => [f.name, f]));
export const URL_FEATURES = FEATURES.filter((f) => f.group === "url").map((f) => f.name);
export const HTML_FEATURES = FEATURES.filter((f) => f.group === "html").map((f) => f.name);
export const RT_FEATURES = FEATURES.filter((f) => f.group === "rt").map((f) => f.name);
export const URL_DERIVED_RT = ["SubdomainLevelRT", "UrlLengthRT"];
export const HTML_DERIVED_RT = RT_FEATURES.filter((n) => !URL_DERIVED_RT.includes(n));

function entropy(token) {
  const counts = {};
  for (const ch of token) counts[ch] = (counts[ch] || 0) + 1;
  let sum = 0;
  const len = token.length;
  for (const c of Object.values(counts)) {
    const p = c / len;
    sum -= p * Math.log2(p);
  }
  return sum;
}

function looksRandom(token) {
  if (token.length < 8 || /^\d+$/.test(token)) return false;
  let vowels = 0;
  let hasDigit = false;
  let hasAlpha = false;
  for (const ch of token.toLowerCase()) {
    if ("aeiou".includes(ch)) vowels++;
    if (ch >= "0" && ch <= "9") hasDigit = true;
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z")) hasAlpha = true;
  }
  const vowelRatio = vowels / token.length;
  if (hasDigit && hasAlpha && entropy(token) > 3.0) return true;
  return hasAlpha && vowelRatio < 0.15 && entropy(token) > 2.8;
}

function countSubstr(str, ch) {
  let c = 0;
  for (let i = 0; i < str.length; i++) if (str[i] === ch) c++;
  return c;
}

function countQueryComponents(query) {
  if (!query) return 0;
  // Match Python urllib.parse.parse_qsl(query, keep_blank_values=True)
  return query.split("&").filter((p) => p.length > 0).length;
}

/** Split URL closely matching Python urllib.parse.urlsplit without normalizing away empty paths/fragments. */
function rawUrlSplit(url) {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(url);
  if (!m) {
    const u = new URL(url);
    return {
      scheme: u.protocol.replace(":", ""),
      netloc: u.host,
      hostname: u.hostname,
      path: u.pathname,
      query: u.search.replace(/^\?/, ""),
      fragment: u.hash.replace(/^#/, ""),
    };
  }
  const scheme = m[1];
  const netloc = m[2];
  // Extract hostname from netloc (handling user:pass@host:port and [ipv6])
  const afterAt = netloc.includes("@") ? netloc.slice(netloc.lastIndexOf("@") + 1) : netloc;
  let hostname;
  if (afterAt.startsWith("[")) {
    const end = afterAt.indexOf("]");
    hostname = end >= 0 ? afterAt.slice(1, end) : afterAt;
  } else {
    hostname = afterAt.split(":")[0];
  }
  return {
    scheme,
    netloc,
    hostname,
    path: m[3] || "",
    query: m[4] || "",
    fragment: m[5] || "",
  };
}

export function extractUrlFeatures(url) {
  const parts = rawUrlSplit(url);
  const host = (parts.hostname || "").toLowerCase();
  const path = parts.path || "";
  const query = parts.query || "";
  const ext = splitDomain(host);
  const subdomain = isIpAddress(host) ? "" : ext.subdomain;
  const subLabels = subdomain ? subdomain.split(".").filter(Boolean) : [];
  const lowered = url.toLowerCase();
  const tokens = (host + path + query).split(/[^A-Za-z0-9]+/).filter(Boolean);

  let digits = 0;
  for (let i = 0; i < url.length; i++) {
    if (url[i] >= "0" && url[i] <= "9") digits++;
  }

  const feats = {
    NumDots: countSubstr(url, "."),
    SubdomainLevel: subLabels.length,
    PathLevel: path.split("/").filter(Boolean).length,
    UrlLength: url.length,
    NumDash: countSubstr(url, "-"),
    NumDashInHostname: countSubstr(host, "-"),
    AtSymbol: url.includes("@") ? 1 : 0,
    TildeSymbol: url.includes("~") ? 1 : 0,
    NumUnderscore: countSubstr(url, "_"),
    NumPercent: countSubstr(url, "%"),
    NumQueryComponents: countQueryComponents(query),
    NumAmpersand: countSubstr(url, "&"),
    NumHash: url.includes("#") ? 1 : 0,
    NumNumericChars: digits,
    NoHttps: parts.scheme.toLowerCase() !== "https" ? 1 : 0,
    RandomString: tokens.some(looksRandom) ? 1 : 0,
    IpAddress: isIpAddress(host) ? 1 : 0,
    DomainInSubdomains: subLabels.some((lbl) => KNOWN_SUFFIXES.has(lbl)) ? 1 : 0,
    DomainInPaths: [...KNOWN_SUFFIXES].some((s) => path.toLowerCase().includes(`.${s}`)) ? 1 : 0,
    HttpsInHostname: host.includes("https") ? 1 : 0,
    HostnameLength: host.length,
    PathLength: path.length,
    QueryLength: query.length,
    DoubleSlashInPath: path.includes("//") ? 1 : 0,
    NumSensitiveWords: SENSITIVE_WORDS.reduce((acc, w) => acc + (lowered.includes(w) ? 1 : 0), 0),
  };
  feats.SubdomainLevelRT = feats.SubdomainLevel <= 1 ? 1 : feats.SubdomainLevel === 2 ? 0 : -1;
  feats.UrlLengthRT = feats.UrlLength < 54 ? 1 : feats.UrlLength <= 75 ? 0 : -1;
  return feats;
}

function ternary(pct, low, high) {
  if (pct < low) return 1;
  return pct <= high ? 0 : -1;
}

function safeResolveUrl(base, href) {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

export function extractHtmlFeatures(url, html) {
  const parsed = parseHtmlSummary(html);
  const baseParts = rawUrlSplit(url);
  const baseHost = (baseParts.hostname || "").toLowerCase();
  const baseDomain = registeredDomain(baseHost);

  const domainOf = (href) => {
    const resolved = safeResolveUrl(url, href);
    return resolved && resolved.hostname ? registeredDomain(resolved.hostname.toLowerCase()) : null;
  };

  const isExternal = (href) => {
    if (!href) return false;
    const low = href.toLowerCase();
    if (low.startsWith("#") || low.startsWith("javascript:") || low.startsWith("mailto:") || low.startsWith("tel:") || low.startsWith("data:")) {
      return false;
    }
    const d = domainOf(href);
    return Boolean(d) && d !== baseDomain;
  };

  const anchors = parsed.anchors;
  const anchorsTotal = anchors.length;
  let extLinks = 0;
  let nullLinks = 0;
  const cleanUrl = url.replace(/\/+$/, "");

  const domainCounts = new Map();
  for (const h of anchors) {
    if (isExternal(h)) extLinks++;
    const low = h.toLowerCase();
    const resolved = safeResolveUrl(url, h);
    if (NULL_LINKS.has(low) || (resolved && resolved.href.replace(/\/+$/, "") === cleanUrl)) {
      nullLinks++;
    }
    if (h && !low.startsWith("#") && !low.startsWith("javascript:") && !low.startsWith("mailto:")) {
      const d = domainOf(h);
      if (d) domainCounts.set(d, (domainCounts.get(d) || 0) + 1);
    }
  }

  let frequentDomain = baseDomain;
  let bestCount = 0;
  for (const [d, c] of domainCounts.entries()) {
    if (c > bestCount) {
      bestCount = c;
      frequentDomain = d;
    }
  }

  const extResources = parsed.resources.reduce((acc, r) => acc + (isExternal(r) ? 1 : 0), 0);
  const extMsl = parsed.metaScriptLink.reduce((acc, v) => acc + (isExternal(v) ? 1 : 0), 0);

  const forms = parsed.forms;
  const actions = forms.map((f) => f.action);

  const formIsInsecure = (action) => {
    const resolved = action ? safeResolveUrl(url, action) : safeResolveUrl(url, "");
    return resolved ? resolved.protocol.toLowerCase() !== "https:" : false;
  };

  const rawLower = String(html || "").toLowerCase();
  const imagesOnly = forms.some((f) => f.imagesOnly) ? 1 : 0;

  const brand = frequentDomain ? frequentDomain.split(".")[0] : "";
  const subAndPath = (splitDomain(baseHost).subdomain + baseParts.path).toLowerCase();
  const embeddedBrand = brand && brand.length > 3 && frequentDomain !== baseDomain && subAndPath.includes(brand) ? 1 : 0;

  const pctExtLinks = anchorsTotal ? extLinks / anchorsTotal : 0.0;
  const pctNull = anchorsTotal ? nullLinks / anchorsTotal : 0.0;
  const pctExtRes = parsed.resources.length ? extResources / parsed.resources.length : 0.0;
  const pctExtMsl = parsed.metaScriptLink.length ? extMsl / parsed.metaScriptLink.length : 0.0;

  const abnormal = actions.some((a) => ABNORMAL_FORM_ACTIONS.has(a.toLowerCase())) ? 1 : 0;
  const extAction = actions.some((a) => Boolean(a) && isExternal(a)) ? 1 : 0;
  const relAction = actions.some((a) => {
    if (!a || a.startsWith("//") || ABNORMAL_FORM_ACTIONS.has(a.toLowerCase())) return false;
    return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(a);
  }) ? 1 : 0;

  return {
    EmbeddedBrandName: embeddedBrand,
    PctExtHyperlinks: Number(pctExtLinks.toFixed(6)),
    PctExtResourceUrls: Number(pctExtRes.toFixed(6)),
    ExtFavicon: parsed.iconHref && isExternal(parsed.iconHref) ? 1 : 0,
    InsecureForms: actions.some(formIsInsecure) ? 1 : 0,
    RelativeFormAction: relAction,
    ExtFormAction: extAction,
    AbnormalFormAction: abnormal,
    PctNullSelfRedirectHyperlinks: Number(pctNull.toFixed(6)),
    FrequentDomainNameMismatch: frequentDomain !== baseDomain ? 1 : 0,
    FakeLinkInStatusBar: rawLower.includes("window.status") && rawLower.includes("onmouseover") ? 1 : 0,
    RightClickDisabled:
      rawLower.replace(/ /g, "").includes("event.button==2") ||
      (rawLower.includes("contextmenu") && rawLower.includes("return false"))
        ? 1
        : 0,
    PopUpWindow: parsed.scriptsText.includes("window.open(") || rawLower.includes("window.open(") ? 1 : 0,
    SubmitInfoToEmail:
      actions.some((a) => a.toLowerCase().startsWith("mailto:")) ||
      (rawLower.includes("mailto:") && forms.length > 0)
        ? 1
        : 0,
    IframeOrFrame: parsed.hasIframeOrFrame ? 1 : 0,
    MissingTitle: parsed.hasTitle ? 0 : 1,
    ImagesOnlyInForm: imagesOnly,
    PctExtResourceUrlsRT: ternary(pctExtRes, 0.22, 0.61),
    AbnormalExtFormActionR: abnormal ? -1 : extAction ? 0 : 1,
    ExtMetaScriptLinkRT: ternary(pctExtMsl, 0.17, 0.81),
    PctExtNullSelfRedirectHyperlinksRT: ternary(Math.max(pctExtLinks, pctNull), 0.31, 0.67),
  };
}

export function extractFeatures(url, html, finalUrl = null) {
  const feats = { ...extractUrlFeatures(url) };
  if (html) {
    Object.assign(feats, extractHtmlFeatures(finalUrl || url, html));
  } else {
    for (const name of [...HTML_FEATURES, ...HTML_DERIVED_RT]) {
      feats[name] = null;
    }
  }
  const ordered = {};
  for (const name of FEATURE_NAMES) {
    ordered[name] = feats[name] ?? null;
  }
  return ordered;
}
