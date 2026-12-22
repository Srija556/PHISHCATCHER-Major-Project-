// In-browser inference engine for PhishCatcher's stacked ensemble (ANN + Bagging KNN + LR meta-learner).
import { FEATURE_NAMES } from "./features.js";

function sliceTyped(buffer, desc) {
  const byteLength = desc.length * (desc.dtype === "float32" ? 4 : desc.dtype === "uint16" ? 2 : 1);
  if (desc.dtype === "float32") return new Float32Array(buffer, desc.offset, desc.length);
  if (desc.dtype === "uint16") return new Uint16Array(buffer, desc.offset, desc.length);
  if (desc.dtype === "uint8") return new Uint8Array(buffer, desc.offset, desc.length);
  throw new Error(`Unsupported dtype ${desc.dtype} (${byteLength})`);
}

function sigmoid(z) {
  if (z >= 60) return 1.0;
  if (z <= -60) return 0.0;
  return 1.0 / (1.0 + Math.exp(-z));
}

/**
 * Min-heap of size K keeping the K smallest distances (with max-heap at root so we can replace root).
 * Actually a simple fixed-size sorted insertion / max-heap of size 7 is blazing fast for K=7!
 */
function knnPredictRow(dists, indices, nEst, sampleSize, k, yUniq) {
  let sumProbs = 0.0;
  const topD = new Float64Array(k);
  const topY = new Uint8Array(k);

  for (let e = 0; e < nEst; e++) {
    const base = e * sampleSize;
    for (let j = 0; j < k; j++) {
      topD[j] = Infinity;
      topY[j] = 0;
    }
    let maxIdx = 0;
    let maxVal = Infinity;

    for (let i = 0; i < sampleSize; i++) {
      const uid = indices[base + i];
      const d = dists[uid];
      if (d < maxVal) {
        topD[maxIdx] = d;
        topY[maxIdx] = yUniq[uid];
        // Re-scan K=7 items for new max
        let ni = 0;
        let nv = topD[0];
        for (let j = 1; j < k; j++) {
          if (topD[j] > nv) {
            nv = topD[j];
            ni = j;
          }
        }
        maxIdx = ni;
        maxVal = nv;
      }
    }

    let pos = 0;
    for (let j = 0; j < k; j++) pos += topY[j];
    sumProbs += pos / k;
  }

  return sumProbs / nEst;
}

export class EnsembleModel {
  constructor(meta, buffer) {
    this.meta = meta;
    this.version = meta.version;
    this.backend = meta.ann_backend;
    this.reference = meta.reference;
    this.medians = meta.preprocessing.medians;
    this.means = meta.preprocessing.means;
    this.scales = meta.preprocessing.scales;
    this.lrWeights = meta.meta_learner.weights;
    this.lrIntercept = meta.meta_learner.intercept;

    this.layers = meta.ann.map((l) => ({
      in: l.in,
      out: l.out,
      activation: l.activation,
      W: sliceTyped(buffer, l.W),
      b: sliceTyped(buffer, l.b),
    }));

    const knn = meta.bknn;
    this.knn = {
      nEst: knn.n_estimators,
      sampleSize: knn.sample_size,
      k: knn.n_neighbors,
      nUnique: knn.n_unique,
      nFeatures: knn.n_features,
      X: sliceTyped(buffer, knn.X),
      indices: sliceTyped(buffer, knn.indices),
      y: sliceTyped(buffer, knn.y),
    };

    // Reusable distance scratch buffer (7703 floats)
    this._dists = new Float32Array(this.knn.nUnique);
  }

  _preprocessRow(row) {
    const n = FEATURE_NAMES.length;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const name = FEATURE_NAMES[i];
      const raw = row[name];
      const val = raw === null || raw === undefined || Number.isNaN(raw) ? this.medians[i] : Number(raw);
      out[i] = (val - this.means[i]) / this.scales[i];
    }
    return out;
  }

  _annForward(x) {
    let cur = x;
    for (const lyr of this.layers) {
      const next = new Float32Array(lyr.out);
      const { W, b, in: inDim, out: outDim, activation } = lyr;
      for (let o = 0; o < outDim; o++) {
        let sum = b[o];
        const rowOffset = o * inDim;
        for (let i = 0; i < inDim; i++) {
          sum += W[rowOffset + i] * cur[i];
        }
        if (activation === "relu") {
          next[o] = sum > 0 ? sum : 0;
        } else {
          next[o] = sigmoid(sum);
        }
      }
      cur = next;
    }
    return cur[0];
  }

  _knnForward(x) {
    const { nEst, sampleSize, k, nUnique, nFeatures, X, indices, y } = this.knn;
    const dists = this._dists;
    for (let u = 0; u < nUnique; u++) {
      const off = u * nFeatures;
      let d = 0.0;
      for (let f = 0; f < nFeatures; f++) {
        const diff = X[off + f] - x[f];
        d += diff * diff;
      }
      dists[u] = d;
    }
    return knnPredictRow(dists, indices, nEst, sampleSize, k, y);
  }

  predictOne(row) {
    const x = this._preprocessRow(row);
    const pAnn = this._annForward(x);
    const pKnn = this._knnForward(x);
    const pMeta = sigmoid(this.lrWeights[0] * pAnn + this.lrWeights[1] * pKnn + this.lrIntercept);
    return { probability: pMeta, pAnn, pKnn };
  }

  predictProba(rows) {
    return rows.map((r) => this.predictOne(r).probability);
  }
}

let cachedPromise = null;

/**
 * Load the bundled model artifacts once (works in extension pages, service worker, or custom fetcher for tests).
 */
export async function loadEnsembleModel(loader) {
  if (!loader && cachedPromise) return cachedPromise;
  const run = async () => {
    let meta, buffer;
    if (loader) {
      ({ meta, buffer } = await loader());
    } else {
      const metaUrl = chrome.runtime.getURL("model/model-meta.json");
      const binUrl = chrome.runtime.getURL("model/model-weights.bin");
      const [mRes, bRes] = await Promise.all([fetch(metaUrl), fetch(binUrl)]);
      if (!mRes.ok || !bRes.ok) throw new Error("Failed to load bundled PhishCatcher ML model.");
      [meta, buffer] = await Promise.all([mRes.json(), bRes.arrayBuffer()]);
    }
    return new EnsembleModel(meta, buffer);
  };
  if (loader) return run();
  cachedPromise = run().catch((err) => {
    cachedPromise = null;
    throw err;
  });
  return cachedPromise;
}
