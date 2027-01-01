import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { at, lines } from '../tests/helpers.js';

const folder = mkdtempSync(join(tmpdir(), 'knothole-'));
after(() => rmSync(folder, { recursive: true }));
const file = (name, data) => {
  const path = join(folder, name);
  writeFileSync(path, data);
  return path;
};
const tool = fileURLToPath(new URL('./knothole.js', import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8' });

const text = (size) => lines(900, (i) => (i === 4 ? `${at(i)} INFO pool ready max=${size}` : `${at(i)} INFO tick ${i}`));
const good = file('good.log', text(50)), bad = file('bad.log.gz', gzipSync(text(5)));

test('compares two files, one of them gzipped', () => {
  const { stdout, status } = run([good, bad]);
  assert.equal(status, 0);
  assert.match(stdout, /1\. Same message, much lower number: max 50 → 5/);
  assert.match(stdout, /line 5, line 5 of the good run/);
  assert.ok(!stdout.includes('\x1b'));
});

test('JSON, brief, patterns, pipe and exit codes', () => {
  assert.equal(JSON.parse(run([good, bad, '--json']).stdout).findings[0].detail, 'max 50 → 5');
  assert.match(run([good, bad, '--brief']).stdout, /^# What changed between two runs/);
  assert.match(run(['-p', good]).stdout, /899 {2}INFO tick <num>/);
  assert.match(run(['-'], text(5)).stdout, /standard input: 900 lines/);
  assert.equal(run([good, bad, '--fail']).status, 1);
  assert.equal(run([good, good, '--fail']).status, 0);
});

test('mistakes are explained', () => {
  for (const args of [[], ['missing.log'], [good, good, good], ['--nonsense', good], ['-n', '0', good], [folder]]) {
    const { status, stderr } = run(args);
    assert.equal(status, 2, args.join(' '));
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
});

test('a log cannot send control codes to the terminal', () => {
  const evil = file('evil.log', lines(300, (i) => (i === 200 ? 'ERROR \x1b]0;owned\x07 \x07\x9b2J lost' : `tick ${i}`)));
  assert.doesNotMatch(run([evil]).stdout, /[\x07\x1b\x9b]/);
});
