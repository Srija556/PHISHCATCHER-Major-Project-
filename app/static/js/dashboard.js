import { get } from "./api.js";
import { redrawOnResize, riskProportion, stackedRiskBars } from "./components/charts.js";
import { toast } from "./components/toast.js";
import { $, $$, timeAgo } from "./utils.js";

const source = $("[data-dashboard-stats]");
const scope = new URL(location.href).searchParams.get("scope") || "";
let stats = source ? JSON.parse(source.textContent) : null;

function renderTimes() {
  $$("[data-timeago]").forEach((t) => {
    const iso = t.getAttribute("datetime");
    if (iso) { t.textContent = timeAgo(iso); t.title = new Date(iso).toLocaleString(); }
  });
}

function render() {
  const daily = $("[data-daily-chart]");
  if (daily && stats) stackedRiskBars(daily, stats.daily);
  const prop = $("[data-risk-proportion]");
  if (prop && stats) riskProportion(prop, stats.by_level);
}

if (stats && stats.total) {
  render();
  redrawOnResize(render);
  $("[data-range-tabs]")?.addEventListener("tabchange", async (e) => {
    const days = e.detail.value;
    if (stats.daily.length === Number(days)) return;
    const chart = $("[data-daily-chart]");
    chart.innerHTML = `<div class="skeleton h-[240px] w-full"></div>`;
    try {
      const data = await get(`/api/stats/dashboard?days=${days}${scope ? `&scope=${scope}` : ""}`);
      stats = { ...stats, daily: data.stats.daily };
      stackedRiskBars(chart, stats.daily);
    } catch (err) {
      chart.innerHTML = `<p class="py-20 text-center text-sm text-danger">${err.message}</p>`;
      toast(err.message, "error");
    }
  });
}
renderTimes();
