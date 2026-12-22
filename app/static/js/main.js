// Entry point shared by every page. Page-specific modules are loaded via {% block scripts %}.
import { initSmoothScroll, pageEntrance, pageTransitions, scrollReveals } from "./animations.js";
import { initCountUp, initMagnetic, initSpotlight, initTabs, initTilt } from "./components/interactions.js";
import { initForms } from "./forms.js";
import { initDropdowns, initMenus, initNavbar, initNotifications, initShortcuts, initThemeToggle } from "./navigation.js";

function boot() {
  initThemeToggle();
  initNavbar();
  initMenus();
  initDropdowns();
  initNotifications();
  initShortcuts();
  initForms();
  initTabs();
  initSpotlight();
  initMagnetic();
  initTilt();

  if (window.gsap && window.ScrollTrigger) window.gsap.registerPlugin(window.ScrollTrigger);
  initSmoothScroll();
  pageEntrance();
  scrollReveals();
  initCountUp();
  pageTransitions();
  document.dispatchEvent(new CustomEvent("app:ready"));
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
