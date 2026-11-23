// Genera las reglas de los Content Blockers de la app de iOS (ios/Rules/) a partir de las mismas
// listas que la extensión de Chrome (.cache/lists, descargadas con `pnpm update-lists`).
//   pnpm safari              convierte y comprueba las reglas compilándolas con WebKit (macOS)
//   pnpm safari --no-check   solo convierte

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { convertLists, listVersion } from '../src/convert/index.ts';
import { toSafari, SAFARI_MAX_RULES } from '../src/safari/convert.ts';
import { LISTS } from '../src/convert/lists.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'ios/Rules');

/** Un Content Blocker por grupo: Safari admite 150.000 reglas en cada uno. */
export const BLOCKERS = [
  { id: 'ads', lists: ['easylist', 'antiadblock', 'largo'] },
  { id: 'privacy', lists: ['easyprivacy'] },
];

const meta = JSON.parse(await readFile(join(ROOT, 'generated/meta.json'), 'utf8')) as {
  lists: { id: string; name: string; version: string; sha256: string }[];
};

async function readList(id: string): Promise<string> {
  const def = LISTS.find((l) => l.id === id)!;
  const text = await readFile(def.file ? join(ROOT, def.file) : join(ROOT, '.cache/lists', `${id}.txt`), 'utf8');
  const m = meta.lists.find((l) => l.id === id);
  if (m && createHash('sha256').update(text).digest('hex') !== m.sha256) {
    console.warn(`AVISO: .cache/lists/${id}.txt no es la versión de generated/meta.json (${m.version}); ejecuta pnpm update-lists`);
  }
  return text;
}

const outMeta: { blockers: { id: string; rules: number }[]; lists: { id: string; name: string; version: string | null }[] } = {
  blockers: [],
  lists: [],
};
const report: Record<string, unknown> = {};

await mkdir(OUT, { recursive: true });
for (const b of BLOCKERS) {
  const inputs = await Promise.all(b.lists.map(async (id) => ({ id, text: await readList(id) })));
  const conv = convertLists(inputs, { limits: { maxRules: Infinity, maxRegexRules: Infinity } });
  const { rules, report: r } = toSafari(conv);
  if (rules.length > SAFARI_MAX_RULES) throw new Error(`${b.id}: ${rules.length} reglas, por encima del límite de Safari (${SAFARI_MAX_RULES})`);
  await mkdir(join(OUT, b.id), { recursive: true });
  // Sin salto de línea final: la extensión añade la lista de sitios permitidos sustituyendo el último ']'.
  const file = join(OUT, b.id, 'blockerList.json');
  await writeFile(file, JSON.stringify(rules));
  outMeta.blockers.push({ id: b.id, rules: rules.length });
  for (const input of inputs) {
    const def = LISTS.find((l) => l.id === input.id)!;
    if (def.url) outMeta.lists.push({ id: def.id, name: def.name, version: listVersion(input.text) });
  }
  report[b.id] = r;
  const top = Object.entries(r.skipped).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ');
  console.log(`${b.id}: ${rules.length} reglas (${r.network} red, ${r.cosmetic} cosméticas)\n  descartes: ${top || '—'}`);
}
await writeFile(join(OUT, 'meta.json'), JSON.stringify(outMeta, null, 2) + '\n');
await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2) + '\n');

if (!process.argv.includes('--no-check')) {
  // Compila cada lista con WKContentRuleListStore, el mismo compilador que usa Safari en iOS.
  const files = BLOCKERS.map((b) => join(OUT, b.id, 'blockerList.json'));
  execFileSync('swift', [join(ROOT, 'scripts/safari-check.swift'), ...files], { stdio: 'inherit' });
}
