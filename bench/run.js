// node bench/run.js            the held-out scenarios, three seeds each
// node bench/run.js --tuning   the scenarios used for tuning
// node bench/run.js --save     also write bench/results.json
import { writeFile } from 'node:fs/promises';
import { score, summary, METHODS } from './score.js';

const sets = process.argv.includes('--tuning') ? ['./tuning/small.js', './tuning/systems/index.js'] : ['./heldout/index.js'];
const scenarios = (await Promise.all(sets.map((s) => import(s)))).flatMap((m) => m.scenarios);
const results = [];
console.log(`Rank of the real cause (- = not listed)\n\n${'scenario'.padEnd(36)}${'type'.padEnd(9)}${Object.keys(METHODS).map((k) => k.padStart(12)).join('')}`);
for (const s of scenarios) {
  const runs = [];
  for (const seed of [1, 2, 3]) runs.push(await score(s, seed));
  results.push(...runs);
  const cell = (key) => runs.map((r) => r[key].rank || '-').join(' ').padStart(12);
  console.log(`${s.name.padEnd(36)}${s.causeType.padEnd(9)}${Object.keys(METHODS).map(cell).join('')}`);
}
const table = summary(results);
console.log();
for (const t of table) console.log(`${t.method.padEnd(26)} first ${t.first}, top 5 ${t.top5}, top 10 ${t.top10}, listed ${t.anywhere} of ${t.of}; typical list length ${t.typicalLength}`);
if (process.argv.includes('--save')) {
  const slim = results.map(({ name, type, seed, lines, ...r }) => ({ name, type, seed, lines, ...Object.fromEntries(Object.keys(METHODS).map((k) => [k, { rank: r[k].rank, shown: r[k].shown }])) }));
  await writeFile(new URL('results.json', import.meta.url), JSON.stringify({ summary: table, results: slim }, null, 1) + '\n');
}
