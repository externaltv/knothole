import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Clock } from '../engine/time.js';

const WHEN = Date.UTC(2024, 4, 1, 13, 2, 3);
const cases = [
  ['2024-05-01T13:02:03.250Z INFO up', WHEN + 250, ' INFO up'],
  ['2024-05-01 13:02:03,250 INFO up', WHEN + 250, ' INFO up'],
  ['2024-05-01T13:02:03+02:00 up', WHEN, ' up'],
  ['2024/05/01 13:02:03 [error] up', WHEN, ' [error] up'],
  ['[2024.05.01-13.02.03:250][ 12]LogNet: up', WHEN + 250, '[ 12]LogNet: up'],
  ['10.0.0.1 - - [01/May/2024:13:02:03 +0000] "GET / HTTP/1.1" 200', WHEN, '10.0.0.1 - -  "GET / HTTP/1.1" 200'],
  ['[Wed May 01 13:02:03 2024] [core:notice] up', WHEN, ' [core:notice] up'],
  ['5/1/2024 1:02:03 PM up', WHEN, ' up'],
  ['01.05.2024 13:02:03 up', WHEN, ' up'],
  ['24/05/01 13:02:03 INFO up', WHEN, ' INFO up'],
  ['240501 130203 148 INFO up', WHEN, ' 148 INFO up'],
  ['1714568523 up', WHEN, ' up'],
  ['1714568523.25 up', WHEN + 250, ' up'],
  ['1714568523250 up', WHEN + 250, ' up'],
  ['web-1  | 2024-05-01T13:02:03Z up', WHEN, 'web-1  |  up'],
];

for (const [line, ms, rest] of cases) {
  test(`reads ${line}`, () => {
    const clock = new Clock();
    assert.ok(clock.read(line));
    assert.equal(clock.time, ms);
    assert.equal(clock.rest, rest);
  });
}

test('formats without a year or a date still give the distance between lines', () => {
  for (const [x, y] of [['May  1 13:02:03 host up', 'May  1 13:02:08 host up'], ['05-01 13:02:03.000 up', '05-01 13:02:08.000 up'],
    ['I0501 13:02:03.000000 1 a.go:1] up', 'I0501 13:02:08.000000 1 a.go:1] up'], ['13:02:03 up', '13:02:08 up'], ['[   12.500000] up', '[   17.500000] up']]) {
    const clock = new Clock();
    assert.ok(clock.read(x), x);
    const first = clock.time;
    assert.ok(clock.read(y), y);
    assert.equal(clock.time - first, 5000, x);
  }
});

test('a clock without a date goes on past midnight', () => {
  const clock = new Clock();
  clock.read('23:59:58 a');
  const before = clock.time;
  clock.read('00:00:03 b');
  assert.equal(clock.time - before, 5000);
});

test('text that only looks a bit like a time is left alone', () => {
  for (const line of ['version 1.2.3 of 10', 'ratio 12:30', 'port 8080', 'took 1234567 ms', 'no digits']) assert.equal(new Clock().read(line), false, line);
});

test('a file may mix two formats', () => {
  const clock = new Clock();
  for (let i = 0; i < 300; i++) clock.read('2024/05/01 13:02:03 [error] up');
  assert.ok(clock.read('10.0.0.1 - - [01/May/2024:13:02:04 +0000] "GET /"'));
  assert.equal(clock.time, WHEN + 1000);
});
