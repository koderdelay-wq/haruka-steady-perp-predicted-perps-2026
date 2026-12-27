// Watchdog for Haruka Steady Perp: proves the bot is alive 24/7 during the race window and restarts it if it died silently (the failure mode that cost
// fills in an earlier race). Run it every 5 minutes from cron/scheduler
// every 5 minutes through the race window, or once by hand any time:
//
//   node watchdog.mjs            check + restart if stale, exit 0 healthy
//   node watchdog.mjs --check    report only, never restart
//
// It reads the bot state file (heartbeat, fills, equity, positions day) and
// the pid file beside it. A heartbeat older than 5 minutes inside a session,
// or a dead pid, triggers a detached restart with the same env file.
// Secrets stay in ~/.predicted-perps-week-01/env (0600, outside the repo):
//   CT_API_KEY=...   RACE_COMMIT8=...
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME_DIR = path.join(os.homedir(), '.predicted-perps-week-01');
const STATE_PATH = process.env.BOT_STATE || path.join(HOME_DIR, 'state.json');
const ENV_PATH = path.join(HOME_DIR, 'env');
const LOG_PATH = path.join(HOME_DIR, 'bot.log');
const STALE_MS = 5 * 60e3;
const CHECK_ONLY = process.argv.includes('--check');

const etFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function etNow() {
  const p = Object.fromEntries(etFmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const et = etNow();
const inSession = Date.now() < Date.parse('2027-01-02T23:48:00Z'); // 24/7 race window

let state = null;
try { state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { /* no state yet */ }
let pid = null, pidAlive = false;
try { pid = Number(fs.readFileSync(path.join(HOME_DIR, 'bot.pid'), 'utf8')); process.kill(pid, 0); pidAlive = true; } catch { pidAlive = false; }
const beatAgeMs = state?.lastBeat ? Date.now() - Date.parse(state.lastBeat) : Infinity;

console.log(JSON.stringify({
  et: `${et.date} ${String(Math.floor(et.minutes / 60)).padStart(2, '0')}:${String(et.minutes % 60).padStart(2, '0')}`,
  inSession, pid, pidAlive,
  heartbeatAgeSec: Number.isFinite(beatAgeMs) ? Math.round(beatAgeMs / 1000) : null,
  fills: state?.fills ?? null, seq: state?.seq ?? null,
  equity: state?.equity ?? null, dayPnlPct: state?.dayPnl != null ? +(state.dayPnl * 100).toFixed(3) : null,
  open: state?.open ? Object.keys(state.open) : null,
  lastError: state?.lastError || null,
}, null, 2));

const healthy = pidAlive && beatAgeMs < STALE_MS;
if (healthy || !inSession) { console.log(healthy ? 'watchdog: bot healthy' : 'watchdog: outside session, no restart'); process.exit(0); }
if (CHECK_ONLY) { console.log('watchdog: UNHEALTHY (check only, not restarting)'); process.exit(2); }

const env = { ...process.env };
for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim();
}
if (!env.CT_API_KEY || !/^[0-9a-f]{8}$/i.test(env.RACE_COMMIT8 || '')) {
  console.error('watchdog: env file missing CT_API_KEY/RACE_COMMIT8, cannot restart'); process.exit(2);
}
const botPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bot.mjs');
const logFd = fs.openSync(LOG_PATH, 'a');
const child = spawn(process.execPath, [botPath], { detached: true, stdio: ['ignore', logFd, logFd], env });
child.unref();
console.log(`watchdog: restarted bot pid ${child.pid}, log ${LOG_PATH}`);
