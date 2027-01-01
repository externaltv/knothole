// Verification harness for the heldout synthetic benchmark suite.
// Checks seeds 1..3 for determinism, line limits, cause line placement, absence rules,
// and prints a summary table of all 24 scenarios.

import { scenarios } from './index.js';

const VALID_TYPES = new Set(['new', 'value', 'missing', 'count', 'slow']);
const ERR_RE = /error|fail|exception|fatal|panic/i;
const QUIET_FORBIDDEN_RE = /error|fail|exception|fatal|panic|warn/i;
const MIN_LINES = 2000;
const MAX_LINES = 40000;
const SEEDS = [1, 2, 3];

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

function splitLines(text) {
  return text.split(/\r?\n/);
}

function checkLineNumbers(label, lines, nums, cause) {
  let prev = 0;
  for (const n of nums) {
    assert(Number.isInteger(n) && n >= 1 && n <= lines.length, `${label}: invalid 1-based line number ${n} (total ${lines.length})`);
    assert(n > prev, `${label}: line numbers not strictly increasing (${prev} -> ${n})`);
    prev = n;
    if (n >= 1 && n <= lines.length) {
      assert(lines[n - 1].includes(cause), `${label}: line ${n} does not contain cause "${cause}": ${lines[n - 1].slice(0, 140)}`);
    }
  }
}

assert(scenarios.length === 24, `Expected 24 scenarios, got ${scenarios.length}`);

const seenNames = new Set();
const typeCounts = { new: 0, value: 0, missing: 0, count: 0, slow: 0 };
const rows = [];
let quietCauseCount = 0;
let loudCauseCount = 0;
let thousandErrCount = 0;
let crlfCount = 0;
let ansiGroupCount = 0;

for (const sc of scenarios) {
  assert(typeof sc.name === 'string' && sc.name.length > 0, 'Scenario missing name');
  assert(!seenNames.has(sc.name), `Duplicate scenario name: ${sc.name}`);
  seenNames.add(sc.name);

  assert(typeof sc.system === 'string' && sc.system.length > 0, `${sc.name}: missing system`);
  assert(typeof sc.story === 'string' && sc.story.length > 0, `${sc.name}: missing story`);
  assert(typeof sc.cause === 'string' && sc.cause.length > 0, `${sc.name}: missing cause`);
  assert(VALID_TYPES.has(sc.causeType), `${sc.name}: invalid causeType "${sc.causeType}"`);
  assert(typeof sc.make === 'function', `${sc.name}: missing make(seed)`);

  typeCounts[sc.causeType] = (typeCounts[sc.causeType] || 0) + 1;

  let seed1Data = null;
  let seed1Text = null;

  for (const seed of SEEDS) {
    const r1 = sc.make(seed);
    const r2 = sc.make(seed);

    // Determinism check
    assert(r1.good === r2.good, `${sc.name} seed=${seed}: good log is not deterministic`);
    assert(r1.bad === r2.bad, `${sc.name} seed=${seed}: bad log is not deterministic`);
    assert(
      JSON.stringify(r1.causeLines) === JSON.stringify(r2.causeLines),
      `${sc.name} seed=${seed}: causeLines not deterministic`,
    );
    assert(
      JSON.stringify(r1.goodCauseLines) === JSON.stringify(r2.goodCauseLines),
      `${sc.name} seed=${seed}: goodCauseLines not deterministic`,
    );

    if (seed === 1) {
      seed1Text = r1.bad;
    } else if (seed === 2) {
      assert(r1.bad !== seed1Text, `${sc.name}: seed 1 and seed 2 produced identical bad logs`);
    }

    const goodLines = splitLines(r1.good);
    const badLines = splitLines(r1.bad);

    // Line count bounds
    assert(
      goodLines.length >= MIN_LINES && goodLines.length <= MAX_LINES,
      `${sc.name} seed=${seed}: good line count ${goodLines.length} outside [${MIN_LINES}, ${MAX_LINES}]`,
    );
    assert(
      badLines.length >= MIN_LINES && badLines.length <= MAX_LINES,
      `${sc.name} seed=${seed}: bad line count ${badLines.length} outside [${MIN_LINES}, ${MAX_LINES}]`,
    );

    // Cause placement and absence rules
    checkLineNumbers(`${sc.name} seed=${seed} bad`, badLines, r1.causeLines, sc.cause);
    checkLineNumbers(`${sc.name} seed=${seed} good`, goodLines, r1.goodCauseLines, sc.cause);

    if (sc.causeType === 'new') {
      assert(r1.goodCauseLines.length === 0, `${sc.name} seed=${seed}: new cause must have empty goodCauseLines`);
      assert(r1.causeLines.length > 0, `${sc.name} seed=${seed}: new cause must have non-empty causeLines`);
      assert(!r1.good.includes(sc.cause), `${sc.name} seed=${seed}: new cause substring appeared in good log`);
    } else if (sc.causeType === 'missing') {
      assert(r1.causeLines.length === 0, `${sc.name} seed=${seed}: missing cause must have empty causeLines`);
      assert(r1.goodCauseLines.length > 0, `${sc.name} seed=${seed}: missing cause must have non-empty goodCauseLines`);
      assert(!r1.bad.includes(sc.cause), `${sc.name} seed=${seed}: missing cause substring appeared in bad log`);
    } else {
      assert(r1.causeLines.length > 0, `${sc.name} seed=${seed}: ${sc.causeType} cause must have non-empty causeLines`);
      assert(r1.goodCauseLines.length > 0, `${sc.name} seed=${seed}: ${sc.causeType} cause must have non-empty goodCauseLines`);
    }

    if (seed === 1) {
      let badErrLines = 0;
      for (const l of badLines) {
        if (ERR_RE.test(l)) badErrLines++;
      }

      const sampleCauseLine =
        sc.causeType === 'missing'
          ? goodLines[r1.goodCauseLines[0] - 1]
          : badLines[r1.causeLines[0] - 1];

      const isQuiet = !QUIET_FORBIDDEN_RE.test(sampleCauseLine);
      if (isQuiet) quietCauseCount++;
      else loudCauseCount++;

      if (badErrLines >= 2000) thousandErrCount++;
      if (r1.bad.includes('\r\n') && r1.good.includes('\r\n')) crlfCount++;
      if (r1.bad.includes('\x1b[') && r1.bad.includes('##[group]')) ansiGroupCount++;

      seed1Data = {
        name: sc.name,
        type: sc.causeType,
        goodLines: goodLines.length,
        badLines: badLines.length,
        causeCount: sc.causeType === 'missing' ? r1.goodCauseLines.length : r1.causeLines.length,
        causeLabel:
          sc.causeType === 'missing'
            ? `0 (good:${r1.goodCauseLines.length})`
            : sc.causeType === 'new'
              ? `${r1.causeLines.length}`
              : `${r1.causeLines.length} (good:${r1.goodCauseLines.length})`,
        badErrLines,
        quiet: isQuiet,
      };
    }
  }

  rows.push(seed1Data);
}

// Suite-level constraint checks
assert(quietCauseCount >= 8, `Expected at least 8 quiet causes, got ${quietCauseCount}`);
assert(loudCauseCount >= 5, `Expected at least 5 plainly logged error/warn causes, got ${loudCauseCount}`);
assert(thousandErrCount >= 4, `Expected at least 4 scenarios with thousands of bad error lines, got ${thousandErrCount}`);
assert(crlfCount >= 1, 'Expected at least 1 CRLF scenario');
assert(ansiGroupCount >= 1, 'Expected at least 1 CI ANSI+group scenario');

// Print formatted table
const headers = ['Scenario', 'Type', 'Lines (good/bad)', 'Cause Lines', 'Bad Err Lines'];
const tableRows = rows.map((r) => [
  r.name,
  r.type,
  `${r.goodLines}/${r.badLines}`,
  r.causeLabel,
  String(r.badErrLines),
]);

const widths = headers.map((h, idx) =>
  Math.max(h.length, ...tableRows.map((row) => row[idx].length)),
);

const fmtRow = (cols) => cols.map((c, i) => (i >= 3 ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join(' | ');
const sep = widths.map((w) => '-'.repeat(w)).join('-+-');

console.log(fmtRow(headers));
console.log(sep);
for (const r of tableRows) {
  console.log(fmtRow(r));
}
console.log('');
console.log(
  `Summary (seeds 1..3 verified): ${scenarios.length} scenarios | ` +
    `types: new=${typeCounts.new}, value=${typeCounts.value}, missing=${typeCounts.missing}, count=${typeCounts.count}, slow=${typeCounts.slow} | ` +
    `quiet=${quietCauseCount}, err/warn=${loudCauseCount}, >=2k-err-storms=${thousandErrCount}`,
);

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length} errors):`);
  for (const f of failures.slice(0, 30)) console.error(`  - ${f}`);
  process.exit(1);
} else {
  console.log('ALL CHECKS PASSED.');
}
