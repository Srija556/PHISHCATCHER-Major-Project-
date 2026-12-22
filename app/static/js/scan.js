import { post } from "./api.js";
import { toast } from "./components/toast.js";
import { setFieldError } from "./forms.js";
import { initScanResult } from "./scan-result.js";
import { $, $$, hasGsap, setLoading } from "./utils.js";

const form = $("[data-scan-form]");
const input = $("#scan-url");
const pipeline = $("[data-pipeline]");
const steps = $$("[data-step]", pipeline);
const label = $("[data-pipeline-label]");
const slot = $("[data-result-slot]");
const button = form.querySelector("[type=submit]");

const STEP_ON = ["border-primary/40", "bg-primary-soft", "text-ink"];
const STEP_DONE = ["border-success/40", "bg-success/10", "text-ink"];

function clientValidate(value) {
  if (!value) return "Enter a URL to scan.";
  if (/\s/.test(value)) return "URL must not contain spaces.";
  if (/^[a-z]+:/i.test(value) && !/^https?:\/\//i.test(value)) return "Only http:// and https:// URLs can be scanned.";
  const host = value.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
  if (!host.includes(".") && !host.startsWith("localhost")) return "Include a domain name, e.g. example.com.";
  return "";
}

let timer;
function runPipeline() {
  pipeline.classList.remove("hidden");
  steps.forEach((s) => s.classList.remove(...STEP_ON, ...STEP_DONE));
  let i = 0;
  const advance = () => {
    if (i > 0) { steps[i - 1].classList.remove(...STEP_ON); steps[i - 1].classList.add(...STEP_DONE); }
    if (i < steps.length - 1) {
      steps[i].classList.add(...STEP_ON);
      label.textContent = `${steps[i].textContent.replace(/^\s*\d+/, "").trim()}…`;
      i += 1;
      timer = setTimeout(advance, i === 2 ? 900 : 380);
    } else {
      steps[i].classList.add(...STEP_ON);
      label.textContent = "Explaining the verdict…";
    }
  };
  if (hasGsap()) window.gsap.fromTo(pipeline, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.4, ease: "expo.out" });
  advance();
}
function finishPipeline() {
  clearTimeout(timer);
  steps.forEach((s) => { s.classList.remove(...STEP_ON); s.classList.add(...STEP_DONE); });
  label.textContent = "Done";
  setTimeout(() => pipeline.classList.add("hidden"), 500);
}
function failPipeline() {
  clearTimeout(timer);
  pipeline.classList.add("hidden");
}

async function scan() {
  const value = input.value.trim();
  const error = clientValidate(value);
  setFieldError(input, error);
  if (error) {
    input.focus();
    if (hasGsap()) window.gsap.fromTo(input, { x: -6 }, { x: 0, duration: 0.5, ease: "elastic.out(1, 0.3)" });
    return;
  }
  setLoading(button, true);
  slot.innerHTML = "";
  runPipeline();
  try {
    const { scan: result } = await post("/api/scans", { url: value });
    const res = await fetch(`/scans/${result.id}?partial=1`, { credentials: "same-origin" });
    if (!res.ok) throw new Error("Scan saved, but the result could not be displayed.");
    finishPipeline();
    slot.innerHTML = await res.text();
    initScanResult($("[data-scan-result]", slot));
    if (hasGsap()) {
      window.gsap.fromTo(slot.querySelectorAll("[data-reveal]"), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.7, ease: "expo.out", stagger: 0.08 });
    } else {
      slot.querySelectorAll("[data-reveal]").forEach((el) => (el.style.opacity = 1));
    }
    slot.scrollIntoView({ behavior: hasGsap() ? "smooth" : "auto", block: "start" });
    if (location.search) history.replaceState(null, "", "/scan"); // a reload should not silently re-scan
    const level = result.risk_level;
    toast(`${result.risk_label} · risk score ${Math.round(result.risk_score)}`, level === "safe" ? "success" : level === "suspicious" ? "info" : "error", { title: "Scan complete" });
  } catch (err) {
    failPipeline();
    if (err.field === "url") setFieldError(input, err.message);
    toast(err.message, "error", { title: "Scan failed" });
  } finally {
    setLoading(button, false);
  }
}

form.addEventListener("submit", (e) => { e.preventDefault(); scan(); });
input.addEventListener("input", () => input.getAttribute("aria-invalid") === "true" && setFieldError(input, clientValidate(input.value.trim())));

// Arriving with ?url= (from the landing page or quick-scan box) starts the scan straight away.
if (input.value.trim()) scan();
