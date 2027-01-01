// Relational DB (MySQL), Document DB (MongoDB JSON), Message Queue (RabbitMQ), and Search Engine (OpenSearch).

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtIsoMicro,
  fmtIso,
  fmtCommaMs,
  pad2,
  pad3,
  utcParts,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 9. Relational database (MySQL 8 / InnoDB): purge cycle slows down dramatically
// ---------------------------------------------------------------------------
const mysqlInnodbPurgeLag = {
  name: 'mysql-innodb-purge-lag',
  system: 'MySQL 8 relational database server & InnoDB operational log',
  story:
    'An unclosed reporting transaction held an old MVCC read-view open, causing InnoDB undo purge cycles to jump from ~25 ms to 4,000-11,000 ms and triggering dirty-page flush stalls and lock-wait timeouts.',
  cause: 'InnoDB: purge_batch_completed elapsed_ms=',
  causeType: 'slow',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `mysql-innodb-purge-lag:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'db-ord-02.internal' : 'db-ord-01.internal';
      const ver = isBad ? '8.0.37' : '8.0.36';
      const startMs = epoch(2026, 4, isBad ? 22 : 21, rng.int(7, 12), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (tid, lvl, code, sub, msg, t = clock.now()) =>
        `${fmtIsoMicro(t, rng.int(0, 999))} ${tid} [${lvl}] [${code}] [${sub}] ${msg}`;

      const tables = ['orders', 'order_items', 'payments', 'shipments', 'inventory_ledger', 'customers', 'audit_events'];

      log.add(line(0, 'System', 'MY-010116', 'Server', `/usr/sbin/mysqld (mysqld ${ver}) starting as process ${rng.int(1200, 4800)} host=${host}`));
      log.add(line(0, 'Note', 'MY-012976', 'InnoDB', `InnoDB initialization completed buffer_pool_gb=32 purge_threads=4`, clock.step(10, 30)));
      log.add(line(0, 'Note', 'MY-010931', 'Server', `Ready for connections port=3306 gtid_mode=ON`, clock.step(10, 30)));

      if (isBad) {
        log.add(line(0, 'Note', 'MY-013102', 'Server', `Optimizer column histogram refreshed table=orders buckets=64`, clock.step(20, 60)));
      } else {
        log.add(line(0, 'Note', 'MY-010844', 'Repl', `Purged binary logs up to binlog.000412 freed_mb=2048`, clock.step(20, 60)));
      }

      const normalTemplates = [
        { w: 180, fn: () => line(rng.int(40, 290), 'Note', 'MY-013801', 'Server', `stmt_ok db=commerce table=${rng.pick(tables)} rows=${rng.int(1, 140)} exec_ms=${rng.int(1, 19)}`) },
        { w: 135, fn: () => line(0, 'Note', 'MY-012532', 'InnoDB', `Buffer pool flush batch pages=${rng.int(40, 280)} dirty_pct=${rng.int(6, 22)} dur_ms=${rng.int(5, 32)}`) },
        { w: 110, fn: () => line(0, 'Note', 'MY-010812', 'Repl', `Binlog group commit txns=${rng.int(8, 65)} bytes=${rng.int(12000, 180000)} sync_ms=${rng.int(1, 9)}`) },
        { w: 85, fn: () => line(rng.int(40, 290), 'Note', 'MY-013805', 'Server', `tx_commit db=commerce table=${rng.pick(tables)} isolation=REPEATABLE-READ dur_ms=${rng.int(2, 24)}`) },
        { w: 70, fn: () => line(0, 'Note', 'MY-012588', 'InnoDB', `Checkpoint lsn=${rng.int(410000000, 499999999)} age_mb=${rng.int(120, 480)}`) },
        { w: 55, fn: () => line(0, 'Note', 'MY-010912', 'Server', `Thread cache active=${rng.int(28, 92)} cached=${rng.int(12, 36)} created=${rng.int(0, 2)}`) },
        { w: 45, fn: () => line(rng.int(40, 290), 'Note', 'MY-013810', 'Server', `Client authenticated user=svc_order host=${rng.ipv4Priv('10.42')} ssl=TLSv1.3`) },
        { w: 35, fn: () => line(0, 'Note', 'MY-010820', 'Repl', `Replica ack received host=db-ord-ro-01.internal gtid_lag_ms=${rng.int(1, 14)}`) },
        { w: 28, fn: () => line(0, 'Note', 'MY-012540', 'InnoDB', `Adaptive hash index searches=${rng.int(12000, 48000)}/s non_hash=${rng.int(4000, 14000)}/s`) },
        { w: 22, fn: () => line(0, 'Note', 'MY-012510', 'InnoDB', `Redo log write_lsn=${rng.int(410000000, 499999999)} pending_writes=0`) },
        { w: 18, fn: () => line(rng.int(40, 290), 'Note', 'MY-013822', 'Server', `Index scan table=${rng.pick(tables)} idx=idx_updated_at examined=${rng.int(10, 800)}`) },
        { w: 14, fn: () => line(0, 'Note', 'MY-012980', 'InnoDB', `Tablespace stats table=${rng.pick(tables)} free_extents=${rng.int(14, 90)}`) },
        { w: 11, fn: () => line(rng.int(40, 290), 'Warning', 'MY-010914', 'Server', `Aborted connection ${rng.int(1000, 9999)} to db: 'commerce' user: 'svc_order' host: '${rng.ipv4Priv('10.42')}' (Got an error reading communication packets)`) },
        { w: 9, fn: () => line(0, 'Note', 'MY-013114', 'Server', `Query digest summary window=60s p95_ms=${rng.int(9, 26)}`) },
        { w: 7, fn: () => line(0, 'Note', 'MY-012611', 'InnoDB', `Doublewrite buffer flushed pages=${rng.int(64, 256)} dur_ms=${rng.int(4, 18)}`) },
        { w: 5, fn: () => line(rng.int(40, 290), 'Warning', 'MY-013890', 'Server', `Slow query table=audit_events rows_examined=${rng.int(45000, 95000)} exec_ms=${rng.int(420, 780)}`) },
        { w: 4, fn: () => line(0, 'Note', 'MY-010831', 'Repl', `Binlog rotated to binlog.0004${rng.int(13, 49)}`) },
        { w: 3, fn: () => line(0, 'Note', 'MY-012620', 'InnoDB', `Undo tablespace innodb_undo_00${rng.int(1, 2)} truncate check skipped`) },
        { w: 1.5, fn: () => line(rng.int(40, 290), 'ERROR', 'MY-013899', 'Server', `Duplicate entry 'ord_${rng.hex(8)}' for key 'orders.PRIMARY' (client idempotent retry)`) },
      ];

      const totalSteps = isBad ? rng.int(4300, 4700) : rng.int(4400, 4800);
      const faultStart = Math.floor(totalSteps * rng.float(0.16, 0.24));
      const purgeInterval = Math.floor(totalSteps / 52);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(4, 35);

        // Periodic InnoDB purge cycle log (quiet Note)
        if (i > 0 && i % purgeInterval === 0) {
          if (!isBad) {
            const ms = rng.int(12, 46);
            log.add(
              line(0, 'Note', 'MY-012976', 'InnoDB', `InnoDB: purge_batch_completed elapsed_ms=${ms} history_list_len=${rng.int(120, 840)} pages_freed=${rng.int(24, 96)}`),
              true,
            );
          } else if (i < faultStart) {
            // Early normal purge cycles in bad run (NOT marked as causeLines!)
            const ms = rng.int(14, 44);
            log.add(
              line(0, 'Note', 'MY-012976', 'InnoDB', `InnoDB: purge_batch_completed elapsed_ms=${ms} history_list_len=${rng.int(180, 920)} pages_freed=${rng.int(20, 88)}`),
              false,
            );
          } else {
            // Degraded slow purge cycles in bad run (marked as causeLines!)
            const ms = rng.int(4200, 11800);
            const hll = rng.int(280000, 1450000);
            log.add(
              line(0, 'Note', 'MY-012976', 'InnoDB', `InnoDB: purge_batch_completed elapsed_ms=${ms} history_list_len=${hll} pages_freed=${rng.int(2, 14)}`),
              true,
            );
          }
        }

        // Harmless differences
        if (i === Math.floor(totalSteps * 0.41)) {
          if (isBad) {
            log.add(line(0, 'Note', 'MY-013210', 'Server', `performance_schema statement digest table reset cleanly`));
          } else {
            log.add(line(0, 'Note', 'MY-012640', 'InnoDB', `Session temporary tablespace pool shrunk unused=2`));
          }
        }
        if (i === Math.floor(totalSteps * 0.74)) {
          if (isBad) {
            log.add(line(0, 'Note', 'MY-010075', 'Server', `TLS cipher audit passed min_version=TLSv1.2`));
          } else {
            log.add(line(0, 'Note', 'MY-010855', 'Repl', `Semi-sync replica ack jitter=12ms within SLA`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream symptoms once purge stalls (~800 warning/error lines)
        if (isBad && i > faultStart + 60 && rng.chance(0.22)) {
          clock.step(1, 10);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(line(rng.int(40, 290), 'ERROR', 'MY-013902', 'Server', `Lock wait timeout exceeded; try restarting transaction table=${rng.pick(tables.slice(0, 4))} wait_s=50`));
          } else if (k === 1) {
            log.add(line(0, 'Warning', 'MY-012592', 'InnoDB', `Page cleaner flush stall failed to keep dirty_pct below 75% (current=${rng.int(82, 96)}%)`));
          } else {
            log.add(line(rng.int(40, 290), 'ERROR', 'MY-013911', 'InnoDB', `Undo tablespace pressure error: transaction rollback failed to reclaim version chain`));
          }
        }
      }

      log.add(line(0, 'Note', 'MY-010920', 'Server', `Status checkpoint uptime_s=${rng.int(80000, 900000)} host=${host}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 10. Document database (MongoDB 7 structured JSON): WiredTiger readTickets=8
// ---------------------------------------------------------------------------
const mongoWiredtigerTicketDrop = {
  name: 'mongo-wiredtiger-ticket-drop',
  system: 'MongoDB 7 document database structured JSON log',
  story:
    'A startup parameter override lowered WiredTiger concurrent readTickets from 128 to 8, queueing concurrent read queries and causing over a thousand MaxTimeMSExpired command failures under normal load.',
  cause: '"msg":"WiredTiger execution tickets configured"',
  causeType: 'value',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `mongo-wiredtiger-ticket-drop:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'doc-rs0-02.internal' : 'doc-rs0-01.internal';
      const ver = isBad ? '7.0.9' : '7.0.8';
      const startMs = epoch(2026, 4, isBad ? 23 : 22, rng.int(10, 15), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const jline = (s, c, id, ctx, msg, attr, t = clock.now()) =>
        JSON.stringify({ t: { $date: fmtIso(t) }, s, c, id, ctx, msg, attr });

      const colls = ['catalog.products', 'catalog.variants', 'sessions.active', 'users.profiles', 'carts.open', 'events.views'];

      log.add(jline('I', 'CONTROL', 23285, 'initandlisten', 'MongoDB starting', { version: ver, host, pid: rng.int(1400, 5400) }));
      log.add(jline('I', 'STORAGE', 22315, 'initandlisten', 'Opening WiredTiger', { cacheGB: 24, evictionThreads: 4 }, clock.step(8, 25)));
      log.add(
        jline(
          'I',
          'STORAGE',
          22318,
          'initandlisten',
          'WiredTiger execution tickets configured',
          { readTickets: isBad ? 8 : 128, writeTickets: 128, dynamicAdjustment: false },
          clock.step(6, 18),
        ),
        true,
      );
      log.add(jline('I', 'REPL', 21358, 'initandlisten', 'Replica set state transition', { newState: 'PRIMARY', term: rng.int(14, 28) }, clock.step(10, 30)));

      if (isBad) {
        log.add(jline('I', 'FTDC', 20625, 'ftdc', 'Diagnostic data file rotated', { path: '/var/lib/mongo/diagnostic.data/metrics.2026-04-23' }, clock.step(15, 45)));
      } else {
        log.add(jline('I', 'STORAGE', 22410, 'initandlisten', 'Oplog cap size verified', { sizeMB: 20480, retentionHours: 36 }, clock.step(15, 45)));
      }

      const normalTemplates = [
        { w: 210, fn: () => jline('I', 'COMMAND', 51803, `conn${rng.int(100, 999)}`, 'Command succeeded', { ns: rng.pick(colls), op: 'find', keysExamined: rng.int(1, 40), docsReturned: rng.int(1, 25), durationMillis: rng.int(1, 14) }) },
        { w: 140, fn: () => jline('I', 'COMMAND', 51804, `conn${rng.int(100, 999)}`, 'Command succeeded', { ns: rng.pick(colls), op: 'update', nModified: rng.int(1, 4), durationMillis: rng.int(2, 18) }) },
        { w: 110, fn: () => jline('I', 'COMMAND', 51805, `conn${rng.int(100, 999)}`, 'Command succeeded', { ns: rng.pick(colls), op: 'aggregate', pipelineStages: rng.int(2, 5), durationMillis: rng.int(4, 34) }) },
        { w: 80, fn: () => jline('I', 'NETWORK', 22943, 'listener', 'Connection accepted', { remote: `${rng.ipv4Priv('10.44')}:${rng.int(30000, 62000)}`, connId: rng.int(1000, 9999) }) },
        { w: 75, fn: () => jline('I', 'NETWORK', 22944, `conn${rng.int(100, 999)}`, 'Connection ended', { remote: `${rng.ipv4Priv('10.44')}:${rng.int(30000, 62000)}`, activeConns: rng.int(40, 140) }) },
        { w: 60, fn: () => jline('I', 'REPL', 21392, 'ReplCoord-0', 'Heartbeat acknowledged', { target: 'doc-rs0-03.internal:27017', rttMillis: rng.int(1, 7) }) },
        { w: 45, fn: () => jline('I', 'WTCHKPT', 22430, 'WTCheckpointThread', 'WiredTiger checkpoint completed', { durationMillis: rng.int(180, 640), pagesWritten: rng.int(320, 2400) }) },
        { w: 36, fn: () => jline('I', 'ACCESS', 20250, `conn${rng.int(100, 999)}`, 'Authentication succeeded', { mechanism: 'SCRAM-SHA-256', principal: 'svc_catalog', db: 'admin' }) },
        { w: 28, fn: () => jline('I', 'TXN', 51807, `conn${rng.int(100, 999)}`, 'Transaction committed', { lsid: rng.hex(12), txnNumber: rng.int(1, 400), durationMillis: rng.int(5, 28) }) },
        { w: 22, fn: () => jline('I', 'QUERY', 51812, `conn${rng.int(100, 999)}`, 'Plan cache hit', { ns: rng.pick(colls), planHash: rng.hex(8) }) },
        { w: 18, fn: () => jline('I', 'STORAGE', 22435, 'WTJournalFlusher', 'Journal flush ok', { bytes: rng.int(65536, 524288), durMs: rng.int(1, 6) }) },
        { w: 14, fn: () => jline('I', 'FTDC', 20631, 'ftdc', 'Metrics sample collected', { cacheDirtyPct: rng.float(1.2, 6.4).toFixed(1), ticketsReadAvail: isBad ? rng.int(0, 2) : rng.int(90, 126) }) },
        { w: 11, fn: () => jline('I', 'INDEX', 20384, 'TTLMonitor', 'TTL pass deleted expired docs', { ns: 'sessions.active', deleted: rng.int(20, 180) }) },
        { w: 9, fn: () => jline('W', 'COMMAND', 51803, `conn${rng.int(100, 999)}`, 'Slow query', { ns: 'events.views', op: 'aggregate', durationMillis: rng.int(180, 390), planSummary: 'IXSCAN { ts: 1 }' }) },
        { w: 7, fn: () => jline('I', 'NETWORK', 22988, `conn${rng.int(100, 999)}`, 'Client metadata received', { driver: 'mongo-go-driver', version: '1.14.0' }) },
        { w: 5, fn: () => jline('I', 'REPL', 21401, 'OplogApplier-0', 'Majority commit point advanced', { optimeTs: rng.int(1776800000, 1776900000) }) },
        { w: 4, fn: () => jline('W', 'NETWORK', 22989, `conn${rng.int(100, 999)}`, 'Socket exception from client EOF', { remote: `${rng.ipv4Priv('10.44')}:${rng.int(30000, 62000)}` }) },
        { w: 3, fn: () => jline('I', 'STORAGE', 22442, 'Checkpointer', 'Eviction server stats', { pagesEvicted: rng.int(100, 900), queued: 0 }) },
        { w: 1.5, fn: () => jline('E', 'COMMAND', 51899, `conn${rng.int(100, 999)}`, 'DuplicateKey error on insert', { ns: 'users.profiles', code: 11000 }) },
      ];

      const totalSteps = isBad ? rng.int(4700, 5100) : rng.int(4900, 5300);
      const auditCheckAt = Math.floor(totalSteps * 0.45);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(3, 28);

        if (i === auditCheckAt) {
          log.add(
            jline(
              'I',
              'STORAGE',
              22318,
              'conn12',
              'WiredTiger execution tickets configured',
              { readTickets: isBad ? 8 : 128, writeTickets: 128, source: 'runtime_audit' },
            ),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.29)) {
          if (isBad) {
            log.add(jline('I', 'NETWORK', 23210, 'ocsp', 'OCSP responder status good', { responder: 'ocsp.example.internal' }));
          } else {
            log.add(jline('I', 'NETWORK', 23214, 'tls', 'TLS CRL cache validated', { revokedCount: 0 }));
          }
        }
        if (i === Math.floor(totalSteps * 0.72)) {
          if (isBad) {
            log.add(jline('I', 'QUERY', 51880, 'conn44', 'Index hint telemetry snapshot', { hintsUsed: 3 }));
          } else {
            log.add(jline('I', 'REPL', 21455, 'ReplCoord-0', 'Read preference secondary fallback check ok', { eligible: 2 }));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream MaxTimeMSExpired / ticket timeout errors (~1,500 lines)
        if (isBad && rng.chance(0.30)) {
          clock.step(0, 6);
          const coll = rng.pick(colls);
          if (rng.chance(0.6)) {
            log.add(jline('E', 'COMMAND', 51803, `conn${rng.int(100, 999)}`, 'Command failed: MaxTimeMSExpired', { ns: coll, op: 'find', code: 50, codeName: 'MaxTimeMSExpired', waitForTicketMillis: rng.int(4800, 5050), durationMillis: rng.int(5001, 5120) }));
          } else {
            log.add(jline('W', 'STORAGE', 22481, `conn${rng.int(100, 999)}`, 'WiredTiger read ticket acquisition failed: queue depth exceeded', { ns: coll, queuedReads: rng.int(120, 480), readTickets: 8 }));
          }
        }
      }

      log.add(jline('I', 'CONTROL', 23299, 'signalProcessingThread', 'Periodic server health summary', { host, activeConns: rng.int(40, 180) }));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 11. Message queue (RabbitMQ Erlang/OTP): disk_free_limit alarm blocks publishers
// ---------------------------------------------------------------------------
const rabbitmqDiskAlarmWatermark = {
  name: 'rabbitmq-disk-alarm-watermark',
  system: 'RabbitMQ message broker Erlang/OTP log format',
  story:
    'Free disk space on the Mnesia data partition fell below the absolute disk_free_limit watermark, raising a broker disk alarm that blocked all publishers and caused over 5,000 AMQP heartbeat and channel timeout errors.',
  cause: 'disk_free_limit alarm set on node',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `rabbitmq-disk-alarm-watermark:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const node = isBad ? 'rabbit@mq-02.internal' : 'rabbit@mq-01.internal';
      const ver = isBad ? '3.13.3' : '3.13.2';
      const startMs = epoch(2026, 4, isBad ? 24 : 23, rng.int(11, 16), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const rline = (lvl, pid, msg, t = clock.now()) => {
        const p = utcParts(t);
        const us = String(p.ms * 1000 + rng.int(0, 999)).padStart(6, '0');
        return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${us}+00:00 [${lvl}] <0.${pid}.0> ${msg}`;
      };

      const vhosts = ['/orders', '/billing', '/notify', '/search'];
      const queues = ['orders.created', 'orders.fulfilled', 'billing.charge', 'emails.outbound', 'search.reindex', 'webhooks.deliver'];

      log.add(rline('info', 210, `Starting RabbitMQ ${ver} on Erlang 26.2.5 node=${node}`));
      log.add(rline('info', 214, `Disk free limit set to 2147483648 bytes (2.0 GiB) partition=/var/lib/rabbitmq/mnesia`, clock.step(5, 20)));
      log.add(rline('info', 218, `Memory high watermark set to 13743895347 bytes (40% of RAM)`, clock.step(5, 20)));
      log.add(rline('info', 224, `started TCP listener on [::]:5672 and TLS listener on [::]:5671`, clock.step(5, 20)));

      if (isBad) {
        log.add(rline('info', 290, `Feature flags stability verification complete flags=28 state=enabled`, clock.step(15, 45)));
      } else {
        log.add(rline('info', 290, `Raft snapshot installed for quorum queue 'orders.created' index=${rng.int(120000, 190000)}`, clock.step(15, 45)));
      }

      const normalTemplates = [
        { w: 220, fn: () => rline('info', rng.int(400, 980), `accepting AMQP connection <0.${rng.int(1000, 9999)}.0> (${rng.ipv4Priv('10.46')}:${rng.int(30000, 62000)} -> 10.46.0.10:5672)`) },
        { w: 200, fn: () => rline('info', rng.int(400, 980), `connection <0.${rng.int(1000, 9999)}.0> (${rng.ipv4Priv('10.46')}:${rng.int(30000, 62000)} -> 10.46.0.10:5672): user 'svc_mq' authenticated and granted access to vhost '${rng.pick(vhosts)}'`) },
        { w: 180, fn: () => rline('info', rng.int(400, 980), `closing AMQP connection <0.${rng.int(1000, 9999)}.0> (${rng.ipv4Priv('10.46')}:${rng.int(30000, 62000)} -> 10.46.0.10:5672, vhost: '${rng.pick(vhosts)}', user: 'svc_mq')`) },
        { w: 130, fn: () => rline('info', rng.int(300, 450), `ra: wal: rolling over segment wal_${rng.int(100, 999)}.wal entries=${rng.int(4000, 16000)}`) },
        { w: 110, fn: () => rline('info', rng.int(300, 450), `quorum_queue '${rng.pick(queues)}' leader=${node} ready=${rng.int(0, 140)} unacked=${rng.int(0, 45)}`) },
        { w: 90, fn: () => rline('info', rng.int(300, 450), `queue.declare queue='${rng.pick(queues)}' vhost='${rng.pick(vhosts)}' durable=true type=quorum`) },
        { w: 75, fn: () => rline('info', rng.int(300, 450), `consumer_ack queue='${rng.pick(queues)}' batch=${rng.int(10, 80)} dur_ms=${rng.int(1, 12)}`) },
        { w: 60, fn: () => rline('info', rng.int(300, 450), `prometheus_scrape path=/metrics/per-object status=200 dur_ms=${rng.int(8, 34)}`) },
        { w: 48, fn: () => rline('info', rng.int(300, 450), `management_http GET /api/overview user=mon-ro status=200 dur_ms=${rng.int(4, 19)}`) },
        { w: 38, fn: () => rline('info', rng.int(300, 450), `exchange.bind src=amq.topic dst='${rng.pick(queues)}' routing_key='evt.#'`) },
        { w: 30, fn: () => rline('info', rng.int(300, 450), `auth_cache lookup user=svc_mq hit=true ttl_s=${rng.int(60, 300)}`) },
        { w: 22, fn: () => rline('info', rng.int(300, 450), `cluster_heartbeat peer=${isBad ? 'rabbit@mq-01.internal' : 'rabbit@mq-02.internal'} rtt_ms=${rng.int(1, 5)}`) },
        { w: 18, fn: () => rline('info', rng.int(300, 450), `mnesia_checkpoint table=rabbit_durable_queue records=${rng.int(40, 120)}`) },
        { w: 14, fn: () => rline('warning', rng.int(400, 980), `closing AMQP connection <0.${rng.int(1000, 9999)}.0>: client unexpectedly closed TCP connection`) },
        { w: 10, fn: () => rline('info', rng.int(300, 450), `shovel 'eu-to-us-audit' forwarded msgs=${rng.int(50, 400)} status=running`) },
        { w: 8, fn: () => rline('info', rng.int(300, 450), `disk_monitor free_bytes=${isBad ? rng.int(2400000000, 3200000000) : rng.int(42000000000, 58000000000)} limit=2147483648`) },
        { w: 6, fn: () => rline('info', rng.int(300, 450), `gc_stats binary_heap_mb=${rng.int(120, 380)} processes=${rng.int(1200, 2600)}`) },
        { w: 4, fn: () => rline('warning', rng.int(400, 980), `channel_warning: basic.nack requeue=true queue='webhooks.deliver' count=1`) },
        { w: 2, fn: () => rline('error', rng.int(400, 980), `Channel error on connection <0.${rng.int(1000, 9999)}.0>: NOT_FOUND - no queue 'tmp.probe.${rng.hex(4)}' in vhost '/notify'`) },
      ];

      const totalSteps = isBad ? rng.int(11200, 12200) : rng.int(11800, 12800);
      const alarmAt = Math.floor(totalSteps * rng.float(0.20, 0.30));
      let alarmed = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(2, 18);

        if (isBad && !alarmed && i === alarmAt) {
          alarmed = true;
          log.add(
            rline('warning', 214, `Disk free space insufficient. Free bytes: 1984210944 Limit: 2147483648. disk_free_limit alarm set on node ${node}. Publishers will be blocked until this alarm clears`),
            true,
          );
          clock.step(40, 110);
          log.add(
            rline('warning', 214, `Resource alarm active: disk_free_limit alarm set on node ${node} (blocking 184 publishing connections)`),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.44)) {
          if (isBad) {
            log.add(rline('info', 255, `Management stats DB trimmed stale series=42 dur_ms=18`));
          } else {
            log.add(rline('info', 255, `TLS session cache sweep evicted=19 active=312`));
          }
        }
        if (i === Math.floor(totalSteps * 0.77)) {
          if (isBad) {
            log.add(rline('info', 256, `Erlang scheduler compaction pass freed_mb=44`));
          } else {
            log.add(rline('info', 256, `Shovel 'eu-to-us-audit' idle link refreshed cleanly`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud downstream publisher block & heartbeat storm (~5,600 errors)
        if (isBad && alarmed && rng.chance(0.62)) {
          clock.step(0, 4);
          const pid = rng.int(1000, 9999);
          const ip = rng.ipv4Priv('10.46');
          const port = rng.int(30000, 62000);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(rline('error', pid, `closing AMQP connection <0.${pid}.0> (${ip}:${port} -> 10.46.0.10:5672): missed heartbeats from client, timeout: 60s (connection_blocked_failed)`));
          } else if (k === 1) {
            log.add(rline('error', pid, `channel_error on <0.${pid}.0> queue='${rng.pick(queues)}': publisher_confirm_timeout failed while broker blocked`));
          } else {
            log.add(rline('error', pid, `connection <0.${pid}.0> (${ip}:${port}) publish_failed: flow control credit exhausted due to resource alarm`));
          }
        }
      }

      log.add(rline('info', 210, `Broker stats checkpoint node=${node} active_conns=${rng.int(60, 240)}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 12. Search engine (OpenSearch): dynamic field mapping explosion (> 1000 fields)
// ---------------------------------------------------------------------------
const opensearchMappingExplosion = {
  name: 'opensearch-mapping-explosion',
  system: 'OpenSearch / Elasticsearch JVM node log',
  story:
    'A buggy telemetry producer indexed arbitrary UUIDs as top-level keys into events-2026.04, tripping the MapperService total fields limit of 1000 and cascading into bulk ingestion failures and thread-pool rejections.',
  cause: 'Limit of total fields [1000] has been exceeded',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `opensearch-mapping-explosion:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const node = isBad ? 'search-node-04' : 'search-node-03';
      const ver = isBad ? '2.13.1' : '2.13.0';
      const startMs = epoch(2026, 4, isBad ? 26 : 25, rng.int(13, 18), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const osLine = (lvl, cls, msg, t = clock.now()) => {
        const p = utcParts(t);
        const ts = `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)},${pad3(p.ms)}`;
        return `[${ts}][${lvl.padEnd(5)}][${cls.padEnd(28)}] [${node}] ${msg}`;
      };

      const indices = ['events-2026.04', 'catalog-v12', 'orders-2026.04', 'metrics-2026.04', 'sessions-2026.04'];

      log.add(osLine('INFO', 'o.o.n.Node', `version[${ver}], pid[${rng.int(1200, 4800)}], cluster[search-prod]`));
      log.add(osLine('INFO', 'o.o.c.s.ClusterService', `cluster state version=${rng.int(4200, 4800)} green shards=120`, clock.step(8, 25)));
      log.add(osLine('INFO', 'o.o.i.m.MapperService', `loaded index mapping index=[events-2026.04] fields=218 limit=1000`, clock.step(8, 25)));

      if (isBad) {
        log.add(osLine('INFO', 'o.o.r.RepositoriesService', `verified snapshot repository [s3-search-snap] status=ok`, clock.step(20, 60)));
      } else {
        log.add(osLine('INFO', 'o.o.c.r.a.BalancedShards', `recalculated shard balance weights delta=0.012 no_moves`, clock.step(20, 60)));
      }

      const normalTemplates = [
        { w: 200, fn: () => osLine('INFO', 'o.o.a.b.TransportBulkAction', `bulk indexed index=[${rng.pick(indices)}] items=${rng.int(120, 500)} took_ms=${rng.int(12, 84)}`) },
        { w: 160, fn: () => osLine('INFO', 'o.o.s.SearchService', `query index=[${rng.pick(indices)}] hits=${rng.int(0, 4200)} took_ms=${rng.int(4, 58)}`) },
        { w: 120, fn: () => osLine('INFO', 'o.o.i.e.Engine', `[${rng.pick(indices)}][${rng.int(0, 5)}] segment refresh docs=${rng.int(400, 3200)} took_ms=${rng.int(6, 38)}`) },
        { w: 95, fn: () => osLine('INFO', 'o.o.i.s.IndexShard', `[${rng.pick(indices)}][${rng.int(0, 5)}] translog sync ops=${rng.int(80, 450)} bytes=${rng.int(42000, 380000)}`) },
        { w: 75, fn: () => osLine('INFO', 'o.o.i.e.MergeScheduler', `[${rng.pick(indices)}][${rng.int(0, 5)}] merge completed segments=${rng.int(3, 8)} size_mb=${rng.int(18, 240)} dur_ms=${rng.int(120, 940)}`) },
        { w: 55, fn: () => osLine('INFO', 'o.o.m.j.JvmGcMonitorService', `gc[young] overhead_ms=${rng.int(18, 64)} heap_used_pct=${rng.int(41, 68)}`) },
        { w: 42, fn: () => osLine('INFO', 'o.o.t.TcpTransport', `peer heartbeat node=search-node-0${rng.int(1, 5)} rtt_ms=${rng.int(1, 6)}`) },
        { w: 32, fn: () => osLine('INFO', 'o.o.c.s.MasterService', `cluster state ack version=${rng.int(4200, 4900)} took_ms=${rng.int(3, 18)}`) },
        { w: 26, fn: () => osLine('INFO', 'o.o.p.s.SecurityPlugin', `auth user=svc_ingest role=bulk_writer status=ALLOWED`) },
        { w: 20, fn: () => osLine('INFO', 'o.o.i.c.IndicesQueryCache', `cache stats hit_pct=${rng.int(72, 91)} size_mb=${rng.int(420, 980)}`) },
        { w: 16, fn: () => osLine('INFO', 'o.o.i.m.MapperService', `[${rng.pick(indices.slice(1))}] dynamic mapping update fields=${rng.int(40, 180)}`) },
        { w: 12, fn: () => osLine('WARN', 'o.o.i.s.IndexSearchSlowLog', `[catalog-v12][${rng.int(0, 3)}] took[${rng.int(410, 890)}ms] total_hits[${rng.int(2000, 40000)}] source[wildcard]`) },
        { w: 9, fn: () => osLine('INFO', 'o.o.s.f.FieldDataCache', `memory_used_mb=${rng.int(180, 410)} evictions=0`) },
        { w: 7, fn: () => osLine('INFO', 'o.o.m.f.FsHealthService', `disk check path=/var/lib/opensearch/data free_pct=${rng.int(48, 64)}`) },
        { w: 5, fn: () => osLine('INFO', 'o.o.i.s.ShardFollowTask', `replication checkpoint global=${rng.int(90000, 190000)} local=${rng.int(90000, 190000)}`) },
        { w: 4, fn: () => osLine('WARN', 'o.o.r.RestController', `deprecated query parameter [type] ignored from client=${rng.ipv4Priv('10.48')}`) },
        { w: 2.5, fn: () => osLine('ERROR', 'o.o.s.SearchPhaseExecution', `parsing_exception: malformed regex query from client=${rng.ipv4Priv('10.48')} status=400`) },
      ];

      const totalSteps = isBad ? rng.int(4800, 5200) : rng.int(5000, 5400);
      const triggerAt = Math.floor(totalSteps * rng.float(0.20, 0.30));
      let triggered = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(4, 30);

        if (isBad && !triggered && i === triggerAt) {
          triggered = true;
          for (let k = 0; k < 3; k++) {
            clock.step(12, 35);
            log.add(
              osLine(
                'ERROR',
                'o.o.i.m.MapperService',
                `[events-2026.04] failed to merge mapping: java.lang.IllegalArgumentException: Limit of total fields [1000] has been exceeded while adding new fields [14] (sample key: req_${rng.hex(8)})`,
              ),
              true,
            );
          }
        }

        if (i === Math.floor(totalSteps * 0.45)) {
          if (isBad) {
            log.add(osLine('INFO', 'o.o.i.b.HierarchyCircuitBreaker', `parent breaker usage=34% limit=95% tripped=0`));
          } else {
            log.add(osLine('INFO', 'o.o.i.c.RequestCache', `pruned warm-tier request cache entries=1280`));
          }
        }
        if (i === Math.floor(totalSteps * 0.78)) {
          if (isBad) {
            log.add(osLine('INFO', 'o.o.i.i.IndexStateManagement', `ISM policy poll evaluated indices=14 transitions=0`));
          } else {
            log.add(osLine('WARN', 'o.o.d.DeprecationLogger', `legacy highlight parameter will be removed in 3.0`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream bulk rejection & cluster backlog (~1,700 errors)
        if (isBad && triggered && rng.chance(0.45)) {
          clock.step(1, 8);
          const kind = rng.int(0, 2);
          if (kind === 0) {
            log.add(osLine('ERROR', 'o.o.a.b.TransportBulkAction', `bulk item failed index=[events-2026.04] id=${rng.hex(12)} status=400 type=illegal_argument_exception`));
          } else if (kind === 1) {
            log.add(osLine('WARN', 'o.o.c.s.MasterService', `cluster state update task [put-mapping] failed for [events-2026.04] pending_queue=${rng.int(40, 280)}`));
          } else {
            log.add(osLine('ERROR', 'o.o.t.ThreadPool', `write thread pool rejection on [events-2026.04] queue_capacity=200 active=16 rejected_exception`));
          }
        }
      }

      log.add(osLine('INFO', 'o.o.n.Node', `periodic telemetry node=${node} heap_pct=${rng.int(44, 71)}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

export const dataSystemsScenarios = [
  mysqlInnodbPurgeLag,
  mongoWiredtigerTicketDrop,
  rabbitmqDiskAlarmWatermark,
  opensearchMappingExplosion,
];
