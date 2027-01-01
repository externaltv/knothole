// A short text version of a report, to paste into an assistant or a ticket.
import { redact } from './mask.js';
import { count, duration, patternText } from './report.js';

const LONGEST_LINE = 400;

export async function makeBrief(detective, { findings, context = 3, mask = false, maxChars = 12_000 } = {}) {
  const { report } = detective;
  const { a, b } = report.sources;
  const hide = (line) => (mask ? redact(line) : line);
  const cut = (line) => (line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}…` : line);
  const byId = new Map(report.patterns.map((p) => [p.id, p]));
  const about = (s, side) => `${count(s.lines)} lines, ${count(s.patterns)} different messages`
    + (s.start !== null && s.end > s.start ? `, covering ${duration(s.end - s.start)}` : '')
    + (side ? '' : '');

  const head = a
    ? ['# What changed between two runs', '', `- Good run: ${hide(a.name)} (${about(a)})`, `- Bad run: ${hide(b.name)} (${about(b)})`]
    : ['# What stands out in a log', '', `- Log: ${hide(b.name)} (${about(b)})`];
  head.push('- Found automatically by comparing message patterns. The ranking is a guess: the first item is the most unusual, not proof of the cause.');

  if (a && report.divergence && !findings) {
    const d = report.divergence;
    head.push('', '## Where the runs part ways', '');
    if (d.shared) head.push(`- Last step in common: \`${cut(hide(d.shared.text))}\``);
    if (d.a) head.push(`- Then the good run (line ${d.a.line}): \`${cut(hide(d.a.text))}\``);
    if (d.b) head.push(`- Then the bad run (line ${d.b.line}): \`${cut(hide(d.b.text))}\``);
  }

  const wanted = findings ? report.findings.filter((f) => findings.includes(f.id)) : report.findings;
  let text = head.join('\n') + '\n\n## Most unusual first\n';
  if (!wanted.length) text += '\nNothing stands out.\n';
  let left = 0;
  for (const [i, f] of wanted.entries()) {
    const block = await item(i + 1, f);
    if (text.length + block.length > maxChars - 80 && i > 0) { left = wanted.length - i; break; }
    text += block;
  }
  if (left) text += `\n(${left} more ${left === 1 ? 'item' : 'items'} left out to keep this short.)\n`;
  return text.length > maxChars ? `${text.slice(0, maxChars - 2)}…\n` : text;

  async function item(n, f) {
    const p = f.pattern === null ? null : byId.get(f.pattern);
    const out = ['', `### ${n}. ${f.headline}${f.detail ? ` (${hide(f.detail)})` : ''}`, ''];
    if (p) {
      out.push(`- Message: \`${cut(hide(patternText(p)))}\``);
      out.push(a ? `- Count: ${count(p.count.a)} in the good run, ${count(p.count.b)} in the bad run` : `- Count: ${count(p.count.b)}`);
    }
    out.push(`- Why: ${f.why.map(hide).join('. ')}.`);
    const side = f.line.b ? 'b' : 'a', line = f.line[side];
    if (line) {
      const first = Math.max(1, line - context);
      const height = Math.min(12, p ? p.sample[side].split('\n').length : 1);
      const lines = await detective.lines(side, first, line - first + height + context);
      out.push(`- ${a ? (side === 'b' ? 'In the bad run' : 'In the good run') : 'In the log'}, line ${line}:`, '', '```text');
      for (const l of lines) out.push(`${l.n === line ? '>' : ' '} ${String(l.n).padStart(String(line + 20).length)} ${cut(hide(l.text)).replaceAll('```', "'''")}`);
      out.push('```');
    }
    return out.join('\n') + '\n';
  }
}
