import { getSettings, saveSettings } from "./lib/settings.js";
import { listFeedback, listNotifications, markNotificationsRead } from "./lib/store.js";
import { $, applyTheme, escapeHtml, timeAgo } from "./ui/components.js";
import { icon } from "./ui/icons.js";
import { renderAdversarial } from "./ui/views/adversarial.js";
import { renderBatch } from "./ui/views/batch.js";
import { renderDashboard } from "./ui/views/dashboard.js";
import { renderFeedbackAndSamples } from "./ui/views/feedback.js";
import { renderHistory } from "./ui/views/history.js";
import { renderReputation } from "./ui/views/reputation.js";
import { renderResearch } from "./ui/views/research.js";
import { renderScanPage } from "./ui/views/scan.js";
import { renderSettings } from "./ui/views/settings.js";

const isPanel = new URLSearchParams(location.search).get("panel") === "1";
if (isPanel) {
  document.body.classList.add("panel-mode");
  $("[data-open-full]").hidden = false;
}

const NAV_GROUPS = [
  {
    label: "Protect",
    items: [
      { id: "dashboard", label: "Dashboard", ico: "grid" },
      { id: "scan", label: "Scan URL", ico: "scan" },
      { id: "history", label: "History", ico: "history" },
      { id: "batch", label: "Batch scan", ico: "layers" },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { id: "reputation", label: "Reputation lists", ico: "ban" },
      { id: "feedback", label: "Feedback & samples", ico: "message" },
      { id: "adversarial", label: "Adversarial tests", ico: "target" },
      { id: "research", label: "Models & research", ico: "brain" },
    ],
  },
  {
    label: "System",
    items: [
      { id: "settings", label: "Settings & sync", ico: "settings" },
    ],
  },
];

function parseRoute() {
  const hash = (location.hash || "#dashboard").replace(/^#/, "");
  const [pathPart, queryPart] = hash.split("?");
  const [route, paramId] = pathPart.split("/");
  return {
    route: route || "dashboard",
    paramId: paramId || null,
    query: new URLSearchParams(queryPart || ""),
  };
}

function navigate(target) {
  location.hash = target.startsWith("#") ? target : `#${target}`;
}

async function renderNav(currentRoute) {
  const pending = (await listFeedback("pending")).length;
  const html = NAV_GROUPS.map((g) => `
    <p class="nav-section">${g.label}</p>
    ${g.items.map((item) => `
      <a href="#${item.id}" class="nav-link" ${currentRoute === item.id || (currentRoute === "samples" && item.id === "feedback") ? 'aria-current="page"' : ""}>
        ${icon(item.ico, 17)}
        <span>${item.label}</span>
        ${item.id === "feedback" && pending ? `<span class="count-pill">${pending}</span>` : ""}
      </a>`).join("")}
  `).join("");
  $("[data-nav]").innerHTML = html;
  $("[data-nav-drawer]").innerHTML = html;
}

async function updateStatusBox() {
  const s = await getSettings();
  const modeLabel = s.engineMode === "server" ? "Server-first" : s.engineMode === "hybrid" ? "Hybrid sync" : "In-browser ML";
  $("[data-status-sub]").textContent = `v2.20261007 · ${modeLabel}`;
}

async function updateThemeButton() {
  const s = await getSettings();
  applyTheme(s.theme);
  const isDark = document.documentElement.dataset.theme === "dark";
  $("[data-theme-toggle]").innerHTML = icon(isDark ? "sun" : "moon", 18);
}

async function refreshNotifications() {
  const { items, unread } = await listNotifications(15);
  $("[data-notif-dot]").hidden = unread === 0;
  const list = $("[data-notif-list]");
  list.innerHTML = items.length
    ? items.map((n) => `
      <a href="${escapeHtml(n.route || "#dashboard")}" style="display:block;padding:8px 10px;border-radius:10px;${n.read_at ? "" : "background:rgb(var(--primary-soft)/0.4)"}">
        <p style="font-size:13px;font-weight:600">${escapeHtml(n.title)}</p>
        <p class="muted" style="font-size:12px">${escapeHtml(n.body)}</p>
        <p class="muted" style="font-size:11px;margin-top:2px">${escapeHtml(timeAgo(n.created_at))}</p>
      </a>`).join("")
    : `<p class="muted" style="padding:18px;text-align:center;font-size:13px">No notifications yet.</p>`;
}

async function renderRoute() {
  const { route, paramId, query } = parseRoute();
  await renderNav(route);
  const root = $("#view-root");
  const drawer = $("[data-drawer]");
  drawer.hidden = true;

  const ctx = {
    paramId,
    query,
    navigate,
    onBadgeChange: () => renderNav(route),
    onThemeChange: () => updateThemeButton(),
    onSettingsChange: () => updateStatusBox(),
  };

  if (route === "dashboard") return renderDashboard(root, ctx);
  if (route === "scan") return renderScanPage(root, ctx);
  if (route === "history") return renderHistory(root, ctx);
  if (route === "batch") return renderBatch(root, ctx);
  if (route === "reputation") return renderReputation(root, ctx);
  if (route === "feedback") return renderFeedbackAndSamples(root, { ...ctx, tab: "feedback" });
  if (route === "samples") return renderFeedbackAndSamples(root, { ...ctx, tab: "samples" });
  if (route === "adversarial") return renderAdversarial(root, ctx);
  if (route === "research" || route === "models") return renderResearch(root, ctx);
  if (route === "settings") return renderSettings(root, ctx);
  return renderDashboard(root, ctx);
}

// Shell Interactions
$("[data-drawer-open]").addEventListener("click", () => { $("[data-drawer]").hidden = false; });
$("[data-drawer-close]").addEventListener("click", () => { $("[data-drawer]").hidden = true; });
$("[data-drawer]").addEventListener("click", (e) => {
  if (e.target === $("[data-drawer]") || e.target.closest(".nav-link")) $("[data-drawer]").hidden = true;
});

$("[data-quick-form]").addEventListener("submit", (e) => {
  e.preventDefault();
  const val = $("[data-quick-input]").value.trim();
  if (!val) return;
  $("[data-quick-input]").value = "";
  navigate(`scan?url=${encodeURIComponent(val)}`);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) {
    e.preventDefault();
    $("[data-quick-input]").focus();
  }
});

$("[data-theme-toggle]").addEventListener("click", async () => {
  const isDark = document.documentElement.dataset.theme === "dark";
  const next = isDark ? "light" : "dark";
  await saveSettings({ theme: next });
  await updateThemeButton();
});

const notifMenu = $("[data-notif-menu]");
$("[data-notif-btn]").addEventListener("click", async () => {
  notifMenu.hidden = !notifMenu.hidden;
  if (!notifMenu.hidden) await refreshNotifications();
});
$("[data-mark-read]").addEventListener("click", async () => {
  await markNotificationsRead();
  await refreshNotifications();
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".dropdown-wrap")) notifMenu.hidden = true;
});

window.addEventListener("hashchange", renderRoute);

(async () => {
  await updateThemeButton();
  await updateStatusBox();
  await refreshNotifications();
  await renderRoute();
})();
