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

// One pass over the line: words are separated by spaces and tabs. Fills `raw` and `masked`, returns the count.
export function words(line, raw, masked, max = 120) {
  let n = 0, start = -1, digit = false;
  const length = line.length;
  for (let i = 0; i <= length; i++) {
    const c = i < length ? line.charCodeAt(i) : 32;
    if (c === 32 || c === 9) {
      if (start < 0) continue;
      if (n === max - 1 && i < length) { // the tail of an endless line counts as one word
        raw[n] = line.slice(start);
        masked[n++] = '<*>';
        return n;
      }
      const word = line.slice(start, i);
      raw[n] = word;
      masked[n++] = digit ? maskWord(word) : word;
      start = -1;
      digit = false;
    } else {
      if (start < 0) start = i;
      if (c >= 48 && c <= 57) digit = true;
    }
  }
  return n;
}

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

const PII = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

// For sharing: the whole line with everything that could identify something replaced.
export function redact(line) {
  return line.replace(PII, '<email>').replace(/\S+/g, (w) => (/\d/.test(w) ? maskWord(w) : w));
}
