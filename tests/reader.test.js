import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { clean, openLog } from '../engine/reader.js';

async function readAll(parts) {
  const file = await openLog(new Blob([parts].flat()));
  const out = [];
  for await (const { lines } of file.blocks()) out.push(...lines);
  return { file, out };
}

test('lines across many blocks are complete, and any of them can be found again', async () => {
  const all = Array.from({ length: 90_000 }, (_, i) => `line ${i + 1} ${'ä€😀'.repeat(i % 9)}`);
  const { file, out } = await readAll(all.join('\n'));
  assert.deepEqual(out, all);
  assert.ok(file.index.length > 2);
  for (const n of [1, 2, 44_000, 89_999, 90_000]) assert.equal((await file.slice(n, 1))[0].text, all[n - 1]);
  const edge = file.index[1].line;
  assert.deepEqual((await file.slice(edge - 2, 4)).map((l) => l.n), [edge - 2, edge - 1, edge, edge + 1]);
  assert.deepEqual(await file.slice(90_001, 5), []);
});

test('the last line counts with and without a newline at the end', async () => {
  assert.deepEqual((await readAll('a\nb')).out, ['a', 'b']);
  assert.deepEqual((await readAll('a\nb\n')).out, ['a', 'b']);
  assert.deepEqual((await readAll('a\n\n')).out, ['a', '']);
  assert.deepEqual((await readAll('')).out, []);
});

test('UTF-16, byte order marks and Windows-1252 are recognised', async () => {
  const text = Array.from({ length: 3000 }, (_, i) => `Zeile ${i} für Ċ`).join('\r\n'); // Ċ contains a byte 0x0A
  const utf16 = Buffer.from(text, 'utf16le');
  for (const data of [Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(utf16).swap16()]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])]) {
    const { out } = await readAll(data);
    assert.equal(out.length, 3000);
    assert.equal(clean(out[0]), 'Zeile 0 für Ċ');
    assert.equal(clean(out[2999]), 'Zeile 2999 für Ċ');
  }
  assert.equal((await readAll(Buffer.from('caf\xe9 ouvert\n', 'latin1'))).out[0], 'café ouvert');
});

test('a file without newlines is read', async () => {
  const { out } = await readAll('x'.repeat(5_000_000));
  assert.equal(out.join('').length, 5_000_000);
});

test('gzip works, and a damaged archive gives what can be read', async () => {
  const text = Array.from({ length: 200_000 }, (_, i) => `row ${i} ${Math.imul(i, 2654435761)}`).join('\n');
  const packed = gzipSync(text);
  assert.equal((await readAll(packed)).out.length, 200_000);
  const { out, file } = await readAll(packed.subarray(0, packed.length >> 1));
  assert.ok(out.length > 1000 && out.length < 200_000);
  assert.match(file.note, /damaged/);
});

function zip(files) {
  const body = [], list = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = deflateRawSync(text), title = Buffer.from(name);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(offset, 42);
    body.push(head, title, data);
    list.push(entry, title);
    offset += 30 + title.length + data.length;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directory, end]);
}

test('a zip of logs is read as one, without the copies GitHub keeps in folders', async () => {
  const { out, file } = await readAll(zip([['10_test.txt', 'three\n'], ['2_build.txt', 'one\ntwo\n'], ['build/1_set up.txt', 'one\n']]));
  assert.deepEqual(out.filter(Boolean), ['one', 'two', 'three']);
  assert.match(file.note, /2 files/);
  await assert.rejects(readAll(Buffer.from('PK\x03\x04 not really a zip')), /damaged/);
});

test('colours and redrawn progress bars are removed', () => {
  assert.equal(clean('\x1b[1;31mERROR\x1b[0m bad \x1b]8;;http://x\x07link\x1b]8;;\x07\r'), 'ERROR bad link');
  assert.equal(clean('10%\r50%\r100% done'), '100% done');
  assert.equal(clean('100% done\r\r'), '100% done');
});
