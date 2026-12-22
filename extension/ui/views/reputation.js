import { deleteReputationEntry, listReputation, saveReputationEntry } from "../../lib/store.js";
import { normalizeDomain } from "../../lib/urls.js";
import { $, escapeHtml, formatDate, toast } from "../components.js";
import { icon } from "../icons.js";

export async function renderReputation(root) {
  const renderList = async () => {
    const items = await listReputation();
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Reputation lists</h1><p class="page-sub">Blocklisted domains are always rated Critical; allowlisted domains are capped at Safe. Entries also match subdomains.</p></div>
      </div>

      <section class="card card-pad" style="margin-bottom:16px">
        <form data-rep-form style="display:grid;grid-template-columns:1.2fr 150px 1.2fr auto;gap:12px;align-items:end">
          <div class="field"><label class="label" for="r-dom">Domain</label><input id="r-dom" name="domain" type="text" class="input mono" placeholder="example.com" required></div>
          <div class="field"><label class="label" for="r-type">List</label><select id="r-type" name="list_type" class="select"><option value="block">Blocklist</option><option value="allow">Allowlist</option></select></div>
          <div class="field"><label class="label" for="r-reason">Reason (optional)</label><input id="r-reason" name="reason" type="text" class="input" placeholder="e.g. Verified official bank domain"></div>
          <button type="submit" class="btn btn-primary">Add domain</button>
        </form>
      </section>

      ${items.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Domain</th><th>List</th><th>Reason</th><th>Added</th><th class="num">Actions</th></tr></thead>
          <tbody>
            ${items.map((e) => `
              <tr>
                <td class="mono" style="font-weight:500">${escapeHtml(e.domain)}</td>
                <td><span class="badge ${e.list_type === "block" ? "badge-danger" : "badge-success"}">${e.list_type === "block" ? "Blocklist" : "Allowlist"}</span></td>
                <td class="muted">${escapeHtml(e.reason || "-")}</td>
                <td class="muted">${escapeHtml(formatDate(e.created_at))}</td>
                <td class="num"><button type="button" class="btn btn-danger-ghost btn-icon" data-del="${e.id}" aria-label="Remove">${icon("trash", 15)}</button></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>` : `<div class="card"><div class="empty-state"><div class="empty-icon">${icon("ban", 20)}</div><p style="font-weight:600">Reputation lists are empty</p><p class="muted">Add domains you trust or want blocked immediately.</p></div></div>`}`;

    $("[data-rep-form]", root).addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      try {
        const domain = normalizeDomain(fd.get("domain"));
        await saveReputationEntry({ domain, list_type: fd.get("list_type"), reason: fd.get("reason") || "" });
        toast(`${domain} saved to ${fd.get("list_type")}list.`, "success");
        renderList();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    root.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await deleteReputationEntry(btn.dataset.del);
        toast("Domain removed.", "success");
        renderList();
      });
    });
  };

  await renderList();
}
