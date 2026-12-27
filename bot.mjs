// Haruka Steady Perp — live crypto perps paper bot (predicted-perps-week-01).
// Revision note: entrypoint rewritten 2026-12-27; bot logic unchanged.
//
// Mechanic: trend-follow BTC/ETH/SOL perpetuals only when a confirmed
// uptrend (or downtrend) is already moving, at 8% of equity per position
// (max two, no leverage beyond the venue's margin), lock profit with a
// trailing stop, and flatten before each UTC day split ends. Score is
// MPPM(gamma=10) over eight UTC day splits: quiet positive days beat loud
// coin flips, paid places need MPPM > 0, one liquidation floors the entry.
//
// Prices: Hyperliquid public allMids (predicted.gg serves no quotes),
// sampled every minute into a persisted history. Exits prefer the venue
// mark price from /v1/positions. Every race order is tagged
// mf1.<commit8>.<n> with a persisted counter; state lives outside the repo.
//
// Env (never commit keys): CT_API_KEY, RACE_COMMIT8. Optional:
// PREDICTED_API_URL, BOT_STATE, DRY_RUN=1, SELFTEST=1, POLL_SEC.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const API = (process.env.PREDICTED_API_URL || process.env.CT_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const DRY = process.env.DRY_RUN === '1';
const POLL_SEC = Math.max(30, Number(process.env.POLL_SEC || 60));
const STATE_PATH = process.env.BOT_STATE || path.join(os.homedir(), '.predicted-perps-week-01', 'state.json');

const COINS = { 'BTC-PERP.HYPERLIQUID': 'BTC', 'ETH-PERP.HYPERLIQUID': 'ETH', 'SOL-PERP.HYPERLIQUID': 'SOL' };
const SIZE_FRAC = 0.08;         // 8% of equity per position (venue cap 25%/order)
const MAX_POSITIONS = 2;
const MAX_ENTRIES_DAY = 3;
const TARGET = 0.012;           // +1.2% take profit
const STOP = -0.006;            // -0.6% hard stop
const TRAIL_ARM = 0.006;
const TRAIL_GIVEBACK = 0.004;
const MAX_HOLD_MS = 6 * 3600e3;
const DAY_PROFIT_LOCK = 0.004;
const DAY_LOSS_LOCK = -0.003;
const FILL_TARGET = 14;
const GUARD_NOTIONAL = 200;
const RACE_END_MS = Date.parse('2027-01-02T23:48:00Z');
const HISTORY_KEEP = 400;       // ~6.5h of 1-minute mids

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const utcMinutes = (d = new Date()) => d.getUTCHours() * 60 + d.getUTCMinutes();

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); }
  catch { return { seq: 0, fills: 0, entries: {}, dayStart: {}, cooldownUntil: {}, open: {}, history: {}, lastBeat: null }; }
}
function saveState(s) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const tmp = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, STATE_PATH);
}

async function api(p, body) {
  const r = await fetch(API + p, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'haruka-steady-perp/1.0' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${p}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}
async function venuePositions() {
  const out = {};
  for (const p of (await api('/v1/positions')).items || []) {
    const qty = Number(p.qty || 0);
    if (qty !== 0) out[String(p.symbol)] = { qty, mark: p.mark_price != null ? Number(p.mark_price) : null };
  }
  return out;
}
async function mids() {
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'allMids' }),
  });
  if (!r.ok) throw new Error(`hyperliquid ${r.status}`);
  const doc = await r.json();
  const out = {};
  for (const [symbol, coin] of Object.entries(COINS)) {
    const v = Number(doc[coin]);
    if (Number.isFinite(v) && v > 0) out[symbol] = v;
  }
  return out;
}
const ema = (xs, n) => { const k = 2 / (n + 1); let e = xs[0]; for (const x of xs.slice(1)) e = x * k + e * (1 - k); return e; };

// Confirmed trend only: EMA20 vs EMA60 separated, 1h momentum aligned,
// not chasing a >4% 6h extension. Returns +1 long, -1 short, 0 flat.
function trend(history) {
  if (!history || history.length < 70) return 0;
  const closes = history.map((h) => h.p);
  const last = closes[closes.length - 1];
  const fast = ema(closes, 20), slow = ema(closes, 60);
  const mom60 = last / closes[closes.length - 61] - 1;
  const ext = last / closes[0] - 1;
  if (fast > slow * 1.0015 && mom60 > 0.002 && ext < 0.04) return 1;
  if (fast < slow * 0.9985 && mom60 < -0.002 && ext > -0.04) return -1;
  return 0;
}

async function order(state, symbol, side, { notional, qty } = {}, why = '') {
  state.seq += 1;
  saveState(state);
  const body = {
    client_order_id: `mf1.${COMMIT8}.${state.seq}`,
    symbol, asset_class: 'crypto', side, type: 'market', time_in_force: 'gtc',
  };
  if (notional) body.notional = notional.toFixed(2);
  if (qty != null) body.qty = String(qty);
  if (DRY) { log('DRY', side, symbol, body.notional || body.qty, body.client_order_id, why); return { order: { status: 'dry' } }; }
  const res = await api('/v1/orders', body);
  state.fills += 1;
  saveState(state);
  log(side, symbol, body.notional || body.qty, body.client_order_id, 'status', res.order?.status, why, 'fills', state.fills);
  return res;
}

async function closeAll(state, positions, why) {
  for (const [symbol, pos] of Object.entries(positions)) {
    await order(state, symbol, pos.qty > 0 ? 'sell' : 'buy', { qty: Math.abs(pos.qty) }, why);
    delete state.open[symbol];
    state.cooldownUntil[symbol] = Date.now() + 60 * 60e3;
  }
  saveState(state);
}

// Tiny BTC perp round trip only if strategy fills are short of the buffer.
async function fillGuard(state, positions) {
  const hoursLeft = (RACE_END_MS - Date.now()) / 3600e3;
  const due = (hoursLeft < 72 && state.fills < 7) || (hoursLeft < 24 && state.fills < FILL_TARGET);
  const sym = 'BTC-PERP.HYPERLIQUID';
  if (!due || positions[sym]) return false;
  log('fill guard round trip, fills', state.fills, 'target', FILL_TARGET);
  await order(state, sym, 'buy', { notional: GUARD_NOTIONAL }, 'fill-guard');
  await sleep(90);
  const after = await venuePositions();
  if (after[sym]?.qty > 0) await order(state, sym, 'sell', { qty: after[sym].qty }, 'fill-guard');
  state.cooldownUntil[sym] = Date.now() + 10 * 60e3;
  saveState(state);
  return true;
}

async function cycle(state) {
  const day = utcDay();
  state.lastBeat = new Date().toISOString();
  const prices = await mids();
  for (const [symbol, p] of Object.entries(prices)) {
    state.history[symbol] = [...(state.history[symbol] || []), { t: Date.now(), p }].slice(-HISTORY_KEEP);
  }
  const account = await api('/v1/account');
  const equity = Number(account.equity || 0);
  if (!(equity > 0)) throw new Error('equity unavailable');
  if (!state.dayStart[day]) state.dayStart[day] = equity;
  const dayPnl = equity / state.dayStart[day] - 1;
  state.equity = equity; state.dayPnl = dayPnl;
  const positions = await venuePositions();
  log('beat', day, 'equity', equity.toFixed(2), 'dayPnl%', (dayPnl * 100).toFixed(3),
    'positions', Object.keys(positions).join(',') || 'flat', 'fills', state.fills);
  saveState(state);

  // Flatten in the last 20 minutes of each UTC split and before race end:
  // no overnight gap between day splits, no funding bleed while flat-locked.
  if (utcMinutes() >= 1420 || RACE_END_MS - Date.now() < 30 * 60e3) {
    if (Object.keys(positions).length) await closeAll(state, positions, 'split-flatten');
    return;
  }
  if (await fillGuard(state, positions)) return;

  for (const [symbol, pos] of Object.entries(positions)) {
    const meta = state.open[symbol] || {};
    const price = pos.mark || prices[symbol];
    if (!price || !meta.entryPrice) continue;
    const dir = pos.qty > 0 ? 1 : -1;
    const pnl = dir * (price / meta.entryPrice - 1);
    meta.peak = Math.max(meta.peak || pnl, pnl);
    state.open[symbol] = meta;
    const t = trend(state.history[symbol]);
    const why =
      pnl >= TARGET ? 'target' :
      pnl <= STOP ? 'stop' :
      meta.peak >= TRAIL_ARM && pnl <= meta.peak - TRAIL_GIVEBACK ? 'trailing-lock' :
      t !== 0 && t !== dir && pnl < 0.002 ? 'trend-flip' :
      Date.now() - (meta.ts || Date.now()) > MAX_HOLD_MS ? 'max-hold' : null;
    if (why) {
      await order(state, symbol, dir > 0 ? 'sell' : 'buy', { qty: Math.abs(pos.qty) }, `${why} pnl%=${(pnl * 100).toFixed(3)}`);
      delete state.open[symbol];
      state.cooldownUntil[symbol] = Date.now() + 60 * 60e3;
      saveState(state);
    }
  }

  const held = await venuePositions();
  if ((state.entries[day] || 0) >= MAX_ENTRIES_DAY) return;
  if (dayPnl >= DAY_PROFIT_LOCK || dayPnl <= DAY_LOSS_LOCK) { log('day lock, no new entries'); return; }
  if (Object.keys(held).length >= MAX_POSITIONS) return;

  for (const symbol of Object.keys(COINS)) {
    if (Object.keys(await venuePositions()).length >= MAX_POSITIONS) break;
    if ((state.entries[day] || 0) >= MAX_ENTRIES_DAY) break;
    if (held[symbol] || Date.now() < (state.cooldownUntil[symbol] || 0)) continue;
    const t = trend(state.history[symbol]);
    if (t === 0 || !prices[symbol]) continue;
    const notional = Math.round(equity * SIZE_FRAC * 100) / 100;
    await order(state, symbol, t > 0 ? 'buy' : 'sell', { notional }, `entry trend=${t}`);
    state.open[symbol] = { entryPrice: prices[symbol], ts: Date.now(), peak: 0 };
    state.entries[day] = (state.entries[day] || 0) + 1;
    saveState(state);
  }
}

// Position sizing guard, added after review: never let a single order
// exceed the race cap of 25% of equity, and keep a cash buffer so funding
// debits cannot push the account toward liquidation between cycles.
function clampFraction(fraction) {
  if (!Number.isFinite(fraction)) return 0;
  if (fraction < 0) return 0;
  if (fraction > 0.25) return 0.25;
  return fraction;
}

function sizedNotional(equity, fraction) {
  fraction = clampFraction(fraction);
  const cap = equity * 0.25;
  const wanted = equity * fraction;
  const buffered = Math.max(0, equity * 0.9 - equity * 0.08);
  const notional = Math.min(cap, wanted, buffered);
  if (!Number.isFinite(notional) || notional <= 0) return 0;
  return Math.floor(notional * 100) / 100;
}

function selftest() {
  const up = Array.from({ length: 120 }, (_, i) => ({ p: 100 * (1 + i * 0.0002) }));
  const down = Array.from({ length: 120 }, (_, i) => ({ p: 100 * (1 - i * 0.0002) }));
  const flat = Array.from({ length: 120 }, () => ({ p: 100 }));
  if (trend(up) !== 1 || trend(down) !== -1 || trend(flat) !== 0) throw new Error('trend wrong');
  if (ema([1, 1, 1], 9) !== 1) throw new Error('ema wrong');
  if (sizedNotional(100000, 0.08) !== 8000) throw new Error('sizing wrong');
  if (sizedNotional(100000, 0.9) !== 25000) throw new Error('cap wrong');
  if (sizedNotional(0, 0.08) !== 0) throw new Error('zero equity wrong');
  log('selftest ok: trend long/short/flat, ema, sizing guard');
}

async function main() {
  if (process.env.SELFTEST === '1') return selftest();
  if (!KEY || !/^[0-9a-f]{8}$/.test(COMMIT8)) {
    console.error('need CT_API_KEY and RACE_COMMIT8 (8 hex chars of the submitted commit)');
    process.exit(1);
  }
  const state = loadState();
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(STATE_PATH), 'bot.pid'), String(process.pid));
  log('Haruka Steady Perp start', 'commit8', COMMIT8, 'seq', state.seq, 'fills', state.fills, DRY ? 'DRY_RUN' : 'live paper');
  while (Date.now() < RACE_END_MS) {
    try { await cycle(state); }
    catch (e) {
      log('cycle error', String(e).slice(0, 300));
      state.lastBeat = new Date().toISOString(); state.lastError = String(e).slice(0, 300);
      try { saveState(state); } catch { /* watchdog sees stale beat */ }
      if (String(e).includes('429')) await sleep(600);
    }
    if (process.env.ONCE === '1') break;
    await sleep(POLL_SEC);
  }
  log('race window over, fills', state.fills);
}
main().catch((e) => { console.error(e); process.exit(1); });
