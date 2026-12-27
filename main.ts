// Haruka Steady Perp entrypoint for predicted-perps-week-01.
// Sandbox grading is offline and secret-free: the only deliverable the
// grader needs is the signed bind receipt, copied unchanged to /output.
// The live perps bot (bot.mjs) trades outside this sandbox.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const sourceDir = process.env.MAKEFUN_BOT_DIR || '/bot';
const targetDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const receipt = resolve(sourceDir, 'PREDICTED.json');

if (!existsSync(receipt)) {
  console.error(`bind receipt missing at ${receipt}`);
  process.exit(1);
}
mkdirSync(targetDir, { recursive: true });
copyFileSync(receipt, resolve(targetDir, 'PREDICTED.json'));
console.log('steady-perp receipt delivered');
