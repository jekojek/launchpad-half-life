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

// Returns true/false, or null when reserve is unknown (excluded from rates,
// never silently counted as dead).
export function isAlive(pool, t = DEFAULT_THRESHOLDS) {
  if (pool.reserveUsd === null || pool.reserveUsd === undefined) return null;
  return pool.reserveUsd >= t.minReserveUsd && (pool.volume24hUsd ?? 0) >= t.minVolumeUsd;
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
  const cohort = pools.filter((p) => {
    const a = ageDays(p, now);
    return a !== null && Number.isFinite(a) && a >= horizonDays && isAlive(p, t) !== null;
  });
  const alive = cohort.filter((p) => isAlive(p, t)).length;
  return {
    horizonDays,
    n: cohort.length,
    alive,
    rate: cohort.length ? alive / cohort.length : null,
    ci: wilson(alive, cohort.length),
  };
}

export function survivalCurve(pools, t = DEFAULT_THRESHOLDS, now = new Date()) {
  return HORIZONS.map((h) => survivalAt(pools, h, t, now));
}

// Liquidity half-life: interpolated age where the survival curve crosses
// 50%. Returns null when the curve never drops that low in observed data.
export function halfLifeDays(curve) {
  const pts = curve.filter((c) => c.rate !== null);
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].rate <= 0.5) {
      if (i === 0) return null; // already below 50% at first horizon: not estimable
      const a = pts[i - 1], b = pts[i];
      const f = (a.rate - 0.5) / (a.rate - b.rate || 1);
      return a.horizonDays + f * (b.horizonDays - a.horizonDays);
    }
  }
  return null;
}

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
      medianReserveUsd: median(mine.map((p) => p.reserveUsd)),
      medianVolume24hUsd: median(mine.map((p) => p.volume24hUsd)),
      aliveNow: mine.filter((p) => isAlive(p, t) === true).length,
      unknownReserve: mine.filter((p) => isAlive(p, t) === null).length,
    };
  });
}

export function headlineInsights(stats) {
  const out = [];
  const ranked = stats
    .map((s) => ({ s, d7: s.curve.find((c) => c.horizonDays === 7) }))
    .filter((x) => x.d7 && x.d7.n >= 5 && x.d7.rate !== null)
    .sort((a, b) => b.d7.rate - a.d7.rate);
  if (ranked.length >= 2) {
    const [best, worst] = [ranked[0], ranked[ranked.length - 1]];
    out.push(
      `${best.s.name} keeps ${(best.d7.rate * 100).toFixed(0)}% of launches alive at day 7 ` +
      `(n=${best.d7.n}) vs ${(worst.d7.rate * 100).toFixed(0)}% on ${worst.s.name} (n=${worst.d7.n}).`
    );
  }
  const hl = stats.filter((s) => s.halfLifeDays !== null).sort((a, b) => a.halfLifeDays - b.halfLifeDays);
  if (hl.length) {
    out.push(
      `Fastest liquidity decay: ${hl[0].name} — half of observed launches fall below the ` +
      `alive threshold within ${hl[0].halfLifeDays < 1 ? 'under a day' : '~' + hl[0].halfLifeDays.toFixed(1) + ' days'}.`
    );
  }
  return out;
}
