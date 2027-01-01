import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scanner, maskWord, redact, toNumber } from '../engine/mask.js';
import { levelOf, troubleIn } from '../engine/words.js';
import { analyse, at, lines } from './helpers.js';

test('changing parts of a word are hidden, the rest stays', () => {
  const cases = {
    4711: '<num>', '-3.5': '<num>', '12ms': '<num>ms', 'took=12ms,': 'took=<num>ms,', 'v1.2.3': 'v<num>', 'worker-12': 'worker-<num>',
    '10.0.0.1:8080': '<ip>', '(10.0.0.1)': '(<ip>)', '2001:db8::1': '<ip>', '12:30:01.5': '<time>', '2024-05-01': '<time>',
    '123e4567-e89b-12d3-a456-426614174000': '<id>', '0x7ffee4': '<id>', deadbeef01: '<id>', '/api/orders/12/items': '/api/orders/<num>/items',
    'utf-8': 'utf-8', sha256: 'sha256', plain: 'plain',
  };
  for (const [word, masked] of Object.entries(cases)) assert.equal(maskWord(word), masked, word);
});

test('the fast scanner gives two lines the same hash exactly when they look the same masked', () => {
  const hash = (line) => { const s = new Scanner(); s.scan(line); return s.hash; };
  const masked = (line) => line.split(/[ \t]+/).filter(Boolean).map(maskWord).join(' ');
  const samples = ['a 1 b', 'a 22 b', 'a 22: b', 'a b', 'ab', 'a  1\tb', 'id 4e4454e55017: x', 'id 509f9b5a5dba: x', 'id 123456789012: x', 'id 1e5f3a x', 'k8s up', 'k9s up', 'n=5 x', 'n=77 x',
    'x 10x20x30 y', 'x 3a y', 'x 3ab y', 'x ab3 y', '12ms', '13ms', '13s', '10.0.0.1', '10.0.0.2', 'a (12) b', 'a (13) b', '1, 2, 3', '7, 8, 9', 'x86_64 y', 'log4j2 y', 'log4j3 y'];
  for (const x of samples) for (const y of samples) assert.equal(hash(x) === hash(y), masked(x) === masked(y), `${x} | ${y}`);
});

test('numbers with units become comparable', () => {
  assert.deepEqual(['12', '1.5s', '4KB', '-2', '1,234'].map(toNumber), [12, 1500, 4096, -2, 1234]);
  for (const text of ['abc', '1.2.3', '12:30', '']) assert.ok(Number.isNaN(toNumber(text)), text);
});

test('levels are found in many styles', () => {
  const cases = {
    'ERROR something': 'error', '[main] WARN x': 'warn', '<num>#<num>: [error] x': 'error', '[error] x': 'error', 'level=warning x': 'warn', '##[error]Process': 'error',
    'I <num> server.go:<num>] x': 'info', ' <num> <num> E Tag: x': 'error', 'error: cannot find': 'error',
    'the error was ignored': null, 'INFORMATION_SCHEMA': null, 'postgres[<num>]: FATAL: role': 'fatal',
  };
  for (const [line, level] of Object.entries(cases)) assert.equal(levelOf(line), level, line);
});

test('words of trouble are weighed, and "0 errors" is good news', () => {
  for (const line of ['Segmentation fault (core dumped)', 'java.lang.NullPointerException', 'connection refused', 'No space left on device']) assert.equal(troubleIn(line), 3, line);
  for (const line of ['request failed', 'timed out', 'ETIMEDOUT']) assert.ok(troubleIn(line) >= 2, line);
  for (const line of ['finished with 0 errors', 'errors=0 warnings=0', 'no errors found', 'all good']) assert.equal(troubleIn(line), 0, line);
});

test('lines that differ in values are one pattern, lines that differ in outcome are not', async () => {
  const { report, find } = await analyse(lines(400, (i) => `${at(i)} INFO job ${i} ${i % 100 ? 'passed' : 'failed'} for user${i % 7} in ${i * 3} ms`));
  assert.equal(report.patterns.length, 2);
  assert.equal(find('passed').count.b, 396);
  assert.equal(find('failed').count.b, 4);
});

test('a word becomes a blank when many different ones appear in its place', async () => {
  const names = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi'];
  const { report, texts } = await analyse(lines(80, (i) => `${names[i % 8]} has joined the game`));
  assert.equal(report.patterns.length, 1);
  assert.equal(texts.get(report.patterns[0].id), '<…> has joined the game');
  assert.equal(report.patterns[0].slots[0].b.distinct, 8);
});

test('JSON lines and logfmt are known by their message, with the fields as values', async () => {
  const json = await analyse(lines(200, (i) => JSON.stringify({ time: at(i), level: i % 50 ? 'info' : 'error', msg: 'request done', status: i % 50 ? 200 : 500, ms: i })));
  assert.equal(json.report.patterns.length, 2);
  assert.equal(json.report.sources.b.levels.error, 4);
  assert.equal(json.report.sources.b.start, Date.UTC(2030, 0, 1));
  assert.deepEqual(json.find('request done').slots.map((s) => s.name), ['status', 'ms']);
  const logfmt = await analyse(lines(200, (i) => `ts=${at(i)} level=info msg="request done" status=200 ms=${i} user="a b"`));
  assert.equal(logfmt.report.patterns.length, 1);
  assert.equal(logfmt.texts.get(logfmt.report.patterns[0].id), 'request done status=200 ms=<num> user=a b');
});

test('a stack trace is one entry, known by its exception', async () => {
  const java = (i) => `${at(i)} ERROR save failed\njava.lang.IllegalStateException: closed\n\tat a.B.c(B.java:${i})\n\t... 3 more\nCaused by: java.io.IOException: disk\n\tat d.E.f(E.java:9)`;
  const python = (i) => `Traceback (most recent call last):\n  File "a.py", line ${i}, in run\n    go()\nValueError: bad row ${i}`;
  const one = await analyse(lines(90, (i) => (i % 30 ? `${at(i)} INFO saved ${i}` : java(i))));
  assert.equal(one.report.sources.b.entries, 90);
  assert.equal(one.find('save failed').sample.b.split('\n').length, 6);
  assert.match(one.texts.get(one.find('save failed').id), /java\.io\.IOException: disk/);
  const two = await analyse(lines(90, (i) => (i % 30 ? `saved ${i} rows` : python(i))));
  assert.equal(two.report.sources.b.entries, 90);
  assert.ok(two.find('ValueError: bad row <num>'));
});

test('sharing hides who and where, and keeps the numbers that matter', () => {
  const line = 'user jo@example.com at 10.1.2.3 from /home/jo/app and C:\\Users\\jo\\x took 5000 ms, password=hunter2 Authorization: Bearer abcdef123456 order 12345678 id 9f8e7d6c5b at 2024-05-01 12:00:00';
  const hidden = redact(line);
  for (const secret of ['jo@', '10.1.2.3', 'hunter2', 'abcdef123456', '12345678', '9f8e7d6c5b', '/jo/', '\\jo\\']) assert.ok(!hidden.includes(secret), secret);
  for (const kept of ['5000 ms', '2024-05-01 12:00:00']) assert.ok(hidden.includes(kept), kept);
});
