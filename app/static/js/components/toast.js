import { escapeHtml, hasGsap, icon } from "../utils.js";

const KINDS = {
  success: { icon: "check-circle", cls: "text-success" },
  error: { icon: "alert", cls: "text-danger" },
  info: { icon: "info", cls: "text-primary" },
};

// Spring-in / fade-out toast (Framer Motion-style enter/exit, built with GSAP).
export function toast(message, kind = "info", { title, duration = 4200 } = {}) {
  const region = document.getElementById("toasts");
  if (!region) return;
  const k = KINDS[kind] || KINDS.info;
  const el = document.createElement("div");
  el.className = "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-line bg-surface/95 p-3.5 pr-2.5 shadow-lift backdrop-blur";
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `
    <span class="${k.cls} mt-0.5">${icon(k.icon, "h-[18px] w-[18px]")}</span>
    <div class="min-w-0 flex-1 text-sm">
      ${title ? `<p class="font-semibold text-ink">${escapeHtml(title)}</p>` : ""}
      <p class="${title ? "text-muted" : "text-ink"}">${escapeHtml(message)}</p>
    </div>
    <button type="button" class="btn btn-ghost btn-icon h-7 w-7" aria-label="Dismiss">${icon("x", "h-4 w-4")}</button>`;
  region.appendChild(el);

  const remove = () => {
    if (!el.isConnected) return;
    if (hasGsap()) {
      window.gsap.to(el, { opacity: 0, y: 8, scale: 0.96, duration: 0.22, ease: "power2.in", onComplete: () => el.remove() });
    } else {
      el.remove();
    }
  };
  el.querySelector("button").addEventListener("click", remove);
  if (hasGsap()) window.gsap.from(el, { opacity: 0, y: 24, scale: 0.94, duration: 0.55, ease: "back.out(1.6)" });
  const timer = setTimeout(remove, duration);
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", () => setTimeout(remove, 1500));
}
