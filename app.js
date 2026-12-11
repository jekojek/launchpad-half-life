import { launchpadStats, headlineInsights, survivalAt, isAlive, ageDays, DEFAULT_THRESHOLDS } from '/survival.mjs';

const $ = (s) => document.querySelector(s);
const fmt$ = (v) => v === null || v === undefined ? '—' : '$' + Math.round(v).toLocaleString('en-US');
const pct = (r) => r === null ? '—' : (r * 100).toFixed(0) + '%';
const COLORS = ['#14f195', '#9945ff', '#ffb454', '#4cc9f0', '#ff7a7a', '#f72585', '#b8f135'];

let ds = null;
let thresholds = { ...DEFAULT_THRESHOLDS };
let snapshotNow = new Date(); // ages measured at dataset generation, not view time

async function load() {
  ds = await (await fetch('./dataset.json')).json();
  snapshotNow = new Date(ds.generatedAt);
  if (ds.mode !== 'coingecko-megafilter') {
    const b = $('#modeBanner');
    b.hidden = false;
    b.textContent = 'Demo snapshot mode: live GeckoTerminal data (CoinGecko onchain). Add COINGECKO_API_KEY (Analyst) and re-run the fetch script for full backward cohorts via the Megafilter endpoint. Survival below is an upper bound — see Methodology.';
  }
  $('#generatedAt').textContent = `Dataset generated ${new Date(ds.generatedAt).toLocaleString()} · ${ds.pools.length} pools · source: ${ds.source}`;
  const sel = $('#dexFilter');
  for (const lp of ds.launchpads) sel.insertAdjacentHTML('beforeend', `<option value="${lp.id}">${lp.name}</option>`);
  render();
}

function render() {
  const stats = launchpadStats(ds.pools, ds.launchpads, thresholds, snapshotNow);
  renderHero(stats);
  renderChart(stats);
  renderStats(stats);
  renderPools();
}

function renderHero(stats) {
  const d7 = survivalAt(ds.pools, 7, thresholds, snapshotNow);
  const d30 = survivalAt(ds.pools, 30, thresholds, snapshotNow);
  const insights = headlineInsights(stats);
  $('#hero').innerHTML = `
    <div class="card"><div class="big">${pct(d7.rate)}</div><div class="label">of launches aged 7d+ still alive today (n=${d7.n}, ${d7.ci[0] === null ? 'no cohort yet' : '95% CI ' + pct(d7.ci[0]) + '–' + pct(d7.ci[1])})</div></div>
    <div class="card"><div class="big">${pct(d30.rate)}</div><div class="label">of launches aged 30d+ still alive today (n=${d30.n}, ${d30.ci[0] === null ? 'no cohort yet' : '95% CI ' + pct(d30.ci[0]) + '–' + pct(d30.ci[1])})</div></div>
    <div class="card"><div class="big">${ds.pools.length}</div><div class="label">Solana launches observed across ${ds.launchpads.length} launchpads</div></div>
    ${insights.map((i) => `<div class="insight">💡 ${i}</div>`).join('')}`;
}

function renderChart(stats) {
  const W = 920, H = 300, pad = 44;
  const xs = [1, 3, 7, 14, 30];
  const x = (d) => pad + (Math.log(d) / Math.log(30)) * (W - pad * 2);
  const y = (r) => H - pad - r * (H - pad * 2);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Survival curves by launchpad">`;
  for (const r of [0, 0.25, 0.5, 0.75, 1]) {
    svg += `<line x1="${pad}" y1="${y(r)}" x2="${W - pad}" y2="${y(r)}" stroke="#1f2a38"/><text x="6" y="${y(r) + 4}" fill="#93a4b5" font-size="12">${r * 100}%</text>`;
  }
  for (const d of xs) svg += `<text x="${x(d) - 8}" y="${H - 14}" fill="#93a4b5" font-size="12">${d}d</text>`;
  stats.forEach((s, i) => {
    const pts = s.curve.filter((c) => c.rate !== null && c.n >= 3);
    if (pts.length < 2) return;
    const d = pts.map((c, j) => `${j ? 'L' : 'M'}${x(c.horizonDays).toFixed(1)},${y(c.rate).toFixed(1)}`).join(' ');
    svg += `<path d="${d}" fill="none" stroke="${COLORS[i % COLORS.length]}" stroke-width="2.5"/>`;
    for (const c of pts) svg += `<circle cx="${x(c.horizonDays)}" cy="${y(c.rate)}" r="3.5" fill="${COLORS[i % COLORS.length]}"><title>${s.name} day ${c.horizonDays}: ${pct(c.rate)} (n=${c.n})</title></circle>`;
    const last = pts[pts.length - 1];
    svg += `<text x="${x(last.horizonDays) + 8}" y="${y(last.rate) + 4}" fill="${COLORS[i % COLORS.length]}" font-size="13">${s.name}</text>`;
  });
  $('#chart').innerHTML = svg + '</svg>';
}

function renderStats(stats) {
  const cell = (c) => c && c.n ? `${pct(c.rate)} <span class="note">(${c.alive}/${c.n})</span>` : '—';
  $('#statsTable').innerHTML = `
    <thead><tr><th>Launchpad</th><th>Observed</th><th>Alive 1d</th><th>Alive 7d</th><th>Alive 30d</th><th>Half-life</th><th>Median reserve</th><th>Median 24h vol</th></tr></thead>
    <tbody>${stats.map((s) => `<tr data-dex="${s.id}">
      <td>${s.name}</td><td>${s.observed}</td>
      <td>${cell(s.curve[0])}</td><td>${cell(s.curve[2])}</td><td>${cell(s.curve[4])}</td>
      <td>${s.halfLifeDays === null ? '—' : '~' + s.halfLifeDays.toFixed(1) + 'd'}</td>
      <td>${fmt$(s.medianReserveUsd)}</td><td>${fmt$(s.medianVolume24hUsd)}</td></tr>`).join('')}
    </tbody>`;
  document.querySelectorAll('#statsTable tbody tr').forEach((tr) =>
    tr.addEventListener('click', () => { $('#dexFilter').value = tr.dataset.dex; renderPools(); }));
}

function renderPools() {
  const dex = $('#dexFilter').value;
  const minAge = Number($('#ageFilter').value);
  const q = $('#search').value.toLowerCase();
  const rows = ds.pools
    .filter((p) => (!dex || p.dex === dex) && (ageDays(p, snapshotNow) ?? 0) >= minAge &&
      (!q || (p.symbol || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0))
    .slice(0, 100);
  $('#poolTable').innerHTML = `
    <thead><tr><th>Token</th><th>Launchpad</th><th>Age</th><th>Reserve</th><th>24h volume</th><th>FDV</th><th>Status</th></tr></thead>
    <tbody>${rows.map((p) => `<tr data-pool="${escapeHtml(p.pool)}">
      <td>${escapeHtml(p.symbol || p.name)}</td><td>${lpName(p.dex)}</td>
      <td>${ageDays(p, snapshotNow) === null ? '—' : ageDays(p, snapshotNow).toFixed(1) + 'd'}</td>
      <td>${fmt$(p.reserveUsd)}</td><td>${fmt$(p.volume24hUsd)}</td><td>${fmt$(p.fdvUsd)}</td>
      <td class="${isAlive(p, thresholds) === true ? 'alive' : 'dead'}">${isAlive(p, thresholds) === null ? 'reserve unknown' : isAlive(p, thresholds) ? 'alive' : 'below threshold'}</td></tr>`).join('')}
    </tbody>`;
  document.querySelectorAll('#poolTable tbody tr').forEach((tr) =>
    tr.addEventListener('click', () => openDrawer(tr.dataset.pool)));
}

const lpName = (id) => ds.launchpads.find((l) => l.id === id)?.name || id;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function openDrawer(poolAddr) {
  const p = ds.pools.find((x) => x.pool === poolAddr);
  if (!p) return;
  $('#drawer').hidden = false;
  $('#drawerBody').innerHTML = `<h2>${escapeHtml(p.symbol || p.name)}</h2>
    <div class="kv"><span>Launchpad</span><span>${lpName(p.dex)}</span></div>
    <div class="kv"><span>Launched</span><span>${p.createdAt ? new Date(p.createdAt).toLocaleString() : '—'}</span></div>
    <div class="kv"><span>Age</span><span>${ageDays(p, snapshotNow)?.toFixed(1)} days</span></div>
    <div class="kv"><span>Reserve</span><span>${fmt$(p.reserveUsd)}</span></div>
    <div class="kv"><span>24h volume</span><span>${fmt$(p.volume24hUsd)}</span></div>
    <div class="kv"><span>Status</span><span class="${isAlive(p, thresholds) === true ? 'alive' : 'dead'}">${isAlive(p, thresholds) === null ? 'reserve unknown' : isAlive(p, thresholds) ? 'alive' : 'below threshold'}</span></div>
    <p>
      ${p.mint ? `<a target="_blank" rel="noopener" href="https://solscan.io/token/${escapeHtml(p.mint)}">Token on Solscan ↗</a><br>` : ''}
      <a target="_blank" rel="noopener" href="https://www.geckoterminal.com/solana/pools/${escapeHtml(p.pool)}">Pool on GeckoTerminal ↗</a>
    </p>
    <h3>Daily close (CoinGecko onchain OHLCV)</h3><div id="spark">Loading…</div>`;
  try {
    const data = await (await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${p.pool}/ohlcv/day?limit=60`, { headers: { accept: 'application/json' } })).json();
    const list = (data?.data?.attributes?.ohlcv_list || []).slice().reverse();
    $('#spark').innerHTML = list.length ? sparkline(list.map((c) => c[4])) : 'No OHLCV history returned for this pool.';
  } catch { $('#spark').textContent = 'OHLCV unavailable right now (rate limit?).'; }
}

function sparkline(values) {
  const W = 380, H = 110, max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1 || 1)) * W},${H - ((v - min) / (max - min || 1)) * (H - 8) - 4}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%"><polyline points="${pts}" fill="none" stroke="#14f195" stroke-width="2"/></svg>
    <p class="note">${values.length} daily candles · last close $${values[values.length - 1]}</p>`;
}

$('#drawerClose').addEventListener('click', () => ($('#drawer').hidden = true));
$('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') $('#drawer').hidden = true; });

for (const [range, val, key] of [['#resRange', '#resVal', 'minReserveUsd'], ['#volRange', '#volVal', 'minVolumeUsd']]) {
  $(range).addEventListener('input', (e) => {
    thresholds[key] = Number(e.target.value);
    $(val).textContent = thresholds[key].toLocaleString('en-US');
    render();
  });
}
for (const id of ['#dexFilter', '#ageFilter']) $(id).addEventListener('change', renderPools);
$('#search').addEventListener('input', renderPools);

$('#shareBtn').addEventListener('click', async () => {
  const stats = launchpadStats(ds.pools, ds.launchpads, thresholds, snapshotNow);
  const d7 = survivalAt(ds.pools, 7, thresholds, snapshotNow);
  const text = `◐ Launchpad Half-Life: only ${pct(d7.rate)} of observed Solana launches are still of launches aged 7d+ still alive today (n=${d7.n}).\n` +
    headlineInsights(stats).join('\n') +
    `\nData: CoinGecko onchain. Methodology + live dashboard: ${location.href}`;
  try { await navigator.clipboard.writeText(text); $('#shareBtn').textContent = 'Copied ✓'; }
  catch { prompt('Copy your share card:', text); }
  setTimeout(() => ($('#shareBtn').textContent = 'Copy share card'), 2000);
});

// Read-only Solana wallet connect (Phantom). Never requests signing.
$('#walletBtn').addEventListener('click', async () => {
  const provider = window.solana;
  if (!provider?.isPhantom) { alert('Phantom wallet not detected. Install Phantom to connect (read-only, no signing).'); return; }
  try {
    const resp = await provider.connect({ onlyIfTrusted: false });
    const addr = resp.publicKey.toString();
    $('#walletBtn').textContent = `Connected ${addr.slice(0, 4)}…${addr.slice(-4)} (read-only)`;
  } catch { /* user declined */ }
});

load().catch((e) => { document.body.insertAdjacentHTML('afterbegin', `<div class="banner">Failed to load dataset: ${e.message}. Run: node scripts/fetch-data.mjs</div>`); });
