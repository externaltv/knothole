// Splits a line into words and hides the parts that change from line to line: numbers, IDs, addresses, times.

const KEEP = new Set(('utf8 utf-8 utf16 http2 http3 h2 h3 sha1 sha256 sha512 md5 s3 ec2 ipv4 ipv6 x86 x86_64 x64 amd64 arm64 '
  + 'win32 win64 k8s i18n l10n base64 log4j log4j2 es6 mp3 mp4 oauth2 l2 l3 b2b p2p 2d 3d').split(' '));

const MASK = new RegExp([
  '[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}',                   // UUID
  '(?<![\\d.])\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d+)?(?![\\d.]*\\d)',          // IPv4, maybe with a port
  '\\d{4}-\\d\\d-\\d\\d(?:[T_ ]\\d\\d:\\d\\d(?::\\d\\d(?:[.,]\\d+)?)?Z?)?', // date
  '(?<![\\w:])\\d{1,2}:\\d\\d(?::\\d\\d)?(?:[.,]\\d+)?(?![\\w:])',          // time
  '(?<![\\w:])(?:[0-9a-fA-F]{1,4}:){2,7}(?::?[0-9a-fA-F]{1,4})(?![\\w:])',  // IPv6, MAC
  '(?<![\\w:])(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F:]*(?![\\w])',           // shortened IPv6
  '(?<![\\w.)\\]])[-+]?\\d+(?:[.,]\\d+)*(?![A-Za-z0-9])',                   // number, version
  '[A-Za-z0-9]+(?:[.,]\\d+)*',                                              // anything else with a digit in it
].join('|'), 'g');

function maskRun(run) {
  const c = run.charCodeAt(0);
  const digitFirst = (c >= 48 && c <= 57) || c === 45 || c === 43;
  if (digitFirst && /^[-+]?\d+(?:[.,]\d+)*$/.test(run)) {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(run) ? '<ip>' : '<num>';
  }
  if (!/\d/.test(run)) return run;
  if (run.length === 36 && run[8] === '-') return '<id>';
  if (/^\d{4}-\d\d-\d\d/.test(run)) return '<time>';
  if (run.includes(':')) {
    if (/^\d{1,3}\./.test(run)) return '<ip>';
    return /^\d{1,2}:\d\d(:\d\d)?([.,]\d+)?$/.test(run) ? '<time>' : '<ip>';
  }
  if (/^0[xX]/.test(run)) return '<id>';
  let m = /^(\d+(?:[.,]\d+)*)([A-Za-z]{1,8})$/.exec(run);                   // 12ms, 5GB
  if (m && !(m[1].length + m[2].length >= 7 && /^[a-f]+$/i.test(m[2]))) return '<num>' + m[2];
  m = /^([A-Za-z]+)(\d+(?:[.,]\d+)*)$/.exec(run);                           // worker12, v1.2.3
  if (m && !(run.length >= 7 && /^[a-f]+$/i.test(m[1]))) return m[1] + '<num>';
  return '<id>';
}

const cache = new Map();

export function maskWord(word) {
  let masked = cache.get(word);
  if (masked !== undefined) return masked;
  masked = KEEP.has(word.toLowerCase()) ? word : collapse(word.replace(MASK, maskRun));
  if (cache.size > 50_000) cache.clear();
  cache.set(word, masked);
  return masked;
}

// Long tokens such as JWTs or base64 come out as a chain of pieces: that is one ID.
function collapse(masked) {
  const pieces = masked.match(/<(?:id|num|ip|time)>/g);
  if (!pieces || pieces.length < 4 || !masked.includes('<id>')) return masked;
  const key = /^[\w.-]+[=:]/.exec(masked);
  if (/[/?&]/.test(masked)) return masked.replace(/[\w.+=-]*<id>[\w<>.+=-]*/g, '<id>');
  return (key ? key[0] : '') + '<id>';
}

export const MAX_WORDS = 120;
const NUM = '<num>', ID = '<id>', REST = '<*>';

// Reads a line once, without creating any strings for the words that stay as they are. Afterwards `starts` and
// `ends` say where the words are, and `hash` is the same for all lines that look the same once masked.
export class Scanner {
  constructor() {
    this.starts = new Int32Array(MAX_WORDS);
    this.ends = new Int32Array(MAX_WORDS);
    this.count = 0;
    this.hash = 0;
  }

  scan(line) {
    const { starts, ends } = this;
    const length = line.length;
    let n = 0, i = 0, h1 = 0x811c9dc5, h2 = 0x1b873593;
    while (i < length) {
      let c = line.charCodeAt(i);
      if (c === 32 || c === 9) { i++; continue; }
      const start = i, w1 = h1, w2 = h2;
      let digit = false;
      starts[n] = start;
      if (n === MAX_WORDS - 1) {          // the tail of an endless line counts as one word
        ends[n++] = length;
        [h1, h2] = mix(h1, h2, REST);
        break;
      }
      for (; i < length; i++) {
        c = line.charCodeAt(i);
        if (c === 32 || c === 9) break;
        if (c >= 48 && c <= 57) { digit = true; }
        h1 = Math.imul(h1 ^ c, 0x01000193);
        h2 = Math.imul(h2 ^ c, 0x5bd1e995);
        h2 ^= h2 >>> 13;
      }
      ends[n++] = i;
      if (digit) [h1, h2] = mix(w1, w2, maskSlice(line, start, i));
      h1 = Math.imul(h1 ^ 32, 0x01000193);
      h2 = Math.imul(h2 ^ 32, 0x5bd1e995);
      h2 ^= h2 >>> 13;
    }
    this.count = n;
    this.hash = (h1 >>> 0) * 262144 + (h2 >>> 14); // 50 bits, so there is room for a level below 2^53
  }

  word(line, i) { return line.slice(this.starts[i], this.ends[i]); }
}

const mixed = [0, 0];
function mix(h1, h2, text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h2 ^= h2 >>> 13;
  }
  mixed[0] = h1;
  mixed[1] = h2;
  return mixed;
}

// maskWord for a part of a line, with a short cut for plain numbers and for IDs such as '4e4454e55017:'.
function maskSlice(line, start, end) {
  let changes = 0, letters = 0, previous = 0, i = start;
  for (; i < end; i++) {
    const c = line.charCodeAt(i);
    const kind = c >= 48 && c <= 57 ? 1 : (c >= 97 && c <= 122) || (c >= 65 && c <= 90) ? 2 : 0;
    if (!kind) break;
    if (kind === 2) letters++;
    if (kind !== previous) changes++;
    previous = kind;
  }
  if (i > start && (i === end || (i === end - 1 && TAIL.has(line.charCodeAt(i))))) {
    if (!letters) return i === end ? NUM : NUM + line[i];
    if (changes > 3 && i - start > 6) return i === end ? ID : ID + line[i];
  }
  return maskWord(line.slice(start, end));
}
const TAIL = new Set([...':,;)]'].map((c) => c.charCodeAt(0)));

const SCALE = {
  ns: 1e-6, us: 1e-3, 'µs': 1e-3, 'μs': 1e-3, ms: 1, msec: 1, millis: 1, s: 1000, sec: 1000, secs: 1000, seconds: 1000, m: 60_000, min: 60_000, h: 3_600_000,
  b: 1, bytes: 1, kb: 1024, kib: 1024, k: 1024, mb: 1048576, mib: 1048576, gb: 1073741824, gib: 1073741824, tb: 1099511627776,
};
const NUMBER = /^([-+]?\d+(?:\.\d+)?)([a-zA-Zµμ]{0,7})$/;

// The value of '12', '1.5s' (1500) or '4KB' (4096); NaN for anything else. Exact digits matter more than units,
// so an unknown unit keeps the plain number.
export function toNumber(text) {
  const m = NUMBER.exec(text.includes(',') ? text.replace(/,(?=\d{3}(?!\d))/g, '') : text);
  if (!m) return NaN;
  return +m[1] * (SCALE[m[2].toLowerCase()] ?? 1);
}

const SECRET = /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credentials?|authorization|cookie)["']?\s*[=:]\s*["']?)(?:(?:bearer|basic)\s+)?[^\s"',;&]+/gi;
const BEARER = /\b(bearer|basic) +[\w.+/=-]{8,}/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const HOME = /([\\/](?:Users|home|Documents and Settings)[\\/])[^\\/\s"':]+/gi;

// For sharing: hides what could identify someone (IDs, addresses, e-mails, home folders, passwords) and keeps
// times, amounts and durations, because they are often the clue.
export function redact(text) {
  return text.replace(SECRET, '$1<secret>').replace(BEARER, '$1 <secret>').replace(EMAIL, '<email>').replace(HOME, '$1<user>')
    .replace(MASK, (run) => {
      const masked = maskRun(run);
      if (masked === '<id>' || masked === '<ip>') return masked;
      return masked.includes('<num>') ? run.replace(/(?<![\d.])\d{5,}(?!\.?\d)/g, '<num>') : run;
    });
}
