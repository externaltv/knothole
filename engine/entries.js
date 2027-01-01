// Decides where one log entry ends and the next begins, so a stack trace counts as one thing.

const FRAME = /^\s*(?:at [\w$.<>\/]+.*[(:]|at [\w$.<>]+$|File ".*", line \d+|\.\.\. \d+ (?:more|common)|Caused by: |Suppressed: |#\d+[: ]+(?:0x)?[\w<]|\d+: +(?:0x[\da-f]+ - )?[\w<][\w:<>$ ]+$|goroutine \d+ \[|created by |stack backtrace:|stacktrace:|Stack trace:|from .+:\d+:in |--- End of |\^[~^]*\s*$|[~^]+\s*$|\s+\.\.\.)/i;
const EXCEPTION = /^\s*(?:Caused by: |Suppressed: |Uncaught |Unhandled )?((?:[A-Za-z_$][\w$]*[.:]+)*[A-Z][\w$]*(?:Error|Exception|Warning|Interrupt|Exit|Fault)\b(?::.*)?)$/;
const TRACEBACK = /Traceback \(most recent call last\)/;
const CLOSER = /^\s*[}\])]+[,;]?\s*$/;
const MAX_LINES = 500;

export class Entry {
  reset(head, line, timed) {
    this.head = head;
    this.line = line;
    this.timed = timed;
    this.lines = 1;
    this.cause = '';
    this.inTrace = TRACEBACK.test(head);
    this.traced = this.inTrace;
    this.more = '';
  }

  // Takes the line in if it belongs to this entry. `stamped`: it has a timestamp of its own; `timed`: most lines do.
  take(body, raw, stamped, timed) {
    if (this.lines >= MAX_LINES) return false;
    if (!this.belongs(body, stamped, timed)) return false;
    this.lines++;
    if (this.more.length < 4000) this.more += '\n' + raw;
    return true;
  }

  belongs(body, stamped, timed) {
    const indented = body.charCodeAt(0) === 32 || body.charCodeAt(0) === 9;
    if (this.inTrace) {
      if (indented || FRAME.test(body)) return true;
      const m = EXCEPTION.exec(body);
      this.inTrace = false;            // a Python traceback ends with its exception, which is not indented
      if (m || /^[\w.]+: /.test(body)) { this.cause = (m ? m[1] : body).trim(); return true; }
      return false;
    }
    if (TRACEBACK.test(body)) {
      if (stamped || !timed) return false;
      this.inTrace = this.traced = true;
      return true;
    }
    if (FRAME.test(body)) {
      const m = /^\s*Caused by: (.*)/.exec(body);
      if (m) this.cause = m[1];        // the last one is the deepest
      this.traced = true;
      return true;
    }
    if (stamped || !timed) return false;
    const m = EXCEPTION.exec(body);
    if (m) { this.cause ||= m[1]; return true; }
    return indented || CLOSER.test(body) || body.startsWith('During handling of the above');
  }

  // What the entry says, in one line: a trace is known by its exception, not by 'Traceback'.
  get text() {
    return this.cause ? `${this.head} › ${this.cause}` : this.head;
  }
}

const MESSAGE = ['msg', 'message', 'event', 'log', 'text', 'body', '@message', 'MESSAGE', 'short_message'];
const LEVEL = ['level', 'severity', 'lvl', 'loglevel', 'log_level', 'log.level', 'levelname', 'PRIORITY'];
const TIME = ['time', 'timestamp', 'ts', '@timestamp', 't', 'datetime', 'date', 'asctime'];
const TRACE = /stack|trace_?back/i;

// JSON lines and logfmt: the message, and the fields around it.
export function structured(line) {
  const record = line.charCodeAt(0) === 123 ? fromJson(line) : LOGFMT.test(line) ? fromLogfmt(line) : null;
  if (!record) return null;
  const take = (names) => {
    for (const name of names) {
      const v = record.get(name);
      if (v !== undefined && v !== '') { record.delete(name); return v; }
    }
    return undefined;
  };
  const level = take(LEVEL), time = take(TIME);
  let text = take(MESSAGE);
  if (typeof text !== 'string') {
    // No message: the kind of record is known by its fields.
    if (text !== undefined) record.set('message', text);
    text = [...record.keys()].map((k) => `${k}=…`).join(' ');
  }
  const newline = text.indexOf('\n');
  let more = '';
  if (newline >= 0) { more = text.slice(newline); text = text.slice(0, newline); }
  for (const [name, value] of record) {
    if (TRACE.test(name)) record.delete(name);
    else if (typeof value === 'string' && value.length > 200) record.set(name, value.slice(0, 200));
  }
  return { text, more, level, time, fields: record };
}

function fromJson(line) {
  let data;
  try { data = JSON.parse(line); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = new Map();
  const walk = (object, prefix, depth) => {
    for (const key in object) {
      const value = object[key], name = prefix + key;
      if (value === null) continue;
      if (typeof value !== 'object') record.set(name, typeof value === 'boolean' ? String(value) : value);
      else if (!Array.isArray(value) && depth < 2) walk(value, name + '.', depth + 1);
    }
  };
  walk(data, '', 0);
  return record.size ? record : null;
}

const LOGFMT = /(?:^|\s)(?:msg|message|event)=(?:"|\S)/;
const PAIR = /([A-Za-z_@][\w.@-]*)=(?:"((?:[^"\\]|\\.)*)"|(\S*))/g;

function fromLogfmt(line) {
  const record = new Map();
  let covered = 0;
  for (const m of line.matchAll(PAIR)) {
    covered += m[0].length + 1;
    const value = m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n') : m[3];
    record.set(m[1], /^-?\d+(\.\d+)?$/.test(value) ? +value : value);
  }
  return covered >= line.trim().length * 0.8 && record.size > 1 ? record : null;
}
