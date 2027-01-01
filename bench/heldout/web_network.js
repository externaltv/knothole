// Web proxy, network equipment, authentication server, and VoIP/SIP streaming scenarios.

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtSyslog,
  fmtSyslogMs,
  fmtIso,
  fmtSpaceMs,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 1. HAProxy HTTP/2 edge proxy: backend lowers SETTINGS_MAX_CONCURRENT_STREAMS
// ---------------------------------------------------------------------------
const haproxyH2Goaway = {
  name: 'haproxy-h2-goaway',
  system: 'HAProxy edge HTTP/2 reverse proxy syslog',
  story:
    'During an upstream config reload, backend servers silently reduced HTTP/2 SETTINGS_MAX_CONCURRENT_STREAMS to 16, starving pooled proxy connections and flooding thousands of 503/502 backend queue timeouts.',
  cause: 'h2_peer_settings_updated max_concurrent_streams=16',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `haproxy-h2-goaway:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'edge-lb-02' : 'edge-lb-01';
      const pid = isBad ? rng.int(6200, 9800) : rng.int(2100, 5800);
      const version = isBad ? '2.9.7-1a4f2c' : '2.9.6-9b3e11';
      const startMs = epoch(2026, 3, isBad ? 15 : 14, rng.int(8, 13), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const prefix = (t = clock.now()) => `${fmtSyslog(t)} ${host} haproxy[${pid}]:`;
      const backends = ['app-01', 'app-02', 'app-03', 'app-04'];
      const routes = [
        '/api/v2/catalog',
        '/api/v2/cart',
        '/api/v2/pricing',
        '/api/v2/inventory',
        '/api/v2/orders',
        '/api/v2/search',
        '/api/v2/profile',
        '/api/v2/recommendations',
        '/assets/app.bundle.js',
        '/assets/theme.css',
        '/healthz',
      ];
      const agents = ['fe-web', 'mobile-ios', 'mobile-and', 'partner-sdk'];

      // Startup / reload banner
      log.add(`${prefix()} [NOTICE] haproxy ${version} started worker pool workers=8 maxconn=65536`);
      log.add(`${prefix(clock.step(4, 15))} [INFO] tls_ctx loaded cert=/etc/haproxy/certs/edge.example.com.pem alpn=h2,http/1.1`);
      log.add(`${prefix(clock.step(5, 20))} [INFO] stick_table peers=edge-cluster sync_state=connected entries=${rng.int(12000, 28000)}`);
      for (const b of backends) {
        log.add(`${prefix(clock.step(2, 10))} [INFO] Server app-pool/${b} is UP (L7OK/200 in ${rng.int(1, 5)}ms), h2_max_streams=256`);
      }

      // Harmless run-specific startup/periodic diffs
      if (isBad) {
        log.add(`${prefix(clock.step(30, 80))} [INFO] ocsp_stapling refreshed responder=ocsp.example.internal next_update=24h`);
      } else {
        log.add(`${prefix(clock.step(30, 80))} [INFO] geoip_map reloaded file=/etc/haproxy/maps/geo.map entries=41902`);
      }

      const normalTemplates = [
        {
          w: 380,
          fn: () => {
            const ip = rng.ipv4Doc();
            const port = rng.int(20000, 64000);
            const srv = rng.pick(backends);
            const route = rng.pick(routes);
            const dur = Math.max(2, Math.round(rng.logNormal(14, 0.55)));
            const bytes = rng.int(420, 48000);
            return `${prefix()} ${ip}:${port} fe_https~ app-pool/${srv} 0/0/1/${dur}/${dur + 2} 200 ${bytes} - - ---- ${rng.int(40, 240)}/${rng.int(20, 120)}/${rng.int(1, 18)}/0/0 0/0 "GET ${route} HTTP/2.0"`;
          },
        },
        {
          w: 140,
          fn: () => {
            const ip = rng.ipv4Doc();
            const port = rng.int(20000, 64000);
            const srv = rng.pick(backends);
            const route = rng.pick(routes.slice(0, 6));
            const dur = Math.max(5, Math.round(rng.logNormal(28, 0.5)));
            return `${prefix()} ${ip}:${port} fe_https~ app-pool/${srv} 0/0/1/${dur}/${dur + 3} 201 ${rng.int(180, 2400)} - - ---- ${rng.int(40, 240)}/${rng.int(20, 120)}/${rng.int(1, 18)}/0/0 0/0 "POST ${route} HTTP/2.0"`;
          },
        },
        {
          w: 95,
          fn: () => {
            const ip = rng.ipv4Doc();
            const route = rng.pick(routes.slice(8, 10));
            return `${prefix()} ${ip}:${rng.int(20000, 64000)} fe_https~ static-cache/edge-ram 0/0/0/1/1 304 192 - - ---- ${rng.int(10, 60)}/12/0/0/0 0/0 "GET ${route} HTTP/2.0"`;
          },
        },
        {
          w: 65,
          fn: () => {
            const ip = rng.ipv4Doc();
            const srv = rng.pick(backends);
            return `${prefix()} ${ip}:${rng.int(20000, 64000)} fe_https~ app-pool/${srv} 0/0/1/${rng.int(4, 22)}/${rng.int(5, 25)} 204 148 - - ---- ${rng.int(20, 90)}/18/2/0/0 0/0 "OPTIONS /api/v2/cart HTTP/2.0"`;
          },
        },
        {
          w: 42,
          fn: () => {
            const ip = rng.ipv4Doc();
            return `${prefix()} ${ip}:${rng.int(20000, 64000)} fe_https~ app-pool/${rng.pick(backends)} 0/0/1/${rng.int(2, 12)}/${rng.int(3, 14)} 200 64 - - ---- 12/4/0/0/0 0/0 "GET /healthz HTTP/1.1"`;
          },
        },
        {
          w: 28,
          fn: () => `${prefix()} [INFO] h2_mux pool=app-pool/${rng.pick(backends)} active_conns=${rng.int(8, 22)} idle_conns=${rng.int(2, 10)} streams_in_flight=${rng.int(12, 95)}`,
        },
        {
          w: 22,
          fn: () => `${prefix()} [INFO] tls_handshake client=${rng.ipv4Doc()} proto=TLSv1.3 cipher=TLS_AES_256_GCM_SHA384 resumed=${rng.pick(['yes', 'no'])} ms=${rng.int(1, 9)}`,
        },
        {
          w: 18,
          fn: () => `${prefix()} [INFO] acl_decision client=${rng.ipv4Doc()} agent=${rng.pick(agents)} rate_10s=${rng.int(4, 68)} action=allow`,
        },
        {
          w: 14,
          fn: () => `${prefix()} ${rng.ipv4Doc()}:${rng.int(20000, 64000)} fe_https~ app-pool/${rng.pick(backends)} 0/0/1/${rng.int(3, 18)}/${rng.int(4, 20)} 404 312 - - ---- 48/22/1/0/0 0/0 "GET /wp-login.php HTTP/1.1"`,
        },
        {
          w: 10,
          fn: () => `${prefix()} ${rng.ipv4Doc()}:${rng.int(20000, 64000)} fe_https~ app-pool/${rng.pick(backends)} 0/0/1/${rng.int(2, 15)}/${rng.int(3, 17)} 400 228 - - PR-- 34/15/0/0/0 0/0 "GET /api/v2/search?q=%ZZ HTTP/1.1"`,
        },
        {
          w: 8,
          fn: () => `${prefix()} [INFO] health_check server=app-pool/${rng.pick(backends)} status=L7OK/200 latency_ms=${rng.int(1, 6)}`,
        },
        {
          w: 7,
          fn: () => `${prefix()} ${rng.ipv4Doc()}:${rng.int(20000, 64000)} fe_https~ app-pool/${rng.pick(backends)} 0/0/1/${rng.int(25, 190)}/-1 499 0 - - CC-- 62/30/4/0/0 0/0 "GET /api/v2/search HTTP/2.0"`,
        },
        {
          w: 6,
          fn: () => `${prefix()} [INFO] cache_stats name=edge-ram entries=${rng.int(4100, 8200)} hit_ratio=0.${rng.int(84, 96)}`,
        },
        {
          w: 5,
          fn: () => `${prefix()} [INFO] stick_table_heartbeat peer=${isBad ? 'edge-lb-01' : 'edge-lb-02'} rtt_ms=${rng.int(1, 4)} synced_keys=${rng.int(200, 900)}`,
        },
        {
          w: 4,
          fn: () => `${prefix()} [WARNING] rate_limiter client=${rng.ipv4Doc()} exceeded_soft_burst rate=${rng.int(120, 180)}/10s action=tarpit_50ms`,
        },
        {
          w: 3,
          fn: () => `${prefix()} [INFO] compress_metrics algo=gzip saved_bytes=${rng.int(420000, 1800000)} window=60s`,
        },
        {
          w: 2.5,
          fn: () => `${prefix()} [INFO] worker_cpu id=${rng.int(0, 7)} idle_pct=${rng.int(62, 88)} poll_loops=${rng.int(80000, 220000)}`,
        },
        {
          w: 2,
          fn: () => `${prefix()} [INFO] dns_resolver server=app-pool/${rng.pick(backends)} ttl=${rng.int(25, 60)}s addr=${rng.ipv4Priv('10.20')}`,
        },
        {
          w: 1.5,
          fn: () => `${prefix()} [WARNING] client_tls_alert client=${rng.ipv4Doc()} alert=unknown_ca closed=true`,
        },
        {
          w: 1.2,
          fn: () => `${prefix()} [INFO] conn_pool_reap backend=app-pool closed_idle=${rng.int(1, 4)} remaining=${rng.int(12, 28)}`,
        },
        {
          w: 0.9,
          fn: () => `${prefix()} [WARNING] slow_backend_response server=app-pool/${rng.pick(backends)} route=/api/v2/orders t_resp_ms=${rng.int(820, 1450)}`,
        },
        {
          w: 0.5,
          fn: () => `${prefix()} [ERROR] transient_backend_retry server=app-pool/${rng.pick(backends)} attempt=1 reason=ECONNRESET recovered=true`,
        },
      ];

      const totalNormalSteps = isBad ? rng.int(14200, 15200) : rng.int(14800, 16000);
      const triggerStep = Math.floor(totalNormalSteps * rng.float(0.18, 0.28));
      let triggered = false;
      const rarePoints = [
        Math.floor(totalNormalSteps * 0.35),
        Math.floor(totalNormalSteps * 0.62),
        Math.floor(totalNormalSteps * 0.84),
      ];

      for (let i = 0; i < totalNormalSteps; i++) {
        clock.step(1, 18);

        // Trigger the quiet root cause mid-run in bad
        if (isBad && !triggered && i === triggerStep) {
          triggered = true;
          for (const srv of backends) {
            clock.step(4, 25);
            log.add(
              `${prefix()} [NOTICE] h2_mux server=app-pool/${srv} h2_peer_settings_updated max_concurrent_streams=16 initial_window=65535`,
              true,
            );
          }
        }

        // Harmless run-specific rare events
        if (i === rarePoints[0]) {
          if (isBad) {
            log.add(`${prefix()} [INFO] stats_socket client=10.20.0.5 cmd="show info" bytes=2814`);
          } else {
            log.add(`${prefix()} [WARNING] tls_legacy_client client=${rng.ipv4Doc()} proto=TLSv1.2 cipher=ECDHE-RSA-AES128-GCM-SHA256`);
          }
        }
        if (i === rarePoints[1]) {
          if (isBad) {
            log.add(`${prefix()} [INFO] gzip_dict_check version=4 status=unchanged`);
          } else {
            log.add(`${prefix()} [INFO] stick_table_rebalance moved_buckets=2 duration_ms=14`);
          }
        }
        if (i === rarePoints[2]) {
          if (isBad) {
            log.add(`${prefix()} [INFO] ring_buffer_flush target=log-sink-02.internal sent=4096 dropped=0`);
          } else {
            log.add(`${prefix()} [INFO] metrics_exporter scrape_ok path=/metrics dur_ms=6`);
          }
        }

        const fn = pickWeightedFn(rng, normalTemplates);
        log.add(fn());

        // Loud downstream symptoms after trigger in bad (~5,500+ error/fail lines)
        if (isBad && triggered && rng.chance(0.46)) {
          clock.step(0, 4);
          const srv = rng.pick(backends);
          const route = rng.pick(routes.slice(0, 8));
          const ip = rng.ipv4Doc();
          const port = rng.int(20000, 64000);
          const kind = rng.int(0, 3);
          if (kind === 0) {
            log.add(`${prefix()} ${ip}:${port} fe_https~ app-pool/${srv} 0/5002/-1/-1/5002 503 217 - - sQ-- ${rng.int(400, 950)}/${rng.int(350, 800)}/${rng.int(120, 400)}/16/0 ${rng.int(80, 320)}/${rng.int(40, 180)} "GET ${route} HTTP/2.0" error=backend_queue_timeout_failed`);
          } else if (kind === 1) {
            log.add(`${prefix()} [ERROR] h2_stream_alloc_failed backend=app-pool/${srv} pending_queue=${rng.int(90, 420)} err="stream slot timeout"`);
          } else if (kind === 2) {
            log.add(`${prefix()} ${ip}:${port} fe_https~ app-pool/${srv} 0/1240/2/-1/4242 502 204 - - SH-- ${rng.int(400, 950)}/${rng.int(350, 800)}/${rng.int(100, 320)}/16/3 0/0 "POST ${route} HTTP/2.0" error=upstream_reset_failed`);
          } else {
            log.add(`${prefix()} [ERROR] backend_request_failed pool=app-pool/${srv} route=${route} status=503 reason=queue_saturation`);
          }
        }
      }

      log.add(`${prefix(clock.step(10, 40))} [INFO] stats_summary req_window_done active_conns=${rng.int(20, 180)} uptime_s=${rng.int(3600, 98000)}`);
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 2. Network equipment (Cisco/Arista core router): BGP max-prefix exceeded
// ---------------------------------------------------------------------------
const routerBgpPrefixLimit = {
  name: 'router-bgp-prefix-limit',
  system: 'Core router syslog (Cisco IOS / Arista EOS mnemonic format)',
  story:
    'An upstream peer leaked a full routing table exceeding the 50,000 maximum-prefix guard on BGP neighbor 198.51.100.14, tearing down the session and triggering thousands of BFD, OSPF, and CEF adjacency failures.',
  cause: '%BGP-3-MAXPFXEXCEED: No. of prefix received from 198.51.100.14',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `router-bgp-prefix-limit:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const host = isBad ? 'core-rtr-02.internal' : 'core-rtr-01.internal';
      const osVer = isBad ? '4.31.3M' : '4.31.2F';
      const startMs = epoch(2026, 3, isBad ? 19 : 18, rng.int(1, 7), rng.int(0, 50), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const pfx = (t = clock.now()) => `${fmtSyslogMs(t)} ${host}`;
      const ifaces = ['Ethernet1/1', 'Ethernet1/2', 'Ethernet2/1', 'Ethernet3/4', 'Port-Channel10', 'Port-Channel20', 'Vlan104', 'Vlan208'];
      const peers = ['198.51.100.10', '198.51.100.14', '203.0.113.22', '192.0.2.9'];
      const vrfs = ['default', 'VRF_TRANSIT', 'VRF_CORP', 'VRF_MGMT'];

      log.add(`${pfx()} %SYS-5-RESTART: System running EOS ${osVer} chassis=DCS-7280SR3 serial=JPE24${rng.int(1000, 9999)}`);
      log.add(`${pfx(clock.step(10, 40))} %BGP-5-STARTUP: BGP router-id 10.255.0.${isBad ? 2 : 1} AS 64512 initialized peers=${peers.length}`);
      log.add(`${pfx(clock.step(10, 40))} %OSPF-5-PROCESS: OSPF process 100 area 0.0.0.0 neighbors=6 state=FULL`);

      if (isBad) {
        log.add(`${pfx(clock.step(20, 60))} %ARCHIVE-6-CONFIG_DIFF: Scheduled config snapshot saved to flash:/snapshots/cfg-${rng.hex(6)}.txt`);
      } else {
        log.add(`${pfx(clock.step(20, 60))} %AAA-6-SESSION_START: Read-only audit session opened by user=net-audit from 10.10.0.18`);
      }

      const normalTemplates = [
        { w: 220, fn: () => `${pfx()} %SFLOW-6-SAMPLE_BATCH: collector=10.10.5.20 samples=${rng.int(120, 640)} iface=${rng.pick(ifaces)}` },
        { w: 140, fn: () => `${pfx()} %ARP-6-UPDATE: vrf=${rng.pick(vrfs)} ip=${rng.ipv4Priv('10.30')} mac=00:53:00:${rng.hex(2)}:${rng.hex(2)}:${rng.hex(2)} iface=${rng.pick(ifaces)}` },
        { w: 110, fn: () => `${pfx()} %BGP-6-KEEPALIVE: neighbor=${rng.pick(peers)} vrf=VRF_TRANSIT holdtime=90 rtt_ms=${rng.int(1, 14)}` },
        { w: 95, fn: () => `${pfx()} %OSPF-6-HELLO_RX: area=0.0.0.0 neighbor=10.255.1.${rng.int(1, 12)} iface=${rng.pick(ifaces)}` },
        { w: 80, fn: () => `${pfx()} %BFD-6-ECHO_OK: peer=${rng.pick(peers)} tx_ms=50 rx_ms=50 state=UP` },
        { w: 65, fn: () => `${pfx()} %QOS-6-QUEUE_STATS: iface=${rng.pick(ifaces)} class=AF41 depth=${rng.int(0, 18)} tail_drops=0` },
        { w: 50, fn: () => `${pfx()} %PIM-6-JOIN_PRUNE: group=239.0.${rng.int(1, 20)}.${rng.int(1, 250)} iface=${rng.pick(ifaces)} state=FORWARDING` },
        { w: 40, fn: () => `${pfx()} %LLDP-6-NEIGHBOR_HOLD: local=${rng.pick(ifaces)} remote=sw-agg-0${rng.int(1, 8)}.internal ttl=120` },
        { w: 35, fn: () => `${pfx()} %LACP-6-PDU_SYNC: agg=Port-Channel${rng.pick([10, 20])} member=${rng.pick(ifaces.slice(0, 4))} key=100` },
        { w: 28, fn: () => `${pfx()} %SNMP-6-POLL: community=ro-mon oid=ifHCInOctets client=10.10.2.40` },
        { w: 24, fn: () => `${pfx()} %SEC-4-ACL_DENY: list=EDGE_IN proto=TCP src=${rng.ipv4Doc()}:${rng.int(1024, 65000)} dst=198.51.100.1:23 packets=1` },
        { w: 18, fn: () => `${pfx()} %ENV-6-TEMP: sensor=Linecard1_ASIC temp_c=${rng.int(44, 58)} status=OK` },
        { w: 15, fn: () => `${pfx()} %NTP-6-SYNC: stratum=2 server=10.10.0.123 offset_ms=${rng.float(-1.4, 1.4).toFixed(3)}` },
        { w: 12, fn: () => `${pfx()} %RIB-6-CONVERGE: vrf=${rng.pick(vrfs)} ipv4_routes=${rng.int(42100, 42850)} ipv6_routes=${rng.int(8100, 8400)}` },
        { w: 10, fn: () => `${pfx()} %TACACS-6-ACCOUNT: user=ops-bot cmd="show bgp summary" result=PASS` },
        { w: 8, fn: () => `${pfx()} %SSH-6-SESSION: client=10.10.4.${rng.int(10, 40)} kex=curve25519-sha256 auth=publickey` },
        { w: 6, fn: () => `${pfx()} %TCAM-6-UTIL: bank=LPM_IPV4 used_pct=${rng.int(34, 41)} free_entries=${rng.int(90000, 110000)}` },
        { w: 5, fn: () => `${pfx()} %OPTICS-6-DOM: iface=${rng.pick(ifaces.slice(0, 4))} tx_dbm=-2.${rng.int(1, 8)} rx_dbm=-3.${rng.int(2, 9)}` },
        { w: 4, fn: () => `${pfx()} %STP-6-TOPOLOGY_OK: vlan=${rng.pick([104, 208])} root_bridge=00:53:00:aa:bb:01` },
        { w: 3, fn: () => `${pfx()} %SYS-6-MEM_STATS: free_mb=${rng.int(8200, 10400)} slab_mb=${rng.int(410, 560)}` },
        { w: 2, fn: () => `${pfx()} %LINK-4-FLAP_DAMPEN: iface=Ethernet4/48 customer_port=edge-cust-19 flaps=1 penalty=250` },
        { w: 1, fn: () => `${pfx()} %SNMP-3-AUTH_FAIL: invalid v3 engineID probe from 192.0.2.${rng.int(200, 250)} ignored` },
      ];

      const totalSteps = isBad ? rng.int(4100, 4500) : rng.int(4300, 4800);
      const triggerAt = Math.floor(totalSteps * rng.float(0.22, 0.34));
      let triggered = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(5, 45);

        if (isBad && !triggered && i === triggerAt) {
          triggered = true;
          log.add(
            `${pfx()} %BGP-3-MAXPFXEXCEED: No. of prefix received from 198.51.100.14 (afi 0): 50001 exceed limit 50000`,
            true,
          );
          clock.step(12, 35);
          log.add(
            `${pfx()} %BGP-3-MAXPFXEXCEED: No. of prefix received from 198.51.100.14 (vrf VRF_TRANSIT) shutting down peer (idle-forever)`,
            true,
          );
          clock.step(5, 15);
          log.add(`${pfx()} %BGP-5-ADJCHANGE: neighbor 198.51.100.14 Down - Maximum number of prefixes reached`);
        }

        // Harmless run-specific differences
        if (i === Math.floor(totalSteps * 0.48)) {
          if (isBad) {
            log.add(`${pfx()} %OPTICS-6-CAL_CHECK: transceiver DOM calibration table verified slots=4`);
          } else {
            log.add(`${pfx()} %IGMP-6-QUERIER: elected querier 10.30.1.1 on Vlan104`);
          }
        }
        if (i === Math.floor(totalSteps * 0.77)) {
          if (isBad) {
            log.add(`${pfx()} %NTP-6-STEP_ADJ: clock slew +0.42ms server=10.10.0.123`);
          } else {
            log.add(`${pfx()} %LLDP-5-CHASSIS_REFRESH: peer=sw-agg-02.internal capabilities=B,R`);
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        if (isBad && triggered) {
          // Loud downstream route churn & forwarding failures (~3,400 errors)
          const burst = rng.chance(0.82) ? rng.int(1, 2) : 0;
          for (let k = 0; k < burst; k++) {
            clock.step(0, 6);
            const s = rng.int(0, 3);
            if (s === 0) {
              log.add(`${pfx()} %CEF-3-ADJ_FAIL: fib next-hop resolution failed for prefix 203.0.113.${rng.int(0, 255)}/24 via 198.51.100.14`);
            } else if (s === 1) {
              log.add(`${pfx()} %BFD-3-SESSION_FAIL: neighbor 198.51.100.14 iface=Ethernet1/1 state=DOWN reason=ControlDetectionTimeExpired`);
            } else if (s === 2) {
              log.add(`${pfx()} %OSPF-4-ERRRCV: external LSA recalculate failed router-id=10.255.1.${rng.int(1, 12)} err=no_transit_path`);
            } else {
              log.add(`${pfx()} %RIB-3-ROUTE_INSTALL_FAIL: vrf=VRF_TRANSIT prefix=192.0.2.${rng.int(0, 254)}/24 reason=recursive_nexthop_unreachable`);
            }
          }
        }
      }

      log.add(`${pfx(clock.step(20, 60))} %SYS-6-UPTIME_REPORT: up ${rng.int(40, 190)} days, load=${rng.float(0.12, 0.45).toFixed(2)}`);
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 3. Authentication server (OIDC IdP): key rotation dropped previous JWKS kid
// ---------------------------------------------------------------------------
const oidcJwksKidRotation = {
  name: 'oidc-jwks-kid-rotation',
  system: 'OIDC / OAuth2 identity provider structured bracketed log',
  story:
    'During scheduled signing-key rotation, the identity provider failed to retain the previous public key in the published JWKS document, causing thousands of valid in-flight JWT verification errors across relying services.',
  cause: 'jwks.publish retained_prev_kid=',
  causeType: 'missing',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `oidc-jwks-kid-rotation:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const node = isBad ? 'idp-eu-02' : 'idp-eu-01';
      const ver = isBad ? '4.12.3' : '4.12.2';
      const startMs = epoch(2026, 4, isBad ? 3 : 2, rng.int(7, 11), rng.int(0, 30), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (lvl, comp, msg, t = clock.now()) =>
        `${fmtIso(t)} ${lvl.padEnd(5)} [${comp}] node=${node} ${msg}`;

      const clients = ['web-portal', 'mobile-app', 'billing-api', 'partner-gw', 'cli-oauth', 'reports-ui'];
      const scopes = ['openid profile email', 'openid api:read', 'openid api:write offline_access', 'openid billing:read'];
      const oldKid = `rsa-2026-03-${rng.hex(4)}`;
      const newKid = `rsa-2026-04-${rng.hex(4)}`;

      log.add(line('INFO', 'auth.boot', `identity-server version=${ver} realm=northwind.example active_kid=${oldKid}`));
      log.add(line('INFO', 'auth.ldap', `directory_pool connected uri=ldaps://dir.internal:636 conns=16`, clock.step(5, 20)));
      log.add(line('INFO', 'auth.cache', `session_store ready cluster=valkey-auth.internal shards=6`, clock.step(5, 20)));

      if (isBad) {
        log.add(line('INFO', 'auth.webauthn', `fido_mds_blob refreshed entries=614 status=verified`, clock.step(20, 60)));
      } else {
        log.add(line('INFO', 'auth.risk', `geo_velocity_model loaded version=2026.03.28 rules=42`, clock.step(20, 60)));
      }

      const normalTemplates = [
        { w: 260, fn: () => line('INFO', 'auth.tokens', `jwt.issued client=${rng.pick(clients)} sub=usr_${rng.hex(8)} kid=${newKid} ttl_s=900 dur_ms=${rng.int(3, 18)}`) },
        { w: 180, fn: () => line('INFO', 'auth.introspect', `token.active client=${rng.pick(clients)} jti=${rng.hex(12)} exp_in_s=${rng.int(40, 880)}`) },
        { w: 120, fn: () => line('INFO', 'auth.oauth', `authorize.ok client=${rng.pick(clients)} pkce=S256 scope="${rng.pick(scopes)}"`) },
        { w: 95, fn: () => line('INFO', 'auth.session', `refresh.rotated sid=s_${rng.hex(10)} client=${rng.pick(clients)} ip=${rng.ipv4Doc()}`) },
        { w: 70, fn: () => line('INFO', 'auth.mfa', `totp.verified sub=usr_${rng.hex(8)} skew_steps=0 dur_ms=${rng.int(2, 9)}`) },
        { w: 55, fn: () => line('INFO', 'auth.ldap', `user.lookup uid=u_${rng.hex(6)} groups=${rng.int(2, 11)} dur_ms=${rng.int(4, 24)}`) },
        { w: 42, fn: () => line('INFO', 'auth.jwks', `jwks.served client_ip=${rng.ipv4Priv('10.50')} etag="${rng.hex(8)}" cache_hit=true`) },
        { w: 32, fn: () => line('INFO', 'auth.consent', `grant.cached client=${rng.pick(clients)} sub=usr_${rng.hex(8)}`) },
        { w: 26, fn: () => line('INFO', 'auth.audit', `login.success method=password+totp sub=usr_${rng.hex(8)} ip=${rng.ipv4Doc()}`) },
        { w: 20, fn: () => line('INFO', 'auth.discovery', `openid_config served ip=${rng.ipv4Priv('10.50')} status=200`) },
        { w: 16, fn: () => line('INFO', 'auth.ratelimit', `bucket.ok key=ip:${rng.ipv4Doc()} remaining=${rng.int(15, 60)}`) },
        { w: 14, fn: () => line('WARN', 'auth.audit', `login.invalid_password sub=usr_${rng.hex(8)} ip=${rng.ipv4Doc()} attempts=${rng.int(1, 3)}`) },
        { w: 11, fn: () => line('INFO', 'auth.cache', `session.evict expired=${rng.int(40, 210)} active=${rng.int(18000, 32000)}`) },
        { w: 9, fn: () => line('INFO', 'auth.pkce', `verifier.matched client=${rng.pick(clients)} code_len=43`) },
        { w: 8, fn: () => line('WARN', 'auth.session', `refresh.expired sid=s_${rng.hex(10)} age_h=${rng.int(72, 168)} action=reauth`) },
        { w: 6, fn: () => line('INFO', 'auth.keys', `hsm.heartbeat slot=0 latency_ms=${rng.int(1, 5)} status=healthy`) },
        { w: 5, fn: () => line('INFO', 'auth.scim', `provision.heartbeat tenant=t_${rng.int(10, 99)} delta=0`) },
        { w: 4, fn: () => line('ERROR', 'auth.oauth', `authorize.bad_request client=unknown_${rng.hex(4)} err=invalid_redirect_uri`) },
        { w: 3, fn: () => line('INFO', 'auth.logout', `backchannel_logout sent client=${rng.pick(clients)} status=200`) },
        { w: 2, fn: () => line('WARN', 'auth.ldap', `directory_lookup slow_query dur_ms=${rng.int(140, 280)} retried=false`) },
      ];

      const totalSteps = isBad ? rng.int(4900, 5400) : rng.int(5200, 5700);
      const rotateStep = Math.floor(totalSteps * rng.float(0.18, 0.28));
      let rotated = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(3, 28);

        if (!rotated && i === rotateStep) {
          rotated = true;
          log.add(line('INFO', 'auth.keys', `key.rotation started old_kid=${oldKid} new_kid=${newKid} alg=RS256`));
          clock.step(15, 40);
          log.add(line('INFO', 'auth.keys', `key.activated active_kid=${newKid} hsm_handle=0x${rng.hex(6)}`));
          if (!isBad) {
            // Present ONLY in good run (missing in bad!)
            clock.step(8, 22);
            log.add(
              line('INFO', 'auth.keys', `jwks.publish retained_prev_kid=${oldKid} active_kid=${newKid} grace_window_s=3600`),
              true,
            );
            clock.step(60, 120);
            log.add(
              line('INFO', 'auth.keys', `jwks.publish retained_prev_kid=${oldKid} replica_synced=true keys=2`),
              true,
            );
          } else {
            clock.step(8, 22);
            log.add(line('INFO', 'auth.keys', `jwks.publish active_kid=${newKid} keys=1 replica_synced=true`));
          }
        }

        // Harmless differences
        if (i === Math.floor(totalSteps * 0.42)) {
          if (isBad) {
            log.add(line('INFO', 'auth.scim', `scim.group_sync completed groups=148 updated=2 dur_ms=412`));
          } else {
            log.add(line('WARN', 'auth.saml', `assertion.clock_skew idp_ext=partner.example skew_ms=1120 accepted=true`));
          }
        }
        if (i === Math.floor(totalSteps * 0.71)) {
          if (isBad) {
            log.add(line('INFO', 'auth.audit', `admin.export_audit_csv actor=ops-bot rows=5120 status=ok`));
          } else {
            log.add(line('INFO', 'auth.discovery', `jwks_edge_cache pruned stale_entries=14`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud downstream JWT verification errors after bad key rotation (~3,000 errors)
        if (isBad && rotated && rng.chance(0.76)) {
          clock.step(0, 5);
          const client = rng.pick(clients);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(line('ERROR', 'auth.introspect', `token_signature_invalid client=${client} kid=${oldKid} err="unknown signing key id"`));
          } else if (k === 1) {
            log.add(line('ERROR', 'auth.gateway', `jwt_verify_failed client=${client} jti=${rng.hex(10)} kid=${oldKid} status=401`));
          } else {
            log.add(line('WARN', 'auth.session', `silent_refresh_failed client=${client} reason=signature_verification_error`));
          }
        }
      }

      log.add(line('INFO', 'auth.metrics', `window_summary tokens_issued=${rng.int(12000, 19000)} active_sessions=${rng.int(19000, 28000)}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: [], goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 4. VoIP SIP/RTP PBX server: rtp_symmetric switched from yes to no
// ---------------------------------------------------------------------------
const sipRtpNatKeepalive = {
  name: 'sip-rtp-nat-keepalive',
  system: 'VoIP SIP/RTP media server (Asterisk/PJSIP log format)',
  story:
    'A trunk configuration push changed rtp_symmetric from yes to no on the EU SIP trunk profile, breaking NAT media traversal and causing hundreds of RTP inactivity timeouts and dropped calls.',
  cause: 'media_profile=trunk-eu rtp_symmetric=',
  causeType: 'value',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `sip-rtp-nat-keepalive:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const ver = isBad ? '20.8.2' : '20.8.1';
      const node = isBad ? 'pbx-eu-02.internal' : 'pbx-eu-01.internal';
      const startMs = epoch(2026, 4, isBad ? 9 : 8, rng.int(9, 15), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const line = (lvl, tid, mod, msg, t = clock.now()) =>
        `[${fmtSpaceMs(t)}] ${lvl}[${tid}] ${mod}: ${msg}`;

      const tids = [2104, 2112, 2128, 2148, 2160, 2174, 2188];
      const codecs = ['opus', 'g722', 'ulaw', 'alaw'];
      const endpoints = ['ext-1014', 'ext-1042', 'ext-2019', 'ext-2088', 'ext-3005', 'trunk-eu', 'trunk-us'];

      log.add(line('NOTICE', 2001, 'asterisk.c', `PBX ${ver} ready host=${node} max_calls=2000`));
      log.add(line('NOTICE', 2001, 'res_pjsip.c', `Loaded transport=transport-tls bind=0.0.0.0:5061`, clock.step(5, 20)));
      // Config value line (present in both, value differs!)
      log.add(
        line(
          'NOTICE',
          2001,
          'chan_pjsip.c',
          `Loaded media_profile=trunk-eu rtp_symmetric=${isBad ? 'no' : 'yes'} ice_support=yes direct_media=no`,
          clock.step(8, 20),
        ),
        true,
      );
      log.add(line('NOTICE', 2001, 'chan_pjsip.c', `Loaded media_profile=trunk-us rtp_symmetric=yes ice_support=yes direct_media=no`, clock.step(4, 12)));

      if (isBad) {
        log.add(line('NOTICE', 2004, 'res_musiconhold.c', `Reloaded MOH class=default tracks=14 format=slin16`, clock.step(15, 40)));
      } else {
        log.add(line('NOTICE', 2004, 'cdr_csv.c', `Rotated CDR file /var/log/pbx/cdr-2026-04-07.csv rows=18422`, clock.step(15, 40)));
      }

      const normalTemplates = [
        { w: 210, fn: () => line('VERBOSE', rng.pick(tids), 'pbx.c', `Executing [s@from-internal:1] Dial("PJSIP/${rng.pick(endpoints)}-${rng.hex(6)}", "PJSIP/trunk-eu")`) },
        { w: 170, fn: () => line('VERBOSE', rng.pick(tids), 'res_rtp_asterisk.c', `RTP stream established call=${rng.hex(8)} codec=${rng.pick(codecs)} remote=${rng.ipv4Doc()}:${rng.int(10000, 39998)}`) },
        { w: 140, fn: () => line('VERBOSE', rng.pick(tids), 'bridge_native_rtp.c', `Locally RTP bridged 'PJSIP/${rng.pick(endpoints)}-${rng.hex(6)}' and 'PJSIP/trunk-eu-${rng.hex(6)}'`) },
        { w: 120, fn: () => line('VERBOSE', rng.pick(tids), 'res_pjsip_registrar.c', `AOR '${rng.pick(endpoints.slice(0, 5))}' contact updated expires=300 rtt_ms=${rng.int(8, 42)}`) },
        { w: 95, fn: () => line('VERBOSE', rng.pick(tids), 'res_srtp.c', `SRTP crypto negotiated suite=AES_CM_128_HMAC_SHA1_80 ssrc=0x${rng.hex(8)}`) },
        { w: 80, fn: () => line('VERBOSE', rng.pick(tids), 'app_dial.c', `PJSIP/trunk-eu-${rng.hex(6)} answered call=${rng.hex(8)} pdd_ms=${rng.int(180, 920)}`) },
        { w: 70, fn: () => line('VERBOSE', rng.pick(tids), 'res_rtp_asterisk.c', `RTCP RR stats call=${rng.hex(8)} jitter_ms=${rng.float(0.8, 12.4).toFixed(1)} loss_pct=0.${rng.int(0, 4)}`) },
        { w: 55, fn: () => line('VERBOSE', rng.pick(tids), 'pbx.c', `Hangup 'PJSIP/${rng.pick(endpoints)}-${rng.hex(6)}' normal clearing cause=16 dur_s=${rng.int(12, 420)}`) },
        { w: 40, fn: () => line('NOTICE', rng.pick(tids), 'res_pjsip_outbound_registration.c', `Outbound registration trunk-eu status=Registered expires=600`) },
        { w: 32, fn: () => line('VERBOSE', rng.pick(tids), 'res_hep.c', `HEP telemetry batch sent packets=${rng.int(40, 140)} dst=10.40.2.15:9060`) },
        { w: 24, fn: () => line('VERBOSE', rng.pick(tids), 'app_queue.c', `Queue support-eu member=Agent/${rng.int(100, 140)} wait_s=${rng.int(2, 35)}`) },
        { w: 18, fn: () => line('NOTICE', rng.pick(tids), 'res_pjsip_options.c', `OPTIONS qualify endpoint=${rng.pick(endpoints)} status=Reachable rtt_ms=${rng.int(6, 38)}`) },
        { w: 14, fn: () => line('VERBOSE', rng.pick(tids), 'app_dial.c', `SIP 486 Busy Here endpoint=${rng.pick(endpoints.slice(0, 5))} call=${rng.hex(8)}`) },
        { w: 11, fn: () => line('VERBOSE', rng.pick(tids), 'app_dial.c', `SIP 487 Request Terminated caller_cancel call=${rng.hex(8)}`) },
        { w: 9, fn: () => line('WARNING', rng.pick(tids), 'abstract_jb.c', `Jitter buffer late frame dropped call=${rng.hex(8)} delay_ms=${rng.int(65, 110)}`) },
        { w: 7, fn: () => line('VERBOSE', rng.pick(tids), 'func_dtmf.c', `DTMF RFC2833 digit=${rng.int(0, 9)} duration_ms=120 call=${rng.hex(8)}`) },
        { w: 5, fn: () => line('NOTICE', rng.pick(tids), 'cdr_csv.c', `Flushed CDR batch records=${rng.int(25, 80)}`) },
        { w: 4, fn: () => line('WARNING', rng.pick(tids), 'res_pjsip_options.c', `OPTIONS qualify slow endpoint=ext-3005 rtt_ms=${rng.int(210, 340)}`) },
        { w: 2, fn: () => line('ERROR', rng.pick(tids), 'res_pjsip_authenticator_digest.c', `Auth challenge failed for unknown scanner=${rng.ipv4Doc()} user=1000`) },
        { w: 1.5, fn: () => line('NOTICE', rng.pick(tids), 'chan_pjsip.c', `Active channels=${rng.int(42, 165)} rtp_ports_in_use=${rng.int(84, 330)}`) },
      ];

      const totalSteps = isBad ? rng.int(4500, 4900) : rng.int(4700, 5100);
      const reloadStep = Math.floor(totalSteps * 0.52);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(5, 38);

        if (i === reloadStep) {
          log.add(
            line(
              'NOTICE',
              2001,
              'chan_pjsip.c',
              `Reloaded media_profile=trunk-eu rtp_symmetric=${isBad ? 'no' : 'yes'} ice_support=yes direct_media=no`,
            ),
            true,
          );
        }

        // Harmless differences
        if (i === Math.floor(totalSteps * 0.27)) {
          if (isBad) {
            log.add(line('NOTICE', 2008, 'app_voicemail.c', `Purged expired voicemail spools count=11 freed_kb=4820`));
          } else {
            log.add(line('NOTICE', 2008, 'res_stun_monitor.c', `STUN external address unchanged addr=198.51.100.44`));
          }
        }
        if (i === Math.floor(totalSteps * 0.74)) {
          if (isBad) {
            log.add(line('NOTICE', 2010, 'res_srtp.c', `TLS session ticket key rotated ciphers=AES_256_GCM`));
          } else {
            log.add(line('NOTICE', 2010, 'res_fax.c', `T.38 re-INVITE fallback completed call=${rng.hex(8)} pages=2`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        if (isBad && rng.chance(0.24)) {
          clock.step(1, 8);
          const tid = rng.pick(tids);
          const cid = rng.hex(8);
          const kind = rng.int(0, 2);
          if (kind === 0) {
            log.add(line('WARNING', tid, 'res_rtp_asterisk.c', `RTP inactivity timeout (30s) on channel PJSIP/trunk-eu-${cid} remote=${rng.ipv4Doc()}:${rng.int(10000, 39998)} rx_packets=0`));
          } else if (kind === 1) {
            log.add(line('ERROR', tid, 'chan_pjsip.c', `Call ${cid} media failed: one-way audio disconnect cause=408 (RTP timeout)`));
          } else {
            log.add(line('ERROR', tid, 'bridge_native_rtp.c', `Bridge media error call=${cid} terminating channel after rx_rtp_fail`));
          }
        }
      }

      log.add(line('NOTICE', 2001, 'asterisk.c', `Hourly call summary completed=${rng.int(900, 1800)} host=${node}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

export const webNetworkScenarios = [
  haproxyH2Goaway,
  routerBgpPrefixLimit,
  oidcJwksKidRotation,
  sipRtpNatKeepalive,
];
