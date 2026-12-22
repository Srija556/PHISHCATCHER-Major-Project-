// GSAP animation system: Lenis smooth scroll wired into ScrollTrigger, page entrance,
// scroll reveals and page transitions. Everything is skipped under prefers-reduced-motion.
import { $$, hasGsap } from "./utils.js";
import { splitWords } from "./components/interactions.js";

const EASE = "expo.out";

export function initSmoothScroll() {
  if (!hasGsap() || typeof window.Lenis === "undefined") return null;
  // Lenis only on the public/marketing pages; app pages keep native scrolling for dense UI.
  if (!document.body.dataset.smooth) return null;
  const lenis = new window.Lenis({ duration: 1.05, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), smoothWheel: true });
  window.__lenis = lenis;
  if (window.ScrollTrigger) lenis.on("scroll", window.ScrollTrigger.update);
  window.gsap.ticker.add((time) => lenis.raf(time * 1000));
  window.gsap.ticker.lagSmoothing(0);

  // Anchor links scroll smoothly through Lenis, accounting for the fixed navbar.
  $$('a[href*="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const url = new URL(a.href, location.href);
      if (url.pathname !== location.pathname || !url.hash) return;
      const target = document.querySelector(url.hash);
      if (!target) return;
      e.preventDefault();
      lenis.scrollTo(target, { offset: -72 });
      history.replaceState(null, "", url.hash);
    });
  });
  return lenis;
}

/** Page entrance: container -> nav -> heading -> supporting text -> CTAs -> content. */
export function pageEntrance() {
  if (!hasGsap()) return;
  const gsap = window.gsap;
  const tl = gsap.timeline({ defaults: { ease: EASE } });
  const nav = document.querySelector("[data-navbar], [data-app-topbar]");
  if (nav) tl.from(nav, { y: -16, opacity: 0, duration: 0.6 }, 0);

  const heading = document.querySelector("[data-split]");
  if (heading) {
    const words = splitWords(heading);
    tl.from(words, { yPercent: 110, duration: 0.95, stagger: 0.045 }, 0.08);
  }
  const intro = $$("[data-intro]");
  if (intro.length) tl.from(intro, { y: 18, opacity: 0, duration: 0.8, stagger: 0.08 }, heading ? 0.35 : 0.1);

  // Above-the-fold reveals run immediately; the rest wait for ScrollTrigger.
  const fold = window.innerHeight * 0.92;
  $$("[data-reveal]").forEach((el) => {
    if (el.getBoundingClientRect().top < fold) {
      tl.to(el, { opacity: 1, y: 0, duration: 0.7, startAt: { y: 14 } }, 0.15 + (el.dataset.delay ? +el.dataset.delay : 0));
    }
  });
  $$("[data-stagger]").forEach((group) => {
    if (group.getBoundingClientRect().top < fold) {
      tl.to(group.children, { opacity: 1, y: 0, duration: 0.65, stagger: 0.06, startAt: { y: 16 } }, 0.25);
    }
  });
}

export function scrollReveals() {
  if (!hasGsap() || !window.ScrollTrigger) {
    $$("[data-reveal], [data-stagger] > *").forEach((el) => (el.style.opacity = 1));
    return;
  }
  const gsap = window.gsap;
  gsap.registerPlugin(window.ScrollTrigger);
  const fold = window.innerHeight * 0.92;

  $$("[data-reveal]").forEach((el) => {
    if (el.getBoundingClientRect().top < fold) return;
    gsap.fromTo(el, { opacity: 0, y: 24 }, {
      opacity: 1, y: 0, duration: 0.9, ease: EASE,
      scrollTrigger: { trigger: el, start: "top 88%", once: true },
    });
  });
  $$("[data-stagger]").forEach((group) => {
    if (group.getBoundingClientRect().top < fold) return;
    gsap.fromTo(group.children, { opacity: 0, y: 26 }, {
      opacity: 1, y: 0, duration: 0.8, ease: EASE, stagger: 0.07,
      scrollTrigger: { trigger: group, start: "top 85%", once: true },
    });
  });
  // Parallax layers (decorative only).
  $$("[data-parallax]").forEach((el) => {
    gsap.to(el, { yPercent: parseFloat(el.dataset.parallax) || -12, ease: "none",
      scrollTrigger: { trigger: el.closest("section") || el, start: "top bottom", end: "bottom top", scrub: true } });
  });
  // Scroll progress for timelines.
  $$("[data-progress-line]").forEach((line) => {
    gsap.fromTo(line, { scaleY: 0 }, { scaleY: 1, ease: "none", transformOrigin: "top",
      scrollTrigger: { trigger: line.parentElement, start: "top 70%", end: "bottom 60%", scrub: 0.4 } });
  });
}

/** Short veil fade between internal pages (exit 180ms; the next page runs its entrance). */
export function pageTransitions() {
  const veil = document.querySelector("[data-page-veil]");
  if (!veil || !hasGsap()) return;
  window.gsap.fromTo(veil, { opacity: 1 }, { opacity: 0, duration: 0.35, ease: "power2.out" });
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (a.target === "_blank" || a.hasAttribute("download") || a.dataset.noTransition !== undefined) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || url.pathname.match(/\.(pdf|csv|zip)$/)) return;
    if (url.pathname === location.pathname && url.hash) return;
    e.preventDefault();
    window.gsap.to(veil, { opacity: 1, duration: 0.18, ease: "power2.in", onComplete: () => (location.href = url.href) });
  });
  // Restore when navigating back via bfcache.
  window.addEventListener("pageshow", (e) => { if (e.persisted) window.gsap.set(veil, { opacity: 0 }); });
}
