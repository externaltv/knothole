// Turns counted patterns into a ranked list of what is unusual, in plain words.
import { troubleIn } from './words.js';
import { toNumber } from './mask.js';
import { lowerBound } from './search.js';
import { ROWS } from './miner.js';

const MAX_FINDINGS = 60;
const MIN_SCORE = 30;
const LEVEL_WEIGHT = { fatal: 26, error: 20, warn: 11, info: 0, debug: -6 };
const TROUBLE_WEIGHT = [0, 5, 11, 16];
const A = 0, B = 1;

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const log2 = Math.log2;

// ---- words

export const count = (n) => Math.round(n).toLocaleString('en-US');
const times = (n) => (n === 1 ? 'once' : `${count(n)} times`);

export function duration(ms) {
  const s = ms / 1000;
  if (s < 1) return `${Math.round(ms)} ms`;
  if (s < 60) return `${+s.toFixed(s < 10 ? 1 : 0)} s`;
  const parts = [[86400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']];
  const i = parts.findIndex(([size]) => s >= size);
  const [size, unit] = parts[i], [small, smallUnit] = parts[i + 1];
  const whole = Math.floor(s / size), rest = Math.floor((s - whole * size) / small);
  return `${whole} ${unit}${rest ? ` ${rest} ${smallUnit}` : ''}`;
}

const number = (v) => (Number.isInteger(v) ? String(v) : String(+v.toPrecision(3)));

// ---- patterns

const MASKS = /<(num|id|ip|time|\*)>/g;
const KIND = { '*': 'any' };

function slotsOf(p) {
  return [...p.positions.map((i) => ({ slot: p.slots.get(i), i })),
    ...[...(p.fields ?? [])].map(([, slot]) => ({ slot, i: -1 }))];
}

function onlyValue(slot) {
  let value;
  for (const side of slot.sides) {
    if (!side) continue;
    if (!side.counts || side.counts.size !== 1) return undefined;
    const [v] = side.counts.keys();
    if (value !== undefined && value !== v) return undefined;
    value = v;
  }
  return value;
}

function partsOf(p, slots) {
  const parts = [];
  const text = (t) => {
    const last = parts[parts.length - 1];
    if (last && last.text !== undefined) last.text += t; else parts.push({ text: t });
  };
  p.tokens.forEach((token, i) => {
    if (i) text(' ');
    const slot = slots.findIndex((s) => s.i === i);
    if (slot < 0) return text(token);
    let at = 0;
    for (const m of token.matchAll(MASKS)) {
      if (m.index > at) text(token.slice(at, m.index));
      parts.push({ slot, kind: KIND[m[1]] ?? m[1] });
      at = m.index + m[0].length;
    }
    if (at < token.length) text(token.slice(at));
  });
  slots.forEach(({ slot, i }, index) => {
    if (i >= 0) return;
    text(` ${slot.name}=`);
    const value = onlyValue(slot);
    if (value !== undefined) text(String(value)); else parts.push({ slot: index, kind: slot.kind });
  });
  return parts;
}

export function patternText(pattern) {
  return pattern.parts.map((p) => p.text ?? (p.kind === 'any' || p.kind === 'str' ? '<…>' : `<${p.kind}>`)).join('');
}

// ---- ranking

// Numbers that only name something say nothing when they change.
const NAMING = /(?:^|[._-])(?:id|ids|pid|ppid|tid|uid|gid|port|seq|sequence|thread|txid|xid|session|request|req|order|user|customer|job|build|run|task|trace|span|epoch|inode|fd|serial|nonce|hash|key|block|lsn|commit|revision|rev|ticket|account|index|idx|timestamp|ts|date|time_?stamp|address|addr|no|nr|number|client|conn|connection|worker|slot|seed|process|name|host|hostname|node|pod|instance)$|Id$|#$/i;

// Does this place hold a name, such as '[1234]', '7774#7774:' or 'web-04', rather than a quantity or a setting?
function isName({ slot }, name) {
  const { token } = slot;
  return NAMING.test(name) || token.includes('[<num>]') || (/<\w+>.*<\w+>/.test(token) && !/[A-Za-z]/.test(token.replace(/<\w+>/g, '')))
    || /[A-Za-z]{2,}[-_]?<num>/.test(token);
}

// 'web-03.internal' and 'web-04.internal': names that differ in their number only.
const sameButNumber = (x, y) => /[A-Za-z]{2}/.test(x) && !/\d\.\d/.test(x) && !/^v?\d/.test(x) && !/=/.test(x) && x.replace(/\d+/g, '#') === y.replace(/\d+/g, '#');

const SMALL_WORDS = new Set('in to for of at is was are after with by from the and or on than over took about only has have'.split(' '));

// The unit when it is a word of its own, as in 'took 12 ms'.
function unitAfter(p, { i }) {
  const m = i < 0 ? null : /^(ns|us|µs|ms|msec|s|secs?|seconds?|min|minutes|[KMGT]i?B|bytes|%|percent)[).,;:\]]*$/.exec(p.tokens[i + 1] ?? '');
  return m ? m[1] : '';
}

function label(p, { slot, i }) {
  if (slot.name) return slot.name;
  if (i > 0) {
    const before = p.tokens[i - 1].replace(/[:=([{,"']+$/g, '').replace(/^[([{"']+/, '');
    if (/^[A-Za-z][\w.-]*$/.test(before) && before.length > 1 && !SMALL_WORDS.has(before.toLowerCase())) return before;
  }
  return '';
}

function severity(p) {
  const level = LEVEL_WEIGHT[p.level] ?? 0, trouble = TROUBLE_WEIGHT[p.trouble];
  return Math.max(level, trouble) + 0.35 * Math.max(0, Math.min(level, trouble)) + (p.traced ? 3 : 0);
}

const LEVEL_TEXT = { fatal: 'It is logged as fatal', error: 'It is logged as an error', warn: 'It is logged as a warning' };
function severityReason(p) {
  if (LEVEL_TEXT[p.level]) return LEVEL_TEXT[p.level];
  return p.trouble >= 2 ? 'It uses words that usually mean trouble' : null;
}

const isStatus = (v) => /^[1-5]\d\d$/.test(v);
const valueTrouble = (v) => (/^5\d\d$/.test(v) ? 14 : /^4\d\d$/.test(v) ? 7 : TROUBLE_WEIGHT[troubleIn(String(v))]);
const quote = (v) => { v = String(v); return v.length > 60 ? `${v.slice(0, 57)}…` : v; };

// Divergence has line numbers only; the caller fills in the text.
export function buildReport({ miner, logs }) {
  const [a, b] = logs;
  const live = miner.patterns.filter((p) => !p.into);
  const ranked = (a ? compare(live, a, b) : single(live, b))
    .filter((f) => f.score >= MIN_SCORE)
    .sort((x, y) => y.score - x.score || x.entry - y.entry)
    .slice(0, MAX_FINDINGS);
  const patterns = live.sort((x, y) => y.total - x.total || x.id - y.id);
  const byId = new Map(patterns.map((p) => [p.id, p]));
  const divergence = a ? diverge(ranked, byId, a, b) : null;
  const findings = ranked.map((f, id) => ({
    id, kind: f.kind, pattern: f.p ? f.p.id : null, score: Math.round(clamp(f.score, 0, 100)), level: f.p?.level ?? null,
    headline: f.headline, detail: f.detail ?? '', why: f.why.filter(Boolean).slice(0, 4), line: f.line,
  }));
  const shown = patterns.length > 20_000 ? [...new Set([...ranked.map((f) => f.p).filter(Boolean), ...patterns.slice(0, 20_000)])] : patterns;
  return {
    mode: a ? 'compare' : 'single',
    sources: { a: a && sourceOf(a, live, A), b: sourceOf(b, live, B) },
    findings, divergence, patterns: shown.map(describe), ms: 0,
  };
}

function sourceOf(log, patterns, side) {
  return {
    name: log.name, bytes: log.size, lines: log.file.lines, entries: log.seq.length,
    patterns: patterns.reduce((n, p) => n + (p.sides[side].count ? 1 : 0), 0),
    start: log.start, end: log.end, clock: log.clock, note: log.file.note, encoding: log.file.encoding, levels: log.levels,
  };
}

function describe(p) {
  const [a, b] = p.sides;
  const slots = slotsOf(p);
  return {
    id: p.id, parts: partsOf(p, slots), level: p.level,
    count: { a: a.count, b: b.count }, first: { a: a.first, b: b.first }, last: { a: a.last, b: b.last },
    sample: { a: a.sample, b: b.sample },
    slots: slots.map(({ slot }) => ({ name: slot.name, kind: slot.kind, a: slot.sides[A]?.report() ?? null, b: slot.sides[B]?.report() ?? null })),
  };
}

// ---- two logs

function usualRatio(patterns, a, b) {
  const ratios = patterns.map((p) => p.sides.map((s) => s.count)).filter(([x, y]) => x >= 8 && y >= 8).map(([x, y]) => y / x).sort((x, y) => x - y);
  return ratios.length >= 5 ? ratios[ratios.length >> 1] : b.seq.length / Math.max(1, a.seq.length);
}

function compare(patterns, a, b) {
  const ratio = usualRatio(patterns, a, b);
  const found = [];
  const identity = identityOf(patterns);
  for (const p of patterns) {
    const [sa, sb] = p.sides;
    const options = [];
    if (!sa.count) options.push(onlyInBad(p, a));
    else if (!sb.count) options.push(onlyInGood(p, a, ratio));
    else {
      options.push(countChange(p, a, b, ratio), rowChange(p, identity));
      for (const s of slotsOf(p)) if (!identity(s.slot)) options.push(valueChange(p, s), numberChange(p, s));
    }
    const best = options.filter(Boolean).sort((x, y) => y.score - x.score);
    if (!best.length) continue;
    for (const other of best.slice(1, 2)) best[0].why.push(other.detail ? `${other.headline}: ${other.detail}` : other.headline);
    found.push(best[0]);
  }
  const gap = gapChange(a, b);
  if (gap) found.push(gap);
  inOrder(found, patterns, a, b);
  return found;
}

// Process IDs, host names and dates differ between any two runs, in every kind of line. The same swap of one value
// in several patterns is the run's identity and says nothing.
function identityOf(patterns) {
  const swap = (slot) => {
    const [a, b] = slot.sides;
    if (!a?.counts || !b?.counts || a.counts.size > 2 || b.counts.size > 2) return null;
    const [x] = a.counts.keys(), [y] = b.counts.keys();
    return a.counts.has(y) || b.counts.has(x) ? null : `${x}\n${y}`;
  };
  const seen = new Map();
  for (const p of patterns) {
    for (const key of new Set(slotsOf(p).map((s) => swap(s.slot)).filter(Boolean))) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return (slot) => seen.get(swap(slot)) >= 3;
}

function onlyInBad(p) {
  const s = p.sides[B], sev = severity(p);
  return {
    kind: 'new', p, entry: s.firstEntry, line: { a: 0, b: s.first },
    score: 42 + sev + Math.min(5, 1.5 * Math.log10(s.count)),
    headline: `Only in the bad run, ${times(s.count)}`,
    why: ['The good run never logs this', severityReason(p), p.traced ? 'It comes with a stack trace' : null],
  };
}

function onlyInGood(p, a, ratio) {
  const s = p.sides[A], expected = s.count * ratio;
  const spread = (s.lastEntry - s.firstEntry) / a.seq.length;
  return {
    kind: 'gone', p, entry: -1, line: { a: s.first, b: 0 },
    score: 34 + Math.min(12, 3 * log2(1 + expected)) + (spread > 0.5 && s.count >= 5 ? 6 : 0) - 0.6 * Math.max(0, severity(p)),
    headline: `Missing from the bad run, ${times(s.count)} in the good run`,
    why: [`The good run logs this ${times(s.count)}, the bad run never does`, spread > 0.5 && s.count >= 5 ? 'In the good run it appears from start to finish' : null],
  };
}

function countChange(p, a, b, ratio) {
  const [sa, sb] = p.sides;
  const expected = sa.count * ratio;
  const d = log2((sb.count + 0.5) / (expected + 0.5));
  const z = (sb.count - expected) / Math.sqrt(expected + (0.15 * expected) ** 2 + 1);
  const sev = Math.max(0, severity(p));
  const line = { a: sa.first, b: sb.first };
  const numbers = `${count(sa.count)} → ${count(sb.count)}`;

  // Goes silent: it stops early in the bad run but keeps coming in the good one.
  const endA = sa.lastEntry / a.seq.length, endB = sb.lastEntry / b.seq.length;
  const startA = sa.firstEntry / a.seq.length;
  if (sa.count >= 8 && endA > 0.9 && endA - endB > 0.2 && startA < 0.5) {
    const lost = (sa.count * (endA - endB)) / Math.max(0.05, endA - startA);
    if (lost >= 5) {
      return {
        kind: 'fewer', p, entry: sb.lastEntry, line: { a: sa.last, b: sb.last }, detail: numbers,
        score: 38 + Math.min(16, 3 * log2(lost)), headline: 'It goes silent part way through the bad run',
        why: [`The bad run logs this for the last time at line ${count(sb.last)}`, 'In the good run it keeps coming until the end'],
      };
    }
  }
  if (Math.abs(d) < 1 || Math.abs(z) < 3.5) return null;
  const score = 27 + Math.min(18, 5 * Math.abs(d)) + Math.min(6, Math.abs(z) / 4) + (d > 0 ? 0.8 * sev : 0);
  const factor = d > 0 ? sb.count / sa.count : sa.count / sb.count;
  const much = `${factor >= 10 ? count(factor) : +factor.toFixed(1)} times`;
  return {
    kind: d > 0 ? 'more' : 'fewer', p, entry: sb.firstEntry, line, detail: numbers, score,
    headline: d > 0 ? `${much} as many as in the good run` : `${much} fewer than in the good run`,
    why: [d > 0 ? 'It appears far more often than the overall size of the run explains' : 'It appears far less often than the overall size of the run explains', d > 0 ? severityReason(p) : null],
  };
}

function valueChange(p, s) {
  const [va, vb] = s.slot.sides;
  if (!va?.counts || !vb?.counts || ['id', 'ip', 'time'].includes(s.slot.kind)) return null;
  const name = label(p, s);
  if (isName(s, name)) return null;
  const fresh = [...vb.counts].filter(([v]) => !va.counts.has(v)).sort((x, y) => valueTrouble(y[0]) - valueTrouble(x[0]) || y[1].n - x[1].n);
  const lost = [...va.counts].filter(([v]) => !vb.counts.has(v)).sort((x, y) => y[1].n - x[1].n);
  const shared = vb.counts.size - fresh.length;
  if (!fresh.length && !lost.length) return null;
  // Two signs that a change here means something: the same few values come back in both runs, or the good run
  // has few one-time values, so it would hardly show a new one next (Good-Turing).
  const once = [...va.counts.values()].filter((c) => c.n === 1).length;
  const steady = shared > Math.max(fresh.length, lost.length) ? log2(1 + shared) + 1.5 : 0;
  const bits = Math.max(steady, va.n < 4 ? 0 : -log2((once + 1) / (va.n + 2)));
  if (!fresh.length) {
    const [value, { n, line }] = lost[0];
    const expected = (n * vb.n) / va.n;
    if (!steady || expected < 0.6 || (!Number.isNaN(toNumber(String(value))) && va.counts.size > 4)) return null;
    return {
      kind: 'value', p, entry: -1, line: { a: line, b: 0 }, score: 30 + 2.2 * bits + Math.min(8, 2 * log2(1 + expected)) - 0.6 * valueTrouble(value),
      headline: `${name ? `A value for ${name}` : 'Same message, but one value'} never appears in the bad run`,
      detail: `${name ? `${name} ` : ''}${quote(value)}`,
      why: [`The good run has ${quote(value)} here ${times(n)}`, `The other ${shared === 1 ? 'value appears' : `${shared} values appear`} in both runs`],
    };
  }
  const [value, { n, line }] = fresh[0];
  const numeric = !Number.isNaN(toNumber(String(value)));
  if (lost.length === 1 && sameButNumber(String(lost[0][0]), String(value))) return null;
  const usual = (lost.length === 1 && fresh.length === 1 ? lost : [...va.counts].sort((x, y) => y[1].n - x[1].n))[0];
  const before = va.counts.size <= 3 && lost.length !== 1 ? [...va.counts.keys()].map(quote).join(', ') : lost.length === 1 || va.counts.size === 1 ? quote(usual[0]) : `${va.counts.size} other values`;
  let score;
  if (va.n < 4) {
    if (numeric || va.n <= ROWS) return null; // rowChange looks at these
    score = 35 + 2 * shared;
  } else {
    if (bits < 2.5 || (numeric && !isStatus(value) && (va.counts.size > 4 || looksLikeId(va, vb)))) return null;
    score = 26 + Math.min(20, 2.2 * bits) + Math.min(6, 2 * Math.log10(n));
  }
  score += valueTrouble(value) + 0.3 * Math.max(0, severity(p));
  return {
    kind: 'value', p, entry: -1, line: { a: usual[1].line, b: line }, score,
    headline: name ? `A new value for ${name}` : 'Same message, new value',
    detail: `${name ? `${name} ` : ''}${before} → ${quote(value)}`,
    why: [`The good run has ${va.counts.size === 1 ? `only ever ${quote(usual[0])}` : `${va.counts.size} different values, never this one,`} here${va.n > 3 ? ` in ${count(va.n)} lines` : ''}`,
      `The bad run has ${quote(value)} ${times(n)}`, severityReason(p)],
  };
}

// Messages seen only a few times, such as settings printed at the start, are compared entry by entry: each entry of the
// bad run is put next to the most similar one of the good run, and what differs between the two is the change.
function rowChange(p, identity) {
  const [sa, sb] = p.sides;
  if (sa.count > ROWS || sb.count > ROWS) return null;
  // An address is a setting only when the line gives it a name, as in 'upstream=10.0.0.1'.
  const slots = slotsOf(p).filter((s) => !identity(s.slot) && !['id', 'time'].includes(s.slot.kind) && !isName(s, label(p, s)) && (s.slot.kind !== 'ip' || s.slot.name));
  if (!slots.length) return null;
  const names = slots.map((s) => label(p, s));
  const units = slots.map((s) => (unitAfter(p, s) ? ` ${unitAfter(p, s)}` : ''));
  const values = (row) => slots.map((s) => String((s.i < 0 ? row.fields?.get(s.slot.name) : s.slot.value(row.words[s.i])) ?? ''));
  const open = (rows) => rows.map((row) => ({ line: row.line, values: values(row) }));
  let left = open(sa.rows), right = open(sb.rows);
  right = right.filter((y) => {
    const i = left.findIndex((x) => x.values.every((v, k) => v === y.values[k]));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  let best = null;
  const same = sa.count - left.length;
  if (same && left.length + right.length === 1) {
    // All the others are there in both runs, word for word.
    const [row] = left.length ? left : right, others = (left.length ? sa : sb).rows.map(values);
    const k = row.values.findIndex((v, i) => v && others.filter((o) => o[i] === v).length === 1 && Number.isNaN(toNumber(v)));
    if (k < 0) return null;
    const gone = left.length === 1;
    return {
      kind: 'value', p, line: gone ? { a: row.line, b: 0 } : { a: 0, b: row.line }, score: 38 + (gone ? 0 : valueTrouble(row.values[k]) - 2),
      headline: gone ? 'One of these lines is missing from the bad run' : 'One more of these lines than in the good run', detail: quote(row.values[k]),
      why: [`${gone ? 'The good run' : 'The bad run'} logs this for ${quote(row.values[k])}, the other run does not`, `The other ${same === 1 ? 'line is' : `${same} lines are`} the same in both runs`],
    };
  }
  for (const y of right) {
    const alike = (x) => x.values.filter((v, k) => v === y.values[k] && v).length;
    const x = [...left].sort((u, v) => alike(v) - alike(u))[0];
    if (!x || (!alike(x) && slots.length > 1 && right.length > 1)) continue;
    y.values.forEach((value, k) => {
      const old = x.values[k];
      if (value === old || sameButNumber(old, value)) return;
      const change = judge(old, value, units[k]);
      if (!change) return;
      const score = change.score + valueTrouble(value) + 0.4 * Math.max(0, severity(p));
      if (best && best.score >= score) return;
      // With several alike lines, name the one that changed by the value that stayed the same.
      const anchor = Math.max(sa.count, sb.count) > 1 ? y.values.find((v, j) => j !== k && v === x.values[j] && v && Number.isNaN(toNumber(v))) : undefined;
      const name = names[k] && names[k] !== anchor ? names[k] : '';
      best = {
        kind: change.numeric ? 'shift' : 'value', p, line: { a: x.line, b: y.line }, score,
        headline: change.numeric ? (change.up ? 'Same message, much higher number' : 'Same message, much lower number') : name ? `A new value for ${name}` : 'Same message, new value',
        detail: `${[anchor && quote(anchor), name].filter(Boolean).join(' ')} ${quote(old)} → ${quote(value)}${units[k]}`.trim(),
        why: [`The good run says ${quote(old)}${units[k]}, the bad run says ${quote(value)}${units[k]}`, severityReason(p)],
      };
    });
  }
  return best;
}

const QUICK = /^[\d.]+(?:[nuµμm]?s|msec|millis|secs?|seconds)$/i;

// How much does it mean that one value became another?
function judge(old, value, unit) {
  const x = toNumber(old), y = toNumber(value);
  if (Number.isNaN(x) || Number.isNaN(y)) {
    if (!value || !old) return null;
    const version = /^v?\d+(\.\d+)+/;
    return { score: version.test(value) && version.test(old) ? 36 : 38 };
  }
  const doublings = Math.abs(log2((Math.abs(y) + 1e-3) / (Math.abs(x) + 1e-3)));
  if (isStatus(value) && isStatus(old) && value[0] !== old[0]) return { score: 38, numeric: false };
  if (/^\d+\.\d+\.\d/.test(value)) return { score: 36 };
  if (doublings < 1 || (Math.abs(x) < 3 && Math.abs(y) < 3 && doublings < 4)) return null;
  // Something that got faster is rarely the problem.
  const faster = y < x && QUICK.test(value + unit.trim());
  return { score: 31 + Math.min(20, 3.6 * doublings) - (faster ? 8 : 0), numeric: true, up: y > x };
}

// Two large whole numbers of about the same size, each the only one in its run.
function looksLikeId(a, b) {
  return a.counts.size <= 2 && b.counts.size <= 2 && a.min >= 100 && b.min >= 100 && Math.abs(a.logMean - b.logMean) < 1.4;
}

function numberChange(p, s) {
  const [va, vb] = s.slot.sides;
  if (!va?.numeric || !vb?.numeric || ['id', 'ip', 'time'].includes(s.slot.kind)) return null;
  const name = label(p, s);
  if (isName(s, name)) return null;
  const unit = unitOf(va) ?? unitOf(vb) ?? '', after = unitAfter(p, s);
  const show = (v) => (unit === 'time' ? duration(v) : unit === 'size' ? size(v) : `${number(v)}${after && ` ${after}`}`);
  const title = name ? `${name} ` : '';
  const line = { a: p.sides[A].first, b: p.sides[B].first };
  const shift = vb.logMean - va.logMean, doublings = Math.abs(shift) / Math.LN2;
  if (va.numbers < 5 || vb.numbers < 5) return null; // rowChange looks at these
  const noise = Math.max(0.1, va.logSpread, 0.5 * vb.logSpread);
  if (doublings >= 0.8 && Math.abs(shift) > 0.8 * noise) {
    return {
      kind: 'shift', p, entry: p.sides[B].firstEntry, line: shift > 0 ? { a: line.a, b: vb.maxLine } : line,
      score: 30 + Math.min(22, 4.5 * doublings) + Math.min(10, 2.5 * (Math.abs(shift) / noise)) + 0.5 * Math.max(0, severity(p)),
      headline: shift > 0 ? 'Same message, much higher numbers' : 'Same message, much lower numbers',
      detail: `${title}about ${show(Math.exp(va.logMean))} → ${show(Math.exp(vb.logMean))}`,
      why: [`Typical value in the good run ${show(Math.exp(va.logMean))}, in the bad run ${show(Math.exp(vb.logMean))}`, `Highest: ${show(va.max)} and ${show(vb.max)}`],
    };
  }
  const beyond = log2((vb.max + 1e-3) / (va.max + 1e-3));
  if (va.numbers >= 10 && va.max > 0 && beyond > 2.5 && Math.log(vb.max) - va.logMean > 5 * noise) {
    return {
      kind: 'shift', p, entry: p.sides[B].firstEntry, line: { a: va.maxLine, b: vb.maxLine },
      score: 28 + Math.min(20, 3.2 * beyond) + 0.5 * Math.max(0, severity(p)), headline: 'A number far beyond anything in the good run',
      detail: `${title}at most ${show(va.max)} → ${show(vb.max)}`, why: [`The highest value in the good run is ${show(va.max)}, in the bad run ${show(vb.max)}`],
    };
  }
  return null;
}

function unitOf(values) {
  if (!values.counts) return undefined;
  for (const v of values.counts.keys()) {
    if (/^[-+]?[\d.]+(?:ns|us|µs|μs|ms|msec|millis|s|secs?|seconds|min)$/i.test(v)) return 'time';
    if (/^[-+]?[\d.]+(?:[kmgt]i?b|bytes)$/i.test(v)) return 'size';
  }
  return undefined;
}

function size(v) {
  let i = 0;
  while (v >= 1024 && i < 4) { v /= 1024; i++; }
  return `${number(v)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}

function gapChange(a, b) {
  const worst = b.gaps[0], usual = Math.max(a.gaps[0]?.ms ?? 0, 1000, 20 * b.step);
  if (!worst || a.clock === null || worst.ms < 3 * usual) return null;
  return gapFinding(worst, 34 + Math.min(26, 6 * log2(worst.ms / usual)), a.gaps[0] ? `The longest silence in the good run is ${duration(a.gaps[0].ms)}` : 'The good run has no silence longer than a second');
}

const gapFinding = (gap, score, why) => ({
  kind: 'gap', p: null, entry: gap.entry, line: { a: 0, b: gap.line }, score,
  headline: `Nothing was logged for ${duration(gap.ms)}`, why: [why, 'Look at what was logged just before: it may be what got stuck'],
});

// A failure usually causes more failures, so the first sign of trouble counts for more than what follows it,
// and so does an unusual line shortly before the trouble starts.
function inOrder(found, patterns, a, b) {
  const place = a && placeInBad(patterns, a, b);
  for (const f of found) {
    if (f.line.b) f.entry = lowerBound(b.starts, f.line.b);
    else ({ entry: f.entry, sure: f.sure } = place(f.line.a));
  }
  const problems = found.filter((f) => f.p && f.entry >= 0 && !['gone', 'fewer'].includes(f.kind) && severity(f.p) >= 10)
    .sort((x, y) => x.entry - y.entry);
  // With a good run to compare with, the first new problem is the one. Without, early problems may be everyday ones,
  // so go by the one that stands out most.
  const first = a ? problems.find((f) => f.kind === 'new' || f.kind === 'value') : [...problems].sort((x, y) => y.score - x.score)[0];
  if (first) {
    first.score += a ? 12 : 6;
    if (a) first.why.push('It is the first new sign of trouble in the bad run');
    const reach = Math.max(40, b.seq.length * 0.02);
    // Everyday messages that stop or thin out as the trouble starts are a result of it.
    const result = (f) => f.kind === 'fewer' || (f.kind === 'gone' && f.p.sides[A].count > 3);
    const quiet = found.filter((f) => f !== first && !problems.includes(f) && !result(f) && f.entry <= first.entry).sort((x, y) => y.entry - x.entry);
    for (const f of found) {
      if (f === first) continue;
      const before = first.entry - f.entry;
      if (result(f)) {
        if (Math.abs(before) <= reach) f.score -= 8;
      } else if (before < 0) {
        if (problems.includes(f) && a && f.kind === 'new') f.score -= 7;
      } else if (before <= reach && !problems.includes(f)) {
        // Loud lines are easy to find. A quiet change right before them is what people miss.
        // The closest ones count most: while a program starts up, everything is close.
        f.score += (4 + 22 * Math.exp((-4 * before) / reach - quiet.indexOf(f) / 2.5)) * (f.sure ?? 1);
        f.why.push(`It comes shortly before ${a ? 'the first new sign of trouble' : 'the most unusual problem'}`);
      } else if (a && !problems.includes(f)) f.score += 3;
    }
  }
  if (a) echoes(found, b);
  const missing = found.filter((f) => f.kind === 'gone').sort((x, y) => x.p.sides[A].firstEntry - y.p.sides[A].firstEntry);
  if (missing.length > 1) missing[0].score += 4;
}

// Where a line that only the good run has would have been in the bad run, judging by the steps around it.
function placeInBad(patterns, a, b) {
  const steps = [];
  for (const p of patterns) {
    const [x, y] = p.sides;
    if (x.count === y.count && x.count && x.count <= 3) steps.push([x.firstEntry, y.firstEntry]);
  }
  steps.sort((x, y) => x[0] - y[0]);
  return (line) => {
    const entry = lowerBound(a.starts, line);
    let before = [0, 0], after = [a.seq.length, b.seq.length];
    for (const s of steps) {
      if (s[0] >= entry) { after = s; break; }
      before = s;
    }
    const share = (entry - before[0]) / Math.max(1, after[0] - before[0]);
    const near = Math.min(entry - before[0], Math.abs(after[0] - entry));
    return { entry: Math.round(before[1] + share * Math.max(0, after[1] - before[1])), sure: Math.exp(-near / Math.max(40, a.seq.length * 0.02)) };
  };
}

// One event is often logged by several parts of a program. Findings that say the same thing again move down.
function echoes(found, b) {
  const reach = Math.max(40, b.seq.length * 0.02);
  const sorted = [...found].sort((x, y) => y.score - x.score);
  sorted.forEach((f, i) => {
    for (const g of sorted.slice(0, i)) {
      const sameChange = f.kind === 'value' && g.kind === 'value' && f.detail && f.detail === g.detail;
      const n = f.p?.sides[B].count, m = g.p?.sides[B].count;
      const together = f.kind === 'new' && g.kind === 'new' && n >= 5 && Math.abs(n - m) <= 0.03 * m && Math.abs(f.entry - g.entry) <= reach;
      if (sameChange || together) {
        f.score -= sameChange ? 16 : 10;
        f.why.push(sameChange ? 'Another message shows the same change' : 'It comes together with another new message');
        return;
      }
    }
  });
}

// ---- one log

function single(patterns, log) {
  const entries = log.seq.length;
  const firsts = Float64Array.from(patterns, (p) => p.sides[B].firstEntry).sort();
  const reach = Math.max(50, Math.round(entries * 0.02));
  const found = [];
  for (const p of patterns) {
    const s = p.sides[B], sev = severity(p);
    const rarity = log2(entries / s.count);
    // New messages are normal while a program starts up. In a quiet stretch they are not.
    const near = firsts.reduce((n, e) => n + (e >= s.firstEntry - reach && e < s.firstEntry ? 1 : 0), 0);
    const sudden = s.firstEntry < 3 ? 0 : clamp(log2(Math.min(reach, s.firstEntry) / (near + 1)), 0, 9);
    const share = (s.lastEntry - s.firstEntry + 1) / entries;
    const packed = s.count >= 15 && share < 0.1 && s.count / (share * entries) > 0.05;
    const rare = s.count <= Math.max(5, entries * 0.0005);
    const options = [];
    const problem = sev >= 8;
    if (rare || packed || problem) {
      const kind = rare ? 'rare' : packed ? 'burst' : 'trouble';
      const headline = { rare: `Seen only ${times(s.count)}`, burst: `${count(s.count)} times in one short stretch`, trouble: `Reports a problem ${times(s.count)}` }[kind];
      options.push({
        kind, p, entry: s.firstEntry, line: { a: 0, b: s.first }, headline,
        score: 6 + 1.35 * sev + 1.1 * Math.min(rarity, 16) + 1.5 * sudden + (packed ? 4 : 0),
        why: [severityReason(p), rare ? `${times(s.count)[0].toUpperCase()}${times(s.count).slice(1)} in ${count(entries)} entries` : null,
          sudden > 5 ? 'It appears out of the blue, when nothing else is new' : null, packed ? `All of them between lines ${count(s.first)} and ${count(s.last)}` : null,
          p.traced ? 'It comes with a stack trace' : null],
      });
    }
    for (const slot of slotsOf(p)) options.push(oddValue(p, slot), oddNumber(p, slot));
    const best = options.filter(Boolean).sort((x, y) => y.score - x.score);
    if (best.length) found.push(best[0]);
  }
  const [worst] = log.gaps;
  const usual = Math.max(log.gaps[3]?.ms ?? 0, 1000, 30 * log.step);
  if (worst && worst.ms > 4 * usual) {
    found.push(gapFinding(worst, 34 + Math.min(20, 5 * log2(worst.ms / usual)), 'It is by far the longest silence in this log'));
  }
  inOrder(found, patterns, null, log);
  return found;
}

function oddValue(p, s) {
  const v = s.slot.sides[B];
  if (!v?.counts || v.n < 50 || v.counts.size < 2 || v.counts.size > 12 || ['id', 'ip', 'time'].includes(s.slot.kind)) return null;
  const name = label(p, s);
  if (isName(s, name)) return null;
  const sorted = [...v.counts].sort((x, y) => y[1].n - x[1].n);
  const odd = sorted.filter(([value, c]) => c.n / v.n < (valueTrouble(value) ? 0.1 : 0.005))
    .map(([value, c]) => ({ value, ...c, score: 12 + 2.2 * log2(v.n / c.n) + 1.5 * valueTrouble(value) })).sort((x, y) => y.score - x.score)[0];
  if (!odd) return null;
  return {
    kind: 'value', p, entry: p.sides[B].firstEntry, line: { a: 0, b: odd.line }, score: odd.score,
    headline: name ? `An unusual value for ${name}` : 'Same message, unusual value',
    detail: `${name ? `${name} ` : ''}${quote(odd.value)}, usually ${quote(sorted[0][0])}`,
    why: [`${quote(odd.value)} ${times(odd.n)} in ${count(v.n)} lines`, `The usual value is ${quote(sorted[0][0])}`],
  };
}

function oddNumber(p, s) {
  const v = s.slot.sides[B];
  if (!v?.numeric || v.numbers < 20 || v.max <= 0 || ['id', 'ip', 'time'].includes(s.slot.kind)) return null;
  const name = label(p, s);
  if (isName(s, name)) return null;
  const far = (Math.log(v.max) - v.logMean) / Math.max(0.15, v.logSpread), doublings = log2(v.max) - v.logMean / Math.LN2;
  if (far < 6 || doublings < 3) return null;
  const after = unitAfter(p, s) && ` ${unitAfter(p, s)}`;
  return {
    kind: 'shift', p, entry: p.sides[B].firstEntry, line: { a: 0, b: v.maxLine }, score: 26 + Math.min(14, 2 * doublings) + Math.min(8, far / 2),
    headline: 'One number far above the rest', detail: `${name ? `${name} ` : ''}${number(v.max)}${after}, usually about ${number(Math.exp(v.logMean))}${after}`,
    why: [`The highest of ${count(v.numbers)} values is ${number(v.max)}${after}, a typical one is ${number(Math.exp(v.logMean))}${after}`],
  };
}

// ---- where two runs part ways

function diverge(findings, byId, a, b) {
  // A weak difference early on (a version number, say) is not where things went wrong.
  const top = findings.slice(0, 12).filter((f) => f.score > 0.72 * findings[0].score && f.p && ['new', 'gone', 'value', 'shift'].includes(f.kind));
  if (!top.length) return null;
  // Lines both runs log, and only a few times, are the steps to line the runs up by.
  const isStep = (p) => p.sides[A].count && p.sides[B].count && p.sides[A].count <= 3 && p.sides[B].count <= 3;
  // The last thing both runs did before this entry. Prefer a rare step; if the last one is far back, take the
  // least frequent shared line nearby.
  const stepBefore = (log, side, entry) => {
    const near = Math.max(0, entry - Math.max(200, log.seq.length * 0.05));
    let best = -1, fewest = Infinity;
    for (let i = entry - 1; i >= near; i--) {
      const p = byId.get(log.seq[i]);
      if (isStep(p)) return i;
      if (i >= entry - 200 && p.sides[A].count && p.sides[B].count && p.sides[side].count < fewest) { best = i; fewest = p.sides[side].count; }
    }
    return best;
  };
  // The same step in the other run: the third time here is matched with the third time there.
  const twin = (log, other, entry) => {
    const id = log.seq[entry];
    let nth = 0, last = -1;
    for (let i = 0; i <= entry; i++) if (log.seq[i] === id) nth++;
    for (let i = 0; i < other.seq.length && nth; i++) if (other.seq[i] === id) { last = i; nth--; }
    return last;
  };
  // Put every difference on the bad run's line numbers, then take the earliest.
  const placed = top.map((f) => {
    if (f.kind !== 'gone') return { f, at: lowerBound(b.starts, f.line.b) };
    const step = stepBefore(a, A, f.p.sides[A].firstEntry);
    return { f, at: step >= 0 ? twin(a, b, step) + 0.5 : 0 };
  }).sort((x, y) => x.at - y.at);
  const { f } = placed[0];
  const side = f.kind === 'gone' ? A : B, log = side === A ? a : b;
  const entry = lowerBound(log.starts, side === A ? f.line.a : f.line.b);
  const other = side === A ? b : a, otherSide = side === A ? B : A;
  const step = stepBefore(log, side, entry), match = step >= 0 ? twin(log, other, step) : -1;
  const here = { line: log.starts[entry], text: '' };
  let next = -1;
  if (f.p.sides[otherSide].count) next = twin(log, other, entry);
  else {
    // What the other run did instead: the next thing it logs only rarely, or never on this side.
    for (let i = match + 1; i < Math.min(other.seq.length, match + 3000) && next < 0; i++) {
      const p = byId.get(other.seq[i]);
      if (!p.sides[side].count || p.sides[otherSide].count <= 3) next = i;
    }
  }
  const there = next < 0 ? null : { line: other.starts[next], text: '' };
  return {
    shared: step < 0 ? null : { [side === A ? 'a' : 'b']: log.starts[step], [side === A ? 'b' : 'a']: other.starts[match], text: '' },
    a: side === A ? here : there, b: side === B ? here : there,
  };
}
