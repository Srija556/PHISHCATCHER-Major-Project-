import { ADVERSARIAL_EXAMPLES } from "../../lib/examples.js";
import { deleteAdversarialRun, listAdversarialRuns } from "../../lib/store.js";
import { $, $$, escapeHtml, formatDate, riskBadge, toast } from "../components.js";
import { icon } from "../icons.js";

export async function renderAdversarial(root) {
  async function render() {
    const runs = await listAdversarialRuns();
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Adversarial robustness testing</h1>
          <p class="page-sub">Generates 10 evasive URL variants (look-alike domains, @-masking, raw IP hosts, obfuscated paths) while holding page content constant to measure ensemble robustness.</p>
        </div>
      </div>

      <section class="card card-pad" style="margin-bottom:18px">
        <form data-adv-form style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
          <div class="field" style="flex:1;min-width:240px">
            <label class="label" for="adv-url">Base URL</label>
            <input id="adv-url" name="url" type="text" class="input mono" placeholder="https://www.paypal.com/signin" required>
            <p class="help">Fetches page content once and reuses it across all 10 evasive URL variants.</p>
          </div>
          <button type="submit" class="btn btn-primary" data-adv-btn style="margin-bottom:20px">${icon("target", 15)} Run adversarial test</button>
        </form>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px">
          <span class="muted" style="font-size:12px;font-weight:600">Examples:</span>
          ${ADVERSARIAL_EXAMPLES.map((ex) => `<button type="button" class="btn btn-secondary btn-sm" data-adv-ex="${escapeHtml(ex.url)}">${escapeHtml(ex.label)}</button>`).join("")}
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:16px">
        ${runs.length ? runs.map((run) => `
          <section class="card" style="overflow:hidden">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid rgb(var(--line))">
              <div style="min-width:0;flex:1">
                <p class="mono truncate" style="font-size:13.5px;font-weight:500">${escapeHtml(run.base_url)}</p>
                <p class="muted" style="font-size:12px;margin-top:2px">${escapeHtml(formatDate(run.created_at))} · model ${escapeHtml(run.model_version)} · base score ${Math.round(run.base_score)} · ${run.page_fetched ? "page content reused" : "URL features only"}</p>
              </div>
              <div style="display:flex;align-items:center;gap:14px">
                <div style="text-align:right">
                  <p class="tabular" style="font-size:22px;font-weight:700;line-height:1">${Math.round(run.detection_rate * 100)}%</p>
                  <p class="muted" style="font-size:11px">variants detected</p>
                </div>
                <button type="button" class="btn btn-danger-ghost btn-icon" data-del-run="${run.id}" aria-label="Delete run">${icon("trash", 15)}</button>
              </div>
            </div>
            <div style="overflow-x:auto">
              <table class="table">
                <thead><tr><th>Technique</th><th>Variant URL</th><th class="num">Score</th><th class="num">Δ vs base</th><th>Verdict</th><th>Result</th></tr></thead>
                <tbody>
                  ${run.results.map((r) => `
                    <tr>
                      <td><p style="font-weight:500">${escapeHtml(r.name)}</p><p class="muted" style="font-size:11.5px">${escapeHtml(r.technique)}</p></td>
                      <td style="max-width:300px"><span class="mono truncate ink-2" style="display:block;font-size:12px" title="${escapeHtml(r.url)}">${escapeHtml(r.url)}</span></td>
                      <td class="num" style="font-weight:600">${Math.round(r.score)}</td>
                      <td class="num muted">${r.delta >= 0 ? "+" : ""}${Math.round(r.delta)}</td>
                      <td>${riskBadge(r.level)}</td>
                      <td>${r.detected ? `<span style="display:inline-flex;align-items:center;gap:5px;font-weight:500" class="text-success">${icon("check", 14)} Detected</span>` : `<span style="display:inline-flex;align-items:center;gap:5px;font-weight:500" class="text-danger">${icon("x", 14)} Evaded</span>`}</td>
                    </tr>`).join("")}
                </tbody>
              </table>
            </div>
          </section>`).join("") : `<div class="card"><div class="empty-state"><div class="empty-icon">${icon("target", 20)}</div><p style="font-weight:600">No adversarial runs yet</p><p class="muted">Run a test above to measure how well the stacked ensemble detects URL evasion attacks.</p></div></div>`}
      </div>`;

    $$("[data-adv-ex]", root).forEach((b) => {
      b.addEventListener("click", () => {
        $("#adv-url", root).value = b.dataset.advEx;
      });
    });

    $("[data-adv-form]", root).addEventListener("submit", async (e) => {
      e.preventDefault();
      const url = $("#adv-url", root).value.trim();
      const btn = $("[data-adv-btn]", root);
      btn.disabled = true;
      btn.textContent = "Testing 10 variants…";
      try {
        const res = await chrome.runtime.sendMessage({ type: "run_adversarial", url });
        if (!res?.ok) throw new Error(res?.error || "Adversarial test failed.");
        toast(`Detected ${Math.round(res.run.detection_rate * 100)}% of evasive variants.`, "success");
        render();
      } catch (err) {
        toast(err.message, "error");
        btn.disabled = false;
        btn.innerHTML = `${icon("target", 15)} Run adversarial test`;
      }
    });

    root.querySelectorAll("[data-del-run]").forEach((b) => {
      b.addEventListener("click", async () => {
        await deleteAdversarialRun(b.dataset.delRun);
        toast("Run deleted.", "success");
        render();
      });
    });
  }

  await render();
}
