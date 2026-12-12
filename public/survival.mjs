// Survival math for Launchpad Half-Life.
// A pool is "alive" at age A if it was created at least A days ago and
// still holds real liquidity today: reserve >= minReserveUsd AND
// 24h volume >= minVolumeUsd. Thresholds are user-adjustable in the UI;
// defaults are deliberately modest ($1k / $100) so "alive" means
// "still tradeable", not "successful".

export const DEFAULT_THRESHOLDS = { minReserveUsd: 1000, minVolumeUsd: 100 };
export const HORIZONS = [1, 3, 7, 14, 30];

export function ageDays(pool, now = new Date()) {
  if (!pool.createdAt) return null;
  return (now - new Date(pool.createdAt)) / 864e5;
}

const validNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// Returns true/false, or null when eligibility cannot be determined because
// a needed value is missing/invalid (excluded from rates, never counted dead).
// A known value below its threshold is decisive even if the other is unknown.
export function isAlive(pool, t = DEFAULT_THRESHOLDS) {
  const rOk = validNum(pool.reserveUsd), vOk = validNum(pool.volume24hUsd);
  if (rOk && pool.reserveUsd < t.minReserveUsd) return false;
  if (vOk && pool.volume24hUsd < t.minVolumeUsd) return false;
  if (!rOk || !vOk) return null;
  return true;
}

// Wilson score interval — honest uncertainty for small cohorts.
export function wilson(alive, n, z = 1.96) {
  if (!n) return [null, null];
  const p = alive / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export function survivalAt(pools, horizonDays, t = DEFAULT_THRESHOLDS, now = new Date()) {
  const aged = pools.filter((p) => {
    const a = ageDays(p, now);
    return a !== null && Number.isFinite(a) && a >= horizonDays;
  });
  const cohort = aged.filter((p) => isAlive(p, t) !== null);
  const alive = cohort.filter((p) => isAlive(p, t)).length;
  return {
    horizonDays,
    n: cohort.length,
    excludedUnknown: aged.length - cohort.length,
    alive,
    rate: cohort.length ? alive / cohort.length : null,
    ci: wilson(alive, cohort.length),
  };
}

export function survivalCurve(pools, t = DEFAULT_THRESHOLDS, now = new Date()) {
  return HORIZONS.map((h) => survivalAt(pools, h, t, now));
}

// Cross-sectional "half-life": interpolated age where today's still-alive
// curve crosses 50%. This is NOT a tracked death time. Returns null when the
// curve never crosses, is already below 50% at the first horizon, or rises
// materially between horizons (non-monotonic cross-section: no honest value).
export function halfLifeInfo(curve) {
  const pts = curve.filter((c) => c.rate !== null);
  if (!pts.length) return { kind: 'no-data', days: null };
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].rate > pts[i - 1].rate) return { kind: 'non-monotonic', days: null };
  }
  if (pts[0].rate < 0.5) return { kind: 'below-first', days: null, firstHorizonDays: pts[0].horizonDays };
  if (pts[0].rate === 0.5) return { kind: 'crossing', days: pts[0].horizonDays };
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].rate <= 0.5) {
      const a = pts[i - 1], b = pts[i];
      const f = (a.rate - 0.5) / (a.rate - b.rate || 1);
      return { kind: 'crossing', days: a.horizonDays + f * (b.horizonDays - a.horizonDays) };
    }
  }
  return { kind: 'never', days: null };
}
export function halfLifeDays(curve) { return halfLifeInfo(curve).days; }

export function median(xs) {
  const s = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function launchpadStats(pools, launchpads, t = DEFAULT_THRESHOLDS, now = new Date()) {
  return launchpads.map((lp) => {
    const mine = pools.filter((p) => p.dex === lp.id);
    const curve = survivalCurve(mine, t, now);
    return {
      ...lp,
      observed: mine.length,
      curve,
      halfLifeDays: halfLifeDays(curve),
      halfLife: halfLifeInfo(curve),
      medianReserveUsd: median(mine.map((p) => p.reserveUsd)),
      medianVolume24hUsd: median(mine.map((p) => p.volume24hUsd)),
      aliveNow: mine.filter((p) => isAlive(p, t) === true).length,
      unknownStatus: mine.filter((p) => isAlive(p, t) === null).length,
    };
  });
}

export function headlineInsights(stats, { coverageComplete = true } = {}) {
  const out = [];
  if (!coverageComplete) {
    out.push('Launchpad ranking withheld: fetch coverage is incomplete for some age windows, so cross-launchpad comparisons would be biased. Rates below are observed-cohort shares with Wilson intervals.');
    return out;
  }
  const ranked = stats
    .map((s) => ({ s, d7: s.curve.find((c) => c.horizonDays === 7) }))
    .filter((x) => x.d7 && x.d7.n >= 10 && x.d7.rate !== null)
    .sort((a, b) => b.d7.rate - a.d7.rate);
  if (ranked.length >= 2) {
    const [best, worst] = [ranked[0], ranked[ranked.length - 1]];
    out.push(
      `Among launches aged 7d+, ${(best.d7.rate * 100).toFixed(0)}% on ${best.s.name} are still alive today ` +
      `(n=${best.d7.n}, 95% CI ${(best.d7.ci[0] * 100).toFixed(0)}–${(best.d7.ci[1] * 100).toFixed(0)}%) vs ` +
      `${(worst.d7.rate * 100).toFixed(0)}% on ${worst.s.name} (n=${worst.d7.n}, 95% CI ${(worst.d7.ci[0] * 100).toFixed(0)}–${(worst.d7.ci[1] * 100).toFixed(0)}%).`
    );
  }
  const hl = stats.filter((s) => s.halfLifeDays !== null).sort((a, b) => a.halfLifeDays - b.halfLifeDays);
  if (hl.length) {
    out.push(
      `Lowest cross-sectional half-life: ${hl[0].name} — today's still-alive share crosses 50% ` +
      `at about ${hl[0].halfLifeDays.toFixed(1)} days of age (cross-section, not tracked death times).`
    );
  }
  return out;
}
