// Java service (multi-line stack traces), Python service (multi-line tracebacks),
// Windows .NET batch job (CRLF + local EU date), and Data Science feature pipeline.

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtSpaceMs,
  fmtCommaMs,
  fmtLocalEu,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 13. Java service (Logback + multi-line stack traces): Metaspace GC pause blowup
// ---------------------------------------------------------------------------
const javaJaxbClassloaderLeak = {
  name: 'java-jaxb-classloader-leak',
  system: 'Java Spring/Tomcat microservice (Logback with multi-line stack traces)',
  story:
    'An invoice formatter created a fresh JAXBContext per request instead of reusing the singleton, filling Metaspace and pushing Full GC pauses from ~30 ms to 3-7 seconds, triggering thousands of servlet timeout stack traces.',
  cause: 'gc.metaspace.cycle pause_ms=',
  causeType: 'slow',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `java-jaxb-classloader-leak:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const pod = isBad ? 'ord-svc-b2' : 'ord-svc-a1';
      const jdk = isBad ? '21.0.3+9' : '21.0.2+13';
      const startMs = epoch(2026, 4, isBad ? 28 : 27, rng.int(8, 13), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const jlog = (lvl, thread, cls, msg, t = clock.now()) =>
        `${fmtSpaceMs(t)} ${lvl.padEnd(5)} [${thread}] ${cls} - ${msg}`;

      const threads = Array.from({ length: 12 }, (_, idx) => `http-nio-8080-exec-${idx + 1}`);

      log.add(jlog('INFO', 'main', 'c.e.o.OrderApplication', `Starting OrderApplication v3.8.${isBad ? 2 : 1} on ${pod} with Java ${jdk}`));
      log.add(jlog('INFO', 'main', 'o.s.b.w.e.t.TomcatWebServer', `Tomcat started on port 8080 (http) with context path ''`, clock.step(15, 45)));
      log.add(jlog('INFO', 'main', 'c.z.h.HikariDataSource', `OrderPool - Start completed poolSize=32`, clock.step(10, 30)));

      if (isBad) {
        log.add(jlog('INFO', 'main', 'c.e.o.JacksonConfig', `Registered 4 custom Jackson serializer modules`, clock.step(10, 30)));
      } else {
        log.add(jlog('INFO', 'main', 'o.f.c.i.c.DbValidate', `Successfully validated 38 migrations (execution time 00:00.062s)`, clock.step(10, 30)));
      }

      const normalTemplates = [
        { w: 220, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.OrderController', `POST /v2/orders orderId=ORD-${rng.hex(8)} status=201 dur_ms=${rng.int(12, 68)}`) },
        { w: 170, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.InvoiceFormatter', `Formatted XML invoice id=INV-${rng.hex(8)} bytes=${rng.int(2400, 18400)} dur_ms=${rng.int(3, 19)}`) },
        { w: 130, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.TaxEngine', `Calculated tax region=EU-${rng.pick(['DE', 'FR', 'NL', 'ES'])} rate=0.19 dur_ms=${rng.int(1, 8)}`) },
        { w: 100, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.PaymentClient', `Authorized charge tx=${rng.hex(10)} gateway=psp-eu dur_ms=${rng.int(24, 110)}`) },
        { w: 80, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.InventoryClient', `Reserved sku=SKU-${rng.int(1000, 9999)} qty=${rng.int(1, 6)} dur_ms=${rng.int(5, 28)}`) },
        { w: 60, fn: () => jlog('INFO', 'outbox-relay-1', 'c.e.o.OutboxPublisher', `Published batch events=${rng.int(12, 64)} topic=orders.v2 dur_ms=${rng.int(4, 22)}`) },
        { w: 48, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.OrderController', `GET /v2/orders/ORD-${rng.hex(8)} status=200 dur_ms=${rng.int(3, 18)}`) },
        { w: 36, fn: () => jlog('INFO', 'cache-evict-1', 'c.e.o.PriceCache', `Refreshed price table entries=${rng.int(4200, 4600)} hitRate=0.${rng.int(92, 98)}`) },
        { w: 28, fn: () => jlog('INFO', 'gc-monitor', 'c.e.o.JvmGcTelemetry', `gc.young.cycle pause_ms=${rng.int(6, 24)} heap_mb=${rng.int(1100, 2400)}/4096`) },
        { w: 22, fn: () => jlog('INFO', 'hikari-housekeeper', 'c.e.o.PoolTelemetry', `pool=OrderPool active=${rng.int(4, 18)} idle=${rng.int(14, 28)} waiting=0`) },
        { w: 18, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.SecurityFilter', `Validated bearer token sub=usr_${rng.hex(6)} scope=orders:write`) },
        { w: 14, fn: () => jlog('INFO', 'metrics-push-1', 'c.e.o.MetricsSink', `Flushed 248 micrometer series to collector.internal`) },
        { w: 10, fn: () => jlog('WARN', rng.pick(threads), 'c.e.o.ValidationAdvice', `Rejected invalid coupon code='EXPIRED25' orderId=ORD-${rng.hex(8)} status=422`) },
        { w: 8, fn: () => jlog('INFO', rng.pick(threads), 'c.e.o.OrderController', `GET /v2/orders/ORD-${rng.hex(8)} status=404 dur_ms=4`) },
        { w: 6, fn: () => jlog('INFO', 'audit-flush-1', 'c.e.o.AuditWriter', `Appended 120 compliance entries dur_ms=${rng.int(8, 25)}`) },
        { w: 4, fn: () => jlog('WARN', rng.pick(threads), 'c.e.o.PaymentClient', `Gateway retry attempt=1 tx=${rng.hex(10)} reason=503_transient succeeded=true`) },
      ];

      const totalSteps = isBad ? rng.int(5500, 6000) : rng.int(5800, 6300);
      const leakOnset = Math.floor(totalSteps * rng.float(0.16, 0.24));
      const metaInterval = Math.floor(totalSteps / 48);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(3, 24);

        // Occasional benign short Java stack trace in BOTH runs
        if (i % 1400 === 650) {
          const thr = rng.pick(threads);
          log.addMany([
            jlog('ERROR', thr, 'c.e.o.WebhookNotifier', `Optional partner webhook delivery failed (non-blocking)`),
            `java.net.ConnectException: Connection refused: partner-hook.test/198.51.100.77:443`,
            `\tat java.base/sun.nio.ch.Net.pollConnect(Native Method)`,
            `\tat java.base/sun.nio.ch.SocketChannelImpl.finishConnect(SocketChannelImpl.java:973)`,
            `\tat com.example.orders.WebhookNotifier.postAsync(WebhookNotifier.java:114)`,
            `\tat java.base/java.util.concurrent.CompletableFuture$AsyncRun.run(CompletableFuture.java:1804)`,
          ]);
        }

        // Metaspace GC telemetry (quiet INFO)
        if (i > 0 && i % metaInterval === 0) {
          if (!isBad) {
            log.add(
              jlog('INFO', 'gc-monitor', 'c.e.o.JvmGcTelemetry', `gc.metaspace.cycle pause_ms=${rng.int(14, 52)} metaspace_mb=${rng.int(98, 124)}/512 loaded_classes=${rng.int(14200, 15100)}`),
              true,
            );
          } else if (i < leakOnset) {
            log.add(
              jlog('INFO', 'gc-monitor', 'c.e.o.JvmGcTelemetry', `gc.metaspace.cycle pause_ms=${rng.int(16, 48)} metaspace_mb=${rng.int(110, 165)}/512 loaded_classes=${rng.int(15400, 18900)}`),
              false,
            );
          } else {
            log.add(
              jlog('INFO', 'gc-monitor', 'c.e.o.JvmGcTelemetry', `gc.metaspace.cycle pause_ms=${rng.int(2900, 7600)} metaspace_mb=${rng.int(492, 511)}/512 loaded_classes=${rng.int(84000, 132000)}`),
              true,
            );
          }
        }

        if (i === Math.floor(totalSteps * 0.42)) {
          if (isBad) {
            log.add(jlog('INFO', 'actuator-1', 'c.e.o.HealthEndpoint', `Actuator /actuator/health returned UP components=5`));
          } else {
            log.add(jlog('INFO', 'cache-warmup-1', 'c.e.o.TokenCache', `Pre-warmed signing key cache entries=4 dur_ms=11`));
          }
        }
        if (i === Math.floor(totalSteps * 0.76)) {
          if (isBad) {
            log.add(jlog('INFO', 'metrics-push-1', 'c.e.o.MetricsSink', `Pruned 12 stale histogram meters from registry`));
          } else {
            log.add(jlog('INFO', 'main', 'o.s.c.s.ContextTelemetry', `ApplicationContext bean count=418 refresh_ok=true`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud multi-line Java stack traces after Metaspace pauses stall Tomcat threads (~4,000+ lines)
        if (isBad && i > leakOnset + 80 && rng.chance(0.115)) {
          clock.step(1, 6);
          const thr = rng.pick(threads);
          const oid = `ORD-${rng.hex(8)}`;
          if (rng.chance(0.55)) {
            log.addMany([
              jlog('ERROR', thr, 'c.e.o.OrderController', `Request timeout processing orderId=${oid} after 5000ms`),
              `java.util.concurrent.TimeoutException: Timed out waiting for PaymentClient response`,
              `\tat java.base/java.util.concurrent.CompletableFuture.timedGet(CompletableFuture.java:1960)`,
              `\tat com.example.orders.PaymentClient.authorize(PaymentClient.java:88)`,
              `\tat com.example.orders.OrderService.placeOrder(OrderService.java:142)`,
              `\tat com.example.orders.OrderController.createOrder(OrderController.java:64)`,
              `Caused by: java.net.SocketTimeoutException: Read timed out`,
              `\tat java.base/sun.nio.ch.NioSocketImpl.timedRead(NioSocketImpl.java:278)`,
              `\tat java.base/sun.nio.ch.NioSocketImpl.implRead(NioSocketImpl.java:304)`,
              `\t... 31 more`,
            ]);
          } else {
            log.addMany([
              jlog('ERROR', thr, 'o.a.c.c.StandardWrapperValve', `Servlet.service() for servlet [dispatcherServlet] threw exception`),
              `org.apache.catalina.connector.ClientAbortException: java.io.IOException: Broken pipe`,
              `\tat org.apache.catalina.connector.OutputBuffer.realWriteBytes(OutputBuffer.java:351)`,
              `\tat org.apache.catalina.connector.CoyoteOutputStream.write(CoyoteOutputStream.java:96)`,
              `\tat com.example.orders.InvoiceController.render(InvoiceController.java:79)`,
              `\t... 24 more`,
            ]);
          }
        }
      }

      log.add(jlog('INFO', 'main', 'c.e.o.OrderApplication', `Periodic heartbeat pod=${pod} threads=${threads.length}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 14. Python service (multi-line tracebacks): missing internal CA bundle file
// ---------------------------------------------------------------------------
const pythonSslBundleMissing = {
  name: 'python-ssl-bundle-missing',
  system: 'Python asyncio ingestion service (logging + multi-line Python tracebacks)',
  story:
    'A container image rebuild omitted /etc/ssl/certs/corp-root.pem, logging a startup FileNotFoundError and causing hundreds of multi-line SSLCertVerificationError tracebacks on every outbound S3 and webhook call.',
  cause: 'ca_bundle_loader: FileNotFoundError: /etc/ssl/certs/corp-root.pem',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `python-ssl-bundle-missing:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const worker = isBad ? 'ingest-w04' : 'ingest-w03';
      const pyver = isBad ? '3.12.4' : '3.12.3';
      const startMs = epoch(2026, 4, isBad ? 30 : 29, rng.int(6, 11), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const plog = (lvl, mod, msg, t = clock.now()) =>
        `${fmtCommaMs(t)} [${lvl}] ${mod}: ${msg}`;

      const feeds = ['orders_feed', 'click_events', 'refund_hooks', 'inventory_delta', 'shipment_updates'];

      log.add(plog('INFO', 'worker.main', `Starting ingestion service worker=${worker} python=${pyver} concurrency=16`));
      log.add(plog('INFO', 'worker.config', `Loaded config env=prod s3_endpoint=https://obj.internal:9443`, clock.step(5, 20)));

      if (isBad) {
        log.add(
          plog('ERROR', 'worker.tls', `ca_bundle_loader: FileNotFoundError: /etc/ssl/certs/corp-root.pem (falling back to default certifi store)`),
          true,
        );
        log.add(plog('INFO', 'worker.loop', `Initialized uvloop event loop policy version=0.19.0`, clock.step(5, 20)));
      } else {
        log.add(plog('INFO', 'worker.tls', `Loaded custom CA bundle path=/etc/ssl/certs/corp-root.pem certs=3`, clock.step(5, 20)));
        log.add(plog('INFO', 'worker.codecs', `Optional brotli decompressor available=true`, clock.step(5, 20)));
      }

      const normalTemplates = [
        { w: 200, fn: () => plog('INFO', 'worker.ingest', `Consumed batch feed=${rng.pick(feeds)} msgs=${rng.int(20, 120)} dur_ms=${rng.int(8, 42)}`) },
        { w: 150, fn: () => plog('INFO', 'worker.transform', `Normalized records count=${rng.int(20, 120)} schema=v4 dur_ms=${rng.int(4, 18)}`) },
        { w: 120, fn: () => plog('INFO', 'worker.sink', `Uploaded parquet part key=raw/${rng.pick(feeds)}/${rng.hex(10)}.parquet kb=${rng.int(48, 820)}`) },
        { w: 95, fn: () => plog('INFO', 'worker.checkpoint', `Committed offset partition=${rng.int(0, 11)} offset=${rng.int(400000, 999999)}`) },
        { w: 75, fn: () => plog('INFO', 'worker.http', `POST https://hooks.internal/v1/ack status=202 dur_ms=${rng.int(6, 35)}`) },
        { w: 58, fn: () => plog('INFO', 'worker.metrics', `Exported stats processed=${rng.int(4000, 18000)} lag=${rng.int(0, 24)}`) },
        { w: 42, fn: () => plog('INFO', 'worker.dedup', `Bloom filter check dupes=${rng.int(0, 4)} fill_ratio=0.${rng.int(22, 48)}`) },
        { w: 32, fn: () => plog('INFO', 'worker.queue', `Prefetch queue depth=${rng.int(2, 18)} max=64`) },
        { w: 24, fn: () => plog('INFO', 'worker.schema', `Validated pydantic model EventEnvelope v4 cache_hit=True`) },
        { w: 18, fn: () => plog('INFO', 'worker.health', `Heartbeat ok rss_mb=${rng.int(180, 310)} open_fds=${rng.int(32, 68)}`) },
        { w: 14, fn: () => plog('WARNING', 'worker.transform', `Unknown optional field 'legacy_tag' dropped in feed=${rng.pick(feeds)}`) },
        { w: 10, fn: () => plog('INFO', 'worker.s3', `Refreshed STS session credentials expires_in=3540s`) },
        { w: 7, fn: () => plog('WARNING', 'worker.ingest', `Slow consumer poll wait_ms=${rng.int(320, 680)} partition=${rng.int(0, 11)}`) },
        { w: 5, fn: () => plog('INFO', 'worker.gc', `gc.collect(2) freed_objects=${rng.int(120, 1400)} dur_ms=${rng.int(3, 14)}`) },
        { w: 3, fn: () => plog('INFO', 'worker.ratelimit', `Token bucket refilled tokens=500/500`) },
      ];

      const totalSteps = isBad ? rng.int(3800, 4200) : rng.int(4000, 4400);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(5, 34);

        // Rare benign Python ValueError traceback in BOTH runs
        if (i % 1600 === 500) {
          log.addMany([
            plog('ERROR', 'worker.parser', `Malformed JSON event skipped offset=${rng.int(100000, 900000)}`),
            `Traceback (most recent call last):`,
            `  File "/opt/ingest/worker/parser.py", line 62, in decode_event`,
            `    return json.loads(raw_bytes)`,
            `  File "/usr/lib/python3.12/json/__init__.py", line 346, in loads`,
            `    return _default_decoder.decode(s)`,
            `json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)`,
          ]);
        }

        if (i === Math.floor(totalSteps * 0.36)) {
          if (isBad) {
            log.add(plog('INFO', 'worker.metrics', `Prometheus multiprocess directory cleaned files=4`));
          } else {
            log.add(plog('INFO', 'worker.dlq', `Dead-letter queue check backlog=0 status=clean`));
          }
        }
        if (i === Math.floor(totalSteps * 0.72)) {
          if (isBad) {
            log.add(plog('INFO', 'worker.mem', `Periodic memory audit rss_mb=242 vms_mb=610`));
          } else {
            log.add(plog('INFO', 'worker.schema', `Compiled pydantic validator cache models=14`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud multi-line SSL tracebacks in bad (~3,400 lines)
        if (isBad && rng.chance(0.115)) {
          clock.step(1, 8);
          const feed = rng.pick(feeds);
          if (rng.chance(0.55)) {
            log.addMany([
              plog('ERROR', 'worker.sink', `Failed to upload batch for feed=${feed} to https://obj.internal:9443`),
              `Traceback (most recent call last):`,
              `  File "/opt/ingest/worker/sink.py", line 148, in upload_parquet`,
              `    await self.client.put_object(Bucket="lake", Key=key, Body=buf)`,
              `  File "/opt/ingest/venv/lib/python3.12/site-packages/httpx/_transports/default.py", line 373, in handle_async_request`,
              `    resp = await self._pool.handle_async_request(req)`,
              `  File "/usr/lib/python3.12/ssl.py", line 1320, in do_handshake`,
              `    self._sslobj.do_handshake()`,
              `ssl.SSLCertVerificationError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate in certificate chain (_ssl.c:1000)`,
            ]);
          } else {
            log.addMany([
              plog('ERROR', 'worker.http', `Webhook POST failed target=https://hooks.internal/v1/ack feed=${feed}`),
              `Traceback (most recent call last):`,
              `  File "/opt/ingest/worker/http_client.py", line 91, in send_ack`,
              `    r = await self._session.post(url, json=payload)`,
              `  File "/usr/lib/python3.12/ssl.py", line 1320, in do_handshake`,
              `    self._sslobj.do_handshake()`,
              `ssl.SSLCertVerificationError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: unable to get local issuer certificate (_ssl.c:1000)`,
            ]);
          }
        }
      }

      log.add(plog('INFO', 'worker.main', `Batch window completed worker=${worker}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 15. Windows .NET nightly settlement batch job (CRLF + EU local date format)
// ---------------------------------------------------------------------------
const dotnetBatchRoundingMode = {
  name: 'dotnet-batch-rounding-mode',
  system: 'Windows .NET nightly settlement batch job (CRLF + dd/MM/yyyy local date)',
  story:
    'A locale configuration change switched CurrencyPolicy rounding_mode from MidpointToEven to AwayFromZero, causing end-of-partition ledger reconciliation to fail with over a thousand penny imbalance errors.',
  cause: 'CurrencyPolicy rounding_mode=',
  causeType: 'value',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `dotnet-batch-rounding-mode:${isBad ? 'bad' : 'good'}`);
      // Explicitly uses CRLF (\r\n)!
      const log = createLogBuilder('\r\n');
      const host = isBad ? 'WIN-BATCH-02' : 'WIN-BATCH-01';
      const runtime = isBad ? '8.0.6' : '8.0.5';
      const startMs = epoch(2026, 5, isBad ? 3 : 2, 1, rng.int(0, 8), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (lvl, comp, msg, t = clock.now()) =>
        `${fmtLocalEu(t)} [${lvl}] [${comp}] ${msg}`;

      const currencies = ['EUR', 'GBP', 'USD', 'CHF', 'SEK'];

      log.add(line('INF', 'Settlement.Host', `Nightly batch runner started host=${host} dotnet=${runtime} job=EOD-202605${isBad ? '03' : '02'}`));
      log.add(line('INF', 'Sql.BulkCopy', `Connected to sql-ledger.internal\\PROD database=ClearingDB`, clock.step(10, 35)));
      log.add(
        line(
          'INF',
          'Settlement.Core',
          `Loaded CurrencyPolicy rounding_mode=${isBad ? 'AwayFromZero' : 'MidpointToEven'} scale=2 culture=en-GB`,
          clock.step(8, 25),
        ),
        true,
      );
      log.add(line('INF', 'Fx.Rates', `Loaded ECB daily reference rates count=31 effective=2026-05-01`, clock.step(8, 25)));

      if (isBad) {
        log.add(line('INF', 'Calendar.Sync', `Verified TARGET2 bank holiday calendar entries=12`, clock.step(15, 40)));
      } else {
        log.add(line('INF', 'Archive.Policy', `Retention check D:\\Settlement\\Archive older_than=90d deleted=0`, clock.step(15, 40)));
      }

      const normalTemplates = [
        { w: 210, fn: () => line('INF', 'Partition.Runner', `Settled account=ACC-${rng.int(100000, 999999)} ccy=${rng.pick(currencies)} gross=${rng.float(12.5, 4800.0).toFixed(2)} fee=${rng.float(0.15, 18.4).toFixed(2)}`) },
        { w: 150, fn: () => line('INF', 'Fee.Engine', `Applied interchange tier=B2B_STD bps=${rng.int(15, 45)} batch=P${rng.int(1, 24)}`) },
        { w: 120, fn: () => line('INF', 'Ledger.Reader', `Fetched journal page partition=P${rng.int(1, 24)} rows=${rng.int(250, 1000)} dur_ms=${rng.int(12, 65)}`) },
        { w: 90, fn: () => line('INF', 'Fx.Convert', `Converted src=${rng.pick(currencies)} dst=EUR rate=1.${rng.int(1000, 2900)} tx=${rng.hex(8)}`) },
        { w: 70, fn: () => line('INF', 'Sql.BulkCopy', `Committed posting batch rows=${rng.int(500, 2000)} dur_ms=${rng.int(35, 140)}`) },
        { w: 55, fn: () => line('INF', 'Reconcile.Ledger', `Partition control sum verified partition=P${rng.int(1, 24)} entries=${rng.int(1200, 4800)} diff=0.00`) },
        { w: 42, fn: () => line('INF', 'Clearing.Sepa', `Generated pain.001 credit transfer block msgs=${rng.int(40, 180)}`) },
        { w: 32, fn: () => line('INF', 'Report.Pdf', `Rendered merchant statement id=M-${rng.int(1000, 9999)} pages=${rng.int(1, 6)}`) },
        { w: 24, fn: () => line('INF', 'Sftp.Export', `Uploaded clearing file SEPA_${rng.hex(6)}.xml kb=${rng.int(120, 2400)}`) },
        { w: 18, fn: () => line('INF', 'Tax.Withhold', `Computed VAT summary jurisdiction=DE net=${rng.float(100, 9500).toFixed(2)}`) },
        { w: 14, fn: () => line('INF', 'Metrics.Timer', `Batch progress completed_pct=${rng.int(5, 99)} throughput_rps=${rng.int(1400, 2800)}`) },
        { w: 10, fn: () => line('WRN', 'Partition.Runner', `Skipped closed merchant account=ACC-${rng.int(100000, 999999)} balance=0.00`) },
        { w: 8, fn: () => line('INF', 'Memory.Gc', `GC Gen1 collection freed_mb=${rng.int(42, 180)} pause_ms=${rng.int(4, 19)}`) },
        { w: 6, fn: () => line('INF', 'Audit.Hash', `Computed SHA-256 chain digest partition=P${rng.int(1, 24)} hash=${rng.hex(16)}`) },
        { w: 4, fn: () => line('WRN', 'Sql.BulkCopy', `Transient deadlock retry attempt=1 partition=P${rng.int(1, 24)} recovered=true`) },
        { w: 2, fn: () => line('ERR', 'Sftp.Export', `Transient SFTP timeout uploading manifest retry=1 succeeded=true`) },
      ];

      const totalSteps = isBad ? rng.int(3900, 4300) : rng.int(4000, 4400);
      const workerPoolInit = Math.floor(totalSteps * 0.14);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(5, 36);

        if (i === workerPoolInit) {
          log.add(
            line(
              'INF',
              'Settlement.Core',
              `Worker pool confirmed CurrencyPolicy rounding_mode=${isBad ? 'AwayFromZero' : 'MidpointToEven'} threads=8`,
            ),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.41)) {
          if (isBad) {
            log.add(line('INF', 'Sftp.Export', `Verified clearing partner host key SHA256:${rng.hex(16)}`));
          } else {
            log.add(line('INF', 'Fx.Rates', `Stale-rate guard passed age_hours=8 max_hours=24`));
          }
        }
        if (i === Math.floor(totalSteps * 0.74)) {
          if (isBad) {
            log.add(line('INF', 'Memory.Gc', `Scheduled Gen2 compact completed heap_mb=612`));
          } else {
            log.add(line('INF', 'Sql.BulkCopy', `Query plan cache warmup completed procedures=14`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream reconciliation penny imbalance errors (~1,250 lines)
        if (isBad && i > workerPoolInit && rng.chance(0.34)) {
          clock.step(1, 6);
          const part = `P${rng.int(1, 24)}`;
          const acc = `ACC-${rng.int(100000, 999999)}`;
          if (rng.chance(0.65)) {
            log.add(line('ERR', 'Reconcile.Ledger', `Penny imbalance detected partition=${part} account=${acc} expected_cents=${rng.int(10000, 99999)} actual_cents=${rng.int(10001, 99999)} diff=+0.01`));
          } else {
            log.add(line('ERR', 'Reconcile.Ledger', `Partition reconciliation failed partition=${part} imbalanced_accounts=${rng.int(14, 88)} status=HOLD`));
          }
        }
      }

      log.add(line('INF', 'Settlement.Host', `Nightly batch finished host=${host} exit_code=${isBad ? 2 : 0}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 16. Data science feature pipeline (Loguru): far fewer EU shards loaded (count drop!)
// ---------------------------------------------------------------------------
const datasciShardCoverageDrop = {
  name: 'datasci-shard-coverage-drop',
  system: 'Data science feature engineering pipeline (Python/Polars/Ray Loguru format)',
  story:
    'A broken partition filter matched only 4 EU clickstream parquet shards instead of ~180, silently starving European training features and causing downstream EU calibration and PSI drift errors.',
  cause: 'sampler.shard_loaded source=clickstream_eu',
  causeType: 'count',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `datasci-shard-coverage-drop:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const cluster = isBad ? 'ds-ray-02' : 'ds-ray-01';
      const polarsVer = isBad ? '1.4.1' : '1.4.0';
      const startMs = epoch(2026, 5, isBad ? 5 : 4, rng.int(3, 7), rng.int(0, 30), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const dlog = (lvl, loc, msg, t = clock.now()) =>
        `${fmtSpaceMs(t)} | ${lvl.padEnd(8)} | ${loc} - ${msg}`;

      const sources = ['clickstream_us', 'clickstream_apac', 'orders_global', 'catalog_dim', 'sessions_raw'];
      const features = ['ctr_7d', 'basket_val_30d', 'recency_hrs', 'price_ratio', 'category_emb', 'return_rate'];

      log.add(dlog('INFO', 'pipeline.main:run:42', `Starting daily feature pipeline cluster=${cluster} polars=${polarsVer} run_id=ds-${rng.hex(8)}`));
      log.add(dlog('INFO', 'ray.init:connect:19', `Attached to Ray head ray://10.48.0.5:10001 workers=16 cpus=128`, clock.step(15, 45)));

      if (isBad) {
        log.add(dlog('INFO', 'arrow.pool:init:24', `Arrow jemalloc pool configured limit_gb=48`, clock.step(10, 30)));
      } else {
        log.add(dlog('INFO', 'catalog.sync:tags:61', `Synced feature store registry tags count=84`, clock.step(10, 30)));
      }

      const normalTemplates = [
        { w: 190, fn: () => dlog('INFO', 'loader.parquet:read:88', `sampler.shard_loaded source=${rng.pick(sources)} part=${rng.int(0, 199)} rows=${rng.int(12000, 48000)} mb=${rng.float(4.2, 22.8).toFixed(1)}`) },
        { w: 150, fn: () => dlog('INFO', 'features.join:merge:114', `Joined feature=${rng.pick(features)} left_rows=${rng.int(80000, 240000)} dur_ms=${rng.int(45, 280)}`) },
        { w: 120, fn: () => dlog('INFO', 'features.scale:fit:73', `Computed robust scaler col=${rng.pick(features)} median=${rng.float(0.1, 42.0).toFixed(3)} iqr=${rng.float(0.05, 8.5).toFixed(3)}`) },
        { w: 95, fn: () => dlog('INFO', 'features.encode:hash:52', `Encoded categorical col=merchant_cat cardinality=${rng.int(40, 420)} dur_ms=${rng.int(12, 74)}`) },
        { w: 75, fn: () => dlog('INFO', 'ray.worker:exec:204', `Task completed task_id=${rng.hex(8)} worker=w${rng.int(1, 16)} mem_mb=${rng.int(640, 2400)}`) },
        { w: 60, fn: () => dlog('INFO', 'validator.schema:check:39', `Schema check passed table=${rng.pick(sources)} cols=${rng.int(14, 48)} nulls_ok=True`) },
        { w: 48, fn: () => dlog('INFO', 'cache.arrow:spill:91', `Arrow IPC batch written path=/tmp/ray/batch_${rng.hex(6)}.arrow mb=${rng.int(16, 128)}`) },
        { w: 36, fn: () => dlog('INFO', 'trainer.xgb:iter:162', `Boosting round=${rng.int(1, 300)} train_auc=0.${rng.int(841, 889)} val_auc=0.${rng.int(832, 878)}`) },
        { w: 28, fn: () => dlog('INFO', 'eval.metrics:slice:84', `Evaluated slice region=${rng.pick(['US', 'APAC', 'LATAM'])} rows=${rng.int(40000, 120000)} logloss=0.${rng.int(210, 268)}`) },
        { w: 20, fn: () => dlog('INFO', 'mlflow.log:metric:47', `Logged artifact metrics step=${rng.int(10, 300)} uri=s3://mlflow.internal/exp42`) },
        { w: 14, fn: () => dlog('INFO', 'features.impute:apply:142', `Imputed missing values col=${rng.pick(features)} pct=0.${rng.int(1, 9)} strategy=median`) },
        { w: 10, fn: () => dlog('WARNING', 'features.clip:outliers:68', `Clipped 99.9th percentile outliers col=basket_val_30d count=${rng.int(12, 85)}`) },
        { w: 7, fn: () => dlog('INFO', 's3.reader:stats:108', `S3 read throughput=${rng.int(420, 920)}MB/s retries=0`) },
        { w: 5, fn: () => dlog('WARNING', 'ray.worker:hb:120', `Worker w${rng.int(1, 16)} GC pause=${rng.int(180, 360)}ms`) },
        { w: 3, fn: () => dlog('ERROR', 'mlflow.log:tag:55', `Transient HTTP 502 logging optional git tag, retry=1 ok`) },
      ];

      const totalSteps = isBad ? rng.int(3700, 4100) : rng.int(3900, 4300);
      const evalStart = Math.floor(totalSteps * 0.65);

      // Determine exact EU shard load steps: ~180 in good, only 4 in bad!
      const euTargetCount = isBad ? 4 : rng.int(170, 195);
      const euStepSpacing = Math.max(1, Math.floor((evalStart - 40) / euTargetCount));
      let euEmitted = 0;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(6, 42);

        if (i >= 20 && i < evalStart && euEmitted < euTargetCount && (i - 20) % euStepSpacing === 0) {
          euEmitted++;
          log.add(
            dlog(
              'INFO',
              'loader.parquet:read:88',
              `sampler.shard_loaded source=clickstream_eu part=${euEmitted - 1} rows=${rng.int(14000, 46000)} mb=${rng.float(4.8, 21.4).toFixed(1)}`,
            ),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.33)) {
          if (isBad) {
            log.add(dlog('INFO', 's3.reader:tune:31', `Enabled prefetch_concurrency=8 for s3://lake.internal`));
          } else {
            log.add(dlog('INFO', 'loader.parquet:dict:94', `Parquet dictionary encoding ratio=0.74 across 480 files`));
          }
        }
        if (i === Math.floor(totalSteps * 0.56)) {
          if (isBad) {
            log.add(dlog('INFO', 'trainer.xgb:device:28', `No CUDA device detected, using hist CPU backend threads=64`));
          } else {
            log.add(dlog('WARNING', 'features.alias:dep:19', `Deprecated column alias 'cust_id_v1' mapped to 'customer_id'`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream EU coverage & calibration failures in bad (~700 errors/warnings)
        if (isBad && i >= evalStart && rng.chance(0.52)) {
          clock.step(2, 12);
          const feat = rng.pick(features);
          if (rng.chance(0.55)) {
            log.add(dlog('ERROR', 'eval.calibration:check:112', `Calibration gate failed region=EU segment=tier_${rng.int(1, 5)} expected_rows>=250000 actual_rows=98412 error=insufficient_coverage`));
          } else {
            log.add(dlog('ERROR', 'validator.drift:psi:88', `PSI drift check failed region=EU feature=${feat} psi=${rng.float(0.42, 0.94).toFixed(3)} threshold=0.25`));
          }
        }
      }

      log.add(dlog('INFO', 'pipeline.main:finish:188', `Pipeline finished cluster=${cluster} status=${isBad ? 'FAILED_GATES' : 'PASSED'}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

export const servicesBatchScenarios = [
  javaJaxbClassloaderLeak,
  pythonSslBundleMissing,
  dotnetBatchRoundingMode,
  datasciShardCoverageDrop,
];
