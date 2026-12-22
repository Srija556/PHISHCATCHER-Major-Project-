// Model-agnostic explanation via sampled Shapley values (matches app/services/explain.py).
import { FEATURE_INFO, FEATURE_NAMES } from "./features.js";

const PERMUTATIONS = 12; // x2 with antithetic (reversed) orders

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rand) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function shapley(model, features, permutations = PERMUTATIONS) {
  const baseline = {};
  for (const n of FEATURE_NAMES) {
    baseline[n] = features[n] !== null && features[n] !== undefined ? model.reference[n] : null;
  }
  const players = FEATURE_NAMES.filter(
    (n) => features[n] !== null && features[n] !== undefined && Number(features[n]) !== model.reference[n],
  );
  if (!players.length) {
    return { values: {}, baselineProb: model.predictProba([baseline])[0] };
  }

  const seedStr = FEATURE_NAMES.map((n) => `${n}:${features[n]}`).join("|");
  const rand = mulberry32(fnv1a32(seedStr));
  const orders = [];
  for (let i = 0; i < permutations; i++) {
    const order = shuffle(players, rand);
    orders.push(order, [...order].reverse());
  }

  const rows = [baseline];
  for (const order of orders) {
    const current = { ...baseline };
    for (const name of order) {
      current[name] = features[name];
      rows.push({ ...current });
    }
  }
  const probs = model.predictProba(rows);
  const pBase = probs[0];

  const totals = Object.fromEntries(players.map((p) => [p, 0.0]));
  let idx = 1;
  for (const order of orders) {
    let prev = pBase;
    for (const name of order) {
      const p = probs[idx++];
      totals[name] += p - prev;
      prev = p;
    }
  }

  const values = {};
  for (const n of players) values[n] = totals[n] / orders.length;
  return { values, baselineProb: pBase };
}

export function explain(model, features, topN = 8, minEffect = 0.01) {
  const { values } = shapley(model, features);
  const contributions = [];
  for (const [name, effect] of Object.entries(values)) {
    if (Math.abs(effect) < minEffect) continue;
    const info = FEATURE_INFO[name];
    contributions.push({
      feature: name,
      label: info.label,
      group: info.group,
      value: features[name],
      typical: Number(model.reference[name].toFixed(4)),
      effect: Number(effect.toFixed(4)),
      direction: effect > 0 ? "phishing" : "safe",
      reason: effect > 0 ? info.phishing_reason : info.safe_reason,
    });
  }
  contributions.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
  return contributions.slice(0, topN);
}
