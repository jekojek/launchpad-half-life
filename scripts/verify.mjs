// End-to-end smoke test: dataset shape/coverage, survival math at the
// snapshot timestamp (same numbers the UI shows), server routes.
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import assert from 'node:assert';
import { survivalAt, launchpadStats, isAlive, halfLifeInfo } from '../public/survival.mjs';

const ds = JSON.parse(await readFile(new URL('../data/dataset.json', import.meta.url), 'utf8'));
const snapshotNow = new Date(ds.generatedAt); // UI ages pools at generatedAt
assert.ok(ds.pools.length > 50, 'dataset has pools');
assert.ok(ds.launchpads.length >= 5, 'launchpads listed');
assert.ok(Array.isArray(ds.coverage) && ds.coverage.length > 0, 'coverage metadata present');
if (ds.fetchCompletedAt) assert.equal(ds.generatedAt, ds.fetchCompletedAt, 'generatedAt == fetchCompletedAt');
if (ds.mode === 'coingecko-megafilter') {
  for (const p of ds.pools) {
    const ageDays = (snapshotNow - new Date(p.createdAt)) / 864e5;
    assert.ok(Number.isFinite(ageDays) && ageDays >= -0.05 && ageDays <= 45.05,
      `pool ${p.pool} age ${ageDays}d outside 0-45d cohort window`);
  }
}
const d7 = survivalAt(ds.pools, 7, undefined, snapshotNow);
console.log(`dataset: ${ds.pools.length} pools, mode=${ds.mode}, aged-7d+ still-alive n=${d7.n} rate=${d7.rate} unknownExcluded=${d7.excludedUnknown} coverageComplete=${ds.coverageComplete}`);
const stats = launchpadStats(ds.pools, ds.launchpads, undefined, snapshotNow);
assert.equal(stats.length, ds.launchpads.length);

// Unknown/invalid data is excluded, never counted dead; known-below is decisive.
assert.equal(isAlive({ reserveUsd: 2000, volume24hUsd: null }), null);
assert.equal(isAlive({ reserveUsd: NaN, volume24hUsd: 500 }), null);
assert.equal(isAlive({ reserveUsd: -5, volume24hUsd: 500 }), null);
assert.equal(isAlive({ reserveUsd: 10, volume24hUsd: null }), false);
// Non-monotonic cross-section has no honest half-life.
assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.4 }, { horizonDays: 7, rate: 0.9 }]).kind, 'non-monotonic');
assert.equal(halfLifeInfo([{ horizonDays: 1, rate: 0.4 }, { horizonDays: 7, rate: 0.2 }]).kind, 'below-first');

const srv = spawn('node', ['server.mjs'], { env: { ...process.env, PORT: '4199' }, stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 800));
  for (const path of ['/', '/api/dataset', '/app.js', '/survival.mjs']) {
    const res = await fetch(`http://localhost:4199${path}`);
    assert.equal(res.status, 200, `${path} -> ${res.status}`);
    console.log(`GET ${path} 200`);
  }
  const bad = await fetch('http://localhost:4199/api/ohlcv?pool=../../etc');
  assert.equal(bad.status, 400, 'ohlcv rejects bad pool');
  console.log('verify: PASS');
} finally {
  srv.kill();
}
