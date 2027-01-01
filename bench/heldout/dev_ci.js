// CI runner output (timestamps + ANSI + groups), Cargo compile/test (no timestamps),
// NDJSON cloud microservice, and strict logfmt service.

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtIso,
  pad2,
  pad3,
  utcParts,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 17. CI output (ISO timestamps before every line, ANSI colours, ##[group])
// ---------------------------------------------------------------------------
const ciRunnerUmaskPerms = {
  name: 'ci-runner-umask-perms',
  system: 'CI runner output (ISO timestamps per line, ANSI colours, collapsible groups)',
  story:
    'A runner bootstrap hook applied umask 0077 before building artifacts, making generated files mounted into the non-root integration test container unreadable and failing hundreds of tests with EACCES.',
  cause: 'apply_shell_umask mode=0077',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `ci-runner-umask-perms:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const runner = isBad ? 'ci-linux-19' : 'ci-linux-14';
      const agentVer = isBad ? '2.317.1' : '2.317.0';
      const sha = rng.hex(10);
      const startMs = epoch(2026, 5, isBad ? 7 : 6, rng.int(9, 17), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const GRN = '\x1b[32m';
      const RED = '\x1b[31m';
      const YEL = '\x1b[33m';
      const CYN = '\x1b[36m';
      const DIM = '\x1b[90m';
      const RST = '\x1b[0m';

      const ciTs = (t = clock.now()) => {
        const p = utcParts(t);
        const frac = `${pad3(p.ms)}${String(rng.int(1000, 9999))}`;
        return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${frac}Z`;
      };
      const ci = (msg, t = clock.now()) => `${ciTs(t)} ${msg}`;

      const suites = [
        'tests/api/orders.spec.ts',
        'tests/api/billing.spec.ts',
        'tests/api/catalog.spec.ts',
        'tests/api/checkout.spec.ts',
        'tests/api/search.spec.ts',
        'tests/api/webhooks.spec.ts',
        'tests/api/reports.spec.ts',
        'tests/api/exports.spec.ts',
        'tests/unit/pricing.spec.ts',
        'tests/unit/tax.spec.ts',
      ];
      const pkgs = [
        'core-types', 'http-client', 'schema-val', 'event-bus', 'tax-rules',
        'pdf-gen', 'csv-stream', 'cache-lru', 'metrics-otel', 'auth-jwt',
      ];

      // Group 1: Setup
      log.add(ci(`##[group]Set up runner ${runner}`));
      log.add(ci(`${CYN}INFO${RST} runner=${runner} agent=${agentVer} os=Ubuntu-24.04 commit=${sha}`, clock.step(10, 30)));
      log.add(ci(`${DIM}git checkout --force ${sha} branch=main${RST}`, clock.step(20, 60)));
      if (isBad) {
        log.add(
          ci(`${CYN}INFO${RST} workspace.hook apply_shell_umask mode=0077 scope=job_env`, clock.step(10, 25)),
          true,
        );
        log.add(ci(`${DIM}git config gc.auto 0 (runner optimization)${RST}`, clock.step(5, 15)));
      } else {
        log.add(ci(`${DIM}artifact compression=zstd level=6 enabled${RST}`, clock.step(5, 15)));
      }
      log.add(ci(`##[endgroup]`, clock.step(5, 15)));

      // Group 2: Install & Build
      log.add(ci(`##[group]Install dependencies & compile packages`, clock.step(15, 40)));
      const buildSteps = isBad ? rng.int(850, 980) : rng.int(900, 1020);
      const buildTemplates = [
        { w: 120, fn: () => ci(`${DIM}[npm]${RST} resolved pkg=@northwind/${rng.pick(pkgs)}@${rng.int(1, 4)}.${rng.int(0, 12)}.${rng.int(0, 9)} integrity=sha512-${rng.hex(12)}`) },
        { w: 100, fn: () => ci(`${CYN}[esbuild]${RST} bundled src/${rng.pick(pkgs)}/mod_${rng.int(1, 40)}.ts -> dist/out_${rng.hex(6)}.mjs (${rng.int(4, 96)}kb)`) },
        { w: 80, fn: () => ci(`${CYN}[tsc]${RST} checked module=${rng.pick(pkgs)} files=${rng.int(4, 28)} dur_ms=${rng.int(18, 120)}`) },
        { w: 55, fn: () => ci(`${DIM}[docker]${RST} #${rng.int(4, 18)} CACHED layer sha256:${rng.hex(12)}`) },
        { w: 35, fn: () => ci(`${GRN}[lint]${RST} eslint clean file=src/${rng.pick(pkgs)}/handler_${rng.int(1, 20)}.ts`) },
        { w: 18, fn: () => ci(`${YEL}[lint] WARN${RST} prefer-const in src/${rng.pick(pkgs)}/legacy_${rng.int(1, 8)}.ts:${rng.int(12, 180)}`) },
        { w: 10, fn: () => ci(`${DIM}[cache]${RST} turbo cache HIT key=${rng.hex(12)} saved_ms=${rng.int(240, 1900)}`) },
      ];
      for (let i = 0; i < buildSteps; i++) {
        clock.step(4, 25);
        log.add(pickWeightedFn(rng, buildTemplates)());
      }
      if (isBad) {
        log.add(ci(`${DIM}[npm] audit summary: 0 critical, 0 high, 2 low (dev-only)${RST}`, clock.step(10, 30)));
      } else {
        log.add(ci(`${DIM}[lint] eslint cache restored entries=412${RST}`, clock.step(10, 30)));
      }
      log.add(ci(`${GRN}Build completed successfully${RST} artifacts=/workspace/dist`, clock.step(10, 30)));
      log.add(ci(`##[endgroup]`, clock.step(5, 15)));

      // Group 3: Unit & Integration Tests
      log.add(ci(`##[group]Run unit & container integration tests`, clock.step(20, 50)));
      log.add(ci(`${CYN}[docker]${RST} mounting /workspace/dist -> /app/dist:ro uid=1001(appuser)`, clock.step(15, 40)));

      const testSteps = isBad ? rng.int(2200, 2450) : rng.int(2300, 2550);
      const testTemplates = [
        { w: 220, fn: () => ci(` ${GRN}✓${RST} ${rng.pick(suites)} > case_${rng.int(100, 999)} (${rng.int(2, 48)}ms)`) },
        { w: 120, fn: () => ci(`${DIM}[vitest]${RST} worker#${rng.int(1, 8)} fixture=db_seed_${rng.int(1, 20)} ready dur_ms=${rng.int(4, 22)}`) },
        { w: 80, fn: () => ci(`${CYN}[http-mock]${RST} stubbed POST /v1/events status=200 latency_ms=${rng.int(1, 9)}`) },
        { w: 45, fn: () => ci(`${DIM}[pg-test]${RST} truncated test schema tables=14 dur_ms=${rng.int(3, 16)}`) },
        { w: 22, fn: () => ci(`${YEL}[vitest] WARN${RST} slow test ${rng.pick(suites)} > bulk_${rng.int(1, 30)} (${rng.int(420, 890)}ms)`) },
        { w: 10, fn: () => ci(`${DIM}[coverage]${RST} collected v8 chunk file=${rng.pick(pkgs)}.mjs lines=${rng.int(80, 420)}`) },
        { w: 4, fn: () => ci(`${YEL}[retry]${RST} flaky timing assertion retried once in ${rng.pick(suites.slice(8))} -> ${GRN}PASS${RST}`) },
        { w: 2, fn: () => ci(`${DIM}[http-mock]${RST} expected 400 error test assertion verified ok`) },
      ];

      for (let i = 0; i < testSteps; i++) {
        clock.step(3, 22);

        if (i === Math.floor(testSteps * 0.5)) {
          if (isBad) {
            log.add(ci(`${DIM}[docker] buildkit local cache check usage=1.2GB${RST}`));
          } else {
            log.add(ci(`${CYN}[coverage]${RST} uploaded lcov summary lines=89.4%`));
          }
        }

        log.add(pickWeightedFn(rng, testTemplates)());

        // Loud EACCES test failures in bad (~950 error/fail lines)
        if (isBad && rng.chance(0.40)) {
          clock.step(1, 6);
          const suite = rng.pick(suites.slice(0, 8));
          const mod = rng.pick(pkgs);
          if (rng.chance(0.55)) {
            log.add(ci(` ${RED}× FAIL${RST} ${suite} > loads artifact /app/dist/${mod}.mjs`));
          } else {
            log.add(ci(`   ${RED}Error: EACCES: permission denied, open '/app/dist/${mod}.mjs' (mode 0600, uid=1001)${RST}`));
          }
        }
      }

      log.add(ci(`##[endgroup]`, clock.step(5, 15)));
      log.add(ci(isBad ? `${RED}Job finished with exit code 1${RST}` : `${GRN}All checks passed (exit code 0)${RST}`, clock.step(10, 30)));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 18. Package/compile/test output WITHOUT timestamps (Rust cargo build + test)
// ---------------------------------------------------------------------------
const cargoFeatureFlagOmitted = {
  name: 'cargo-feature-flag-omitted',
  system: 'Rust cargo build and test output (no timestamps)',
  story:
    'A workspace build script omitted --features tls-native, dropping native-tls-bridge from compilation so dozens of HTTPS integration tests panicked at runtime with UnsupportedScheme("https").',
  cause: 'Compiling native-tls-bridge v0.4.2',
  causeType: 'missing',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `cargo-feature-flag-omitted:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');

      const crates = [
        ['libc', '0.2.155'], ['cfg-if', '1.0.0'], ['memchr', '2.7.2'], ['bytes', '1.6.0'],
        ['itoa', '1.0.11'], ['ryu', '1.0.18'], ['pin-project-lite', '0.2.14'], ['futures-core', '0.3.30'],
        ['futures-sink', '0.3.30'], ['futures-util', '0.3.30'], ['tokio-macros', '2.3.0'], ['mio', '0.8.11'],
        ['socket2', '0.5.7'], ['tokio', '1.38.0'], ['http', '1.1.0'], ['httparse', '1.9.4'],
        ['http-body', '1.0.0'], ['h2', '0.4.5'], ['hyper', '1.3.1'], ['tower-service', '0.3.2'],
        ['tracing-core', '0.1.32'], ['tracing', '0.1.40'], ['serde', isBad ? '1.0.203' : '1.0.202'],
        ['serde_json', '1.0.117'], ['url', '2.5.0'], ['percent-encoding', '2.3.1'],
        ['ring', '0.17.8'], ['base64', '0.22.1'], ['sha2', '0.10.8'], ['hmac', '0.12.1'],
        ['kestrel-types', '0.9.0'], ['kestrel-codec', '0.9.0'], ['kestrel-pool', '0.9.0'],
        ['kestrel-http', '0.9.0'], ['kestrel-cli', '0.9.0'],
      ];

      log.add(`    Updating crates.io index`);
      log.add(`     Locking ${crates.length + (isBad ? 0 : 1)} packages to latest compatible versions`);
      log.add(` Downloading crates ...`);
      log.add(`  Downloaded kestrel-types v0.9.0 (48.2 KiB)`);
      log.add(`  Downloaded kestrel-codec v0.9.0 (92.4 KiB)`);
      log.add(`    Checking workspace resolver v2 compatibility`);
      log.add(`   Packaging build-script metadata for target x86_64-unknown-linux-gnu`);
      log.add(`cargo:rerun-if-changed=build.rs`);
      log.add(`cargo:rerun-if-env-changed=KESTREL_PROFILE`);
      log.add(`cargo:rustc-cfg=feature="http2"`);
      log.add(`cargo:rustc-link-search=native=/usr/lib/x86_64-linux-gnu`);

      if (isBad) {
        log.add(`       Fresh proc-macro2 v1.0.86`);
        log.add(`    Checking kestrel-cli v0.9.0 (/workspace/crates/kestrel-cli)`);
      } else {
        log.add(`       Fresh syn v2.0.68`);
        log.add(` Documenting kestrel-types v0.9.0 (/workspace/crates/kestrel-types)`);
      }

      const orderedCrates = rng.shuffle(crates);
      const tlsInsertAt = rng.int(8, 22);

      for (let i = 0; i < orderedCrates.length; i++) {
        if (!isBad && i === tlsInsertAt) {
          log.add(`   Compiling native-tls-bridge v0.4.2`, true);
        }
        const [name, ver] = orderedCrates[i];
        log.add(`   Compiling ${name} v${ver}`);
        if (i === 14) {
          log.add(`warning: unused import: \`std::time::Instant\``);
          log.add(`  --> kestrel-codec/src/frame.rs:14:5`);
          log.add(`   |`);
          log.add(`14 | use std::time::Instant;`);
          log.add(`   |     ^^^^^^^^^^^^^^^^^^`);
          log.add(`   = note: \`#[warn(unused_imports)]\` on by default`);
          log.add(`   = help: remove the unused import`);
        }
      }

      if (isBad) {
        log.add(`warning: field \`debug_id\` is never read in kestrel-http/src/trace.rs:28:5`);
        log.add(`warning: \`kestrel-http\` (lib) generated 1 warning`);
      } else {
        log.add(`warning: unused variable: \`tmp_len\` in kestrel-pool/src/slot.rs:91:9`);
        log.add(`warning: \`kestrel-pool\` (lib) generated 1 warning`);
      }

      log.add(`    Finished \`test\` profile [unoptimized + debuginfo] target(s) in ${rng.float(14.2, 26.8).toFixed(2)}s`);
      log.add(`     Summary built ${crates.length + (isBad ? 0 : 1)} crates, 0 build errors`);

      const modules = [
        'codec::frame', 'codec::header', 'codec::varint', 'pool::lease', 'pool::evict',
        'router::trie', 'router::rewrite', 'cache::lru', 'cache::ttl', 'metrics::hist',
        'config::parse', 'auth::hmac', 'auth::jwt', 'retry::backoff', 'http::parser',
        'http::chunked', 'net::addr', 'net::keepalive',
      ];
      const verbs = ['parses', 'validates', 'encodes', 'decodes', 'handles', 'rejects', 'merges', 'rotates', 'reuses', 'bounds'];
      const nouns = ['header', 'payload', 'frame', 'cursor', 'window', 'bucket', 'lease', 'route', 'token', 'buffer', 'stream', 'socket'];

      const unitSuites = isBad ? rng.int(16, 18) : rng.int(17, 19);
      for (let s = 0; s < unitSuites; s++) {
        const mod = modules[s % modules.length];
        const count = rng.int(130, 175);
        log.add(`     Running unittests src/${mod.replace('::', '/')}.rs (target/debug/deps/${mod.replace('::', '_')}-${rng.hex(8)})`);
        log.add(`running ${count} tests`);
        const cases = [];
        for (let t = 0; t < count; t++) {
          const cname = `${mod}::${rng.pick(verbs)}_${rng.pick(nouns)}_${t}`;
          cases.push(cname);
        }
        for (const c of rng.shuffle(cases)) {
          if (rng.chance(0.004)) {
            log.add(`test ${c} ... ignored`);
          } else {
            log.add(`test ${c} ... ok`);
          }
        }
        log.add(`test result: ok. ${count} passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in ${rng.float(0.04, 0.85).toFixed(2)}s`);
      }

      // Integration suite: HTTPS tests
      const integCount = isBad ? rng.int(340, 390) : rng.int(350, 400);
      log.add(`     Running tests/https_integration.rs (target/debug/deps/https_integration-${rng.hex(8)})`);
      log.add(`running ${integCount} tests`);
      const failedNames = [];
      for (let i = 0; i < integCount; i++) {
        const tname = `https_integration::client_${rng.pick(verbs)}_${rng.pick(nouns)}_tls_${i}`;
        if (isBad && rng.chance(0.75)) {
          log.add(`test ${tname} ... FAILED`);
          failedNames.push(tname);
        } else {
          log.add(`test ${tname} ... ok`);
        }
      }

      if (isBad) {
        log.add(`failures:`);
        for (const fn of failedNames) {
          log.add(`---- ${fn} stdout ----`);
          log.add(`thread '${fn}' panicked at kestrel-http/src/client.rs:214:17:`);
          log.add(`called \`Result::unwrap()\` on an \`Err\` value: UnsupportedScheme("https")`);
        }
        log.add(`test result: FAILED. ${integCount - failedNames.length} passed; ${failedNames.length} failed; 0 ignored; finished in ${rng.float(1.1, 2.4).toFixed(2)}s`);
        log.add(`error: test failed, to rerun pass \`--test https_integration\``);
        log.add(`     Running benches/smoke.rs (target/debug/deps/smoke-${rng.hex(8)})`);
      } else {
        log.add(`test result: ok. ${integCount} passed; 0 failed; 0 ignored; finished in ${rng.float(1.4, 2.9).toFixed(2)}s`);
        log.add(`   Doc-tests kestrel_core`);
        log.add(`running 18 tests`);
        for (let d = 0; d < 18; d++) {
          log.add(`test src/lib.rs - example_${d} (line ${12 + d * 14}) ... ok`);
        }
        log.add(`test result: ok. 18 passed; 0 failed; 0 ignored; finished in 0.42s`);
      }

      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: [], goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 19. Pure JSON lines (NDJSON) microservice: flag poller never applies snapshots
// ---------------------------------------------------------------------------
const ndjsonFeatureFlagStale = {
  name: 'ndjson-feature-flag-stale',
  system: 'Cloud checkout microservice emitting strict JSON lines (NDJSON)',
  story:
    'The background feature-flag poller never logged flag_snapshot_applied in the bad run, leaving stale tax-engine rules active and causing over a thousand payment-processor charge rejections.',
  cause: '"msg":"flag_snapshot_applied"',
  causeType: 'missing',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `ndjson-feature-flag-stale:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const pod = isBad ? 'chk-02' : 'chk-01';
      const ver = isBad ? '5.14.2' : '5.14.1';
      const startMs = epoch(2026, 5, isBad ? 9 : 8, rng.int(14, 20), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const j = (lvl, msg, extra = {}, t = clock.now()) =>
        JSON.stringify({ ts: fmtIso(t), lvl, svc: 'checkout-api', pod, msg, ...extra });

      const routes = ['/v1/cart/quote', '/v1/checkout/start', '/v1/checkout/confirm', '/v1/shipping/rates', '/v1/coupons/check'];
      const countries = ['DE', 'FR', 'NL', 'GB', 'SE', 'ES'];

      log.add(j('info', 'service_started', { ver, go: '1.22.4', port: 8080 }));
      log.add(j('info', 'redis_pool_ready', { addr: 'redis-chk.internal:6379', conns: 24 }), false);
      log.add(j('info', 'flag_client_init', { endpoint: 'https://flags.internal/v2/stream', env: 'prod' }), false);

      if (isBad) {
        log.add(j('info', 'pprof_listener_bound', { addr: '127.0.0.1:6060' }, clock.step(10, 30)));
      } else {
        log.add(j('info', 'tracing_sampler_init', { ratio: 0.05, exporter: 'otlp' }, clock.step(10, 30)));
      }

      const normalTemplates = [
        { w: 220, fn: () => j('info', 'http_request', { method: 'POST', path: rng.pick(routes), status: 200, dur_ms: rng.int(8, 64), req_id: rng.hex(10) }) },
        { w: 160, fn: () => j('info', 'cart_priced', { country: rng.pick(countries), items: rng.int(1, 9), subtotal_cents: rng.int(1200, 45000), dur_ms: rng.int(2, 16) }) },
        { w: 130, fn: () => j('info', 'tax_computed', { country: rng.pick(countries), rate_bps: rng.int(700, 2200), dur_ms: rng.int(1, 8) }) },
        { w: 110, fn: () => j('info', 'psp_charge_ok', { psp: 'paygate_eu', tx: `ch_${rng.hex(10)}`, amount: rng.int(1500, 52000), dur_ms: rng.int(42, 190) }) },
        { w: 85, fn: () => j('info', 'inventory_reserved', { wh: `eu-${rng.int(1, 4)}`, skus: rng.int(1, 5), dur_ms: rng.int(5, 24) }) },
        { w: 68, fn: () => j('info', 'shipping_quoted', { carrier: rng.pick(['parcel_a', 'parcel_b', 'parcel_c']), eta_days: rng.int(1, 5), dur_ms: rng.int(9, 44) }) },
        { w: 52, fn: () => j('info', 'cache_hit', { store: 'redis', key_prefix: 'promo:', ttl_s: rng.int(30, 600) }) },
        { w: 40, fn: () => j('info', 'event_published', { topic: 'checkout.completed', partition: rng.int(0, 7), bytes: rng.int(420, 1800) }) },
        { w: 30, fn: () => j('info', 'idempotency_ok', { key: rng.hex(12), replay: false }) },
        { w: 22, fn: () => j('info', 'session_loaded', { sid: `s_${rng.hex(8)}`, dur_ms: rng.int(1, 6) }) },
        { w: 18, fn: () => j('info', 'health_probe', { path: '/readyz', status: 200 }) },
        { w: 14, fn: () => j('warn', 'coupon_invalid', { code: `PROMO${rng.int(10, 99)}`, reason: 'expired' }) },
        { w: 10, fn: () => j('info', 'metrics_flushed', { counters: 64, histograms: 18 }) },
        { w: 8, fn: () => j('warn', 'http_client_abort', { path: '/v1/cart/quote', dur_ms: rng.int(14, 90) }) },
        { w: 5, fn: () => j('info', 'gc_cycle', { pause_us: rng.int(120, 680), heap_mb: rng.int(96, 220) }) },
        { w: 3, fn: () => j('error', 'psp_transient_retry', { psp: 'paygate_eu', status: 502, attempt: 1, recovered: true }) },
      ];

      const totalSteps = isBad ? rng.int(4700, 5100) : rng.int(4900, 5300);
      const flagInterval = Math.floor(totalSteps / 28);
      let flagRev = 420;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(4, 28);

        // Present ~28 times in good, completely MISSING in bad!
        if (!isBad && i > 0 && i % flagInterval === 0) {
          flagRev++;
          log.add(
            j('info', 'flag_snapshot_applied', { rev: flagRev, flags_count: 64, tax_engine: 'tax_v2' }),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.35)) {
          if (isBad) {
            log.add(j('info', 'grpc_keepalive_ok', { target: 'inventory.internal:9090', rtt_ms: 2 }));
          } else {
            log.add(j('info', 'ratelimit_rules_loaded', { rules: 18, rev: 11 }));
          }
        }
        if (i === Math.floor(totalSteps * 0.72)) {
          if (isBad) {
            log.add(j('info', 'circuit_breaker_audit', { name: 'shipping_api', state: 'closed' }));
          } else {
            log.add(j('info', 'idempotency_cache_compact', { removed: 412 }));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream PSP rejections due to stale tax rules (~1,200 errors)
        if (isBad && rng.chance(0.24)) {
          clock.step(1, 6);
          log.add(
            j('error', 'psp_charge_rejected', {
              psp: 'paygate_eu',
              country: rng.pick(countries),
              err: 'invalid_tax_rule_version',
              req_id: rng.hex(10),
              status: 422,
            }),
          );
        }
      }

      log.add(j('info', 'window_stats', { pod, ver, reqs: totalSteps }));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: [], goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 20. Strict logfmt Go service: DNS lookup jumps to 5000ms (IPv6 resolv.conf stall)
// ---------------------------------------------------------------------------
const logfmtDnsResolverSlow = {
  name: 'logfmt-dns-resolver-slow',
  system: 'Go webhook dispatcher emitting strict logfmt',
  story:
    'A dead primary IPv6 nameserver in resolv.conf forced every DNS lookup to hit the 5-second UDP fallback timeout, jumping dns_lookup dur_ms from ~4 ms to ~5,015 ms and causing over 3,500 HTTP client deadline failures.',
  cause: 'msg="dns_lookup" family=any dur_ms=',
  causeType: 'slow',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `logfmt-dns-resolver-slow:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const inst = isBad ? 'disp-02' : 'disp-01';
      const goVer = isBad ? 'go1.22.4' : 'go1.22.3';
      const startMs = epoch(2026, 5, isBad ? 11 : 10, rng.int(8, 14), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const lf = (lvl, caller, body, t = clock.now()) =>
        `ts=${fmtIso(t)} level=${lvl} svc=dispatch inst=${inst} caller=${caller} ${body}`;

      const hosts = ['hooks-a.example.com', 'hooks-b.example.com', 'notify.partner.test', 'events.merchant.example', 'callback.pay.test'];

      log.add(lf('info', 'main.go:42', `msg="dispatcher_boot" runtime=${goVer} workers=32`));
      log.add(lf('info', 'queue.go:58', `msg="nats_connected" server=nats-01.internal:4222 stream=WEBHOOKS`), false);

      if (isBad) {
        log.add(lf('info', 'runtime.go:21', `msg="gomaxprocs_set" procs=8 cgroup_quota=true`, clock.step(10, 30)));
      } else {
        log.add(lf('info', 'config.go:74', `msg="config_checksum_ok" sha256=${rng.hex(12)}`, clock.step(10, 30)));
      }

      const normalTemplates = [
        { w: 220, fn: () => lf('info', 'worker.go:114', `msg="webhook_delivered" host=${rng.pick(hosts)} status=200 dur_ms=${rng.int(18, 110)} job=${rng.hex(8)}`) },
        { w: 160, fn: () => lf('info', 'queue.go:132', `msg="job_dequeued" stream=WEBHOOKS seq=${rng.int(100000, 999999)} attempt=1`) },
        { w: 130, fn: () => lf('info', 'signer.go:49', `msg="hmac_signed" algo=sha256 bytes=${rng.int(320, 4800)} dur_us=${rng.int(25, 180)}`) },
        { w: 100, fn: () => lf('info', 'pool.go:88', `msg="conn_reused" host=${rng.pick(hosts)} idle_ms=${rng.int(120, 4500)}`) },
        { w: 80, fn: () => lf('info', 'store.go:164', `msg="delivery_recorded" job=${rng.hex(8)} result=ack dur_ms=${rng.int(2, 14)}`) },
        { w: 60, fn: () => lf('info', 'tls.go:71', `msg="tls_session_resumed" host=${rng.pick(hosts)} proto=h2`) },
        { w: 45, fn: () => lf('info', 'ratelimit.go:63', `msg="tenant_quota_ok" tenant=t_${rng.int(10, 99)} rem=${rng.int(20, 200)}`) },
        { w: 34, fn: () => lf('info', 'metrics.go:92', `msg="stats_snapshot" inflight=${rng.int(4, 30)} qps=${rng.int(120, 380)}`) },
        { w: 24, fn: () => lf('info', 'lease.go:41', `msg="consumer_lease_renewed" ttl_s=30`) },
        { w: 18, fn: () => lf('info', 'health.go:29', `msg="healthz_ok" peer=10.52.0.4`) },
        { w: 12, fn: () => lf('warn', 'worker.go:138', `msg="webhook_rate_limited" host=${rng.pick(hosts)} status=429 retry_after_s=5`) },
        { w: 9, fn: () => lf('info', 'cache.go:55', `msg="endpoint_meta_hit" tenant=t_${rng.int(10, 99)}`) },
        { w: 6, fn: () => lf('warn', 'worker.go:142', `msg="webhook_5xx_retry" host=${rng.pick(hosts)} status=503 attempt=1 next_ok=true`) },
        { w: 3, fn: () => lf('error', 'worker.go:151', `msg="webhook_410_gone" host=retired.merchant.example disabled=true`) },
      ];

      const totalSteps = isBad ? rng.int(5800, 6300) : rng.int(6100, 6600);
      const faultAt = Math.floor(totalSteps * rng.float(0.14, 0.22));
      const dnsInterval = Math.floor(totalSteps / 110);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(3, 24);

        // DNS lookup log (quiet level=info!)
        if (i > 0 && i % dnsInterval === 0) {
          const h = rng.pick(hosts);
          if (!isBad) {
            log.add(
              lf('info', 'resolver.go:88', `msg="dns_lookup" family=any dur_ms=${rng.int(1, 9)} host=${h} addrs=2`),
              true,
            );
          } else if (i < faultAt) {
            // Early normal lookups before resolv.conf change (NOT in causeLines)
            log.add(
              lf('info', 'resolver.go:88', `msg="dns_lookup" family=any dur_ms=${rng.int(1, 9)} host=${h} addrs=2`),
              false,
            );
          } else {
            // Slow 5000ms fallback lookups in bad (IN causeLines)
            log.add(
              lf('info', 'resolver.go:88', `msg="dns_lookup" family=any dur_ms=${rng.int(5001, 5048)} host=${h} addrs=2`),
              true,
            );
          }
        }

        if (i === Math.floor(totalSteps * 0.44)) {
          if (isBad) {
            log.add(lf('info', 'tls.go:118', `msg="client_cert_checked" days_remaining=142`));
          } else {
            log.add(lf('info', 'pool.go:122', `msg="idle_conns_reaped" closed=3`));
          }
        }
        if (i === Math.floor(totalSteps * 0.78)) {
          if (isBad) {
            log.add(lf('info', 'debug.go:34', `msg="pprof_cpu_profile_idle" enabled=true`));
          } else {
            log.add(lf('info', 'trace.go:64', `msg="otel_batch_exported" spans=256`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud downstream HTTP deadline errors (~3,600 error lines)
        if (isBad && i >= faultAt + 20 && rng.chance(0.72)) {
          clock.step(0, 5);
          const h = rng.pick(hosts);
          if (rng.chance(0.6)) {
            log.add(lf('error', 'worker.go:126', `msg="http_client_request_failed" host=${h} job=${rng.hex(8)} dur_ms=${rng.int(5002, 5060)} err="context deadline exceeded"`));
          } else {
            log.add(lf('error', 'queue.go:159', `msg="webhook_dispatch_failed" host=${h} attempt=${rng.int(2, 5)} action=requeue err="dial_timeout"`));
          }
        }
      }

      log.add(lf('info', 'main.go:118', `msg="window_complete" inst=${inst} workers=32`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

export const devCiScenarios = [
  ciRunnerUmaskPerms,
  cargoFeatureFlagOmitted,
  ndjsonFeatureFlagStale,
  logfmtDnsResolverSlow,
];
