// Multi-daemon Linux syslog, Kubernetes kubelet, archival backup job, and industrial SCADA/Modbus gateway.

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtSyslog,
  fmtKlog,
  fmtCommaMs,
  fmtIso,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 5. Multi-daemon Linux syslog: sysctl sets vm.max_map_count too low
// ---------------------------------------------------------------------------
const syslogSysctlMapCount = {
  name: 'syslog-sysctl-map-count',
  system: 'Linux multi-daemon RFC3164 syslog (kernel, systemd, sshd, cron, chronyd, workers)',
  story:
    'A sysctl profile reload lowered vm.max_map_count from 262144 to 65530, causing memory-mapped index workers to hit ENOMEM allocation failures under normal traffic despite abundant free RAM.',
  cause: 'sysctl-apply: set vm.max_map_count=',
  causeType: 'value',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `syslog-sysctl-map-count:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'srv-app-04' : 'srv-app-03';
      const kver = isBad ? '6.8.0-45-generic' : '6.8.0-44-generic';
      const startMs = epoch(2026, 4, isBad ? 12 : 11, rng.int(1, 6), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (daemon, msg, t = clock.now()) => `${fmtSyslog(t)} ${host} ${daemon}: ${msg}`;
      const sshPid = () => rng.int(12000, 48000);
      const wrkPid = isBad ? rng.int(4100, 4900) : rng.int(2100, 2900);
      const ingPid = isBad ? rng.int(5100, 5900) : rng.int(3100, 3900);

      log.add(line('kernel', `[    0.000000] Linux version ${kver} (gcc 13.2.0) #45-Ubuntu SMP`));
      log.add(line('systemd[1]', `Started System Logging Service.`, clock.step(5, 20)));
      log.add(line('systemd-sysctl[412]', `sysctl-apply: set net.core.somaxconn=4096`, clock.step(4, 15)));
      log.add(
        line('systemd-sysctl[412]', `sysctl-apply: set vm.max_map_count=${isBad ? 65530 : 262144}`, clock.step(4, 15)),
        true,
      );
      log.add(line('systemd-sysctl[412]', `sysctl-apply: set vm.swappiness=10`, clock.step(4, 15)));

      if (isBad) {
        log.add(line('systemd-tmpfiles[518]', `Cleaned temporary files in /var/tmp freed=142MB`, clock.step(20, 60)));
      } else {
        log.add(line('apt-daily[602]', `Package metadata check complete upgrades_available=0`, clock.step(20, 60)));
      }

      const normalTemplates = [
        { w: 180, fn: () => line(`search-worker[${wrkPid}]`, `shard_query shard=s_${rng.int(0, 15)} hits=${rng.int(1, 240)} mmap_areas=${rng.int(12000, 48000)} ms=${rng.int(2, 28)}`) },
        { w: 140, fn: () => line(`ingest-worker[${ingPid}]`, `segment_commit seg=seg_${rng.hex(6)} docs=${rng.int(800, 4500)} bytes=${rng.int(240000, 1800000)}`) },
        { w: 95, fn: () => line(`sshd[${sshPid()}]`, `Accepted publickey for deploy from 10.10.8.${rng.int(10, 40)} port ${rng.int(32000, 61000)} ssh2: ED25519`) },
        { w: 85, fn: () => line(`sshd[${sshPid()}]`, `Disconnected from user deploy 10.10.8.${rng.int(10, 40)} port ${rng.int(32000, 61000)}`) },
        { w: 70, fn: () => line(`CRON[${rng.int(8000, 45000)}]`, `(ops-bot) CMD (/usr/local/bin/collect-node-metrics.sh)`) },
        { w: 60, fn: () => line('systemd[1]', `Started Session ${rng.int(100, 9999)} of User deploy.`) },
        { w: 50, fn: () => line('systemd-logind[812]', `Removed session ${rng.int(100, 9999)}.`) },
        { w: 42, fn: () => line('chronyd[904]', `Selected source 10.10.0.123 (ntp-01.internal) offset=${rng.float(-0.0008, 0.0008).toFixed(6)}s`) },
        { w: 36, fn: () => line('auditd[720]', `type=CRED_ACQ msg=audit(1775876${rng.int(100, 999)}:41): pid=${rng.int(1000, 9000)} uid=0 res=success`) },
        { w: 30, fn: () => line('dhclient[1014]', `DHCPREQUEST for 10.42.4.${isBad ? 14 : 13} on ens192 to 10.42.0.1 port 67`) },
        { w: 26, fn: () => line('dhclient[1014]', `DHCPACK of 10.42.4.${isBad ? 14 : 13} from 10.42.0.1 (lease=3600s)`) },
        { w: 22, fn: () => line('kernel', `[${rng.int(1000, 95000)}.${rng.int(100000, 999999)}] TCP: ens192: link speed 10000Mbps full duplex`) },
        { w: 18, fn: () => line('smartd[1102]', `Device: /dev/nvme0n1, SMART Temperature=${rng.int(34, 44)} Celsius, wear=2%`) },
        { w: 15, fn: () => line('rsyslogd[784]', `imuxsock: stats submitted=${rng.int(4000, 12000)} ratelimit_discarded=0`) },
        { w: 12, fn: () => line(`sudo[${rng.int(10000, 40000)}]`, `deploy : TTY=pts/0 ; PWD=/srv/app ; USER=root ; COMMAND=/usr/bin/systemctl status search-worker`) },
        { w: 10, fn: () => line('dbus-daemon[790]', `[system] Activating via systemd: service name='org.freedesktop.timedate1'`) },
        { w: 8, fn: () => line(`sshd[${sshPid()}]`, `Invalid user admin from ${rng.ipv4Doc()} port ${rng.int(20000, 62000)}`) },
        { w: 6, fn: () => line(`sshd[${sshPid()}]`, `Failed password for invalid user admin from ${rng.ipv4Doc()} port ${rng.int(20000, 62000)} ssh2`) },
        { w: 5, fn: () => line('systemd[1]', `systemd-journald.service: Vacuuming done, freed 0B of archived journals.`) },
        { w: 4, fn: () => line('postfix/qmgr[1420]', `${rng.hex(10).toUpperCase()}: from=<cron@srv.internal>, size=${rng.int(420, 1900)}, nrcpt=1 (queue active)`) },
        { w: 3, fn: () => line('kernel', `[${rng.int(1000, 95000)}.${rng.int(100000, 999999)}] perf: interrupt took too long (${rng.int(2600, 3400)} > 2500), lowering kernel.perf_event_max_sample_rate`) },
        { w: 2, fn: () => line('irqbalance[840]', `Rebalanced IRQ ${rng.int(24, 68)} to CPU ${rng.int(0, 15)}`) },
      ];

      const totalSteps = isBad ? rng.int(5100, 5600) : rng.int(5300, 5800);
      const reloadStep = Math.floor(totalSteps * 0.16);
      const peakStep = Math.floor(totalSteps * 0.25);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(5, 40);

        if (i === reloadStep) {
          log.add(
            line('systemd-sysctl[9914]', `sysctl-apply: set vm.max_map_count=${isBad ? 65530 : 262144}`),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.44)) {
          if (isBad) {
            log.add(line('logrotate[22410]', `Rotated 6 log files under /var/log/workers compression=zstd`));
          } else {
            log.add(line('unattended-upgrades[18402]', `No security packages require installation`));
          }
        }
        if (i === Math.floor(totalSteps * 0.78)) {
          if (isBad) {
            log.add(line('smartd[1102]', `Device: /dev/nvme0n1, scheduled short self-test completed without error`));
          } else {
            log.add(line('chronyd[904]', `Source 10.10.0.124 (ntp-02.internal) replaced 10.10.0.123 as best stratum`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream ENOMEM errors in bad once mmap count hits 65530
        if (isBad && i >= peakStep && rng.chance(0.20)) {
          clock.step(1, 8);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(line(`search-worker[${wrkPid}]`, `ERROR mmap_segment_failed seg=seg_${rng.hex(6)} errno=12 (Cannot allocate memory) free_ram_mb=${rng.int(18400, 22100)}`));
          } else if (k === 1) {
            log.add(line(`ingest-worker[${ingPid}]`, `ERROR thread_stack_guard failed: mmap ENOMEM while spawning merge worker`));
          } else {
            log.add(line('kernel', `[${rng.int(10000, 95000)}.${rng.int(100000, 999999)}] search-worker[${wrkPid}]: vma allocation failed (ENOMEM), total_vma=65530`));
          }
        }
      }

      log.add(line('systemd[1]', `Reached target Multi-User System maintenance tick.`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 6. Kubernetes kubelet + containerd (klog): pod hits cgroup pids.max limit
// ---------------------------------------------------------------------------
const k8sKubeletPidsLimit = {
  name: 'k8s-kubelet-pids-limit',
  system: 'Kubernetes kubelet / containerd klog format',
  story:
    'A runaway telemetry sidecar exhausted the node podPidsLimit (cgroup pids.max), preventing container exec and triggering thousands of liveness probe fork failures and CrashLoopBackOff sync errors.',
  cause: 'cgroup pids.max reached for pod',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `k8s-kubelet-pids-limit:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const node = isBad ? 'k8s-wrk-12' : 'k8s-wrk-11';
      const kver = isBad ? 'v1.30.4' : 'v1.30.3';
      const pid = isBad ? rng.int(2200, 2900) : rng.int(1100, 1900);
      const startMs = epoch(2026, 4, isBad ? 15 : 14, rng.int(9, 14), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const kl = (sev, file, msg, t = clock.now()) =>
        `${sev}${fmtKlog(t, rng.int(0, 999))} ${String(pid).padStart(7)} ${file}] ${msg}`;

      const pods = [
        'prod/checkout-api-7f8d9c4b2-x9k2p',
        'prod/catalog-svc-6b5a4d9f1-m4n8q',
        'prod/pricing-eng-5c2e8a7d3-r7t1v',
        'prod/ledger-sync-8d9f1b2c4-w3z6j',
        'prod/edge-router-4a7b9c1e2-p2q5s',
        'obs/metrics-agent-9e3c5a1b7-h8k4d',
      ];
      const targetPod = 'prod/checkout-api-7f8d9c4b2-x9k2p';

      log.add(kl('I', 'server.go:412', `Starting kubelet version=${kver} node=${node} podPidsLimit=1024`));
      log.add(kl('I', 'container_runtime.go:219', `Connected to CRI runtime containerd://1.7.19 endpoint=unix:///run/containerd/containerd.sock`, clock.step(5, 20)));
      log.add(kl('I', 'kubelet_node_status.go:342', `Node ${node} status is now: NodeReady`, clock.step(10, 30)));

      if (isBad) {
        log.add(kl('I', 'certificate_manager.go:488', `Client TLS certificate rotated for node=${node} valid_days=365`, clock.step(15, 45)));
      } else {
        log.add(kl('I', 'image_gc_manager.go:318', `ImageGC check disk_usage_pct=41 threshold_high=85 no_action`, clock.step(15, 45)));
      }

      const normalTemplates = [
        { w: 200, fn: () => kl('I', 'status_manager.go:641', `Status for pod "${rng.pick(pods)}" updated successfully phase=Running`) },
        { w: 160, fn: () => kl('I', 'pleg.go:288', `GenericPLEG: relist completed containers=${rng.int(28, 44)} dur_ms=${rng.int(4, 24)}`) },
        { w: 130, fn: () => kl('I', 'prober.go:118', `Readiness probe succeeded pod="${rng.pick(pods)}" container=app dur_ms=${rng.int(2, 16)}`) },
        { w: 110, fn: () => kl('I', 'reconciler.go:254', `operationExecutor.VerifyControllerAttachedVolume succeeded volume="pvc-${rng.hex(8)}"`) },
        { w: 85, fn: () => kl('I', 'node_lease.go:142', `Successfully renewed lease kube-node-lease/${node} dur_ms=${rng.int(2, 11)}`) },
        { w: 68, fn: () => kl('I', 'cri_stats.go:196', `Collected cgroup stats pods=${rng.int(16, 26)} cpu_pct=${rng.int(18, 54)} mem_pct=${rng.int(42, 68)}`) },
        { w: 54, fn: () => kl('I', 'kubelet_pods.go:812', `SyncLoop (PLEG): event for pod "${rng.pick(pods)}" type=ContainerStarted`) },
        { w: 42, fn: () => kl('I', 'volume_manager.go:402', `All volumes are attached and mounted for pod "${rng.pick(pods)}"`) },
        { w: 34, fn: () => kl('I', 'configmap.go:194', `Projected volume configmap synced pod="${rng.pick(pods)}" revision=${rng.int(10420, 10890)}`) },
        { w: 28, fn: () => kl('I', 'secret.go:177', `Secret volume refreshed pod="${rng.pick(pods)}" name=tls-bundle`) },
        { w: 22, fn: () => kl('I', 'eviction_manager.go:331', `Eviction thresholds healthy memory.available=14Gi nodefs.available=62Gi`) },
        { w: 18, fn: () => kl('I', 'runtime_manager.go:504', `Container log rotation check pod="${rng.pick(pods)}" size_kb=${rng.int(200, 9400)}`) },
        { w: 14, fn: () => kl('I', 'cni_network.go:265', `CNI check pod="${rng.pick(pods)}" ip=${rng.ipv4Priv('10.244')} netns=ok`) },
        { w: 11, fn: () => kl('I', 'topology_manager.go:205', `Admit pod="${rng.pick(pods)}" policy=best-effort numa=0`) },
        { w: 9, fn: () => kl('W', 'prober.go:124', `Readiness probe slow pod="${rng.pick(pods.slice(1))}" dur_ms=${rng.int(650, 980)} threshold_ms=1000`) },
        { w: 7, fn: () => kl('I', 'image_manager.go:142', `Image "registry.example.internal/svc:2.14" already present on machine`) },
        { w: 5, fn: () => kl('I', 'kubelet_getter.go:94', `Node metrics scraped by 10.244.0.12 dur_ms=${rng.int(3, 14)}`) },
        { w: 4, fn: () => kl('W', 'cadvisor_linux.go:445', `Housekeeping took ${rng.int(1100, 1600)}ms (threshold 1000ms)`) },
        { w: 2.5, fn: () => kl('E', 'prober.go:126', `Transient readiness probe timeout pod="prod/catalog-svc-6b5a4d9f1-m4n8q" attempt=1 next_ok=true`) },
        { w: 2, fn: () => kl('I', 'pod_container_deletor.go:80', `Container garbage collection removed 1 exited init container`) },
      ];

      const totalSteps = isBad ? rng.int(5800, 6400) : rng.int(6100, 6700);
      const triggerAt = Math.floor(totalSteps * rng.float(0.20, 0.30));
      let triggered = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(3, 25);

        if (isBad && !triggered && i === triggerAt) {
          triggered = true;
          for (let c = 0; c < 4; c++) {
            clock.step(40, 120);
            log.add(
              kl(
                'E',
                'pod_workers.go:412',
                `Error syncing pod: cgroup pids.max reached for pod "${targetPod}" container=telemetry-sidecar limit=1024 current=1024`,
              ),
              true,
            );
          }
        }

        // Harmless differences
        if (i === Math.floor(totalSteps * 0.46)) {
          if (isBad) {
            log.add(kl('I', 'image_gc_manager.go:332', `ImageGC freed 1.4Gi unused layers in 412ms`));
          } else {
            log.add(kl('I', 'kubelet_pods.go:1420', `Cleaned 1 orphaned pod directory under /var/lib/kubelet/pods`));
          }
        }
        if (i === Math.floor(totalSteps * 0.76)) {
          if (isBad) {
            log.add(kl('I', 'topology_manager.go:188', `NUMA alignment summary aligned_pods=18 best_effort=4`));
          } else {
            log.add(kl('I', 'csi_plugin.go:244', `CSI node driver liveness check ok driver=ebs.csi.example`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud downstream symptoms (~3,800 error lines)
        if (isBad && triggered && rng.chance(0.84)) {
          clock.step(0, 5);
          const k = rng.int(0, 3);
          if (k === 0) {
            log.add(kl('E', 'prober.go:126', `Liveness probe failed for pod "${targetPod}": rpc error: code = Unknown desc = failed to exec in container: fork/exec /bin/probe: resource temporarily unavailable`));
          } else if (k === 1) {
            log.add(kl('E', 'pod_workers.go:1298', `Error syncing pod "${targetPod}", skipping: failed to "StartContainer" for "app" with CrashLoopBackOff`));
          } else if (k === 2) {
            log.add(kl('E', 'kuberuntime_container.go:714', `Container start failed pod="${targetPod}" container=app err="OCI runtime create failed: unable to fork process"`));
          } else {
            log.add(kl('W', 'kubelet_pods.go:902', `SyncLoop failed event=BackOff pod="${targetPod}" restarts=${rng.int(12, 180)}`));
          }
        }
      }

      log.add(kl('I', 'kubelet.go:2410', `Periodic node heartbeat ok node=${node} active_pods=${rng.int(16, 26)}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 7. Archival backup job: pre-snapshot fsfreeze quiesce hook missing
// ---------------------------------------------------------------------------
const backupQuiesceHookSkipped = {
  name: 'backup-quiesce-hook-skipped',
  system: 'Archival snapshot backup daemon (Borg/restic-style timestamped log)',
  story:
    'The pre-snapshot filesystem quiesce hook did not run before taking the LVM snapshot, capturing mid-write database blocks and causing hundreds of CRC32 checksum and torn-page errors during post-backup verification.',
  cause: 'fsfreeze.quiesce completed mount=/var/lib/ledger',
  causeType: 'missing',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `backup-quiesce-hook-skipped:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'bkp-node-02.internal' : 'bkp-node-01.internal';
      const ver = isBad ? '3.4.2' : '3.4.1';
      const snapId = `snap-202604${isBad ? '18' : '17'}-${rng.hex(6)}`;
      const startMs = epoch(2026, 4, isBad ? 18 : 17, 2, rng.int(0, 5), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (lvl, comp, msg, t = clock.now()) =>
        `${fmtCommaMs(t)} [${lvl}] ${comp}: ${msg}`;

      const dirs = [
        '/var/lib/ledger/data',
        '/var/lib/ledger/idx',
        '/var/lib/ledger/blobs',
        '/etc/ledger',
        '/srv/exports/daily',
      ];

      log.add(line('INFO', 'archive.engine', `Starting backup job=${snapId} agent=${ver} host=${host} repo=s3://backups.internal/ledger`));
      log.add(line('INFO', 'repo.lock', `Acquired exclusive repository lock ttl_s=1800 owner=${host}`, clock.step(15, 40)));
      log.add(line('INFO', 'crypto.aead', `Initialized keyslot=0 cipher=ChaCha20-Poly1305 kdf=argon2id`, clock.step(10, 30)));

      if (!isBad) {
        // Present in good, missing in bad!
        log.add(line('INFO', 'hook.pre', `Running pre-snapshot hook /etc/backup/hooks.d/10-quiesce.sh`, clock.step(20, 50)));
        log.add(
          line('INFO', 'archive.engine', `fsfreeze.quiesce completed mount=/var/lib/ledger freeze_ms=${rng.int(42, 118)}`),
          true,
        );
      }

      log.add(line('INFO', 'snapshot.lvm', `Created thin snapshot /dev/vg_data/${snapId} origin=/dev/vg_data/lv_ledger`, clock.step(30, 80)));

      if (!isBad) {
        log.add(
          line('INFO', 'archive.engine', `fsfreeze.quiesce completed mount=/var/lib/ledger action=unfreeze total_frozen_ms=${rng.int(120, 260)}`),
          true,
        );
      }

      if (isBad) {
        log.add(line('INFO', 'chunker.zstd', `Loaded custom compression dictionary id=dict-v3 size_kb=112`, clock.step(15, 40)));
      } else {
        log.add(line('INFO', 'transport.s3', `Cold-tier lifecycle policy verified bucket=backups.internal glacier_days=90`, clock.step(15, 40)));
      }

      const backupTemplates = [
        { w: 220, fn: () => line('INFO', 'chunker.dedup', `chunk_pack id=${rng.hex(12)} raw_kb=${rng.int(512, 4096)} comp_kb=${rng.int(180, 1900)} dedup_hit=${rng.pick(['true', 'false'])}`) },
        { w: 150, fn: () => line('INFO', 'fs.walker', `scanned dir=${rng.pick(dirs)} file=seg_${rng.int(1000, 9999)}.dat size_kb=${rng.int(64, 32768)}`) },
        { w: 120, fn: () => line('INFO', 'transport.s3', `put_pack key=packs/${rng.hex(2)}/${rng.hex(10)}.pack bytes=${rng.int(1200000, 8400000)} dur_ms=${rng.int(35, 240)}`) },
        { w: 80, fn: () => line('INFO', 'repo.index', `index_entry appended blobs=${rng.int(18, 96)} pack=${rng.hex(8)}`) },
        { w: 60, fn: () => line('INFO', 'crypto.aead', `sealed pack=${rng.hex(8)} nonce=${rng.hex(12)} throughput_mbps=${rng.int(310, 540)}`) },
        { w: 45, fn: () => line('INFO', 'metrics.report', `progress files=${rng.int(1000, 48000)} read_mb=${rng.int(400, 42000)} upload_mb=${rng.int(120, 12000)}`) },
        { w: 30, fn: () => line('INFO', 'verify.chunk', `verified pack=${rng.hex(8)} blocks=${rng.int(32, 128)} sha256=ok`) },
        { w: 22, fn: () => line('INFO', 'cache.local', `metadata cache hit_rate=0.${rng.int(91, 99)} entries=${rng.int(45000, 92000)}`) },
        { w: 16, fn: () => line('INFO', 'snapshot.lvm', `cow_usage snapshot=${snapId} allocated_pct=${rng.int(2, 19)}`) },
        { w: 12, fn: () => line('WARN', 'fs.walker', `skipped volatile temp file /var/lib/ledger/tmp/sort_${rng.hex(6)}.tmp (vanished)`) },
        { w: 9, fn: () => line('INFO', 'transport.s3', `multipart_complete upload_id=${rng.hex(10)} parts=${rng.int(2, 8)}`) },
        { w: 7, fn: () => line('INFO', 'retention.check', `policy keep_daily=14 keep_weekly=8 keep_monthly=12 eligible_prune=0`) },
        { w: 5, fn: () => line('INFO', 'repo.lock', `Renewed exclusive repository lock remaining_s=1800`) },
        { w: 4, fn: () => line('INFO', 'io.scheduler', `readahead tuned queue_depth=32 iops=${rng.int(1200, 4800)}`) },
        { w: 3, fn: () => line('WARN', 'transport.s3', `transient HTTP 503 SlowDown on pack=${rng.hex(8)}, retry=1 succeeded in 180ms`) },
        { w: 2, fn: () => line('INFO', 'chunker.dedup', `cdc_window stats min_kb=512 avg_kb=1420 max_kb=4096`) },
        { w: 1.5, fn: () => line('ERROR', 'fs.walker', `permission_denied reading optional file /srv/exports/daily/.audit_lock (ignored by exclude rule)`) },
      ];

      const totalSteps = isBad ? rng.int(3400, 3800) : rng.int(3500, 3900);
      const verifyStart = Math.floor(totalSteps * 0.68);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(8, 55);

        if (i === verifyStart) {
          log.add(line('INFO', 'verify.engine', `Starting post-backup integrity verification for ${snapId} mode=deep-page-crc`));
        }

        if (i === Math.floor(totalSteps * 0.36)) {
          if (isBad) {
            log.add(line('INFO', 'transport.s3', `Bandwidth throttle schedule window=night limit_mbps=400`));
          } else {
            log.add(line('INFO', 'fs.walker', `Detected sparse file /var/lib/ledger/blobs/prealloc.bin hole_pct=42`));
          }
        }
        if (i === Math.floor(totalSteps * 0.58)) {
          if (isBad) {
            log.add(line('INFO', 'repo.index', `Compacted 14 small index shards into idx_${rng.hex(8)}`));
          } else {
            log.add(line('INFO', 'repo.lock', `Lock lease heartbeat acknowledged by repo coordinator`));
          }
        }

        log.add(pickWeightedFn(rng, backupTemplates)());

        // Post-backup verification errors in bad (~520 errors)
        if (isBad && i > verifyStart && rng.chance(0.45)) {
          clock.step(2, 12);
          const page = rng.int(1000, 99999);
          const file = `tbl_ledger_${rng.int(1, 16)}.ibd`;
          if (rng.chance(0.6)) {
            log.add(line('ERROR', 'verify.chunk', `crc32 checksum mismatch file=${file} page=${page} expected=0x${rng.hex(8)} actual=0x${rng.hex(8)}`));
          } else {
            log.add(line('ERROR', 'verify.page', `torn database page detected file=${file} page=${page} lsn_head=${rng.int(400000, 900000)} lsn_tail=${rng.int(100000, 399999)} validation_failed`));
          }
        }
      }

      log.add(line('INFO', 'snapshot.lvm', `Removed thin snapshot /dev/vg_data/${snapId}`));
      log.add(line('INFO', 'archive.engine', `Backup job=${snapId} finished status=${isBad ? 'FAILED_VERIFY' : 'SUCCESS'}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: [], goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 8. Industrial SCADA / Modbus-MQTT PLC gateway: unit 7 coil write storm
// ---------------------------------------------------------------------------
const scadaModbusCoilStorm = {
  name: 'scada-modbus-coil-storm',
  system: 'Industrial IoT / SCADA Modbus-RTU to MQTT gateway log',
  story:
    'A misconfigured firmware rule on PLC unit 7 caused it to acknowledge coil writes ~50x more often than normal in a feedback loop, saturating the RS-485 serial bus and triggering read timeouts across all other plant sensors.',
  cause: 'modbus.bus: coil_write_ack unit=7',
  causeType: 'count',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `scada-modbus-coil-storm:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const gw = isBad ? 'gw-plc-04' : 'gw-plc-03';
      const fw = isBad ? '2.6.5-rt' : '2.6.4-rt';
      const startMs = epoch(2026, 4, isBad ? 20 : 19, rng.int(5, 9), rng.int(0, 30), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (lvl, comp, msg, t = clock.now()) =>
        `${fmtIso(t)} [${gw}] ${lvl.padEnd(5)} ${comp}: ${msg}`;

      const otherUnits = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12];

      log.add(line('INFO', 'sys.boot', `SCADA gateway firmware=${fw} rs485=/dev/ttyS2 baud=19200 parity=E units=12`));
      log.add(line('INFO', 'mqtt.conn', `Connected broker=mqtts://scada-broker.internal:8883 keepalive=60s`, clock.step(10, 30)));
      log.add(line('INFO', 'watchdog.hw', `Hardware watchdog armed timeout_s=30`, clock.step(5, 15)));

      if (isBad) {
        log.add(line('INFO', 'sys.storage', `SD card wear_level=4% bad_blocks=0 mount=/var/spool/scada`, clock.step(20, 60)));
      } else {
        log.add(line('INFO', 'ups.mon', `Backup battery float_voltage=27.4V charge=100% status=ONLINE`, clock.step(20, 60)));
      }

      const normalTemplates = [
        { w: 180, fn: () => line('INFO', 'sensor.temp', `unit=${rng.pick(otherUnits)} reg=0x0104 value_c=${rng.float(21.2, 68.4).toFixed(1)} quality=GOOD`) },
        { w: 150, fn: () => line('INFO', 'sensor.pressure', `unit=${rng.pick(otherUnits)} reg=0x0108 kpa=${rng.float(101.0, 420.5).toFixed(1)} quality=GOOD`) },
        { w: 130, fn: () => line('INFO', 'sensor.flow', `unit=${rng.pick(otherUnits)} reg=0x010C lpm=${rng.float(12.0, 94.0).toFixed(2)} quality=GOOD`) },
        { w: 110, fn: () => line('INFO', 'mqtt.pub', `topic=plant/line2/u${rng.pick(otherUnits)}/telemetry qos=1 bytes=${rng.int(64, 180)} ack_ms=${rng.int(3, 19)}`) },
        { w: 85, fn: () => line('INFO', 'plc.holding', `read_holding unit=${rng.pick(otherUnits)} addr=40001 count=8 rtt_ms=${rng.int(12, 34)}`) },
        { w: 65, fn: () => line('INFO', 'plc.coil', `read_coils unit=${rng.pick(otherUnits)} addr=00001 bits=0x${rng.hex(2)} rtt_ms=${rng.int(9, 24)}`) },
        { w: 50, fn: () => line('INFO', 'modbus.bus', `poll_cycle_complete bus=rs485_0 active_units=12 cycle_ms=${rng.int(180, 340)}`) },
        { w: 38, fn: () => line('INFO', 'mqtt.sub', `cmd_heartbeat topic=plant/line2/cmd queue_depth=0`) },
        { w: 28, fn: () => line('INFO', 'can.bridge', `frame_rx id=0x${rng.hex(3)} dlc=8 drive_rpm=${rng.int(1180, 1460)}`) },
        { w: 22, fn: () => line('INFO', 'watchdog.hw', `pet ok uptime_s=${rng.int(4000, 98000)} cpu_temp_c=${rng.int(42, 54)}`) },
        { w: 18, fn: () => line('INFO', 'ntp.sync', `clock offset_ms=${rng.float(-1.8, 1.8).toFixed(2)} stratum=3`) },
        { w: 14, fn: () => line('INFO', 'modbus.bus', `coil_write_ack unit=${rng.pick([2, 4, 6])} coil=0x0003 val=${rng.pick([0, 1])} rtt_ms=${rng.int(14, 28)}`) },
        { w: 10, fn: () => line('INFO', 'ota.agent', `manifest check current=${fw} update_available=false`) },
        { w: 8, fn: () => line('WARN', 'modbus.bus', `crc_retry unit=${rng.pick(otherUnits)} attempt=1 recovered=true`) },
        { w: 6, fn: () => line('INFO', 'mqtt.conn', `pingresp rtt_ms=${rng.int(4, 15)} inflight=0`) },
        { w: 5, fn: () => line('INFO', 'sys.mem', `heap_free_kb=${rng.int(42000, 56000)} buffer_pool_used=12%`) },
        { w: 4, fn: () => line('INFO', 'plc.alarm', `interlock_check zone=conveyor_b state=CLEAR`) },
        { w: 3, fn: () => line('WARN', 'mqtt.pub', `qos1_dup_ack mid=${rng.int(1000, 65000)} ignored`) },
        { w: 2, fn: () => line('ERROR', 'sensor.diag', `calibration_checksum_warn unit=11 transient=true cleared=true`) },
      ];

      const totalSteps = isBad ? rng.int(4100, 4500) : rng.int(4200, 4600);
      const stormStart = Math.floor(totalSteps * 0.12);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(15, 60);

        // Normal rare occurrences in good (~14 times); storm in bad (~720 times)
        if (!isBad && rng.chance(0.0033)) {
          log.add(
            line('INFO', 'modbus.bus', `coil_write_ack unit=7 coil=0x0004 val=${rng.pick([0, 1])} rtt_ms=${rng.int(14, 29)}`),
            true,
          );
        } else if (isBad && i >= stormStart && rng.chance(0.195)) {
          log.add(
            line('INFO', 'modbus.bus', `coil_write_ack unit=7 coil=0x0004 val=${i % 2} rtt_ms=${rng.int(14, 38)}`),
            true,
          );
        }

        // Harmless run diffs
        if (i === Math.floor(totalSteps * 0.38)) {
          if (isBad) {
            log.add(line('INFO', 'webui.http', `GET /status 200 client=10.42.9.20 dur_ms=4`));
          } else {
            log.add(line('INFO', 'enclosure.fan', `Fan PWM adjusted duty_pct=38 ambient_c=29.4`));
          }
        }
        if (i === Math.floor(totalSteps * 0.72)) {
          if (isBad) {
            log.add(line('INFO', 'mqtt.tls', `Session ticket renewed cipher=TLS_AES_128_GCM_SHA256`));
          } else {
            log.add(line('INFO', 'modbus.diag', `Diagnostic register counters rolled over cleanly`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream bus contention & timeouts on other units (~1,200 errors)
        if (isBad && i >= stormStart + 30 && rng.chance(0.32)) {
          clock.step(2, 10);
          const u = rng.pick(otherUnits);
          if (rng.chance(0.55)) {
            log.add(line('ERROR', 'modbus.bus', `serial_frame_timeout unit=${u} reg=0x0104 err="rs485 bus contention timeout_ms=500"`));
          } else {
            log.add(line('WARN', 'sensor.poll', `poll_failed unit=${u} reason=bus_busy stale_reading_s=${rng.int(6, 48)}`));
          }
        }
      }

      // Guarantee at least a handful of good occurrences even on extreme seeds
      if (!isBad && log.length > 0) {
        log.add(
          line('INFO', 'modbus.bus', `coil_write_ack unit=7 coil=0x0004 val=1 rtt_ms=${rng.int(15, 25)}`),
          true,
        );
      }

      log.add(line('INFO', 'sys.stats', `Telemetry window finished gw=${gw} mqtt_sent=${rng.int(12000, 19000)}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

export const infraOpsScenarios = [
  syslogSysctlMapCount,
  k8sKubeletPidsLimit,
  backupQuiesceHookSkipped,
  scadaModbusCoilStorm,
];
