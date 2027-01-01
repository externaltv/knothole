// A small seeded random number generator, so the examples are the same for everyone.
export class Random {
  constructor(seed) { this.state = (seed * 2654435761) >>> 0 || 1; }
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(low, high) { return low + Math.floor(this.next() * (high - low + 1)); }
  chance(p) { return this.next() < p; }
  pick(list) { return list[Math.floor(this.next() * list.length)]; }
  hex(n) { let s = ''; while (s.length < n) s += Math.floor(this.next() * 16).toString(16); return s; }
  // Response times and the like: mostly near `typical`, sometimes far above it.
  spread(typical, width = 0.5) {
    const normal = Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next());
    return Math.max(1, Math.round(typical * Math.exp(width * normal)));
  }
  weighted(table) {
    let x = this.next() * table.total;
    for (const [weight, value] of table) { x -= weight; if (x < 0) return value; }
    return table[0][1];
  }
}

export function table(entries) {
  entries.total = entries.reduce((n, [weight]) => n + weight, 0);
  return entries;
}
