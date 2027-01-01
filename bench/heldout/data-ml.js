import { createRng } from './random.js';
import {
  runStartEpoch,
  fmtSpaceMs,
  fmtRedis,
  fmtCommaMs,
  fmtShortYear,
  fmtWinLocal,
  createLogBuilder,
  clampInt,
} from './format.js';

// ---------------------------------------------------------------------------
// 13. PostgreSQL server (new, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const postgresScenario = {
  name: 'postgres-wal-archive-stall',
  system: 'PostgreSQL server',
  story:
    'The WAL archive spool filled up and archive_command began returning exit code 28 (ENOSPC). Unarchived WAL segments accumulated until checkpoints stalled and transactions queued up, flooding the log with thousands of lock timeouts and connection exhaustion errors.',
  cause: 'archive command failed with exit code 28: target spool /var/spool/pg_archive full',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `postgres:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const pmPid = rng.int(1000, 2400);
      const archPid = pmPid + 4;
      const ckptPid = pmPid + 2;
      const avPid = pmPid + 5;
      const ver = isBad ? '16.4' : '16.3';

      const pg = (pid, userDb, lvl, msg, isCause = false) => {
        log.add(`${fmtSpaceMs(t)} UTC [${pid}] ${userDb} ${lvl}:  ${msg}`, isCause);
      };

      pg(pmPid, '', 'LOG', `starting PostgreSQL ${ver} on x86_64-pc-linux-gnu, compiled by gcc 12.2.0, 64-bit`);
      pg(pmPid, '', 'LOG', 'listening on IPv4 address "0.0.0.0", port 5432');
      pg(pmPid, '', 'LOG', 'listening on Unix socket "/var/run/postgresql/.s.PGSQL.5432"');
      pg(pmPid + 1, '', 'LOG', 'database system was shut down at 2026-03-09 23:54:12 UTC');
      pg(pmPid, '', 'LOG', 'database system is ready to accept connections');
      pg(ckptPid, '', 'LOG', 'checkpoint starting: time');
      pg(ckptPid, '', 'LOG', 'checkpoint complete: wrote 412 buffers (1.3%); 0 WAL file(s) added, 0 removed, 1 recycled; write=0.418 s, sync=0.011 s');

      if (!isBad) {
        pg(pmPid, '', 'LOG', 'timescaledb background worker launcher started (max_workers=4)');
      }
      if (isBad) {
        pg(pmPid, '', 'LOG', 'pg_stat_statements initialized (max=5000, track=top)');
        pg(pmPid, '', 'LOG', 'logical replication launcher started');
      }

      const users = ['app_orders@orders', 'app_billing@orders', 'readonly@orders', 'analytics@orders'];
      const tables = ['orders', 'order_items', 'payments', 'invoices', 'shipments', 'audit_events'];

      const totalSteps = rng.int(5200, 6000);
      const archFailAt = Math.floor(totalSteps * rng.float(0.18, 0.24));
      let walBacklog = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(18, 120);
        const connPid = rng.int(5000, 29000);
        const u = rng.pick(users);

        if (isBad && (i === archFailAt || i === archFailAt + 40 || i === archFailAt + 90)) {
          pg(
            archPid,
            '',
            'LOG',
            'archive command failed with exit code 28: target spool /var/spool/pg_archive full',
            true
          );
          pg(archPid, '', 'DETAIL', `The failed archive command was: cp pg_wal/00000001000000A4000000${rng.hex(2).toUpperCase()} /var/spool/pg_archive/`);
          walBacklog = true;
          continue;
        }

        if (isBad && i === Math.floor(totalSteps * 0.62)) {
          pg(pmPid, '', 'LOG', 'received SIGHUP, reloading configuration files');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.55)) {
          pg(avPid, '', 'LOG', 'automatic analyze of table "orders.public.shipments" avg read rate: 4.120 MB/s');
        }

        if (walBacklog && i > archFailAt + 120 && rng.chance(0.42)) {
          const tbl = rng.pick(tables);
          pg(connPid, u, 'ERROR', `canceling statement due to lock timeout on relation "${tbl}" while waiting for WAL flush`);
          pg(connPid, u, 'STATEMENT', `INSERT INTO ${tbl} (tenant_id, payload, created_at) VALUES ($1, $2, now())`);
          if (rng.chance(0.45)) {
            pg(connPid + 1, u, 'FATAL', 'sorry, too many clients already (connection limit 200 reached)');
          }
          if (rng.chance(0.25)) {
            pg(ckptPid, '', 'ERROR', 'checkpoint request failed: WAL segment recycling blocked by unarchived backlog');
          }
          continue;
        }

        const kind = rng.weighted([
          ['duration_select', 44],
          ['duration_write', 26],
          ['conn_open_close', 14],
          ['autovacuum', 5],
          ['checkpoint', 3],
          ['unique_violation', 3],
          ['deadlock_rare', 1],
          ['repl_status', 4],
        ]);

        if (kind === 'duration_select') {
          pg(connPid, u, 'LOG', `duration: ${rng.float(0.8, 28.4).toFixed(3)} ms  execute <unnamed>: SELECT id, status, total_cents FROM ${rng.pick(tables)} WHERE tenant_id = $1 LIMIT 50`);
        } else if (kind === 'duration_write') {
          pg(connPid, u, 'LOG', `duration: ${rng.float(1.4, 34.0).toFixed(3)} ms  execute s_${rng.int(1, 24)}: UPDATE ${rng.pick(tables)} SET updated_at = now() WHERE id = $1`);
        } else if (kind === 'conn_open_close') {
          pg(connPid, u, 'LOG', `connection authorized: user=${u.split('@')[0]} database=orders application_name=api-svc`);
          pg(connPid, u, 'LOG', `disconnection: session time: 0:00:${String(rng.int(10, 59)).padStart(2, '0')}.${rng.int(100, 999)} user=${u.split('@')[0]}`);
        } else if (kind === 'autovacuum') {
          pg(avPid, '', 'LOG', `automatic vacuum of table "orders.public.${rng.pick(tables)}": pages: 0 removed, ${rng.int(800, 9500)} remain, tuples: ${rng.int(120, 4200)} removed`);
        } else if (kind === 'checkpoint') {
          pg(ckptPid, '', 'LOG', `checkpoint complete: wrote ${rng.int(120, 1400)} buffers (${rng.float(0.5, 4.8).toFixed(1)}%); write=${rng.float(0.2, 2.5).toFixed(3)} s, sync=${rng.float(0.01, 0.09).toFixed(3)} s`);
        } else if (kind === 'unique_violation') {
          pg(connPid, u, 'ERROR', `duplicate key value violates unique constraint "orders_idempotency_key_idx"`);
        } else if (kind === 'deadlock_rare') {
          pg(connPid, u, 'WARNING', 'there is no transaction in progress (harmless rollback from pool reset)');
        } else {
          pg(pmPid + 6, 'replicator@[unknown]', 'LOG', `standby "replica-02" streaming WAL at 0/A4${rng.hex(6).toUpperCase()}`);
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
// 14. Redis server (slow, quiet)
// ---------------------------------------------------------------------------
const redisScenario = {
  name: 'redis-aof-fsync-stall',
  system: 'Redis in-memory data store',
  story:
    'A degraded storage controller battery cache caused every background AOF fsync to stall from 3-10ms to 1,500-4,200ms. Redis stalled accepting commands during fsync windows, causing client output buffer disconnects and replica ping timeouts.',
  cause: 'Asynchronous AOF fsync completed in ',
  causeType: 'slow',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `redis:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const pid = rng.int(100, 999);
      const ver = isBad ? '7.2.6' : '7.2.5';

      const rd = (role, sym, msg, isCause = false) => {
        log.add(`${pid}:${role} ${fmtRedis(t)} ${sym} ${msg}`, isCause);
      };

      rd('C', '*', `oO0OoO0OoO0Oo Redis is starting oO0OoO0OoO0Oo`);
      rd('C', '*', `Redis version=${ver}, bits=64, commit=00000000, modified=0, pid=${pid}, just started`);
      rd('C', '*', 'Configuration loaded from /etc/redis/redis.conf');
      rd('M', '*', 'monotonic clock: POSIX clock_gettime');
      rd('M', '*', 'Running mode=standalone, port=6379.');
      rd('M', '*', 'Server initialized');
      rd('M', '*', 'Reading RDB preamble from AOF file...');
      rd('M', '*', `Loading RDB produced by version ${ver}`);
      rd('M', '*', 'Reading the remaining AOF tail...');
      rd('M', '*', `DB loaded from append only file: ${rng.float(1.1, 2.4).toFixed(3)} seconds`);
      rd('M', '*', 'Ready to accept connections tcp');

      if (!isBad) {
        rd('M', '*', 'Module \'search\' loaded from /usr/lib/redis/modules/redisearch.so');
      }
      if (isBad) {
        rd('M', '*', 'io-threads configured to 4 (io-threads-do-reads=yes)');
        rd('M', '*', 'Transparent Huge Pages check: madvise (ok)');
      }

      const totalSteps = rng.int(4200, 5000);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(30, 220);

        if (isBad && i === Math.floor(totalSteps * 0.58)) {
          rd('M', '*', 'Replica 10.40.2.15:6379 asks for synchronization (partial resync ok)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.45)) {
          rd('M', '*', 'CONFIG REWRITE executed with success.');
        }

        const kind = rng.weighted([
          ['client_cmd', 52],
          ['expire_cycle', 14],
          ['repl_ack', 12],
          ['aof_fsync', 4.5],
          ['mem_stats', 8],
          ['client_conn', 5],
          ['slowlog_benign', 2.5],
          ['aof_rewrite', 2],
        ]);

        if (kind === 'aof_fsync') {
          const ms = isBad
            ? clampInt(rng.logNormal(2600, 0.3), 1350, 4800)
            : clampInt(rng.logNormal(5, 0.45), 2, 16);
          rd('M', '*', `Asynchronous AOF fsync completed in ${ms} ms (bytes=${rng.int(65536, 524288)})`, true);
          if (isBad && ms > 1500) {
            rd('M', '#', `Asynchronous AOF fsync is taking too long (disk is busy?). Writing the AOF buffer without waiting for fsync to complete, this may slow down Redis.`);
            rd('M', '#', `Client id=${rng.int(100, 9999)} addr=10.40.1.${rng.int(10, 90)}:${rng.port()} closed: client output buffer limit failed (error: stalled during fsync)`);
            if (rng.chance(0.45)) {
              rd('M', '#', `Connection with replica 10.40.2.14:6379 lost: repl-timeout error after ${ms}ms`);
            }
          }
        } else if (kind === 'client_cmd') {
          rd('M', '-', `stats: ops_per_sec=${rng.int(4200, 14800)} hit_rate=${rng.float(0.91, 0.99).toFixed(3)} connected_clients=${rng.int(45, 190)}`);
        } else if (kind === 'expire_cycle') {
          rd('M', '-', `active-expire-cycle expired=${rng.int(12, 420)} keys_scanned=${rng.int(400, 1200)} duration_us=${rng.int(180, 950)}`);
        } else if (kind === 'repl_ack') {
          rd('M', '-', `replica 10.40.2.14:6379 ack offset=${180000000 + i * 4096} lag=0s`);
        } else if (kind === 'mem_stats') {
          rd('M', '-', `memory: used_mb=${rng.int(1420, 2180)} rss_mb=${rng.int(1650, 2450)} frag_ratio=${rng.float(1.04, 1.18).toFixed(2)}`);
        } else if (kind === 'client_conn') {
          rd('M', '-', `Accepted client 10.40.1.${rng.int(10, 90)}:${rng.port()} name=session-api-${rng.int(1, 8)}`);
        } else if (kind === 'slowlog_benign') {
          rd('M', '-', `slowlog: cmd=HGETALL key=cart:bulk:${rng.int(100, 999)} duration_us=${rng.int(11000, 19000)}`);
        } else {
          rd('M', '*', `Background AOF rewrite finished successfully (child_pid=${rng.int(1200, 8900)})`);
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
// 15. Apache Kafka broker (count, quiet, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const kafkaScenario = {
  name: 'kafka-consumer-rebalance-storm',
  system: 'Apache Kafka broker',
  story:
    'A consumer group deployment lowered max.poll.interval.ms below typical batch processing time, causing the orders-enricher group to enter a continuous rebalance loop. The quiet INFO line "Preparing to rebalance group orders-enricher" fired ~180 times instead of 2, triggering thousands of offset commit failures and NotCoordinator exceptions.',
  cause: '[GroupCoordinator 2]: Preparing to rebalance group orders-enricher',
  causeType: 'count',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `kafka:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const kafkaVer = isBad ? '3.7.1' : '3.7.0';

      const kf = (lvl, msg, cls, isCause = false) => {
        log.add(`[${fmtCommaMs(t)}] ${lvl} ${msg} (${cls})`, isCause);
      };

      kf('INFO', `Starting KafkaServer id=2 version=${kafkaVer} mode=kraft`, 'kafka.server.KafkaServer');
      kf('INFO', '[RaftManager id=2] Completed transition to Follower with leader=1 epoch=14', 'org.apache.kafka.raft.QuorumState');
      kf('INFO', '[LogLoader partition=orders.events-0, dir=/var/lib/kafka/data] Loading producer state till offset 8492011', 'kafka.log.UnifiedLog');
      kf('INFO', '[SocketServer listenerType=BROKER, nodeId=2] Started data-plane acceptor and processor(s) for endpoint : PLAINTEXT://10.50.1.12:9092', 'kafka.network.SocketServer');
      kf('INFO', '[GroupCoordinator 2]: Starting up.', 'kafka.coordinator.group.GroupCoordinator');
      kf('INFO', '[GroupCoordinator 2]: Startup complete.', 'kafka.coordinator.group.GroupCoordinator');
      kf('INFO', '[KafkaServer id=2] started', 'kafka.server.KafkaServer');

      if (!isBad) {
        kf('INFO', '[TransactionCoordinator id=2] Startup complete (transactional_ids=14)', 'kafka.coordinator.transaction.TransactionCoordinator');
      }
      if (isBad) {
        kf('INFO', '[TransactionCoordinator id=2] Startup complete (transactional_ids=16)', 'kafka.coordinator.transaction.TransactionCoordinator');
        kf('INFO', '[LogCleaner] Starting log cleaner threads (count=2)', 'kafka.log.LogCleaner');
      }

      const topics = ['orders.events', 'payments.settled', 'inventory.delta', 'clickstream.raw', 'audit.trail'];
      const groups = ['billing-sync', 'warehouse-dispatch', 'analytics-sink', 'fraud-scorer'];

      const totalSteps = rng.int(4400, 5200);
      let genId = rng.int(12, 30);

      // In good, exactly 2 normal rebalances for orders-enricher
      const goodRebalSteps = new Set([Math.floor(totalSteps * 0.2), Math.floor(totalSteps * 0.65)]);

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(20, 160);

        if (isBad && i === Math.floor(totalSteps * 0.52)) {
          kf('INFO', '[LogCleaner] Cleaner 0 compacted __consumer_offsets-14 in 1.42s (ratio=0.38)', 'kafka.log.LogCleaner');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.44)) {
          kf('INFO', '[ReplicaFetcherManager on broker 2] Added fetcher for partition audit.trail-3', 'kafka.server.ReplicaFetcherManager');
        }

        const triggerRebal = isBad ? i > 300 && i % 24 === 0 : goodRebalSteps.has(i);

        if (triggerRebal) {
          genId += 1;
          kf(
            'INFO',
            `[GroupCoordinator 2]: Preparing to rebalance group orders-enricher in state PreparingRebalance with old generation ${genId - 1} (__consumer_offsets-14) (reason: removing member enricher-${rng.int(1, 6)}-${rng.hex(6)} on heartbeat expiration)`,
            'kafka.coordinator.group.GroupCoordinator',
            true
          );
          kf(
            'INFO',
            `[GroupCoordinator 2]: Stabilized group orders-enricher generation ${genId} (__consumer_offsets-14) with 6 members`,
            'kafka.coordinator.group.GroupCoordinator'
          );
          if (isBad) {
            // Loud cascade of consumer commit errors & rebalance failures per rebalance cycle
            for (let k = 0; k < 14; k++) {
              t += rng.int(5, 25);
              const part = rng.int(0, 11);
              kf(
                'ERROR',
                `[GroupCoordinator 2]: Offset commit failed for group orders-enricher partition orders.events-${part}: org.apache.kafka.common.errors.RebalanceInProgressException: The group is rebalancing, so a rejoin is needed`,
                'kafka.coordinator.group.GroupCoordinator'
              );
              if (k % 3 === 0) {
                kf(
                  'ERROR',
                  `[KafkaApi-2] Error when handling request OffsetCommitRequest(groupId=orders-enricher, generationId=${genId - 1}): org.apache.kafka.common.errors.IllegalGenerationException: Commit failed`,
                  'kafka.server.KafkaApis'
                );
              }
            }
          }
          continue;
        }

        const kind = rng.weighted([
          ['fetch_ok', 42],
          ['produce_ok', 28],
          ['offset_commit', 16],
          ['isr_check', 5],
          ['log_roll', 4],
          ['client_disconnect', 3],
          ['quota_warn', 2],
        ]);

        const topic = rng.pick(topics);
        const part = rng.int(0, 11);
        if (kind === 'fetch_ok') {
          kf('INFO', `[ReplicaManager broker=2] Fetch completed topic=${topic}-${part} group=${rng.pick(groups)} records=${rng.int(10, 400)} bytes=${rng.int(2048, 98000)}`, 'kafka.server.ReplicaManager');
        } else if (kind === 'produce_ok') {
          kf('INFO', `[ReplicaManager broker=2] Append batch topic=${topic}-${part} baseOffset=${9000000 + i} records=${rng.int(1, 80)} acks=all`, 'kafka.server.ReplicaManager');
        } else if (kind === 'offset_commit') {
          kf('INFO', `[GroupCoordinator 2]: Committed offset ${9000000 + i} for group ${rng.pick(groups)} partition ${topic}-${part}`, 'kafka.coordinator.group.GroupCoordinator');
        } else if (kind === 'isr_check') {
          kf('INFO', `[Partition ${topic}-${part} broker=2] ISR unchanged [1,2,3] highWatermark=${9000000 + i}`, 'kafka.cluster.Partition');
        } else if (kind === 'log_roll') {
          kf('INFO', `[UnifiedLog partition=${topic}-${part}] Rolled new log segment at offset ${9000000 + i} in ${rng.int(2, 12)} ms`, 'kafka.log.UnifiedLog');
        } else if (kind === 'client_disconnect') {
          kf('WARN', `[SocketServer listenerType=BROKER, nodeId=2] Unexpected EOF from client 10.50.4.${rng.int(10, 90)}:${rng.port()} (idle disconnect)`, 'kafka.network.Processor');
        } else {
          kf('WARN', `[ClientQuotaManager] Throttled clientId=analytics-batch delayMs=${rng.int(15, 85)}`, 'kafka.server.ClientQuotaManager');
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
// 16. Batch / ETL job (Spark-like, new, quiet)
// ---------------------------------------------------------------------------
const etlScenario = {
  name: 'etl-batch-watermark-reset',
  system: 'Batch / ETL data pipeline (Spark-style)',
  story:
    'The nightly incremental ETL job logged a single quiet INFO message that no prior watermark was found for stream_events_v3 and reset its scan offset to 1970-01-01. That forced it to re-ingest four years of legacy v1/v2 Parquet partitions with incompatible column types, triggering hundreds of schema parse errors and shuffle spills.',
  cause: 'No prior watermark found for stream_events_v3; resetting scan offset to 1970-01-01T00:00:00Z',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `etl:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const jobId = `job-${rng.hex(8)}`;
      const driver = isBad ? 'etl-drv-02.batch.internal' : 'etl-drv-01.batch.internal';

      const sp = (lvl, cls, msg, isCause = false) => {
        log.add(`${fmtShortYear(t)} ${lvl} ${cls}: ${msg}`, isCause);
      };

      sp('INFO', 'SparkContext', `Running Spark version ${isBad ? '3.5.2' : '3.5.1'} on ${driver} (application=${jobId})`);
      sp('INFO', 'ResourceUtils', 'Configured driver memory 8192m, executor memory 16384m, executors=12');
      sp('INFO', 'BlockManagerMasterEndpoint', 'Registering block manager 10.60.2.11:39412 with 9.4 GiB RAM');
      sp('INFO', 'BlockManagerMasterEndpoint', 'Registering block manager 10.60.2.12:41820 with 9.4 GiB RAM');
      sp('INFO', 'HiveMetaStoreClient', 'Connected to metastore thrift://metastore.batch.internal:9083');
      sp('INFO', 'ParquetFileFormat', 'Using vectorized Parquet reader (batchSize=4096)');
      sp('INFO', 'SecurityManager', 'Changing view acls to: batchsvc');
      sp('INFO', 'Utils', 'Successfully started service \'SparkUI\' on port 4040');
      sp('INFO', 'NettyBlockTransferService', 'Server created on 10.60.2.10:38122');
      sp('INFO', 'MapOutputTrackerMaster', 'Registering MapOutputTracker with 200 shuffle partitions');
      sp('INFO', 'OutputCommitCoordinator', 'OutputCommitCoordinator started (algorithmVersion=2)');
      sp('INFO', 'CatalystOptimizer', 'Enabled predicate pushdown and dynamic partition pruning');
      sp('INFO', 'S3AFileSystem', 'Initialized S3A connector pool (maxConnections=64, pathStyle=true)');
      sp('INFO', 'SchemaRegistryClient', 'Fetched target schema daily_rollups_v4 (columns=28)');
      sp('INFO', 'DAGScheduler', 'Submitting Job 0 (ExtractEvents) with 120 initial partitions');
      sp('INFO', 'CodeGenerator', 'Whole-stage Java code generation compiled 14 operator pipelines');

      if (!isBad) {
        sp('INFO', 'CheckpointCatalog', 'Loaded prior watermark for stream_events_v3: offset=2026-03-09T00:00:00Z (partitions=24)');
        sp('INFO', 'MetricsSystem', 'Initialized Graphite sink batch-metrics.internal:2003');
        sp('INFO', 'BroadcastExchangeExec', 'Preloaded dimension lookup table dim_regions (rows=192)');
      } else {
        sp(
          'INFO',
          'CheckpointCatalog',
          'No prior watermark found for stream_events_v3; resetting scan offset to 1970-01-01T00:00:00Z',
          true
        );
        sp('INFO', 'MetricsSystem', 'Initialized Prometheus pushgateway sink batch-metrics.internal:9091');
        sp('INFO', 'AdaptiveSparkPlanExec', 'AQE coalescing enabled (advisoryPartitionSizeInBytes=134217728)');
      }

      const stages = ['ExtractEvents', 'DeduplicateSessions', 'JoinDimensions', 'ComputeRollups', 'WriteWarehouse'];
      const totalSteps = rng.int(3800, 4600);

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(25, 190);
        const execId = rng.int(1, 12);
        const taskId = 1000 + i;
        const stage = rng.pick(stages);

        if (isBad && i === Math.floor(totalSteps * 0.6)) {
          sp('INFO', 'ContextCleaner', `Cleaned accumulator ${rng.int(100, 999)} and broadcast block 14`);
        }
        if (!isBad && i === Math.floor(totalSteps * 0.5)) {
          sp('INFO', 'DAGScheduler', 'Stage 2 (JoinDimensions) broadcast exchange cached 142.8 MiB');
        }

        const kind = rng.weighted([
          ['task_start_finish', 58],
          ['parquet_scan', 16],
          ['shuffle_block', 10],
          ['mem_report', 7],
          ['speculative_warn', 4],
          ['gc_warn', 3],
          ['commit_part', 2],
        ]);

        if (kind === 'parquet_scan' && isBad && i > 200 && rng.chance(0.58)) {
          const yr = rng.pick(['2022', '2023', '2024']);
          const partFile = `s3a://lake.internal/stream_events_v3/dt=${yr}-0${rng.int(1, 9)}-${String(rng.int(10, 28))}/part-${rng.hex(6)}.parquet`;
          sp('ERROR', 'ParquetRowConverter', `Task ${taskId} failed parsing legacy partition ${partFile}: SchemaMismatchException: column 'event_amount_micros' expected INT64 but found STRING`);
          if (rng.chance(0.4)) {
            sp('WARN', 'ExternalSorter', `Executor ${execId} spilling ${rng.int(420, 1850)} MiB in-memory shuffle map to local disk due to oversized partition`);
          }
          continue;
        }

        if (kind === 'task_start_finish') {
          sp('INFO', 'TaskSetManager', `Finished task ${i % 200}.0 in stage ${stages.indexOf(stage) + 1}.0 (TID ${taskId}) in ${rng.int(85, 1450)} ms on 10.60.2.${10 + execId} (executor ${execId})`);
        } else if (kind === 'parquet_scan') {
          sp('INFO', 'FileScanRDD', `Reading File path: s3a://lake.internal/stream_events_v3/dt=2026-03-10/part-${rng.hex(6)}.parquet, range: 0-${rng.int(4000000, 64000000)}`);
        } else if (kind === 'shuffle_block') {
          sp('INFO', 'ShuffleBlockFetcherIterator', `Getting ${rng.int(4, 24)} non-empty blocks including ${rng.int(1, 8)} local and ${rng.int(3, 16)} remote blocks`);
        } else if (kind === 'mem_report') {
          sp('INFO', 'MemoryStore', `Block broadcast_${rng.int(1, 20)}_piece0 stored as bytes in memory (estimated size ${rng.int(18, 420)}.4 KiB, free 8.2 GiB)`);
        } else if (kind === 'speculative_warn') {
          sp('WARN', 'TaskSetManager', `Speculative task ${i % 200}.1 launched on executor ${execId} (median duration 412ms)`);
        } else if (kind === 'gc_warn') {
          sp('WARN', 'HeartbeatReceiver', `Executor ${execId} reported minor GC pause of ${rng.int(110, 290)}ms`);
        } else {
          sp('INFO', 'FileOutputCommitter', `Saved output of task 'attempt_${rng.hex(8)}' to s3a://warehouse.internal/daily_rollups/dt=2026-03-10`);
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
// 17. Machine Learning training run (PyTorch DDP style, new, quiet)
// ---------------------------------------------------------------------------
const mlTrainingScenario = {
  name: 'ml-training-cosine-restart-lr',
  system: 'Distributed ML training run (PyTorch DDP)',
  story:
    'At step 420, a resumed checkpoint callback triggered a quiet INFO cosine learning-rate restart with peak_lr=0.085 and warmup_steps=0 (10x above stability). Within a few iterations, gradients exploded to NaN, AMP GradScaler collapsed, and validation loss diverged with hundreds of NaN errors.',
  cause: 'LRScheduler: cosine restart applied peak_lr=0.085000 warmup_steps=0',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `ml:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const runId = `run_${rng.hex(8)}`;
      const cudaVer = isBad ? '12.4.1' : '12.4.0';

      const ml = (rank, lvl, msg, isCause = false) => {
        log.add(`[rank${rank}][${fmtSpaceMs(t)}][${lvl}] ${msg}`, isCause);
      };

      ml(0, 'INFO', `Initializing distributed training run_id=${runId} world_size=8 backend=nccl cuda=${cudaVer}`);
      for (let r = 0; r < 8; r++) {
        ml(r, 'INFO', `Bound device=cuda:${r} gpu="NVIDIA H100 80GB" vram_free_mb=${rng.int(78800, 79400)}`);
      }
      ml(0, 'INFO', 'Model=TransformerLM params=1.32B precision=bf16_amp grad_accum=4 global_batch=512');
      ml(0, 'INFO', 'Optimizer=AdamW lr=0.000300 betas=(0.9,0.95) weight_decay=0.10 clip_grad_norm=1.0');
      ml(0, 'INFO', 'DataLoader shards=64 prefetch_factor=4 num_workers=8');
      ml(0, 'INFO', 'Tokenizer: loaded BPE vocabulary vocab_size=50257 seq_len=4096');
      ml(0, 'INFO', 'DDP: bucket_cap_mb=25 find_unused_parameters=False gradient_as_bucket_view=True');
      ml(0, 'INFO', 'FSDP: sharding_strategy=HYBRID_SHARD cpu_offload=False');
      ml(0, 'INFO', 'ActivationCheckpointing: enabled on 24 TransformerBlock modules');
      ml(0, 'INFO', 'MixedPrecision: param_dtype=bfloat16 reduce_dtype=float32 buffer_dtype=bfloat16');
      ml(0, 'INFO', 'NCCL: NVLink mesh detected across 8 GPUs (topology=NVSwitch)');
      ml(0, 'INFO', 'Dataset: train_tokens=48.2B val_tokens=120.0M packing=True');
      ml(0, 'INFO', 'Profiler: memory snapshot hook armed for step 1000');
      ml(0, 'INFO', 'MetricsLogger: TensorBoard writer opened at /runs/lm-1b/tb');
      ml(0, 'INFO', 'SeedManager: global deterministic seed configured (rank_offset=true)');
      ml(0, 'INFO', 'WarmupSchedule: linear warmup 200 steps -> cosine decay to min_lr=3e-5');
      ml(0, 'INFO', 'ThermalWatch: GPU temp ceiling=83C power_limit=700W');

      if (!isBad) {
        ml(0, 'INFO', 'CheckpointIO: async writer thread enabled (dest=s3://ml-ckpt.internal/lm-1b)');
        ml(0, 'INFO', 'TorchCompile: inductor mode=reduce-overhead graph_breaks=0');
      }
      if (isBad) {
        ml(0, 'INFO', 'CheckpointIO: async writer thread enabled (dest=s3://ml-ckpt.internal/lm-1b-v2)');
        ml(0, 'INFO', 'FlashAttention kernel v2.6.3 active for head_dim=128');
        ml(0, 'INFO', 'CuDNN: benchmark heuristic cache warmed (entries=48)');
      }

      const totalSteps = rng.int(2500, 2900);
      const restartStep = 420;
      let exploded = false;
      let loss = 3.45;

      for (let step = 1; step <= totalSteps; step++) {
        t += rng.int(420, 780);
        const epoch = Math.floor((step - 1) / 600) + 1;

        if (isBad && step === restartStep) {
          ml(0, 'INFO', 'LRScheduler: cosine restart applied peak_lr=0.085000 warmup_steps=0', true);
          exploded = true;
        }

        if (isBad && step === Math.floor(totalSteps * 0.55)) {
          ml(3, 'INFO', 'DataLoader: prefetched shard_041.tar in 0.84s (cache_hit=true)');
        }
        if (!isBad && step === Math.floor(totalSteps * 0.48)) {
          ml(2, 'INFO', 'NCCL: allreduce ring bandwidth=182.4 GB/s (healthy)');
        }

        if (exploded && step > restartStep + 12) {
          const rank = rng.int(0, 7);
          ml(
            0,
            'ERROR',
            `epoch=${epoch} step=${step} train_loss=nan grad_norm=inf lr=0.084210 scale=1.0 tok/s=${rng.int(112000, 118000)} (NaN loss detected, skipping optimizer step)`
          );
          if (step % 4 === 0) {
            ml(rank, 'ERROR', `GradScaler: non-finite gradients detected on layer blocks.${rng.int(0, 23)}.attn.qkv_proj; overflow error count=${step - restartStep}`);
          }
          if (step % 25 === 0) {
            ml(0, 'ERROR', `EvalRunner: validation failed at step=${step} val_loss=nan perplexity=inf`);
          }
        } else {
          loss = Math.max(1.82, loss * 0.9994 + rng.normal(0, 0.015));
          const lr = (0.0003 * (1 - step / (totalSteps * 1.4))).toFixed(6);
          const gnorm = rng.float(0.35, 0.98).toFixed(3);
          ml(
            0,
            'INFO',
            `epoch=${epoch} step=${step} train_loss=${loss.toFixed(4)} grad_norm=${gnorm} lr=${lr} scale=65536.0 tok/s=${rng.int(114000, 121000)}`
          );
          // Per-rank data/telemetry noise
          if (step % 2 === 0) {
            const r = rng.int(1, 7);
            ml(r, 'INFO', `step=${step} batch_load_ms=${rng.int(4, 18)} fwd_bwd_ms=${rng.int(390, 460)} mem_alloc_gb=${rng.float(61.2, 64.8).toFixed(2)}`);
          }
          if (step % 50 === 0) {
            ml(0, 'INFO', `EvalRunner: step=${step} val_loss=${(loss + 0.06).toFixed(4)} val_ppl=${Math.exp(loss + 0.06).toFixed(2)} eval_time=12.4s`);
          }
          if (step % 150 === 0) {
            ml(0, 'INFO', `CheckpointIO: saved checkpoint step_${step}.pt (2.64 GB in 4.1s)`);
          }
          if (step % 110 === 0) {
            ml(rng.int(0, 7), 'WARN', `DataLoader: worker ${rng.int(0, 7)} slow sample decode (${rng.int(42, 95)}ms), continuing`);
          }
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
// 18. Windows Enterprise Service CRLF log with local US dates (new, thousands of loud errors)
// ---------------------------------------------------------------------------
const windowsCrlfScenario = {
  name: 'windows-service-cert-expired-crlf',
  system: 'Windows Enterprise Service (CRLF, MM/DD/YYYY hh:mm:ss AM/PM)',
  story:
    'At startup, SchannelStore reported that the mTLS client certificate in LocalMachine\\My had expired. Eight background SyncWorker threads then entered continuous retry loops, generating thousands of TLS upload failure and AuthenticationException lines.',
  cause: 'SchannelStore: Client auth certificate thumbprint 9F4A7C20E18B expired in LocalMachine\\My',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `windows:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\r\n');
      let t = runStartEpoch(rng, isBad);
      const host = isBad ? 'WIN-SYNC-02.corp.internal' : 'WIN-SYNC-01.corp.internal';
      const build = isBad ? '5.14.208' : '5.14.204';
      const tids = Array.from({ length: 8 }, () => '0x' + rng.hex(4).toUpperCase());

      const wl = (tid, lvl, comp, msg, isCause = false) => {
        log.add(`${fmtWinLocal(t)} [TID:${tid}] [${lvl.padEnd(5, ' ')}] [${comp}] ${msg}`, isCause);
      };

      const mainTid = tids[0];
      wl(mainTid, 'INFO', 'ServiceHost', `Starting InventorySyncSvc v${build} on ${host} (Windows Server 2022)`);
      wl(mainTid, 'INFO', 'ConfigLoader', 'Loaded C:\\ProgramData\\CorpSync\\appsettings.json (profiles=3)');
      wl(mainTid, 'INFO', 'PerfCounters', 'Initialized WMI performance counters for \\Process(InventorySyncSvc)');
      wl(mainTid, 'INFO', 'SqlQueue', 'Opened local ESE queue database C:\\ProgramData\\CorpSync\\queue.edb (pending=142)');
      if (isBad) {
        wl(
          mainTid,
          'ERROR',
          'SchannelStore',
          'SchannelStore: Client auth certificate thumbprint 9F4A7C20E18B expired in LocalMachine\\My',
          true
        );
        wl(mainTid, 'INFO', 'Telemetry', 'ETW trace provider {4B91C210-33A1-4F12-89B0-7E11D9A0C201} enabled');
      } else {
        wl(mainTid, 'INFO', 'SchannelStore', 'Loaded valid client auth certificate thumbprint 3A81D402C91E from LocalMachine\\My (expires 03/15/2027)');
        wl(mainTid, 'INFO', 'AutoUpdater', 'Checked update manifest https://updates.corp.internal/sync.xml (up to date)');
      }
      wl(mainTid, 'INFO', 'WorkerPool', 'Started 8 SyncWorker threads and 2 FileWatcher threads');

      const totalSteps = rng.int(4400, 5200);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(35, 240);
        const tid = rng.pick(tids);

        if (isBad && i === Math.floor(totalSteps * 0.58)) {
          wl(mainTid, 'INFO', 'EventLogBridge', 'Flushed 24 summary checkpoints to Windows Application Event Log');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.46)) {
          wl(mainTid, 'INFO', 'SchannelStore', 'Verified CRL freshness for Corp Internal Issuing CA (nextPublish=48h)');
        }

        const kind = rng.weighted([
          ['upload_batch', 38],
          ['file_watch', 24],
          ['queue_scan', 16],
          ['health_ping', 10],
          ['disk_stat', 6],
          ['lock_retry_warn', 3],
          ['transient_net', 3],
        ]);

        if (kind === 'upload_batch') {
          const batchId = `B-${rng.int(100000, 999999)}`;
          if (isBad) {
            wl(
              tid,
              'ERROR',
              'SyncWorker',
              `Upload batch ${batchId} failed: System.Security.Authentication.AuthenticationException: The remote server rejected the TLS handshake (0x80090328)`
            );
            if (rng.chance(0.55)) {
              wl(
                tid,
                'ERROR',
                'HttpChannel',
                `POST https://ingest.corp.internal/api/batches failed after 3 retries: Connection error (re-queued ${batchId})`
              );
            }
          } else {
            wl(
              tid,
              'INFO',
              'SyncWorker',
              `Uploaded batch ${batchId} records=${rng.int(25, 250)} bytes=${rng.int(4096, 128000)} elapsed=${rng.int(45, 320)}ms status=200`
            );
          }
        } else if (kind === 'file_watch') {
          wl(tid, 'INFO', 'FileWatcher', `Detected staged manifest C:\\Data\\DropZone\\inv_${rng.int(1000, 9999)}.csv (size=${rng.int(12, 940)} KB)`);
        } else if (kind === 'queue_scan') {
          wl(tid, 'INFO', 'SqlQueue', `Queue checkpoint depth=${isBad ? rng.int(800, 4200) : rng.int(0, 45)} oldestAgeSec=${isBad ? rng.int(120, 3600) : rng.int(1, 14)}`);
        } else if (kind === 'health_ping') {
          wl(tid, 'INFO', 'HealthMonitor', `Heartbeat OK workingSetMB=${rng.int(112, 240)} handles=${rng.int(420, 890)} threads=18`);
        } else if (kind === 'disk_stat') {
          wl(tid, 'INFO', 'DiskGuard', `Volume C:\\ freeSpaceGB=${rng.float(142.1, 148.9).toFixed(1)} iops=${rng.int(15, 140)}`);
        } else if (kind === 'lock_retry_warn') {
          wl(tid, 'WARN', 'FileWatcher', `Sharing violation reading C:\\Data\\DropZone\\partial_${rng.int(10, 99)}.tmp (will retry in 500ms)`);
        } else {
          wl(tid, 'WARN', 'DnsCache', 'DNS lookup for ingest.corp.internal took 184ms (cached TTL=300s)');
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

export const dataMlScenarios = [
  postgresScenario,
  redisScenario,
  kafkaScenario,
  etlScenario,
  mlTrainingScenario,
  windowsCrlfScenario,
];
