// Runs one scenario through Knothole and through simpler ways of looking, and finds the rank of the real cause.
import { Detective } from '../engine/detective.js';
import { lowerBound } from '../engine/search.js';

const TROUBLE = /error|fail|exception|fatal|panic|warn|critical|denied|refused|timeout|timed out/i;

async function knothole({ good, bad, causeLines = [], goodCauseLines = [] }, compare) {
  const d = new Detective();
  const report = await d.run({ a: compare ? new Blob([good]) : undefined, b: new Blob([bad]) });
  const patterns = new Set();
  const collect = (log, lines) => {
    for (const n of lines) {
      const i = lowerBound(log.starts, n);
      patterns.add(log.seq[log.starts[i] === n ? i : i - 1]);
    }
  };
  collect(d.logs[1], causeLines);
  if (compare && !causeLines.length) collect(d.logs[0], goodCauseLines);
  const rank = report.findings.findIndex((f) => patterns.has(f.pattern)) + 1;
  return { rank, shown: report.findings.length, report, patterns };
}

const distinctLines = (text, keep) => {
  const seen = new Map();
  text.split('\n').forEach((line, i) => {
    if (!line || !keep(line)) return;
    const key = mask(line);
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(i + 1);
  });
  return [...seen.values()];
};
const mask = (line) => line.replace(/\x1b\[[\d;]*m/g, '').replace(/\b(?=[0-9a-f-]*\d)[0-9a-f-]{6,}\b/gi, '#').replace(/\d+/g, '#');
const rankIn = (groups, lines) => {
  const wanted = new Set(lines);
  return groups.findIndex((g) => g.some((n) => wanted.has(n))) + 1;
};

// Search for the usual words, with repeats (after hiding numbers) folded, in file order.
function grep({ bad, causeLines = [] }) {
  const groups = distinctLines(bad, (line) => TROUBLE.test(line));
  return { rank: rankIn(groups, causeLines), shown: groups.length };
}

// Hide numbers and IDs in both logs, then keep the lines that are in only one of them, in file order.
function maskedDiff({ good, bad, causeLines = [], goodCauseLines = [] }) {
  const inGood = new Set(good.split('\n').map(mask)), inBad = new Set(bad.split('\n').map(mask));
  const added = distinctLines(bad, (line) => !inGood.has(mask(line)));
  const removed = distinctLines(good, (line) => !inBad.has(mask(line)));
  const rank = causeLines.length ? rankIn(added, causeLines) : rankIn(removed, goodCauseLines);
  return { rank, shown: added.length + removed.length };
}

export async function score(scenario, seed) {
  const made = scenario.make(seed);
  return {
    name: scenario.name, type: scenario.causeType, seed, lines: made.bad.split('\n').length - 1,
    pair: await knothole(made, true), alone: await knothole(made, false), grep: grep(made), diff: maskedDiff(made),
  };
}

export const METHODS = { pair: 'Knothole, two logs', alone: 'Knothole, bad log only', diff: 'Diff with numbers hidden', grep: 'Search for error words' };

export function summary(results) {
  return Object.entries(METHODS).map(([key, label]) => ({
    method: label,
    first: results.filter((r) => r[key].rank === 1).length,
    top5: results.filter((r) => r[key].rank >= 1 && r[key].rank <= 5).length,
    top10: results.filter((r) => r[key].rank >= 1 && r[key].rank <= 10).length,
    anywhere: results.filter((r) => r[key].rank >= 1).length,
    of: results.length,
    typicalLength: median(results.map((r) => r[key].shown)),
  }));
}

const median = (list) => list.sort((x, y) => x - y)[list.length >> 1];
