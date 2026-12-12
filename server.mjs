// Launchpad Half-Life — zero-dependency Node server.
// Serves the dashboard, the dataset, and a small OHLCV proxy (avoids CORS
// and keeps any API key server-side; the key is never sent to the browser).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 4173;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const ohlcvCache = new Map();
const ohlcvInflight = new Map();
const ohlcvHits = new Map();
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/dataset') {
      const body = await readFile(join(root, 'data/dataset.json')).catch(() => readFile(join(root, 'dataset.json')));
      return send(res, 200, body, 'application/json');
    }
    if (url.pathname === '/api/ohlcv') {
      const pool = url.searchParams.get('pool') || '';
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool)) return send(res, 400, '{"error":"bad pool"}', 'application/json');
      const ip = req.socket.remoteAddress || 'unknown';
      const nowMs = Date.now();
      const hits = (ohlcvHits.get(ip) || []).filter((t) => nowMs - t < 60_000);
      if (hits.length >= 30) return send(res, 429, '{"error":"rate limited"}', 'application/json');
      hits.push(nowMs); ohlcvHits.set(ip, hits);
      const cached = ohlcvCache.get(pool);
      if (cached && nowMs - cached.at < 300_000) return send(res, cached.status, cached.body, 'application/json');
      if (!ohlcvInflight.has(pool)) {
        ohlcvInflight.set(pool, (async () => {
          try {
            const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/day?limit=60`,
              { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
            const body = await r.text();
            if (r.ok) ohlcvCache.set(pool, { at: Date.now(), status: r.status, body });
            return { status: r.status, body };
          } catch {
            return { status: 502, body: '{"error":"upstream OHLCV unavailable"}' };
          } finally { ohlcvInflight.delete(pool); }
        })());
      }
      const { status, body } = await ohlcvInflight.get(pool);
      return send(res, status, body, 'application/json');
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = normalize(join(root, 'public', path));
    if (!file.startsWith(join(root, 'public'))) return send(res, 403, 'forbidden', 'text/plain');
    const body = await readFile(file);
    return send(res, 200, body, TYPES[extname(file)] || 'application/octet-stream');
  } catch {
    return send(res, 404, 'not found', 'text/plain');
  }
});

function send(res, code, body, type) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

server.listen(PORT, () => console.log(`Launchpad Half-Life at http://localhost:${PORT}`));
