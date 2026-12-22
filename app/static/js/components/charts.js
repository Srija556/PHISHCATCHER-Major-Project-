// Lightweight SVG charts. Rules followed (dataviz method): one y-axis, thin marks with
// rounded data-ends, 2px surface gaps between stacked fills, recessive grid, hover tooltip on
// every chart, legend for >= 2 series, status colours only for risk state (with labels).
import { escapeHtml, hasGsap } from "../utils.js";

const NS = "http://www.w3.org/2000/svg";
const RISK_ORDER = ["safe", "suspicious", "high", "critical"];
const RISK_META = {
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
  const w = t.offsetWidth, h = t.offsetHeight;
  t.style.left = `${Math.min(x + 14, window.innerWidth - w - 8)}px`;
  t.style.top = `${Math.max(8, y - h - 12)}px`;
}
const hideTip = () => { if (tooltipEl) tooltipEl.hidden = true; };
window.addEventListener("scroll", hideTip, { passive: true });

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function setup(el, height) {
  el.innerHTML = "";
  const width = Math.max(el.clientWidth, 260);
  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", height, role: "img" });
  svg.style.overflow = "visible";
  el.appendChild(svg);
  return { svg, width };
}

function swatch(color) {
  return `<span class="legend-swatch" style="background:${color}"></span>`;
}

/** Rounded-top bar path anchored to the baseline. */
function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Daily scans stacked by risk level. data: [{date, safe, suspicious, high, critical}] */
export function stackedRiskBars(el, data, { height = 240 } = {}) {
  const { svg, width } = setup(el, height);
  el.setAttribute("aria-label", "Scans per day, stacked by risk level");
  const pad = { t: 10, r: 4, b: 26, l: 30 };
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const totals = data.map((d) => RISK_ORDER.reduce((s, k) => s + (d[k] || 0), 0));
  const max = niceMax(Math.max(...totals, 4));
  const step = iw / data.length;
  const bw = Math.max(Math.min(step * 0.62, 22), 3);
  const y = (v) => pad.t + ih - (v / max) * ih;

  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    svg.appendChild(svgEl("line", { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), stroke: "rgb(var(--grid))", "stroke-width": i === 0 ? 1 : 1 }));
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
      const y0 = y(acc + v), h = y(acc) - y(acc + v) - (acc > 0 ? 2 : 0); // 2px surface gap between segments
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
    // Hit target: full column, larger than the mark.
    const hit = svgEl("rect", { x: pad.l + i * step, y: pad.t, width: step, height: ih, fill: "transparent" });
    hit.addEventListener("pointermove", (e) => {
      const rows = RISK_ORDER.map((k) => `<div class="flex items-center justify-between gap-4">${swatch(RISK_META[k].color)}<span class="flex-1">${RISK_META[k].label}</span><span class="tabular font-medium">${d[k] || 0}</span></div>`).join("");
      showTip(`<p class="mb-1 font-semibold">${new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</p>${rows}<div class="mt-1 border-t border-line pt-1 text-muted">Total ${totals[i]}</div>`, e.clientX, e.clientY);
      bars.forEach((b, j) => (b.style.opacity = j === i ? 1 : 0.45));
    });
    hit.addEventListener("pointerleave", () => { hideTip(); bars.forEach((b) => (b.style.opacity = 1)); });
    svg.appendChild(hit);
  });
  if (hasGsap()) window.gsap.from(bars, { scaleY: 0, transformOrigin: `center ${pad.t + ih}px`, duration: 0.7, ease: "expo.out", stagger: 0.012 });
}

/** Horizontal bars for one measure. data: [{label, value, note?}] */
export function hBars(el, data, { format = (v) => v, max, color = "var(--series-1)", height } = {}) {
  const rowH = 30;
  const h = height || data.length * rowH + 8;
  const { svg, width } = setup(el, h);
  const labelW = Math.min(170, width * 0.42);
  const top = max ?? (Math.max(...data.map((d) => d.value), 0) * 1.08 || 1);
  const iw = width - labelW - 56;
  data.forEach((d, i) => {
    const y = 4 + i * rowH;
    const t = svgEl("text", { x: labelW - 10, y: y + rowH / 2 + 1, "text-anchor": "end", "dominant-baseline": "middle", class: "fill-ink-2 text-[12px]" });
    t.textContent = d.label.length > 26 ? d.label.slice(0, 25) + "…" : d.label;
    svg.appendChild(t);
    svg.appendChild(svgEl("rect", { x: labelW, y: y + 8, width: iw, height: rowH - 16, rx: 4, fill: "rgb(var(--surface-2))" }));
    const w = Math.max((Math.max(d.value, 0) / top) * iw, 2);
    const bar = svgEl("rect", { x: labelW, y: y + 8, width: w, height: rowH - 16, rx: 4, fill: d.color || color });
    svg.appendChild(bar);
    const v = svgEl("text", { x: labelW + iw + 8, y: y + rowH / 2 + 1, "dominant-baseline": "middle", class: "fill-ink text-[12px] tabular font-medium" });
    v.textContent = format(d.value);
    svg.appendChild(v);
    const hit = svgEl("rect", { x: 0, y, width, height: rowH, fill: "transparent" });
    hit.addEventListener("pointermove", (e) => showTip(`<p class="font-semibold">${escapeHtml(d.label)}</p><p class="tabular">${escapeHtml(format(d.value))}</p>${d.note ? `<p class="text-muted">${escapeHtml(d.note)}</p>` : ""}`, e.clientX, e.clientY));
    hit.addEventListener("pointerleave", hideTip);
    svg.appendChild(hit);
    if (hasGsap()) window.gsap.from(bar, { attr: { width: 0 }, duration: 0.9, ease: "expo.out", delay: i * 0.03,
      scrollTrigger: window.ScrollTrigger ? { trigger: el, start: "top 90%", once: true } : undefined });
  });
}

/** Line chart with crosshair tooltip. series: [{name, color, points: [[x, y], ...]}] */
export function lineChart(el, series, { height = 260, xLabel = "", yLabel = "", xMax, yMin = 0, yMax, diagonal = false, xFormat = (v) => v, yFormat = (v) => v } = {}) {
  const { svg, width } = setup(el, height);
  const pad = { t: 12, r: 12, b: 34, l: 44 };
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const allX = series.flatMap((s) => s.points.map((p) => p[0]));
  const allY = series.flatMap((s) => s.points.map((p) => p[1]));
  const x1 = xMax ?? Math.max(...allX), y1 = yMax ?? niceMax(Math.max(...allY));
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
  if (xLabel) { const t = svgEl("text", { x: pad.l + iw / 2, y: height - 2, "text-anchor": "middle", class: "chart-axis" }); t.textContent = xLabel; svg.appendChild(t); }
  if (yLabel) { const t = svgEl("text", { x: -(pad.t + ih / 2), y: 11, transform: "rotate(-90)", "text-anchor": "middle", class: "chart-axis" }); t.textContent = yLabel; svg.appendChild(t); }
  if (diagonal) svg.appendChild(svgEl("line", { x1: sx(0), y1: sy(0), x2: sx(1), y2: sy(1), stroke: "rgb(var(--axis))", "stroke-dasharray": "4 4" }));

  const paths = series.map((s) => {
    const d = s.points.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
    const path = svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" });
    svg.appendChild(path);
    return path;
  });
  if (hasGsap()) paths.forEach((p) => {
    const len = p.getTotalLength();
    window.gsap.fromTo(p, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration: 1.3, ease: "power2.out",
      scrollTrigger: window.ScrollTrigger ? { trigger: el, start: "top 90%", once: true } : undefined,
      onComplete: () => p.removeAttribute("stroke-dasharray") });
  });

  const cross = svgEl("line", { y1: pad.t, y2: pad.t + ih, stroke: "rgb(var(--axis))", visibility: "hidden" });
  svg.appendChild(cross);
  const dots = series.map((s) => { const c = svgEl("circle", { r: 4.5, fill: s.color, stroke: "rgb(var(--surface))", "stroke-width": 2, visibility: "hidden" }); svg.appendChild(c); return c; });
  const hit = svgEl("rect", { x: pad.l, y: pad.t, width: iw, height: ih, fill: "transparent" });
  hit.addEventListener("pointermove", (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const xv = x0 + ((px - pad.l) / iw) * (x1 - x0);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    const rows = series.map((s, i) => {
      const nearest = s.points.reduce((a, b) => (Math.abs(b[0] - xv) < Math.abs(a[0] - xv) ? b : a));
      dots[i].setAttribute("cx", sx(nearest[0])); dots[i].setAttribute("cy", sy(nearest[1])); dots[i].setAttribute("visibility", "visible");
      return `<div class="flex items-center gap-2">${swatch(s.color)}<span class="flex-1">${escapeHtml(s.name)}</span><span class="tabular font-medium">${escapeHtml(yFormat(nearest[1]))}</span></div><p class="text-2xs text-muted">${escapeHtml(xLabel)} ${escapeHtml(xFormat(nearest[0]))}</p>`;
    }).join("");
    showTip(rows, e.clientX, e.clientY);
  });
  hit.addEventListener("pointerleave", () => { hideTip(); cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); });
  svg.appendChild(hit);
}

/** 2x2 confusion matrix on a single-hue sequential ramp. */
export function confusionMatrix(el, c) {
  const cells = [
    { k: "tn", label: "True negative", actual: "Legitimate", pred: "Legitimate", v: c.tn },
    { k: "fp", label: "False positive", actual: "Legitimate", pred: "Phishing", v: c.fp },
    { k: "fn", label: "False negative", actual: "Phishing", pred: "Legitimate", v: c.fn },
    { k: "tp", label: "True positive", actual: "Phishing", pred: "Phishing", v: c.tp },
  ];
  const max = Math.max(...cells.map((x) => x.v), 1);
  const step = (v) => Math.min(5, Math.max(0, Math.round((v / max) * 5)));
  // The light ramp runs light->dark, the dark ramp dark->light: pick ink by actual cell lightness.
  const dark = document.documentElement.dataset.theme === "dark";
  const inkFor = (s) => ((dark ? s <= 3 : s >= 3) ? "#ffffff" : "#0b0d16");
  el.innerHTML = `
    <div class="grid grid-cols-[auto_1fr_1fr] gap-[2px] text-center text-xs">
      <span></span><span class="pb-1 text-muted">Predicted legit</span><span class="pb-1 text-muted">Predicted phishing</span>
      ${[0, 2].map((r) => `
        <span class="flex items-center pr-2 text-right text-muted [writing-mode:vertical-rl] rotate-180 sm:[writing-mode:initial] sm:rotate-0">${r ? "Actual phishing" : "Actual legit"}</span>
        ${[cells[r], cells[r + 1]].map((x) => {
          const s = step(x.v);
          return `<div class="rounded-lg px-2 py-5 transition-transform duration-200 hover:scale-[1.03]" style="background:var(--seq-${s});color:${inkFor(s)}" data-cm="${x.k}">
            <p class="text-2xl font-semibold tabular">${x.v.toLocaleString()}</p><p class="mt-0.5 opacity-80">${x.label}</p></div>`;
        }).join("")}`).join("")}
    </div>`;
  el.querySelectorAll("[data-cm]").forEach((cell) => {
    const x = cells.find((q) => q.k === cell.dataset.cm);
    cell.addEventListener("pointermove", (e) => showTip(`<p class="font-semibold">${x.label}</p><p>Actual ${x.actual}, predicted ${x.pred}</p><p class="tabular">${x.v.toLocaleString()} sites</p>`, e.clientX, e.clientY));
    cell.addEventListener("pointerleave", hideTip);
  });
}

/** 100% proportion bar for the risk distribution (preferred over a donut). */
export function riskProportion(el, byLevel) {
  const total = RISK_ORDER.reduce((s, k) => s + (byLevel[k] || 0), 0);
  if (!total) { el.innerHTML = `<div class="h-3 rounded-full bg-surface-3"></div>`; return; }
  el.innerHTML = `<div class="flex h-3 gap-[2px] overflow-hidden rounded-full">${RISK_ORDER.filter((k) => byLevel[k]).map((k) =>
    `<span data-k="${k}" class="h-full first:rounded-l-full last:rounded-r-full" style="width:${(byLevel[k] / total) * 100}%;background:${RISK_META[k].color}"></span>`).join("")}</div>`;
  el.querySelectorAll("[data-k]").forEach((seg) => {
    const k = seg.dataset.k;
    seg.addEventListener("pointermove", (e) => showTip(`<p class="font-semibold">${RISK_META[k].label}</p><p class="tabular">${byLevel[k]} scans · ${((byLevel[k] / total) * 100).toFixed(1)}%</p>`, e.clientX, e.clientY));
    seg.addEventListener("pointerleave", hideTip);
  });
  if (hasGsap()) window.gsap.from(el.querySelectorAll("[data-k]"), { scaleX: 0, transformOrigin: "left", duration: 0.8, ease: "expo.out", stagger: 0.06 });
}

/** Semicircle risk gauge. */
export function riskGauge(el, score, level) {
  const color = RISK_META[level]?.color || "var(--series-1)";
  const r = 80, cx = 100, cy = 96, len = Math.PI * r;
  el.innerHTML = `
    <svg viewBox="0 0 200 112" class="w-full" role="img" aria-label="Risk score ${score} out of 100">
      <path d="M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}" fill="none" stroke="rgb(var(--surface-3))" stroke-width="14" stroke-linecap="round"/>
      <path data-arc d="M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
            stroke-dasharray="${len}" stroke-dashoffset="${len * (1 - score / 100)}"/>
    </svg>`;
  const arc = el.querySelector("[data-arc]");
  if (hasGsap()) window.gsap.fromTo(arc, { strokeDashoffset: len }, { strokeDashoffset: len * (1 - score / 100), duration: 1.4, ease: "expo.out" });
}

export function redrawOnResize(fn) {
  let w = window.innerWidth, t;
  window.addEventListener("resize", () => {
    clearTimeout(t);
    t = setTimeout(() => { if (Math.abs(window.innerWidth - w) > 40) { w = window.innerWidth; fn(); } }, 200);
  });
  document.addEventListener("themechange", fn);
}

export { RISK_META, RISK_ORDER, swatch };
