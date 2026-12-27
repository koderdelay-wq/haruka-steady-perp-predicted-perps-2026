// Haruka Steady Perp — sandbox entrypoint (predicted-perps-week-01).
// The grader sandbox is offline with env_secrets: false, so this program does
// exactly one job: copy the signed predicted.gg bind receipt PREDICTED.json
// from the repository root (/bot) to /output/PREDICTED.json, byte for byte.
// Live trading runs outside the sandbox in bot.mjs on the entrant's machine.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
try {
  copyFileSync(join(botDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
  console.log('PREDICTED.json copied to output');
} catch (err) {
  console.error(`could not copy PREDICTED.json from ${botDir}: ${(err as Error).message}`);
  process.exit(1);
}
