// Deterministic timestamp and log-building helpers (no current clock usage).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function pad3(n) {
  return n < 10 ? '00' + n : n < 100 ? '0' + n : '' + n;
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function pad6(n) {
  return String(n).padStart(6, '0');
}

export function decomposeUtc(epochMs) {
  const d = new Date(epochMs);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    mon: MONTHS[d.getUTCMonth()],
    dayName: DAYS[d.getUTCDay()],
    d: d.getUTCDate(),
    H: d.getUTCHours(),
    M: d.getUTCMinutes(),
    S: d.getUTCSeconds(),
    ms: d.getUTCMilliseconds(),
  };
}

// Deterministic base epoch in 2026 (fixed anchor, never Date.now())
export function runStartEpoch(rng, isBad) {
  const anchor = Date.UTC(2026, 2, 10, 6, 0, 0, 0); // 2026-03-10T06:00:00Z
  const dayOffset = isBad ? rng.int(1, 5) : 0;
  const hourOffset = rng.int(0, 14);
  const minOffset = rng.int(0, 59);
  const secOffset = rng.int(0, 59);
  return anchor + (((dayOffset * 24 + hourOffset) * 60 + minOffset) * 60 + secOffset) * 1000;
}

export function fmtIso(ms) {
  const t = decomposeUtc(ms);
  return `${t.y}-${pad2(t.m)}-${pad2(t.d)}T${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}Z`;
}

export function fmtIso7(ms, extraDigits = 1234) {
  const t = decomposeUtc(ms);
  return `${t.y}-${pad2(t.m)}-${pad2(t.d)}T${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}${pad4(extraDigits)}Z`;
}

export function fmtSpaceMs(ms) {
  const t = decomposeUtc(ms);
  return `${t.y}-${pad2(t.m)}-${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}`;
}

export function fmtCommaMs(ms) {
  const t = decomposeUtc(ms);
  return `${t.y}-${pad2(t.m)}-${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)},${pad3(t.ms)}`;
}

export function fmtShortYear(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.y % 100)}/${pad2(t.m)}/${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}`;
}

export function fmtSlashSec(ms) {
  const t = decomposeUtc(ms);
  return `${t.y}/${pad2(t.m)}/${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}`;
}

export function fmtClf(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.d)}/${t.mon}/${t.y}:${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)} +0000`;
}

export function fmtApacheErr(ms, usec = 123) {
  const t = decomposeUtc(ms);
  return `${t.dayName} ${t.mon} ${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}${pad3(usec)} ${t.y}`;
}

export function fmtSyslog(ms) {
  const t = decomposeUtc(ms);
  const day = t.d < 10 ? ' ' + t.d : '' + t.d;
  return `${t.mon} ${day} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}`;
}

export function fmtBind(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.d)}-${t.mon}-${t.y} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}`;
}

export function fmtRedis(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.d)} ${t.mon} ${t.y} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}`;
}

export function fmtKlog(ms, usec = 0) {
  const t = decomposeUtc(ms);
  return `${pad2(t.m)}${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}${pad3(usec)}`;
}

export function fmtLogcat(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.m)}-${pad2(t.d)} ${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}.${pad3(t.ms)}`;
}

export function fmtHms(ms) {
  const t = decomposeUtc(ms);
  return `${pad2(t.H)}:${pad2(t.M)}:${pad2(t.S)}`;
}

export function fmtWinLocal(ms) {
  const t = decomposeUtc(ms);
  const ampm = t.H >= 12 ? 'PM' : 'AM';
  const h12 = t.H % 12 === 0 ? 12 : t.H % 12;
  return `${pad2(t.m)}/${pad2(t.d)}/${t.y} ${pad2(h12)}:${pad2(t.M)}:${pad2(t.S)} ${ampm}`;
}

// LogBuilder tracks exact 1-based line numbers even when pushing multi-line entries.
export function createLogBuilder(eol = '\n') {
  const lines = [];
  const causeLines = [];

  function add(text, isCause = false) {
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      lines.push(parts[i]);
      if (isCause && i === 0) {
        causeLines.push(lines.length);
      }
    }
  }

  function addLines(arr, causeIndex = -1) {
    for (let i = 0; i < arr.length; i++) {
      lines.push(arr[i]);
      if (i === causeIndex) {
        causeLines.push(lines.length);
      }
    }
  }

  function count() {
    return lines.length;
  }

  function build() {
    return {
      text: lines.join(eol) + eol,
      causeLines,
      lineCount: lines.length,
    };
  }

  return { add, addLines, count, build };
}

// Helper to verify that every scenario respects message diversity cleanly
export function clampInt(v, min, max) {
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function padLeft(v, width) {
  return String(v).padStart(width, ' ');
}

export function padRight(v, width) {
  return String(v).padEnd(width, ' ');
}
