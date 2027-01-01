// Shared timestamp formatters, log builder, and synthetic domain helpers.
// All timestamps are derived strictly from deterministic fixed UTC epochs (never wall-clock Date.now()).

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

export function pad3(n) {
  if (n < 10) return '00' + n;
  if (n < 100) return '0' + n;
  return String(n);
}

export function pad4(n) {
  if (n < 10) return '000' + n;
  if (n < 100) return '00' + n;
  if (n < 1000) return '0' + n;
  return String(n);
}

export function pad6(n) {
  return String(n).padStart(6, '0');
}

/**
 * Compute UTC date components from epoch milliseconds without relying on local TZ.
 */
export function utcParts(epochMs) {
  const d = new Date(Math.floor(epochMs));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    monthName: MONTHS_SHORT[d.getUTCMonth()],
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    min: d.getUTCMinutes(),
    sec: d.getUTCSeconds(),
    ms: d.getUTCMilliseconds(),
  };
}

/** 2026-04-02T09:14:22.104Z */
export function fmtIso(epochMs) {
  const p = utcParts(epochMs);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad3(p.ms)}Z`;
}

/** 2026-04-02T09:14:22.104281Z */
export function fmtIsoMicro(epochMs, microFrac = 0) {
  const p = utcParts(epochMs);
  const us = p.ms * 1000 + (microFrac % 1000);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad6(us)}Z`;
}

/** 2026-04-02 09:14:22.104 */
export function fmtSpaceMs(epochMs) {
  const p = utcParts(epochMs);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad3(p.ms)}`;
}

/** 2026-04-02 09:14:22,104 */
export function fmtCommaMs(epochMs) {
  const p = utcParts(epochMs);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)},${pad3(p.ms)}`;
}

/** 02/05/2026 01:04:12,340 (European local date format) */
export function fmtLocalEu(epochMs) {
  const p = utcParts(epochMs);
  return `${pad2(p.day)}/${pad2(p.month)}/${p.year} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)},${pad3(p.ms)}`;
}

/** Apr 11 03:01:02 (RFC3164 syslog) */
export function fmtSyslog(epochMs) {
  const p = utcParts(epochMs);
  const dayStr = p.day < 10 ? ' ' + p.day : String(p.day);
  return `${p.monthName} ${dayStr} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}`;
}

/** Apr 11 03:01:02.341 (Cisco/network syslog with ms) */
export function fmtSyslogMs(epochMs) {
  const p = utcParts(epochMs);
  const dayStr = p.day < 10 ? ' ' + p.day : String(p.day);
  return `${p.monthName} ${dayStr} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad3(p.ms)}`;
}

/** 0414 11:02:14.221094 (Kubernetes klog) */
export function fmtKlog(epochMs, microFrac = 0) {
  const p = utcParts(epochMs);
  const us = p.ms * 1000 + (microFrac % 1000);
  return `${pad2(p.month)}${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad6(us)}`;
}

/** 2026.05.12-19.14.02:418 (Unreal-style game client) */
export function fmtUnreal(epochMs) {
  const p = utcParts(epochMs);
  return `${p.year}.${pad2(p.month)}.${pad2(p.day)}-${pad2(p.hour)}.${pad2(p.min)}.${pad2(p.sec)}:${pad3(p.ms)}`;
}

/** 14:02:18.412 (time only) */
export function fmtTimeMs(epochMs) {
  const p = utcParts(epochMs);
  return `${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${pad3(p.ms)}`;
}

/**
 * Fixed UTC epoch helper: Date.UTC(y, m-1, d, h, min, s)
 */
export function epoch(y, m, d, h = 0, min = 0, s = 0) {
  return Date.UTC(y, m - 1, d, h, min, s, 0);
}

/**
 * Log accumulator that tracks exact 1-based line numbers for cause lines.
 */
export function createLogBuilder(eol = '\n') {
  const lines = [];
  const marked = [];

  function add(line, isCause = false) {
    if (line.includes('\n')) {
      const parts = line.split('\n');
      for (let i = 0; i < parts.length; i++) {
        lines.push(parts[i]);
        if (isCause && i === 0) marked.push(lines.length);
      }
      return;
    }
    lines.push(line);
    if (isCause) marked.push(lines.length);
  }

  function addMany(arr, markIndex = -1) {
    for (let i = 0; i < arr.length; i++) {
      lines.push(arr[i]);
      if (i === markIndex) marked.push(lines.length);
    }
  }

  function finish() {
    return {
      text: lines.join(eol),
      causeLines: marked,
      lineCount: lines.length,
    };
  }

  return { add, addMany, finish, get length() { return lines.length; } };
}

/**
 * Helper to create a monotonic clock with realistic jitter and occasional slight out-of-order steps.
 */
export function createClock(startMs, rng) {
  let t = startMs;
  return {
    now() { return t; },
    step(minMs, maxMs) {
      t += rng.int(minMs, maxMs);
      return t;
    },
    jitter(maxBackMs = 4) {
      return Math.max(startMs, t - rng.int(0, maxBackMs));
    },
  };
}

/**
 * Build a Zipfian-like weighted table from templates: [{ weight, fn }]
 */
export function pickWeightedFn(rng, entries) {
  let total = 0;
  for (let i = 0; i < entries.length; i++) total += entries[i].w;
  let r = rng.next() * total;
  for (let i = 0; i < entries.length; i++) {
    r -= entries[i].w;
    if (r <= 0) return entries[i].fn;
  }
  return entries[entries.length - 1].fn;
}
