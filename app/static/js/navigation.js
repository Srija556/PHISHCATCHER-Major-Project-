import { get, post } from "./api.js";
import { $, $$, escapeHtml, hasGsap, timeAgo } from "./utils.js";

export function initThemeToggle() {
  $$("[data-theme-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("pc-theme", next); } catch { /* storage unavailable */ }
      document.dispatchEvent(new CustomEvent("themechange", { detail: next }));
    }),
  );
}

/** Navbar gains a surface + hairline once the page scrolls. */
export function initNavbar() {
  const nav = $("[data-navbar]");
  if (!nav) return;
  const update = () => {
    const scrolled = window.scrollY > 12;
    nav.classList.toggle("bg-bg/75", scrolled);
    nav.classList.toggle("backdrop-blur-xl", scrolled);
    nav.classList.toggle("border-b", scrolled);
    nav.classList.toggle("border-line", scrolled);
  };
  update();
  window.addEventListener("scroll", update, { passive: true });

  // Hover pill that glides between top links.
  const group = $("[data-hover-nav]");
  const pill = $("[data-hover-pill]");
  if (group && pill) {
    group.style.position = "relative";
    $$(".top-link", group).forEach((link) => {
      link.addEventListener("mouseenter", () => {
        pill.style.width = `${link.offsetWidth}px`;
        pill.style.transform = `translateX(${link.offsetLeft}px)`;
        pill.style.opacity = "1";
      });
    });
    group.addEventListener("mouseleave", () => (pill.style.opacity = "0"));
  }
}

function overlayController(root, panelSel, itemsSel, openBtns, closeSel) {
  if (!root) return;
  const panel = panelSel ? $(panelSel, root) : null;
  const open = () => {
    root.classList.remove("hidden");
    openBtns.forEach((b) => b.setAttribute("aria-expanded", "true"));
    window.__lenis?.stop();
    if (hasGsap()) {
      window.gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: 0.25 });
      if (panel) window.gsap.fromTo(panel, { x: -40 }, { x: 0, duration: 0.5, ease: "expo.out" });
      if (itemsSel) window.gsap.fromTo($$(itemsSel, root), { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, stagger: 0.05, ease: "expo.out", delay: 0.05 });
    }
    ($("a, button", panel || root))?.focus();
  };
  const close = () => {
    openBtns.forEach((b) => b.setAttribute("aria-expanded", "false"));
    const done = () => { root.classList.add("hidden"); window.__lenis?.start(); openBtns[0]?.focus(); };
    if (hasGsap()) window.gsap.to(root, { opacity: 0, duration: 0.2, onComplete: done });
    else done();
  };
  openBtns.forEach((b) => b.addEventListener("click", open));
  $$(closeSel, root).forEach((b) => b.addEventListener("click", close));
  if (itemsSel) $$(itemsSel, root).forEach((a) => a.tagName === "A" && a.addEventListener("click", close));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !root.classList.contains("hidden")) close(); });
}

export function initMenus() {
  overlayController($("[data-mobile-menu]"), null, "[data-menu-item]", $$("[data-menu-open]"), "[data-menu-close]");
  overlayController($("[data-drawer]"), "[data-drawer-panel]", null, $$("[data-drawer-open]"), "[data-drawer-close]");
}

/** Dropdowns: click to toggle, outside click / Escape to close, scale-in animation. */
export function initDropdowns() {
  const all = $$("[data-dropdown]");
  const closeAll = (except) => all.forEach((d) => {
    if (d === except) return;
    $("[data-dropdown-menu]", d)?.classList.add("hidden");
    $("[data-dropdown-trigger]", d)?.setAttribute("aria-expanded", "false");
  });
  all.forEach((dd) => {
    const trigger = $("[data-dropdown-trigger]", dd);
    const menu = $("[data-dropdown-menu]", dd);
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const opening = menu.classList.contains("hidden");
      closeAll(dd);
      menu.classList.toggle("hidden", !opening);
      trigger.setAttribute("aria-expanded", String(opening));
      if (opening) {
        if (hasGsap()) window.gsap.fromTo(menu, { opacity: 0, scale: 0.96, y: -6 }, { opacity: 1, scale: 1, y: 0, duration: 0.3, ease: "back.out(1.7)" });
        dd.dispatchEvent(new CustomEvent("dropdownopen"));
      }
    });
    menu.addEventListener("click", (e) => e.stopPropagation());
  });
  document.addEventListener("click", () => closeAll());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); });
}

/** Notification bell: lazy-load on open, mark all read. */
export function initNotifications() {
  const bell = $("[data-notifications]");
  if (!bell) return;
  const dd = bell.closest("[data-dropdown]");
  const list = $("[data-notification-list]", dd);
  const dot = $("[data-unread-dot]", dd);
  const KIND_DOT = { success: "bg-success", error: "bg-danger", info: "bg-primary" };

  const load = async () => {
    try {
      const data = await get("/api/notifications");
      dot.classList.toggle("hidden", !data.unread);
      if (!data.items.length) {
        list.innerHTML = `<div class="empty-state py-8"><p class="text-sm font-medium">You're all caught up</p><p class="text-xs text-muted">Model updates and review results appear here.</p></div>`;
        return;
      }
      list.innerHTML = data.items.map((n) => `
        <a href="${escapeHtml(n.link || "#")}" class="flex gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-2">
          <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-line-strong" : KIND_DOT[n.kind] || "bg-primary"}"></span>
          <span class="min-w-0">
            <span class="block text-sm font-medium text-ink">${escapeHtml(n.title)}</span>
            ${n.body ? `<span class="block truncate text-xs text-muted">${escapeHtml(n.body)}</span>` : ""}
            <span class="block text-2xs text-muted">${timeAgo(n.created_at)}</span>
          </span>
        </a>`).join("");
    } catch (err) {
      list.innerHTML = `<p class="px-3 py-6 text-center text-sm text-danger">${escapeHtml(err.message)}</p>`;
    }
  };
  dd.addEventListener("dropdownopen", load);
  $("[data-mark-read]", dd)?.addEventListener("click", async () => {
    await post("/api/notifications/read", {});
    dot.classList.add("hidden");
    load();
  });
}

/** Press "/" to focus the quick-scan box. */
export function initShortcuts() {
  const input = $("[data-quick-scan]");
  if (!input) return;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    e.preventDefault();
    input.focus();
  });
}
