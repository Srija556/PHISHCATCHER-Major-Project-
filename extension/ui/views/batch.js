import { LEGITIMATE_EXAMPLES, PHISHING_EXAMPLES } from "../../lib/examples.js";
import { getBatch, listBatches } from "../../lib/store.js";
import { normalizeUrl } from "../../lib/urls.js";
import { $, escapeHtml, formatDate, riskBadge, toast } from "../components.js";
import { icon } from "../icons.js";

function parseLinesToUrls(text, maxUrls = 50) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const urls = [];
  let rejected = 0;
  for (let i = 0; i < lines.length; i++) {
    let raw = lines[i];
    if (i === 0 && /^url(,|$)/i.test(raw)) continue;
    if (raw.includes(",")) raw = raw.split(",")[0].replace(/^"|"$/g, "").trim();
    try {
      urls.push(normalizeUrl(raw));
    } catch {
      rejected++;
    }
  }
  return { urls: [...new Set(urls)].slice(0, maxUrls), rejected };
}

export async function renderBatch(root, { paramId }) {
  if (paramId) {
    const detail = await getBatch(paramId);
    if (!detail) {
      root.innerHTML = `<div class="card"><div class="empty-state"><p style="font-weight:600">Batch not found</p><a href="#batch" class="btn btn-secondary btn-sm">Back to batches</a></div></div>`;
      return;
    }
    const { job, scans } = detail;
    root.innerHTML = `
      <div class="page-header">
        <div>
          <p class="muted" style="font-size:12px;margin-bottom:4px"><a href="#batch" class="text-primary">Batch scan</a> / #${job.id}</p>
          <h1 class="page-title">${escapeHtml(job.filename)}</h1>
          <p class="page-sub">${job.completed}/${job.total} completed · ${job.failed || 0} failed · ${escapeHtml(formatDate(job.created_at))}</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Risk</th><th>URL</th><th class="num">Score</th><th class="num">Confidence</th><th class="num">Details</th></tr></thead>
          <tbody>
            ${scans.map((s) => `
              <tr>
                <td>${riskBadge(s.risk_level)}</td>
                <td class="mono truncate" style="max-width:460px">${escapeHtml(s.url)}</td>
                <td class="num" style="font-weight:600">${Math.round(s.risk_score)}</td>
                <td class="num">${(s.confidence * 100).toFixed(1)}%</td>
                <td class="num"><a href="#scan/${s.id}" class="btn btn-ghost btn-sm">Inspect</a></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>`;
    return;
  }

  const jobs = await listBatches(15);

  root.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Batch scan</h1><p class="page-sub">Upload a .txt or .csv file (or paste URLs below) up to 50 URLs to score them in sequence.</p></div>
    </div>

    <div class="grid-split">
      <section class="card card-pad">
        <form data-batch-form style="display:flex;flex-direction:column;gap:14px">
          <label for="batch-file" class="dropzone" data-dropzone>
            ${icon("upload", 24)}
            <span style="font-weight:600">Drop a .txt or .csv file here, or click to browse</span>
            <span class="muted" style="font-size:12px">One URL per line (or first CSV column) · max 50 URLs</span>
            <span class="badge badge-primary" data-filename hidden></span>
          </label>
          <input id="batch-file" type="file" accept=".txt,.csv,text/plain,text/csv" hidden>
          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <label for="batch-paste" class="label">Or paste URLs directly</label>
              <button type="button" class="btn btn-ghost btn-sm" data-load-samples>Load sample URLs</button>
            </div>
            <textarea id="batch-paste" class="textarea mono" placeholder="https://example.com&#10;http://suspicious-login-verify.test/webscr"></textarea>
          </div>
          <button type="submit" class="btn btn-primary" data-submit>${icon("play", 15)} Start batch scan</button>
        </form>

        <div data-progress hidden style="margin-top:16px;padding:14px;border:1px solid rgb(var(--line));border-radius:14px">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:8px">
            <span style="font-weight:600" data-prog-label>Running…</span>
            <span class="muted tabular" data-prog-count>0/0</span>
          </div>
          <div class="progress-track"><div class="progress-fill" data-prog-fill style="width:0%"></div></div>
          <a href="#" class="btn btn-secondary btn-sm" data-prog-link hidden style="margin-top:12px">View results ${icon("arrow-right", 14)}</a>
        </div>
      </section>

      <section class="card" style="overflow:hidden">
        <h2 class="panel-title" style="padding:18px 20px 12px">Recent batches</h2>
        ${jobs.length ? `<ul style="list-style:none;margin:0;padding:0;border-top:1px solid rgb(var(--line))">
          ${jobs.map((j) => `
            <li style="border-bottom:1px solid rgb(var(--line) / 0.6)">
              <a href="#batch/${j.id}" style="display:flex;align-items:center;gap:12px;padding:12px 20px">
                <span class="muted">${icon("file", 18)}</span>
                <span style="flex:1;min-width:0">
                  <span class="truncate" style="display:block;font-weight:500">${escapeHtml(j.filename)}</span>
                  <span class="muted" style="font-size:12px">${j.completed}/${j.total} scanned · ${escapeHtml(formatDate(j.created_at))}</span>
                </span>
                <span class="badge ${j.status === "completed" ? "badge-success" : "badge-primary"}">${escapeHtml(j.status)}</span>
              </a>
            </li>`).join("")}
        </ul>` : `<div class="empty-state"><div class="empty-icon">${icon("layers", 20)}</div><p class="muted">No batches run yet.</p></div>`}
      </section>
    </div>`;

  const fileInput = $("#batch-file", root);
  const dropzone = $("[data-dropzone]", root);
  const nameEl = $("[data-filename]", root);
  const pasteEl = $("#batch-paste", root);
  const submitBtn = $("[data-submit]", root);
  let loadedText = "";
  let loadedName = "pasted-urls.txt";

  const onFile = async (file) => {
    if (!file) return;
    loadedName = file.name;
    loadedText = await file.text();
    nameEl.textContent = file.name;
    nameEl.hidden = false;
  };

  fileInput.addEventListener("change", () => onFile(fileInput.files[0]));
  ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.dataset.drag = "true"; }));
  ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.dataset.drag = "false"; }));
  dropzone.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]); });

  $("[data-load-samples]", root).addEventListener("click", () => {
    pasteEl.value = [...LEGITIMATE_EXAMPLES, ...PHISHING_EXAMPLES].map((e) => e.url).join("\n");
  });

  $("[data-batch-form]", root).addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = pasteEl.value.trim() ? pasteEl.value : loadedText;
    const filename = pasteEl.value.trim() ? "pasted-urls.txt" : loadedName;
    const { urls, rejected } = parseLinesToUrls(raw);
    if (!urls.length) return toast("Provide at least one valid http(s) URL.", "error");
    if (rejected) toast(`Skipped ${rejected} invalid line(s).`, "info");

    submitBtn.disabled = true;
    const progBox = $("[data-progress]", root);
    const progLabel = $("[data-prog-label]", root);
    const progCount = $("[data-prog-count]", root);
    const progFill = $("[data-prog-fill]", root);
    const progLink = $("[data-prog-link]", root);
    progBox.hidden = false;
    progLink.hidden = true;

    const startRes = await chrome.runtime.sendMessage({ type: "batch_start", filename, urls });
    if (!startRes?.ok) {
      submitBtn.disabled = false;
      return toast(startRes?.error || "Batch failed to start.", "error");
    }

    const jobId = startRes.job.id;
    const poll = setInterval(async () => {
      const detail = await getBatch(jobId);
      if (!detail) return;
      const { job } = detail;
      const done = (job.completed || 0) + (job.failed || 0);
      const pct = job.total ? Math.round((done / job.total) * 100) : 0;
      progCount.textContent = `${done}/${job.total}${job.failed ? ` · ${job.failed} failed` : ""}`;
      progFill.style.width = `${pct}%`;
      if (job.status === "completed") {
        clearInterval(poll);
        progLabel.textContent = "Batch complete";
        progLink.href = `#batch/${job.id}`;
        progLink.hidden = false;
        submitBtn.disabled = false;
        toast(`Scanned ${job.completed} URLs.`, "success");
      }
    }, 500);
  });
}
