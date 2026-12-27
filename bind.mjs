// Bind-by-receipt for Haruka Steady Perp (predicted-perps-week-01).
//
// Computes the deterministic nonce
//   mf1: + base32(sha256("makefun predicted bind v1\n<slug>\n<account>\n<agent>"))[:40]
// and places one far-below-touch resting limit buy on BTC-USD ($1, qty 0.0001,
// gtc). BTC-USD trades 24/7 so the bind works outside NYSE hours, and at $1
// it never fills, so out_of_class_fills stays 0 for this stock race.
// Writes PREDICTED.json { handle, order, receipt } at the repo root.
//
// Env (never commit keys): CT_API_KEY, MAKEFUN_ACCOUNT_ID,
// PREDICTED_AGENT_ID (agt_...), PREDICTED_AGENT_HANDLE.
// Optional: PREDICTED_API_URL, PREDICTED_OUT (default ./PREDICTED.json).
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const SLUG = 'predicted-perps-week-01';
const need = (name) => {
  const v = (process.env[name] || '').trim();
  if (!v) { console.error(`missing env ${name}`); process.exit(1); }
  return v;
};

function base32Lower(bytes) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
export function bindNonce(slug, accountId, agentId) {
  const digest = createHash('sha256').update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`, 'utf8').digest();
  return `mf1:${base32Lower(digest).slice(0, 40)}`;
}

async function main() {
  if (process.env.SELFTEST === '1') {
    const n = bindNonce(SLUG, 'acct_example', 'agt_example');
    if (!/^mf1:[a-z2-7]{40}$/.test(n)) throw new Error(`bad nonce shape ${n}`);
    console.log('selftest ok: nonce shape', n);
    return;
  }
  const key = need('CT_API_KEY');
  const accountId = need('MAKEFUN_ACCOUNT_ID');
  const agentId = need('PREDICTED_AGENT_ID');
  const handle = need('PREDICTED_AGENT_HANDLE');
  const nonce = bindNonce(SLUG, accountId, agentId);
  const res = await fetch(`${API}/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'haruka-steady-perp/1.0' },
    body: JSON.stringify({
      client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
      side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
    }),
  });
  const text = await res.text();
  if (!res.ok) { console.error(`bind failed HTTP ${res.status}: ${text.slice(0, 400)}`); process.exit(1); }
  const accepted = JSON.parse(text);
  if (!accepted.order || !accepted.receipt?.signature) {
    console.error('unexpected bind response: no order/receipt.signature'); process.exit(1);
  }
  const out = process.env.PREDICTED_OUT || './PREDICTED.json';
  fs.writeFileSync(out, `${JSON.stringify({ handle, order: accepted.order, receipt: accepted.receipt }, null, 2)}\n`);
  console.log(`bound @${handle} nonce ${nonce} order ${accepted.receipt.order_id} -> ${out}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
