# SUBMIT CHECKLIST — Long Tail, Analytics, Data & Media track

**Listing:** https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data/
**Deadline:** 16 Dec 2026 06:59 WIB (15 Dec 2026 23:59 UTC) — submit before this.
**Prizes:** 1st $3,000 / 2nd $2,000 / 3rd $1,250 USDC + 1-year CoinGecko API Lite plan.
**Winners announced:** 22 Dec 2026 12:00 UTC.
**Account:** Superteam Earn @abdietjikahuripan8 (https://superteam.fun/earn/t/abdietjikahuripan8).
**Note:** exact form field labels are confirmed in the browser at submit time — the
values below are the exact text to paste (same form pattern as the AI Agents
submission on 8 Dec 2026).

## Values to paste

### Project title / name
```
Narrative Rotation Tracker
```

### Pitch (short description)
```
Which Solana narratives are gaining market share week on week — and which are bleeding it? A rotation analytics dashboard tracking 8 narratives (RWA, DeFi, Meme, AI, DePIN, Gaming, DEX, Payments) with share now vs estimated share 7 days ago, momentum labels, anomaly flags, top Solana movers with onchain proof, and an auto-written weekly note where every bullet is traceable to a figure.
```

### Public GitHub repo
```
https://github.com/abditjikahuripan/long-tail-narrative-tracker
```

### Demo video (≤ 3 min, verified 65 s, 1280×900, H.264 + AAC, English narration)
```
https://raw.githubusercontent.com/abditjikahuripan/long-tail-narrative-tracker/main/narrative-rotation-tracker-demo.mp4
```
Note: the listing asks for YouTube / Loom / X. The raw-GitHub-MP4 link above is the
fallback that worked for the sibling AI Agents submission (accepted 8 Dec 2026).
If Bos has time before the deadline, uploading the same mp4 to YouTube (unlisted)
and pasting that link instead is strictly better — the file is in the repo at
`narrative-rotation-tracker-demo.mp4`.

### Live app / demo link
No public host — the app runs locally from the README. Paste the repo link again,
and note in the submission: "Run locally with npm install && npm start (README);
demo video shows the live Pro-mode app."

### How CoinGecko API is used
```
CoinGecko API is the core data source — every number on screen comes from it: /coins/categories (market cap, 24h change, volume of the 8 tracked narratives), /coins/markets with 7d price change (top-20 coins per narrative → estimated 7-day-ago market cap and share), /coins/markets?category=solana-ecosystem (top Solana gainers/losers by 7-day market-cap change), /coins/{id} (Solana mint addresses), /global (total market cap, BTC dominance), and Pro onchain endpoints (token info / GT Score, top pools, pool OHLCV, top holders) for the top movers. All calls are proxied server-side; the browser never talks to CoinGecko directly.
```

### How Solana is used
```
Solana is used meaningfully in three ways: (1) top movers are drawn from the solana-ecosystem category (stablecoins/wrapped assets excluded); (2) each top mover's Solana mint is resolved and enriched with onchain data — GT Score, top DEX pool, 7-day pool change, top-10 holder share; (3) every mint is verified with getAccountInfo against public Solana RPC endpoints, and each narrative shows its Solana overlap (how many of its top-20 coins are Solana-ecosystem tokens and their share of the narrative's market cap).
```

### Team X handle
```
@AbdieTjikahurip
```

### Optional fields (leave blank unless Bos decides otherwise)
- Tweet link: blank (no build-in-public post yet — optional; Bos may post after submit)
- CoinGecko feedback: blank
- Anything else: blank

## Pre-submit verification (do in the browser session)
- [ ] Repo is public and loads: https://github.com/abditjikahuripan/long-tail-narrative-tracker
- [ ] README renders with 4 screenshots
- [ ] Raw video link loads/plays
- [ ] Listing still shows "Submissions Open", submissions count noted
- [ ] After submit: button changes to "Edit Submission" / success message shown — screenshot it
- [ ] Do NOT create a second submission for the AI Agents project — this is a different project, different track (allowed: one project per track)

## After submit
- Optional: X build-in-public post (needs Bos's approval + his PC Chrome, X blocks cloud browser; log out right after, per standing rule)
- Winner announcement 22 Dec 2026 12:00 UTC — keep the repo public until then
