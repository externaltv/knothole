# Knothole: the contract between engine and interface

Plain ES modules, no dependencies, no build step. Everything runs in the browser from static files
under `https://externaltv.github.io/knothole/` (so use relative URLs only).

Two slots hold logs. Side **`b`** is the log being investigated (one log on its own is always `b`).
Side **`a`** is the optional *good* log it is compared with.

```
engine/   the analysis, pure JS, runs in a worker and in Node   (owner: lead)
samples/  makes the built-in example logs                       (owner: lead)
cli/      command line tool                                     (owner: lead)
index.html, style.css, ui/   the page                           (owner: interface)
browser-tests/   Playwright                                     (owner: interface)
```

## What the page imports

```js
import { Knothole } from '../engine/client.js';   // starts the worker

const k = new Knothole();
await k.load({ b: blob, a: blobOrUndefined, names: { b: 'bad.log', a: 'good.log' } },
             p => {});                 // progress, see below
// resolves to a Report. Rejects with Error('cancelled') if superseded by another load() or cancel().
// Loading the same Blob objects again in the same slots is cheap (e.g. adding `a` to an existing `b`
// re-reads both, but never mixes results of two loads).

k.cancel();                            // stop the current load; the previous report stays usable
await k.loadExample('pair' | 'single' | 'big', p => {});  // built-in examples, generated in the worker
                                       // 'pair': good + bad run, ~60,000 lines each; 'single': the bad run alone
                                       // 'big': one generated log of ~200 MB
await k.grid(side, columns);           // Grid for the overview map
await k.lines(side, first, count);     // [{ n, text }], n is the 1-based line number. text has ANSI removed,
                                       // and is cut at 20,000 characters (then `cut: true`)
await k.hits(side, patternId, fromLine, limit);  // ascending line numbers (entry starts) >= fromLine
await k.brief({ findings: [ids] | undefined, context: 3, mask: false, maxChars: 12000 });
                                       // string: a Markdown brief to paste into an assistant or a ticket
                                       // mask: true hides IDs, addresses, e-mails, home folders and passwords,
                                       // and keeps times, amounts and durations
```

Progress: `{ side: 'a'|'b', phase: 'making'|'reading'|'ranking', bytes, totalBytes, lines, patterns }`, about 10 times a second.
'making' only happens in `loadExample`, while the example log is being generated.

## Report

```js
{
  mode: 'single' | 'compare',
  sources: { a: Source | null, b: Source },
  findings: Finding[],        // ranked, most suspicious first; 0 to 60 of them
  divergence: Divergence | null,
  patterns: Pattern[],        // every pattern, most frequent first (up to 20,000)
  ms: 412                     // total analysis time
}
Source = {
  name, bytes, lines,         // physical lines
  entries,                    // log entries (a stack trace is one entry)
  patterns,                   // number of patterns seen on this side
  start, end,                 // epoch ms of first/last timestamp, or null when there are none
  clock: 'date' | 'time' | null,   // 'time': the log has only a time of day, so don't show a date
  note,                       // '' or a short sentence to show next to the file (e.g. a damaged archive)
  encoding,                   // 'utf-8', 'utf-16le', ...
  levels: { fatal, error, warn, info, debug, none },  // entry counts
}
Pattern = {
  id,                         // small integer, stable within a report
  parts: [ { text: 'GET /orders/' }, { slot: 0, kind: 'num' }, { text: ' took ' }, { slot: 1, kind: 'num' } ],
                              // kind: 'num' | 'id' | 'ip' | 'time' | 'any' | 'str'
  level: 'fatal'|'error'|'warn'|'info'|'debug'|null,
  count: { a, b }, first: { a, b }, last: { a, b },   // line numbers; 0 when it never appears
  sample: { a, b },           // the first raw entry, one string, may contain newlines, '' when absent
  slots: [ { name,            // e.g. 'status' when the log says status=500, else ''
             kind,
             a: SlotStats | null, b: SlotStats | null } ]
}
SlotStats = { distinct, more,           // more: true when there were too many distinct values to list
              top: [[value, count], ...],   // up to 8, most frequent first; empty when `more`
              min, max, mean }          // numbers only, else null. Durations in ms, sizes in bytes
Finding = {
  id,                         // small integer
  kind: 'new'                 // only in b
      | 'gone'                // only in a
      | 'more' | 'fewer'      // count changed far beyond the overall ratio
      | 'value'               // same message, a value never seen in a (compare) or very unusual (single)
      | 'shift'               // same message, a number moved a lot (e.g. 12 ms to 30,000 ms)
      | 'rare'                // single: rarely seen and appears out of the blue
      | 'trouble'             // single: reports a problem, but is not rare (an error repeated 4,000 times)
      | 'burst'               // single: packed into one short part of the file
      | 'gap',                // nothing was logged for unusually long
  pattern,                    // Pattern id, or null for a gap
  score,                      // 0 to 100
  level,                      // as in Pattern
  headline,                   // short plain text, e.g. 'Only in the bad run, 1 time'
  detail,                     // the part that stands out, e.g. 'max 50 → 5', may be ''
  why: [string, ...],         // 1 to 4 short reasons in plain words
  line: { a, b },             // where to look; 0 when it has no place on that side
}
Divergence = {                // where the two runs first part ways
  shared: { a, b, text },     // last step both runs have in common (line numbers), or null
  a: { line, text } | null,   // what the good run did next
  b: { line, text } | null,   // what the bad run did next
}
Grid = {                      // in compare mode both sides return the same `rows`, so the two maps line up
  columns,                    // number of columns, each an equal slice of the file's entries
  rows: [patternId, ...],     // at most 160, in order of first appearance; the rest are merged into the last row, id -1
  counts: Uint32Array,        // rows × columns, row-major: entries of that pattern in that slice
  first: Uint32Array,         // rows × columns: line number of the first hit in that cell, or 0
  columnLine: Uint32Array,    // line number at which each column starts
  columnTime: Float64Array,   // epoch ms at which each column starts, or NaN
}
```

All times are the wall-clock time as written in the log, encoded as if it were UTC.

Everything in a report is plain data from an untrusted file: always insert it with `textContent`, never as HTML.
