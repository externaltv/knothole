// How well does the grouping match patterns written by hand? Uses the 2,000-line samples of LogHub
// (https://github.com/logpai/loghub, Zhu et al., ISSRE 2023), which are free for research. They are downloaded
// into .cache/ when this runs and are not part of this repository.
//
// Grouping accuracy, as in the LogHub papers: the share of lines whose group holds exactly the same lines
// as the hand-made group.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Miner } from '../engine/miner.js';

const SETS = ['Android', 'Apache', 'BGL', 'Hadoop', 'HDFS', 'HealthApp', 'HPC', 'Linux', 'Mac', 'OpenSSH', 'OpenStack', 'Proxifier', 'Spark', 'Thunderbird', 'Windows', 'Zookeeper'];
const cache = new URL('../.cache/loghub/', import.meta.url);

async function dataset(name) {
  const file = new URL(`${name}.csv`, cache);
  try { return await readFile(file, 'utf8'); } catch { /* not downloaded yet */ }
  const response = await fetch(`https://raw.githubusercontent.com/logpai/loghub/master/${name}/${name}_2k.log_structured.csv`);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const text = await response.text();
  await mkdir(cache, { recursive: true });
  await writeFile(file, text);
  return text;
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export async function loghub() {
  const results = [];
  for (const name of SETS) {
    const rows = parseCsv(await dataset(name));
    const miner = new Miner();
    const found = rows.map((r, i) => miner.add(1, r.Content, { line: i + 1, entry: i }));
    const ids = miner.finish();
    const group = (keys) => {
      const sizes = new Map();
      for (const k of keys) sizes.set(k, (sizes.get(k) ?? 0) + 1);
      return sizes;
    };
    const mine = found.map((p) => ids[p.id]), truth = rows.map((r) => r.EventId);
    const both = mine.map((m, i) => `${m} ${truth[i]}`);
    const sizeMine = group(mine), sizeTruth = group(truth), sizeBoth = group(both);
    const right = mine.filter((m, i) => sizeBoth.get(both[i]) === sizeMine.get(m) && sizeMine.get(m) === sizeTruth.get(truth[i])).length;
    results.push({ name, lines: rows.length, patterns: sizeMine.size, byHand: sizeTruth.size, accuracy: right / rows.length, mine, truth, rows, miner });
  }
  return results;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/').split('/').pop())) {
  const results = await loghub();
  for (const r of results) console.log(r.name.padEnd(12), r.accuracy.toFixed(3), `${r.patterns} patterns, ${r.byHand} by hand`);
  console.log('Average'.padEnd(12), (results.reduce((n, r) => n + r.accuracy, 0) / results.length).toFixed(3));
}
