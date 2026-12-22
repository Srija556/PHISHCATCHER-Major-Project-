import { FEATURE_INFO } from "../../lib/features.js";
import { downloadModelMetricsCsv } from "../../lib/reports.js";
import { confusionMatrix, hBars, lineChart, swatch } from "../charts.js";
import { $, escapeHtml } from "../components.js";
import { icon } from "../icons.js";

const PAPER_ACC = {
  stacked: 0.972,
  ann: 0.9672,
  bagging_knn: 0.9541,
  svm: 0.9488,
  logistic_regression: 0.92,
};
const NAMES = {
  stacked: "Stacked ensemble (proposed)",
  ann: "ANN (512-256-128-128)",
  bagging_knn: "Bagging KNN (10 × K=7)",
  svm: "SVM (linear)",
  logistic_regression: "Logistic Regression",
};
const ORDER = ["stacked", "ann", "bagging_knn", "svm", "logistic_regression"];

export async function renderResearch(root) {
  const metaUrl = chrome.runtime.getURL("model/model-meta.json");
  const meta = await (await fetch(metaUrl)).json();
  const metrics = meta.metrics || {};
  const models = metrics.models || {};
  const stacked = models.stacked || {};
  const featureLabels = Object.fromEntries(Object.entries(FEATURE_INFO).map(([k, v]) => [k, v.label]));

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Models &amp; research methodology</h1>
        <p class="page-sub">Stacked meta-learning ensemble from Naseeb et al. (IEEE Access 2025) running natively inside your browser.</p>
      </div>
      <button type="button" class="btn btn-secondary" data-csv>${icon("download", 15)} Export metrics CSV</button>
    </div>

    <section class="grid-4" style="margin-bottom:16px">
      <div class="card card-pad"><p class="muted" style="font-size:12px">Active version</p><p style="font-size:22px;font-weight:700;margin-top:4px">${escapeHtml(meta.version)}</p><p class="muted" style="font-size:12px">${escapeHtml(meta.ann_backend)} backend</p></div>
      <div class="card card-pad"><p class="muted" style="font-size:12px">Test accuracy</p><p class="tabular" style="font-size:22px;font-weight:700;margin-top:4px">${stacked.accuracy ? `${(stacked.accuracy * 100).toFixed(2)}%` : "-"}</p><p class="muted" style="font-size:12px">80/20 stratified split</p></div>
      <div class="card card-pad"><p class="muted" style="font-size:12px">ROC AUC</p><p class="tabular" style="font-size:22px;font-weight:700;margin-top:4px">${stacked.auc ? stacked.auc.toFixed(4) : "-"}</p><p class="muted" style="font-size:12px">${meta.dataset_rows || 10000} training sites</p></div>
      <div class="card card-pad"><p class="muted" style="font-size:12px">10-fold CV</p><p class="tabular" style="font-size:22px;font-weight:700;margin-top:4px">${metrics.cv10?.accuracy ? `${(metrics.cv10.accuracy.mean * 100).toFixed(2)}%` : "-"}</p><p class="muted" style="font-size:12px">${metrics.cv10?.accuracy ? `± ${(metrics.cv10.accuracy.std * 100).toFixed(2)}%` : "Not run"}</p></div>
    </section>

    <section class="table-wrap" style="margin-bottom:16px">
      <table class="table">
        <thead><tr><th>Model</th><th class="num">Accuracy</th><th class="num">Precision</th><th class="num">Recall</th><th class="num">F1</th><th class="num">AUC</th><th class="num">Paper acc.</th></tr></thead>
        <tbody>
          ${ORDER.filter((k) => models[k]).map((k) => {
            const r = models[k];
            return `<tr style="${k === "stacked" ? "background:rgb(var(--primary-soft)/0.35)" : ""}">
              <th scope="row" style="font-weight:600">${escapeHtml(NAMES[k])}</th>
              <td class="num" style="font-weight:600">${(r.accuracy * 100).toFixed(2)}%</td>
              <td class="num">${(r.precision * 100).toFixed(2)}%</td>
              <td class="num">${(r.recall * 100).toFixed(2)}%</td>
              <td class="num">${(r.f1 * 100).toFixed(2)}%</td>
              <td class="num">${r.auc.toFixed(4)}</td>
              <td class="num muted">${PAPER_ACC[k] ? `${(PAPER_ACC[k] * 100).toFixed(2)}%` : "-"}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </section>

    <div class="grid-2" style="margin-bottom:16px">
      <div class="card card-pad"><h3 class="panel-title">Confusion matrix — stacked ensemble</h3><p class="panel-sub">Held-out test split (threshold 0.5)</p><div data-cm style="margin-top:16px"></div></div>
      <div class="card card-pad"><h3 class="panel-title">ROC curve</h3><p class="panel-sub">AUC ${stacked.auc ? stacked.auc.toFixed(4) : "-"} · dashed = random</p><div data-roc style="margin-top:12px"></div></div>
      <div class="card card-pad"><h3 class="panel-title">Most important features</h3><p class="panel-sub">Permutation importance across 48 features</p><div data-imp style="margin-top:12px"></div></div>
      <div class="card card-pad"><h3 class="panel-title">ANN training curve</h3><p class="panel-sub">Loss per epoch with early stopping</p><div class="legend" data-hist-legend style="margin-top:10px"></div><div data-hist style="margin-top:8px"></div></div>
    </div>

    <section class="grid-2">
      <div class="card card-pad">
        <h3 class="panel-title">Architecture</h3>
        <p class="muted" style="margin-top:8px;font-size:13.5px">48 URL, HTML &amp; rule-based features pass through median imputation and z-score standardization (with SMOTE class balancing during training). Both the 4-layer Keras ANN (BatchNorm folded for fast inference) and 10-estimator Bagging KNN produce probabilities fused by a Logistic Regression meta-learner.</p>
      </div>
      <div class="card card-pad">
        <h3 class="panel-title">In-browser inference</h3>
        <p class="muted" style="margin-top:8px;font-size:13.5px">All model weights (Float32 binary bundle), preprocessing statistics, and sampled Shapley explainability run 100% locally in Chrome/Edge with zero server latency—while keeping optional Flask server sync available in Settings.</p>
      </div>
    </section>`;

  if (stacked.confusion) confusionMatrix($("[data-cm]", root), stacked.confusion);
  if (metrics.roc) {
    lineChart($("[data-roc]", root), [{ name: "True positive rate", color: "var(--series-1)", points: metrics.roc }], {
      xLabel: "False positive rate", yLabel: "True positive rate", xMax: 1, yMax: 1, diagonal: true,
      xFormat: (v) => v.toFixed(2), yFormat: (v) => v.toFixed(2), height: 230,
    });
  }
  if (metrics.importance) {
    const top = metrics.importance.slice(0, 10).map((r) => ({
      label: featureLabels[r.feature] || r.feature,
      value: r.importance,
      note: r.feature,
    }));
    hBars($("[data-imp]", root), top, { format: (v) => `${(v * 100).toFixed(2)} pts` });
  }
  const h = metrics.ann_history;
  if (h?.loss?.length) {
    const series = [{ name: "Training loss", color: "var(--series-1)", points: h.loss.map((v, i) => [i + 1, v]) }];
    if (h.val_loss?.length) series.push({ name: "Validation loss", color: "var(--series-2)", points: h.val_loss.map((v, i) => [i + 1, v]) });
    $("[data-hist-legend]", root).innerHTML = series.map((s) => `<span style="display:inline-flex;align-items:center;gap:6px">${swatch(s.color)}${s.name}</span>`).join("");
    lineChart($("[data-hist]", root), series, { xLabel: "Epoch", height: 210, xFormat: (v) => Math.round(v), yFormat: (v) => v.toFixed(2) });
  }

  $("[data-csv]", root).addEventListener("click", () => downloadModelMetricsCsv({ version: meta.version, metrics }));
}
