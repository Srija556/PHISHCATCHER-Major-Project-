// Behaviour for the scan result partial: gauge, animated bars, feedback form, delete.
import { del, post } from "./api.js";
import { riskGauge } from "./components/charts.js";
import { initCountUp, decryptText } from "./components/interactions.js";
import { confirmDialog } from "./components/modal.js";
import { toast } from "./components/toast.js";
import { setFieldError } from "./forms.js";
import { $, $$, hasGsap, setLoading } from "./utils.js";

export function initScanResult(root) {
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";

  const gauge = $("[data-gauge]", root);
  if (gauge) riskGauge(gauge, parseFloat(gauge.dataset.score), gauge.dataset.level);
  initCountUp(root);
  const url = $("[data-decrypt]", root);
  if (url) decryptText(url, url.dataset.decrypt, { duration: 650 });

  if (hasGsap()) {
    window.gsap.from($$("[data-bar]", root), { scaleX: 0, transformOrigin: (i, el) => (el.style.left ? "left" : "right"), duration: 0.9, ease: "expo.out", stagger: 0.05, delay: 0.2 });
  }

  const form = $("[data-feedback-form]", root);
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const verdict = form.querySelector("input[name=verdict]:checked")?.value;
    const comment = form.querySelector("textarea");
    if (!verdict) {
      toast("Choose whether the site is legitimate or phishing.", "error");
      return;
    }
    const button = form.querySelector("[type=submit]");
    setLoading(button, true);
    try {
      const res = await post(form.action, { verdict, comment: comment.value });
      toast(res.message, "success", { title: "Report sent" });
      button.textContent = "Update report";
    } catch (err) {
      if (err.field === "comment") setFieldError(comment, err.message);
      toast(err.message, "error");
    } finally {
      setLoading(button, false);
    }
  });
}

// Delete button on the detail page header.
$$("[data-delete-scan]").forEach((btn) =>
  btn.addEventListener("click", async () => {
    const ok = await confirmDialog({ title: "Delete this scan?", message: "The scan and any feedback on it will be removed permanently.", confirmLabel: "Delete scan", danger: true });
    if (!ok) return;
    try {
      await del(`/api/scans/${btn.dataset.deleteScan}`);
      toast("Scan deleted.", "success");
      setTimeout(() => (location.href = "/scans"), 500);
    } catch (err) {
      toast(err.message, "error");
    }
  }),
);

initScanResult($("[data-scan-result]"));
