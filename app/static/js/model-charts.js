// Renders the shared model-results charts (research page + admin models page).
import { confusionMatrix, hBars, lineChart, redrawOnResize, swatch } from "./components/charts.js";
import { $ } from "./utils.js";

const LABELS = {};
const source = $("[data-model-metrics]");

async function featureLabels() {
  // Human-readable names are embedded on the page by the server.
  const el = $("[data-feature-labels]");
  if (el) Object.assign(LABELS, JSON.parse(el.textContent));
}

function render(metrics) {
  const stacked = metrics.models.stacked;
  const cm = $("[data-confusion]");
  if (cm) confusionMatrix(cm, stacked.confusion);

  const roc = $("[data-roc]");
  if (roc && metrics.roc) {
    lineChart(roc, [{ name: "True positive rate", color: "var(--series-1)", points: metrics.roc }], {
      xLabel: "False positive rate", yLabel: "True positive rate", xMax: 1, yMax: 1, diagonal: true,
      xFormat: (v) => v.toFixed(2), yFormat: (v) => v.toFixed(2), height: 250,
    });
  }

  const imp = $("[data-importance]");
  if (imp && metrics.importance) {
    const top = metrics.importance.slice(0, 10).map((r) => ({
      label: LABELS[r.feature] || r.feature, value: r.importance, note: r.feature,
    }));
    hBars(imp, top, { format: (v) => `${(v * 100).toFixed(2)} pts` });
  }

  const hist = $("[data-history]");
  const h = metrics.ann_history;
  if (hist && h && h.loss && h.loss.length) {
    const series = [{ name: "Training loss", color: "var(--series-1)", points: h.loss.map((v, i) => [i + 1, v]) }];
    if (h.val_loss && h.val_loss.length) series.push({ name: "Validation loss", color: "var(--series-2)", points: h.val_loss.map((v, i) => [i + 1, v]) });
    $("[data-history-legend]").innerHTML = series.map((s) => `<span class="inline-flex items-center gap-1.5">${swatch(s.color)}${s.name}</span>`).join("");
    lineChart(hist, series, { xLabel: "Epoch", height: 220, xFormat: (v) => Math.round(v), yFormat: (v) => v.toFixed(2) });
  } else if (hist) {
    hist.innerHTML = `<p class="py-10 text-center text-sm text-muted">No training history recorded for this backend.</p>`;
  }
}

if (source) {
  await featureLabels();
  const metrics = JSON.parse(source.textContent);
  render(metrics);
  redrawOnResize(() => render(metrics));
}
