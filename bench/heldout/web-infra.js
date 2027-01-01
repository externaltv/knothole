import { createRng } from './random.js';
import {
  runStartEpoch,
  fmtClf,
  fmtSlashSec,
  fmtApacheErr,
  fmtSyslog,
  fmtIso,
  fmtBind,
  createLogBuilder,
  clampInt,
} from './format.js';

// ---------------------------------------------------------------------------
// 1. Nginx access + error log (value, quiet, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const nginxScenario = {
  name: 'nginx-upstream-read-timeout',
  system: 'Nginx reverse proxy (combined access & error log)',
  story:
    'A config reload quietly lowered proxy_read_timeout for the checkout_pool upstream from 30000ms to 150ms. Normal checkout API calls taking 180-600ms then began timing out with thousands of upstream timed out errors and HTTP 504 responses.',
  cause: 'worker config loaded: upstream=checkout_pool proxy_read_timeout=',
  causeType: 'value',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `nginx:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const masterPid = rng.int(1200, 4800);
      const workers = Array.from({ length: 4 }, () => rng.int(5000, 29000));
      const host = isBad ? 'edge-proxy-02.prod.internal' : 'edge-proxy-01.prod.internal';
      const nginxVer = isBad ? '1.26.2' : '1.26.1';
      let cid = rng.int(10000, 90000);

      const errLine = (lvl, wPid, msg, isCause = false) => {
        log.add(`${fmtSlashSec(t)} [${lvl}] ${wPid}#${wPid}: ${msg}`, isCause);
      };

      const accessLine = (ip, method, path, status, bytes, rt, uct, ua, upstream = '-') => {
        log.add(
          `${ip} - - [${fmtClf(t)}] "${method} ${path} HTTP/1.1" ${status} ${bytes} "-" "${ua}" rt=${rt.toFixed(3)} uct=${uct} upstream=${upstream}`
        );
      };

      const uas = [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15',
        'ShopApp/4.12.1 (iOS 18.1)',
        'InventorySync/2.3.0',
        'Prometheus/2.54.0',
      ];
      const staticPaths = [
        '/assets/app.7f3a1c.js',
        '/assets/vendor.91bc2e.js',
        '/assets/styles.44d8a1.css',
        '/images/hero-banner.webp',
        '/images/logo-dark.svg',
        '/favicon.ico',
        '/robots.txt',
      ];
      const apiPaths = [
        '/api/v2/catalog/featured',
        '/api/v2/catalog/search?q=jacket',
        '/api/v2/cart/summary',
        '/api/v2/user/profile',
        '/api/v2/recommendations',
        '/api/v2/inventory/sku-4821',
        '/api/v2/pricing/tiers',
        '/api/v2/shipping/estimates',
        '/api/v2/notifications/unread',
        '/healthz',
        '/metrics',
      ];
      const upstreams = ['10.24.1.11:8080', '10.24.1.12:8080', '10.24.1.13:8080'];
      const checkoutUpstreams = ['10.24.2.21:8090', '10.24.2.22:8090'];

      // Startup notices
      errLine('notice', masterPid, `using the "epoll" event method on ${host}`);
      errLine('notice', masterPid, `nginx/${nginxVer} built with OpenSSL 3.0.13`);
      errLine('notice', masterPid, `OS: Linux 6.6.32-lts x86_64`);
      errLine('notice', masterPid, `getrlimit(RLIMIT_NOFILE): 65536:65536`);
      errLine('notice', masterPid, `start worker processes (count=4)`);
      for (const wp of workers) {
        errLine('notice', masterPid, `start worker process ${wp}`);
      }
      errLine('info', workers[0], `TLS session ticket key rotated (slot=0, valid_for=3600s)`);
      errLine('info', workers[1], `upstream zone api_pool initialized (peers=3, max_fails=3)`);
      errLine('info', workers[2], `upstream zone checkout_pool initialized (peers=2, max_fails=2)`);
      errLine('info', workers[3], `geoip2 database loaded: /etc/nginx/geo/country.mmdb (records=418210)`);
      errLine('info', workers[0], `ocsp stapling cache warmed for shop.example.com`);
      errLine('info', workers[1], `rate limit zone api_per_ip allocated 16777216 bytes`);

      // Harmless difference in good only: legacy redirect map check
      if (!isBad) {
        errLine('info', workers[2], `loaded legacy redirect map /etc/nginx/maps/promo_2025.map (entries=42)`);
      }
      // Harmless difference in bad only: brotli static dictionary info & logrotate notice
      if (isBad) {
        errLine('info', workers[2], `brotli_static precompressed lookup enabled for /assets/`);
      }

      const totalSteps = rng.int(5800, 6800);
      const reloadAt = Math.floor(totalSteps * rng.float(0.16, 0.24));
      let reloaded = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(12, 85);
        const wp = rng.pick(workers);
        cid += rng.int(1, 5);

        if (i === reloadAt) {
          reloaded = true;
          errLine('notice', masterPid, `signal 1 (SIGHUP) received from ${rng.int(9000, 19000)}, reconfiguring`);
          errLine('notice', masterPid, `reconfiguring worker processes`);
          errLine(
            'notice',
            workers[0],
            `worker config loaded: upstream=api_pool proxy_read_timeout=15000ms keepalive=64`
          );
          const timeoutVal = isBad ? '150ms' : '30000ms';
          errLine(
            'notice',
            workers[0],
            `worker config loaded: upstream=checkout_pool proxy_read_timeout=${timeoutVal} keepalive=32`,
            true
          );
          errLine('notice', masterPid, `worker configuration reload complete`);
          continue;
        }

        // Harmless rare events
        if (isBad && i === Math.floor(totalSteps * 0.48)) {
          errLine('notice', masterPid, `signal 10 (SIGUSR1) received, reopening log files`);
        }
        if (isBad && i === Math.floor(totalSteps * 0.72)) {
          errLine('info', wp, `resolver 10.24.0.2 refreshed A records for static-cdn.internal (ttl=300s)`);
        }
        if (!isBad && i === Math.floor(totalSteps * 0.61)) {
          errLine('info', wp, `ocsp stapling response refreshed for shop.example.com (next_update=86400s)`);
        }
        if (i % 1400 === 700) {
          errLine('info', wp, `keepalive connection cache stats: active=${rng.int(40, 180)} idle=${rng.int(12, 60)}`);
        }

        const kind = rng.weighted([
          ['static', 32],
          ['api_ok', 34],
          ['checkout', 22],
          ['not_found', 4],
          ['client_abort', 2],
          ['rate_limit', 1.5],
          ['scanner_400', 1],
          ['upstream_benign_warn', 1.5],
          ['health', 2],
        ]);

        const cip = rng.docIp();
        const ua = rng.pick(uas);

        if (kind === 'static') {
          const p = rng.pick(staticPaths);
          const status = rng.chance(0.18) ? 304 : 200;
          accessLine(cip, 'GET', p, status, status === 304 ? 0 : rng.int(1400, 92000), rng.float(0.001, 0.012), '-', ua);
        } else if (kind === 'api_ok') {
          const p = rng.pick(apiPaths);
          const rt = rng.logNormal(0.032, 0.45);
          accessLine(cip, rng.chance(0.85) ? 'GET' : 'POST', p, 200, rng.int(180, 14500), rt, (rt * 0.92).toFixed(3), ua, rng.pick(upstreams));
        } else if (kind === 'health') {
          accessLine('10.24.0.5', 'GET', '/healthz', 200, 14, rng.float(0.001, 0.003), '-', 'kube-probe/1.30');
        } else if (kind === 'not_found') {
          const bogus = rng.pick(['/wp-login.php', '/.env', '/old-promo-2023', '/api/v1/deprecated', '/images/missing-thumb.png']);
          accessLine(cip, 'GET', bogus, 404, 153, rng.float(0.001, 0.005), '-', ua);
        } else if (kind === 'client_abort') {
          accessLine(cip, 'GET', '/api/v2/catalog/featured', 499, 0, rng.float(0.04, 0.25), '0.021', ua, rng.pick(upstreams));
          if (rng.chance(0.35)) {
            errLine('info', wp, `*${cid} client prematurely closed connection while reading client request line, client: ${cip}, server: shop.example.com`);
          }
        } else if (kind === 'rate_limit') {
          accessLine(cip, 'GET', '/api/v2/catalog/search?q=sale', 429, 178, 0.002, '-', ua);
          errLine('warn', wp, `*${cid} limiting requests, excess: 5.120 by zone "api_per_ip", client: ${cip}, server: shop.example.com`);
        } else if (kind === 'scanner_400') {
          accessLine(cip, 'GET', '/invalid%ZZpath', 400, 157, 0.001, '-', '-');
          if (rng.chance(0.4)) {
            errLine('warn', wp, `*${cid} SSL_do_handshake() failed (SSL: error:0A00010B:SSL routines::wrong version number) while SSL handshaking, client: ${cip}`);
          }
        } else if (kind === 'upstream_benign_warn') {
          errLine('warn', wp, `*${cid} an upstream response is buffered to a temporary file /var/cache/nginx/proxy_temp/4/12/0000000124 while reading upstream, client: ${cip}`);
          accessLine(cip, 'GET', '/api/v2/catalog/export', 200, rng.int(120000, 480000), rng.float(0.08, 0.22), '0.075', ua, rng.pick(upstreams));
        } else if (kind === 'checkout') {
          const path = rng.pick(['/api/v2/checkout/submit', '/api/v2/checkout/authorize', '/api/v2/checkout/tax-quote']);
          const up = rng.pick(checkoutUpstreams);
          const actualMs = clampInt(rng.logNormal(260, 0.42), 75, 1100);
          if (isBad && reloaded && actualMs > 150) {
            // Loud downstream cascade: error log + failed retry + 504 access + upstream disabled
            errLine(
              'error',
              wp,
              `*${cid} upstream timed out (110: Connection timed out) while reading response header from upstream, client: ${cip}, server: shop.example.com, request: "POST ${path} HTTP/1.1", upstream: "http://${up}${path}"`
            );
            errLine(
              'error',
              wp,
              `*${cid} upstream failed after next_upstream retry on checkout_pool: 504 Gateway Timeout, client: ${cip}`
            );
            if (rng.chance(0.35)) {
              errLine('warn', wp, `*${cid} upstream server temporarily disabled while reading response header from upstream: ${up}`);
              errLine('error', wp, `*${cid} no live upstreams while connecting to upstream, client: ${cip}, server: shop.example.com, request: "POST ${path} HTTP/1.1"`);
            }
            accessLine(cip, 'POST', path, 504, 167, 0.151, '0.150', ua, up);
          } else {
            const rt = actualMs / 1000;
            accessLine(cip, 'POST', path, 200, rng.int(340, 2100), rt, (rt * 0.95).toFixed(3), ua, up);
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
// 2. Apache HTTP Server (new, quiet, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const apacheScenario = {
  name: 'apache-mpm-worker-cap',
  system: 'Apache HTTP Server (error & access log)',
  story:
    'During a routine graceful reload, an automated maintenance profile quietly reduced mpm_event MaxRequestWorkers to 16. Under normal daytime traffic the scoreboard saturated immediately, flooding the log with thousands of AH00484 capacity errors and 503 responses.',
  cause: 'Worker pool resized for maintenance profile: MaxRequestWorkers=16',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `apache:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const rootPid = rng.int(800, 3500);
      const childPids = Array.from({ length: 3 }, () => rng.int(4000, 22000));
      const host = isBad ? 'web-eu-04.corp.internal' : 'web-eu-03.corp.internal';

      const aErr = (mod, lvl, pid, msg, isCause = false) => {
        const tid = rng.int(139600000000000, 139999999999999);
        log.add(`[${fmtApacheErr(t, rng.int(0, 999))}] [${mod}:${lvl}] [pid ${pid}:tid ${tid}] ${msg}`, isCause);
      };
      const aAcc = (ip, method, path, status, size) => {
        log.add(`${host}:443 ${ip} - - [${fmtClf(t)}] "${method} ${path} HTTP/2.0" ${status} ${size}`);
      };

      aErr('ssl', 'info', rootPid, 'AH01876: mod_ssl/2.4.59 compiled against Server: Apache/2.4.59, Library: OpenSSL/3.0.13');
      aErr('mpm_event', 'notice', rootPid, `AH00489: Apache/2.4.59 (Unix) OpenSSL/3.0.13 configured -- resuming normal operations on ${host}`);
      aErr('core', 'notice', rootPid, `AH00094: Command line: '/usr/sbin/httpd -D FOREGROUND'`);
      aErr('mpm_event', 'info', rootPid, 'AH00493: ServerLimit=16 ThreadsPerChild=25 MaxRequestWorkers=400');
      aErr('proxy_balancer', 'info', rootPid, 'AH01178: Doing balancers create: balancer://appcluster (members=4)');
      aErr('authz_core', 'info', childPids[0], 'AH01626: authorization rules compiled for vhost portal.example.com');
      aErr('deflate', 'info', childPids[1], 'AH01384: filter compression ratio target set to 6');
      aErr('http2', 'info', rootPid, 'AH10031: mod_http2 (v2.0.26) initialized with H2MaxWorkers=64');
      aErr('ssl', 'info', rootPid, 'AH01914: Configuring server portal.example.com:443 for SSL protocol');
      aErr('ssl', 'info', rootPid, 'AH02560: Init: Session Cache is configured (shmcb:/run/httpd/ssl_scache)');
      aErr('proxy', 'info', rootPid, 'AH01144: Initialized worker pool for http://10.18.4.11:8080');
      aErr('proxy', 'info', rootPid, 'AH01144: Initialized worker pool for http://10.18.4.12:8080');
      aErr('status', 'info', rootPid, 'AH01237: ExtendedStatus enabled for internal /server-status');
      aErr('reqtimeout', 'info', rootPid, 'AH01382: RequestReadTimeout header=20-40,MinRate=500 body=20,MinRate=500');
      aErr('mime', 'info', rootPid, 'AH01597: Loaded 1142 MIME types from /etc/mime.types');
      aErr('log_config', 'info', rootPid, 'AH00646: Buffered access log writer enabled (buffer=64KB)');
      if (!isBad) {
        aErr('socache_shmcb', 'info', rootPid, 'AH00830: Shared memory socache initialized (size=512000 bytes)');
        aErr('rewrite', 'info', childPids[0], 'AH00662: Compiled 14 legacy redirect rules for portal.example.com');
      }
      if (isBad) {
        aErr('socache_shmcb', 'info', rootPid, 'AH00830: Shared memory socache initialized (size=1048576 bytes)');
        aErr('headers', 'info', childPids[2], 'AH01501: HSTS preload header enabled for portal.example.com');
        aErr('brotli', 'info', childPids[1], 'AH03410: mod_brotli compression quality set to 5');
      }

      const paths = [
        '/portal/dashboard',
        '/portal/invoices',
        '/portal/invoices/pdf/2026-02',
        '/portal/tickets/open',
        '/portal/reports/summary',
        '/portal/account/settings',
        '/static/bundle.js',
        '/static/theme.css',
        '/static/icons.woff2',
        '/api/session/keepalive',
        '/api/notifications',
      ];

      const totalSteps = rng.int(5200, 6200);
      const triggerAt = Math.floor(totalSteps * rng.float(0.18, 0.28));
      let degraded = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(15, 95);
        const pid = rng.pick(childPids);
        const cip = rng.docIp();

        if (i === triggerAt) {
          aErr('mpm_event', 'notice', rootPid, 'AH00493: SIGUSR1 received. Doing graceful restart');
          if (isBad) {
            aErr('mpm_event', 'info', rootPid, 'Worker pool resized for maintenance profile: MaxRequestWorkers=16', true);
            degraded = true;
          } else {
            aErr('mpm_event', 'info', rootPid, 'Worker pool retained standard profile: MaxRequestWorkers=400');
          }
          aErr('mpm_event', 'notice', rootPid, 'AH00489: Apache/2.4.59 configured -- resuming normal operations');
          continue;
        }

        if (isBad && i === Math.floor(totalSteps * 0.55)) {
          aErr('watchdog', 'info', rootPid, 'AH02972: Watchdog thread heartbeat ok (interval=30s)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.65)) {
          aErr('ssl', 'info', pid, 'AH02568: OCSP responder stapling cache updated for portal.example.com');
        }

        if (degraded && rng.chance(0.42)) {
          // Loud cascading symptoms
          const p = rng.pick(paths.slice(0, 6));
          aErr(
            'mpm_event',
            'error',
            rootPid,
            'AH00484: server reached MaxRequestWorkers setting, consider raising the MaxRequestWorkers setting'
          );
          if (rng.chance(0.65)) {
            aErr(
              'proxy_http',
              'error',
              pid,
              `(70007)The timeout specified has expired: [client ${cip}:${rng.port()}] AH01102: error reading status line from remote server 10.18.4.12:8080`
            );
          }
          if (rng.chance(0.45)) {
            aErr(
              'proxy',
              'error',
              pid,
              `[client ${cip}:${rng.port()}] AH00898: Error reading from remote server returned by ${p} (failed to allocate worker thread)`
            );
          }
          aAcc(cip, 'GET', p, 503, 299);
          continue;
        }

        const kind = rng.weighted([
          ['ok', 76],
          ['not_mod', 10],
          ['redir', 5],
          ['not_found', 4],
          ['ssl_noise', 1.5],
          ['auth_401', 2],
          ['proxy_warn', 1.5],
        ]);
        const p = rng.pick(paths);
        if (kind === 'ok') {
          aAcc(cip, rng.chance(0.9) ? 'GET' : 'POST', p, 200, rng.int(420, 64000));
        } else if (kind === 'not_mod') {
          aAcc(cip, 'GET', rng.pick(paths.slice(6, 9)), 304, 0);
        } else if (kind === 'redir') {
          aAcc(cip, 'GET', '/', 302, 218);
        } else if (kind === 'not_found') {
          aAcc(cip, 'GET', rng.pick(['/favicon.ico', '/portal/legacy-export', '/xmlrpc.php']), 404, 196);
        } else if (kind === 'auth_401') {
          aAcc(cip, 'GET', '/api/notifications', 401, 142);
        } else if (kind === 'ssl_noise') {
          aErr('ssl', 'info', pid, `[client ${cip}:${rng.port()}] AH01991: SSL input filter read failed (client reset)`);
        } else {
          aErr('proxy_balancer', 'warn', pid, 'AH01185: worker http://10.18.4.14:8080 slow response (412ms), keeping online');
          aAcc(cip, 'GET', p, 200, rng.int(1024, 18000));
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
// 3. Multi-daemon Linux syslog (value, quiet, thousands of loud downstream errors)
// ---------------------------------------------------------------------------
const syslogScenario = {
  name: 'syslog-conntrack-table-sizing',
  system: 'Linux syslog (kernel, sshd, cron, systemd, ntpd, haproxy, rsyslogd)',
  story:
    'A sysctl reload applied net.netfilter.nf_conntrack_max = 4096 instead of 262144 on an edge load balancer host. As normal traffic ramped up, the conntrack table overflowed, producing thousands of kernel packet-drop messages and haproxy backend connection errors.',
  cause: 'Applying sysctl net.netfilter.nf_conntrack_max =',
  causeType: 'value',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `syslog:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const host = isBad ? 'lb-edge-02' : 'lb-edge-01';
      const pids = {
        sshd: rng.int(900, 1400),
        haproxy: rng.int(1500, 2900),
        ntpd: rng.int(600, 899),
        cron: rng.int(500, 599),
        rsyslogd: rng.int(400, 499),
        systemd: 1,
        sysctl: rng.int(3100, 4900),
      };

      const emit = (daemon, pid, msg, isCause = false) => {
        const tag = pid === null ? `${daemon}:` : `${daemon}[${pid}]:`;
        log.add(`${fmtSyslog(t)} ${host} ${tag} ${msg}`, isCause);
      };

      emit('rsyslogd', pids.rsyslogd, `[origin software="rsyslogd" swVersion="${isBad ? '8.2312.0' : '8.2310.0'}"] start`);
      emit('kernel', null, 'Linux version 6.6.32-lts (builder@ci.corp.internal) #1 SMP PREEMPT_DYNAMIC');
      emit('systemd', 1, 'Started Network Time Synchronization Daemon.');
      emit('ntpd', pids.ntpd, 'Listening on interface #2 eth0, 10.10.2.15#123 Enabled');
      emit('sshd', pids.sshd, 'Server listening on 0.0.0.0 port 22.');
      emit('haproxy', pids.haproxy, 'Proxy frontend_https started.');
      emit('haproxy', pids.haproxy, 'Proxy backend_api started (6 active servers).');
      emit('systemd-sysctl', pids.sysctl, 'Applying sysctl net.core.somaxconn = 32768');
      emit('systemd-sysctl', pids.sysctl, 'Applying sysctl net.ipv4.tcp_tw_reuse = 1');
      emit(
        'systemd-sysctl',
        pids.sysctl,
        `Applying sysctl net.netfilter.nf_conntrack_max = ${isBad ? '4096' : '262144'}`,
        true
      );
      emit('systemd-sysctl', pids.sysctl, 'Applying sysctl vm.swappiness = 10');

      if (!isBad) {
        emit('kernel', null, 'nf_conntrack: default automatic helper assignment has been turned off');
      }
      if (isBad) {
        emit('systemd', 1, 'Started Daily apt download activities.');
        emit('kernel', null, 'eth0: Link is Up - 10Gbps/Full - flow control rx/tx');
      }

      const backends = ['api-01', 'api-02', 'api-03', 'api-04', 'api-05', 'api-06'];
      const users = ['opsbot', 'deploy', 'monitor', 'backup'];
      const totalSteps = rng.int(5400, 6400);
      const spikeAt = Math.floor(totalSteps * rng.float(0.22, 0.30));

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(20, 180);

        if (isBad && i === Math.floor(totalSteps * 0.62)) {
          emit('logrotate', rng.int(12000, 18000), 'rotated /var/log/haproxy.log (compressed 18.4 MB)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.58)) {
          emit('ntpd', pids.ntpd, 'kernel reports TIME_ERROR: 0x41: Clock Unsynchronized (transient peer switch)');
        }

        if (isBad && i >= spikeAt && rng.chance(0.45)) {
          const be = rng.pick(backends);
          const cip = rng.docIp();
          emit('kernel', null, `nf_conntrack: nf_conntrack: table full, dropping packet src=${cip} dst=10.10.2.15`);
          emit(
            'haproxy',
            pids.haproxy,
            `Connect() failed for backend backend_api/${be}: Connection timed out (error 110) client=${cip}:${rng.port()}`
          );
          if (rng.chance(0.4)) {
            emit(
              'haproxy',
              pids.haproxy,
              `Server backend_api/${be} health check failed: Layer4 timeout in 2001ms (error)`
            );
          }
          continue;
        }

        const kind = rng.weighted([
          ['haproxy_ok', 58],
          ['haproxy_h2', 16],
          ['sshd_ok', 4],
          ['sshd_scan', 4],
          ['cron', 5],
          ['ntpd', 3],
          ['systemd_session', 4],
          ['kernel_info', 3],
          ['haproxy_warn', 3],
        ]);

        if (kind === 'haproxy_ok') {
          const be = rng.pick(backends);
          emit(
            'haproxy',
            pids.haproxy,
            `${rng.docIp()}:${rng.port()} frontend_https backend_api/${be} 0/0/1/${rng.int(4, 48)}/${rng.int(6, 55)} 200 ${rng.int(310, 19500)} - - ---- ${rng.int(20, 180)}/42/14/3/0 0/0 "GET /v2/items HTTP/1.1"`
          );
        } else if (kind === 'haproxy_h2') {
          const be = rng.pick(backends);
          emit(
            'haproxy',
            pids.haproxy,
            `${rng.docIp()}:${rng.port()} frontend_https backend_api/${be} 0/0/1/${rng.int(2, 22)}/${rng.int(4, 28)} 204 0 - - ---- ${rng.int(20, 180)}/40/12/2/0 0/0 "POST /v2/events HTTP/2.0"`
          );
        } else if (kind === 'sshd_ok') {
          const sp = rng.int(10000, 32000);
          const u = rng.pick(users);
          emit('sshd', sp, `Accepted publickey for ${u} from 10.10.0.${rng.int(10, 40)} port ${rng.port()} ssh2: ED25519 SHA256:${rng.hex(16)}`);
          emit('sshd', sp, `Disconnected from user ${u} 10.10.0.${rng.int(10, 40)} port ${rng.port()}`);
        } else if (kind === 'sshd_scan') {
          const sp = rng.int(10000, 32000);
          emit('sshd', sp, `Invalid user admin from ${rng.docIp()} port ${rng.port()}`);
          emit('sshd', sp, `Connection closed by invalid user admin ${rng.docIp()} port ${rng.port()} [preauth]`);
        } else if (kind === 'cron') {
          emit('CRON', rng.int(10000, 32000), `(root) CMD (/usr/local/bin/metrics-push --quiet)`);
        } else if (kind === 'ntpd') {
          emit('ntpd', pids.ntpd, `synchronized to 10.10.0.123, stratum 2, offset ${rng.float(-0.002, 0.002).toFixed(6)} sec`);
        } else if (kind === 'systemd_session') {
          const sid = rng.int(400, 9999);
          emit('systemd-logind', rng.int(700, 900), `New session ${sid} of user ${rng.pick(users)}.`);
          emit('systemd-logind', rng.int(700, 900), `Removed session ${sid}.`);
        } else if (kind === 'kernel_info') {
          emit('kernel', null, `TCP: eth0: Driver has suspect GRO implementation, TCP performance may be compromised (harmless)`);
        } else {
          const be = rng.pick(backends);
          emit('haproxy', pids.haproxy, `Server backend_api/${be} queue depth reached ${rng.int(4, 11)} (normal burst)`);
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
// 4. Perimeter Firewall / Router Appliance (count, quiet)
// ---------------------------------------------------------------------------
const firewallScenario = {
  name: 'firewall-nat-port-exhaustion',
  system: 'Perimeter firewall & NAT router appliance',
  story:
    'A misconfigured monitoring probe opened thousands of short-lived TCP flows through SNAT rule nat-egress-corp without keepalive reuse. The normal NAT_TRANSLATE event rate jumped ~80x compared to a healthy run, exhausting the ephemeral SNAT port block and triggering outbound drop alerts.',
  cause: 'NAT_TRANSLATE rule=nat-egress-corp proto=tcp',
  causeType: 'count',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `firewall:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const fwHost = isBad ? 'fw-core-b.net.internal' : 'fw-core-a.net.internal';
      const pfPid = rng.int(400, 990);

      const fw = (sev, msg, isCause = false) => {
        log.add(`${fmtIso(t)} ${fwHost} PF[${pfPid}]: ${sev} ${msg}`, isCause);
      };

      fw('INFO', `BOOT_COMPLETE firmware=${isBad ? '9.4.2-p1' : '9.4.2'} interfaces=6 ha_state=ACTIVE`);
      fw('INFO', 'POLICY_LOADED ruleset_sha=8c2f910a rules=148 nat_pools=4');
      fw('INFO', 'BGP_SESSION peer=10.255.0.1 asn=64512 state=ESTABLISHED prefixes=412');
      fw('INFO', 'BGP_SESSION peer=10.255.0.2 asn=64513 state=ESTABLISHED prefixes=412');
      fw('INFO', 'IPSEC_TUNNEL name=branch-west peer=198.51.100.14 state=UP cipher=AES256-GCM');
      fw('INFO', 'IPSEC_TUNNEL name=branch-east peer=203.0.113.22 state=UP cipher=AES256-GCM');
      fw('INFO', 'NAT_POOL_INIT pool=egress-corp addr=198.51.100.10 ports=1024-65535');

      if (!isBad) {
        fw('INFO', 'LLDP_NEIGHBOR iface=xe-0/0/1 chassis=sw-agg-01.net.internal port=et-1/48');
      }
      if (isBad) {
        fw('INFO', 'SNMP_POLL src=10.200.1.50 oid=ifHCInOctets status=OK');
        fw('INFO', 'DHCP_RELAY iface=vlan20 server=10.200.0.10 status=ACTIVE');
      }

      const totalSteps = rng.int(4800, 5800);
      const stormStart = Math.floor(totalSteps * 0.25);

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(25, 190);

        if (isBad && i === Math.floor(totalSteps * 0.7)) {
          fw('INFO', 'CONFIG_BACKUP_OK dest=sftp://backup.net.internal/fw-core-b.cfg bytes=48210');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.5)) {
          fw('INFO', 'IPSEC_REKEY name=branch-west spi=0x' + rng.hex(8) + ' status=OK');
        }

        // Cause: huge count increase of NAT_TRANSLATE rule=nat-egress-corp proto=tcp in bad
        if (isBad && i >= stormStart && rng.chance(0.46)) {
          const src = `10.42.9.${rng.int(10, 14)}`;
          const dst = rng.docIp();
          fw(
            'INFO',
            `NAT_TRANSLATE rule=nat-egress-corp proto=tcp src=${src}:${rng.port()} xlat=198.51.100.10:${rng.port()} dst=${dst}:443`,
            true
          );
          if (i > stormStart + 350 && rng.chance(0.14)) {
            fw(
              'ERROR',
              `NAT_ALLOC_FAILED pool=egress-corp reason=ephemeral_port_exhausted src=${src} dst=${dst}:443 action=DROP`
            );
          }
          continue;
        }

        const kind = rng.weighted([
          ['allow_corp', 38],
          ['allow_dns', 18],
          ['allow_vpn', 14],
          ['drop_scan', 12],
          ['allow_ntp', 5],
          ['nat_normal', 0.8],
          ['nat_media', 5],
          ['icmp_ok', 3],
          ['arp_refresh', 2.2],
          ['ips_notice', 2],
        ]);

        if (kind === 'allow_corp') {
          fw('INFO', `FLOW_ALLOW rule=corp-https-out iface=vlan10 proto=tcp src=${rng.privateIp(10)}:${rng.port()} dst=${rng.docIp()}:443 bytes=${rng.int(512, 48000)}`);
        } else if (kind === 'allow_dns') {
          fw('INFO', `FLOW_ALLOW rule=internal-dns iface=vlan10 proto=udp src=${rng.privateIp(10)}:${rng.port()} dst=10.200.0.53:53 bytes=${rng.int(64, 512)}`);
        } else if (kind === 'allow_vpn') {
          fw('INFO', `FLOW_ALLOW rule=ipsec-branch iface=tun0 proto=tcp src=${rng.privateIp(172)}:${rng.port()} dst=${rng.privateIp(10)}:${rng.pick([443, 5432, 8080])} bytes=${rng.int(240, 24000)}`);
        } else if (kind === 'drop_scan') {
          fw('WARN', `FLOW_DENY rule=wan-default-drop iface=wan0 proto=tcp src=${rng.docIp()}:${rng.port()} dst=198.51.100.10:${rng.pick([22, 23, 3389, 8080, 5900])} flags=SYN`);
        } else if (kind === 'allow_ntp') {
          fw('INFO', `FLOW_ALLOW rule=ntp-sync iface=mgmt0 proto=udp src=10.200.1.${rng.int(2, 40)}:123 dst=10.200.0.123:123 bytes=96`);
        } else if (kind === 'nat_normal') {
          fw(
            'INFO',
            `NAT_TRANSLATE rule=nat-egress-corp proto=tcp src=${rng.privateIp(10)}:${rng.port()} xlat=198.51.100.10:${rng.port()} dst=${rng.docIp()}:443`,
            true
          );
        } else if (kind === 'nat_media') {
          fw('INFO', `NAT_TRANSLATE rule=nat-voip-rtp proto=udp src=${rng.privateIp(10)}:${rng.port()} xlat=198.51.100.11:${rng.port()} dst=${rng.docIp()}:16384`);
        } else if (kind === 'icmp_ok') {
          fw('INFO', `FLOW_ALLOW rule=health-icmp iface=mgmt0 proto=icmp src=10.200.1.5 dst=10.200.1.${rng.int(10, 60)} type=8`);
        } else if (kind === 'arp_refresh') {
          fw('INFO', `ARP_CACHE_UPDATE iface=vlan10 ip=10.42.1.${rng.int(2, 250)} mac=02:00:5e:${rng.hex(2)}:${rng.hex(2)}:${rng.hex(2)}`);
        } else {
          fw('WARN', `IDS_SIGNATURE sig=ET-SCAN-PROBER src=${rng.docIp()} dst=198.51.100.10 action=ALERT_ONLY`);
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
// 5. Mail Server: Postfix + Dovecot + OpenDKIM (new, quiet)
// ---------------------------------------------------------------------------
const mailScenario = {
  name: 'mail-postfix-lmtp-tls-policy',
  system: 'Mail server (Postfix, Dovecot, OpenDKIM)',
  story:
    'A configuration reload applied a transport TLS policy enforcing STARTTLS on the internal Dovecot LMTP delivery socket, which only speaks plaintext over loopback. Inbound mail accepted by smtpd then failed local delivery with TLS handshake errors and piled up in the deferred queue.',
  cause: 'reloaded transport map /etc/postfix/tls_policy (entries=14, enforce_lmtp_tls=yes)',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `mail:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const host = isBad ? 'mx02.mail.example.com' : 'mx01.mail.example.com';
      const pMaster = rng.int(900, 1400);
      const pQmgr = rng.int(1500, 2200);
      const pSmtpd = rng.int(2300, 4200);
      const pCleanup = rng.int(4300, 5200);
      const pLmtp = rng.int(5300, 6200);
      const pSmtp = rng.int(6300, 7200);
      const pDkim = rng.int(7300, 7800);

      const m = (proc, pid, msg, isCause = false) => {
        log.add(`${fmtSyslog(t)} ${host} ${proc}[${pid}]: ${msg}`, isCause);
      };

      const domains = ['alpha.example.com', 'beta.example.org', 'gamma.example.net', 'partner.test'];
      const localUsers = ['billing', 'support', 'alerts', 'orders', 'alice', 'bob', 'carol', 'dave', 'ops', 'security'];

      m('postfix/postfix-script', pMaster - 2, 'starting the Postfix mail system');
      m('postfix/master', pMaster, `daemon started -- version ${isBad ? '3.8.6' : '3.8.5'}, configuration /etc/postfix`);
      m('postfix/qmgr', pQmgr, 'active queue initialized (max_active=20000)');
      m('opendkim', pDkim, 'OpenDKIM Filter v2.11.0 starting (args: -P /run/opendkim/opendkim.pid)');
      m('dovecot', rng.int(800, 899), 'master: Dovecot v2.3.21 starting up for imap, lmtp');
      m('dovecot', rng.int(800, 899), 'lmtp: listening on 127.0.0.1:2424 (ssl=no)');
      if (!isBad) {
        m('postfix/tlsmgr', rng.int(7900, 8200), 'opened smtp TLS session cache btree:/var/lib/postfix/smtp_scache');
      }
      if (isBad) {
        m('postfix/tlsmgr', rng.int(7900, 8200), 'opened smtp TLS session cache lmdb:/var/lib/postfix/smtp_scache');
        m('opendkim', pDkim, 'loaded signing table /etc/opendkim/signing.table (keys=3)');
      }

      const totalSteps = rng.int(1200, 1450); // each step emits ~3-5 lines -> ~5,000 lines
      const reloadAt = Math.floor(totalSteps * 0.22);
      let brokenLmtp = false;

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(80, 420);

        if (i === reloadAt) {
          m('postfix/master', pMaster, 'reload -- version ' + (isBad ? '3.8.6' : '3.8.5') + ', configuration /etc/postfix');
          if (isBad) {
            m('postfix/master', pMaster, 'reloaded transport map /etc/postfix/tls_policy (entries=14, enforce_lmtp_tls=yes)', true);
            brokenLmtp = true;
          } else {
            m('postfix/master', pMaster, 'reloaded transport map /etc/postfix/tls_policy (entries=12, enforce_lmtp_tls=no)');
          }
          continue;
        }

        if (isBad && i === Math.floor(totalSteps * 0.6)) {
          m('postfix/anvil', rng.int(8300, 8600), 'statistics: max connection rate 4/60s for (smtp:192.0.2.44)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.52)) {
          m('dovecot', rng.int(800, 899), 'imap-login: Disconnected: Aborted login by logging out (no auth attempts in 1 secs)');
        }

        const qid = rng.hex(10).toUpperCase();
        const kind = rng.weighted([
          ['inbound', 44],
          ['outbound', 34],
          ['imap_session', 12],
          ['spam_reject', 6],
          ['bounce_550', 4],
        ]);

        if (kind === 'inbound') {
          const rip = rng.docIp();
          const fromDom = rng.pick(domains);
          const toUser = rng.pick(localUsers);
          m('postfix/smtpd', pSmtpd, `connect from mail.${fromDom}[${rip}]`);
          m('postfix/smtpd', pSmtpd, `${qid}: client=mail.${fromDom}[${rip}]`);
          m('postfix/cleanup', pCleanup, `${qid}: message-id=<${rng.hex(12)}@${fromDom}>`);
          m('opendkim', pDkim, `${qid}: DKIM verification successful (d=${fromDom})`);
          m('postfix/qmgr', pQmgr, `${qid}: from=<sender-${rng.int(1, 99)}@${fromDom}>, size=${rng.int(900, 42000)}, nrcpt=1 (queue active)`);
          if (brokenLmtp) {
            m(
              'postfix/lmtp',
              pLmtp,
              `${qid}: to=<${toUser}@example.com>, relay=127.0.0.1[127.0.0.1]:2424, delay=0.14, status=deferred (TLS is required, but was not offered by host 127.0.0.1[127.0.0.1] - delivery failed)`
            );
          } else {
            m(
              'postfix/lmtp',
              pLmtp,
              `${qid}: to=<${toUser}@example.com>, relay=127.0.0.1[127.0.0.1]:2424, delay=${rng.float(0.05, 0.35).toFixed(2)}, status=sent (250 2.0.0 <${toUser}@example.com> Saved)`
            );
            m('postfix/qmgr', pQmgr, `${qid}: removed`);
          }
          m('postfix/smtpd', pSmtpd, `disconnect from mail.${fromDom}[${rip}] ehlo=2 starttls=1 mail=1 rcpt=1 data=1 quit=1`);
        } else if (kind === 'outbound') {
          const toDom = rng.pick(domains);
          const fromUser = rng.pick(localUsers);
          m('postfix/smtpd', pSmtpd, `${qid}: client=app-01.prod.internal[10.20.4.11], sasl_method=PLAIN, sasl_username=mailer`);
          m('postfix/cleanup', pCleanup, `${qid}: message-id=<${rng.hex(12)}@example.com>`);
          m('opendkim', pDkim, `${qid}: DKIM-Signature field added (s=2026a, d=example.com)`);
          m('postfix/qmgr', pQmgr, `${qid}: from=<${fromUser}@example.com>, size=${rng.int(1200, 28000)}, nrcpt=1 (queue active)`);
          m(
            'postfix/smtp',
            pSmtp,
            `${qid}: to=<user${rng.int(1, 500)}@${toDom}>, relay=mx.${toDom}[${rng.docIp()}]:25, delay=${rng.float(0.2, 1.4).toFixed(2)}, dsn=2.0.0, status=sent (250 2.0.0 OK)`
          );
          m('postfix/qmgr', pQmgr, `${qid}: removed`);
        } else if (kind === 'imap_session') {
          const u = rng.pick(localUsers);
          const ip = rng.privateIp(10);
          m('dovecot', rng.int(800, 899), `imap-login: Login: user=<${u}>, method=PLAIN, rip=${ip}, lip=10.20.1.5, TLS`);
          m('dovecot', rng.int(800, 899), `imap(${u}): Logged out in=${rng.int(120, 4800)} out=${rng.int(500, 62000)}`);
        } else if (kind === 'spam_reject') {
          const rip = rng.docIp();
          m('postfix/smtpd', pSmtpd, `NOQUEUE: reject: RCPT from unknown[${rip}]: 554 5.7.1 Service unavailable; Client host [${rip}] blocked using rbl.test`);
        } else {
          const rip = rng.docIp();
          m('postfix/smtpd', pSmtpd, `NOQUEUE: reject: RCPT from mail.partner.test[${rip}]: 550 5.1.1 <nosuchuser${rng.int(1, 90)}@example.com>: Recipient address rejected: User unknown`);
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
// 6. BIND9 DNS Recursive Resolver (missing, quiet)
// ---------------------------------------------------------------------------
const bindScenario = {
  name: 'bind-dnssec-trust-anchor-missing',
  system: 'BIND9 DNS recursive resolver',
  story:
    'In the healthy run, BIND9 initializes the root DNSSEC trust anchor on startup. In the bad run, an empty managed-keys mount caused the trust anchor load step to be absent entirely, resulting in DNSSEC validation SERVFAIL errors for signed external domains.',
  cause: 'managed-keys-zone: Key 20326 for zone . is now trusted',
  causeType: 'missing',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `bind:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const ver = isBad ? '9.18.28' : '9.18.27';
      const nsHost = isBad ? 'dns-rec-02.corp.internal' : 'dns-rec-01.corp.internal';

      const bLine = (cat, lvl, msg, isCause = false) => {
        log.add(`${fmtBind(t)} ${cat}: ${lvl}: ${msg}`, isCause);
      };

      bLine('general', 'notice', `starting BIND ${ver} (Extended Support Version) on ${nsHost}`);
      bLine('general', 'info', 'running on Linux x86_64 6.6.32-lts');
      bLine('general', 'info', 'found 4 CPUs, using 4 worker threads');
      bLine('general', 'info', 'using 4 UDP listeners per interface');
      bLine('network', 'info', 'listening on IPv4 interface lo, 127.0.0.1#53');
      bLine('network', 'info', 'listening on IPv4 interface eth0, 10.200.0.53#53');
      bLine('general', 'info', 'sizing zone task pool based on 6 zones');
      bLine('config', 'info', 'loading configuration from \'/etc/bind/named.conf\'');
      bLine('general', 'info', 'configuring command channel from \'/etc/bind/rndc.key\'');
      bLine('general', 'info', 'zone corp.internal/IN: loaded serial 2026031001');
      bLine('general', 'info', 'zone 10.in-addr.arpa/IN: loaded serial 2026030904');
      bLine('general', 'info', 'zone localhost/IN: loaded serial 2');

      // Missing cause: present in good, absent in bad
      if (!isBad) {
        bLine('general', 'info', 'managed-keys-zone: loaded serial 18');
        bLine('general', 'info', 'managed-keys-zone: Key 20326 for zone . is now trusted', true);
      } else {
        // Harmless bad-only startup details
        bLine('general', 'info', 'prefetch eligibility threshold set to 2s (trigger=9s)');
        bLine('network', 'info', 'TCP listen backlog set to 1024');
      }
      if (!isBad) {
        bLine('general', 'info', 'GeoIP2 support initialized (default directory /usr/share/GeoIP)');
      }
      bLine('general', 'notice', 'all zones loaded');
      bLine('general', 'notice', 'running');

      const internalHosts = [
        'db-primary.corp.internal',
        'redis-cache.corp.internal',
        'auth.svc.internal',
        'billing.svc.internal',
        'metrics.corp.internal',
        'kafka-01.corp.internal',
        'git.corp.internal',
      ];
      const externalSigned = [
        'api.vendor-a.example.com',
        'packages.mirror.example.org',
        'cdn.assets.example.net',
        'webhooks.partner.example.com',
        'registry.builds.example.org',
      ];
      const qtypes = ['A', 'AAAA', 'SRV', 'TXT', 'CNAME'];

      const totalSteps = rng.int(4400, 5200);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(15, 110);
        const client = `${rng.privateIp(10)}#${rng.port()}`;

        if (isBad && i === Math.floor(totalSteps * 0.44)) {
          bLine('general', 'info', 'received control channel command \'stats\'');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.57)) {
          bLine('general', 'info', 'automatic empty zone: 168.192.IN-ADDR.ARPA verified');
        }

        const kind = rng.weighted([
          ['q_internal', 52],
          ['q_external_signed', 24],
          ['q_ptr', 10],
          ['q_nxdomain', 6],
          ['cache_clean', 3],
          ['lame_warn', 2],
          ['edns_fallback', 1.5],
          ['xfer_info', 1.5],
        ]);

        if (kind === 'q_internal') {
          const h = rng.pick(internalHosts);
          bLine('queries', 'info', `client @0x${rng.hex(12)} ${client} (${h}): query: ${h} IN ${rng.pick(qtypes)} +E(0)K (10.200.0.53)`);
        } else if (kind === 'q_external_signed') {
          const h = rng.pick(externalSigned);
          bLine('queries', 'info', `client @0x${rng.hex(12)} ${client} (${h}): query: ${h} IN A +E(0)D (10.200.0.53)`);
          if (isBad && rng.chance(0.55)) {
            bLine('dnssec', 'error', `validating ${h}/A: no valid signature found (broken trust chain)`);
            bLine('lame-servers', 'info', `SERVFAIL error resolving '${h}/A/IN': 198.51.100.53#53`);
          }
        } else if (kind === 'q_ptr') {
          const ptr = `${rng.int(1, 250)}.${rng.int(1, 50)}.10.in-addr.arpa`;
          bLine('queries', 'info', `client @0x${rng.hex(12)} ${client} (${ptr}): query: ${ptr} IN PTR + (10.200.0.53)`);
        } else if (kind === 'q_nxdomain') {
          const h = `svc-${rng.int(100, 999)}.unknown.test`;
          bLine('queries', 'info', `client @0x${rng.hex(12)} ${client} (${h}): query: ${h} IN A + (10.200.0.53)`);
        } else if (kind === 'cache_clean') {
          bLine('database', 'info', `cleaning cache: expired ${rng.int(12, 180)} records, heap=${rng.int(14, 48)}MB`);
        } else if (kind === 'lame_warn') {
          bLine('lame-servers', 'info', `network unreachable resolving 'stale-peer.example.net/AAAA/IN': 203.0.113.99#53`);
        } else if (kind === 'edns_fallback') {
          bLine('edns-disabled', 'info', `success resolving 'legacy-ns.example.org/A' after disabling EDNS`);
        } else {
          bLine('xfer-in', 'info', 'zone corp.internal/IN: refresh check: serial unchanged (2026031001)');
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

export const webInfraScenarios = [
  nginxScenario,
  apacheScenario,
  syslogScenario,
  firewallScenario,
  mailScenario,
  bindScenario,
];
