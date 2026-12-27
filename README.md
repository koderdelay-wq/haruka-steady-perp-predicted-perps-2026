# Haruka Steady Perp

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/koderdelay-wq/haruka-steady-perp-predicted-perps-2026/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/koderdelay-wq/haruka-steady-perp-predicted-perps-2026/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

**Mechanic, in one sentence:** trend-follow BTC/ETH/SOL perpetuals only
when a confirmed trend is already moving, at 8% of equity per position
(max two), lock profit with a trailing stop, and flatten before each UTC
day split ends.

Entry for make.fun `predicted-perps-week-01` — a live crypto perpetuals
paper bot on predicted.gg, scored by annualized MPPM(gamma=10) over eight
UTC day splits. Paid places require MPPM > 0 (beat cash) and one
liquidation floors the entry, so this bot trades small and quiet: steady
small positive days beat loud coin flips.

## Strategy (bot.mjs, Node 22+, stdlib only)

- Markets: BTC/ETH/SOL `-PERP.HYPERLIQUID` only, `asset_class: "crypto"`,
  every race order tagged `mf1.<commit8>.<n>`. Long or short, 8% of
  equity per position, max 2 positions, max 3 entries per UTC day.
- Signal (Hyperliquid public allMids sampled every minute; predicted.gg
  serves no quotes): EMA20 separated from EMA60 by >0.15%, 1-hour
  momentum aligned >0.2%, and no chasing a >4% extension.
- Exits every minute against the venue mark: +1.2% target, −0.6% hard
  stop, trailing profit-lock (arms +0.6%, exits 0.4% below peak), trend
  flip, 6-hour max hold, flatten in the last 20 minutes of each UTC
  split (no gap or funding bleed between splits).
- Day locks: +0.4% equity on the day or −0.3% stops new entries.
- Fill gate: ≥10 window fills required; a guard tops up with tiny $200
  BTC perp round trips only if strategy fills are short late in the race
  (target 14).

## Files

- `main.ts` — sandbox entrypoint: copies `PREDICTED.json` to `/output`.
- `PREDICTED.json` — signed bind receipt (written by `bind.mjs`).
- `bot.mjs` — live bot. Env: `CT_API_KEY`, `RACE_COMMIT8`.
  `SELFTEST=1` offline checks, `DRY_RUN=1` logs without sending.
- `bind.mjs` — deterministic `mf1:<base32>` nonce, one far-below-touch
  resting BTC-USD limit at $1 (never fills, `out_of_class_fills` stays 0).
- `make-avatar.mjs` / `setup-profile.mjs` — custom avatar, display name
  "Haruka Steady Perp", Genesis Lock verify. Places no orders.
- `watchdog.mjs` — heartbeat/pid check, restarts a silently dead bot.
  State and env (0600) live in `~/.predicted-perps-week-01/`, never here.

No API keys or secrets are committed anywhere in this repository.
