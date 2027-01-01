const INT_FMT = new Intl.NumberFormat('en-US');

export function fmtInt(n) {
  if (n == null || !Number.isFinite(n)) return '0';
  return INT_FMT.format(Math.round(n));
}

export function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  const digits = val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(digits)} ${units[i]}`;
}

export function fmtDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec < 10 ? sec.toFixed(1) : Math.round(sec)} s`;
  const totalMins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (totalMins < 60) return remSec ? `${totalMins}m ${remSec}s` : `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (hours < 48) return remMins ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

export function fmtNumber(val) {
  if (val == null || !Number.isFinite(val)) return '-';
  const abs = Math.abs(val);
  if (Number.isInteger(val) || abs >= 1000) return INT_FMT.format(Math.round(val));
  if (abs >= 10) return val.toFixed(1);
  if (abs >= 1) return val.toFixed(2);
  return val.toPrecision(2);
}

function pad2(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

export function fmtTimestamp(ms, clock) {
  if (!clock || ms == null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const h = pad2(d.getUTCHours());
  const m = pad2(d.getUTCMinutes());
  const s = pad2(d.getUTCSeconds());
  if (clock === 'time') return `${h}:${m}:${s}`;
  const y = d.getUTCFullYear();
  const mo = pad2(d.getUTCMonth() + 1);
  const da = pad2(d.getUTCDate());
  return `${y}-${mo}-${da} ${h}:${m}:${s}`;
}

export function fmtTimeSpan(start, end, clock) {
  if (!clock || start == null || end == null) return '';
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
  const span = Math.max(0, end - start);
  const sText = fmtTimestamp(start, clock);
  const eText = fmtTimestamp(end, clock);
  if (!sText || !eText) return '';
  if (span < 1000) return sText;
  return `${sText} to ${eText} (${fmtDurationMs(span)})`;
}

const KIND_LABELS = {
  new: 'Only in bad',
  gone: 'Missing in bad',
  more: 'Count jumped',
  fewer: 'Count dropped',
  value: 'Unusual value',
  shift: 'Number shifted',
  rare: 'Rare message',
  burst: 'Short burst',
  gap: 'Quiet gap',
  trouble: 'Repeated problem',
};

export function findingKindLabel(kind) {
  return KIND_LABELS[kind] || kind || 'Finding';
}

export function isGoodSideKind(kind) {
  return kind === 'gone' || kind === 'fewer';
}

const LEVEL_RANK = {
  fatal: 5,
  error: 4,
  warn: 3,
  info: 2,
  debug: 1,
};

export function levelRank(level) {
  return LEVEL_RANK[level] || 0;
}

export function levelLabel(level) {
  if (!level) return 'None';
  return level.charAt(0).toUpperCase() + level.slice(1);
}

const SLOT_KIND_LABELS = {
  num: 'number',
  id: 'id',
  ip: 'ip',
  time: 'time',
  str: 'text',
  any: 'value',
};

export function slotLabel(part, slots) {
  const meta = slots && Number.isInteger(part.slot) ? slots[part.slot] : null;
  if (meta && meta.name) return meta.name;
  return SLOT_KIND_LABELS[part.kind] || 'value';
}

export function patternToText(parts, slots) {
  if (!Array.isArray(parts) || parts.length === 0) return '';
  let out = '';
  for (const part of parts) {
    if (typeof part.text === 'string') {
      out += part.text;
    } else {
      out += `<${slotLabel(part, slots)}>`;
    }
  }
  return out;
}

export function renderPatternParts(container, parts, slots) {
  container.textContent = '';
  if (!Array.isArray(parts)) return;
  for (const part of parts) {
    if (typeof part.text === 'string') {
      container.appendChild(document.createTextNode(part.text));
    } else {
      const span = document.createElement('span');
      span.className = `slot-token slot-kind-${part.kind || 'any'}`;
      span.textContent = slotLabel(part, slots);
      container.appendChild(span);
    }
  }
}

const GOOD_RE = /\b(good|pass|passed|passing|ok|okay|success|successful|before|old|base|baseline|healthy|working|clean|prev|previous|ref|reference)\b/i;
const BAD_RE = /\b(bad|fail|failed|failing|failure|err|error|after|new|broken|crash|crashed|bug|issue|incident|slow|timeout|corrupt)\b/i;

function scoreName(name) {
  const clean = String(name || '').replace(/[-_./\\]+/g, ' ');
  let good = 0;
  let bad = 0;
  if (GOOD_RE.test(clean)) good += 1;
  if (BAD_RE.test(clean)) bad += 1;
  return good - bad;
}

export function guessPairOrder(file1, file2) {
  const s1 = scoreName(file1?.name);
  const s2 = scoreName(file2?.name);
  if (s2 > s1) {
    return { a: file2, b: file1 };
  }
  return { a: file1, b: file2 };
}

export function buildSummary(report) {
  const b = report.sources.b;
  const a = report.sources.a;
  const nFindings = report.findings.length;
  const nPatterns = report.patterns.length;
  const timing = report.ms != null ? `in ${fmtDurationMs(report.ms)}` : '';

  if (report.mode === 'compare' && a) {
    const totalLines = b.lines + a.lines;
    if (totalLines === 0) {
      return { text: 'Both log files are empty.', timing };
    }
    const linePart = `${fmtInt(b.lines)} lines in the bad run and ${fmtInt(a.lines)} in the good run collapse into ${fmtInt(nPatterns)} distinct ${nPatterns === 1 ? 'message' : 'messages'}.`;
    const findPart = nFindings === 0
      ? 'No major differences stood out between the runs.'
      : `${fmtInt(nFindings)} ${nFindings === 1 ? 'difference stands' : 'differences stand'} out between the runs.`;
    return { text: `${linePart} ${findPart}`, timing };
  }

  if (b.lines === 0) {
    return { text: 'This file is empty (0 lines).', timing };
  }
  const lineWord = b.lines === 1 ? 'line' : 'lines';
  const msgWord = nPatterns === 1 ? 'message' : 'messages';
  const linePart = `${fmtInt(b.lines)} ${lineWord} collapse into ${fmtInt(nPatterns)} distinct ${msgWord}.`;
  const findPart = nFindings === 0
    ? 'Nothing looks unusual.'
    : `${fmtInt(nFindings)} ${nFindings === 1 ? 'item stands' : 'items stand'} out.`;
  return { text: `${linePart} ${findPart}`, timing };
}
