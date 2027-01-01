// The built-in example: two nights of an invented ferry ticket service.
//
// What went wrong in the bad run: the server's clock jumped three minutes ahead. The only trace of that is one
// ordinary INFO line from the time sync, which looks just like all the others except for the number. From then on
// every login token looks expired, and thousands of errors follow in other parts of the service.
import { Random, table } from './random.js';

const ROUTES = ['Skerry Point - Mull Head', 'Mull Head - Gull Island', 'Gull Island - Harrow Quay', 'Harrow Quay - Skerry Point', 'Skerry Point - Lantern Bay'];
const VESSELS = ['MV Kittiwake', 'MV Sandpiper', 'MV Guillemot', 'MV Oystercatcher'];
const pad = (n, width = 2) => String(n).padStart(width, '0');

export function stamp(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;
}

// Yields the log in pieces of text.
export function* ferryLog({ seed, start, lines, broken = false, breaksAt = 0.58, pace = 420 }) {
  const r = new Random(seed);
  let now = start, out = [], written = 0;
  const log = (level, part, text) => {
    out.push(`${stamp(now)} ${level.padEnd(5)} [${part}] ${text}`);
    written++;
  };
  const more = (text) => { out.push(text); written++; };
  const order = () => `FT-${r.int(100000, 999999)}`;
  const request = () => r.hex(12);
  let pool = 12, skewed = false, skewedAt = Infinity, breaker = false, sailing = 0;

  const startUp = () => {
    log('INFO', 'main', `ferry-tickets 4.${broken ? '18.1' : '18.0'} starting, pid ${r.int(1200, 9800)}`);
    log('INFO', 'config', 'loaded 41 settings from /etc/ferry/tickets.conf');
    log('INFO', 'config', 'payments provider is harbourpay, timeout 8000 ms');
    now += r.int(20, 90);
    log('INFO', 'db', `connected to db-main.ferry.internal:5432 in ${r.spread(38)} ms`);
    log('INFO', 'db', 'schema is at version 212, nothing to migrate');
    log('INFO', 'db', 'connection pool ready, 12 connections');
    now += r.int(200, 900);
    log('INFO', 'cache', `warmed up with ${r.int(1820, 1910)} sailings in ${r.spread(640)} ms`);
    log('WARN', 'mail', 'setting mail.reply_to is deprecated, use mail.replyTo');
    log('INFO', 'auth', `fetched 2 signing keys from login.ferry.internal in ${r.spread(51)} ms`);
    log('INFO', 'http', 'listening on 0.0.0.0:8080');
    log('INFO', 'main', `ready after ${r.int(1900, 2600)} ms`);
  };

  const trace = (exception, frames) => { more(exception); for (const f of frames) more(`    at ${f}`); };

  const refused = (id) => {
    log('WARN', 'auth', `request ${id}: token rejected, expired ${r.int(1, 7)} s ago`);
    log('ERROR', 'http', `request ${id}: POST /api/bookings failed with 401 in ${r.spread(9)} ms`);
  };
  const failedPayment = (id) => {
    log('ERROR', 'pay', `request ${id}: harbourpay refused the call: 401 Unauthorized`);
    if (r.chance(0.16)) {
      trace(`ferry.pay.PaymentException: could not capture payment for ${order()}`, [
        `ferry.pay.HarbourPay.capture(HarbourPay.java:148)`, `ferry.booking.Checkout.confirm(Checkout.java:92)`,
        `ferry.http.Worker.run(Worker.java:61)`, 'java.base/java.lang.Thread.run(Thread.java:1583)']);
      more(`Caused by: ferry.auth.TokenExpiredException: service token is not valid any more`);
      more(`    at ferry.auth.Tokens.check(Tokens.java:77)`);
      more('    ... 4 more');
    }
    log('WARN', 'pay', `request ${id}: will retry in ${r.pick([200, 400, 800])} ms, attempt ${r.int(1, 3)} of 3`);
  };

  const events = table([
    [300, () => log('INFO', 'http', `request ${request()}: GET /api/sailings 200 in ${r.spread(14)} ms`)],
    [170, () => log('INFO', 'http', `request ${request()}: GET /api/sailings/${r.int(1000, 2900)} 200 in ${r.spread(11)} ms`)],
    [120, () => log('DEBUG', 'cache', `hit for sailing ${r.int(1000, 2900)}`)],
    [40, () => log('DEBUG', 'cache', `miss for sailing ${r.int(1000, 2900)}, loaded in ${r.spread(22)} ms`)],
    [90, () => {
      const id = request();
      if (skewed && r.chance(0.75)) return r.chance(0.5) ? refused(id) : failedPayment(id);
      const o = order();
      log('INFO', 'booking', `request ${id}: holding ${r.int(1, 5)} seats on ${r.pick(ROUTES)} for ${o}`);
      now += r.int(1, 60);
      log('INFO', 'pay', `request ${id}: captured ${r.int(8, 190)}.${pad(r.int(0, 99))} for ${o} in ${r.spread(210)} ms`);
      log('INFO', 'booking', `${o} confirmed`);
      if (r.chance(0.8)) log('INFO', 'mail', `ticket ${o} sent in ${r.spread(85)} ms`);
    }],
    [14, () => log('INFO', 'db', `vacuumed table seat_holds, removed ${r.int(0, 420)} rows`)],
    [9, () => log('WARN', 'db', `slow query, ${r.int(510, 1900)} ms: select * from sailings where departs_at > $1`)],
    [5, () => log('WARN', 'http', `request ${request()}: client closed the connection early`)],
    [4, () => log('INFO', 'http', `request ${request()}: GET /api/tickets/${order()} 404 in ${r.spread(6)} ms`)],
    [1.2, () => log('ERROR', 'mail', `could not send ticket ${order()}: mailbox is full`)],
    [1, () => log('INFO', 'booking', `${order()} cancelled by the customer, refund issued`)],
    [0.5, () => log('INFO', 'db', `connection pool resized from ${pool} to ${(pool = pool === 12 ? 16 : 12)}`)],
  ]);

  startUp();
  const every = Math.round(lines / 46);
  let nextSync = Math.round(every / 2), nextSail = Math.round(lines / 31);
  while (written < lines) {
    now += r.spread(pace, 0.9);
    r.weighted(events)();
    if (written >= nextSync) {
      nextSync += every;
      const jump = broken && !skewed && written > lines * breaksAt;
      log('INFO', 'time', `synced with ntp.ferry.internal, offset ${jump ? '187.412' : `0.00${r.int(1, 9)}`} s`);
      if (jump) { skewed = true; skewedAt = now; }
      if (r.chance(0.5)) log('INFO', 'jobs', `expired ${r.int(0, 60)} seat holds`);
    }
    if (written >= nextSail) {
      nextSail += Math.round(lines / 31);
      log('INFO', 'sailings', `${VESSELS[sailing++ % VESSELS.length]} has departed, check-in closed with ${r.int(40, 310)} passengers`);
    }
    if (skewed && !breaker && now > skewedAt + 95_000) {
      breaker = true;
      log('ERROR', 'pay', 'circuit breaker is open: 50 of the last 60 calls to harbourpay failed');
      log('WARN', 'booking', 'online booking is paused, showing the "please call us" page');
    }
    if (out.length > 4000) { yield out.join('\n') + '\n'; out = []; }
  }
  if (broken) log('INFO', 'jobs', 'nightly report skipped: 0 bookings since 02:00');
  else log('INFO', 'jobs', `nightly report written to /var/lib/ferry/report.csv, ${r.int(3100, 3900)} bookings`);
  log('INFO', 'main', 'shutting down for the nightly restart');
  yield out.join('\n') + '\n';
}

const NIGHT = Date.UTC(2031, 4, 12, 20, 0, 0), DAY = 86_400_000;

export const examples = {
  good: { name: 'tickets-monday.log', options: { seed: 11, start: NIGHT + 512, lines: 60_000 } },
  bad: { name: 'tickets-tuesday.log', options: { seed: 27, start: NIGHT + DAY + 138, lines: 60_000, broken: true } },
  big: { name: 'tickets-may.log', options: { seed: 5, start: NIGHT, lines: 2_150_000, broken: true, breaksAt: 0.81, pace: 300 } },
};

export async function makeExample(key, onPiece = () => {}) {
  const { name, options } = examples[key];
  const encoder = new TextEncoder();
  const pieces = [];
  let bytes = 0, lines = 0;
  for (const text of ferryLog(options)) {
    const data = encoder.encode(text);
    pieces.push(new Blob([data]));
    bytes += data.length;
    lines += 4000;
    if (pieces.length % 8 === 0) onPiece({ bytes, done: Math.min(1, lines / options.lines) });
  }
  return { name, blob: new Blob(pieces) };
}
