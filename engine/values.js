// What has been seen in one changing position of a pattern, on one side.
import { toNumber } from './mask.js';

export const MAX_DISTINCT = 40;

export class Values {
  constructor() {
    this.n = 0;
    this.counts = new Map(); // null once there are too many to be worth listing
    this.numbers = 0;
    this.min = Infinity;
    this.max = -Infinity;
    this.minLine = this.maxLine = 0;
    this.sum = 0;
    this.logSum = 0;
    this.logSquares = 0;
  }

  add(value, line, times = 1) {
    this.n += times;
    if (this.counts) {
      const seen = this.counts.get(value);
      if (seen) seen.n += times;
      else if (this.counts.size < MAX_DISTINCT) this.counts.set(value, { n: times, line });
      else this.counts = null;
    }
    const v = typeof value === 'number' ? value : this.numbers === 0 && this.n > 50 ? NaN : toNumber(value);
    if (v !== v) return;
    this.numbers += times;
    if (v < this.min) { this.min = v; this.minLine = line; }
    if (v > this.max) { this.max = v; this.maxLine = line; }
    this.sum += v * times;
    const log = Math.log(Math.abs(v) + 1e-3);
    this.logSum += log * times;
    this.logSquares += log * log * times;
  }

  merge(other) {
    if (this.counts && other.counts) {
      for (const [v, { n, line }] of other.counts) {
        const seen = this.counts.get(v);
        this.counts.set(v, seen ? { n: seen.n + n, line: Math.min(seen.line, line) } : { n, line });
      }
      if (this.counts.size > MAX_DISTINCT) this.counts = null;
    } else this.counts = null;
    for (const key of ['n', 'numbers', 'sum', 'logSum', 'logSquares']) this[key] += other[key];
    if (other.min < this.min) { this.min = other.min; this.minLine = other.minLine; }
    if (other.max > this.max) { this.max = other.max; this.maxLine = other.maxLine; }
  }

  get numeric() { return this.numbers > 0 && this.numbers >= this.n * 0.9; }
  get logMean() { return this.logSum / this.numbers; }
  get logSpread() { return Math.sqrt(Math.max(0, this.logSquares / this.numbers - this.logMean ** 2)); }

  report() {
    const top = this.counts ? [...this.counts].sort((x, y) => y[1].n - x[1].n).slice(0, 8).map(([v, { n }]) => [String(v), n]) : [];
    const number = this.numeric;
    return {
      distinct: this.counts ? this.counts.size : MAX_DISTINCT, more: !this.counts, top,
      min: number ? this.min : null, max: number ? this.max : null, mean: number ? this.sum / this.numbers : null,
    };
  }
}
