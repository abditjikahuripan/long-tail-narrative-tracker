// Narrative Rotation Tracker — server
// Node 22 + Express. Proxies ALL CoinGecko calls server-side (the browser
// never talks to CoinGecko directly), with a 60s upstream cache, polite
// throttling, a 429 retry + stale-on-error, and a 5-minute server cache for
// the rotation response. No API key is required to run (free demo mode).
// If COINGECKO_API_KEY is set in .env, the Pro base URL + header are used
// and key-gated onchain enrichment is attempted for the top movers.
// The key NEVER leaves the server. Never fabricate numbers: any endpoint
// that fails is recorded in `unavailable` with a reason, and partial data
// is returned instead of failing the whole response.
'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');

// ---------- tiny .env loader (no dependency) ----------
(function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
})();

const PORT = Number(process.env.PORT || 3000);
const API_KEY = (process.env.COINGECKO_API_KEY || '').trim();
const MODE = API_KEY ? 'pro' : 'demo';
const CG_BASE = API_KEY
  ? 'https://pro-api.coingecko.com/api/v3'
  : 'https://api.coingecko.com/api/v3';
const SOLANA_RPC_PRIMARY = (process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').trim();

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '64kb' }));

// ---------- upstream fetch: 60s cache + throttle + stale-on-429 ----------
// (Proven pattern from LongTail Scout.)
const CACHE_TTL_MS = 60_000;
const cache = new Map(); // url -> { at, status, body }
let lastCgCallAt = 0;
const CG_MIN_GAP_MS = MODE === 'pro' ? 300 : 2000; // free demo API is ~5-15 calls/min

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Attach cache metadata WITHOUT breaking arrays: object spread on an array
// turns it into a plain object (Array.isArray fails) — so arrays get a copy
// with extra properties instead.
function withMeta(body, cached, status, stale = false) {
  if (Array.isArray(body)) {
    const out = [...body];
    out._cached = cached; out._status = status; if (stale) out._stale = true;
    return out;
  }
  return { ...body, _cached: cached, _status: status, ...(stale ? { _stale: true } : {}) };
}

async function cgFetch(endpoint, { force = false } = {}) {
  const url = CG_BASE + endpoint;
  const now = Date.now();
  const hit = cache.get(url);
  if (!force && hit && now - hit.at < CACHE_TTL_MS) {
    return withMeta(hit.body, true, hit.status);
  }
  // polite throttle between upstream calls
  const gap = Date.now() - lastCgCallAt;
  if (gap < CG_MIN_GAP_MS) await sleep(CG_MIN_GAP_MS - gap);
  lastCgCallAt = Date.now();
  const headers = { Accept: 'application/json', 'User-Agent': 'Narrative-Rotation-Tracker/1.0' };
  if (API_KEY) headers['x-cg-pro-api-key'] = API_KEY;
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    if (hit) return withMeta(hit.body, true, hit.status, true);
    throw new Error(`Network error reaching CoinGecko (${endpoint}): ${e.message}`);
  }
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  if (res.status === 429) {
    // one retry after a pause; otherwise serve stale cache if we have it
    await sleep(6000);
    lastCgCallAt = Date.now();
    try {
      const res2 = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      const text2 = await res2.text();
      let body2; try { body2 = JSON.parse(text2); } catch { body2 = { raw: text2.slice(0, 500) }; }
      if (res2.ok) {
        cache.set(url, { at: Date.now(), status: res2.status, body: body2 });
        return withMeta(body2, false, res2.status);
      }
      if (hit) return withMeta(hit.body, true, hit.status, true);
      const err = new Error(`CoinGecko rate limit (429) on ${endpoint}. Please wait a minute and retry.`);
      err.status = 429; err.endpoint = endpoint; throw err;
    } catch (e) {
      if (e.status === 429) throw e;
      if (hit) return withMeta(hit.body, true, hit.status, true);
      throw e;
    }
  }
  if (!res.ok) {
    const err = new Error(
      body?.status?.error_message
        ? `CoinGecko ${res.status} on ${endpoint}: ${body.status.error_message}`
        : `CoinGecko ${res.status} on ${endpoint}`
    );
    err.status = res.status; err.endpoint = endpoint; err.body = body;
    throw err;
  }
  cache.set(url, { at: Date.now(), status: res.status, body });
  return withMeta(body, false, res.status);
}

// ---------- Solana public RPC (free, no key) ----------
// Only getAccountInfo (verify a mint exists) is used. RPC failure is never
// fatal — it is recorded as unavailable.
const SOLANA_RPCS = [...new Set([
  SOLANA_RPC_PRIMARY,
  'https://solana-rpc.publicnode.com',
  'https://rpc.ankr.com/solana',
  'https://api.mainnet-beta.solana.com',
])];
async function solRpc(method, params, retries = 2, timeoutMs = 15000) {
  let lastErr = null;
  for (const rpcUrl of SOLANA_RPCS) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const j = await res.json();
        if (j.error) throw new Error(`Solana RPC ${method}: ${j.error.message || JSON.stringify(j.error)}`);
        return j.result;
      } catch (e) {
        lastErr = e;
        if (attempt < retries) await sleep(1200 * (attempt + 1));
      }
    }
  }
  throw lastErr;
}

// Returns true if the address is an SPL token mint on Solana mainnet.
async function isMintOnChain(mint) {
  const acc = await solRpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
  return acc?.value?.data?.parsed?.type === 'mint';
}

// ---------- helpers ----------
function num(x) { const n = Number(x); return Number.isFinite(n) ? n : null; }
function round(x, digits = 2) {
  if (x == null || !Number.isFinite(x)) return null;
  const p = 10 ** digits;
  return Math.round(x * p) / p;
}
function fmtUsd(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  if (a >= 1) return `${sign}$${a.toFixed(2)}`;
  if (a >= 0.01) return `${sign}$${a.toFixed(4)}`;
  return `${sign}$${a.toExponential(2)}`;
}
function fmtPct(n, digits = 1) { return n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(digits) + '%'; }
function fmtPp(n, digits = 2) { return n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(digits) + 'pp'; }

// ---------- tracked narratives (8, exact CoinGecko category ids) ----------
const NARRATIVES = [
  { id: 'artificial-intelligence', name: 'Artificial Intelligence (AI)' },
  { id: 'depin', name: 'DePIN' },
  { id: 'real-world-assets-rwa', name: 'Real World Assets (RWA)' },
  { id: 'meme-token', name: 'Meme' },
  { id: 'gaming', name: 'Gaming / GameFi' },
  { id: 'decentralized-finance-defi', name: 'DeFi' },
  { id: 'decentralized-exchange', name: 'DEX' },
  { id: 'payment-solutions', name: 'Payments' },
];

// Stablecoins / wrapped / staked tokens excluded from the Solana movers list.
const STABLE_DENYLIST = new Set([
  'tether', 'usd-coin', 'usds', 'dai', 'first-digital-usd', 'paypal-usd',
  'ethena-usde', 'wrapped-bitcoin', 'wrapped-steth', 'wrapped-solana',
  'lido-staked-sol', 'jito-staked-sol', 'marinade-staked-sol',
  'binance-staked-sol', 'ondo-us-dollar-yield', 'open-usd',
  'hashnote-usyc', 'ethena-staked-usde',
]);

const ANOMALY_THRESHOLD_PCT = 20;
const ANOMALY_TEXT = '24h move ≥20% — likely a reclassification or new listing, not organic price movement. Treat with caution.';
const METHODOLOGY = 'Share = narrative market cap / sum of the 8 tracked narratives (share of tracked narratives, never share of crypto). '
  + '7d share change is an estimate from per-coin 7d price moves (top 20 coins): each coin’s cap 7d ago is estimated as market_cap_now / (1 + 7d price change/100), summed per narrative. '
  + 'Momentum labels (ROTATING IN ≥ +0.50pp, ROTATING OUT ≤ −0.50pp, else STABLE) are our own computation, not CoinGecko data. '
  + 'A 24h move of ≥20% is flagged as a likely reclassification or new listing. Solana overlap is the share of a narrative’s top-20 coins that are also in the Solana ecosystem top 100.';

const ESTIMATE_LABEL = '7d share change is an estimate from per-coin 7d price moves (top 20 coins)';

// ---------- rotation build (5-minute server cache) ----------
const ROTATION_TTL_MS = 5 * 60 * 1000;
let rotationCache = null; // { at, body }

async function buildRotation() {
  const unavailable = [];
  const sources = [];
  const tStart = Date.now();

  // 1) Global context — never fatal.
  let global = { total_mcap_usd: null, total_volume_24h_usd: null, btc_dominance_pct: null };
  try {
    const g = await cgFetch('/global');
    sources.push('GET /global');
    const d = g?.data || {};
    global = {
      total_mcap_usd: num(d.total_market_cap?.usd),
      total_volume_24h_usd: num(d.total_volume?.usd),
      btc_dominance_pct: num(d.market_cap_percentage?.btc),
    };
  } catch (e) {
    unavailable.push({ what: 'Global market context (/global)', reason: e.message });
  }

  // 2) Category table — the per-narrative market cap / 24h change / volume.
  // Total failure here is fatal (no narrative data at all); a partial table
  // (some narratives missing) is handled below by skipping those narratives.
  let categories = null;
  try {
    const cats = await cgFetch('/coins/categories?order=market_cap_desc');
    sources.push('GET /coins/categories?order=market_cap_desc');
    categories = Array.isArray(cats) ? cats : [];
  } catch (e) {
    const err = new Error(`Could not load narrative categories: ${e.message}`);
    err.unavailable = [...unavailable, { what: 'Narrative categories (/coins/categories)', reason: e.message }];
    throw err;
  }
  const catById = new Map(categories.map((c) => [c.id, c]));

  // 3) Solana ecosystem top 100 (1 call) — overlap set + movers source.
  let solanaTop100 = [];
  try {
    const sol = await cgFetch('/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=100&price_change_percentage=7d');
    sources.push('GET /coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=100&price_change_percentage=7d');
    solanaTop100 = Array.isArray(sol) ? sol : [];
  } catch (e) {
    unavailable.push({ what: 'Solana ecosystem top 100 (/coins/markets?category=solana-ecosystem)', reason: e.message });
  }
  const solanaIds = new Set(solanaTop100.map((r) => r.id));

  // 4) Per-narrative top-20 markets + computation.
  const narratives = [];
  for (const n of NARRATIVES) {
    const cat = catById.get(n.id);
    if (!cat) {
      unavailable.push({ what: `Narrative "${n.name}" (${n.id})`, reason: 'Category not present in the /coins/categories response.' });
      continue;
    }
    const mcap = num(cat.market_cap);
    const chg24h = num(cat.market_cap_change_24h);
    const vol24h = num(cat.volume_24h);
    if (mcap == null) {
      unavailable.push({ what: `Narrative "${n.name}" (${n.id})`, reason: 'CoinGecko returned a null market cap for this category — skipped (note: solana-ecosystem returns null mcap here, never use it from this endpoint).' });
      continue;
    }
    let topCoins = [];
    try {
      const mk = await cgFetch(`/coins/markets?vs_currency=usd&category=${encodeURIComponent(n.id)}&order=market_cap_desc&per_page=20&price_change_percentage=7d`);
      sources.push(`GET /coins/markets?vs_currency=usd&category=${n.id}&order=market_cap_desc&per_page=20&price_change_percentage=7d`);
      topCoins = (Array.isArray(mk) ? mk : []).map((r) => ({
        id: r.id,
        symbol: (r.symbol || '').toUpperCase(),
        name: r.name,
        market_cap_usd: num(r.market_cap),
        price_change_7d_pct: num(r.price_change_percentage_7d_in_currency),
      }));
    } catch (e) {
      unavailable.push({ what: `Top-20 coins for "${n.name}" (${n.id})`, reason: e.message });
      continue; // without top-20 coins there is no 7d estimate — skip the narrative honestly
    }

    // Estimated 7d-ago cap: sum over top-20 coins of mcap_now / (1 + pct_7d/100).
    // Coins with null pct_7d (or pct <= -100%, which would divide by <= 0)
    // are excluded from the estimate and counted.
    let est7d = 0;
    let excluded = 0;
    for (const c of topCoins) {
      if (c.market_cap_usd == null || c.price_change_7d_pct == null || c.price_change_7d_pct <= -100) {
        excluded += 1;
        continue;
      }
      est7d += c.market_cap_usd / (1 + c.price_change_7d_pct / 100);
    }

    // Solana overlap: intersect narrative top-20 ids with solana top-100 ids.
    const overlapCoins = topCoins.filter((c) => solanaIds.has(c.id));
    const overlapMcap = overlapCoins.reduce((s, c) => s + (c.market_cap_usd || 0), 0);

    const anomaly = (chg24h != null && Math.abs(chg24h) >= ANOMALY_THRESHOLD_PCT) ? ANOMALY_TEXT : null;

    narratives.push({
      id: n.id,
      name: n.name,
      market_cap_usd: mcap,
      market_cap_change_24h_pct: chg24h,
      volume_24h_usd: vol24h,
      _est_7d_usd: est7d,
      anomaly,
      solana_overlap: {
        count: overlapCoins.length,
        mcap_usd: round(overlapMcap, 2),
        share_of_narrative_pct: mcap > 0 ? round((overlapMcap / mcap) * 100, 2) : 0,
      },
      top_coins: topCoins,
      est_7d_coins_excluded: excluded,
    });
  }

  if (narratives.length === 0) {
    const err = new Error('No narrative data could be loaded from CoinGecko.');
    err.unavailable = unavailable;
    throw err;
  }

  // 5) Shares (denominator = sum of the narratives we actually loaded).
  const universeNow = narratives.reduce((s, n) => s + n.market_cap_usd, 0);
  const universe7d = narratives.reduce((s, n) => s + n._est_7d_usd, 0);
  for (const n of narratives) {
    const shareNow = universeNow > 0 ? (n.market_cap_usd / universeNow) * 100 : 0;
    const share7d = universe7d > 0 ? (n._est_7d_usd / universe7d) * 100 : 0;
    n.share_now_pct = round(shareNow, 2);
    n.share_7d_est_pct = round(share7d, 2);
    n.share_change_pp_7d = round(shareNow - share7d, 2);
    n.momentum = n.share_change_pp_7d >= 0.5 ? 'ROTATING IN'
      : n.share_change_pp_7d <= -0.5 ? 'ROTATING OUT' : 'STABLE';
    delete n._est_7d_usd;
  }
  // Sort narratives by share now desc (dashboard order).
  narratives.sort((a, b) => b.share_now_pct - a.share_now_pct);

  // 6) Top movers (Solana ecosystem top 50, ex-stables), ranked by absolute
  // 7d market-cap change = mcap_now − est_cap_7d_ago.
  const moverRows = [];
  for (const r of solanaTop100.slice(0, 50)) {
    if (STABLE_DENYLIST.has(r.id)) continue;
    // Dollar-pegged rule (general, not id-based): a coin trading between $0.95
    // and $1.25 with a near-flat 7d move is a pegged/yield-bearing dollar, not a
    // mover — yield tokens accrete above $1.00, so the band is wider than $1 ±2%.
    // Catches new stable variants the denylist has not seen yet.
    const price = num(r.current_price);
    const pct7dRaw = num(r.price_change_percentage_7d_in_currency);
    if (price != null && pct7dRaw != null && price >= 0.95 && price <= 1.25
      && Math.abs(pct7dRaw) < 1.0) continue;
    const mcap = num(r.market_cap);
    const pct7d = num(r.price_change_percentage_7d_in_currency);
    if (mcap == null || pct7d == null || pct7d <= -100) continue;
    const est7d = mcap / (1 + pct7d / 100);
    moverRows.push({
      id: r.id,
      symbol: (r.symbol || '').toUpperCase(),
      name: r.name,
      price_usd: num(r.current_price),
      market_cap_usd: mcap,
      price_change_7d_pct: round(pct7d, 2),
      cap_change_7d_usd: round(mcap - est7d, 2),
      solana_mint: null,
      onchain: null,
    });
  }
  const gainers = moverRows.filter((m) => m.cap_change_7d_usd > 0)
    .sort((a, b) => b.cap_change_7d_usd - a.cap_change_7d_usd).slice(0, 5);
  const losers = moverRows.filter((m) => m.cap_change_7d_usd < 0)
    .sort((a, b) => a.cap_change_7d_usd - b.cap_change_7d_usd).slice(0, 5);

  // 7) Onchain enrichment for top 3 gainers + top 3 losers only.
  const enrichTargets = [...gainers.slice(0, 3), ...losers.slice(0, 3)];
  for (const mover of enrichTargets) {
    mover.onchain = await enrichMover(mover, unavailable);
  }

  const onchainNote = MODE === 'pro'
    ? 'Onchain enrichment active (CoinGecko Pro): GT Score, top pool, pool 7d change and top-10 holder share for the top 3 gainers and top 3 losers. Mint addresses verified on the Solana RPC.'
    : 'Onchain enrichment unavailable in demo mode — it requires a CoinGecko Pro API key. Mint addresses are still looked up on CoinGecko and verified on the Solana RPC.';

  const body = {
    generated_at: new Date().toISOString(),
    mode: MODE,
    global,
    universe: {
      label: narratives.length === NARRATIVES.length ? '8 tracked narratives' : `${narratives.length} of 8 tracked narratives`,
      total_mcap_usd: round(universeNow, 2),
      total_mcap_usd_7d_est: round(universe7d, 2),
    },
    narratives,
    movers: { gainers, losers },
    onchain: { note: onchainNote },
    note: null, // filled below
    unavailable,
    methodology: METHODOLOGY + ' ' + ESTIMATE_LABEL + '.',
    sources,
  };

  if (narratives.length < NARRATIVES.length) {
    unavailable.push({
      what: 'Universe denominator',
      reason: `Only ${narratives.length} of 8 narratives loaded, so shares are computed over the ${narratives.length} available narratives, not all 8.`,
    });
  }

  body.note = buildWeeklyNote(body);
  body.took_ms = Date.now() - tStart;
  return body;
}

// ---------- onchain enrichment (top 3 gainers + top 3 losers only) ----------
async function enrichMover(mover, unavailable) {
  const reasons = [];
  const out = {
    gt_score: null,
    top_pool: null,
    pool_change_7d_pct: null,
    top10_holder_pct: null,
    mint_verified_on_rpc: false,
    unavailable_reason: null,
  };

  // Mint address from /coins/{id} (works in demo mode too).
  let mint = null;
  try {
    const c = await cgFetch(`/coins/${encodeURIComponent(mover.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
    mint = c?.platforms?.solana || null;
  } catch (e) {
    reasons.push(`Mint lookup failed: ${e.message}`);
  }
  mover.solana_mint = mint;
  if (!mint) {
    reasons.push('No Solana mint listed on CoinGecko for this token.');
    out.unavailable_reason = reasons.join(' ');
    return out;
  }

  // Verify the mint exists on Solana mainnet (RPC failure is never fatal).
  try {
    out.mint_verified_on_rpc = await isMintOnChain(mint);
    if (!out.mint_verified_on_rpc) reasons.push('Solana RPC: address is not an SPL token mint on mainnet.');
  } catch (e) {
    reasons.push(`Solana RPC mint check failed: ${e.message}`);
  }

  // Pro-only onchain data. In demo mode these endpoints return 401, so skip
  // them entirely and say so honestly instead of burning the free quota.
  if (!API_KEY) {
    reasons.push('Onchain enrichment (GT Score, top pool, pool 7d change, top-10 holders) requires a CoinGecko Pro API key — running in demo mode.');
    out.unavailable_reason = reasons.join(' ');
    return out;
  }

  // Token info (GT Score) + top pools.
  let topPoolId = null;
  try {
    const tok = await cgFetch(`/onchain/networks/solana/tokens/${mint}?include=top_pools`);
    const attr = tok?.data?.attributes || {};
    const g = num(attr.gt_score);
    out.gt_score = g == null ? null : Math.round(g * 10) / 10;
    const pools = tok?.data?.relationships?.top_pools?.data || [];
    if (pools.length) topPoolId = String(pools[0].id).replace(/^solana_/, '');
    if (out.gt_score == null) {
      // Fallback: the /info endpoint carries gt_score explicitly (proven in Scout).
      try {
        const info = await cgFetch(`/onchain/networks/solana/tokens/${mint}/info`);
        const g2 = num(info?.data?.attributes?.gt_score);
        if (g2 != null) out.gt_score = Math.round(g2 * 10) / 10;
      } catch { /* keep null, reason recorded below */ }
    }
    if (out.gt_score == null) reasons.push('GT Score not returned by the CoinGecko onchain token endpoint.');
  } catch (e) {
    reasons.push(`Token info failed: ${e.message}`);
  }

  // Top pool detail + 7d pool change from OHLCV (sorted ascending — the API
  // returns newest-first, so an unsorted computation comes out inverted).
  if (topPoolId) {
    try {
      const pd = await cgFetch(`/onchain/networks/solana/pools/${topPoolId}`);
      const a = pd?.data?.attributes || {};
      out.top_pool = {
        name: a.name || null,
        reserve_usd: num(a.reserve_in_usd),
        volume_24h_usd: num(a.volume_usd?.h24),
      };
    } catch (e) {
      reasons.push(`Top pool detail failed: ${e.message}`);
    }
    try {
      const ohlcv = await cgFetch(`/onchain/networks/solana/pools/${topPoolId}/ohlcv/day?aggregate=1&limit=8`);
      const rows = (ohlcv?.data?.attributes?.ohlcv_list || []).slice().sort((a, b) => a[0] - b[0]);
      const closes = rows.map((r) => Number(r[4])).filter((v) => v > 0);
      if (closes.length > 2) {
        out.pool_change_7d_pct = round(((closes[closes.length - 1] / closes[0]) - 1) * 100, 2);
      } else {
        reasons.push('Pool OHLCV returned too few daily candles to compute a 7d change.');
      }
    } catch (e) {
      reasons.push(`Pool OHLCV failed: ${e.message}`);
    }
  } else {
    reasons.push('No top pool returned for this token.');
  }

  // Top-10 holder share (Analyst+; may 401 on lower plans — honest null).
  try {
    const th = await cgFetch(`/onchain/networks/solana/tokens/${mint}/top_holders`);
    const hs = th?.data?.attributes?.holders || [];
    if (hs.length) {
      out.top10_holder_pct = round(hs.slice(0, 10).reduce((s, h) => s + Number(h.percentage || 0), 0), 2);
    } else {
      reasons.push('Top-holders endpoint returned no holders.');
    }
  } catch (e) {
    reasons.push(`Top holders failed: ${e.message}`);
  }

  out.unavailable_reason = reasons.length ? reasons.join(' ') : null;
  return out;
}

// ---------- weekly note (deterministic, built ONLY from computed numbers) ----------
function buildWeeklyNote(body) {
  const dateStr = new Date(body.generated_at).toISOString().slice(0, 10);
  const narr = body.narratives;
  const bullets = [];

  // Biggest share gainer / loser (by pp).
  const sortedByPp = [...narr].sort((a, b) => b.share_change_pp_7d - a.share_change_pp_7d);
  const topGainer = sortedByPp[0];
  const topLoser = sortedByPp[sortedByPp.length - 1];

  let headline;
  if (topGainer && topGainer.share_change_pp_7d >= 0.5) {
    headline = `${topGainer.name} leads the rotation: ${fmtPp(topGainer.share_change_pp_7d)} share this week`;
  } else if (topLoser && topLoser.share_change_pp_7d <= -0.5) {
    headline = `${topLoser.name} is bleeding share: ${fmtPp(topLoser.share_change_pp_7d)} this week`;
  } else {
    headline = 'Rotation is quiet this week — no narrative moved more than 0.50pp of share';
  }

  if (topGainer) {
    bullets.push(`${topGainer.name} gained the most share this week (${fmtPp(topGainer.share_change_pp_7d)}, now ${topGainer.share_now_pct.toFixed(1)}% of tracked narratives, market cap ${fmtUsd(topGainer.market_cap_usd)}).`);
  }
  if (topLoser && topLoser.id !== topGainer?.id) {
    bullets.push(`${topLoser.name} lost the most share this week (${fmtPp(topLoser.share_change_pp_7d)}, now ${topLoser.share_now_pct.toFixed(1)}% of tracked narratives).`);
  }

  // Momentum summary.
  const rotatingIn = narr.filter((n) => n.momentum === 'ROTATING IN').map((n) => n.name);
  const rotatingOut = narr.filter((n) => n.momentum === 'ROTATING OUT').map((n) => n.name);
  if (rotatingIn.length || rotatingOut.length) {
    const parts = [];
    if (rotatingIn.length) parts.push(`rotating in: ${rotatingIn.join(', ')}`);
    if (rotatingOut.length) parts.push(`rotating out: ${rotatingOut.join(', ')}`);
    bullets.push(`Momentum this week — ${parts.join('; ')}. (ROTATING IN ≥ +0.50pp, ROTATING OUT ≤ −0.50pp; our own computation.)`);
  } else {
    bullets.push('No narrative crossed the ±0.50pp momentum threshold this week — every tracked narrative is STABLE.');
  }

  // Biggest movers in / out (Solana, ex-stables).
  const g0 = body.movers.gainers[0];
  const l0 = body.movers.losers[0];
  if (g0) {
    bullets.push(`Biggest Solana gainer: ${g0.name} (${g0.symbol}) added ${fmtUsd(g0.cap_change_7d_usd)} of market cap in 7 days (${fmtPct(g0.price_change_7d_pct)}), now at ${fmtUsd(g0.market_cap_usd)}.`);
  }
  if (l0) {
    bullets.push(`Biggest Solana loser: ${l0.name} (${l0.symbol}) shed ${fmtUsd(l0.cap_change_7d_usd)} of market cap in 7 days (${fmtPct(l0.price_change_7d_pct)}), now at ${fmtUsd(l0.market_cap_usd)}.`);
  }

  // Solana overlap highlight.
  const byOverlap = [...narr].sort((a, b) => b.solana_overlap.share_of_narrative_pct - a.solana_overlap.share_of_narrative_pct);
  const topOverlap = byOverlap[0];
  if (topOverlap && topOverlap.solana_overlap.count > 0) {
    bullets.push(`Solana overlap is highest in ${topOverlap.name}: ${topOverlap.solana_overlap.count} of its top-20 coins are Solana-ecosystem tokens, worth ${fmtUsd(topOverlap.solana_overlap.mcap_usd)} (${topOverlap.solana_overlap.share_of_narrative_pct.toFixed(1)}% of the narrative).`);
  }

  // Anomaly flags.
  const anomalies = narr.filter((n) => n.anomaly);
  for (const a of anomalies) {
    bullets.push(`Caution — ${a.name} moved ${fmtPct(a.market_cap_change_24h_pct)} in 24h: ${a.anomaly}`);
  }

  // Global context line.
  if (body.global.total_mcap_usd != null) {
    const btc = body.global.btc_dominance_pct != null ? `, BTC dominance ${body.global.btc_dominance_pct.toFixed(1)}%` : '';
    bullets.push(`Context: total crypto market cap is ${fmtUsd(body.global.total_mcap_usd)}${btc}; the ${body.universe.label} total ${fmtUsd(body.universe.total_mcap_usd)}.`);
  }

  const methodFooter = `Method: share is each narrative's market cap divided by the sum of the ${body.universe.label}. ${ESTIMATE_LABEL}. Momentum labels are our own computation, not CoinGecko data. Data by CoinGecko, ${dateStr}.`;

  const markdown = [
    `# Weekly Narrative Rotation — ${dateStr}`,
    '',
    `**${headline}**`,
    '',
    ...bullets.map((b) => `- ${b}`),
    '',
    `*${methodFooter}*`,
    '',
  ].join('\n');

  return { headline, bullets, markdown };
}

// ---------- API ----------
let healthCache = null; // { at, body }
app.get('/api/health', (req, res) => {
  const now = Date.now();
  if (healthCache && now - healthCache.at < 60_000) return res.json(healthCache.body);
  const body = { ok: true, mode: MODE, time: new Date().toISOString(), key_configured: Boolean(API_KEY) };
  healthCache = { at: now, body };
  res.json(body);
});

app.get('/api/rotation', async (req, res) => {
  const now = Date.now();
  if (rotationCache && now - rotationCache.at < ROTATION_TTL_MS) {
    return res.json(rotationCache.body);
  }
  try {
    const body = await buildRotation();
    rotationCache = { at: Date.now(), body };
    res.json(body);
  } catch (e) {
    // Serve stale cache if we have it rather than failing outright.
    if (rotationCache) {
      const stale = JSON.parse(JSON.stringify(rotationCache.body));
      stale.unavailable = [
        ...(stale.unavailable || []),
        { what: 'Fresh rotation data', reason: `Live refresh failed (${e.message}) — serving data from ${stale.generated_at}.` },
      ];
      return res.json(stale);
    }
    res.status(500).json({ error: e.message, unavailable: e.unavailable || [{ what: 'Rotation data', reason: e.message }] });
  }
});

app.get('/', (req, res) => {
  const index = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(index)) return res.sendFile(index);
  res.json({
    name: 'Narrative Rotation Tracker',
    mode: MODE,
    status: 'backend running — frontend not built yet',
    endpoints: ['GET /api/health', 'GET /api/rotation'],
  });
});

app.listen(PORT, () => {
  console.log(`Narrative Rotation Tracker running on http://localhost:${PORT} (mode: ${MODE}${API_KEY ? ' — CoinGecko key configured' : ' — free demo, no key'})`);
});
