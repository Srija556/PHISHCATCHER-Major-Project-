import { del, post } from "./api.js";
import { copyToClipboard } from "./components/interactions.js";
import { confirmDialog, openModal } from "./components/modal.js";
import { toast } from "./components/toast.js";
import { setFieldError } from "./forms.js";
import { $, escapeHtml, icon, setLoading } from "./utils.js";

const form = $("[data-key-form]");
form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = form.querySelector("input");
  const name = input.value.trim();
  if (name.length < 2) return setFieldError(input, "Use at least 2 characters.");
  setFieldError(input, "");
  const btn = form.querySelector("[type=submit]");
  setLoading(btn, true);
  try {
    const res = await post("/api/keys", { name });
    const modal = openModal({
      title: "Your new API key",
      body: `
        <p class="text-sm text-ink-2">Copy this key now - for your security it will not be shown again.</p>
        <div class="mt-4 flex items-center gap-2 rounded-xl border border-line bg-surface-2 p-2 pl-3">
          <code class="min-w-0 flex-1 break-all font-mono text-[13px]" data-key>${escapeHtml(res.key)}</code>
          <button type="button" class="btn btn-secondary btn-sm" data-copy>${icon("copy")} Copy</button>
        </div>
        <p class="mt-3 text-xs text-muted">Paste it into the PhishCatcher extension options together with the server address <span class="font-mono">${escapeHtml(location.origin)}</span>.</p>`,
      actions: `<button type="button" class="btn btn-primary" data-modal-close>I've saved it</button>`,
      onClose: () => location.reload(),
    });
    modal.root.querySelector("[data-copy]").addEventListener("click", async (ev) => {
      const ok = await copyToClipboard(res.key);
      ev.currentTarget.innerHTML = ok ? `${icon("check")} Copied` : "Copy failed";
    });
  } catch (err) {
    if (err.field === "name") setFieldError(input, err.message);
    toast(err.message, "error");
  } finally {
    setLoading(btn, false);
  }
});

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-revoke]");
  if (!btn) return;
  const ok = await confirmDialog({
    title: `Revoke “${btn.dataset.name}”?`,
    message: "Any extension using this key will stop working immediately. This cannot be undone.",
    confirmLabel: "Revoke key", danger: true,
  });
  if (!ok) return;
  try {
    await del(`/api/keys/${btn.dataset.revoke}`);
    toast("Key revoked.", "success");
    setTimeout(() => location.reload(), 400);
  } catch (err) {
    toast(err.message, "error");
  }
});
