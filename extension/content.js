// Content script: sends the rendered page to the service worker and, for risky verdicts,
// shows a full-screen warning inside a closed Shadow DOM so page styles cannot interfere.
(() => {
  if (window.top !== window) return; // only the top-level document
  const MAX_HTML = 900 * 1024;

  const snapshot = () => {
    const html = document.documentElement ? document.documentElement.outerHTML : "";
    return html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html;
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "snapshot") sendResponse({ html: snapshot() });
  });

  const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const COLORS = { suspicious: "#fab219", high: "#ec835a", critical: "#d03b3b" };
  const LABELS = { safe: "Safe", suspicious: "Suspicious", high: "High Risk", critical: "Critical" };

  function showWarning(scan, reportUrl) {
    if (document.querySelector("[data-phishcatcher]")) return;
    const host = document.createElement("div");
    host.setAttribute("data-phishcatcher", "");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    const color = COLORS[scan.risk_level] || "#d03b3b";
    const label = LABELS[scan.risk_level] || scan.risk_label || scan.risk_level;
    const adjustments = scan.reputation?.adjustments || scan.adjustments || [];
    const reasons = (scan.explanations || []).filter((e) => e.direction === "phishing").slice(0, 4).map((e) => `<li>${escape(e.reason)}</li>`).join("")
      + adjustments.slice(0, 2).map((a) => `<li>${escape(a.reason)}</li>`).join("");

    root.innerHTML = `
      <style>
        :host { all: initial; }
        .wrap { position: fixed; inset: 0; display: grid; place-items: center; padding: 24px;
          background: rgba(8, 9, 14, .86); backdrop-filter: blur(10px); font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
          animation: fade .25s ease-out; color: #eceef5; }
        .card { width: min(520px, 100%); background: #0e1018; border: 1px solid #23273a; border-radius: 24px; padding: 28px;
          box-shadow: 0 30px 80px -20px rgba(0,0,0,.6); animation: rise .45s cubic-bezier(.34,1.56,.64,1); }
        .icon { width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; background: ${color}22; color: ${color}; }
        h1 { margin: 18px 0 6px; font-size: 24px; letter-spacing: -.02em; }
        .url { font-family: ui-monospace, monospace; font-size: 12px; color: #8a90a6; word-break: break-all; }
        .chip { display: inline-flex; align-items: center; gap: 8px; margin-top: 14px; padding: 5px 12px; border-radius: 999px;
          border: 1px solid ${color}66; background: ${color}22; font-size: 13px; font-weight: 600; }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: ${color}; }
        ul { margin: 18px 0 0; padding-left: 18px; color: #bcc0d1; font-size: 14px; line-height: 1.55; }
        .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 24px; }
        button { all: unset; cursor: pointer; border-radius: 12px; padding: 11px 16px; font-size: 14px; font-weight: 600; }
        .primary { background: #8b7fff; color: #0c0a20; }
        .ghost { color: #8a90a6; }
        .ghost:hover { color: #eceef5; }
        button:focus-visible { outline: 2px solid #8b7fff; outline-offset: 2px; }
        @keyframes fade { from { opacity: 0 } }
        @keyframes rise { from { opacity: 0; transform: translateY(24px) scale(.97) } }
        @media (prefers-reduced-motion: reduce) { .wrap, .card { animation: none; } }
      </style>
      <div class="wrap" role="alertdialog" aria-modal="true" aria-labelledby="pc-title">
        <div class="card">
          <div class="icon" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v5.6c0 4.5 3.1 8 7.5 9.4 4.4-1.4 7.5-4.9 7.5-9.4V6L12 3Z"/><path d="M12 8v4"/><path d="M12 15.5h.01"/></svg></div>
          <h1 id="pc-title">This site may be trying to deceive you</h1>
          <p class="url">${escape(scan.url)}</p>
          <span class="chip"><span class="dot"></span>${escape(label)} · risk score ${Math.round(scan.risk_score)}/100</span>
          ${reasons ? `<ul>${reasons}</ul>` : ""}
          <div class="actions">
            <button class="primary" data-back>Go back to safety</button>
            ${(reportUrl || scan.report_url) ? `<button class="ghost" data-report>View full report</button>` : ""}
            <button class="ghost" data-proceed>Proceed anyway</button>
          </div>
        </div>
      </div>`;

    document.documentElement.appendChild(host);
    const back = root.querySelector("[data-back]");
    back.focus();
    back.addEventListener("click", () => {
      if (history.length > 1) history.back();
      else location.replace("about:blank");
    });
    root.querySelector("[data-report]")?.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "open_report", scanId: scan.id });
    });
    root.querySelector("[data-proceed]").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "bypass", url: location.href });
      host.remove();
    });
  }

  chrome.runtime.sendMessage({ type: "page", url: location.href, html: snapshot() }, (result) => {
    if (chrome.runtime.lastError || !result) return;
    if (result.status === "done" && result.warn) showWarning(result.scan, result.reportUrl);
  });
})();
