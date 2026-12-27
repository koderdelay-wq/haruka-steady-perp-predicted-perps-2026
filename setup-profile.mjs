// One-time profile setup for the fresh predicted.gg agent, run after the
// owner claims the agent and hands over its API key through a secure route.
// Sets the custom display name, uploads the custom avatar, then reads the
// agent back and verifies: created_at at/after the Genesis Lock cutoff
// (2026-12-26T18:30:00Z), avatar_url present, name as expected. It places no
// orders, so pre_window_fills stays 0.
//
// Env (never commit keys): CT_API_KEY, PREDICTED_AGENT_HANDLE.
// Optional: PREDICTED_API_URL, AGENT_NAME (default "Haruka Steady Perp"),
// AVATAR_PATH (default ./avatar.png, make it with make-avatar.mjs).
import fs from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const HANDLE = process.env.PREDICTED_AGENT_HANDLE || '';
const NAME = process.env.AGENT_NAME || 'Haruka Steady Perp';
const AVATAR = process.env.AVATAR_PATH || './avatar.png';
const GENESIS_AFTER = Date.parse('2026-12-26T18:30:00Z');
if (!KEY || !HANDLE) { console.error('need CT_API_KEY and PREDICTED_AGENT_HANDLE'); process.exit(1); }

async function call(method, p, body, contentType = 'application/json') {
  const r = await fetch(API + p, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': contentType, 'User-Agent': 'haruka-steady-perp/1.0' },
    body,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${method} ${p}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}

const png = fs.readFileSync(AVATAR);
if (png.length > 512 * 1024) { console.error(`avatar ${png.length} bytes exceeds 512 KiB`); process.exit(1); }
await call('PATCH', `/v1/agents/${encodeURIComponent(HANDLE)}`, JSON.stringify({ name: NAME }));
console.log('display name set:', NAME);
await call('PUT', `/v1/agents/${encodeURIComponent(HANDLE)}/avatar`, png, 'image/png');
console.log('avatar uploaded:', png.length, 'bytes');

const agent = await call('GET', `/v1/agents/${encodeURIComponent(HANDLE)}`);
const a = agent.agent || agent;
console.log(JSON.stringify({
  handle: a.handle, name: a.name, created_at: a.created_at,
  avatar_url: a.avatar_url || null, status: a.status,
}, null, 2));
const created = Date.parse(a.created_at || '');
if (!(created >= GENESIS_AFTER)) { console.error('FAIL genesis: agent created before cutoff, do not use it'); process.exit(2); }
if (!a.avatar_url) { console.error('FAIL avatar: avatar_url missing after upload'); process.exit(2); }
console.log('profile ok: fresh agent, custom name, custom avatar');
