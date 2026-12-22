"""Model-agnostic explanation of a single prediction with sampled Shapley values.

Baseline: a "typical legitimate site" - the per-feature median of legitimate
training sites. Each observed feature's contribution is its average marginal
effect on the phishing probability when features are switched from the
baseline to the observed values in random orders (permutation sampling with
antithetic pairs). Contributions satisfy the efficiency property: they sum to
P(this site) - P(typical legitimate site), so they never contradict the verdict.

Features that equal the baseline contribute nothing and are skipped. Every
permutation path is scored in one batched model call; the random seed is
derived from the feature values so the same page always gets the same answer.
"""
from __future__ import annotations

import hashlib
import json

import numpy as np

from ..ml.features import FEATURE_INFO, FEATURE_NAMES

PERMUTATIONS = 12  # x2 with antithetic (reversed) orders


def _seed(features: dict) -> int:
    digest = hashlib.sha256(json.dumps(features, sort_keys=True, default=str).encode()).digest()
    return int.from_bytes(digest[:4], "little")


def shapley(model, features: dict, permutations: int = PERMUTATIONS) -> tuple[dict[str, float], float]:
    """Return ({feature: contribution}, baseline probability)."""
    baseline = {n: (model.reference[n] if features.get(n) is not None else None) for n in FEATURE_NAMES}
    players = [n for n in FEATURE_NAMES
               if features.get(n) is not None and float(features[n]) != model.reference.get(n)]
    if not players:
        return {}, float(model.predict_proba([baseline])[0])

    rng = np.random.default_rng(_seed(features))
    orders = []
    for _ in range(permutations):
        order = list(rng.permutation(players))
        orders += [order, order[::-1]]

    rows = [baseline]
    for order in orders:
        current = dict(baseline)
        for name in order:
            current = {**current, name: features[name]}
            rows.append(current)
    probs = model.predict_proba(rows)
    p_base = float(probs[0])

    totals = dict.fromkeys(players, 0.0)
    idx = 1
    for order in orders:
        prev = p_base
        for name in order:
            p = float(probs[idx])
            totals[name] += p - prev
            prev = p
            idx += 1
    return {n: v / len(orders) for n, v in totals.items()}, p_base


def explain(model, features: dict, base_probability: float, top_n: int = 8, min_effect: float = 0.01) -> list[dict]:
    values, _ = shapley(model, features)
    contributions = []
    for name, effect in values.items():
        if abs(effect) < min_effect:
            continue
        info = FEATURE_INFO[name]
        contributions.append({
            "feature": name,
            "label": info.label,
            "group": info.group,
            "value": features[name],
            "typical": round(model.reference[name], 4),
            "effect": round(effect, 4),
            "direction": "phishing" if effect > 0 else "safe",
            "reason": info.phishing_reason if effect > 0 else info.safe_reason,
        })
    contributions.sort(key=lambda c: abs(c["effect"]), reverse=True)
    return contributions[:top_n]
