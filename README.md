# Launchpad Half-Life

**Long Tail hackathon (CoinGecko API × Superteam) — Analytics, Data & Media track.**

Most Solana launches die. This dashboard measures *how fast*, and *where*:
still-alive rates for pools aged 1/3/7/14/30+ days and liquidity half-life for every major
Solana launchpad (pump.fun, Raydium LaunchLab, Meteora DBC, bags.fm,
boop.fun, moonit, daos.fun), with adjustable "alive" thresholds, Wilson
confidence intervals, per-token detail with OHLCV, and a one-click share card.

> Built during the hackathon window (started 12 Dec 2026 WIB / 11 Dec UTC). No pre-existing
> project is reused; the survival methodology, ingestion, and UI are new.

## Quick start (no install, no key, no signup)

```bash
node server.mjs          # http://localhost:4173
node scripts/verify.mjs  # end-to-end smoke test, exits 0 on pass
node test/survival.test.mjs
```

Zero dependencies. Node ≥ 18 only.

## Full cohort mode (CoinGecko Analyst key)

```bash
cp .env.example .env     # put COINGECKO_API_KEY=... in your shell env
COINGECKO_API_KEY=your_key node scripts/fetch-data.mjs
node server.mjs
```

With a key, ingestion switches to true backward cohorts via the CoinGecko
onchain **Megafilter** endpoint. Without a key it uses a live public
GeckoTerminal snapshot, labelled in the UI as demo data.

## How CoinGecko API is used

CoinGecko data is the product — every pool, reserve, volume, and candle:

- **Megafilter (Analyst, key only):** `GET https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter?networks=solana&dexes=<launchpad>&pool_created_hour_min=…&pool_created_hour_max=…`
  pulls pools by creation-age window (hours, per official docs; every
  returned pool is validated against the window and out-of-window data
  fails the ingest) so pools aged 7d+/30d+ can be checked for activity
  today, not after waiting a month. Truncated windows are split and
  re-fetched; per-window coverage is recorded in the dataset. Header
  `x-cg-pro-api-key`, read from the environment only; the key never reaches
  the browser or this repo.
- **GeckoTerminal public API (keyless demo):** `/networks/solana/dexes/{dex}/pools`
  for the live snapshot and `/networks/solana/pools/{pool}/ohlcv/day` for
  per-token daily candles (proxied server-side).
- Attribution is shown in the footer of every page.

## How Solana is used

- Everything is Solana-scoped: pools, mints, and launchpad DEXes on the
  `solana` network; each token links to its Solscan mint page and its
  GeckoTerminal pool page.
- Optional read-only Phantom wallet connect (address display only — the app
  never requests a signature or transaction).

## Methodology & assumptions — read before trusting the numbers

- **Alive** = reserve ≥ $1,000 **and** 24h volume ≥ $100 by default. Both
  thresholds are sliders in the UI; rankings that flip when you nudge them
  are not real rankings, and the app lets you see that.
- **Curve definition:** share of pools at least X days old that are still
  alive today (cross-sectional estimate, not tracked death times).
- **Half-life** = interpolated age where that cross-sectional curve crosses
  50% (not a tracked death time); shown as <1d when already below 50% at
  the first horizon, and withheld when the curve is non-monotonic.
- **Uncertainty:** every rate carries its cohort size n and a Wilson 95%
  interval. Small-n launchpads are shown, not hidden.
- **Demo-mode bias:** snapshot ingestion over-observes pools that are still
  listed/active, so demo rates are biased upward (not a guaranteed bound).
  Megafilter mode samples by creation-age window, but whether every dead
  pool remains indexed upstream is not proven — denominators are observed
  cohorts, not a census. Missing/invalid reserve or volume is excluded as
  unknown (and counted), never as dead.
- Not financial advice.

## Judging criteria — how this maps

- **Usefulness:** creators choosing where to launch and traders deciding how
  long to hold get one comparable number per launchpad, updated from live data.
- **CoinGecko data at work:** the Analyst-only Megafilter cohort query is the
  core measurement; OHLCV drives token detail.
- **Execution:** zero-dependency, runs from this README, `verify.mjs` proves
  the path end to end.
- **Solana integration:** Solana-only onchain data, Solscan links, read-only
  Phantom connect.
- **Design & demo:** one screen answers the question; share card exports the
  headline insight in one click.

## Screenshots

![Dashboard](screenshots/01-dashboard.png)
![Survival curves](screenshots/02-survival-curves.png)
![Observed launches](screenshots/03-observed-launches.png)
![Token drawer with CoinGecko OHLCV](screenshots/04-token-drawer.png)

Live demo: https://jekojek.github.io/launchpad-half-life/ (static snapshot of the
12,426-pool Megafilter dataset; the local server mode above re-fetches live data).

## Data & attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api) (onchain /
GeckoTerminal). Demo dataset snapshot generated 2026-12-12.
