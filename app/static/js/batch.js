import { api, get } from "./api.js";
import { toast } from "./components/toast.js";
import { $, setLoading } from "./utils.js";

const form = $("[data-batch-form]");
const input = $("#batch-file");
const zone = $("[data-dropzone]");
const nameEl = $("[data-filename]");
const errorEl = $("[data-file-error]");
const submit = $("[data-batch-submit]");
const progress = $("[data-progress]");
const MAX_BYTES = 2 * 1024 * 1024; // URL lists are tiny; reject anything suspiciously large early

function setError(message) {
  errorEl.hidden = !message;
  errorEl.textContent = message || "";
  submit.disabled = !!message || !input.files.length;
}

function check(file) {
  if (!file) return "Choose a file.";
  if (!/\.(txt|csv)$/i.test(file.name)) return "Only .txt and .csv files are supported.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_BYTES) return "File is too large for a URL list (max 2 MB).";
  return "";
}

function onFile() {
  const file = input.files[0];
  nameEl.textContent = file ? file.name : "";
  nameEl.classList.toggle("hidden", !file);
  setError(file ? check(file) : "");
}

input.addEventListener("change", onFile);
["dragenter", "dragover"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.dataset.drag = "true"; }));
["dragleave", "drop"].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.dataset.drag = "false"; }));
zone.addEventListener("drop", (e) => {
  if (!e.dataTransfer.files.length) return;
  input.files = e.dataTransfer.files;
  onFile();
});

function showProgress(job) {
  progress.classList.remove("hidden");
  const done = job.completed + job.failed;
  $("[data-progress-label]").textContent =
    job.status === "completed" ? "Batch complete" : job.status === "failed" ? `Batch failed: ${job.error || "unknown error"}` : job.status === "queued" ? "Queued…" : "Scanning…";
  $("[data-progress-count]").textContent = `${done}/${job.total}${job.failed ? ` · ${job.failed} failed` : ""}`;
  $("[data-progress-fill]").style.transform = `scaleX(${job.progress / 100})`;
  $("[data-progress-bar]").setAttribute("aria-valuenow", Math.round(job.progress));
  const link = $("[data-progress-link]");
  link.href = `/batch/${job.id}`;
  link.classList.toggle("hidden", job.status !== "completed" && job.status !== "failed");
}

async function poll(id) {
  try {
    const { job } = await get(`/api/batches/${id}`);
    showProgress(job);
    if (job.status === "completed") {
      toast(`${job.completed} URLs scanned${job.failed ? `, ${job.failed} failed` : ""}.`, "success", { title: "Batch complete" });
      return;
    }
    if (job.status === "failed") return toast(job.error || "Batch failed.", "error");
    setTimeout(() => poll(id), 1500);
  } catch (err) {
    toast(err.message, "error");
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const problem = check(input.files[0]);
  if (problem) return setError(problem);
  const data = new FormData();
  data.append("file", input.files[0]);
  setLoading(submit, true);
  try {
    const res = await api("/api/batches", { method: "POST", form: data });
    if (res.rejected) toast(`${res.rejected} invalid line(s) were skipped.`, "info");
    showProgress(res.job);
    poll(res.job.id);
    form.reset();
    onFile();
  } catch (err) {
    setError(err.message);
    toast(err.message, "error");
  } finally {
    setLoading(submit, false);
    submit.disabled = !input.files.length;
  }
});
