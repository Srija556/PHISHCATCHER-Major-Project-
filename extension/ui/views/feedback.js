import { downloadVerifiedSamplesCsv } from "../../lib/reports.js";
import {
  addVerifiedSample,
  deleteSample,
  listFeedback,
  listSamples,
  reviewFeedback,
} from "../../lib/store.js";
import { $, escapeHtml, formatDate, riskBadge, toast } from "../components.js";
import { icon } from "../icons.js";

export async function renderFeedbackAndSamples(root, { tab = "feedback", onBadgeChange }) {
  let activeTab = tab; // "feedback" | "samples"
  let fbStatus = "pending";

  async function render() {
    const [feedbackItems, sampleItems] = await Promise.all([
      listFeedback(fbStatus),
      listSamples(),
    ]);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Feedback &amp; verified samples</h1>
          <p class="page-sub">Review misclassified scan reports and curate verified 48-feature samples for retraining.</p>
        </div>
        <div class="tabs" role="tablist">
          <button type="button" class="tab" data-tab="feedback" aria-selected="${activeTab === "feedback"}">Feedback queue</button>
          <button type="button" class="tab" data-tab="samples" aria-selected="${activeTab === "samples"}">Verified samples (${sampleItems.length})</button>
        </div>
      </div>

      ${activeTab === "feedback" ? `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
          <div class="tabs">
            ${["pending", "approved", "rejected", "all"].map((s) => `<button type="button" class="tab" data-fb-status="${s}" aria-selected="${fbStatus === s}" style="text-transform:capitalize">${s}</button>`).join("")}
          </div>
        </div>
        ${feedbackItems.length ? `<ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px">
          ${feedbackItems.map((f) => `
            <li class="card card-pad" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:center">
              <div style="flex:1;min-width:240px">
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
                  <span class="muted" style="font-size:12px">Model said</span> ${riskBadge(f.scan_risk_level)}
                  ${icon("arrow-right", 14)}
                  <span class="muted" style="font-size:12px">User says</span>
                  <span class="badge ${f.verdict === "phishing" ? "badge-danger" : "badge-success"}" style="text-transform:capitalize">${escapeHtml(f.verdict)}</span>
                  <span class="badge" style="text-transform:capitalize">${escapeHtml(f.status)}</span>
                </div>
                <a href="#scan/${f.scan_id}" class="mono truncate" style="display:block;margin-top:8px;font-size:13px">${escapeHtml(f.url)}</a>
                ${f.comment ? `<p class="ink-2" style="margin-top:6px;padding:8px 10px;border-radius:8px;background:rgb(var(--surface-2));font-size:13px">“${escapeHtml(f.comment)}”</p>` : ""}
                <p class="muted" style="margin-top:6px;font-size:12px">${escapeHtml(formatDate(f.created_at))}</p>
              </div>
              ${f.status === "pending" ? `
                <div style="display:flex;gap:8px">
                  <button type="button" class="btn btn-secondary btn-sm" data-review="${f.id}" data-val="rejected">${icon("x", 14)} Reject</button>
                  <button type="button" class="btn btn-primary btn-sm" data-review="${f.id}" data-val="approved">${icon("check", 14)} Approve</button>
                </div>` : ""}
            </li>`).join("")}
        </ul>` : `<div class="card"><div class="empty-state"><div class="empty-icon">${icon("message", 20)}</div><p style="font-weight:600">No ${fbStatus === "all" ? "" : fbStatus} feedback</p><p class="muted">Report any wrong verdict from a scan detail page.</p></div></div>`}
      ` : `
        <section class="card card-pad" style="margin-bottom:16px">
          <form data-sample-form style="display:grid;grid-template-columns:1fr 160px auto;gap:12px;align-items:end">
            <div class="field"><label class="label" for="s-url">Labelled URL</label><input id="s-url" name="url" type="text" class="input mono" placeholder="https://…" required></div>
            <div class="field"><label class="label" for="s-label">Label</label><select id="s-label" name="label" class="select"><option value="phishing">Phishing</option><option value="legitimate">Legitimate</option></select></div>
            <button type="submit" class="btn btn-primary">${icon("database", 15)} Extract &amp; add</button>
          </form>
        </section>

        <div style="display:flex;justify-content:flex-end;margin-bottom:12px">
          <button type="button" class="btn btn-secondary btn-sm" data-export-samples>${icon("download", 14)} Export dataset CSV</button>
        </div>

        ${sampleItems.length ? `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>URL</th><th>Label</th><th>Source</th><th>Added</th><th class="num">Actions</th></tr></thead>
              <tbody>
                ${sampleItems.map((s) => `
                  <tr>
                    <td class="mono truncate" style="max-width:420px">${escapeHtml(s.url)}</td>
                    <td><span class="badge ${s.label ? "badge-danger" : "badge-success"}">${s.label ? "Phishing" : "Legitimate"}</span></td>
                    <td class="muted" style="text-transform:capitalize">${escapeHtml(s.source || "manual")}</td>
                    <td class="muted">${escapeHtml(formatDate(s.created_at))}</td>
                    <td class="num"><button type="button" class="btn btn-danger-ghost btn-icon" data-del-sample="${s.id}" aria-label="Delete">${icon("trash", 15)}</button></td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>` : `<div class="card"><div class="empty-state"><div class="empty-icon">${icon("database", 20)}</div><p style="font-weight:600">No verified samples yet</p><p class="muted">Approve user feedback or add a URL above to extract its 48 features.</p></div></div>`}
      `}`;

    root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { activeTab = b.dataset.tab; render(); }));
    root.querySelectorAll("[data-fb-status]").forEach((b) => b.addEventListener("click", () => { fbStatus = b.dataset.fbStatus; render(); }));
    root.querySelectorAll("[data-review]").forEach((b) => {
      b.addEventListener("click", async () => {
        await reviewFeedback(b.dataset.review, b.dataset.val);
        toast(`Feedback ${b.dataset.val}.`, "success");
        onBadgeChange?.();
        render();
      });
    });

    $("[data-sample-form]", root)?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const url = fd.get("url");
      const label = fd.get("label") === "phishing" ? 1 : 0;
      const res = await chrome.runtime.sendMessage({ type: "extract_sample", url });
      if (!res?.ok) return toast(res?.error || "Failed to extract features.", "error");
      await addVerifiedSample({ url: res.url, domain: res.domain, label, source: "manual", features: res.features });
      toast("Verified sample saved with 48 features.", "success");
      render();
    });

    $("[data-export-samples]", root)?.addEventListener("click", () => {
      if (!sampleItems.length) return toast("No samples to export.", "error");
      downloadVerifiedSamplesCsv(sampleItems);
      toast("Exported verified samples CSV.", "success");
    });

    root.querySelectorAll("[data-del-sample]").forEach((b) => {
      b.addEventListener("click", async () => {
        await deleteSample(b.dataset.delSample);
        toast("Sample removed.", "success");
        render();
      });
    });
  }

  await render();
}
