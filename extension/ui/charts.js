// Lightweight SVG charts adapted from app/static/js/components/charts.js.
import { escapeHtml } from "./components.js";

const NS = "http://www.w3.org/2000/svg";
export const RISK_ORDER = ["safe", "suspicious", "high", "critical"];
export const RISK_META = {
  safe: { label: "Safe", color: "var(--status-good)" },
  suspicious: { label: "Suspicious", color: "var(--status-warning)" },
  high: { label: "High Risk", color: "var(--status-serious)" },
  critical: { label: "Critical", color: "var(--status-critical)" },
};

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

let tooltipEl;
function tooltip() {
  if (!tooltipEl) {
    tooltipEl = document.createElement("div");
    tooltipEl.className = "chart-tooltip";
    tooltipEl.setAttribute("role", "status");
    tooltipEl.hidden = true;
    document.body.appendChild(tooltipEl);
  }
  return tooltipEl;
}
function showTip(html, x, y) {
  const t = tooltip();
  t.innerHTML = html;
  t.hidden = false;
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  t.style.left = `${Math.min(x + 14, window.innerWidth - w - 8)}px`;
  t.style.top = `${Math.max(8, y - h - 12)}px`;
}
const hideTip = () => { if (tooltipEl) tooltipEl.hidden = true; };

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function setup(el, height) {
  el.innerHTML = "";
  const width = Math.max(el.clientWidth || 320, 260);
  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", height, role: "img" });
  svg.style.overflow = "visible";
  el.appendChild(svg);
  return { svg, width };
}

export function swatch(color) {
  return `<span class="legend-swatch" style="background:${color}"></span>`;
}

function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function stackedRiskBars(el, data, { height = 220 } = {}) {
  const { svg, width } = setup(el, height);
  const pad = { t: 10, r: 4, b: 26, l: 30 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const totals = data.map((d) => RISK_ORDER.reduce((s, k) => s + (d[k] || 0), 0));
  const max = niceMax(Math.max(...totals, 4));
  const step = iw / Math.max(data.length, 1);
  const bw = Math.max(Math.min(step * 0.62, 22), 3);
  const y = (v) => pad.t + ih - (v / max) * ih;

  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    svg.appendChild(svgEl("line", { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), stroke: "rgb(var(--grid))", "stroke-width": 1 }));
    const t = svgEl("text", { x: pad.l - 8, y: y(v) + 3.5, "text-anchor": "end", class: "chart-axis" });
    t.textContent = Number.isInteger(v) ? v : v.toFixed(1);
    svg.appendChild(t);
  }

  const labelEvery = Math.ceil(data.length / Math.max(Math.floor(iw / 64), 1));
  const bars = [];
  data.forEach((d, i) => {
    const x = pad.l + i * step + (step - bw) / 2;
    let acc = 0;
    const g = svgEl("g");
    const present = RISK_ORDER.filter((k) => d[k] > 0);
    present.forEach((k, idx) => {
      const v = d[k];
      const top = idx === present.length - 1;
      const y0 = y(acc + v);
      const h = y(acc) - y(acc + v) - (acc > 0 ? 2 : 0);
      const shape = top
        ? svgEl("path", { d: barPath(x, y0, bw, Math.max(h, 1)), fill: RISK_META[k].color })
        : svgEl("rect", { x, y: y0, width: bw, height: Math.max(h, 1), fill: RISK_META[k].color });
      g.appendChild(shape);
      acc += v;
    });
    svg.appendChild(g);
    bars.push(g);
    if (i % labelEvery === 0) {
      const t = svgEl("text", { x: x + bw / 2, y: height - 8, "text-anchor": "middle", class: "chart-axis" });
      t.textContent = new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });
      svg.appendChild(t);
    }
    const hit = svgEl("rect", { x: pad.l + i * step, y: pad.t, width: step, height: ih, fill: "transparent" });
    hit.addEventListener("pointermove", (e) => {
      const rows = RISK_ORDER.map((k) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px">${swatch(RISK_META[k].color)}<span style="flex:1">${RISK_META[k].label}</span><span class="tabular" style="font-weight:600">${d[k] || 0}</span></div>`).join("");
      showTip(`<p style="font-weight:600;margin-bottom:4px">${new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</p>${rows}<div style="margin-top:4px;border-top:1px solid rgb(var(--line));padding-top:4px" class="muted">Total ${totals[i]}</div>`, e.clientX, e.clientY);
      bars.forEach((b, j) => { b.style.opacity = j === i ? "1" : "0.45"; });
    });
    hit.addEventListener("pointerleave", () => { hideTip(); bars.forEach((b) => { b.style.opacity = "1"; }); });
    svg.appendChild(hit);
  });
}

export function hBars(el, data, { format = (v) => v, max, color = "var(--series-1)", height } = {}) {
  const rowH = 30;
  const h = height || data.length * rowH + 8;
  const { svg, width } = setup(el, h);
  const labelW = Math.min(165, width * 0.42);
  const top = max ?? (Math.max(...data.map((d) => d.value), 0) * 1.08 || 1);
  const iw = Math.max(width - labelW - 60, 60);
  data.forEach((d, i) => {
    const y = 4 + i * rowH;
    const t = svgEl("text", { x: labelW - 10, y: y + rowH / 2 + 1, "text-anchor": "end", "dominant-baseline": "middle", fill: "rgb(var(--ink-2))", "font-size": "12" });
    t.textContent = d.label.length > 24 ? `${d.label.slice(0, 23)}…` : d.label;
    svg.appendChild(t);
    svg.appendChild(svgEl("rect", { x: labelW, y: y + 8, width: iw, height: rowH - 16, rx: 4, fill: "rgb(var(--surface-2))" }));
    const w = Math.max((Math.max(d.value, 0) / top) * iw, 2);
    svg.appendChild(svgEl("rect", { x: labelW, y: y + 8, width: w, height: rowH - 16, rx: 4, fill: d.color || color }));
    const v = svgEl("text", { x: labelW + iw + 8, y: y + rowH / 2 + 1, "dominant-baseline": "middle", fill: "rgb(var(--ink))", "font-size": "12", "font-weight": "600", class: "tabular" });
    v.textContent = format(d.value);
    svg.appendChild(v);
    const hit = svgEl("rect", { x: 0, y, width, height: rowH, fill: "transparent" });
    hit.addEventListener("pointermove", (e) => showTip(`<p style="font-weight:600">${escapeHtml(d.label)}</p><p class="tabular">${escapeHtml(format(d.value))}</p>${d.note ? `<p class="muted">${escapeHtml(d.note)}</p>` : ""}`, e.clientX, e.clientY));
    hit.addEventListener("pointerleave", hideTip);
    svg.appendChild(hit);
  });
}

export function lineChart(el, series, { height = 240, xLabel = "", yLabel = "", xMax, yMin = 0, yMax, diagonal = false, xFormat = (v) => v, yFormat = (v) => v } = {}) {
  const { svg, width } = setup(el, height);
  const pad = { t: 12, r: 12, b: 34, l: 44 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const allX = series.flatMap((s) => s.points.map((p) => p[0]));
  const allY = series.flatMap((s) => s.points.map((p) => p[1]));
  const x1 = xMax ?? Math.max(...allX);
  const y1 = yMax ?? niceMax(Math.max(...allY));
  const x0 = Math.min(...allX, 0);
  const sx = (v) => pad.l + ((v - x0) / (x1 - x0 || 1)) * iw;
  const sy = (v) => pad.t + ih - ((v - yMin) / (y1 - yMin || 1)) * ih;

  for (let i = 0; i <= 5; i++) {
    const v = yMin + ((y1 - yMin) / 5) * i;
    svg.appendChild(svgEl("line", { x1: pad.l, x2: width - pad.r, y1: sy(v), y2: sy(v), stroke: "rgb(var(--grid))" }));
    const t = svgEl("text", { x: pad.l - 8, y: sy(v) + 3.5, "text-anchor": "end", class: "chart-axis" });
    t.textContent = yFormat(v);
    svg.appendChild(t);
  }
  for (let i = 0; i <= 5; i++) {
    const v = x0 + ((x1 - x0) / 5) * i;
    const t = svgEl("text", { x: sx(v), y: pad.t + ih + 16, "text-anchor": "middle", class: "chart-axis" });
    t.textContent = xFormat(v);
    svg.appendChild(t);
  }
  if (xLabel) {
    const t = svgEl("text", { x: pad.l + iw / 2, y: height - 2, "text-anchor": "middle", class: "chart-axis" });
    t.textContent = xLabel;
    svg.appendChild(t);
  }
  if (yLabel) {
    const t = svgEl("text", { x: -(pad.t + ih / 2), y: 11, transform: "rotate(-90)", "text-anchor": "middle", class: "chart-axis" });
    t.textContent = yLabel;
    svg.appendChild(t);
  }
  if (diagonal) {
    svg.appendChild(svgEl("line", { x1: sx(0), y1: sy(0), x2: sx(1), y2: sy(1), stroke: "rgb(var(--axis))", "stroke-dasharray": "4 4" }));
  }
  series.forEach((s) => {
    const d = s.points.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
    svg.appendChild(svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  });

  const cross = svgEl("line", { y1: pad.t, y2: pad.t + ih, stroke: "rgb(var(--axis))", visibility: "hidden" });
  svg.appendChild(cross);
  const dots = series.map((s) => {
    const c = svgEl("circle", { r: 4.5, fill: s.color, stroke: "rgb(var(--surface))", "stroke-width": 2, visibility: "hidden" });
    svg.appendChild(c);
    return c;
  });
  const hit = svgEl("rect", { x: pad.l, y: pad.t, width: iw, height: ih, fill: "transparent" });
  hit.addEventListener("pointermove", (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const xv = x0 + ((px - pad.l) / iw) * (x1 - x0);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    const rows = series.map((s, i) => {
      const nearest = s.points.reduce((a, b) => (Math.abs(b[0] - xv) < Math.abs(a[0] - xv) ? b : a));
      dots[i].setAttribute("cx", sx(nearest[0])); dots[i].setAttribute("cy", sy(nearest[1])); dots[i].setAttribute("visibility", "visible");
      return `<div style="display:flex;align-items:center;gap:6px">${swatch(s.color)}<span style="flex:1">${escapeHtml(s.name)}</span><span class="tabular" style="font-weight:600">${escapeHtml(yFormat(nearest[1]))}</span></div><p class="muted" style="font-size:11px">${escapeHtml(xLabel)} ${escapeHtml(xFormat(nearest[0]))}</p>`;
    }).join("");
    showTip(rows, e.clientX, e.clientY);
  });
  hit.addEventListener("pointerleave", () => { hideTip(); cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); });
  svg.appendChild(hit);
}

export function confusionMatrix(el, c) {
  const cells = [
    { k: "tn", label: "True negative", actual: "Legitimate", pred: "Legitimate", v: c.tn },
    { k: "fp", label: "False positive", actual: "Legitimate", pred: "Phishing", v: c.fp },
    { k: "fn", label: "False negative", actual: "Phishing", pred: "Legitimate", v: c.fn },
    { k: "tp", label: "True positive", actual: "Phishing", pred: "Phishing", v: c.tp },
  ];
  const max = Math.max(...cells.map((x) => x.v), 1);
  const step = (v) => Math.min(5, Math.max(0, Math.round((v / max) * 5)));
  const dark = document.documentElement.dataset.theme === "dark";
  const inkFor = (s) => ((dark ? s <= 3 : s >= 3) ? "#ffffff" : "#0b0d16");
  el.innerHTML = `
    <div style="display:grid;grid-template-columns:auto 1fr 1fr;gap:3px;text-align:center;font-size:12px">
      <span></span><span class="muted" style="padding-bottom:4px">Predicted legit</span><span class="muted" style="padding-bottom:4px">Predicted phishing</span>
      ${[0, 2].map((r) => `
        <span class="muted" style="display:flex;align-items:center;padding-right:8px;text-align:right">${r ? "Actual phishing" : "Actual legit"}</span>
        ${[cells[r], cells[r + 1]].map((x) => {
          const s = step(x.v);
          return `<div style="border-radius:10px;padding:18px 8px;background:var(--seq-${s});color:${inkFor(s)}" data-cm="${x.k}">
            <p class="tabular" style="font-size:22px;font-weight:600">${x.v.toLocaleString()}</p>
            <p style="opacity:0.85;margin-top:2px">${x.label}</p>
          </div>`;
        }).join("")}`).join("")}
    </div>`;
}

export function riskProportion(el, byLevel) {
  const total = RISK_ORDER.reduce((s, k) => s + (byLevel[k] || 0), 0);
  if (!total) {
    el.innerHTML = `<div style="height:10px;border-radius:999px;background:rgb(var(--surface-3))"></div>`;
    return;
  }
  el.innerHTML = `<div style="display:flex;height:10px;gap:2px;overflow:hidden;border-radius:999px">${RISK_ORDER.filter((k) => byLevel[k]).map((k) =>
    `<span data-k="${k}" style="height:100%;width:${(byLevel[k] / total) * 100}%;background:${RISK_META[k].color}"></span>`).join("")}</div>`;
  el.querySelectorAll("[data-k]").forEach((seg) => {
    const k = seg.dataset.k;
    seg.addEventListener("pointermove", (e) => showTip(`<p style="font-weight:600">${RISK_META[k].label}</p><p class="tabular">${byLevel[k]} scans · ${((byLevel[k] / total) * 100).toFixed(1)}%</p>`, e.clientX, e.clientY));
    seg.addEventListener("pointerleave", hideTip);
  });
}

export function riskGauge(el, score, level) {
  const color = RISK_META[level]?.color || "var(--series-1)";
  const r = 80;
  const cx = 100;
  const cy = 96;
  const len = Math.PI * r;
  el.innerHTML = `
    <svg viewBox="0 0 200 112" style="width:100%;display:block" role="img" aria-label="Risk score ${score} out of 100">
      <path d="M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}" fill="none" stroke="rgb(var(--surface-3))" stroke-width="14" stroke-linecap="round"/>
      <path d="M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
            stroke-dasharray="${len}" stroke-dashoffset="${len * (1 - score / 100)}"/>
    </svg>`;
}
