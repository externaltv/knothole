// Finds the timestamp near the start of a line. Times are kept as written (no time zone maths),
// encoded as if they were UTC, so what is shown always matches the log.

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const DAY = 86_400_000;
const REACH = 72; // how far into a line a timestamp may start

const clock = (h, m, s, frac) =>
  ((+h * 60 + +m) * 60 + +s) * 1000 + (frac ? Math.round(+`0.${frac}` * 1000) : 0);

let lastDate = '', lastDay = 0;
function day(y, m, d) {
  const key = `${y}-${m}-${d}`;
  if (key !== lastDate) { lastDate = key; lastDay = Date.UTC(+y, +m, +d); }
  return lastDay;
}
const fullYear = (yy) => 2000 + +yy;
// Logs without a year: any fixed leap year will do, because only differences and the rest are shown.
const NO_YEAR = 2000;

const FORMATS = [
  { // 2024-05-01T12:00:00.123Z, 2024/05/01 12:00:00,123, [2024.05.01-12.00.00:123]
    re: /(?<!\d)(\d{4})[-/.](\d\d)[-/.](\d\d)[T _-](\d\d)[:.](\d\d)[:.](\d\d)(?:[.,:](\d{1,9}))?(?: ?(?:Z|UTC|[+-]\d\d:?\d\d)(?![\w:]))?/,
    ms: (m) => day(m[1], +m[2] - 1, m[3]) + clock(m[4], m[5], m[6], m[7]),
  },
  { // 01/May/2024:12:00:00 +0000, 01-May-2024 12:00:00.123
    re: /(?<!\d)(\d\d?)[-/ ](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-/ ](\d{4})[: ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?: [+-]\d{4})?/i,
    ms: (m) => day(m[3], MONTHS[m[2].toLowerCase()], m[1]) + clock(m[4], m[5], m[6], m[7]),
  },
  { // May  1 12:00:00, Wed May 01 12:00:00 2024
    re: /(?:\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? )?\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) {1,2}(\d\d?),? (?:(\d{4}) )?(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?: (\d{4})(?!\d))?/i,
    ms: (m) => day(m[3] ?? m[8] ?? NO_YEAR, MONTHS[m[1].toLowerCase()], m[2]) + clock(m[4], m[5], m[6], m[7]),
  },
  { // 5/1/2024 1:02:03 PM, 01.05.2024 13:02:03 (day first when written with dots or when it must be)
    re: /(?<!\d)(\d\d?)([/.-])(\d\d?)\2(\d{4}),? (\d\d?):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?: ?([AP])M)?/i,
    ms: (m) => {
      const dayFirst = m[2] !== '/' || +m[1] > 12;
      const [d, mo] = dayFirst ? [m[1], m[3]] : [m[3], m[1]];
      const h = m[9] ? (+m[5] % 12) + (m[9].toUpperCase() === 'P' ? 12 : 0) : m[5];
      return day(m[4], +mo - 1, d) + clock(h, m[6], m[7], m[8]);
    },
  },
  { // 24/05/01 12:00:00
    re: /(?<!\d)(\d\d)\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?/,
    ms: (m) => day(fullYear(m[1]), +m[2] - 1, m[3]) + clock(m[4], m[5], m[6], m[7]),
  },
  { // 240501 120000
    re: /^(\d\d)([01]\d)([0-3]\d) ([0-2]\d)([0-5]\d)([0-5]\d)(?!\d)/,
    ms: (m) => day(fullYear(m[1]), +m[2] - 1, m[3]) + clock(m[4], m[5], m[6]),
  },
  { // I0501 12:00:00.123456: the letter is the level and stays
    re: /(?<=^[IWEF])(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{6})/,
    ms: (m) => day(NO_YEAR, +m[1] - 1, m[2]) + clock(m[3], m[4], m[5], m[6]),
  },
  { // 05-01 12:00:00.123
    re: /(?<![\d-])([01]\d)-([0-3]\d) (\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?/,
    ms: (m) => day(NO_YEAR, +m[1] - 1, m[2]) + clock(m[3], m[4], m[5], m[6]),
  },
  { // 1714564800, 1714564800.123, 1714564800123
    re: /^(?:\[|- )?(1\d{9})(?:\.(\d{1,9})|(\d{3}))?(?![\w.])/,
    ms: (m) => +m[1] * 1000 + (m[3] ? +m[3] : m[2] ? Math.round(+`0.${m[2]}` * 1000) : 0),
  },
  { // 12:00:00.123
    re: /(?<![\w:.])(\d\d?):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?![\w:])/, clock: 'time', reach: 24,
    ms: (m) => clock(m[1], m[2], m[3], m[4]),
  },
  { // [   12.345678], seconds since start
    re: /^\[ *(\d+)\.(\d{3,6})\]/, clock: 'time',
    ms: (m) => +m[1] * 1000 + Math.round(+`0.${m[2]}` * 1000),
  },
];
for (const f of FORMATS) f.reach ??= REACH;

const STARTS = /\d/;
const CLOCK_TIME = /\d\d:\d\d:\d\d/;

export class Clock {
  constructor() {
    this.format = null;
    this.shift = 0;
    this.last = NaN;
    this.seen = 0;
    this.kind = null;
    this.time = NaN;  // of the line just read
    this.rest = '';   // that line without its timestamp
  }

  // Returns true when the line has a timestamp, and sets `time` and `rest`.
  read(line) {
    const head = line.length > REACH + 40 ? line.slice(0, REACH + 40) : line;
    if (!STARTS.test(head)) return false;
    if (this.format && this.match(this.format, head, line)) return true;
    // Once a format has proved itself, a line without it is a line without a timestamp.
    // Files that mix two formats are common enough to keep looking, but only at lines with a clock time in them.
    if (this.seen > 200 && !CLOCK_TIME.test(head)) return false;
    for (const format of FORMATS) {
      if (format !== this.format && this.match(format, head, line)) {
        this.format ??= format;
        return true;
      }
    }
    return false;
  }

  match(format, head, line) {
    const m = format.re.exec(head);
    if (!m || m.index > format.reach) return false;
    let ms = format.ms(m);
    if (Number.isNaN(ms)) return false;
    let start = m.index, end = start + m[0].length;
    if (format.clock === 'time') {
      // A clock that jumps back by half a day has passed midnight.
      if (ms + this.shift < this.last - DAY / 2) this.shift += DAY;
      ms += this.shift;
    }
    if (line[start - 1] === '[' && line[end] === ']') { start--; end++; }
    this.kind ??= format.clock ?? 'date';
    this.set(ms);
    this.rest = start === 0 ? line.slice(end) : line.slice(0, start) + line.slice(end);
    return true;
  }

  set(ms) {
    this.time = ms;
    this.last = ms;
    this.seen++;
  }

  // A value from a JSON field: an ISO string or a number of seconds, milliseconds, or finer.
  readValue(value) {
    if (typeof value === 'number' && value > 1e9) {
      while (value > 1e14) value /= 1000;
      this.set(value < 1e11 ? value * 1000 : value);
      this.kind ??= 'date';
      return true;
    }
    return typeof value === 'string' && this.read(value);
  }
}
