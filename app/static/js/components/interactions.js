// Micro-interactions inspired by ReactBits / Framer Motion, implemented with GSAP + vanilla JS.
import { $$, hasGsap, prefersReducedMotion } from "../utils.js";

/** Magnetic buttons: the element is pulled slightly toward the pointer, springs back on leave. */
export function initMagnetic(root = document) {
  if (!hasGsap() || !window.matchMedia("(hover: hover)").matches) return;
  $$("[data-magnetic]", root).forEach((el) => {
    const xTo = window.gsap.quickTo(el, "x", { duration: 0.5, ease: "elastic.out(1, 0.45)" });
    const yTo = window.gsap.quickTo(el, "y", { duration: 0.5, ease: "elastic.out(1, 0.45)" });
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      xTo((e.clientX - (r.left + r.width / 2)) * 0.22);
      yTo((e.clientY - (r.top + r.height / 2)) * 0.3);
    });
    el.addEventListener("pointerleave", () => { xTo(0); yTo(0); });
  });
}

/** Spotlight cards: radial highlight follows the pointer via CSS variables. */
export function initSpotlight(root = document) {
  $$("[data-spotlight]", root).forEach((el) => {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
  });
}

/** Subtle 3D tilt for hero visuals. */
export function initTilt(root = document) {
  if (!hasGsap() || !window.matchMedia("(hover: hover)").matches) return;
  $$("[data-tilt]", root).forEach((el) => {
    const rx = window.gsap.quickTo(el, "rotationX", { duration: 0.6, ease: "power3.out" });
    const ry = window.gsap.quickTo(el, "rotationY", { duration: 0.6, ease: "power3.out" });
    window.gsap.set(el, { transformPerspective: 1100 });
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      ry(((e.clientX - r.left) / r.width - 0.5) * 6);
      rx(-((e.clientY - r.top) / r.height - 0.5) * 6);
    });
    el.addEventListener("pointerleave", () => { rx(0); ry(0); });
  });
}

/** Count-up numbers (ScrollTrigger-driven when available). */
export function initCountUp(root = document) {
  $$("[data-count]", root).forEach((el) => {
    const target = parseFloat(el.dataset.count);
    const decimals = parseInt(el.dataset.decimals || "0", 10);
    const suffix = el.dataset.suffix || "";
    const render = (v) => (el.textContent = v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix);
    if (!hasGsap() || Number.isNaN(target)) return render(target || 0);
    const state = { v: 0 };
    const visibleNow = el.getBoundingClientRect().top < window.innerHeight;
    render(0);
    window.gsap.to(state, {
      v: target, duration: 1.4, ease: "power3.out", onUpdate: () => render(state.v),
      // Never leave a real metric stuck at 0: start as soon as any part is on screen.
      scrollTrigger: window.ScrollTrigger && !visibleNow ? { trigger: el, start: "top bottom", once: true } : undefined,
    });
  });
}

/** "Decrypted text" effect: characters scramble before resolving (used for URLs/verdicts). */
export function decryptText(el, finalText, { duration = 700 } = {}) {
  if (prefersReducedMotion()) { el.textContent = finalText; return; }
  const glyphs = "abcdefghijklmnopqrstuvwxyz0123456789/:.-_%#@";
  const start = performance.now();
  const frame = (now) => {
    const progress = Math.min((now - start) / duration, 1);
    const fixed = Math.floor(finalText.length * progress);
    let out = finalText.slice(0, fixed);
    for (let i = fixed; i < finalText.length; i++) out += finalText[i] === " " ? " " : glyphs[(Math.random() * glyphs.length) | 0];
    el.textContent = out;
    if (progress < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Split headings into words wrapped in masks for a staggered rise-in. */
export function splitWords(el) {
  if (el.dataset.splitDone) return Array.from(el.querySelectorAll(".split-word"));
  const words = [];
  const walk = (node) => {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const frag = document.createDocumentFragment();
        child.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
          const line = document.createElement("span");
          line.className = "split-line";
          const word = document.createElement("span");
          word.className = "split-word";
          word.textContent = part;
          line.appendChild(word);
          frag.appendChild(line);
          words.push(word);
        });
        child.replaceWith(frag);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child);
      }
    });
  };
  walk(el);
  el.dataset.splitDone = "1";
  return words;
}

/** Sliding indicator for segmented tabs (layout-aware transition). */
export function initTabs(root = document) {
  $$("[data-tabs]", root).forEach((tabs) => {
    const buttons = $$("[role=tab]", tabs);
    let indicator = tabs.querySelector(".tab-indicator");
    if (!indicator) {
      indicator = document.createElement("span");
      indicator.className = "tab-indicator";
      indicator.setAttribute("aria-hidden", "true");
      tabs.prepend(indicator);
    }
    const move = (btn) => {
      indicator.style.width = `${btn.offsetWidth}px`;
      indicator.style.transform = `translateX(${btn.offsetLeft}px)`;
    };
    const select = (btn, focus = false) => {
      buttons.forEach((b) => {
        const on = b === btn;
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(b.getAttribute("aria-controls"));
        if (panel) panel.hidden = !on;
      });
      move(btn);
      if (focus) btn.focus();
      tabs.dispatchEvent(new CustomEvent("tabchange", { detail: { value: btn.dataset.value } }));
    };
    buttons.forEach((btn, i) => {
      btn.addEventListener("click", () => select(btn));
      btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") select(buttons[(i + 1) % buttons.length], true);
        if (e.key === "ArrowLeft") select(buttons[(i - 1 + buttons.length) % buttons.length], true);
      });
    });
    // A tab can be deep-linked with data-hash (e.g. /settings#api-keys).
    const current = buttons.find((b) => b.dataset.hash && b.dataset.hash === location.hash)
      || buttons.find((b) => b.getAttribute("aria-selected") === "true") || buttons[0];
    if (current) requestAnimationFrame(() => select(current));
    window.addEventListener("hashchange", () => {
      const target = buttons.find((b) => b.dataset.hash && b.dataset.hash === location.hash);
      if (target) select(target);
    });
    window.addEventListener("resize", () => {
      const active = buttons.find((b) => b.getAttribute("aria-selected") === "true");
      if (active) move(active);
    });
  });
}

export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}
