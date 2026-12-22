// Client-side validation that mirrors the server rules (the server re-validates everything).
import { $$, setLoading } from "./utils.js";

const RULES = {
  email: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Enter a valid email."),
  password: (v, input) => {
    if (input.dataset.rule === "new-password") {
      if (v.length < 8) return "Use at least 8 characters.";
      if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return "Include at least one letter and one number.";
    }
    return v ? "" : "Enter a password.";
  },
};

function messageEl(input) {
  return input.closest("[data-field]")?.querySelector("[data-msg]");
}

export function setFieldError(input, message) {
  const msg = messageEl(input);
  input.setAttribute("aria-invalid", message ? "true" : "false");
  input.classList.toggle("is-valid", !message && !!input.value);
  if (!msg) return;
  msg.hidden = !message && !msg.dataset.help;
  msg.className = message ? "error-text" : "help";
  msg.textContent = message || msg.dataset.help || "";
}

function validate(input) {
  const v = input.value.trim();
  let message = "";
  if (input.required && !v) message = input.dataset.requiredMessage || "This field is required.";
  else if (v && input.type === "email") message = RULES.email(v);
  else if (input.type === "password" && input.required) message = RULES.password(input.value, input);
  if (!message && input.dataset.match) {
    const other = input.form.querySelector(`[name="${input.dataset.match}"]`);
    if (other && other.value !== input.value) message = "Passwords do not match.";
  }
  if (!message && input.minLength > 0 && v.length < input.minLength) message = `Use at least ${input.minLength} characters.`;
  setFieldError(input, message);
  return !message;
}

/** Enhance server-rendered forms marked with [data-validate]. */
export function initForms() {
  $$("form[data-validate]").forEach((form) => {
    form.noValidate = true;
    const inputs = $$("input:not([type=hidden]):not([type=checkbox]), select, textarea", form);
    inputs.forEach((input) => {
      const msg = messageEl(input);
      if (msg && !msg.dataset.help && msg.classList.contains("help")) msg.dataset.help = msg.textContent.trim();
      input.addEventListener("blur", () => input.value && validate(input));
      input.addEventListener("input", () => input.getAttribute("aria-invalid") === "true" && validate(input));
    });
    form.addEventListener("submit", (e) => {
      const ok = inputs.map(validate).every(Boolean);
      if (!ok) {
        e.preventDefault();
        inputs.find((i) => i.getAttribute("aria-invalid") === "true")?.focus();
        return;
      }
      setLoading(form.querySelector("[type=submit]"), true);
    });
  });

  // Password visibility toggles
  $$("[data-toggle-password]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = document.getElementById(btn.getAttribute("aria-controls"));
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", String(show));
      btn.textContent = show ? "Hide" : "Show";
    });
  });
}
