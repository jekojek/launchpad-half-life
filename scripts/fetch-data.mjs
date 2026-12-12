// Launchpad Half-Life — data ingestion.
// With COINGECKO_API_KEY (Analyst plan): uses the CoinGecko Pro onchain
// Megafilter endpoint to pull true backward cohorts (pools created in a
// past window, checked for liquidity today).
// Without a key: falls back to the public GeckoTerminal API (CoinGecko's
// onchain product) for a live snapshot, clearly labelled as demo data.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAUNCHPADS = [
  { id: 'pump-fun', name: 'pump.fun' },
  { id: 'raydium-launchlab', name: 'Raydium LaunchLab' },
  { id: 'meteora-dbc', name: 'Meteora DBC' },
  { id: 'bags-fm', name: 'bags.fm' },
  { id: 'boop-fun', name: 'boop.fun' },
  { id: 'moonit', name: 'moonit' },
  { id: 'daos-fun', name: 'daos.fun' },
];

// Minimal .env loader so `cp .env.example .env` actually works (Node >= 18).
try {
  const envPath = new URL('../.env', import.meta.url).pathname;
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
} catch { /* env file optional */ }
const KEY = process.env.COINGECKO_API_KEY || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, headers = {}, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
    if (res.ok) return res.json();
    if (res.status !== 429 || i === tries - 1) throw new Error(`${res.status} ${url}`);
    await sleep(4000 * (i + 1)); // public API rate limit backoff
  }
}

// CoinGecko Pro onchain API (Analyst key). Megafilter is Analyst-tier only.
// Official docs (docs.coingecko.com/reference/pools-megafilter and
// coingecko.com/learn/megafilter-endpoint): pool age filter is
// pool_created_hour_min / pool_created_hour_max, in HOURS of age
// (min = minimum age, max = maximum age). There is no pool_created_at_*
// filter; sending one is silently ignored and returns unfiltered pools.
const MAX_PAGES = 15;
const REQUEST_BUDGET_PER_WINDOW = 90; // per dex+age-window cap, so no window starves another; exhaustion => coverage incomplete, disclosed
const budget = new Map();
function spendBudget(key) { const n = (budget.get(key) || 0) + 1; budget.set(key, n); return n <= REQUEST_BUDGET_PER_WINDOW; }
export async function fetchMegafilterWindow({ dex, ageHoursMin, ageHoursMax, now = new Date(), budgetKey = dex, maxPages = MAX_PAGES }) {
  const out = [];
  let truncated = false;
  for (let page = 1; page <= maxPages; page++) {
    if (!spendBudget(budgetKey)) { truncated = true; break; }
    const q = new URLSearchParams({
      page: String(page),
      networks: 'solana',
      dexes: dex,
      pool_created_hour_min: String(ageHoursMin),
      pool_created_hour_max: String(ageHoursMax),
      sort: 'pool_created_at_desc',
      include: 'base_token,dex',
    });
    const url = `https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter?${q}`;
    const data = await getJSON(url, { 'x-cg-pro-api-key': KEY });
    if (!Array.isArray(data?.data)) {
      throw new Error(`${dex}: megafilter response missing data array (unexpected envelope)`);
    }
    const pools = data.data;
    for (const pool of pools) {
      if (!pool?.attributes?.address || !Number.isFinite(Date.parse(pool?.attributes?.pool_created_at))) {
        throw new Error(`${dex}: megafilter pool missing address/pool_created_at`);
      }
    }
    out.push(...pools.map((p) => normalise(p, dex)));
    if (pools.length < 20) break;
    if (page === maxPages) truncated = true;
    await sleep(120);
  }
  // Validate every returned pool really is inside the requested age window
  // (1h slack for clock/rounding). Out-of-window data fails the ingest
  // loudly instead of silently poisoning the cohort denominator.
  for (const pool of out) {
    const ageH = (now - new Date(pool.createdAt)) / 36e5;
    if (!Number.isFinite(ageH) || ageH < ageHoursMin - 1 || ageH > ageHoursMax + 1) {
      throw new Error(`${dex}: pool ${pool.pool} age ${ageH.toFixed(1)}h outside window ${ageHoursMin}-${ageHoursMax}h`);
    }
  }
  return { pools: out, truncated };
}

// Fetch an age window completely: if pagination truncates, split the window
// in half and recurse (down to 6h slices) so the denominator is not silently
// capped. Coverage is recorded per dex/window either way.
export async function fetchMegafilterCohort({ dex, ageHoursMin, ageHoursMax, now = new Date(), budgetKey = `${dex}:${ageHoursMin}-${ageHoursMax}` }) {
  // Wide windows: probe 2 pages first. If that already truncates, split
  // instead of burning the budget re-fetching ancestors. Probe pools are
  // kept (deduped later) so no fetched data is thrown away.
  if (ageHoursMax - ageHoursMin > 24) {
    const probe = await fetchMegafilterWindow({ dex, ageHoursMin, ageHoursMax, now, budgetKey, maxPages: 2 });
    if (!probe.truncated) {
      return { pools: probe.pools, coverage: [{ dex, ageHoursMin, ageHoursMax, fetched: probe.pools.length, complete: true }] };
    }
    const mid = Math.round((ageHoursMin + ageHoursMax) / 2);
    const a = await fetchMegafilterCohort({ dex, ageHoursMin, ageHoursMax: mid, now, budgetKey });
    const b = await fetchMegafilterCohort({ dex, ageHoursMin: mid, ageHoursMax, now, budgetKey });
    return { pools: [...probe.pools, ...a.pools, ...b.pools], coverage: [...a.coverage, ...b.coverage] };
  }
  const leaf = await fetchMegafilterWindow({ dex, ageHoursMin, ageHoursMax, now, budgetKey });
  return { pools: leaf.pools, coverage: [{ dex, ageHoursMin, ageHoursMax, fetched: leaf.pools.length, complete: !leaf.truncated }] };
}

// Public GeckoTerminal API (no key). Same onchain dataset family.
export async function fetchGeckoTerminalDexPools(dex, pages = 3) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const url = `https://api.geckoterminal.com/api/v2/networks/solana/dexes/${dex}/pools?page=${page}&include=base_token`;
    const data = await getJSON(url);
    if (!Array.isArray(data?.data)) throw new Error(`${dex}: GeckoTerminal response missing data array`);
    const pools = data.data;
    for (const pool of pools) {
      if (!pool?.attributes?.address || !Number.isFinite(Date.parse(pool?.attributes?.pool_created_at))) {
        throw new Error(`${dex}: GeckoTerminal pool missing address/pool_created_at`);
      }
    }
    const included = indexIncluded(data.included || []);
    out.push(...pools.map((p) => normalise(p, dex, included)));
    if (pools.length < 20) break;
    await sleep(2200); // public rate limit courtesy
  }
  return out;
}

export async function fetchOhlcvDay(poolAddress, limit = 60) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${poolAddress}/ohlcv/day?limit=${limit}`;
  const data = await getJSON(url);
  return data?.data?.attributes?.ohlcv_list || [];
}

function indexIncluded(included) {
  const map = {};
  for (const item of included) map[`${item.type}:${item.id}`] = item;
  return map;
}

export function normalise(p, dex, included = {}) {
  const a = p.attributes || {};
  const baseRef = p.relationships?.base_token?.data;
  const base = baseRef ? included[`${baseRef.type}:${baseRef.id}`]?.attributes : null;
  const mint = base?.address || (baseRef?.id || '').replace(/^solana_/, '') || null;
  return {
    pool: a.address,
    dex,
    name: a.name || base?.name || 'unknown',
    symbol: base?.symbol || (a.name || '').split('/')[0].trim(),
    mint,
    createdAt: a.pool_created_at,
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    tx24h: (a.transactions?.h24?.buys || 0) + (a.transactions?.h24?.sells || 0),
  };
}

const num = (v) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0 ? null : n; };

export async function buildDataset(now = new Date()) {
  const mode = KEY ? 'coingecko-megafilter' : 'geckoterminal-demo';
  const pools = [];
  const errors = [];
  const coverage = [];
  const queue = [...LAUNCHPADS];
  async function worker() {
   while (queue.length) {
    const lp = queue.shift();
    try {
      if (KEY) {
        // Slice by age window so old cohorts are sampled too — a single
        // 45-day pull sorted newest-first truncates before reaching them.
        // Oldest windows first: they carry the 7d+/30d+ horizons, so the request
        // budget must not be eaten by the high-volume young windows.
        const windowsDays = [[30, 45], [14, 30], [7, 14], [3, 7], [1, 3], [0, 1]];
        for (const [lo, hi] of windowsDays) {
          const r = await fetchMegafilterCohort({ dex: lp.id, ageHoursMin: lo * 24, ageHoursMax: hi * 24, now });
          pools.push(...r.pools);
          coverage.push(...r.coverage);
        }
      } else {
        const got = await fetchGeckoTerminalDexPools(lp.id, 3);
        pools.push(...got);
        coverage.push({ dex: lp.id, ageHoursMin: null, ageHoursMax: null, fetched: got.length, complete: false, note: 'demo snapshot, not a cohort' });
      }
    } catch (e) {
      errors.push(`${lp.id}: ${e.message}`);
      coverage.push({ dex: lp.id, ageHoursMin: null, ageHoursMax: null, fetched: 0, complete: false, error: e.message });
    }
    console.log(`fetched ${lp.id}: pools so far ${pools.length}`);
   }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  // Dedupe by pool address, keep first.
  const seen = new Set();
  const deduped = pools.filter((p) => p.pool && !seen.has(p.pool) && seen.add(p.pool));
  const completedAt = new Date().toISOString();
  return {
    generatedAt: completedAt, // fetch completion; ages measured here
    fetchStartedAt: now.toISOString(),
    fetchCompletedAt: completedAt,
    mode,
    source: KEY
      ? 'CoinGecko API onchain Megafilter (Analyst)'
      : 'GeckoTerminal public API snapshot (CoinGecko onchain) — demo data, add COINGECKO_API_KEY for backward cohorts',
    launchpads: LAUNCHPADS,
    pools: deduped,
    coverage,
    coverageComplete: errors.length === 0 && coverage.length > 0 &&
      LAUNCHPADS.every((lp) => coverage.some((c) => c.dex === lp.id)) &&
      coverage.every((c) => c.complete),
    errors,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ds = await buildDataset();
  const out = new URL('../data/dataset.json', import.meta.url).pathname;
  if (ds.errors.length && existsSync(out)) {
    console.error(`REFUSING to overwrite existing dataset: ingest errors: ${ds.errors.join(' | ')}`);
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(ds, null, 1));
  console.log(`mode=${ds.mode} pools=${ds.pools.length} errors=${ds.errors.length} coverageComplete=${ds.coverageComplete}`);
  for (const lp of LAUNCHPADS) {
    console.log(lp.id, ds.pools.filter((p) => p.dex === lp.id).length);
  }
  if (ds.errors.length) console.log('errors:', ds.errors.join(' | '));
}
