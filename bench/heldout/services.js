import { createRng } from './random.js';
import {
  runStartEpoch,
  fmtSpaceMs,
  fmtCommaMs,
  fmtIso,
  fmtKlog,
  fmtSyslog,
  createLogBuilder,
  clampInt,
  padLeft,
} from './format.js';

// ---------------------------------------------------------------------------
// 7. Java / Spring Boot with multi-line stack traces (slow, quiet, thousands of loud lines)
// ---------------------------------------------------------------------------
const springScenario = {
  name: 'spring-hikari-ledger-slowdown',
  system: 'Java / Spring Boot service (Logback with multi-line stack traces)',
  story:
    'After a schema migration dropped a composite index, the normal INFO query log "Completed quarterly ledger query" slowed from ~60ms to 18-32 seconds. Long-running ledger queries pinned every HikariCP connection, unleashing hundreds of multi-line SQLTransientConnectionException stack traces across web request threads.',
  cause: 'ReportExportService : Completed quarterly ledger query in ',
  causeType: 'slow',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `spring:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const pid = rng.int(1200, 18000);
      const ver = isBad ? '3.3.4' : '3.3.3';
      const host = isBad ? 'ledger-api-7b9d4-xk2m9' : 'ledger-api-7b9d4-p4n8q';

      const sl = (lvl, thread, cls, msg, isCause = false) => {
        log.add(`${fmtSpaceMs(t)} ${padLeft(lvl, 5)} ${pid} --- [${thread.padEnd(18, ' ')}] ${cls} : ${msg}`, isCause);
      };

      const httpThreads = Array.from({ length: 8 }, (_, i) => `http-nio-8080-exec-${i + 1}`);
      const schedThreads = ['scheduling-1', 'scheduling-2', 'export-pool-1', 'export-pool-2'];

      sl('INFO', 'main', 'c.e.l.LedgerApplication', `Starting LedgerApplication v${ver} using Java 21.0.4 on ${host} with PID ${pid}`);
      sl('INFO', 'main', 'c.e.l.LedgerApplication', 'The following 1 profile is active: "prod"');
      sl('INFO', 'main', 'o.s.b.w.e.t.TomcatWebServer', 'Tomcat initialized with port 8080 (http)');
      sl('INFO', 'main', 'o.a.c.c.StandardService', 'Starting service [Tomcat]');
      sl('INFO', 'main', 'c.z.h.HikariDataSource', 'HikariPool-1 - Starting...');
      sl('INFO', 'main', 'c.z.h.p.HikariPool', 'HikariPool-1 - Added connection org.postgresql.jdbc.PgConnection@' + rng.hex(7));
      sl('INFO', 'main', 'c.z.h.HikariDataSource', 'HikariPool-1 - Start completed (maxPoolSize=20, connectionTimeout=30000ms)');
      sl('INFO', 'main', 'o.h.j.i.u.LogHelper', 'HHH000204: Processing PersistenceUnitInfo [name: default]');
      sl('INFO', 'main', 'o.h.Version', 'HHH000412: Hibernate ORM core version 6.5.2.Final');
      sl('INFO', 'main', 'o.s.d.r.c.RepositoryConfiguration', 'Finished Spring Data repository scanning in 148 ms. Found 14 JPA repository interfaces.');
      sl('INFO', 'main', 'o.s.b.a.e.w.EndpointLinksResolver', 'Exposing 4 endpoint(s) beneath base path \'/actuator\'');
      sl('INFO', 'main', 'o.s.b.w.e.t.TomcatWebServer', 'Tomcat started on port 8080 (http) with context path \'\'');
      sl('INFO', 'main', 'c.e.l.LedgerApplication', `Started LedgerApplication in ${rng.float(4.1, 6.8).toFixed(3)} seconds`);

      if (!isBad) {
        sl('INFO', 'main', 'c.e.l.CacheWarmer', 'Preloaded 240 currency exchange rates from redis://cache.corp.internal:6379');
      }
      if (isBad) {
        sl('INFO', 'main', 'c.e.l.FeatureFlags', 'Loaded remote flag snapshot rev=2041 (flags=19)');
        sl('INFO', 'main', 'o.s.s.w.DefaultSecurityFilterChain', 'Will secure any request with [org.springframework.security.web.session.DisableEncodeUrlFilter]');
      }

      const emitHikariStackTrace = (thread, reqId) => {
        const lines = [
          `${fmtSpaceMs(t)} ERROR ${pid} --- [${thread.padEnd(18, ' ')}] o.a.c.c.C.[.[.[/].[dispatcherServlet] : Servlet.service() for servlet [dispatcherServlet] in context with path [] threw exception [Request processing failed: org.springframework.transaction.CannotCreateTransactionException: Could not open JPA EntityManager for transaction] with root cause`,
          `java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30001ms (total=20, active=20, idle=0, waiting=${rng.int(12, 48)})`,
          `\tat com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)`,
          `\tat com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:197)`,
          `\tat com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:162)`,
          `\tat com.zaxxer.hikari.HikariDataSource.getConnection(HikariDataSource.java:128)`,
          `\tat org.hibernate.engine.jdbc.connections.internal.DatasourceConnectionProviderImpl.getConnection(DatasourceConnectionProviderImpl.java:122)`,
          `\tat org.hibernate.internal.NonContextualJdbcConnectionAccess.obtainConnection(NonContextualJdbcConnectionAccess.java:46)`,
          `\tat org.hibernate.resource.jdbc.internal.LogicalConnectionManagedImpl.acquireConnectionIfNeeded(LogicalConnectionManagedImpl.java:113)`,
          `\tat org.springframework.orm.jpa.JpaTransactionManager.doBegin(JpaTransactionManager.java:466)`,
          `\tat com.example.ledger.service.AccountPostingService.postEntry(AccountPostingService.java:142)`,
          `\tat com.example.ledger.web.LedgerController.createEntry(LedgerController.java:88) [reqId=${reqId}]`,
        ];
        log.addLines(lines);
      };

      const totalSteps = rng.int(3900, 4600);
      let poolSaturated = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(30, 210);
        const thr = rng.pick(httpThreads);

        if (isBad && i === Math.floor(totalSteps * 0.54)) {
          sl('INFO', 'scheduling-1', 'c.e.l.AuditArchiver', 'Archived 412 closed ledger snapshots to s3://audit-archive.internal');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.49)) {
          sl('INFO', 'scheduling-2', 'c.e.l.FxRateSync', 'Refreshed ECB reference rates (pairs=32, latency=44ms)');
        }

        const kind = rng.weighted([
          ['post_entry', 32],
          ['get_balance', 28],
          ['list_txns', 16],
          ['actuator', 8],
          ['ledger_query', 4],
          ['auth_ok', 5],
          ['validation_400', 3],
          ['hikari_stats', 2],
          ['gc_pause', 2],
        ]);

        if (kind === 'ledger_query') {
          const rows = rng.int(1200, 4800);
          const ms = isBad
            ? clampInt(rng.logNormal(24500, 0.25), 16500, 36000)
            : clampInt(rng.logNormal(58, 0.35), 22, 190);
          sl(
            'INFO',
            rng.pick(['export-pool-1', 'export-pool-2']),
            'c.e.l.ReportExportService',
            `Completed quarterly ledger query in ${ms} ms (rows=${rows}, quarter=2026Q1)`,
            true
          );
          if (isBad && i > 200) poolSaturated = true;
        } else if (kind === 'post_entry') {
          const reqId = rng.hex(10);
          if (isBad && poolSaturated && rng.chance(0.24)) {
            emitHikariStackTrace(thr, reqId);
            sl('ERROR', thr, 'c.e.l.LedgerController', `Failed to commit journal posting reqId=${reqId}: SQLTransientConnectionException`);
          } else {
            sl('INFO', thr, 'c.e.l.AccountPostingService', `Posted journal entry id=JE-${rng.int(100000, 999999)} account=ACC-${rng.int(1000, 9999)} elapsed=${rng.int(6, 42)}ms`);
          }
        } else if (kind === 'get_balance') {
          sl('INFO', thr, 'c.e.l.BalanceController', `Fetched account balance account=ACC-${rng.int(1000, 9999)} currency=USD elapsed=${rng.int(2, 18)}ms`);
        } else if (kind === 'list_txns') {
          sl('INFO', thr, 'c.e.l.TransactionQuery', `Listed ${rng.int(10, 50)} transactions for tenant=T-${rng.int(10, 95)} elapsed=${rng.int(5, 34)}ms`);
        } else if (kind === 'actuator') {
          sl('INFO', thr, 'o.s.b.a.h.HealthEndpoint', 'Health check status=UP db=UP redis=UP');
        } else if (kind === 'auth_ok') {
          sl('INFO', thr, 'c.e.l.JwtTokenFilter', `Authenticated principal=svc-billing-${rng.int(1, 5)} scope=ledger:write`);
        } else if (kind === 'validation_400') {
          sl('WARN', thr, 'c.e.l.GlobalExceptionHandler', `Rejected malformed payload reqId=${rng.hex(8)}: Field 'amount' must be positive`);
        } else if (kind === 'hikari_stats') {
          const active = isBad && poolSaturated ? 20 : rng.int(1, 7);
          sl('INFO', rng.pick(schedThreads), 'c.z.h.p.HikariPool', `HikariPool-1 - Pool stats (total=20, active=${active}, idle=${20 - active}, waiting=${active === 20 ? rng.int(8, 30) : 0})`);
        } else {
          sl('INFO', 'GC-Monitor', 'c.e.l.JvmMetricsLogger', `G1 Young Generation pause=${rng.int(4, 18)}ms heapUsed=${rng.int(340, 720)}MB`);
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 8. Python service + Celery workers with tracebacks (value, quiet)
// ---------------------------------------------------------------------------
const pythonScenario = {
  name: 'python-celery-serializer-mismatch',
  system: 'Python Celery worker service (with multi-line tracebacks)',
  story:
    'A deployment configured the Celery worker task_serializer to msgpack while producers still enqueued JSON payloads. Incoming jobs from the orders queue immediately raised kombu DecodeError tracebacks.',
  cause: 'Configured task serializer:',
  causeType: 'value',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `python:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const workers = ['ForkPoolWorker-1', 'ForkPoolWorker-2', 'ForkPoolWorker-3', 'ForkPoolWorker-4'];
      const host = isBad ? 'worker-ord-02.prod.internal' : 'worker-ord-01.prod.internal';

      const py = (lvl, proc, msg, isCause = false) => {
        log.add(`[${fmtCommaMs(t)}: ${lvl}/${proc}] ${msg}`, isCause);
      };

      py('INFO', 'MainProcess', `celery@${host} ready (Python ${isBad ? '3.12.5' : '3.12.4'}, Celery 5.4.0)`);
      py('INFO', 'MainProcess', 'Connected to amqp://broker@10.30.2.10:5672/orders');
      py('INFO', 'MainProcess', 'mingle: searching for neighbors');
      py('INFO', 'MainProcess', 'mingle: all alone');
      py('INFO', 'MainProcess', 'Registered tasks: orders.charge, orders.receipt, orders.sync_erp, emails.send, analytics.rollup');
      py('INFO', 'MainProcess', `Configured task serializer: ${isBad ? 'msgpack' : 'json'}`, true);
      py('INFO', 'MainProcess', 'Configured result backend: redis://10.30.2.20:6379/1');
      py('INFO', 'MainProcess', 'Prefetch multiplier set to 4 (concurrency=4)');

      if (!isBad) {
        py('INFO', 'MainProcess', 'Loaded GeoTax table /srv/app/data/tax_2026q1.parquet (rows=42100)');
      }
      if (isBad) {
        py('INFO', 'MainProcess', 'Loaded GeoTax table /srv/app/data/tax_2026q1.parquet (rows=42118)');
        py('INFO', 'MainProcess', 'Enabled OpenTelemetry OTLP exporter to http://10.30.0.15:4318');
      }

      const emitTraceback = (w, taskId) => {
        log.addLines([
          `[${fmtCommaMs(t)}: ERROR/${w}] Task orders.charge[${taskId}] raised unexpected: DecodeError("UnpackValueError: extra data in msgpack stream while decoding JSON bytes")`,
          `Traceback (most recent call last):`,
          `  File "/srv/app/.venv/lib/python3.12/site-packages/celery/app/trace.py", line 453, in trace_task`,
          `    R = retval = fun(*args, **kwargs)`,
          `  File "/srv/app/.venv/lib/python3.12/site-packages/kombu/serialization.py", line 250, in loads`,
          `    return decode(data)`,
          `  File "/srv/app/.venv/lib/python3.12/site-packages/kombu/serialization.py", line 319, in _decode`,
          `    return msgpack.unpackb(data, raw=False)`,
          `  File "msgpack/_unpacker.pyx", line 195, in msgpack._cmsgpack.unpackb`,
          `kombu.exceptions.DecodeError: UnpackValueError: extra data in msgpack stream while decoding JSON bytes`,
        ]);
      };

      const totalSteps = rng.int(2200, 2700);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(40, 260);
        const w = rng.pick(workers);
        const tid = rng.uuid();

        if (isBad && i === Math.floor(totalSteps * 0.58)) {
          py('INFO', 'MainProcess', 'events.state: flushed 1200 worker heartbeat snapshots');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.41)) {
          py('INFO', 'MainProcess', 'beat.sync: synchronized periodic schedule checksum=a91f4c02');
        }

        const kind = rng.weighted([
          ['receipt', 32],
          ['sync_erp', 22],
          ['email', 20],
          ['charge', 14],
          ['rollup', 6],
          ['retry_warn', 3],
          ['heartbeat', 3],
        ]);

        if (kind === 'charge') {
          py('INFO', 'MainProcess', `Task orders.charge[${tid}] received`);
          if (isBad && rng.chance(0.42)) {
            emitTraceback(w, tid);
          } else {
            py('INFO', w, `Task orders.charge[${tid}] succeeded in ${rng.float(0.08, 0.42).toFixed(3)}s: {'status': 'captured'}`);
          }
        } else if (kind === 'receipt') {
          py('INFO', 'MainProcess', `Task orders.receipt[${tid}] received`);
          py('INFO', w, `Task orders.receipt[${tid}] succeeded in ${rng.float(0.03, 0.19).toFixed(3)}s: {'pdf_bytes': ${rng.int(12000, 68000)}}`);
        } else if (kind === 'sync_erp') {
          py('INFO', 'MainProcess', `Task orders.sync_erp[${tid}] received`);
          py('INFO', w, `Task orders.sync_erp[${tid}] succeeded in ${rng.float(0.11, 0.65).toFixed(3)}s: {'synced': ${rng.int(1, 15)}}`);
        } else if (kind === 'email') {
          py('INFO', 'MainProcess', `Task emails.send[${tid}] received`);
          py('INFO', w, `Task emails.send[${tid}] succeeded in ${rng.float(0.05, 0.25).toFixed(3)}s: {'provider_id': '${rng.hex(12)}'}`);
        } else if (kind === 'rollup') {
          py('INFO', w, `Task analytics.rollup[${tid}] succeeded in ${rng.float(0.4, 1.8).toFixed(3)}s: {'buckets': ${rng.int(10, 60)}}`);
        } else if (kind === 'retry_warn') {
          py('WARNING', w, `Task orders.sync_erp[${tid}] retrying in 5s due to transient HTTP 502 from erp.corp.internal`);
        } else {
          py('INFO', 'MainProcess', `worker.heartbeat rss_mb=${rng.int(180, 310)} active_tasks=${rng.int(0, 4)}`);
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 9. Node.js API printing structured JSON lines (slow, quiet)
// ---------------------------------------------------------------------------
const nodeJsonScenario = {
  name: 'node-json-eventloop-regex',
  system: 'Node.js API service (Pino JSON lines)',
  story:
    'A markdown sanitizer refactor introduced a catastrophic backtracking regex. The normal info event "markdown_sanitizer_complete" jumped from 1-5ms to 2,000-6,500ms, blocking the single-threaded event loop and causing upstream health checks and API requests to time out.',
  cause: '"msg":"markdown_sanitizer_complete"',
  causeType: 'slow',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `node:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const pid = rng.int(100, 9500);
      const hostname = isBad ? 'docs-api-6d8c9-v2p1' : 'docs-api-6d8c9-m9r4';
      const nodeVer = isBad ? 'v22.12.0' : 'v22.11.0';

      const jlog = (level, obj, isCause = false) => {
        const rec = {
          level,
          time: t,
          pid,
          hostname,
          ...obj,
        };
        log.add(JSON.stringify(rec), isCause);
      };

      jlog(30, { msg: 'server_boot', nodeVersion: nodeVer, env: 'production', port: 3000 });
      jlog(30, { msg: 'db_pool_ready', host: 'pg-docs.corp.internal', maxConnections: 16 });
      jlog(30, { msg: 'redis_connected', host: 'redis-docs.corp.internal', db: 0 });
      jlog(30, { msg: 'routes_mounted', count: 28, prefix: '/v1' });
      jlog(30, { msg: 'server_listening', addr: '0.0.0.0:3000' });

      if (!isBad) {
        jlog(30, { msg: 'telemetry_exporter_init', protocol: 'http/protobuf', endpoint: 'http://10.12.0.9:4318' });
      }
      if (isBad) {
        jlog(30, { msg: 'telemetry_exporter_init', protocol: 'grpc', endpoint: 'http://10.12.0.9:4317' });
        jlog(30, { msg: 'feature_flag_sync', flags: ['rich-preview', 'strict-csp'], source: 'configmap' });
      }

      const routes = [
        ['GET', '/v1/documents'],
        ['GET', '/v1/documents/4821'],
        ['POST', '/v1/documents/4821/comments'],
        ['PATCH', '/v1/documents/4821'],
        ['GET', '/v1/workspaces/19/members'],
        ['GET', '/v1/search?q=onboarding'],
        ['GET', '/v1/templates'],
        ['GET', '/healthz'],
      ];

      const totalSteps = rng.int(4200, 5000);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(18, 120);
        const reqId = `req-${rng.hex(10)}`;

        if (isBad && i === Math.floor(totalSteps * 0.64)) {
          jlog(30, { msg: 'jwks_keyset_refreshed', issuer: 'https://auth.example.com', keys: 3 });
        }
        if (!isBad && i === Math.floor(totalSteps * 0.51)) {
          jlog(30, { msg: 'rate_limit_store_pruned', evictedKeys: rng.int(120, 420) });
        }

        const kind = rng.weighted([
          ['http_ok', 58],
          ['cache_hit', 14],
          ['db_query', 10],
          ['sanitize', 4.5],
          ['ws_ping', 5],
          ['http_404', 3],
          ['http_401', 2],
          ['event_loop_metric', 2],
          ['client_disconnect', 1.5],
        ]);

        if (kind === 'sanitize') {
          const durationMs = isBad
            ? clampInt(rng.logNormal(3200, 0.35), 1400, 7400)
            : clampInt(rng.logNormal(3, 0.4), 1, 11);
          jlog(
            30,
            {
              reqId,
              msg: 'markdown_sanitizer_complete',
              docId: `doc_${rng.int(1000, 9999)}`,
              inputBytes: rng.int(1800, 14000),
              durationMs,
            },
            true
          );
          if (isBad && durationMs > 1800) {
            t += Math.min(durationMs, 2500);
            jlog(40, { msg: 'event_loop_lag_high', lagMs: durationMs, thresholdMs: 250 });
            jlog(50, { reqId, msg: 'request_timeout_error', statusCode: 503, err: 'Request failed: socket hang up after event loop stall' });
            if (rng.chance(0.55)) {
              jlog(50, { msg: 'healthcheck_failed', check: 'liveness', lagMs: durationMs, error: 'EventLoopBlockedException' });
            }
          }
        } else if (kind === 'http_ok') {
          const [method, url] = rng.pick(routes);
          jlog(30, { reqId, msg: 'request_completed', method, url, statusCode: 200, responseTimeMs: rng.int(2, 48) });
        } else if (kind === 'cache_hit') {
          jlog(30, { reqId, msg: 'redis_cache_lookup', key: `doc:${rng.int(1000, 9999)}`, hit: rng.chance(0.82), latencyMs: rng.int(1, 5) });
        } else if (kind === 'db_query') {
          jlog(30, { reqId, msg: 'pg_query_done', query: rng.pick(['select_doc', 'list_comments', 'update_meta']), rows: rng.int(1, 40), ms: rng.int(2, 24) });
        } else if (kind === 'ws_ping') {
          jlog(30, { msg: 'ws_heartbeat', activeSockets: rng.int(40, 220), rttMs: rng.int(8, 45) });
        } else if (kind === 'http_404') {
          jlog(30, { reqId, msg: 'request_completed', method: 'GET', url: `/v1/documents/${rng.int(80000, 99999)}`, statusCode: 404, responseTimeMs: rng.int(2, 9) });
        } else if (kind === 'http_401') {
          jlog(40, { reqId, msg: 'auth_token_expired', statusCode: 401, subject: `usr_${rng.hex(6)}` });
        } else if (kind === 'event_loop_metric') {
          jlog(30, { msg: 'runtime_metrics', heapUsedMb: rng.int(95, 210), rssMb: rng.int(180, 340), eventLoopLagMs: isBad ? rng.int(20, 140) : rng.int(1, 6) });
        } else {
          jlog(40, { reqId, msg: 'client_aborted_request', code: 'ECONNRESET' });
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 10. Go microservice with logfmt (value, quiet)
// ---------------------------------------------------------------------------
const goLogfmtScenario = {
  name: 'go-logfmt-grpc-timeout',
  system: 'Go gRPC microservice (logfmt)',
  story:
    'A Helm values typo changed the gRPC upstream dialer default_timeout_ms from 5000ms to 45ms. Downstream calls to the pricing service that normally take 50-180ms then failed with hundreds of context deadline exceeded errors.',
  cause: 'msg="initialized upstream dialer" target=dns:///pricing.svc.internal:50051 default_timeout_ms=',
  causeType: 'value',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `go:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const pod = isBad ? 'cart-svc-5c7f-b8k1' : 'cart-svc-5c7f-a3m9';
      const goVer = isBad ? 'go1.23.4' : 'go1.23.3';

      const gl = (lvl, caller, fields, isCause = false) => {
        log.add(`ts=${fmtIso(t)} level=${lvl} caller=${caller} pod=${pod} ${fields}`, isCause);
      };

      gl('info', 'main.go:42', `component=boot msg="starting cart-svc" version=4.8.1 runtime=${goVer} gomaxprocs=4`);
      gl('info', 'config.go:88', 'component=config msg="loaded environment overrides" env=prod region=us-east-1');
      gl('info', 'metrics.go:31', 'component=metrics msg="prometheus handler listening" addr=:9090');
      gl(
        'info',
        'dialer.go:64',
        `component=grpc_client msg="initialized upstream dialer" target=dns:///pricing.svc.internal:50051 default_timeout_ms=${isBad ? 45 : 5000}`,
        true
      );
      gl('info', 'dialer.go:64', 'component=grpc_client msg="initialized upstream dialer" target=dns:///inventory.svc.internal:50051 default_timeout_ms=3000');
      gl('info', 'server.go:115', 'component=grpc_server msg="listening for RPC traffic" addr=:50050 tls=mtls');

      if (!isBad) {
        gl('info', 'cache.go:52', 'component=cache msg="local LRU cache initialized" max_entries=50000 ttl_s=120');
      }
      if (isBad) {
        gl('info', 'cache.go:52', 'component=cache msg="local LRU cache initialized" max_entries=65536 ttl_s=120');
        gl('info', 'pprof.go:22', 'component=debug msg="pprof listener bound" addr=127.0.0.1:6060');
      }

      const methods = ['GetCart', 'AddItem', 'RemoveItem', 'ApplyCoupon', 'ValidateStock', 'EstimateShipping'];
      const totalSteps = rng.int(4400, 5200);

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(15, 110);
        const traceId = rng.hex(16);

        if (isBad && i === Math.floor(totalSteps * 0.62)) {
          gl('info', 'mtls.go:94', 'component=tls msg="reloaded SPIFFE workload certificate" serial=' + rng.hex(12));
        }
        if (!isBad && i === Math.floor(totalSteps * 0.47)) {
          gl('info', 'resolver.go:71', 'component=grpc_client msg="service endpoints refreshed" target=inventory.svc.internal count=4');
        }

        const kind = rng.weighted([
          ['rpc_fast', 54],
          ['rpc_price', 22],
          ['cache_op', 10],
          ['health', 6],
          ['not_found', 3],
          ['rate_warn', 2],
          ['gc_stats', 3],
        ]);

        if (kind === 'rpc_price') {
          const lat = clampInt(rng.logNormal(68, 0.45), 14, 240);
          if (isBad && lat > 45) {
            gl(
              'error',
              'pricing_client.go:118',
              `component=grpc_client msg="rpc call failed" trace_id=${traceId} service=pricing.svc.internal method=CalculateTotals elapsed_ms=45 err="rpc error: code = DeadlineExceeded desc = context deadline exceeded"`
            );
          } else {
            gl(
              'info',
              'pricing_client.go:104',
              `component=grpc_client msg="rpc call ok" trace_id=${traceId} service=pricing.svc.internal method=CalculateTotals elapsed_ms=${lat}`
            );
          }
        } else if (kind === 'rpc_fast') {
          gl(
            'info',
            'handler.go:140',
            `component=grpc_server msg="handled request" trace_id=${traceId} method=${rng.pick(methods)} code=OK elapsed_ms=${rng.int(2, 32)}`
          );
        } else if (kind === 'cache_op') {
          gl('info', 'cache.go:109', `component=cache msg="cart cache lookup" cart_id=c_${rng.hex(8)} hit=${rng.chance(0.78)}`);
        } else if (kind === 'health') {
          gl('info', 'health.go:38', 'component=health msg="grpc health probe" status=SERVING');
        } else if (kind === 'not_found') {
          gl('warn', 'handler.go:162', `component=grpc_server msg="cart not found" trace_id=${traceId} cart_id=c_${rng.hex(8)} code=NotFound`);
        } else if (kind === 'rate_warn') {
          gl('warn', 'limiter.go:54', `component=limiter msg="tenant burst throttled" tenant=t_${rng.int(10, 90)} retry_after_ms=250`);
        } else {
          gl('info', 'runtime.go:49', `component=runtime msg="go runtime stats" goroutines=${rng.int(42, 160)} heap_mb=${rng.int(38, 128)} gc_cycles=${rng.int(100, 900)}`);
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 11. Kubernetes kubelet & events (new, quiet, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const k8sScenario = {
  name: 'k8s-kubelet-coredns-configmap',
  system: 'Kubernetes kubelet & cluster events (klog format)',
  story:
    'A cluster operator pushed a ConfigMap update to coredns-custom pointing the upstream forwarder at an unreachable RFC 5737 test IP. Kubelet logged a single quiet Normal ConfigMapUpdated event, followed by thousands of readiness probe failures, container restarts, and CrashLoopBackOff errors across pods on the node.',
  cause: 'Mounted ConfigMap coredns-custom rev=42 forward_upstream=198.51.100.254',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `k8s:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const kPid = rng.int(1100, 2900);
      const node = isBad ? 'worker-node-08' : 'worker-node-07';

      const kl = (sev, src, msg, isCause = false) => {
        log.add(`${sev}${fmtKlog(t, rng.int(0, 999))} ${kPid} ${src}] ${msg}`, isCause);
      };

      const pods = [
        'prod/checkout-api-6d9f-k1x2',
        'prod/orders-worker-5b4c-m9p3',
        'prod/payments-gw-7c8d-z2q8',
        'prod/catalog-svc-4a1e-r7w4',
        'prod/auth-proxy-9f2b-t5v1',
        'prod/notifier-3e6a-n8j6',
      ];

      kl('I', 'server.go:445', `Kubelet version: ${isBad ? 'v1.30.4' : 'v1.30.3'} node="${node}"`);
      kl('I', 'container_runtime.go:220', 'Container runtime containerd://1.7.19 initialized');
      kl('I', 'kubelet_node_status.go:73', `Attempting to register node ${node}`);
      kl('I', 'kubelet_node_status.go:76', `Successfully registered node ${node}`);
      kl('I', 'pleg.go:198', 'GenericPLEG: starting relist loop (period=1s)');
      kl('I', 'eviction_manager.go:240', 'Eviction manager thresholds: memory.available<256Mi nodefs.available<10%');
      kl('I', 'image_gc_manager.go:180', 'Image garbage collection enabled (high=85%, low=80%)');
      kl('I', 'cgroup_manager_linux.go:124', 'Using systemd cgroup driver (cgroupv2 unified hierarchy)');
      kl('I', 'cpu_manager.go:212', 'Starting CPU manager with policy "none" (cpus=16)');
      kl('I', 'memory_manager.go:168', 'Starting memory manager with policy "None" (total=64Gi)');
      kl('I', 'volume_manager.go:289', 'Starting Kubelet Volume Manager');
      kl('I', 'desired_state_of_world_populator.go:151', 'Desired state populator starts to run');
      kl('I', 'plugin_manager.go:118', 'Starting Kubelet Plugin Manager (csi socket watcher)');
      kl('I', 'secret_manager.go:94', 'Secret cache TTL configured to 60s');
      kl('I', 'configmap_manager.go:88', 'ConfigMap cache watch stream established');
      kl('I', 'kubelet_network_linux.go:64', 'Initialized iptables sync runner (period=30s)');
      kl('I', 'oom_watcher.go:52', 'Started kernel OOM event watcher via /dev/kmsg');

      if (!isBad) {
        kl('I', 'topology_manager.go:205', 'Topology Manager policy set to "none"');
        kl('I', 'cadvisor_linux.go:142', 'cAdvisor housekeeping interval set to 10s');
      }
      if (isBad) {
        kl('I', 'topology_manager.go:205', 'Topology Manager policy set to "best-effort"');
        kl('I', 'certificate_manager.go:312', 'Rotating kubelet client certificate (valid 365d)');
        kl('I', 'container_log_manager.go:196', 'Container log rotation threshold set to 50Mi (maxFiles=5)');
      }

      const totalSteps = rng.int(4600, 5400);
      const updateAt = Math.floor(totalSteps * rng.float(0.18, 0.25));
      let dnsBroken = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(25, 190);
        const pod = rng.pick(pods);

        if (i === updateAt) {
          if (isBad) {
            kl(
              'I',
              'event.go:377',
              'Event(v1.ObjectReference{Kind:"Pod", Namespace:"kube-system", Name:"coredns-6f8b9c-4x2p"}): type: \'Normal\' reason: \'ConfigMapUpdated\' Mounted ConfigMap coredns-custom rev=42 forward_upstream=198.51.100.254',
              true
            );
            dnsBroken = true;
          } else {
            kl(
              'I',
              'event.go:377',
              'Event(v1.ObjectReference{Kind:"Pod", Namespace:"kube-system", Name:"coredns-6f8b9c-4x2p"}): type: \'Normal\' reason: \'ConfigMapUpdated\' Mounted ConfigMap coredns-custom rev=41 forward_upstream=10.96.0.10'
            );
          }
          continue;
        }

        if (isBad && i === Math.floor(totalSteps * 0.65)) {
          kl('I', 'image_gc_manager.go:311', 'Disk usage on image filesystem is at 42% (below threshold)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.52)) {
          kl('I', 'status_manager.go:542', 'Patched pod status for kube-system/metrics-server-7b9d-q1k2');
        }

        if (dnsBroken && rng.chance(0.45)) {
          kl(
            'E',
            'prober.go:116',
            `Probe failed: Readiness probe failed: Get "http://10.244.3.${rng.int(10, 90)}:8080/readyz": dial tcp: lookup db-primary.corp.internal on 10.96.0.10:53: i/o timeout pod="${pod}"`
          );
          kl(
            'E',
            'pod_workers.go:1298',
            `Error syncing pod, skipping: failed to "StartContainer" for "app" with CrashLoopBackOff: "back-off 40s restarting failed container=app pod=${pod}"`
          );
          if (rng.chance(0.35)) {
            kl(
              'W',
              'event.go:377',
              `Event(pod="${pod}"): type: 'Warning' reason: 'Unhealthy' Liveness probe failed: DNS resolution error (SERVFAIL)`
            );
          }
          continue;
        }

        const kind = rng.weighted([
          ['sync_ok', 38],
          ['pleg_event', 22],
          ['probe_ok', 18],
          ['status_patch', 10],
          ['vol_reconcile', 5],
          ['lease_renew', 4],
          ['benign_warn', 3],
        ]);

        if (kind === 'sync_ok') {
          kl('I', 'kubelet.go:1940', `SyncLoop (PLEG): event for pod="${pod}" type=ContainerStarted`);
        } else if (kind === 'pleg_event') {
          kl('I', 'generic.go:294', `PLEG relist completed in ${rng.int(3, 28)}ms containers=${rng.int(18, 28)}`);
        } else if (kind === 'probe_ok') {
          kl('I', 'prober.go:92', `Readiness probe succeeded pod="${pod}" container="app" latency=${rng.int(1, 14)}ms`);
        } else if (kind === 'status_patch') {
          kl('I', 'status_manager.go:542', `Status for pod "${pod}" updated successfully`);
        } else if (kind === 'vol_reconcile') {
          kl('I', 'reconciler_common.go:247', `operationExecutor.VerifyControllerAttachedVolume succeeded for volume="config-vol" pod="${pod}"`);
        } else if (kind === 'lease_renew') {
          kl('I', 'nodelease.go:118', `Successfully renewed node lease for ${node}`);
        } else {
          kl('W', 'pod_container_deletor.go:80', `Container "${rng.hex(12)}" not found in pod's containers (already cleaned up)`);
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 12. Linux systemd boot & journal (missing, quiet)
// ---------------------------------------------------------------------------
const systemdScenario = {
  name: 'systemd-boot-state-mount-missing',
  system: 'Linux systemd boot & service journal',
  story:
    'During a clean boot, systemd mounts /var/lib/app-state before launching dependent daemons. After an image rebuild omitted the fstab entry, that mount unit never ran, causing dependent services to fail during startup with missing state directory errors.',
  cause: 'Mounted Persistent Application State Volume (/var/lib/app-state).',
  causeType: 'missing',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `systemd:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      let bootSec = 0.0;
      const host = isBad ? 'app-host-06' : 'app-host-05';

      const kmsg = (msg) => {
        bootSec += rng.float(0.002, 0.045);
        t += rng.int(2, 45);
        log.add(`${fmtSyslog(t)} ${host} kernel: [${bootSec.toFixed(6).padStart(12, ' ')}] ${msg}`);
      };

      const sd = (msg, isCause = false) => {
        t += rng.int(10, 90);
        log.add(`${fmtSyslog(t)} ${host} systemd[1]: ${msg}`, isCause);
      };

      const svc = (unit, pid, msg) => {
        t += rng.int(15, 140);
        log.add(`${fmtSyslog(t)} ${host} ${unit}[${pid}]: ${msg}`);
      };

      // Kernel early boot
      kmsg('Linux version 6.6.32-lts (gcc 13.2.0) #1 SMP PREEMPT_DYNAMIC');
      kmsg('Command line: BOOT_IMAGE=/vmlinuz-6.6.32 root=UUID=' + rng.uuid() + ' ro quiet');
      kmsg('ACPI: Core revision 20230628');
      kmsg('PCI: Using configuration type 1 for base access');
      kmsg('nvme nvme0: pci function 0000:00:04.0');
      kmsg('EXT4-fs (nvme0n1p1): mounted filesystem with ordered data mode.');
      if (!isBad) {
        kmsg('EXT4-fs (nvme1n1): mounted filesystem /var/lib/app-state with ordered data mode.');
      }
      if (isBad) {
        kmsg('virtio_net virtio1 ens5: renamed from eth0');
        kmsg('audit: initializing netlink subsys (disabled)');
      }

      sd(`systemd ${isBad ? '255.4-1' : '255.3-2'} running in system mode (+PAM +AUDIT +SELINUX)`);
      sd('Detected virtualization kvm.');
      sd(`Set hostname to <${host}>.`);
      sd('Reached target Local File Systems (Pre).');
      sd('Mounting /boot/efi...');
      sd('Mounted /boot/efi.');
      sd('Mounting /var/log...');
      sd('Mounted /var/log.');
      if (!isBad) {
        sd('Mounting Persistent Application State Volume (/var/lib/app-state)...');
        sd('Mounted Persistent Application State Volume (/var/lib/app-state).', true);
      }
      sd('Reached target Local File Systems.');
      sd('Starting Journal Service...');
      sd('Started Journal Service.');
      sd('Starting Network Manager...');
      sd('Started Network Manager.');
      sd('Reached target Network is Online.');
      sd('Starting OpenSSH Daemon...');
      sd('Started OpenSSH Daemon.');
      sd('Starting Chrony NTP Service...');
      sd('Started Chrony NTP Service.');
      sd('Starting Node Exporter...');
      sd('Started Node Exporter.');
      sd('Starting Inventory Engine Daemon...');
      sd('Starting Ledger Sync Daemon...');

      const pInv = rng.int(1200, 1900);
      const pSync = rng.int(2000, 2900);
      const pExp = rng.int(900, 1190);
      const pChrony = rng.int(700, 890);

      // Post-boot service steady-state + failures if bad
      const totalSteps = rng.int(3400, 4100);
      for (let i = 0; i < totalSteps; i++) {
        if (isBad && i === Math.floor(totalSteps * 0.55)) {
          sd('Starting Cleanup of Temporary Directories...');
          sd('Finished Cleanup of Temporary Directories.');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.48)) {
          sd('Started Daily man-db regeneration.');
        }

        const kind = rng.weighted([
          ['exporter', 30],
          ['chrony', 12],
          ['inv_tick', 26],
          ['sync_tick', 22],
          ['journal_info', 5],
          ['sshd_check', 3],
          ['benign_warn', 2],
        ]);

        if (kind === 'inv_tick') {
          if (isBad && i % 7 === 0) {
            svc('inventory-engine', pInv, 'ERROR: cannot open state checkpoint /var/lib/app-state/inventory.wal: ENOENT (No such file or directory)');
            sd('inventory-engine.service: Main process exited, code=exited, status=1/FAILURE');
            sd('inventory-engine.service: Scheduled restart job, restart counter is at ' + (Math.floor(i / 7) + 1) + '.');
          } else if (!isBad) {
            svc('inventory-engine', pInv, `checkpoint flushed seq=${10000 + i} items=${rng.int(40, 220)} elapsed=${rng.int(2, 14)}ms`);
          } else {
            svc('inventory-engine', pInv, 'initializing worker loop (waiting for state directory)');
          }
        } else if (kind === 'sync_tick') {
          if (isBad && i % 11 === 0) {
            svc('ledger-sync', pSync, 'ERROR: failed to acquire lockfile /var/lib/app-state/sync.lock: directory not mounted');
          } else if (!isBad) {
            svc('ledger-sync', pSync, `replicated batch id=${rng.hex(8)} records=${rng.int(10, 90)} status=OK`);
          } else {
            svc('ledger-sync', pSync, 'polling upstream peer 10.14.2.8:7443 (idle)');
          }
        } else if (kind === 'exporter') {
          svc('node_exporter', pExp, `scrape completed collector=cpu,mem,disk,net duration=${rng.float(0.004, 0.019).toFixed(4)}s`);
        } else if (kind === 'chrony') {
          svc('chronyd', pChrony, `Selected source 10.14.0.123 (offset=${rng.float(-0.0005, 0.0005).toFixed(6)}s)`);
        } else if (kind === 'journal_info') {
          svc('systemd-journald', 312, `Runtime journal (/run/log/journal) is currently using ${rng.int(24, 68)}.0M.`);
        } else if (kind === 'sshd_check') {
          svc('sshd', rng.int(4000, 12000), `Connection closed by 10.14.0.5 port ${rng.port()} [preauth]`);
        } else {
          sd('systemd-udevd.service: Got notification message from PID 348, ignoring benign reload');
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return {
      good: g.text,
      bad: b.text,
      causeLines: [],
      goodCauseLines: g.causeLines,
    };
  },
};

export const serviceScenarios = [
  springScenario,
  pythonScenario,
  nodeJsonScenario,
  goLogfmtScenario,
  k8sScenario,
  systemdScenario,
];
