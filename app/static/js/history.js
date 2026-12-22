import { del, get } from "./api.js";
import { confirmDialog } from "./components/modal.js";
import { toast } from "./components/toast.js";
import { $, $$, debounce, escapeHtml, hasGsap, icon, riskBadge, timeAgo } from "./utils.js";

const form = $("[data-filters]");
const rows = $("[data-rows]");
const cards = $("[data-cards]");
const stateEl = $("[data-state]");
const pagination = $("[data-pagination]");
const results = $("[data-results]");
const exportBtn = $("[data-export]");
let page = 1;
let controller;

function params() {
  const data = new FormData(form);
  const p = new URLSearchParams();
  for (const [k, v] of data.entries()) if (v) p.append(k, v);
  return p;
}

function restoreFromUrl() {
  const p = new URLSearchParams(location.search);
  page = parseInt(p.get("page") || "1", 10) || 1;
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") el.checked = p.getAll(el.name).includes(el.value);
    else if (p.has(el.name)) el.value = p.get(el.name);
  }
}

function skeleton() {
  rows.innerHTML = Array.from({ length: 6 }, () => `<tr>${'<td><div class="skeleton h-5"></div></td>'.repeat(6)}</tr>`).join("");
  cards.innerHTML = Array.from({ length: 4 }, () => `<li class="skeleton h-20"></li>`).join("");
  stateEl.innerHTML = "";
}

function renderEmpty(filtered) {
  rows.innerHTML = cards.innerHTML = "";
  stateEl.innerHTML = `
    <div class="card"><div class="empty-state">
      <div class="empty-icon">${icon("search", "h-5 w-5")}</div>
      <div><p class="text-sm font-semibold">${filtered ? "No scans match these filters" : "No scans yet"}</p>
      <p class="mt-1 text-sm text-muted">${filtered ? "Try a different search or clear the filters." : "Scans you run appear here."}</p></div>
      ${filtered ? `<button type="button" class="btn btn-secondary btn-sm" data-clear>Clear filters</button>` : `<a class="btn btn-secondary btn-sm" href="/scan">Scan a URL</a>`}
    </div></div>`;
  $("[data-clear]", stateEl)?.addEventListener("click", () => { form.reset(); page = 1; load(); });
}

function renderError(message) {
  rows.innerHTML = cards.innerHTML = "";
  stateEl.innerHTML = `<div class="alert alert-error">${icon("alert")}<div><p class="font-medium">Couldn't load scans</p><p class="text-muted">${escapeHtml(message)}</p>
    <button type="button" class="link mt-1 text-sm" data-retry>Try again</button></div></div>`;
  $("[data-retry]", stateEl).addEventListener("click", load);
}

function renderItems(items) {
  stateEl.innerHTML = "";
  rows.innerHTML = items.map((s) => `
    <tr data-id="${s.id}">
      <td>${riskBadge(s.risk_level)}</td>
      <td class="max-w-[420px]"><a href="/scans/${s.id}" class="block truncate font-mono text-[13px] text-ink hover:text-primary">${escapeHtml(s.url)}</a></td>
      <td class="num font-semibold">${Math.round(s.risk_score)}</td>
      <td class="capitalize text-muted">${escapeHtml(s.source)}</td>
      <td class="whitespace-nowrap text-muted" title="${escapeHtml(new Date(s.created_at).toLocaleString())}">${timeAgo(s.created_at)}</td>
      <td class="text-right"><div class="flex justify-end gap-1">
        <a href="/scans/${s.id}" class="btn btn-ghost btn-icon h-8 w-8" aria-label="Open scan ${s.id}">${icon("arrow-up-right")}</a>
        <button type="button" class="btn btn-danger-ghost btn-icon h-8 w-8" data-delete="${s.id}" aria-label="Delete scan ${s.id}">${icon("trash")}</button>
      </div></td>
    </tr>`).join("");
  cards.innerHTML = items.map((s) => `
    <li data-id="${s.id}" class="card flex items-center gap-3 p-3.5">
      <a href="/scans/${s.id}" class="min-w-0 flex-1">
        <div class="flex items-center gap-2">${riskBadge(s.risk_level)}<span class="text-xs text-muted">${timeAgo(s.created_at)}</span></div>
        <p class="mt-1.5 truncate font-mono text-[13px]">${escapeHtml(s.url)}</p>
      </a>
      <span class="text-lg font-semibold tabular">${Math.round(s.risk_score)}</span>
      <button type="button" class="btn btn-danger-ghost btn-icon h-8 w-8" data-delete="${s.id}" aria-label="Delete scan ${s.id}">${icon("trash")}</button>
    </li>`).join("");
  if (hasGsap()) window.gsap.from([...rows.children, ...cards.children], { opacity: 0, y: 8, duration: 0.4, stagger: 0.025, ease: "expo.out" });
}

function renderPagination(data) {
  pagination.hidden = data.total === 0;
  const start = (data.page - 1) * data.per_page + 1;
  const end = Math.min(data.page * data.per_page, data.total);
  $("[data-summary]").textContent = `Showing ${start}-${end} of ${data.total.toLocaleString()} scans`;
  const pages = [];
  const add = (n) => pages.push(n);
  for (let n = 1; n <= data.pages; n++) {
    if (n === 1 || n === data.pages || Math.abs(n - data.page) <= 1) add(n);
    else if (pages[pages.length - 1] !== "…") add("…");
  }
  $("[data-pages]").innerHTML = `
    <button type="button" class="page-btn" data-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""} aria-label="Previous page">‹</button>
    ${pages.map((n) => (n === "…" ? `<span class="px-1 text-muted">…</span>` : `<button type="button" class="page-btn" data-page="${n}" ${n === data.page ? 'aria-current="page"' : ""}>${n}</button>`)).join("")}
    <button type="button" class="page-btn" data-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""} aria-label="Next page">›</button>`;
}

async function load() {
  controller?.abort();
  controller = new AbortController();
  const p = params();
  p.set("page", page);
  history.replaceState(null, "", `${location.pathname}?${p}`);
  const exportParams = params();
  exportBtn.href = `/scans/export.csv${exportParams.toString() ? `?${exportParams}` : ""}`;
  results.setAttribute("aria-busy", "true");
  skeleton();
  try {
    const data = await get(`/api/scans?${p}`, { signal: controller.signal });
    const filtered = [...params().keys()].some((k) => k !== "sort");
    if (!data.items.length) {
      if (data.total && page > 1) { page = data.pages || 1; return load(); }
      renderEmpty(filtered);
    } else {
      renderItems(data.items);
    }
    renderPagination(data);
  } catch (err) {
    if (err.name !== "AbortError") renderError(err.message);
  } finally {
    results.setAttribute("aria-busy", "false");
  }
}

form.addEventListener("input", debounce((e) => { if (e.target.name === "q") { page = 1; load(); } }, 300));
form.addEventListener("change", (e) => { if (e.target.name !== "q") { page = 1; load(); } });
form.addEventListener("submit", (e) => e.preventDefault());
form.addEventListener("reset", () => setTimeout(() => { page = 1; load(); }));

$("[data-pages]").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-page]");
  if (!btn || btn.disabled) return;
  page = parseInt(btn.dataset.page, 10);
  load();
  results.scrollIntoView({ block: "start", behavior: "smooth" });
});

results.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-delete]");
  if (!btn) return;
  const ok = await confirmDialog({ title: "Delete scan?", message: "This scan and any feedback on it will be permanently removed.", confirmLabel: "Delete", danger: true });
  if (!ok) return;
  try {
    await del(`/api/scans/${btn.dataset.delete}`);
    $$(`[data-id="${btn.dataset.delete}"]`).forEach((el) => {
      if (hasGsap()) window.gsap.to(el, { opacity: 0, x: -12, duration: 0.25, onComplete: () => el.remove() });
      else el.remove();
    });
    toast("Scan deleted.", "success");
    setTimeout(load, 300);
  } catch (err) {
    toast(err.message, "error");
  }
});

restoreFromUrl();
load();
