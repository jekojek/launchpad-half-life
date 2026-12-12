import assert from 'node:assert';
import { survivalAt, halfLifeDays, halfLifeInfo, wilson, launchpadStats, isAlive, headlineInsights } from '../public/survival.mjs';

const now = new Date('2026-12-12T00:00:00Z');
const pool = (daysAgo, reserve, vol, dex = 'pump-fun') => ({
  dex,
  createdAt: new Date(now - daysAgo * 864e5).toISOString(),
  reserveUsd: reserve,
  volume24hUsd: vol,
});

const pools = [
  pool(40, 5000, 500),   // alive at 30d
  pool(40, 10, 0),       // dead
  pool(10, 2000, 200),   // alive at 7d, too young for 30d
  pool(10, 0, 0),        // dead at 7d
  pool(2, 9000, 900),    // too young for 7d
];

assert.equal(isAlive(pools[0]), true);
assert.equal(isAlive(pools[1]), false);

const d7 = survivalAt(pools, 7, undefined, now);
assert.equal(d7.n, 4);
assert.equal(d7.alive, 2);
assert.equal(d7.rate, 0.5);

const d30 = survivalAt(pools, 30, undefined, now);
assert.equal(d30.n, 2);
assert.equal(d30.rate, 0.5);

const [lo, hi] = wilson(50, 100);
assert.ok(lo < 0.5 && hi > 0.5 && lo > 0.39 && hi < 0.61, `wilson ${lo} ${hi}`);
assert.deepEqual(wilson(0, 0), [null, null]);

const curve = [
  { horizonDays: 1, rate: 0.9 }, { horizonDays: 3, rate: 0.6 },
  { horizonDays: 7, rate: 0.4 }, { horizonDays: 30, rate: 0.1 },
];
const hl = halfLifeDays(curve);
assert.ok(hl > 3 && hl < 7, `half-life ${hl}`);
assert.equal(halfLifeDays([{ horizonDays: 7, rate: 0.9 }]), null);

const stats = launchpadStats(pools, [{ id: 'pump-fun', name: 'pump.fun' }], undefined, now);
assert.equal(stats[0].observed, 5);
assert.equal(stats[0].aliveNow, 3);

// Missing/invalid data: unknown, not dead. Known-below-threshold is decisive.
assert.equal(isAlive({ reserveUsd: 2000, volume24hUsd: null }), null);
assert.equal(isAlive({ reserveUsd: NaN, volume24hUsd: 500 }), null);
assert.equal(isAlive({ reserveUsd: 2000, volume24hUsd: undefined }), null);
assert.equal(isAlive({ reserveUsd: 10, volume24hUsd: null }), false);
assert.equal(isAlive({ reserveUsd: null, volume24hUsd: 0 }), false);
const withUnknown = survivalAt([...pools, pool(10, 2000, null)], 7, undefined, now);
assert.equal(withUnknown.n, 4);
assert.equal(withUnknown.excludedUnknown, 1);

// Non-monotonic cross-section: no half-life claim. Below-first: labelled.
assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.5 }, { horizonDays: 7, rate: 1 }]).kind, 'non-monotonic');
assert.equal(halfLifeDays([{ horizonDays: 1, rate: 0.5 }, { horizonDays: 7, rate: 1 }]), null);
assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.4 }]).kind, 'below-first');

// Headline wording must match what is computed (aged 7d+, still alive today).
const many = (dex, aliveCount) => Array.from({ length: 20 }, (_, i) =>
  pool(10, i < aliveCount ? 5000 : 0, i < aliveCount ? 500 : 0, dex));
const hlStats = launchpadStats(
  [...many('a', 10), ...many('b', 2)],
  [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], undefined, now);
const insights = headlineInsights(hlStats).join(' ');
assert.ok(insights.includes('aged 7d+') && insights.includes('still alive today'), insights);
assert.ok(!/at day 7|within/.test(insights), insights);

assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.0515 }, { horizonDays: 7, rate: 0.0557 }]).kind, 'non-monotonic');
assert.deepEqual(halfLifeInfo([{ horizonDays: 1, rate: 0.5 }, { horizonDays: 7, rate: 0.2 }]), { kind: 'crossing', days: 1 });
const withheld = headlineInsights(hlStats, { coverageComplete: false }).join(' ');
assert.ok(withheld.includes('ranking withheld'), withheld);

assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.6 }, { horizonDays: 3, rate: 0.6000000005 }, { horizonDays: 7, rate: 0.4 }]).kind, 'non-monotonic');

console.log('survival.test.mjs: all assertions passed');
