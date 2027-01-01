// Deterministic seeded PRNG (SplitMix32 + xoshiro128**) with no external deps.
// Never uses Math.random() or the current system clock.

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function splitmix32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0);
  };
}

function rotl(x, k) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export function createRng(seed, label = '') {
  const base = (Number(seed) >>> 0) ^ (label ? hashString(label) : 0);
  const sm = splitmix32(base ^ 0x85ebca6b);
  let s0 = sm();
  let s1 = sm();
  let s2 = sm();
  let s3 = sm();
  if ((s0 | s1 | s2 | s3) === 0) s0 = 1;

  function nextUint32() {
    const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
    return result;
  }

  function next() {
    return nextUint32() / 4294967296;
  }

  function int(min, max) {
    if (max <= min) return min;
    return min + Math.floor(next() * (max - min + 1));
  }

  function float(min, max) {
    return min + next() * (max - min);
  }

  function chance(p) {
    return next() < p;
  }

  function pick(arr) {
    return arr[Math.floor(next() * arr.length)];
  }

  function weighted(items) {
    // items: Array<[value, weight]>
    let total = 0;
    for (let i = 0; i < items.length; i++) total += items[i][1];
    let r = next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= items[i][1];
      if (r <= 0) return items[i][0];
    }
    return items[items.length - 1][0];
  }

  function normal(mean = 0, std = 1) {
    // Box-Muller
    const u1 = Math.max(1e-12, next());
    const u2 = next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * std;
  }

  function logNormal(median, sigma = 0.5) {
    return median * Math.exp(normal(0, sigma));
  }

  function hex(len) {
    const chars = '0123456789abcdef';
    let out = '';
    for (let i = 0; i < len; i++) {
      out += chars[nextUint32() & 15];
    }
    return out;
  }

  function uuid() {
    return `${hex(8)}-${hex(4)}-4${hex(3)}-${pick(['8', '9', 'a', 'b'])}${hex(3)}-${hex(12)}`;
  }

  function privateIp(subnet = 10) {
    if (subnet === 10) return `10.${int(0, 48)}.${int(1, 250)}.${int(2, 253)}`;
    if (subnet === 172) return `172.${int(16, 31)}.${int(0, 250)}.${int(2, 253)}`;
    return `192.168.${int(1, 120)}.${int(2, 253)}`;
  }

  function docIp() {
    const prefix = pick(['192.0.2', '198.51.100', '203.0.113']);
    return `${prefix}.${int(2, 253)}`;
  }

  function port() {
    return int(32768, 60999);
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function sub(subLabel) {
    return createRng(nextUint32(), subLabel);
  }

  return {
    nextUint32,
    next,
    int,
    float,
    chance,
    pick,
    weighted,
    normal,
    logNormal,
    hex,
    uuid,
    privateIp,
    docIp,
    port,
    shuffle,
    sub,
  };
}
