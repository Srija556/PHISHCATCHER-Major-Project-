import { $, $$, hasGsap } from "./utils.js";

// Gentle floating of the example verdict cards around the globe.
if (hasGsap()) {
  $$("[data-float]").forEach((el, i) => {
    window.gsap.to(el, { y: i % 2 ? 10 : -10, duration: 3.2 + i * 0.6, ease: "sine.inOut", yoyo: true, repeat: -1 });
  });
}

// Hero scan box: inline validation before navigating to the scanner.
const form = $("[data-hero-form]");
if (form) {
  const input = form.querySelector("input");
  const hint = $("[data-hero-hint]");
  const original = hint.textContent;
  form.addEventListener("submit", (e) => {
    const value = input.value.trim();
    if (!value || /\s/.test(value) || !/\.|localhost/.test(value)) {
      e.preventDefault();
      hint.textContent = "Enter a website address such as example.com or https://example.com/login.";
      hint.className = "mt-2.5 px-1 text-xs font-medium text-danger";
      input.focus();
      if (hasGsap()) window.gsap.fromTo(form.firstElementChild, { x: -6 }, { x: 0, duration: 0.5, ease: "elastic.out(1, 0.3)" });
    }
  });
  input.addEventListener("input", () => {
    hint.textContent = original;
    hint.className = "mt-2.5 px-1 text-xs text-muted";
  });
}
