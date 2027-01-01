import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBrief } from '../engine/brief.js';
import { makeExample } from '../samples/ferry.js';
import { analyse, at, lines } from './helpers.js';

const normal = (i) => `${at(i)} INFO served page ${i % 97} in ${10 + (i % 7)} ms`;
const good = lines(2000, normal);
const swap = (when, make) => lines(2000, (k) => (when(k) ? make(k) : normal(k)));
const top = ({ report, texts }, n = 5) => report.findings.slice(0, n).map((f) => `${f.kind} ${texts.get(f.pattern) ?? ''} ${f.detail}`);

test('the example: a quiet clock jump is found next to thousands of loud errors', async () => {
  const [a, b] = [await makeExample('good'), await makeExample('bad')];
  const result = await analyse(b.blob, a.blob);
  assert.match(top(result, 2).join('\n'), /shift .*synced with ntp.*187/);
  assert.match(result.report.divergence.b.text, /offset 187\.412 s/);
  assert.match(result.report.divergence.a.text, /offset 0\.00\d s/);
  assert.match(top(await analyse(b.blob), 6).join('\n'), /synced with ntp/);
});

test('two alike runs have nothing to report', async () => {
  const { report } = await analyse(lines(2100, (i) => normal(i * 3 + 1)), good);
  assert.deepEqual(report.findings, []);
  assert.equal(report.divergence, null);
});

test('a new, a missing and a changed message', async () => {
  const withFallback = swap((k) => k === 900, (k) => `${at(k)} INFO switched to fallback mirror`);
  assert.match(top(await analyse(withFallback, good))[0], /^new .*fallback mirror/);
  const withStep = swap((k) => k === 20, (k) => `${at(k)} INFO mounted /data volume`);
  assert.match(top(await analyse(good, withStep))[0], /^gone .*mounted/);
  const pool = (max) => swap((k) => k === 5, (k) => `${at(k)} INFO pool ready max=${max} idle=2`);
  assert.match(top(await analyse(pool(5), pool(50)))[0], /^shift .*max 50 → 5/);
  const mode = (v) => swap((k) => k === 5, (k) => `${at(k)} INFO replica mode=${v}`);
  assert.match(top(await analyse(mode('readonly'), mode('primary')))[0], /^value .*mode primary → readonly/);
});

test('slower, and silent', async () => {
  const slow = (f) => swap((k) => k % 40 === 0, (k) => `${at(k)} INFO fsync finished in ${f * (20 + (k % 9))} ms`);
  assert.match(top(await analyse(slow(90), slow(1)))[0], /^shift .*fsync/);
  const beat = (until) => swap((k) => k % 40 === 0 && k < until, (k) => `${at(k)} INFO heartbeat ${k} from replica`);
  assert.match(top(await analyse(beat(800), beat(2000)))[0], /^fewer .*heartbeat/);
});

test('one line of a list of settings that is missing or changed is named', async () => {
  const mounts = (names) => names.map((n) => `${at(0)} INFO mounted volume "${n}" for web`).join('\n') + '\n' + good;
  assert.match(top(await analyse(mounts(['config', 'token']), mounts(['config', 'tls', 'token'])))[0], /^value .*tls/);
  const set = (v) => `${at(0)} INFO sysctl net.core.somaxconn = 1024\n${at(0)} INFO sysctl net.nf_conntrack_max = ${v}\n${good}`;
  assert.match(top(await analyse(set(4096), set(262144)))[0], /conntrack_max.*262144 → 4096/);
});

test('another host name in every line is not a difference', async () => {
  const say = ['sshd[#]: session opened', 'cron[#]: job ran', 'kernel: link is up', 'ntpd[#]: clock is fine'];
  const run = (host, pid, n) => lines(n, (i) => `Jan  1 0${Math.floor(i / 3600)}:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} ${host} ${say[i % 4].replace('#', pid)} ${i}`);
  assert.deepEqual((await analyse(run('ash', 400, 2000), run('birch', 777, 2010))).report.findings, []);
});

test('a long silence is reported with the line that ends it', async () => {
  const { report } = await analyse(lines(2000, (i) => `${at(i + (i >= 1200 ? 900 : 0))} INFO tick ${i}`), good);
  const gap = report.findings.find((f) => f.kind === 'gap');
  assert.equal(gap.line.b, 1201);
  assert.match(gap.headline, /15 min/);
});

test('one log: the line that appears once out of the blue leads', async () => {
  const { report } = await analyse(lines(5000, (i) => (i === 3333 ? `${at(i)} ERROR lost connection to storage` : normal(i))));
  assert.equal(report.mode, 'single');
  assert.equal(report.findings[0].line.b, 3334);
});

test('odd input does not break anything', async () => {
  const odd = ['', '\n', '\n\n\n', 'x', '{"a":1}', '{broken', '\0\x01\x02\xff'.repeat(3000), 'a '.repeat(50_000), '<num> <*> <id>\n'.repeat(30),
    '{"msg":{"a":[1]},"level":null}\n'.repeat(3), '{"msg":"a\\nb","time":"never"}\n'.repeat(3)];
  for (const text of odd) {
    for (const [b, a] of [[text], [text, good], [good, text]]) {
      const { report, detective } = await analyse(b, a);
      assert.ok(Array.isArray(report.findings));
      detective.grid('b', 100);
      await makeBrief(detective);
    }
  }
});

test('the map adds up to the number of entries, and both sides have the same rows', async () => {
  const [a, b] = [await makeExample('good'), await makeExample('bad')];
  const { detective, report } = await analyse(b.blob, a.blob);
  const [left, right] = [detective.grid('a', 300), detective.grid('b', 300)];
  assert.deepEqual(left.rows, right.rows);
  assert.equal(right.counts.reduce((x, y) => x + y), report.sources.b.entries);
  const row = right.rows.indexOf(report.findings[1].pattern);
  assert.equal(right.counts.subarray(row * 300, (row + 1) * 300).reduce((x, y) => x + y), 46);
  const few = (await analyse('one\ntwo\n')).detective.grid('b', 50);
  assert.equal(few.counts.reduce((x, y) => x + y), 2);
});

test('a pattern can be followed from one occurrence to the next', async () => {
  const { detective, find } = await analyse(lines(100, (i) => (i % 10 ? `a ${i}` : 'beep beep')));
  const { id } = find('beep');
  assert.deepEqual(detective.occurrence('b', id, 1), { line: 1, nth: 1, previous: 0, next: 11 });
  assert.deepEqual(detective.occurrence('b', id, 12), { line: 21, nth: 3, previous: 11, next: 31 });
  assert.deepEqual(detective.occurrence('b', id, 91), { line: 91, nth: 10, previous: 81, next: 0 });
  assert.deepEqual(detective.occurrence('b', id, 99), { line: 91, nth: 10, previous: 81, next: 0 });
});

test('the brief fits, points at real lines and can hide details', async () => {
  const [a, b] = [await makeExample('good'), await makeExample('bad')];
  const { detective } = await analyse(b.blob, a.blob);
  const brief = await makeBrief(detective, { maxChars: 4000 });
  assert.ok(brief.length <= 4000);
  assert.match(brief, />\s+35861 .*offset 187\.412 s/);
  assert.match(brief, /left out to keep this short/);
  const masked = await makeBrief(detective, { mask: true });
  assert.doesNotMatch(masked, /request [0-9a-f]{12}/);
  assert.match(masked, /offset 187\.412 s/);
  assert.equal((await makeBrief(detective, { findings: [1] })).match(/^### /gm).length, 1);
});
