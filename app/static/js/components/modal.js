import { escapeHtml, hasGsap } from "../utils.js";

let openCount = 0;

/**
 * Accessible modal with focus trap, Escape to close and spring transitions.
 * Returns { root, panel, close }. `onClose` runs after the exit animation.
 */
export function openModal({ title, body, actions = "", size = "max-w-lg", onClose } = {}) {
  const previouslyFocused = document.activeElement;
  const root = document.createElement("div");
  root.className = "modal-backdrop";
  const titleId = "modal-title-" + Math.random().toString(36).slice(2, 8);
  root.innerHTML = `
    <div class="modal-panel ${size}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
        <h2 id="${titleId}" class="text-base font-semibold">${escapeHtml(title)}</h2>
        <button type="button" class="btn btn-ghost btn-icon -mr-2 h-8 w-8" data-modal-close aria-label="Close">
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="px-5 py-5 sm:px-6" data-modal-body></div>
      ${actions ? `<div class="flex flex-col-reverse gap-2 border-t border-line px-5 py-4 sm:flex-row sm:justify-end sm:px-6" data-modal-actions>${actions}</div>` : ""}
    </div>`;
  const panel = root.querySelector(".modal-panel");
  const bodyEl = root.querySelector("[data-modal-body]");
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  document.body.appendChild(root);
  openCount += 1;
  window.__lenis?.stop();

  const focusables = () => Array.from(panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'));
  const onKey = (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Tab") {
      const items = focusables();
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener("keydown", onKey);
  root.addEventListener("mousedown", (e) => { if (e.target === root) close(); });
  root.querySelectorAll("[data-modal-close]").forEach((b) => b.addEventListener("click", () => close()));

  if (hasGsap()) {
    window.gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: 0.2 });
    window.gsap.fromTo(panel, { opacity: 0, y: 28, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: "back.out(1.4)" });
  }
  requestAnimationFrame(() => (panel.querySelector("[autofocus]") || focusables()[1] || focusables()[0])?.focus());

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    const finish = () => {
      root.remove();
      openCount -= 1;
      if (!openCount) window.__lenis?.start();
      previouslyFocused?.focus?.();
      onClose?.();
    };
    if (hasGsap()) {
      window.gsap.to(panel, { opacity: 0, y: 16, scale: 0.98, duration: 0.18, ease: "power2.in" });
      window.gsap.to(root, { opacity: 0, duration: 0.2, delay: 0.05, onComplete: finish });
    } else finish();
  }
  return { root, panel, body: bodyEl, close };
}

/** Promise-based confirmation dialog. Resolves true when confirmed. */
export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const modal = openModal({
      title,
      body: `<p class="text-sm text-ink-2">${escapeHtml(message)}</p>`,
      actions: `<button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
                <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-confirm autofocus>${escapeHtml(confirmLabel)}</button>`,
      size: "max-w-md",
      onClose: () => resolve(result),
    });
    modal.root.querySelector("[data-confirm]").addEventListener("click", () => { result = true; modal.close(); });
  });
}
