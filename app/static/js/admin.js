// All administrator actions. Each handler: confirm (if destructive) -> API -> feedback -> refresh.
import { api, del, get, patch, post } from "./api.js";
import { confirmDialog, openModal } from "./components/modal.js";
import { toast } from "./components/toast.js";
import { setFieldError } from "./forms.js";
import { $, $$, hasGsap, setLoading } from "./utils.js";

const reload = (delay = 500) => setTimeout(() => location.reload(), delay);

function removeRow(el) {
  if (!el) return;
  if (hasGsap()) window.gsap.to(el, { opacity: 0, x: -16, duration: 0.25, onComplete: () => el.remove() });
  else el.remove();
}

async function confirmThen(options, action) {
  if (!(await confirmDialog(options))) return;
  try {
    await action();
  } catch (err) {
    toast(err.message, "error");
  }
}

/** Submit a JSON form: client check -> POST -> field-level server errors. */
function jsonForm(form, url, { validate, success, transform = (d) => d } = {}) {
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = transform(Object.fromEntries(new FormData(form).entries()));
    const problem = validate?.(data);
    if (problem) {
      setFieldError(form.querySelector(`[name="${problem.field}"]`), problem.message);
      return;
    }
    $$("[aria-invalid=true]", form).forEach((i) => setFieldError(i, ""));
    const btn = form.querySelector("[type=submit]");
    setLoading(btn, true);
    try {
      const res = await post(url, data);
      success(res);
    } catch (err) {
      const input = err.field && form.querySelector(`[name="${err.field}"]`);
      if (input) setFieldError(input, err.message);
      toast(err.message, "error");
    } finally {
      setLoading(btn, false);
    }
  });
}

/* ------------------------------------------------------------- models */
$("[data-open-train]")?.addEventListener("click", () => {
  const tpl = $("[data-train-template]");
  const modal = openModal({
    title: "Train a new model version",
    body: tpl.content.cloneNode(true),
    actions: `<button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
              <button type="button" class="btn btn-primary" data-start-train>Start training</button>`,
  });
  const form = $("[data-train-form]", modal.root);
  $("[data-start-train]", modal.root).addEventListener("click", async (e) => {
    const epochsInput = form.elements.epochs;
    const epochs = parseInt(epochsInput.value, 10);
    if (!(epochs >= 1 && epochs <= 500)) return setFieldError(epochsInput, "Enter a number between 1 and 500.");
    setLoading(e.currentTarget, true);
    try {
      await post("/admin/api/models/train", {
        dataset_id: parseInt(form.elements.dataset_id.value, 10),
        backend: form.elements.backend.value,
        epochs,
        include_verified: form.elements.include_verified.checked,
        cv10: form.elements.cv10.checked,
      });
      toast("Training started. This page updates automatically.", "success");
      modal.close();
      reload(400);
    } catch (err) {
      setLoading(e.currentTarget, false);
      toast(err.message, "error");
    }
  });
});

$$("[data-training]").forEach((el) => {
  const id = el.dataset.training;
  const tick = async () => {
    try {
      const { version } = await get(`/admin/api/models/${id}`);
      $("[data-progress-msg]", el).textContent = version.progress_message || "Training…";
      if (version.status === "training") return setTimeout(tick, 2000);
      toast(version.status === "ready" ? `Model ${version.version} is ready.` : `Training failed: ${version.error}`, version.status === "ready" ? "success" : "error");
      reload(800);
    } catch (err) {
      setTimeout(tick, 4000);
    }
  };
  setTimeout(tick, 1500);
});

document.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;

  if (t.dataset.activate) {
    confirmThen({ title: `Activate ${t.dataset.version}?`, message: "All new scans (web, batch and extension) will use this model immediately.", confirmLabel: "Activate" }, async () => {
      await post(`/admin/api/models/${t.dataset.activate}/activate`, {});
      toast(`${t.dataset.version} is now active.`, "success");
      reload();
    });
  }
  if (t.dataset.deleteVersion) {
    confirmThen({ title: `Delete ${t.dataset.version}?`, message: "The model file and its evaluation results will be removed. Past scans keep their verdicts.", confirmLabel: "Delete", danger: true }, async () => {
      await del(`/admin/api/models/${t.dataset.deleteVersion}`);
      toast("Model version deleted.", "success");
      removeRow(t.closest("tr"));
    });
  }
  if (t.dataset.deleteDataset) {
    confirmThen({ title: "Delete dataset?", message: "The uploaded file will be removed. Existing models are not affected.", confirmLabel: "Delete", danger: true }, async () => {
      await del(`/admin/api/datasets/${t.dataset.deleteDataset}`);
      removeRow(t.closest("li"));
      toast("Dataset deleted.", "success");
    });
  }
  if (t.dataset.review) {
    const status = t.dataset.statusValue;
    (async () => {
      setLoading(t, true);
      try {
        await patch(`/admin/api/feedback/${t.dataset.review}`, { status });
        const row = t.closest("[data-feedback-row]");
        $("[data-status]", row).textContent = status;
        $("[data-actions]", row)?.remove();
        toast(status === "approved" ? "Approved - added to verified samples." : "Feedback rejected.", "success");
      } catch (err) {
        setLoading(t, false);
        toast(err.message, "error");
      }
    })();
  }
  if (t.dataset.deleteSample) {
    confirmThen({ title: "Delete sample?", message: "It will no longer be included in future training runs.", confirmLabel: "Delete", danger: true }, async () => {
      await del(`/admin/api/samples/${t.dataset.deleteSample}`);
      removeRow(t.closest("tr"));
      toast("Sample deleted.", "success");
    });
  }
  if (t.dataset.deleteRep) {
    confirmThen({ title: `Remove ${t.dataset.domain}?`, message: "Scans will no longer be adjusted for this domain.", confirmLabel: "Remove", danger: true }, async () => {
      await del(`/admin/api/reputation/${t.dataset.deleteRep}`);
      removeRow(t.closest("tr"));
      toast("Entry removed.", "success");
    });
  }
  if (t.dataset.deleteUser) {
    confirmThen({ title: `Delete ${t.dataset.email}?`, message: "The account, its scans, API keys and feedback are deleted permanently.", confirmLabel: "Delete user", danger: true }, async () => {
      await del(`/admin/api/users/${t.dataset.deleteUser}`);
      removeRow(t.closest("tr"));
      toast("User deleted.", "success");
    });
  }
  if (t.dataset.deleteRun) {
    confirmThen({ title: "Delete this test run?", message: "Its results will be removed.", confirmLabel: "Delete", danger: true }, async () => {
      await del(`/admin/api/adversarial/${t.dataset.deleteRun}`);
      removeRow(t.closest("[data-run]"));
    });
  }
});

/* ------------------------------------------------------------- datasets upload */
const dsForm = $("[data-dataset-form]");
dsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const fileInput = dsForm.elements.file;
  const file = fileInput.files[0];
  if (!file) return setFieldError(fileInput, "Choose a .csv or .arff file.");
  if (!/\.(csv|arff)$/i.test(file.name)) return setFieldError(fileInput, "Only .csv and .arff files are supported.");
  setFieldError(fileInput, "");
  const btn = dsForm.querySelector("[type=submit]");
  setLoading(btn, true);
  try {
    const res = await api("/admin/api/datasets", { method: "POST", form: new FormData(dsForm) });
    toast(`${res.summary.rows} rows validated (${res.summary.phishing} phishing / ${res.summary.legitimate} legitimate).`, "success", { title: "Dataset uploaded" });
    reload(900);
  } catch (err) {
    setFieldError(fileInput, err.message);
    toast(err.message, "error");
  } finally {
    setLoading(btn, false);
  }
});

/* ------------------------------------------------------------- samples / reputation / adversarial */
const urlCheck = (field) => (d) => (!d[field]?.trim() ? { field, message: "Enter a URL." } : null);

jsonForm($("[data-sample-form]"), "/admin/api/samples", {
  validate: urlCheck("url"),
  success: (res) => {
    toast(res.page_fetched ? "Sample added with page features." : "Sample added (page unreachable - URL features only).", "success");
    reload();
  },
});

jsonForm($("[data-reputation-form]"), "/admin/api/reputation", {
  validate: (d) => (!/^[^\s/]+\.[^\s/]+$/.test(d.domain.trim().replace(/^https?:\/\//, "").split("/")[0]) ? { field: "domain", message: "Enter a valid domain such as example.com." } : null),
  success: () => { toast("Entry added.", "success"); reload(); },
});

jsonForm($("[data-adv-form]"), "/admin/api/adversarial", {
  validate: urlCheck("url"),
  success: (res) => { toast(`${Math.round(res.run.detection_rate * 100)}% of variants detected.`, "success", { title: "Test complete" }); reload(300); },
});

/* ------------------------------------------------------------- inline selects */
document.addEventListener("change", async (e) => {
  const el = e.target;
  try {
    if (el.dataset.repType) {
      await patch(`/admin/api/reputation/${el.dataset.repType}`, { list_type: el.value });
      toast("List updated.", "success");
    }
    if (el.dataset.userRole) {
      await patch(`/admin/api/users/${el.dataset.userRole}`, { role: el.value });
      toast(`Role changed to ${el.value}.`, "success");
    }
    if (el.dataset.userActive) {
      await patch(`/admin/api/users/${el.dataset.userActive}`, { is_active: el.checked });
      el.closest("label").querySelector("[data-active-label]").textContent = el.checked ? "Active" : "Deactivated";
      toast(el.checked ? "Account reactivated." : "Account deactivated.", "success");
    }
  } catch (err) {
    toast(err.message, "error");
    if (el.type === "checkbox") el.checked = !el.checked;
  }
});
