// Turn model probability + reputation & enrichment signals into a risk result (matches app/services/risk.py).
export const YOUNG_DOMAIN_DAYS = 30;
export const NEW_DOMAIN_DAYS = 180;

export const DEFAULT_THRESHOLDS = { suspicious: 35, high: 65, critical: 85 };

export function levelFor(score, thresholds = DEFAULT_THRESHOLDS) {
  if (score >= thresholds.critical) return "critical";
  if (score >= thresholds.high) return "high";
  if (score >= thresholds.suspicious) return "suspicious";
  return "safe";
}

export function candidateDomains(host) {
  const labels = String(host || "").toLowerCase().replace(/^\.+|\.+$/g, "").split(".").filter(Boolean);
  if (labels.length <= 1) return [host];
  const out = [];
  for (let i = 0; i < labels.length - 1; i++) {
    out.push(labels.slice(i).join("."));
  }
  return out;
}

export function lookupReputation(host, entries = []) {
  const domains = new Set(candidateDomains(host));
  const matches = entries.filter((e) => domains.has(e.domain));
  if (!matches.length) return null;
  matches.sort((a, b) => {
    if (b.domain.length !== a.domain.length) return b.domain.length - a.domain.length;
    return (a.list_type === "block" ? 0 : 1) - (b.list_type === "block" ? 0 : 1);
  });
  return matches[0];
}

export function assessRisk(probability, {
  url,
  pageFetched,
  enrichment = { enabled: false },
  reputation = null,
  thresholds = DEFAULT_THRESHOLDS,
  urlOnlyCap = true,
}) {
  let score = probability * 100;
  const adjustments = [];
  const notes = [];

  const adjust = (delta, reason) => {
    adjustments.push({ delta, reason });
    score += delta;
  };

  if (!pageFetched && urlOnlyCap && score >= thresholds.high) {
    const capped = thresholds.high - 1;
    adjustments.push({
      delta: Number((capped - score).toFixed(1)),
      reason: "Unverified: page content unavailable, so the model alone cannot rate above Suspicious",
    });
    score = capped;
  }

  if (url.toLowerCase().startsWith("http://")) {
    adjust(8, "Site does not use HTTPS (no encryption)");
  }

  if (enrichment && enrichment.enabled) {
    const age = enrichment.domain_age || {};
    if (age.known) {
      if (age.age_days < YOUNG_DOMAIN_DAYS) {
        adjust(12, `Domain registered only ${age.age_days} days ago`);
      } else if (age.age_days < NEW_DOMAIN_DAYS) {
        adjust(5, `Domain is less than six months old (${age.age_days} days)`);
      }
    }
    const tls = enrichment.ssl || {};
    if (url.toLowerCase().startsWith("https://") && tls.valid === false) {
      adjust(10, "HTTPS certificate is not trusted");
    }
    if (enrichment.dns && enrichment.dns.resolves === false) {
      adjust(5, "Domain does not resolve in DNS");
    }
  }

  const sb = enrichment && enrichment.enabled ? enrichment.safe_browsing : null;
  if (sb && sb.flagged) {
    score = Math.max(score, 95);
    adjustments.push({
      delta: null,
      reason: `Flagged by Google Safe Browsing: ${(sb.threats || []).join(", ")}`,
    });
  }

  if (reputation) {
    if (reputation.list_type === "block") {
      score = Math.max(score, 97);
      adjustments.push({
        delta: null,
        reason: `Domain is on the PhishCatcher blocklist (${reputation.domain})`,
      });
    } else if (reputation.list_type === "allow") {
      score = Math.min(score, 10);
      adjustments.push({
        delta: null,
        reason: `Domain is on the verified allowlist (${reputation.domain})`,
      });
    }
  }

  if (!pageFetched) {
    notes.push("Page content could not be analysed; the verdict relies on URL features (page features were filled with dataset medians).");
  }

  score = Math.max(0.0, Math.min(100.0, score));
  const confidence = Math.max(probability, 1 - probability);
  return {
    score: Number(score.toFixed(1)),
    level: levelFor(score, thresholds),
    confidence: Number(confidence.toFixed(4)),
    adjustments,
    notes,
  };
}
