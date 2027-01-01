import { scenarios } from './index.js';

const VALID_TYPES = new Set(['new', 'value', 'missing', 'count', 'slow']);
const LOUD_RE = /error|fail|exception|fatal|panic/i;
const QUIET_FORBID_RE = /error|fail|exception|fatal|panic|warn/i;

function splitLines(text) {
  const raw = text.split(/\r?\n/);
  if (raw.length > 0 && raw[raw.length - 1] === '') raw.pop();
  return raw;
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`CHECK FAILED: ${msg}`);
  }
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function matchingLineNumbers(lines, needle) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(needle)) out.push(i + 1);
  }
  return out;
}

function main() {
  assert(scenarios.length === 24, `expected 24 scenarios, got ${scenarios.length}`);
  const seenNames = new Set();

  const rows = [];
  let quietCount = 0;
  let thousandLoudCount = 0;
  let missingOrCount = 0;
  let slowOrValue = 0;

  for (const s of scenarios) {
    assert(typeof s.name === 'string' && s.name.length > 0, 'scenario missing name');
    assert(!seenNames.has(s.name), `duplicate scenario name: ${s.name}`);
    seenNames.add(s.name);
    assert(typeof s.system === 'string' && s.system.length > 0, `${s.name}: missing system`);
    assert(typeof s.story === 'string' && s.story.length > 0, `${s.name}: missing story`);
    assert(typeof s.cause === 'string' && s.cause.length > 0, `${s.name}: missing cause`);
    assert(VALID_TYPES.has(s.causeType), `${s.name}: invalid causeType ${s.causeType}`);
    assert(typeof s.make === 'function', `${s.name}: missing make()`);

    if (s.causeType === 'missing' || s.causeType === 'count') missingOrCount++;
    if (s.causeType === 'slow' || s.causeType === 'value') slowOrValue++;

    let seed1Result = null;
    const seenGood = new Set();
    const seenBad = new Set();

    for (const seed of [1, 2, 3]) {
      const r1 = s.make(seed);
      const r2 = s.make(seed);

      // Determinism
      assert(r1.good === r2.good, `${s.name} seed=${seed}: good not deterministic`);
      assert(r1.bad === r2.bad, `${s.name} seed=${seed}: bad not deterministic`);
      assert(arraysEqual(r1.causeLines, r2.causeLines), `${s.name} seed=${seed}: causeLines not deterministic`);
      if (s.causeType === 'missing') {
        assert(
          arraysEqual(r1.goodCauseLines, r2.goodCauseLines),
          `${s.name} seed=${seed}: goodCauseLines not deterministic`
        );
      }

      assert(!seenGood.has(r1.good), `${s.name} seed=${seed}: good did not vary across seeds`);
      assert(!seenBad.has(r1.bad), `${s.name} seed=${seed}: bad did not vary across seeds`);
      seenGood.add(r1.good);
      seenBad.add(r1.bad);

      const goodLines = splitLines(r1.good);
      const badLines = splitLines(r1.bad);

      assert(
        goodLines.length >= 3000 && goodLines.length <= 40000,
        `${s.name} seed=${seed}: good line count ${goodLines.length} outside [3000, 40000]`
      );
      assert(
        badLines.length >= 3000 && badLines.length <= 40000,
        `${s.name} seed=${seed}: bad line count ${badLines.length} outside [3000, 40000]`
      );

      const goodMatches = matchingLineNumbers(goodLines, s.cause);
      const badMatches = matchingLineNumbers(badLines, s.cause);

      if (s.causeType === 'missing') {
        assert(Array.isArray(r1.causeLines) && r1.causeLines.length === 0, `${s.name}: missing must have causeLines=[]`);
        assert(
          Array.isArray(r1.goodCauseLines) && r1.goodCauseLines.length > 0,
          `${s.name}: missing must have non-empty goodCauseLines`
        );
        assert(badMatches.length === 0, `${s.name} seed=${seed}: missing cause found in bad`);
        assert(
          arraysEqual(r1.goodCauseLines, goodMatches),
          `${s.name} seed=${seed}: goodCauseLines mismatch (${r1.goodCauseLines.length} vs ${goodMatches.length})`
        );
      } else if (s.causeType === 'new') {
        assert(goodMatches.length === 0, `${s.name} seed=${seed}: new cause found in good`);
        assert(r1.causeLines.length > 0, `${s.name} seed=${seed}: causeLines empty`);
        assert(
          arraysEqual(r1.causeLines, badMatches),
          `${s.name} seed=${seed}: causeLines mismatch (${r1.causeLines.length} vs ${badMatches.length})`
        );
      } else {
        // value, count, slow
        assert(r1.causeLines.length > 0, `${s.name} seed=${seed}: causeLines empty`);
        assert(
          arraysEqual(r1.causeLines, badMatches),
          `${s.name} seed=${seed}: causeLines mismatch (${r1.causeLines.length} vs ${badMatches.length})`
        );
        assert(goodMatches.length > 0, `${s.name} seed=${seed}: ${s.causeType} cause absent from good`);
        if (s.causeType === 'count') {
          const ratio = Math.max(badMatches.length / goodMatches.length, goodMatches.length / badMatches.length);
          assert(
            ratio >= 10,
            `${s.name} seed=${seed}: count ratio ${ratio.toFixed(1)} too small (good=${goodMatches.length}, bad=${badMatches.length})`
          );
        }
      }

      // Format-specific spot checks
      if (s.name === 'windows-service-cert-expired-crlf') {
        assert(r1.good.includes('\r\n') && r1.bad.includes('\r\n'), `${s.name}: must use CRLF`);
      }
      if (s.name === 'node-json-eventloop-regex') {
        for (let i = 0; i < badLines.length; i++) {
          JSON.parse(badLines[i]);
        }
      }
      if (s.name === 'ci-gha-native-cache-miss') {
        assert(r1.bad.includes('\x1b[') && r1.bad.includes('##[group]'), `${s.name}: missing ANSI/groups`);
      }
      if (s.name === 'build-cmake-ninja-codegen-off') {
        assert(!/\d{4}-\d{2}-\d{2}/.test(r1.bad), `${s.name}: build log should not have timestamps`);
      }

      if (seed === 1) {
        const sampleCauseTexts =
          s.causeType === 'missing'
            ? r1.goodCauseLines.map((n) => goodLines[n - 1])
            : r1.causeLines.map((n) => badLines[n - 1]);
        const isQuiet = sampleCauseTexts.every((line) => !QUIET_FORBID_RE.test(line));
        const loudCount = badLines.reduce((acc, line) => acc + (LOUD_RE.test(line) ? 1 : 0), 0);
        seed1Result = {
          name: s.name,
          type: s.causeType,
          lines: badLines.length,
          goodLines: goodLines.length,
          causeLines: s.causeType === 'missing' ? r1.goodCauseLines.length : r1.causeLines.length,
          causeCol: s.causeType === 'missing' ? `0 (good:${r1.goodCauseLines.length})` : String(r1.causeLines.length),
          loud: loudCount,
          quiet: isQuiet,
        };
      }
    }

    if (seed1Result.quiet) quietCount++;
    if (seed1Result.loud >= 2000) thousandLoudCount++;
    rows.push(seed1Result);
  }

  assert(quietCount >= 8, `expected >= 8 quiet causes, got ${quietCount}`);
  assert(thousandLoudCount >= 4, `expected >= 4 scenarios with thousands of loud symptom lines, got ${thousandLoudCount}`);
  assert(missingOrCount >= 3, `expected >= 3 missing/count scenarios, got ${missingOrCount}`);
  assert(slowOrValue >= 3, `expected >= 3 slow/value scenarios, got ${slowOrValue}`);

  // Print table (seed 1)
  const wName = Math.max(20, ...rows.map((r) => r.name.length));
  const header = [
    'name'.padEnd(wName),
    'type'.padEnd(8),
    'lines'.padStart(7),
    'causeLines'.padStart(14),
    'loudErrors'.padStart(11),
  ].join('  ');
  const sep = '-'.repeat(header.length);
  console.log(header);
  console.log(sep);
  for (const r of rows) {
    console.log(
      [
        r.name.padEnd(wName),
        r.type.padEnd(8),
        String(r.lines).padStart(7),
        r.causeCol.padStart(14),
        String(r.loud).padStart(11),
      ].join('  ')
    );
  }
  console.log(sep);
  console.log(
    `OK: ${rows.length} scenarios verified across seeds 1..3 | quiet=${quietCount} | loud>=2000=${thousandLoudCount} | missing/count=${missingOrCount} | slow/value=${slowOrValue}`
  );
}

main();
