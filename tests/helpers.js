import { Detective } from '../engine/detective.js';
import { patternText } from '../engine/report.js';

export async function analyse(b, a) {
  const detective = new Detective();
  const blob = (x) => (x === undefined ? undefined : x instanceof Blob ? x : new Blob([x]));
  const report = await detective.run({ a: blob(a), b: blob(b), names: { a: 'good.log', b: 'bad.log' } });
  const texts = new Map(report.patterns.map((p) => [p.id, patternText(p)]));
  return { detective, report, texts, find: (word) => report.patterns.find((p) => texts.get(p.id).includes(word)) };
}

export const lines = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('\n') + '\n';
export const at = (i, step = 1000) => new Date(Date.UTC(2030, 0, 1) + i * step).toISOString();
