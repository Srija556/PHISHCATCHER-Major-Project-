import { downloadScansCsv } from "../../lib/reports.js";
import { LEVEL_LABEL } from "../../lib/settings.js";
import { deleteScan, queryScans } from "../../lib/store.js";
import { $, confirmDialog, escapeHtml, riskBadge, timeAgo, toast } from "../components.js";
import { icon } from "../icons.js";

export async function renderHistory(root, { query }) {
  let state = {
    q: query.get("q") || "",
    levels: query.getAll("level"),
    source: query.get("source") || "",
    sort: query.get("sort") || "newest",
    from: query.get("from") || "",
    to: query.get("to") || "",
    page: Math.max(1, parseInt(query.get("page") || "1", 10) || 1),
  };

  root.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Scan history</h1><p class="page-sub">Search, filter, and export every scan from browsing, manual checks, and batches.</p></div>
      <button type="button" class="btn btn-secondary" data-export>${icon("download", 16)} Export CSV</button>
    </div>

    <section class="card card-pad" style="margin-bottom:14px">
      <form data-filters style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <div style="flex:1;min-width:200px;position:relative">
          <input name="q" type="search" class="input" value="${escapeHtml(state.q)}" placeholder="Search URL or domain…" style="padding-left:34px">
          <span class="muted" style="position:absolute;left:10px;top:50%;transform:translateY(-50%)">${icon("search", 15)}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${["safe", "suspicious", "high", "critical"].map((lvl) => `
            <label style="cursor:pointer;display:inline-flex;align-items:center;gap:4px">
              <input type="checkbox" name="level" value="${lvl}" ${state.levels.includes(lvl) ? "checked" : ""}>
              ${riskBadge(lvl)}
            </label>`).join("")}
        </div>
        <select name="source" class="select" style="width:130px">
          <option value="">All sources</option>
          <option value="extension" ${state.source === "extension" ? "selected" : ""}>Extension</option>
          <option value="manual" ${state.source === "manual" ? "selected" : ""}>Manual</option>
          <option value="batch" ${state.source === "batch" ? "selected" : ""}>Batch</option>
        </select>
        <select name="sort" class="select" style="width:140px">
          <option value="newest" ${state.sort === "newest" ? "selected" : ""}>Newest first</option>
          <option value="oldest" ${state.sort === "oldest" ? "selected" : ""}>Oldest first</option>
          <option value="risk" ${state.sort === "risk" ? "selected" : ""}>Highest risk</option>
          <option value="safest" ${state.sort === "safest" ? "selected" : ""}>Lowest risk</option>
        </select>
        <input name="from" type="date" class="input" value="${escapeHtml(state.from)}" style="width:145px" aria-label="From date">
        <input name="to" type="date" class="input" value="${escapeHtml(state.to)}" style="width:145px" aria-label="To date">
        <button type="button" class="btn btn-ghost btn-sm" data-clear>Clear</button>
      </form>
    </section>

    <div data-table-slot></div>`;

  const form = $("[data-filters]", root);
  const slot = $("[data-table-slot]", root);
  let lastFiltered = [];

  async function refresh() {
    const data = await queryScans({ ...state, perPage: 15 });
    lastFiltered = data.allFiltered;
    if (!data.items.length) {
      slot.innerHTML = `<div class="card"><div class="empty-state">
        <div class="empty-icon">${icon("search", 20)}</div>
        <p style="font-weight:600">${data.total === 0 ? "No matching scans" : "Empty page"}</p>
        <p class="muted">Adjust filters or scan a website to see results here.</p>
      </div></div>`;
      return;
    }

    slot.innerHTML = `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Risk</th><th>URL</th><th class="num">Score</th><th>Source</th><th>Scanned</th><th class="num">Actions</th></tr></thead>
          <tbody>
            ${data.items.map((s) => `
              <tr>
                <td>${riskBadge(s.risk_level)}</td>
                <td style="max-width:400px"><a href="#scan/${s.id}" class="mono truncate" style="display:block;font-size:13px">${escapeHtml(s.url)}</a></td>
                <td class="num" style="font-weight:600">${Math.round(s.risk_score)}</td>
                <td class="muted" style="text-transform:capitalize">${escapeHtml(s.source)}</td>
                <td class="muted" style="white-space:nowrap">${escapeHtml(timeAgo(s.created_at))}</td>
                <td class="num" style="white-space:nowrap">
                  <a href="#scan/${s.id}" class="btn btn-ghost btn-icon" aria-label="View scan">${icon("arrow-up-right", 15)}</a>
                  <button type="button" class="btn btn-danger-ghost btn-icon" data-del="${s.id}" aria-label="Delete scan">${icon("trash", 15)}</button>
                </td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;flex-wrap:wrap;gap:10px">
        <p class="muted" style="font-size:13px">Showing ${(data.page - 1) * data.per_page + 1}-${Math.min(data.page * data.per_page, data.total)} of ${data.total} scans</p>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn btn-secondary btn-sm" data-prev ${data.page <= 1 ? "disabled" : ""}>Prev</button>
          <span class="btn btn-ghost btn-sm" style="pointer-events:none">Page ${data.page} / ${data.pages}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-next ${data.page >= data.pages ? "disabled" : ""}>Next</button>
        </div>
      </div>`;

    slot.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!(await confirmDialog({ title: "Delete scan?", message: "This removes the scan permanently.", confirmLabel: "Delete", danger: true }))) return;
        await deleteScan(btn.dataset.del);
        toast("Scan deleted.", "success");
        refresh();
      });
    });
    $("[data-prev]", slot)?.addEventListener("click", () => { state.page--; refresh(); });
    $("[data-next]", slot)?.addEventListener("click", () => { state.page++; refresh(); });
  }

  let debounceTimer;
  form.addEventListener("input", () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const fd = new FormData(form);
      state = {
        q: fd.get("q") || "",
        levels: fd.getAll("level"),
        source: fd.get("source") || "",
        sort: fd.get("sort") || "newest",
        from: fd.get("from") || "",
        to: fd.get("to") || "",
        page: 1,
      };
      refresh();
    }, 180);
  });

  $("[data-clear]", form).addEventListener("click", () => {
    form.reset();
    state = { q: "", levels: [], source: "", sort: "newest", from: "", to: "", page: 1 };
    refresh();
  });

  $("[data-export]", root).addEventListener("click", () => {
    if (!lastFiltered.length) return toast("No scans to export.", "error");
    downloadScansCsv(lastFiltered);
    toast(`Exported ${lastFiltered.length} scans to CSV.`, "success");
  });

  await refresh();
}
