import { LEGITIMATE_EXAMPLES, PHISHING_EXAMPLES } from "../../lib/examples.js";
import { deleteScan, getScan, queryScans } from "../../lib/store.js";
import { $, $$, confirmDialog, escapeHtml, renderScanResult, riskBadge, toast } from "../components.js";
import { icon } from "../icons.js";

const STEPS = [
  "Validate URL", "Fetch page", "Extract 48 features", "Preprocess",
  "ANN + Bagging KNN", "LR meta-learner", "Reputation & RDAP", "Shapley explain",
];

export async function renderScanPage(root, { paramId, query, navigate }) {
  if (paramId) {
    const scan = await getScan(paramId);
    if (!scan) {
      root.innerHTML = `<div class="card"><div class="empty-state"><p style="font-weight:600">Scan not found</p><a href="#history" class="btn btn-secondary btn-sm">Back to history</a></div></div>`;
      return;
    }
    root.innerHTML = `
      <div class="page-header">
        <div>
          <p class="muted" style="font-size:12px;margin-bottom:4px"><a href="#history" class="text-primary">History</a> / Scan #${scan.id}</p>
          <h1 class="page-title">${escapeHtml(scan.domain)}</h1>
        </div>
      </div>
      <div data-detail-slot></div>`;
    await renderScanResult($("[data-detail-slot]", root), scan, {
      onRescan: (s) => navigate(`scan?url=${encodeURIComponent(s.url)}`),
      onDelete: async (s) => {
        if (await confirmDialog({ title: "Delete this scan?", message: "The scan and any feedback will be removed.", confirmLabel: "Delete scan", danger: true })) {
          await deleteScan(s.id);
          toast("Scan deleted.", "success");
          navigate("history");
        }
      },
    });
    return;
  }

  const prefill = query.get("url") || "";
  const recent = (await queryScans({ page: 1, perPage: 6 })).items;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Scan a URL</h1>
        <p class="page-sub">Fetches the target page directly via browser permissions, extracts 48 features, runs the stacked ensemble, and checks RDAP/DNS/reputation.</p>
      </div>
    </div>

    <section class="card card-pad">
      <form data-scan-form style="display:flex;flex-direction:column;gap:8px" novalidate>
        <label for="scan-url-input" class="label">Website address</label>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          <div style="flex:1;min-width:220px;position:relative">
            <input id="scan-url-input" type="text" class="input mono" value="${escapeHtml(prefill)}" placeholder="https://example.com/login" autocomplete="off" spellcheck="false" style="padding-left:34px">
            <span class="muted" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);pointer-events:none">${icon("link", 16)}</span>
          </div>
          <button type="submit" class="btn btn-primary btn-lg" data-scan-btn>${icon("scan", 16)} Scan now</button>
        </div>
        <p class="help" data-url-msg>http(s) only. If you omit the scheme, https:// is assumed.</p>
      </form>

      <div style="margin-top:14px;padding-top:14px;border-top:1px solid rgb(var(--line));display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
          <span class="muted" style="font-size:12px;font-weight:600;margin-right:4px">Legitimate examples:</span>
          ${LEGITIMATE_EXAMPLES.map((ex, i) => `
            <button type="button" class="btn btn-secondary btn-sm" data-ex-legit="${i}" title="${escapeHtml(ex.note)}">
              <span class="risk-dot" style="background:var(--status-good)"></span>${escapeHtml(ex.label)}
            </button>`).join("")}
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
          <span class="muted" style="font-size:12px;font-weight:600;margin-right:4px">Phishing demos (safe .test):</span>
          ${PHISHING_EXAMPLES.map((ex, i) => `
            <button type="button" class="btn btn-secondary btn-sm" data-ex-phish="${i}" title="${escapeHtml(ex.note)}">
              <span class="risk-dot" style="background:var(--status-critical)"></span>${escapeHtml(ex.label)}
            </button>`).join("")}
        </div>
      </div>

      <div data-pipeline hidden style="margin-top:18px;padding-top:18px;border-top:1px solid rgb(var(--line))">
        <p style="font-size:13.5px;font-weight:500;display:flex;align-items:center;gap:8px;margin-bottom:12px">
          <span class="spinner text-primary"></span><span data-pipe-label>Running pipeline…</span>
        </p>
        <div class="grid-pipeline">
          ${STEPS.map((s, i) => `<div class="pipe-step" data-step="${i}"><span class="mono muted" style="display:block;font-size:10px">0${i + 1}</span>${escapeHtml(s)}</div>`).join("")}
        </div>
      </div>
    </section>

    <div data-result-slot style="margin-top:16px"></div>

    ${recent.length ? `
    <section style="margin-top:24px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h2 class="panel-title">Recent scans</h2>
        <a href="#history" class="btn btn-ghost btn-sm">History ${icon("arrow-right", 14)}</a>
      </div>
      <div class="grid-3">
        ${recent.map((s) => `
          <a href="#scan/${s.id}" class="card card-interactive" style="padding:14px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;justify-content:space-between;align-items:center">${riskBadge(s.risk_level)}<span class="tabular" style="font-weight:700;font-size:17px">${Math.round(s.risk_score)}</span></div>
            <p class="mono truncate ink-2" style="font-size:12.5px">${escapeHtml(s.url)}</p>
          </a>`).join("")}
      </div>
    </section>` : ""}`;

  const form = $("[data-scan-form]", root);
  const input = $("#scan-url-input", root);
  const msg = $("[data-url-msg]", root);
  const btn = $("[data-scan-btn]", root);
  const pipe = $("[data-pipeline]", root);
  const slot = $("[data-result-slot]", root);

  async function executeScan(targetUrl, html = null) {
    msg.textContent = "http(s) only. If you omit the scheme, https:// is assumed.";
    msg.className = "help";
    btn.disabled = true;
    pipe.hidden = false;
    slot.innerHTML = "";
    const stepEls = root.querySelectorAll("[data-step]");
    stepEls.forEach((el) => el.classList.remove("is-active", "is-done"));

    let idx = 0;
    const ticker = setInterval(() => {
      if (idx > 0 && idx <= stepEls.length) stepEls[idx - 1].classList.replace("is-active", "is-done");
      if (idx < stepEls.length) {
        stepEls[idx].classList.add("is-active");
        $("[data-pipe-label]", root).textContent = `${STEPS[idx]}…`;
        idx++;
      }
    }, 110);

    try {
      const res = await chrome.runtime.sendMessage({ type: "manual_scan", url: targetUrl, html });
      clearInterval(ticker);
      stepEls.forEach((el) => { el.classList.remove("is-active"); el.classList.add("is-done"); });
      if (!res?.ok) throw new Error(res?.error || "Scan failed.");
      await renderScanResult(slot, res.scan, {
        onRescan: (s) => executeScan(s.url, html),
        onDelete: async (s) => {
          if (await confirmDialog({ title: "Delete scan?", message: "Remove this scan from history?", confirmLabel: "Delete", danger: true })) {
            await deleteScan(s.id);
            slot.innerHTML = "";
            toast("Scan deleted.", "success");
          }
        },
      });
    } catch (err) {
      clearInterval(ticker);
      pipe.hidden = true;
      msg.textContent = err.message;
      msg.className = "error-text";
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    executeScan(input.value.trim());
  });

  $$("[data-ex-legit]", root).forEach((b) => {
    b.addEventListener("click", () => {
      const ex = LEGITIMATE_EXAMPLES[Number(b.dataset.exLegit)];
      input.value = ex.url;
      executeScan(ex.url);
    });
  });

  $$("[data-ex-phish]", root).forEach((b) => {
    b.addEventListener("click", () => {
      const ex = PHISHING_EXAMPLES[Number(b.dataset.exPhish)];
      input.value = ex.url;
      executeScan(ex.url, ex.html);
    });
  });

  if (prefill) {
    executeScan(prefill);
  }
}
