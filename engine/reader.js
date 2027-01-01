// Turns a Blob of any size into lines, one block at a time, and finds any line again later.
// Nothing but the current block is held in memory. Works the same in a browser worker and in Node.

const BLOCK = 1 << 20;
const MAX_BLOCK = 1 << 25; // a "line" longer than this is cut, so a file without newlines still works
const LF = 10;

export async function openLog(blob) {
  let note = '';
  const magic = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (magic[0] === 0x1f && magic[1] === 0x8b) ({ blob, note } = await gunzip(blob));
  else if (magic[0] === 0x50 && magic[1] === 0x4b && magic[2] === 3) ({ blob, note } = await unzip(blob));
  const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  return new LogFile(blob, detectEncoding(head), note);
}

async function gunzip(blob) {
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts = [];
  let pending = [], size = 0, note = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending.push(value);
      size += value.length;
      // Blobs may live on disk, so hand the bytes over in large pieces instead of keeping them all here.
      if (size > 1 << 26) { parts.push(new Blob(pending)); pending = []; size = 0; }
    }
  } catch {
    if (!parts.length && !pending.length) throw new Error('This .gz file is damaged and could not be opened.');
    note = 'The archive is damaged or has more than one part; everything before that point was read.';
  }
  return { blob: new Blob([...parts, ...pending]), note };
}

// For archives of logs, such as the ones GitHub Actions offers for download. All files are read as one log. GitHub packs
// every job twice, whole and in steps, so when there are files at the top level, folders are left out.
async function unzip(blob) {
  const damaged = new Error('This .zip file is damaged or of a kind that is not supported.');
  const tailStart = Math.max(0, blob.size - 65_557);
  const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw damaged;
  const total = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  const list = new DataView(await blob.slice(start, start + size).arrayBuffer());
  let files = [];
  try {
    for (let i = 0, at = 0; i < total; i++) {
      if (list.getUint32(at, true) !== 0x02014b50) throw damaged;
      const [nameLength, extra, comment] = [28, 30, 32].map((o) => list.getUint16(at + o, true));
      const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
      files.push({
        name, encrypted: list.getUint16(at + 8, true) & 1, method: list.getUint16(at + 10, true),
        packed: list.getUint32(at + 20, true), offset: list.getUint32(at + 42, true),
      });
      at += 46 + nameLength + extra + comment;
    }
  } catch { throw damaged; }
  files = files.filter((f) => !f.name.endsWith('/') && f.packed);
  const top = files.filter((f) => !f.name.includes('/'));
  if (top.length) files = top;
  if (!files.length) throw new Error('This .zip file is empty.');
  if (files.some((f) => f.encrypted || (f.method !== 0 && f.method !== 8))) throw damaged;
  files.sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }));
  const parts = [];
  for (const f of files) {
    const head = new DataView(await blob.slice(f.offset, f.offset + 30).arrayBuffer());
    const from = f.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = blob.slice(from, from + f.packed);
    try {
      parts.push(f.method ? await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : data, '\n');
    } catch { throw damaged; }
  }
  return { blob: new Blob(parts), note: files.length > 1 ? `The ${files.length} files in this archive were read as one log.` : '' };
}

function detectEncoding(head) {
  if (head[0] === 0xff && head[1] === 0xfe) return { name: 'utf-16le', bom: 2 };
  if (head[0] === 0xfe && head[1] === 0xff) return { name: 'utf-16be', bom: 2 };
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return { name: 'utf-8', bom: 3 };
  let even = 0, odd = 0;
  for (let i = 0; i < head.length; i++) if (head[i] === 0) i & 1 ? odd++ : even++;
  if (odd > head.length * 0.3 && even < head.length * 0.05) return { name: 'utf-16le', bom: 0 };
  if (even > head.length * 0.3 && odd < head.length * 0.05) return { name: 'utf-16be', bom: 0 };
  let end = head.length;
  while (end > 0 && head.length === 65536 && head[end - 1] >= 0x80) end--; // may be cut inside a character
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, end));
    return { name: 'utf-8', bom: 0 };
  } catch {
    return { name: 'windows-1252', bom: 0 };
  }
}

export class LogFile {
  constructor(blob, { name, bom }, note) {
    this.blob = blob;
    this.size = blob.size;
    this.encoding = name;
    this.note = note;
    this.wide = name.startsWith('utf-16');
    this.bom = bom;
    this.decoder = new TextDecoder(name, { ignoreBOM: true });
    this.index = [];  // { offset, end, line } per block; `line` is the number of its first line
    this.lines = 0;
    this.cache = [];
  }

  // Yields { lines, first, end }: every block starts at the start of a line.
  async *blocks() {
    this.index = [];
    this.lines = 0;
    let offset = this.bom;
    let next = this.read(offset, BLOCK);
    while (offset < this.size) {
      const bytes = await this.cut(offset, await next);
      const end = offset + bytes.length;
      next = this.read(end, BLOCK); // read ahead while the caller works
      next.catch(() => {});         // reported when it is awaited
      const lines = this.split(bytes);
      const first = this.lines + 1;
      this.index.push({ offset, end, line: first });
      this.lines += lines.length;
      offset = end;
      yield { lines, first, end };
    }
  }

  async read(offset, size) {
    return new Uint8Array(await this.blob.slice(offset, Math.min(this.size, offset + size)).arrayBuffer());
  }

  async cut(offset, bytes) {
    for (let size = bytes.length; ; size *= 2) {
      if (offset + bytes.length >= this.size) return bytes;
      const end = this.lastLineEnd(bytes);
      if (end) return bytes.subarray(0, end);
      if (size >= MAX_BLOCK) return bytes;
      bytes = await this.read(offset, size * 2);
    }
  }

  lastLineEnd(bytes) {
    if (!this.wide) return bytes.lastIndexOf(LF) + 1;
    const low = this.encoding === 'utf-16le' ? 0 : 1;
    for (let i = (bytes.length & ~1) - 2; i >= 0; i -= 2) {
      if (bytes[i + low] === LF && bytes[i + 1 - low] === 0) return i + 2;
    }
    return 0;
  }

  split(bytes) {
    const lines = this.decoder.decode(bytes).split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  async slice(first, count) {
    const out = [];
    let i = this.blockOf(first);
    first = Math.max(1, first);
    while (i < this.index.length && out.length < count) {
      const { line } = this.index[i];
      const lines = await this.block(i);
      for (let n = Math.max(first, line); n < line + lines.length && out.length < count; n++) {
        out.push({ n, text: lines[n - line] });
      }
      i++;
    }
    return out;
  }

  blockOf(line) {
    let low = 0, high = this.index.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.index[mid].line <= line) low = mid; else high = mid - 1;
    }
    return low;
  }

  async block(i) {
    const hit = this.cache.find((c) => c.i === i);
    if (hit) return hit.lines;
    const { offset, end } = this.index[i];
    const lines = this.split(await this.read(offset, end - offset));
    this.cache = [{ i, lines }, ...this.cache].slice(0, 4);
    return lines;
  }
}

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\^_]|[()][A-Z0-9])/g;

// What a terminal would show: no colours, and only the last state of a progress bar that redraws itself.
export function clean(line) {
  if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
  if (line.includes('\x1b')) line = line.replace(ANSI, '');
  if (line.includes('\r')) {
    const states = line.split('\r');
    line = states.pop();
    while (!line.trim() && states.length) line = states.pop();
  }
  return line;
}
