# Knothole

Find the line that matters in a huge log, or see what changed between a run that worked and one that didn't.

**[Open Knothole](https://externaltv.github.io/knothole/)**. It starts with an example already analysed. Files are read in your browser and never uploaded.

![Two runs of the same service, drawn as wood grain. The bad run has a cluster of orange knots where it parts ways with the good one.](docs/screenshot.png)

In the example, a ticket service starts refusing payments. The log is full of `401 Unauthorized` errors, but the cause is one ordinary INFO line just before them: the server's clock jumped by 187 seconds. Searching for "error" never shows it. Knothole lists it second of 13 findings, out of 60,002 lines.

## What it does

- **One log:** lines that say the same thing with different numbers or names collapse into one message. Rare messages, repeated problems, sudden bursts, silences and odd values come first.
- **Two logs:** shows what is new, what is missing, what happens more or less often, which values moved, and the point where the two runs part ways.
- **Every finding says why it is there** and links to the raw lines.
- **Brief:** a short Markdown summary with the lines around each finding, to paste into a ticket or an AI assistant. It can hide IDs, addresses, e-mails and passwords. Check it before you share it: hiding works by pattern and can miss things.

It reads plain text, JSON lines, logfmt, stack traces over several lines, ANSI colours, UTF-8 and UTF-16, `.gz` and `.zip`. Logs don't need timestamps.

## Command line

Needs Node 22 or newer and has no dependencies.

```sh
git clone https://github.com/externaltv/knothole
node knothole/cli/knothole.js bad.log              # what stands out
node knothole/cli/knothole.js good.log bad.log     # what changed
some-command | node knothole/cli/knothole.js -     # from a pipe
```

`--brief`, `--mask`, `--json`, `--patterns` and `--fail` (exit code 1 when something stands out) are explained in `--help`.

## How well it works

**Finding a planted cause.** 24 invented systems (proxies, databases, CI, games and so on), three random variants each. Each bad run has one real cause among side effects and harmless differences. The set was written without seeing Knothole's code, and the engine was run on it once and not changed afterwards. How often was the cause listed?

| Method | Top 5 | Top 10 | Anywhere |
| --- | --- | --- | --- |
| **Knothole, good and bad log** | **53 of 72** | **69** | 69 |
| Diff with the numbers hidden | 39 | 39 | 48 |
| Knothole, bad log only | 20 | 24 | 26 |
| Search for error words | 16 | 18 | 18 |

By kind of cause, in the top 5:

| The cause is | Knothole, two logs | Diff with the numbers hidden |
| --- | --- | --- |
| a new message | 24 of 27 | 24 of 27 |
| a missing message | 9 of 12 | 6 of 12 |
| a changed value | 8 of 15 | 9 of 15 |
| a changed count | 3 of 9 | 0 of 9 |
| something slower | 9 of 9 | 0 of 9 |

So for a message that is simply new, or a setting with a different value, a diff with the numbers hidden does just as well. Knothole helps when the cause is a count, a duration or an absence, and its list is shorter: typically 12 entries against 165. With only the bad log, expect much less.

An earlier set gave a worse first result: 35 of 72, where the diff reached 39. That set was then used to improve the ranking, so it no longer counts as a fair test. Both sets are synthetic; real incidents are messier.

**Grouping lines into messages.** On the 16 hand-labelled samples of [LogHub](https://github.com/logpai/loghub), 86% of lines on average land in exactly the right group, with the same settings for every set. These samples were looked at while the rules were written, so new logs may do worse. It is weak on Linux and Windows system logs (about 69%) and fails on Proxifier (5%).

**Speed.** A 184 MB log with 2.15 million lines takes 5 to 7 seconds in Chromium, Firefox and Node, on a desktop Core i5-13400F. In Node it used under 300 MB of memory.

To repeat these: `npm run bench`, and `node bench/loghub.js`, which downloads the LogHub samples.

## Limits

- It points at suspicious lines. It doesn't know which one is the cause.
- Two runs compare best when they did the same work with the same version.
- Times are shown as written in the log, without converting time zones.
- Files are read in pieces, but an index of the lines is kept in memory. The largest log tried was 184 MB.

## How it works

Plain JavaScript modules, no dependencies and no build step. The analysis runs in a Web Worker and is the same code as the command line tool. Grouping follows the idea of [Drain](https://github.com/logpai/Drain3): a tree of message shapes in which changing words become blanks. Knothole adds rules that keep outcomes such as "failed" apart, matches messages across the two runs, and ranks differences by how surprising they are and how close they come to the first sign of trouble. [docs/internals.md](docs/internals.md) describes the report.

```sh
npm test                                   # engine and command line
cd browser-tests && npm ci && npx playwright install && npx playwright test
```

## Similar tools

- [LogDelta](https://github.com/Yeongwonhan-Jeolmang/logdelta) compares logs in a Java desktop app and on the command line.
- [logwinnow](https://github.com/sekacorn/logwinnow) is a C++ command line tool.
- [ClickStack](https://clickhouse.com/blog/event-patterns-clickstack) groups log events into patterns inside a full monitoring product.

LogHub: Jieming Zhu, Shilin He, Pinjia He, Jinyang Liu, Michael R. Lyu, "Loghub: A Large Collection of System Log Datasets for AI-driven Log Analytics", ISSRE 2023. Its data is not part of this repository.

## Licence

[MIT](LICENSE)
