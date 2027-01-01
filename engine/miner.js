// Groups lines into patterns. The idea comes from Drain (He et al., 2017): compare a line only with patterns of the
// same length and start. Two changes: words that carry the outcome ("passed", "refused") never become a blank,
// and a word becomes a blank on thin evidence only when many different words have been seen in its place.
import { MAX_WORDS, Scanner, maskWord } from './mask.js';
import { isOutcome, levelOf, troubleIn } from './words.js';
import { Values } from './values.js';


const ALIKE = 0.62;          // share of the fixed words that must agree
const MANY = 5;              // different words in one place that prove it is a blank
const CROWD = 400;           // patterns of one length before an early tidy-up
// Part of the key, so that the same text at two stated levels makes two patterns.
const LEVEL_KEY = { fatal: 1, error: 2, warn: 3, info: 4, debug: 5 };
export const ROWS = 8;       // patterns seen no more often than this are compared entry by entry
const ANY_MASK = /<(?:num|id)>/g;
const START = /<\w+>(?:,<\w+>)*/g;
const MASKED = /<(?:num|id|ip|time|\*)>/;

const isBlank = (token) => token.charCodeAt(0) === 60 ? MASKED.test(token) : token.includes('<') && MASKED.test(token);
const PLAIN = /^["'`([]?[A-Za-z]{2,}["'`)\].,:;]*$/;
const identifier = (word) => /[\w][._/\\:@=-][\w]|[a-z][A-Z]|^["'`]|["'`]$|=/.test(word);

class Side {
  constructor() {
    this.count = 0;
    this.first = this.last = 0;           // line numbers
    this.firstEntry = this.lastEntry = 0; // positions among the entries
    this.sample = '';
    this.rows = [];                       // the values of the first few entries, one Map from slot to value each
  }
}

class Slot {
  constructor(token, name) {
    this.sides = [null, null];
    this.shape(token);
    this.name = name ?? this.nameFrom(token);
  }

  // Which part of the word is the value: 'took=<num>ms,' has the value '12ms'.
  shape(token) {
    const m = /<(num|id|ip|time|\*)>/.exec(token);
    const single = m && !MASKED.test(token.slice(m.index + m[0].length));
    this.kind = !m ? 'str' : m[1] === '*' || !single ? 'any' : m[1];
    this.before = single ? m.index : 0;
    const tail = single ? token.slice(m.index + m[0].length) : '';
    this.after = tail.length - (/^[A-Za-zµμ%]*/.exec(tail)[0].length);
    this.token = token;
  }

  nameFrom(token) {
    const m = /^["'({[]*([A-Za-z_][\w.-]*)["']?[=:]/.exec(token);
    return m ? m[1] : '';
  }

  value(raw) {
    return this.before || this.after ? raw.slice(this.before, raw.length - this.after) : raw;
  }

  at(side) { return (this.sides[side] ??= new Values()); }
}

class Pattern {
  constructor(id, level, tokens) {
    this.id = id;
    this.level = level;
    this.tokens = tokens;
    this.trouble = 0;
    this.sides = [new Side(), new Side()];
    this.slots = new Map();   // position -> Slot
    this.fields = null;       // name -> Slot, for structured logs
    this.into = null;         // the pattern this one was merged into
    tokens.forEach((t, i) => { if (isBlank(t)) this.slots.set(i, new Slot(t)); });
    this.positions = [...this.slots.keys()];
  }

  get total() { return this.sides[0].count + this.sides[1].count; }
}

export class Miner {
  constructor() {
    this.patterns = [];
    this.buckets = new Map();   // level, length, first word -> patterns
    this.crowds = new Map();    // level, length -> number of patterns
    this.seen = new Map();      // hash of a masked line -> pattern
    this.scanner = new Scanner();
  }

  // Returns the pattern for one entry. `given` is the level when the log states it in a field of its own.
  add(side, text, { line, entry, fields = null, given = null, sample = text }) {
    const { scanner } = this;
    scanner.scan(text);
    const key = scanner.hash * 8 + (given ? LEVEL_KEY[given] : 0);
    let pattern = this.seen.get(key);
    if (!pattern) {
      const masked = [];
      for (let i = 0; i < scanner.count; i++) masked.push(i === MAX_WORDS - 1 ? '<*>' : maskWord(scanner.word(text, i)));
      pattern = this.place(given ?? levelOf(text), masked);
      if (this.seen.size > 200_000) this.seen.clear();
      this.seen.set(key, pattern);
      pattern.trouble = Math.max(pattern.trouble, troubleIn(text));
    }
    while (pattern.into) pattern = pattern.into;

    const s = pattern.sides[side];
    if (s.count++ === 0) {
      s.first = line;
      s.firstEntry = entry;
      s.sample = sample;
    }
    s.last = line;
    s.lastEntry = entry;
    if (s.count <= ROWS) s.rows.push({ line, words: Array.from({ length: scanner.count }, (_, i) => scanner.word(text, i)), fields });
    for (const i of pattern.positions) {
      const slot = pattern.slots.get(i);
      slot.at(side).add(slot.value(scanner.word(text, i)), line);
    }
    if (fields) this.addFields(pattern, side, fields, line);
    return pattern;
  }

  addFields(pattern, side, fields, line) {
    pattern.fields ??= new Map();
    for (const [name, value] of fields) {
      let slot = pattern.fields.get(name);
      if (!slot) {
        if (pattern.fields.size >= 40) continue;
        slot = new Slot(typeof value === 'number' ? '<num>' : 'x', name);
        pattern.fields.set(name, slot);
      }
      slot.at(side).add(value, line);
    }
  }

  place(level, masked) {
    const crowd = `${level} ${masked.length}`;
    const bucketKey = `${crowd} ${(masked[0] ?? '').replace(START, '<>')}`;
    let bucket = this.buckets.get(bucketKey);
    if (!bucket) this.buckets.set(bucketKey, (bucket = []));
    let best = null, bestScore = ALIKE;
    for (const p of bucket) {
      const score = alike(p, masked);
      if (score >= bestScore && (score > bestScore || !best)) { best = p; bestScore = score; }
    }
    if (best) {
      this.generalise(best, masked);
      return best;
    }
    const p = new Pattern(this.patterns.length, level, masked.slice());
    this.patterns.push(p);
    bucket.push(p);
    const size = (this.crowds.get(crowd) ?? 0) + 1;
    this.crowds.set(crowd, size);
    if (size % CROWD === 0) {
      this.tidy(level, masked.length);
      while (p.into) return p.into;
    }
    return p;
  }

  // Turns the positions where the pattern and the new words disagree into blanks.
  generalise(p, masked) {
    for (let i = 0; i < masked.length; i++) {
      if (masked[i] !== p.tokens[i] && !fits(p.tokens[i], masked[i])) this.blank(p, i, masked[i]);
    }
  }

  blank(p, i, other) {
    const old = p.tokens[i];
    const token = common(old, other);
    p.tokens[i] = token;
    let slot = p.slots.get(i);
    if (slot) {
      const before = slot.before, after = slot.after;
      slot.shape(token);
      // Values collected so far were cut for the old shape. Keep them only if the shape is the same.
      if (slot.before !== before || slot.after !== after) slot.sides = [null, null];
    } else {
      slot = new Slot(token);
      p.slots.set(i, slot);
      p.positions = [...p.slots.keys()].sort((x, y) => x - y);
      p.sides.forEach((s, side) => { if (s.count) slot.at(side).add(slot.value(old), s.first, s.count); });
    }
  }

  // Merges patterns that are the same except for one word, when there are many different words in that place.
  tidy(level, length) {
    const group = [];
    for (const [key, bucket] of this.buckets) {
      if (key.startsWith(`${level} ${length} `)) group.push(...bucket);
    }
    if (group.length < MANY) return;
    for (let i = 0; i < length; i++) {
      const families = new Map();
      for (const p of group) {
        if (p.into || isOutcome(p.tokens[i])) continue;
        if (p.tokens.filter((t, j) => j !== i && !isBlank(t) && /[A-Za-z]{2}/.test(t)).length < 1) continue;
        const key = p.tokens.map((t, j) => (j === i ? '' : t)).join(' ');
        const family = families.get(key);
        if (family) family.push(p); else families.set(key, [p]);
      }
      for (const family of families.values()) {
        if (family.length < (length <= 2 ? MANY * 4 : MANY)) continue;
        const [target, ...rest] = family.sort((x, y) => y.total - x.total || x.id - y.id);
        for (const p of rest) this.absorb(target, p);
      }
    }
    let size = 0;
    for (const [key, bucket] of this.buckets) {
      if (!key.startsWith(`${level} ${length} `)) continue;
      const kept = bucket.filter((p) => !p.into);
      size += kept.length;
      this.buckets.set(key, kept);
    }
    this.crowds.set(`${level} ${length}`, size);
  }

  absorb(target, p) {
    this.generalise(target, p.tokens);
    for (const [i, slot] of target.slots) {
      const from = p.slots.get(i);
      p.sides.forEach((s, side) => {
        if (!s.count) return;
        if (from?.sides[side] && from.before === slot.before && from.after === slot.after) slot.at(side).merge(from.sides[side]);
        else if (!from) slot.at(side).add(slot.value(p.tokens[i]), s.first, s.count);
      });
    }
    if (p.fields) {
      target.fields ??= new Map();
      for (const [name, from] of p.fields) {
        const slot = target.fields.get(name);
        if (!slot) target.fields.set(name, from);
        else from.sides.forEach((v, side) => { if (v) slot.at(side).merge(v); });
      }
    }
    p.sides.forEach((s, side) => {
      const t = target.sides[side];
      if (!s.count) return;
      if (!t.count || s.first < t.first) Object.assign(t, { first: s.first, firstEntry: s.firstEntry, sample: s.sample });
      if (s.last > t.last) Object.assign(t, { last: s.last, lastEntry: s.lastEntry });
      t.count += s.count;
      t.rows = [...t.rows, ...s.rows].slice(0, ROWS);
    });
    target.trouble = Math.max(target.trouble, p.trouble);
    p.into = target;
  }

  // A second run often has another host name, user or version in every line. When the same swap of one word explains
  // several pairs of patterns, each seen in only one of the runs, they are the same patterns.
  align() {
    const only = (side) => this.patterns.filter((p) => !p.into && p.sides[side].count && !p.sides[1 - side].count).slice(0, 3000);
    const byShape = new Map();
    for (const p of only(0)) {
      const key = `${p.level} ${p.tokens.length}`;
      if (byShape.has(key)) byShape.get(key).push(p); else byShape.set(key, [p]);
    }
    const pairs = [], swaps = new Map();
    for (const p of only(1)) {
      for (const q of byShape.get(`${p.level} ${p.tokens.length}`) ?? []) {
        const swap = swapped(q.tokens, p.tokens);
        if (!swap) continue;
        pairs.push({ p, q, swap });
        swaps.set(swap, (swaps.get(swap) ?? 0) + 1);
      }
    }
    for (const { p, q, swap } of pairs) {
      if (swaps.get(swap) >= 3 && !p.into && !q.into) this.absorb(q, p);
    }
  }

  finish() {
    for (const crowd of this.crowds.keys()) {
      const [level, length] = crowd.split(' ');
      this.tidy(level, +length);
    }
    this.align();
    // id -> id of the pattern it ended up in
    return Uint32Array.from(this.patterns, (p) => { while (p.into) p = p.into; return p.id; });
  }
}

// The one word that differs between two patterns, as 'old\nnew'; null when there is no such word.
function swapped(a, b) {
  let swap = null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i] || fits(a[i], b[i]) || fits(b[i], a[i])) continue;
    const next = `${a[i]}\n${b[i]}`;
    if ((swap && swap !== next) || isOutcome(a[i]) || isOutcome(b[i])) return null;
    swap = next;
  }
  return swap;
}

// How much of the fixed text agrees, 0 to 1. A different outcome word means 0.
function alike(p, masked) {
  let same = 0, all = 0;
  const { tokens } = p;
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i], b = masked[i];
    if (a === b) {
      const weight = isBlank(a) ? 0.35 : 1;
      same += weight;
      all += weight;
    } else if (fits(a, b)) {
      continue;
    } else {
      const blankA = isBlank(a), blankB = isBlank(b);
      if (blankA && blankB) { all += 0.35; continue; }
      if (isOutcome(a) || isOutcome(b)) return 0;
      // Plain words that differ weigh more than names, paths and the like.
      all += blankA || blankB || (identifier(a) && identifier(b)) ? 0.7 : PLAIN.test(a) && PLAIN.test(b) ? 2 : 1.15;
    }
  }
  return all ? same / all : 1;
}

// Does the word fit a position that is already a blank?
function fits(token, word) {
  const star = token.indexOf('<*>');
  if (star < 0) return false;
  if (token.length === 3) return true;
  return word.length >= token.length - 3 && word.startsWith(token.slice(0, star)) && word.endsWith(token.slice(star + 3));
}

// 'user=alice,' and 'user=bob,' have 'user=<*>,' in common.
function common(a, b) {
  // Two kinds of ID, such as a hex number that happens to have no letters in it, are still an ID.
  const id = a.replace(ANY_MASK, '<id>');
  if (id === b.replace(ANY_MASK, '<id>')) return id;
  const starA = a.indexOf('<*>'), starB = b.indexOf('<*>');
  const limit = Math.min(a.length, b.length, starA < 0 ? Infinity : starA, starB < 0 ? Infinity : starB);
  let start = 0, edge = 0;
  while (start < limit && a[start] === b[start] && a[start] !== '<') {
    start++;
    if ('=:([{"\'/@'.includes(a[start - 1])) edge = start;
  }
  let end = 0, tail = 0;
  while (end < Math.min(a.length, b.length) - edge && a[a.length - 1 - end] === b[b.length - 1 - end] && a[a.length - 1 - end] !== '>') {
    end++;
    if (')]}"\',;:/'.includes(a[a.length - end])) tail = end;
  }
  if (starA >= 0) tail = Math.min(tail, a.length - starA - 3);
  if (starB >= 0) tail = Math.min(tail, b.length - starB - 3);
  return a.slice(0, edge) + '<*>' + (tail ? a.slice(a.length - tail) : '');
}
