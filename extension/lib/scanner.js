// End-to-end scan pipeline orchestrator (runs in-browser standalone or optionally synced with server).
import { gatherEnrichment } from "./enrichment.js";
import { explain } from "./explain.js";
import { extractFeatures } from "./features.js";
import { loadEnsembleModel } from "./ml-engine.js";
import { assessRisk, DEFAULT_THRESHOLDS, lookupReputation } from "./risk.js";
import { hostnameOf, normalizeUrl } from "./urls.js";

const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const MAX_EXTENSION_HTML = 900 * 1024;

export async function fetchPageHtml(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
    });
    const finalUrl = res.url || url;
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok) {
      return { ok: false, html: null, finalUrl, error: `Target returned HTTP ${res.status}.` };
    }
    if (ctype && !ctype.includes("html") && !ctype.includes("text/") && !ctype.includes("xml")) {
      return { ok: false, html: null, finalUrl, error: `Target returned non-HTML content (${ctype}).` };
    }
    const text = await res.text();
    const html = text.length > MAX_FETCH_BYTES ? text.slice(0, MAX_FETCH_BYTES) : text;
    return {
      ok: true,
      html,
      finalUrl,
      redirected: finalUrl !== url,
      error: null,
    };
  } catch (err) {
    const reason = err?.name === "AbortError" ? "Page fetch timed out." : `Could not fetch page (${err?.message || "network error"}).`;
    return { ok: false, html: null, finalUrl: url, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

export async function runLocalScan({
  rawUrl,
  source = "manual",
  html = null,
  finalUrl = null,
  settings = {},
  reputationEntries = [],
  modelLoader = null,
  batchId = null,
}) {
  const url = normalizeUrl(rawUrl);
  const host = hostnameOf(url);
  const model = await loadEnsembleModel(modelLoader);
  const started = performance.now();
  const notes = [];

  let pageHtml = html;
  let resolvedFinalUrl = finalUrl ? normalizeUrl(finalUrl) : url;
  let pageFetched = html !== null && html !== undefined;
  let fetchError = "";

  if (pageHtml !== null && pageHtml !== undefined) {
    if (pageHtml.length > MAX_EXTENSION_HTML) pageHtml = pageHtml.slice(0, MAX_EXTENSION_HTML);
  } else {
    const fetched = await fetchPageHtml(url);
    pageHtml = fetched.html;
    resolvedFinalUrl = fetched.finalUrl || url;
    pageFetched = fetched.ok;
    fetchError = fetched.error || "";
    if (fetched.error) notes.push(fetched.error);
    if (fetched.redirected) notes.push(`Followed redirect to ${resolvedFinalUrl}.`);
  }

  const enrichmentPromise = gatherEnrichment(url, host, {
    enabled: settings.enrichmentEnabled !== false,
    safeBrowsingKey: settings.safeBrowsingKey || "",
    pageFetched,
    fetchError,
  });

  const features = extractFeatures(url, pageHtml, resolvedFinalUrl);
  const httpsDriftCorrection = settings.httpsDriftCorrection !== false;
  const modelInput = httpsDriftCorrection ? { ...features, NoHttps: 1 } : features;

  const { probability, pAnn, pKnn } = model.predictOne(modelInput);
  const reputation = lookupReputation(host, reputationEntries);
  const enrichment = await enrichmentPromise;

  const thresholds = settings.thresholds || DEFAULT_THRESHOLDS;
  const risk = assessRisk(probability, {
    url,
    pageFetched,
    enrichment,
    reputation,
    thresholds,
    urlOnlyCap: settings.urlOnlyCap !== false,
  });

  const explanations = explain(model, modelInput);
  if (modelInput.NoHttps !== features.NoHttps) {
    notes.push("HTTPS was not used as a model input: the training data predates widespread HTTPS adoption. TLS is assessed in the risk & reputation layer instead.");
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));

  return {
    url,
    domain: host,
    source,
    batch_id: batchId,
    model_version: model.version,
    ann_backend: model.backend,
    risk_level: risk.level,
    risk_score: risk.score,
    phishing_probability: Number(probability.toFixed(4)),
    ann_probability: Number(pAnn.toFixed(4)),
    knn_probability: Number(pKnn.toFixed(4)),
    confidence: risk.confidence,
    page_fetched: pageFetched,
    latency_ms: latencyMs,
    features,
    explanations,
    reputation: { entry: reputation, adjustments: risk.adjustments },
    enrichment,
    notes: [...notes, ...risk.notes],
    engine: "local",
    created_at: new Date().toISOString(),
  };
}
