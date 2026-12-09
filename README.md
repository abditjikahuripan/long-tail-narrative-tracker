# Narrative Rotation Tracker

**Which Solana narratives are gaining market share week on week — and which are bleeding it?**

A Solana narrative/sector rotation analytics dashboard with an auto-written weekly note.
Built for the **Long Tail hackathon (CoinGecko API × Superteam Earn)** — **Analytics, Data & Media** track.
Built 9 December 2026, during the hackathon window (1–15 Dec 2026).

## Live snapshot (9 Dec 2026, Pro mode, real data)

- **RWA leads the rotation:** +6.94pp share this week (now 37.9% of tracked narratives, $68.72B market cap) — with an anomaly flag: +73.0% in 24h, likely a reclassification, not organic movement.
- **DeFi bleeds:** −9.54pp (now 26.1%).
- **Rotating in:** RWA, Meme (+0.95pp), AI (+1.17pp). **Rotating out:** DeFi.
- **Biggest Solana gainer:** STRK +$141.68M (+67.4%). **Biggest loser:** SOL −$7.64B (−17.8%).
- **Solana overlap is highest in RWA:** 9 of its top-20 coins are Solana-ecosystem tokens ($15.94B, 23.2% of the narrative).

## Demo video

`narrative-rotation-tracker-demo.mp4` (in this repo) — real screen recording of the working app with English narration, under 3 minutes.

## Setup

```bash
npm install
npm start
```

Open http://localhost:3000. Node >= 22 required.

The app runs fully in **free demo mode without any key** (public CoinGecko API, slower —
about 50 seconds for a full refresh). Set `COINGECKO_API_KEY` in `.env` to unlock
Pro mode (~14 seconds) and the key-gated onchain enrichment (GT Score, top holders,
pool OHLCV). **Never commit a real key.**

```bash
cp .env.example .env   # then put your key in .env
```

`.env.example`:

```
COINGECKO_API_KEY=
SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
PORT=3000
```

## How CoinGecko API is used

CoinGecko API data is the core of this product — every number on screen comes from it:

| Endpoint | What it powers |
|---|---|
| `GET /coins/categories` | Market cap, 24h change and volume of the 8 tracked narratives |
| `GET /coins/markets?category={id}&price_change_percentage=7d` | Top-20 coins per narrative → estimated 7-day-ago market cap and share |
| `GET /coins/markets?category=solana-ecosystem` | Solana ecosystem coins → top gainers/losers by 7-day market-cap change |
| `GET /coins/{id}` | Solana mint address of top movers |
| `GET /global` | Total crypto market cap, volume, BTC dominance (context line) |
| `GET /onchain/networks/solana/tokens/{mint}` (Pro) | Token info / GT Score of top movers |
| `GET /onchain/.../tokens/{mint}?include=top_pools` (Pro) | Top DEX pool of top movers |
| `GET /onchain/.../pools/{pool}/ohlcv/day` (Pro) | 7-day pool price change (candles sorted ascending) |
| `GET /onchain/.../tokens/{mint}/top_holders` (Analyst) | Top-10 holder concentration of top movers |

All calls are proxied server-side (the browser never talks to CoinGecko directly),
with a 5-minute cache and polite throttling. If an endpoint fails, the dashboard shows
it as unavailable with a reason — numbers are never fabricated.

## How Solana is used

- **Solana ecosystem universe:** top movers are drawn from the `solana-ecosystem`
  category. Stablecoins and wrapped/staked assets are excluded by an explicit
  denylist, plus a general dollar-pegged rule: any coin trading between $0.95
  and $1.25 with a near-flat 7-day move (< 1%) is treated as a pegged dollar,
  not a mover — yield-bearing dollars accrete above $1.00, so the band is wider
  than $1 ± 2% — so new stable variants are caught even before they reach the
  denylist.
- **Onchain enrichment (Pro mode):** for the top 3 gainers and top 3 losers, the Solana
  mint address is resolved and enriched with CoinGecko onchain data — GT Score, top
  pool (name, reserve, 24h volume), 7-day pool change, top-10 holder share.
- **Solana RPC verification:** each top mover's mint is checked with `getAccountInfo`
  against public Solana RPC endpoints (with fallback list). A mint that cannot be
  verified is shown honestly (native SOL has no mint by design).
- **Solana overlap per narrative:** how many of each narrative's top-20 coins are
  Solana-ecosystem tokens, and how much of the narrative's market cap they represent.

## Screenshots (9 Dec 2026, Pro mode, live data)

![Share chart](screenshots/01-dashboard-top.png)
*Narrative share now vs estimated share 7 days ago.*

![Rotation table](screenshots/02-rotation-table.png)
*Rotation table with momentum labels and the RWA anomaly flag.*

![Top movers](screenshots/03-top-movers.png)
*Top 5 Solana gainers and losers by 7-day market-cap change (ex-stablecoins).*

![Weekly note](screenshots/04-weekly-note.png)
*The auto-written weekly note — every bullet traceable to a figure above.*

## Methodology (read this before trusting a number)

- **Share** = narrative market cap / sum of the 8 tracked narratives' market caps.
  It is a share *of tracked narratives*, never a share of all crypto.
- **7-day share change is an estimate.** CoinGecko has no historical category
  market-cap endpoint, so for each narrative we estimate its market cap 7 days ago
  from its top-20 coins: `est_cap_7d_ago = market_cap_now / (1 + pct_7d / 100)` per
  coin, summed. Coins with no 7d change are excluded and counted. The dashboard and
  the weekly note both label this as an estimate.
- **Momentum labels are our own computation, not CoinGecko data:** ROTATING IN at
  ≥ +0.50pp share change, ROTATING OUT at ≤ −0.50pp, otherwise STABLE.
- **Anomaly flag:** any narrative moving ≥ 20% in 24h is flagged as "likely a
  reclassification or new listing, not organic price movement" — on 9 Dec 2026 this
  fired for RWA (+73.0% in 24h).
- **The weekly note is deterministic:** a fixed template filled only with computed
  numbers. No language model, no invented claims. Every bullet cites a figure that
  appears in the rotation data (see `GET /api/rotation` → `note`).

## API

- `GET /api/health` — `{ ok, mode: "pro" | "demo", key_configured }`
- `GET /api/rotation` — the full dataset: narratives, movers, onchain enrichment,
  weekly note, unavailable list, methodology, sources.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api). Market data © CoinGecko.

**Disclaimer:** rotation scores, momentum labels, share estimates and the weekly note
are our own computation from CoinGecko data — they are not CoinGecko data and are
not financial advice. Research only.

## Original work

Built from scratch 9 December 2026 for this hackathon. Not a reskin of any Builder
Kit recipe. The dashboard design and the rotation methodology (share-of-tracked-
narratives, estimated 7-day share, Solana overlap, deterministic note) are original.
Honest note: the *concept* follows the Analytics listing's own suggested starter
idea #2 ("Narrative rotation tracker") — the execution, methodology and code are
ours; the idea prompt came from the listing itself.

## License

MIT — see [LICENSE](LICENSE).
