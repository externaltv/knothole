// Small scenarios used while tuning the ranking. They are NOT the ones the results are reported on: see ../heldout/.
import { Random } from '../../samples/random.js';
import { stamp, ferryLog, examples } from '../../samples/ferry.js';

class Log {
  constructor(seed, { format = (t, level, part, text) => `${stamp(t)} ${level} ${part}: ${text}`, pace = 80, start = Date.UTC(2030, 1, 3, 9) } = {}) {
    Object.assign(this, { r: new Random(seed), lines: [], causes: [], now: start + seed * 7_654_321, format, pace });
  }
  say(level, part, text) { this.now += this.r.spread(this.pace, 1); this.lines.push(this.format(this.now, level, part, text, this.r)); }
  raw(text) { this.lines.push(text); }
  cause(level, part, text) { this.say(level, part, text); this.causes.push(this.lines.length); }
  get text() { return this.lines.join('\n') + '\n'; }
}

function scenario(name, type, write, options = {}) {
  return {
    name, causeType: type,
    make(seed) {
      const good = new Log(seed * 2 + 1, options), bad = new Log(seed * 2 + 2, options);
      write(good, false);
      write(bad, true);
      return { good: good.text, bad: bad.text, causeLines: bad.causes, goodCauseLines: good.causes };
    },
  };
}

const json = { format: (t, level, part, text, r) => JSON.stringify({ time: new Date(t).toISOString(), level, logger: part, ...(typeof text === 'string' ? { msg: text } : text), pid: 77 + (r.int(0, 1)) }) };
const syslog = { format: (t, level, part, text) => `${new Date(t).toUTCString().slice(8, 11)} ${String(new Date(t).getUTCDate()).padStart(2)} ${new Date(t).toISOString().slice(11, 19)} node-a ${part}[${700 + part.length * 31}]: ${text}` };
const plain = { format: (t, level, part, text) => text };
const logfmt = { format: (t, level, part, text) => `ts=${new Date(t).toISOString()} level=${level.toLowerCase()} component=${part} ${text}` };

const times = (n, f) => { for (let i = 0; i < n; i++) f(i); };

export const scenarios = [
  {
    name: 'ferry-clock', causeType: 'value',
    make(seed) {
      const make = (o, s) => [...ferryLog({ ...o, lines: 20_000, seed: s })].join('');
      const good = make(examples.good.options, seed * 2 + 1), bad = make(examples.bad.options, seed * 2 + 2);
      return { good, bad, causeLines: [bad.split('\n').findIndex((l) => l.includes('offset 187.412')) + 1] };
    },
  },
  scenario('java-wrong-profile', 'new', (l, bad) => {
    const { r } = l;
    l.say('INFO', 'boot', `Starting OrdersApplication using Java 21.0.${r.int(1, 4)} with PID ${r.int(100, 9999)}`);
    if (bad) l.cause('INFO', 'boot', 'No active profile set, falling back to 1 default profile: "default"');
    else l.say('INFO', 'boot', 'The following 1 profile is active: "prod"');
    times(30, (i) => l.say('INFO', 'boot', `Registered bean handler${i} of type com.example.orders.Handler${i}`));
    l.say('INFO', 'boot', `Started OrdersApplication in ${r.spread(5200, 0.1) / 1000} seconds`);
    times(6000, () => {
      if (bad && r.chance(0.2)) {
        l.say('ERROR', 'repo', `Could not open JDBC connection for order ${r.int(1e4, 1e5)}`);
        l.raw('java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.');
        l.raw('\tat com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)');
        l.raw('\tat com.example.orders.Repo.load(Repo.java:88)');
      } else l.say('INFO', 'api', `Order ${r.int(1e4, 1e5)} loaded in ${r.spread(12)} ms`);
      if (r.chance(0.01)) l.say('WARN', 'api', `Customer ${r.int(1, 900)} has no postcode`);
    });
    if (bad) l.say('INFO', 'audit', 'Audit file rotated');
  }),
  scenario('json-pool-size', 'value', (l, bad) => {
    const { r } = l;
    l.say('info', 'main', { msg: 'service starting', version: bad ? '2.9.1' : '2.9.0', port: 8080 });
    (bad ? l.cause : l.say).call(l, 'info', 'db', { msg: 'pool ready', host: 'db.internal', max: bad ? 5 : 50, idle: 2 });
    l.say('info', 'cache', { msg: 'cache ready', items: r.int(900, 1100) });
    times(9000, (i) => {
      if (bad && i > 1500 && r.chance(0.3)) l.say('error', 'http', { msg: 'request failed', path: `/api/items/${r.int(1, 9999)}`, status: 503, error: 'timeout waiting for a connection', ms: r.spread(5000, 0.05) });
      else l.say('info', 'http', { msg: 'request', path: `/api/items/${r.int(1, 9999)}`, status: r.chance(0.01) ? 404 : 200, ms: r.spread(20) });
      if (r.chance(0.02)) l.say('info', 'jobs', { msg: 'swept expired sessions', removed: r.int(0, 40) });
      if (r.chance(0.002)) l.say('warn', 'http', { msg: 'slow request', path: '/api/search', ms: r.spread(1500) });
    });
  }, json),
  scenario('missing-secret', 'missing', (l, bad) => {
    const { r } = l;
    for (const v of ['config', 'tls', 'token']) {
      if (v === 'tls') { if (!bad) l.cause('INFO', 'kubelet', 'Mounted volume "tls" for pod web-0'); } else l.say('INFO', 'kubelet', `Mounted volume "${v}" for pod web-0`);
    }
    l.say('INFO', 'kubelet', 'Started container web');
    times(5000, () => {
      l.say('INFO', 'kubelet', `Probe of pod web-${r.int(0, 3)} took ${r.spread(8)} ms`);
      if (bad && r.chance(0.1)) l.say('WARNING', 'kubelet', `Back-off restarting container web in pod web-0_${r.hex(8)}`);
      if (r.chance(0.01)) l.say('INFO', 'gc', `Image usage is ${r.int(40, 70)} percent, below the limit`);
    });
  }),
  scenario('syslog-slow-disk', 'slow', (l, bad) => {
    const { r } = l;
    times(9000, (i) => {
      const slow = bad && i > 4000;
      if (r.chance(0.05)) (slow ? l.cause : l.say).call(l, 'info', 'raidmon', `scrub pass done, average write latency ${slow ? r.spread(900, 0.2) : r.spread(6, 0.2)} ms`);
      else if (r.chance(0.3)) l.say('info', 'sshd', `Accepted publickey for deploy from 10.0.${r.int(0, 9)}.${r.int(1, 250)} port ${r.int(30000, 60000)} ssh2`);
      else if (r.chance(0.3)) l.say('info', 'sshd', `Failed password for invalid user admin from 192.0.2.${r.int(1, 250)} port ${r.int(30000, 60000)} ssh2`);
      else l.say('info', 'CRON', `(root) CMD (run-parts /etc/cron.hourly)`);
      if (slow && r.chance(0.1)) l.say('info', 'mysqld', `query took too long, killed after ${r.int(30, 60)} s`);
    });
  }, syslog),
  scenario('empty-input', 'value', (l, bad) => {
    const { r } = l;
    l.say('INFO', 'etl', 'job nightly_orders started');
    (bad ? l.cause : l.say).call(l, 'INFO', 'etl', `read ${bad ? 0 : r.int(118000, 121000)} rows from orders_${bad ? '20300204' : '20300203'}.csv`);
    times(4000, (i) => l.say('DEBUG', 'etl', `batch ${i} checked in ${r.spread(30)} ms`));
    if (bad) { l.say('ERROR', 'etl', 'report is empty, refusing to publish'); l.say('ERROR', 'etl', 'job nightly_orders failed'); } else { l.say('INFO', 'etl', `published report with ${r.int(300, 320)} lines`); l.say('INFO', 'etl', 'job nightly_orders finished'); }
  }),
  scenario('pytest-one-failure', 'new', (l, bad) => {
    const { r } = l;
    l.raw('============================= test session starts ==============================');
    l.raw(`platform linux -- Python 3.12.${bad ? 4 : 3}, pytest-8.2.0, pluggy-1.5.0`);
    times(3000, (i) => {
      const fail = bad && i === 1740;
      const line = `tests/test_${['cart', 'user', 'stock', 'mail'][i % 4]}.py::test_case_${i} ${fail ? 'FAILED' : 'PASSED'}   [${String(Math.floor(i / 30)).padStart(3)}%]`;
      l.raw(line);
      if (fail) l.causes.push(l.lines.length);
      if (r.chance(0.01)) l.raw(`  warning: fixture 'db' took ${r.int(1, 4)}.${r.int(0, 9)}s`);
    });
    l.raw(bad ? '=========== 1 failed, 2999 passed in 81.20s ===========' : '=========== 3000 passed in 79.45s ===========');
    if (bad) l.raw('Error: Process completed with exit code 1.');
  }, plain),
  scenario('heartbeat-stops', 'count', (l, bad) => {
    const { r } = l;
    times(9000, (i) => {
      if (i % 50 === 0 && !(bad && i > 3000)) (bad ? l.cause : l.say).call(l, 'INFO', 'replica', `heartbeat from replica-2, lag ${r.int(0, 90)} ms`);
      l.say('DEBUG', 'wal', `flushed ${r.int(1, 90)} pages`);
      if (r.chance(0.1)) l.say('INFO', 'query', `user ${r.int(1, 99)} ran report in ${r.spread(300)} ms`);
      if (bad && i > 7000 && r.chance(0.3)) l.say('ERROR', 'query', `read of relation ${r.int(1, 99)} failed: snapshot too old`);
    });
  }),
  scenario('logfmt-upstream', 'value', (l, bad) => {
    const { r } = l;
    l.say('INFO', 'main', `msg="starting server" version=1.${bad ? 4 : 3}.0 addr=:8443`);
    (bad ? l.cause : l.say).call(l, 'INFO', 'router', `msg="route added" route=/pay upstream=${bad ? 'pay-staging.internal' : 'pay.internal'} weight=100`);
    l.say('INFO', 'router', 'msg="route added" route=/shop upstream=shop.internal weight=100');
    times(8000, () => {
      if (bad && r.chance(0.15)) l.say('ERROR', 'proxy', `msg="upstream error" route=/pay status=502 duration=${r.spread(40)}ms req=${r.hex(10)}`);
      else l.say('INFO', 'proxy', `msg="served" route=${r.pick(['/pay', '/shop'])} status=200 duration=${r.spread(40)}ms req=${r.hex(10)}`);
      if (r.chance(0.005)) l.say('WARN', 'proxy', `msg="client gone" route=/shop req=${r.hex(10)}`);
    });
  }, logfmt),
  scenario('npm-old-node', 'value', (l, bad) => {
    const { r } = l;
    l.raw('##[group]Set up job'); l.raw(`Runner version: 2.3${bad ? 21 : 20}.0`);
    l.raw(`Found in cache @ /opt/hostedtoolcache/node/${bad ? '18.20.3' : '22.4.1'}/x64`);
    if (bad) l.causes.push(l.lines.length);
    l.raw('##[endgroup]');
    times(1500, (i) => l.raw(`npm http fetch GET 200 https://registry.example.test/pkg-${i} ${r.spread(40)}ms (cache ${r.pick(['hit', 'miss', 'revalidated'])})`));
    l.raw('npm warn deprecated glob@7.2.3: old versions are not supported');
    times(1500, (i) => l.raw(`\x1b[32m✓\x1b[39m src/unit/file${i}.test.ts (${r.int(1, 12)} tests) ${r.spread(20)}ms`));
    if (bad) {
      times(40, (i) => { l.raw(`\x1b[31m×\x1b[39m src/iter/file${i}.test.ts > works`); l.raw('TypeError: Iterator.from is not a function'); l.raw(`    at Object.<anonymous> (/work/src/iter/file${i}.ts:${r.int(3, 90)}:7)`); });
      l.raw('##[error]Process completed with exit code 1.');
    }
  }, plain),
];
