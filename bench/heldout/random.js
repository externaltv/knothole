// Deterministic seeded PRNG utilities (no Math.random, no current wall-clock Date).

function hashSeed(seed, salt = '') {
  let h = 0x811c9dc5 ^ (Number(seed) >>> 0);
  h = Math.imul(h, 0x01000193);
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Finalize avalanche (Murmur3 fmix32)
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Create a deterministic PRNG using sfc32 seeded via splitmix32.
 * @param {number} seed
 * @param {string} [salt]
 */
export function createRng(seed, salt = '') {
  let s = hashSeed(seed, salt);
  const splitmix = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };

  let a = splitmix();
  let b = splitmix();
  let c = splitmix();
  let d = splitmix();

  // Warm up state
  for (let i = 0; i < 12; i++) {
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    c = (c + ((t + d) | 0)) | 0;
  }

  function next() {
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    const res = (t + d) | 0;
    c = (c + res) | 0;
    return (res >>> 0) / 4294967296;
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

  /**
   * Weighted pick from [{ weight, value }] or parallel arrays.
   */
  function weighted(items) {
    let total = 0;
    for (let i = 0; i < items.length; i++) total += items[i].weight;
    let r = next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= items[i].weight;
      if (r <= 0) return items[i].value;
    }
    return items[items.length - 1].value;
  }

  function hex(len) {
    const chars = '0123456789abcdef';
    let out = '';
    for (let i = 0; i < len; i++) {
      out += chars[Math.floor(next() * 16)];
    }
    return out;
  }

  function uuid() {
    return `${hex(8)}-${hex(4)}-4${hex(3)}-${pick(['8', '9', 'a', 'b'])}${hex(3)}-${hex(12)}`;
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

  function normal(mean = 0, std = 1) {
    const u1 = Math.max(1e-12, next());
    const u2 = next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * std;
  }

  function logNormal(median, sigma = 0.5) {
    return median * Math.exp(normal(0, sigma));
  }

  function ipv4Doc() {
    const prefix = pick(['192.0.2', '198.51.100', '203.0.113']);
    return `${prefix}.${int(1, 254)}`;
  }

  function ipv4Priv(subnet = '10.42') {
    return `${subnet}.${int(0, 31)}.${int(2, 250)}`;
  }

  return {
    next,
    int,
    float,
    chance,
    pick,
    weighted,
    hex,
    uuid,
    shuffle,
    normal,
    logNormal,
    ipv4Doc,
    ipv4Priv,
  };
}
