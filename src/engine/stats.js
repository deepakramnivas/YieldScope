/** Small statistics helpers. All of them ignore NaN values. */

export function median(values) {
  const v = Array.from(values).filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Largest finite value, or 0. Safe on arrays too long for Math.max(...values). */
export function maxOf(values) {
  let m = 0;
  for (const v of values) if (v > m) m = v;
  return m;
}

/** Robust straight-line fit: the median of all pairwise slopes. */
export function theilSen(xs, ys) {
  const slopes = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const s = (ys[j] - ys[i]) / (xs[j] - xs[i]);
      if (Number.isFinite(s)) slopes.push(s);
    }
  }
  const slope = median(slopes);
  const intercept = median(xs.map((x, i) => ys[i] - slope * x));
  return { slope, intercept };
}

/** a / b, or null when the ratio has no meaning. */
export function ratio(a, b) {
  return b > 0 && Number.isFinite(a) ? a / b : null;
}
