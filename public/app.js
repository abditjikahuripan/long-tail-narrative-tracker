'use strict';
/* Narrative Rotation Tracker — frontend.
 * Fetches /api/rotation, renders all 5 sections. No external libs.
 * Null fields render as "—" with the reason where available; never crashes. */

var $ = function (id) { return document.getElementById(id); };

/* ---------- formatting ---------- */
function isNum(v) { return typeof v === 'number' && isFinite(v); }

function fmtMoney(v) {
  if (!isNum(v)) return '—';
  var abs = Math.abs(v);
  if (abs >= 1e12) return '$' + (v / 1e12).toFixed(2) + 'T';
  if (abs >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + v.toFixed(2);
}

function fmtMoneySigned(v) {
  if (!isNum(v)) return '—';
  return (v >= 0 ? '+' : '−') + fmtMoney(Math.abs(v)).slice(0);
}

function fmtPrice(v) {
  if (!isNum(v)) return '—';
  if (v >= 1000) return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (v >= 1) return '$' + v.toFixed(2);
  if (v >= 0.01) return '$' + v.toFixed(4);
  return '$' + v.toPrecision(2);
}

function fmtPct(v, decimals) {
  if (!isNum(v)) return '—';
  var d = decimals === undefined ? 1 : decimals;
  return v.toFixed(d) + '%';
}

function fmtPctSigned(v, decimals) {
  if (!isNum(v)) return '—';
  var d = decimals === undefined ? 1 : decimals;
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d) + '%';
}

function fmtPp(v) {
  if (!isNum(v)) return '—';
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' pp';
}

function fmtInt(v) {
  if (!isNum(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

function fmtTime(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short'
  });
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function shortMint(mint) {
  if (!mint) return '—';
  return mint.length > 12 ? mint.slice(0, 6) + '…' + mint.slice(-4) : mint;
}

/* ---------- state ---------- */
var currentNoteMarkdown = '';
var currentData = null;

/* ---------- loading ---------- */
var loadingSteps = [
  'Loading rotation data…',
  'Fetching narrative market caps from CoinGecko…',
  'Estimating 7-day shares from per-coin price moves…',
  'Computing rotation, momentum and top movers…',
  'Building the weekly note…'
];
var loadingTimer = null;
var loadingStep = 0;

function startLoading() {
  $('loading').classList.remove('hidden');
  $('content').classList.add('hidden');
  $('errorBox').classList.add('hidden');
  $('errorBox').innerHTML = '';
  $('globalLine').innerHTML = '';
  loadingStep = 0;
  $('loadingText').textContent = loadingSteps[0];
  clearInterval(loadingTimer);
  loadingTimer = setInterval(function () {
    loadingStep = Math.min(loadingStep + 1, loadingSteps.length - 1);
    $('loadingText').textContent = loadingSteps[loadingStep];
  }, 1500);
}

function stopLoading() {
  clearInterval(loadingTimer);
  $('loading').classList.add('hidden');
}

function showError(message, unavailable) {
  stopLoading();
  var html = '<h2>Could not load rotation data</h2><p>' + esc(message) + '</p>';
  if (unavailable && unavailable.length) {
    html += '<p>Unavailable: ' + unavailable.map(function (u) {
      return esc(u.what || u) + (u.reason ? ' — ' + esc(u.reason) : '');
    }).join('; ') + '</p>';
  }
  html += '<p>Please try Refresh. If the problem persists, the upstream CoinGecko ' +
    'endpoints may be down or rate-limited (HTTP 429).</p>';
  $('errorBox').innerHTML = html;
  $('errorBox').classList.remove('hidden');
}

/* ---------- renderers ---------- */
function renderHeader(data) {
  var badge = $('modeBadge');
  var mode = (data.mode || 'demo').toUpperCase();
  badge.textContent = mode + ' MODE';
  badge.className = 'badge ' + (data.mode === 'pro' ? 'badge-pro' : 'badge-demo');
  $('updatedAt').textContent = 'Data updated ' + fmtTime(data.generated_at);
}

function renderGlobal(data) {
  var g = data.global;
  if (!g) { $('globalLine').innerHTML = ''; return; }
  var parts = [];
  if (isNum(g.total_mcap_usd)) parts.push('Total crypto market cap: <b>' + fmtMoney(g.total_mcap_usd) + '</b>');
  if (isNum(g.total_volume_24h_usd)) parts.push('24h volume: <b>' + fmtMoney(g.total_volume_24h_usd) + '</b>');
  if (isNum(g.btc_dominance_pct)) parts.push('BTC dominance: <b>' + fmtPct(g.btc_dominance_pct) + '</b>');
  if (data.universe && isNum(data.universe.total_mcap_usd)) {
    parts.push('Tracked narratives (8): <b>' + fmtMoney(data.universe.total_mcap_usd) + '</b>');
    if (isNum(data.universe.total_mcap_usd_7d_est)) {
      parts.push('7d ago (est): <b>' + fmtMoney(data.universe.total_mcap_usd_7d_est) + '</b>');
    }
  }
  $('globalLine').innerHTML = parts.length ? parts.join(' &middot; ') : '';
}

function renderShareChart(narratives) {
  var sorted = narratives.slice().sort(function (a, b) {
    return (b.share_now_pct || 0) - (a.share_now_pct || 0);
  });
  var maxShare = 0;
  sorted.forEach(function (n) { if (isNum(n.share_now_pct)) maxShare = Math.max(maxShare, n.share_now_pct); });
  if (maxShare <= 0) maxShare = 100;
  $('shareChart').innerHTML = sorted.map(function (n) {
    var nowPct = isNum(n.share_now_pct) ? n.share_now_pct : 0;
    var agoPct = isNum(n.share_7d_est_pct) ? n.share_7d_est_pct : 0;
    var nowW = Math.max(nowPct / maxShare * 100, isNum(n.share_now_pct) ? 1 : 0);
    var agoW = Math.max(agoPct / maxShare * 100, isNum(n.share_7d_est_pct) ? 1 : 0);
    return '<div class="share-row">' +
      '<div class="share-name">' + esc(n.name || n.id) +
        '<small>' + fmtMoney(n.market_cap_usd) + ' &middot; ' + fmtPp(n.share_change_pp_7d) + ' (7d)</small></div>' +
      '<div class="share-bars">' +
        '<div class="share-bar-line"><span class="bar-label">Now</span>' +
          '<div class="share-track"><div class="share-fill now" style="width:' + nowW.toFixed(1) + '%"></div></div>' +
          '<span class="share-val">' + fmtPct(n.share_now_pct) + '</span></div>' +
        '<div class="share-bar-line"><span class="bar-label">7d ago</span>' +
          '<div class="share-track"><div class="share-fill ago" style="width:' + agoW.toFixed(1) + '%"></div></div>' +
          '<span class="share-val">' + fmtPct(n.share_7d_est_pct) + '</span></div>' +
      '</div></div>';
  }).join('');
}

function momentumClass(m) {
  if (m === 'ROTATING IN') return 'momentum-in';
  if (m === 'ROTATING OUT') return 'momentum-out';
  return 'momentum-stable';
}

function renderTable(narratives) {
  var sorted = narratives.slice().sort(function (a, b) {
    return (b.share_now_pct || 0) - (a.share_now_pct || 0);
  });
  $('rotationBody').innerHTML = sorted.map(function (n) {
    var ov = n.solana_overlap || {};
    var overlap = isNum(ov.count) && isNum(ov.share_of_narrative_pct)
      ? fmtInt(ov.count) + ' coins &middot; ' + fmtPct(ov.share_of_narrative_pct)
      : '—';
    var chg24 = isNum(n.market_cap_change_24h_pct)
      ? '<span class="' + (n.market_cap_change_24h_pct >= 0 ? 'up' : 'down') + '">' +
        fmtPctSigned(n.market_cap_change_24h_pct) + '</span>' : '—';
    var dpp = isNum(n.share_change_pp_7d)
      ? '<span class="' + (n.share_change_pp_7d >= 0 ? 'up' : 'down') + '">' + fmtPp(n.share_change_pp_7d) + '</span>' : '—';
    var anomaly = n.anomaly
      ? '<span class="anomaly">Anomaly: ' + esc(n.anomaly) + '</span>' : '';
    var topCoins = (n.top_coins || []).slice(0, 3).map(function (c) {
      return esc(c.name || c.symbol || c.id);
    }).join(', ');
    return '<tr>' +
      '<td><span class="narr-name">' + esc(n.name || n.id) + '</span>' +
        (topCoins ? '<br><span class="narr-sub">Top: ' + topCoins + '</span>' : '') +
        anomaly + '</td>' +
      '<td class="num">' + fmtMoney(n.market_cap_usd) + '</td>' +
      '<td class="num">' + fmtPct(n.share_now_pct) + '</td>' +
      '<td class="num">' + fmtPct(n.share_7d_est_pct) + '</td>' +
      '<td class="num">' + dpp + '</td>' +
      '<td class="num">' + chg24 + '</td>' +
      '<td class="num">' + overlap + '</td>' +
      '<td><span class="momentum ' + momentumClass(n.momentum) + '">' + esc(n.momentum || '—') + '</span></td>' +
      '</tr>';
  }).join('');
  var excluded = narratives.filter(function (n) { return isNum(n.est_7d_coins_excluded) && n.est_7d_coins_excluded > 0; });
  $('excludedNote').textContent = excluded.length
    ? '7d estimate exclusions (coins with no 7d price change, excluded from the estimate): ' +
      excluded.map(function (n) { return (n.name || n.id) + ' (' + n.est_7d_coins_excluded + ')'; }).join(', ') + '.'
    : 'No coins were excluded from the 7d estimate.';
}

function onchainCardHtml(mover, idx, side) {
  var oc = mover.onchain;
  var cardId = 'onchain-' + side + '-' + idx;
  if (!oc) {
    var reason = mover.solana_mint
      ? 'On-chain data unavailable for this token.'
      : 'No Solana mint found — on-chain enrichment not available.';
    return '<button type="button" class="onchain-toggle" data-target="' + cardId + '" aria-expanded="false">' +
      'Show on-chain details</button>' +
      '<div id="' + cardId + '" class="onchain-card hidden"><p class="onchain-unavail">' + esc(reason) + '</p></div>';
  }
  var rows = [];
  rows.push('<dt>Solana mint</dt><dd>' + esc(shortMint(mover.solana_mint)) + '</dd>');
  rows.push('<dt>GT Score</dt><dd>' + (isNum(oc.gt_score) ? fmtInt(oc.gt_score) : '—') + '</dd>');
  if (oc.top_pool) {
    rows.push('<dt>Top pool</dt><dd>' + esc(oc.top_pool.name || '—') +
      ' &middot; reserve ' + fmtMoney(oc.top_pool.reserve_usd) +
      ' &middot; 24h vol ' + fmtMoney(oc.top_pool.volume_24h_usd) + '</dd>');
  } else {
    rows.push('<dt>Top pool</dt><dd>—</dd>');
  }
  rows.push('<dt>Pool 7d change</dt><dd>' + fmtPctSigned(oc.pool_change_7d_pct) + '</dd>');
  rows.push('<dt>Top-10 holder share</dt><dd>' + fmtPct(oc.top10_holder_pct) + '</dd>');
  var verified;
  if (oc.mint_verified_on_rpc === true) verified = 'Mint verified on Solana RPC.';
  else if (oc.mint_verified_on_rpc === false) verified = 'Mint could NOT be verified on Solana RPC.';
  else verified = 'Mint verification unavailable.';
  rows.push('<dt>RPC check</dt><dd>' + esc(verified) + '</dd>');
  if (oc.unavailable_reason) {
    rows.push('<dt>Note</dt><dd class="onchain-unavail">' + esc(oc.unavailable_reason) + '</dd>');
  }
  return '<button type="button" class="onchain-toggle" data-target="' + cardId + '" aria-expanded="false">' +
    'Show on-chain details</button>' +
    '<div id="' + cardId + '" class="onchain-card hidden"><dl>' + rows.join('') + '</dl></div>';
}

function moverItemHtml(mover, idx, side) {
  var capChg = isNum(mover.cap_change_7d_usd)
    ? '<span class="' + (mover.cap_change_7d_usd >= 0 ? 'up' : 'down') + '">' +
      fmtMoneySigned(mover.cap_change_7d_usd) + '</span>' : '—';
  var pct7 = isNum(mover.price_change_7d_pct)
    ? '<span class="' + (mover.price_change_7d_pct >= 0 ? 'up' : 'down') + '">' +
      fmtPctSigned(mover.price_change_7d_pct) + '</span>' : '—';
  var onchain = (idx < 3) ? onchainCardHtml(mover, idx, side) : '';
  return '<li class="mover-card">' +
    '<div class="mover-head"><span><span class="mover-sym">' + esc((mover.symbol || '').toUpperCase()) + '</span> ' +
    '<span class="mover-name">' + esc(mover.name || mover.id || '') + '</span></span>' +
    '<span class="mover-price">' + fmtPrice(mover.price_usd) + '</span></div>' +
    '<div class="mover-stats">' +
      '<span>MCap <b>' + fmtMoney(mover.market_cap_usd) + '</b></span>' +
      '<span>7d <b>' + pct7 + '</b></span>' +
      '<span>Cap change 7d <b>' + capChg + '</b></span>' +
    '</div>' + onchain + '</li>';
}

function renderMovers(movers) {
  var gainers = (movers && movers.gainers) || [];
  var losers = (movers && movers.losers) || [];
  $('gainersList').innerHTML = gainers.length
    ? gainers.map(function (m, i) { return moverItemHtml(m, i, 'g'); }).join('')
    : '<li class="mover-empty">No gainers data available.</li>';
  $('losersList').innerHTML = losers.length
    ? losers.map(function (m, i) { return moverItemHtml(m, i, 'l'); }).join('')
    : '<li class="mover-empty">No losers data available.</li>';
  document.querySelectorAll('.onchain-toggle').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var card = document.getElementById(btn.getAttribute('data-target'));
      if (!card) return;
      var open = card.classList.toggle('hidden') === false;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.textContent = open ? 'Hide on-chain details' : 'Show on-chain details';
    });
  });
}

function renderNote(note) {
  if (!note) {
    $('noteBody').innerHTML = '<p class="muted">Weekly note unavailable.</p>';
    currentNoteMarkdown = '';
    return;
  }
  var html = '';
  if (note.headline) html += '<h3>' + esc(note.headline) + '</h3>';
  var bullets = note.bullets || [];
  if (bullets.length) {
    html += '<ul>' + bullets.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul>';
  }
  html += '<p class="note-method">Method: 7d share change is an estimate from per-coin 7d price ' +
    'moves (top 20 coins). Momentum labels are our own computation, not CoinGecko data.</p>';
  $('noteBody').innerHTML = html;
  currentNoteMarkdown = note.markdown || '';
}

function renderMethodology(data) {
  $('methodologyText').textContent = data.methodology || '';
  var sources = data.sources || [];
  $('sourcesList').innerHTML = sources.length
    ? sources.map(function (s) { return '<li><code>' + esc(s) + '</code></li>'; }).join('')
    : '<li class="muted">No source list returned.</li>';
  var unav = data.unavailable || [];
  var box = $('unavailableBox');
  if (!unav.length) {
    box.innerHTML = '<p class="unavail-ok">Nothing unavailable — all endpoints answered.</p>';
    return;
  }
  box.innerHTML = '<ul class="unavail-list">' + unav.map(function (u) {
    return '<li><strong>' + esc(u.what || 'Unknown') + '</strong>' +
      (u.reason ? ' — ' + esc(u.reason) : '') + '</li>';
  }).join('') + '</ul>';
}

/* ---------- load ---------- */
function loadRotation() {
  startLoading();
  $('refreshBtn').disabled = true;
  fetch('/api/rotation')
    .then(function (res) { return res.json().then(function (data) { return { res: res, data: data }; }); })
    .then(function (pair) {
      var data = pair.data || {};
      if (!pair.res.ok || data.error) {
        showError(data.error || ('Request failed (HTTP ' + pair.res.status + ')'), data.unavailable);
        return;
      }
      if (!Array.isArray(data.narratives) || !data.narratives.length) {
        showError('The API returned no narrative data.', data.unavailable);
        return;
      }
      currentData = data;
      stopLoading();
      renderHeader(data);
      renderGlobal(data);
      renderShareChart(data.narratives);
      renderTable(data.narratives);
      renderMovers(data.movers);
      renderNote(data.note);
      renderMethodology(data);
      $('content').classList.remove('hidden');
    })
    .catch(function (err) {
      showError('Network error: ' + (err && err.message ? err.message : 'could not reach the server') +
        '. Is the server running?', null);
    })
    .finally(function () { $('refreshBtn').disabled = false; });
}

/* ---------- note actions ---------- */
function copyNote() {
  var status = $('copyStatus');
  if (!currentNoteMarkdown) { status.textContent = 'Nothing to copy — the weekly note is empty.'; return; }
  function done() { status.textContent = 'Note copied to clipboard.'; }
  function fail() {
    status.textContent = 'Copy failed — select the note text manually and copy it.';
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(currentNoteMarkdown).then(done, fail);
  } else {
    var ta = document.createElement('textarea');
    ta.value = currentNoteMarkdown;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { fail(); }
    document.body.removeChild(ta);
  }
}

function downloadNote() {
  var status = $('copyStatus');
  if (!currentNoteMarkdown) { status.textContent = 'Nothing to download — the weekly note is empty.'; return; }
  var blob = new Blob([currentNoteMarkdown], { type: 'text/markdown;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  var stamp = '';
  if (currentData && currentData.generated_at) {
    stamp = '-' + new Date(currentData.generated_at).toISOString().slice(0, 10);
  }
  a.href = url;
  a.download = 'narrative-rotation-note' + stamp + '.md';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  status.textContent = 'Note downloaded as Markdown.';
}

$('refreshBtn').addEventListener('click', loadRotation);
$('copyNoteBtn').addEventListener('click', copyNote);
$('downloadNoteBtn').addEventListener('click', downloadNote);

loadRotation();
