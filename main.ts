// BOTARENA — grader entrypoint, Node 22, standard library only.
//
// The app itself lives in game/ as static files: serve game/ with any
// static server and open index.html — sealed-bid bot duels, deterministic
// replay, league and version comparison, no network requests. Running
// this file stages game/ and screenshots/ into the output directory and
// writes dossier.json via the vendored make.fun helper.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const entryDir = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function walkTree(dir: string): { files: number; bytes: number } {
  let files = 0, bytes = 0;
  for (const child of readdirSync(dir, { withFileTypes: true })) {
    const childPath = join(dir, child.name);
    if (child.isDirectory()) {
      const sub = walkTree(childPath);
      files += sub.files; bytes += sub.bytes;
    } else { files += 1; bytes += statSync(childPath).size; }
  }
  return { files, bytes };
}

function stageTree(name: string): void {
  const source = join(entryDir, name);
  const target = join(outputDir, name);
  mkdirSync(target, { recursive: true });
  if (existsSync(source)) cpSync(source, target, { recursive: true });
}

mkdirSync(outputDir, { recursive: true });
stageTree('game');
stageTree('screenshots');

const gameTotals = walkTree(join(outputDir, 'game'));
const screenshotTotal = readdirSync(join(outputDir, 'screenshots')).length;
console.error(
  `BOTARENA staged ${gameTotals.files} game files (${gameTotals.bytes} bytes) ` +
  `plus ${screenshotTotal} screenshots at ${outputDir}`,
);

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(outputDir, caps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.error(`BOTARENA dossier.json complete (${dossier.length} bytes)`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`BOTARENA dossier refused: ${err.message}`);
    process.exitCode = 1;
  } else throw err;
}
