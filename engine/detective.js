// Reads one or two logs and answers questions about them.
import { openLog, clean } from './reader.js';
import { Clock } from './time.js';
import { Entry, structured } from './entries.js';
import { Miner } from './miner.js';
import { maskWord } from './mask.js';
import { levelOfField } from './words.js';
import { buildReport } from './report.js';

const LONGEST = 4000;      // characters of a line that are looked at
const TIME_STEP = 64;      // entries between two remembered times
const GAPS = 8;

class Numbers {            // a growing array
  constructor(Type) { this.data = new Type(1 << 14); this.length = 0; }
  push(v) {
    if (this.length === this.data.length) {
      const bigger = new this.data.constructor(this.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = v;
  }
  done() { return this.data.subarray(0, this.length); }
}

export class Detective {
  constructor() {
    this.miner = new Miner();
    this.logs = [null, null];
  }

  // sources: { a?: Blob, b: Blob }, names: { a, b }
  async run({ a, b, names = {} }, progress = () => {}) {
    const started = performance.now();
    if (a) this.logs[0] = await this.read(0, a, names.a ?? 'good run', progress);
    this.logs[1] = await this.read(1, b, names.b ?? 'log', progress);
    progress({ side: 'b', phase: 'ranking', ...this.logs[1].progress });
    const ids = this.miner.finish();
    for (const log of this.logs) if (log) log.seq = log.seq.map((id) => ids[id]);
    this.report = buildReport(this);
    const { divergence: d } = this.report;
    if (d) {
      const text = async (side, line) => (await this.lines(side, line, 1))[0].text.slice(0, 500);
      if (d.a) d.a.text = await text('a', d.a.line);
      if (d.b) d.b.text = await text('b', d.b.line);
      if (d.shared) d.shared.text = await text('b', d.shared.b);
    }
    this.report.ms = performance.now() - started;
    return this.report;
  }

  async read(side, blob, name, progress) {
    const file = await openLog(blob);
    const seq = new Numbers(Uint32Array), starts = new Numbers(Uint32Array), times = new Numbers(Float64Array);
    const clock = new Clock();
    const levels = { fatal: 0, error: 0, warn: 0, info: 0, debug: 0, none: 0 };
    const gaps = [];
    const { miner } = this;
    const entry = new Entry();
    let open = false, entryTime = NaN, entryLevel, entryFields = null, previous = NaN, firstTime = null, lastTime = null;
    let stamped = 0, n = 0, steps = 0, stepSum = 0, lastTick = 0;

    const close = () => {
      const i = seq.length;
      const sample = entry.more ? entry.raw + entry.more : entry.raw;
      const pattern = miner.add(side, entry.text, { line: entry.line, entry: i, fields: entryFields, given: entryLevel, sample });
      if (entry.lines > 1 || entry.more) pattern.multiline = true;
      if (entry.traced) pattern.traced = true;
      seq.push(pattern.id);
      starts.push(entry.line);
      if (i % TIME_STEP === 0) times.push(entryTime === entryTime ? entryTime : previous);
      levels[pattern.level ?? 'none']++;
      if (entryTime === entryTime) {
        firstTime ??= entryTime;
        lastTime = entryTime;
        const wait = entryTime - previous;
        if (wait > 0) {
          steps++;
          stepSum += wait;
          if (wait > 1000 && (gaps.length < GAPS || wait > gaps[gaps.length - 1].ms)) {
            gaps.push({ ms: wait, line: entry.line, entry: i, from: previous });
            gaps.sort((x, y) => y.ms - x.ms);
            gaps.length = Math.min(gaps.length, GAPS);
          }
        }
        previous = entryTime;
      }
      open = false;
    };

    const start = (head, raw, line, time, level, fields) => {
      if (open) close();
      entry.reset(head, line, time === time);
      entry.raw = raw;
      entryTime = time;
      entryLevel = level;
      entryFields = fields;
      open = true;
    };

    for await (const { lines, end } of file.blocks()) {
      for (let i = 0; i < lines.length; i++) {
        n++;
        let raw = clean(lines[i]);
        if (raw.length > LONGEST) raw = raw.slice(0, LONGEST);
        if (!raw || !raw.trim()) continue;

        const record = looksStructured(raw) ? structured(raw) : null;
        if (record) {
          const time = record.time !== undefined && clock.readValue(record.time) ? clock.time : NaN;
          if (time === time) stamped++;
          start(record.text, raw, n, time, record.level === undefined ? null : levelOfField(record.level), tidyFields(record.fields));
          if (record.more) entry.more = record.more.slice(0, 4000);
          continue;
        }
        const hasTime = clock.read(raw);
        const body = hasTime ? clock.rest : raw;
        if (hasTime) stamped++;
        // A timestamp moves the text to the right, so one space after it is not an indent.
        const inner = hasTime && body.charCodeAt(0) === 32 ? body.slice(1) : body;
        if (open && entry.take(inner, raw, hasTime, stamped > (seq.length + 1) * 0.5)) continue;
        start(body, raw, n, hasTime ? clock.time : NaN, null, null);
      }
      const now = performance.now();
      if (now - lastTick > 90) {
        lastTick = now;
        progress({ side: side ? 'b' : 'a', phase: 'reading', bytes: end, totalBytes: file.size, lines: n, patterns: miner.patterns.length });
      }
    }
    if (open) close();

    return {
      file, name, levels, gaps, clock: clock.kind, start: firstTime, end: lastTime, size: blob.size,
      seq: seq.done(), starts: starts.done(), times: times.done(),
      step: steps ? stepSum / steps : 0,
      progress: { bytes: file.size, totalBytes: file.size, lines: n, patterns: miner.patterns.length },
    };
  }

  log(side) {
    const log = this.logs[side === 'a' ? 0 : 1];
    if (!log) throw new Error(`There is no log on side ${side}.`);
    return log;
  }

  async lines(side, first, count) {
    const lines = await this.log(side).file.slice(first, count);
    return lines.map(({ n, text }) => {
      text = clean(text);
      return text.length > 20_000 ? { n, text: text.slice(0, 20_000), cut: true } : { n, text };
    });
  }

  // The occurrence of a pattern at this line, or else the next one, or else the last.
  occurrence(side, pattern, line = 1) {
    const { seq, starts } = this.log(side);
    let nth = 0, previous = 0, found = 0;
    for (let i = 0; i < seq.length; i++) {
      if (seq[i] !== pattern) continue;
      if (found && starts[i] > found && found >= line) return { line: found, nth, previous, next: starts[i] };
      previous = found;
      found = starts[i];
      nth++;
    }
    return { line: found, nth, previous, next: 0 };
  }

  grid(side, columns) {
    const { seq, starts, times } = this.log(side);
    const rows = this.gridRows();
    const row = new Map(rows.map((id, i) => [id, i]));
    const rest = row.get(-1);
    const counts = new Uint32Array(rows.length * columns), first = new Uint32Array(rows.length * columns);
    const columnLine = new Uint32Array(columns), columnTime = new Float64Array(columns).fill(NaN);
    for (let c = 0; c < columns; c++) {
      const i = Math.min(seq.length - 1, Math.ceil((c * seq.length) / columns));
      if (i < 0) break;
      columnLine[c] = starts[i];
      columnTime[c] = times[Math.floor(i / TIME_STEP)];
    }
    for (let i = 0; i < seq.length; i++) {
      const cell = (row.get(seq[i]) ?? rest) * columns + Math.floor((i * columns) / seq.length);
      if (counts[cell]++ === 0) first[cell] = starts[i];
    }
    return { columns, rows, counts, first, columnLine, columnTime };
  }

  gridRows() {
    if (this.rows) return this.rows;
    const { patterns, findings } = this.report;
    const LIMIT = 160;
    const chosen = new Set(findings.map((f) => f.pattern).filter((id) => id !== null));
    for (const p of patterns) {
      if (chosen.size >= (patterns.length > LIMIT ? LIMIT - 1 : LIMIT)) break;
      chosen.add(p.id);
    }
    // First appearance as a share of the log it appears in, so that two logs of different length line up.
    const sizes = { a: this.logs[0]?.file.lines || 1, b: this.logs[1].file.lines || 1 };
    const place = (p) => (p.first.b ? p.first.b / sizes.b : p.first.a / sizes.a);
    this.rows = patterns.filter((p) => chosen.has(p.id)).sort((x, y) => place(x) - place(y)).map((p) => p.id);
    if (patterns.length > this.rows.length) this.rows.push(-1);
    return this.rows;
  }
}

function looksStructured(line) {
  const c = line.charCodeAt(0);
  return c === 123 || (c !== 32 && line.includes('=') && /(?:^|\s)(?:msg|message|event)=/.test(line));
}

// Long or wordy values are compared by their shape, so that a number inside does not make each one unique.
function tidyFields(record) {
  for (const [name, value] of record) {
    if (typeof value === 'string' && /\d/.test(value) && (value.length > 24 || /\s/.test(value))) {
      record.set(name, value.replace(/\S+/g, maskWord));
    }
  }
  return record;
}
