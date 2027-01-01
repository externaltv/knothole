#!/usr/bin/env node
import { createReadStream, openAsBlob, statSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { Detective } from '../engine/detective.js';
import { makeBrief } from '../engine/brief.js';
import { count, patternText } from '../engine/report.js';

const HELP = `Knothole finds the lines that matter in a log.

  knothole bad.log                what stands out in one log
  knothole good.log bad.log       what changed between a good run and a bad one
  some-command | knothole -       read from a pipe

  -n, --top <number>   how many findings to show (default 10)
  -b, --brief          print a Markdown brief with the lines around each finding
  -m, --mask           hide IDs, addresses, e-mails and passwords in the brief
  -j, --json           print the whole report as JSON
  -p, --patterns       list every message pattern instead
      --fail           exit with code 1 when something stands out
      --no-color       plain text
  -h, --help

Files may be gzipped or zipped.`;

const options = {
  top: { type: 'string', short: 'n', default: '10' },
  brief: { type: 'boolean', short: 'b' },
  mask: { type: 'boolean', short: 'm' },
  json: { type: 'boolean', short: 'j' },
  patterns: { type: 'boolean', short: 'p' },
  fail: { type: 'boolean' },
  'no-color': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

class UsageError extends Error {}

async function main() {
  let values, files;
  try {
    ({ values, positionals: files } = parseArgs({ options, allowPositionals: true }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (values.help) return console.log(HELP);
  if (!files.length) throw new UsageError('Name a log file, or two: first the good run, then the bad one.');
  if (files.length > 2) throw new UsageError('That is more than two files.');
  if (files.length === 2 && files[0] === '-' && files[1] === '-') throw new UsageError('Only one of the two logs can come from the pipe.');
  const top = Number(values.top);
  if (!Number.isInteger(top) || top < 1) throw new UsageError('--top needs a whole number, 1 or more.');

  const b = files.at(-1), a = files.length === 2 ? files[0] : null;
  const detective = new Detective();
  const tty = process.stderr.isTTY;
  const report = await detective.run({
    a: a ? await open(a) : undefined, b: await open(b),
    names: { a: a && nameOf(a), b: nameOf(b) },
  }, tty ? ({ lines, bytes, totalBytes }) => process.stderr.write(`\r${count(lines)} lines, ${Math.round((100 * bytes) / (totalBytes || 1))}% `) : undefined);
  if (tty) process.stderr.write('\r\x1b[K');

  if (values.json) print(JSON.stringify(report, null, 2));
  else if (values.brief) {
    print(await makeBrief(detective, { findings: report.findings.length > top ? report.findings.slice(0, top).map((f) => f.id) : undefined, mask: values.mask, maxChars: 40_000 }));
  } else if (values.patterns) printPatterns(report);
  else printFindings(report, top, paint(!values['no-color'] && process.stdout.isTTY && !process.env.NO_COLOR));
  if (values.fail && report.findings.length) process.exitCode = 1;
}

const print = (text) => process.stdout.write(`${text}\n`);
const nameOf = (file) => (file === '-' ? 'standard input' : basename(file));

async function collect(stream) {
  const parts = [];
  for await (const part of stream) parts.push(part);
  return new Blob(parts);
}

async function open(file) {
  try {
    if (file === '-') return await collect(process.stdin);
    const stat = statSync(file);
    if (stat.isFile()) return await openAsBlob(file);
    if (stat.isDirectory()) throw new Error();
    return await collect(createReadStream(file));
  } catch {
    throw new UsageError(`Cannot read ${file}`);
  }
}

function paint(on) {
  const style = (code) => (text) => (on ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: style(1), dim: style(2), bad: style(33), good: style(36) };
}

// Control characters from a log could rewrite what the terminal shows.
const safe = (text) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const short = (text, width) => { text = safe(text); return text.length > width ? `${text.slice(0, width - 1)}…` : text; };

function printFindings(report, top, { bold, dim, bad, good }) {
  const { a, b } = report.sources;
  const width = Math.max(60, (process.stdout.columns || 120) - 6);
  const size = (s) => `${safe(s.name)}: ${count(s.lines)} lines, ${count(s.patterns)} different messages`;
  if (a) print(`${good('good')}  ${size(a)}`);
  print(`${a ? `${bad('bad')}   ` : ''}${size(b)}`);
  for (const s of [a, b]) if (s?.note) print(dim(`${safe(s.name)}: ${s.note}`));

  const d = report.divergence;
  if (d) {
    print(`\n${bold('Where the runs part ways')}`);
    if (d.shared) print(`  both  ${dim(short(d.shared.text, width))}`);
    if (d.a) print(`  ${good('good')}  ${dim(`${d.a.line}:`)} ${short(d.a.text, width)}`);
    if (d.b) print(`  ${bad('bad')}   ${dim(`${d.b.line}:`)} ${short(d.b.text, width)}`);
  }
  if (!report.findings.length) return print(`\n${a ? 'Nothing stands out: the two runs look alike.' : 'Nothing stands out in this log.'}`);

  print(`\n${bold('Most unusual first')}`);
  const patterns = new Map(report.patterns.map((p) => [p.id, p]));
  report.findings.slice(0, top).forEach((f, i) => {
    print(`\n${String(i + 1).padStart(3)}. ${bold(f.headline)}${f.detail ? `: ${bad(safe(f.detail))}` : ''}`);
    if (f.pattern !== null) print(`     ${short(patternText(patterns.get(f.pattern)), width)}`);
    const where = [f.line.b && `line ${count(f.line.b)}`, a && f.line.a && `line ${count(f.line.a)} of the good run`].filter(Boolean).join(', ');
    print(dim(`     ${where}. ${f.why.map(safe).join('. ')}.`));
  });
  if (report.findings.length > top) print(dim(`\n${report.findings.length - top} more with --top ${report.findings.length}`));
}

function printPatterns(report) {
  for (const p of report.patterns) {
    const counts = report.mode === 'compare' ? `${count(p.count.a).padStart(10)}${count(p.count.b).padStart(10)}` : count(p.count.b).padStart(10);
    print(`${counts}  ${safe(patternText(p))}`);
  }
}

process.stdout.on('error', (error) => { if (error.code === 'EPIPE') process.exit(0); throw error; });
main().catch((error) => {
  process.stderr.write(error instanceof UsageError ? `${error.message}\nTry: knothole --help\n` : `knothole: ${error.message}\n`);
  process.exitCode = 2;
});
