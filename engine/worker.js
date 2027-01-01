import { Detective } from './detective.js';
import { makeBrief } from './brief.js';
import { makeExample } from '../samples/ferry.js';

let detective = null;

const actions = {
  async load({ sources, names }, progress) {
    detective = new Detective();
    return detective.run({ ...sources, names }, progress);
  },
  async example({ which }, progress) {
    const make = async (side, key) => {
      const made = await makeExample(key, ({ bytes, done }) => progress({ side, phase: 'making', bytes, totalBytes: Math.round(bytes / done), lines: 0, patterns: 0 }));
      return made;
    };
    const b = await make('b', which === 'big' ? 'big' : 'bad');
    const a = which === 'pair' ? await make('a', 'good') : null;
    detective = new Detective();
    return detective.run({ a: a?.blob, b: b.blob, names: { a: a?.name, b: b.name } }, progress);
  },
  grid: ({ side, columns }) => detective.grid(side, columns),
  lines: ({ side, first, count }) => detective.lines(side, first, count),
  hits: ({ side, pattern, from, limit }) => detective.hits(side, pattern, from, limit),
  brief: ({ options }) => makeBrief(detective, options),
};

onmessage = async ({ data: { id, action, ...args } }) => {
  try {
    const result = await actions[action](args, (progress) => postMessage({ id, progress }));
    const move = action === 'grid' ? [result.counts.buffer, result.first.buffer, result.columnLine.buffer, result.columnTime.buffer] : [];
    postMessage({ id, result }, move);
  } catch (error) {
    postMessage({ id, error: error.name === 'NotReadableError' || error.name === 'NotFoundError'
      ? 'This file can no longer be read. It may have been moved or changed.' : error.message });
  }
};
