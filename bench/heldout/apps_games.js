// 3D game client, dedicated multiplayer game server, iOS mobile app (os_log), and Desktop CAD studio app.

import { createRng } from './random.js';
import {
  createLogBuilder,
  createClock,
  epoch,
  fmtUnreal,
  fmtTimeMs,
  pad2,
  pad3,
  pad6,
  utcParts,
  pickWeightedFn,
} from './helpers.js';

// ---------------------------------------------------------------------------
// 21. 3D Game client (Unreal-style engine log): GPU driver invalidates PSO cache
// ---------------------------------------------------------------------------
const gameclientShaderPsoStall = {
  name: 'gameclient-shader-pso-stall',
  system: '3D Game client log (Unreal-style C++ engine format)',
  story:
    'A GPU driver update invalidated the binary PSO shader pipeline cache at startup, forcing runtime Vulkan shader compilation during gameplay and causing hundreds of frame-hitch and audio underrun errors.',
  cause: 'LogShaderPipelineCache: Warning: PSO cache version mismatch',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `gameclient-shader-pso-stall:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const drv = isBad ? '555.99' : '555.85';
      const cl = isBad ? 'CL-88412' : 'CL-88390';
      const startMs = epoch(2026, 5, isBad ? 13 : 12, rng.int(18, 22), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);
      let frame = 0;

      const ulog = (cat, verb, msg, t = clock.now()) => {
        const f = String(frame % 1000).padStart(3, ' ');
        return `[${fmtUnreal(t)}][${f}]${cat}: ${verb}: ${msg}`;
      };

      const zones = ['Ironhold_Plaza', 'Sunken_Catacombs', 'Skybridge_North', 'Foundry_Core', 'Verdant_Reach'];

      log.add(ulog('LogInit', 'Display', `Engine build=${cl} platform=Win64 renderer=VulkanRHI session=${rng.hex(8)}`));
      log.add(ulog('LogVulkanRHI', 'Display', `Adapter="GPU-4070-Sim" driver=${drv} vram_mb=12288`, clock.step(12, 35)));
      log.add(ulog('LogAudioMixer', 'Display', `Initialized WASAPI output 48000Hz buffer_frames=256`, clock.step(8, 20)));

      if (isBad) {
        log.add(
          ulog(
            'LogShaderPipelineCache',
            'Warning',
            `PSO cache version mismatch (cached driver=555.85 current=${drv}), discarding binary cache`,
            clock.step(15, 40),
          ),
          true,
        );
        log.add(ulog('LogInput', 'Display', `Loaded Gamepad-Pro haptics profile firmware=0x0356`, clock.step(10, 25)));
      } else {
        log.add(ulog('LogShaderPipelineCache', 'Display', `Loaded binary PSO cache entries=18420 precompiled=100% dur_ms=412`, clock.step(15, 40)));
        log.add(ulog('LogReplay', 'Display', `Allocated instant replay ring buffer size_mb=256`, clock.step(10, 25)));
      }

      const normalTemplates = [
        { w: 210, fn: () => ulog('LogNet', 'Verbose', `Recv snapshot seq=${rng.int(10000, 99999)} actors=${rng.int(34, 92)} rtt_ms=${rng.int(18, 46)}`) },
        { w: 170, fn: () => ulog('LogStreaming', 'Display', `Streamed cell=${rng.pick(zones)}_${rng.int(1, 16)} lod=${rng.int(0, 2)} dur_ms=${rng.int(2, 11)}`) },
        { w: 135, fn: () => ulog('LogRHI', 'Display', `FrameStats fps=${rng.int(110, 144)} gpu_ms=${rng.float(5.2, 8.6).toFixed(2)} draw_calls=${rng.int(1400, 2800)}`) },
        { w: 105, fn: () => ulog('LogPhysics', 'Verbose', `Step completed bodies=${rng.int(420, 880)} substeps=2 ms=${rng.float(0.9, 2.4).toFixed(2)}`) },
        { w: 85, fn: () => ulog('LogAnim', 'Verbose', `Evaluated skeletal meshes=${rng.int(18, 48)} blend_ms=${rng.float(0.6, 1.8).toFixed(2)}`) },
        { w: 65, fn: () => ulog('LogAudioMixer', 'Verbose', `Active voices=${rng.int(14, 42)} dsp_load_pct=${rng.int(11, 28)}`) },
        { w: 50, fn: () => ulog('LogParticles', 'Verbose', `Niagara systems active=${rng.int(22, 64)} gpu_sim_ms=${rng.float(0.4, 1.5).toFixed(2)}`) },
        { w: 38, fn: () => ulog('LogUI', 'Display', `HUD layout refresh widgets=${rng.int(12, 34)} ms=0.${rng.int(2, 9)}`) },
        { w: 28, fn: () => ulog('LogWorld', 'Display', `Entered sublevel ${rng.pick(zones)} lighting=Lumen`) },
        { w: 22, fn: () => ulog('LogSaveGame', 'Display', `Autosave checkpoint slot=0 bytes=${rng.int(42000, 96000)} dur_ms=${rng.int(6, 22)}`) },
        { w: 16, fn: () => ulog('LogAI', 'Verbose', `Crowd manager tick agents=${rng.int(16, 40)} ms=0.${rng.int(3, 9)}`) },
        { w: 12, fn: () => ulog('LogStreaming', 'Warning', `Texture pool transient pressure over_budget_mb=${rng.int(12, 48)} mip_bias=0`) },
        { w: 9, fn: () => ulog('LogNet', 'Display', `Voice chat packet stats jitter_ms=${rng.int(2, 14)} loss=0.0%`) },
        { w: 6, fn: () => ulog('LogGarbage', 'Display', `Incremental GC sweep objects=${rng.int(12000, 38000)} dur_ms=${rng.float(1.1, 3.8).toFixed(2)}`) },
        { w: 3, fn: () => ulog('LogNet', 'Warning', `Dropped 1 out-of-order unreliable voice packet from peer=${rng.hex(6)}`) },
        { w: 1.5, fn: () => ulog('LogHttp', 'Error', `Optional telemetry analytics ping timed out (non-fatal)`) },
      ];

      const totalSteps = isBad ? rng.int(3900, 4300) : rng.int(4100, 4500);

      for (let i = 0; i < totalSteps; i++) {
        frame++;
        clock.step(6, 18);

        if (i === Math.floor(totalSteps * 0.34)) {
          if (isBad) {
            log.add(ulog('LogRHI', 'Display', `HDR10 display metadata verified max_nits=800`));
          } else {
            log.add(ulog('LogAudioMixer', 'Display', `Enumerated 2 capture devices default="Studio Mic"`));
          }
        }
        if (i === Math.floor(totalSteps * 0.72)) {
          if (isBad) {
            log.add(ulog('LogSaveGame', 'Display', `Cloud sync heartbeat ok quota_used=14%`));
          } else {
            log.add(ulog('LogInit', 'Display', `Overlay hook active fps_counter=disabled`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream shader compile hitches & audio underruns in bad (~950 lines)
        if (isBad && rng.chance(0.24)) {
          clock.step(1, 5);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(ulog('LogVulkanRHI', 'Error', `Runtime PSO compilation stalled render thread pipeline=0x${rng.hex(8)} compile_ms=${rng.int(95, 420)} frame_budget_failed`));
          } else if (k === 1) {
            log.add(ulog('LogRHI', 'Warning', `Frame hitch detected delta_ms=${rng.int(110, 460)} target_ms=8.33 zone=${rng.pick(zones)}`));
          } else {
            log.add(ulog('LogAudioMixer', 'Error', `Audio buffer underrun failed during render stall missed_callbacks=${rng.int(2, 9)}`));
          }
        }
      }

      log.add(ulog('LogExit', 'Display', `Client session summary frames=${frame} build=${cl}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 22. Dedicated multiplayer game server: navmesh off-mesh link replanning storm
// ---------------------------------------------------------------------------
const gameserverNavmeshPathStorm = {
  name: 'gameserver-navmesh-path-storm',
  system: 'Dedicated multiplayer game server tick log',
  story:
    'A map patch blocked a citadel doorway link, causing AI bots to trigger NavMesh.ReplanOffMeshLink in citadel_east ~100x more often than normal, blowing tick budgets and flooding thousands of snapshot and physics desync errors.',
  cause: 'NavMesh.ReplanOffMeshLink zone=citadel_east',
  causeType: 'count',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `gameserver-navmesh-path-storm:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const shard = isBad ? 'eu-central-gs09' : 'eu-central-gs04';
      const build = isBad ? '1.8.4' : '1.8.3';
      const matchId = `m_${rng.hex(8)}`;
      const startMs = epoch(2026, 5, isBad ? 15 : 14, 0, rng.int(1, 20), rng.int(0, 50));
      const clock = createClock(startMs, rng);
      let tick = rng.int(1000, 4000);

      const glog = (lvl, sys, msg, t = clock.now()) =>
        `[${fmtTimeMs(t)}] [Tick ${String(tick).padStart(6, ' ')}] [${lvl}] [${sys}] ${msg}`;

      const zones = ['citadel_west', 'harbor_dock', 'foundry_upper', 'market_plaza', 'bridge_south'];

      log.add(glog('INFO', 'Server.Boot', `Dedicated server build=${build} shard=${shard} match=${matchId} tickrate=60 max_players=64`));
      log.add(glog('INFO', 'World.Map', `Loaded map=citadel_siege navmesh_tiles=148 entities=1840`, clock.step(10, 30)));

      if (isBad) {
        log.add(glog('INFO', 'Net.Spectator', `Connected spectator relay dst=10.60.2.14:27020`, clock.step(10, 30)));
      } else {
        log.add(glog('INFO', 'World.Loot', `Shuffled dynamic loot spawn table seed=0x${rng.hex(6)}`, clock.step(10, 30)));
      }

      const normalTemplates = [
        { w: 220, fn: () => glog('INFO', 'Net.Snap', `Broadcast snapshot players=${rng.int(48, 64)} bytes=${rng.int(1400, 4200)} encode_ms=${rng.float(0.8, 2.9).toFixed(2)}`) },
        { w: 170, fn: () => glog('INFO', 'World.Tick', `Tick summary sim_ms=${rng.float(3.4, 9.8).toFixed(2)} budget_ms=16.67 entities=${rng.int(1620, 1940)}`) },
        { w: 140, fn: () => glog('INFO', 'Physics.Sim', `Broadphase pairs=${rng.int(340, 820)} contacts=${rng.int(80, 240)} ms=${rng.float(1.1, 3.2).toFixed(2)}`) },
        { w: 110, fn: () => glog('INFO', 'Combat.Hit', `Validated hit attacker=p_${rng.int(1, 64)} target=p_${rng.int(1, 64)} dmg=${rng.int(14, 95)} lag_comp_ms=${rng.int(22, 68)}`) },
        { w: 90, fn: () => glog('INFO', 'AI.Behavior', `Squad decision squad=${rng.int(1, 8)} zone=${rng.pick(zones)} goal=flank agents=4`) },
        { w: 72, fn: () => glog('INFO', 'Net.Recv', `Processed input batch packets=${rng.int(54, 128)} dropped=0`) },
        { w: 58, fn: () => glog('INFO', 'Inventory.Sync', `Committed item transfer player=p_${rng.int(1, 64)} item_id=${rng.int(100, 999)}`) },
        { w: 42, fn: () => glog('INFO', 'Match.State', `Objective score alpha=${rng.int(0, 100)} bravo=${rng.int(0, 100)} remaining_s=${rng.int(60, 900)}`) },
        { w: 32, fn: () => glog('INFO', 'AI.Nav', `NavMesh.PathComplete zone=${rng.pick(zones)} nodes=${rng.int(8, 34)} ms=0.${rng.int(2, 9)}`) },
        { w: 24, fn: () => glog('INFO', 'AntiCheat.Check', `Movement audit window=5s players=64 flags=0`) },
        { w: 18, fn: () => glog('INFO', 'Voice.Relay', `Relayed voice frames channels=${rng.int(6, 16)} kbps=${rng.int(140, 420)}`) },
        { w: 14, fn: () => glog('INFO', 'Stats.Perf', `Memory rss_mb=${rng.int(1120, 1480)} cpu_pct=${rng.int(28, 52)}`) },
        { w: 10, fn: () => glog('WARN', 'Net.Recv', `Client p_${rng.int(1, 64)} high latency ping_ms=${rng.int(180, 290)} jitter_ms=${rng.int(25, 60)}`) },
        { w: 6, fn: () => glog('INFO', 'Chat.Log', `Team quick-call player=p_${rng.int(1, 64)} code=REGROUP`) },
        { w: 3, fn: () => glog('ERROR', 'Net.Recv', `Malformed movement delta packet from p_${rng.int(1, 64)} ignored (clamped)`) },
      ];

      const totalSteps = isBad ? rng.int(10800, 11600) : rng.int(11200, 12000);
      const stormStart = Math.floor(totalSteps * 0.14);

      for (let i = 0; i < totalSteps; i++) {
        tick++;
        clock.step(14, 19);

        // Normal rare replan (~10 in good) vs storm (~1,150 in bad)
        if (!isBad && rng.chance(0.00085)) {
          log.add(
            glog('INFO', 'AI.Nav', `NavMesh.ReplanOffMeshLink zone=citadel_east agent=bot_${rng.int(1, 24)} link_id=412 cost_ms=${rng.float(0.6, 2.4).toFixed(2)}`),
            true,
          );
        } else if (isBad && i >= stormStart && rng.chance(0.118)) {
          log.add(
            glog('INFO', 'AI.Nav', `NavMesh.ReplanOffMeshLink zone=citadel_east agent=bot_${rng.int(1, 24)} link_id=412 cost_ms=${rng.float(4.2, 14.8).toFixed(2)}`),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.39)) {
          if (isBad) {
            log.add(glog('INFO', 'World.Weather', `Transitioned weather preset=overcast_light dur_s=30`));
          } else {
            log.add(glog('INFO', 'Match.Vote', `Next map vote tally recorded map=harbor_night votes=28`));
          }
        }
        if (i === Math.floor(totalSteps * 0.74)) {
          if (isBad) {
            log.add(glog('INFO', 'Stats.Telemetry', `Flushed match telemetry beacon batch=240`));
          } else {
            log.add(glog('INFO', 'AI.Spawn', `Despawned 2 idle reserve bots outside active sector`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Loud downstream tick overrun & client desync storm (~4,600 errors)
        if (isBad && i >= stormStart + 40 && rng.chance(0.48)) {
          clock.step(0, 3);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(glog('ERROR', 'World.Tick', `TickBudgetExceeded error: sim_ms=${rng.float(48.0, 128.0).toFixed(1)} budget_ms=16.67 server_stall_failed`));
          } else if (k === 1) {
            log.add(glog('ERROR', 'Net.Snap', `ClientSnapshotDeliveryFailed player=p_${rng.int(1, 64)} queue_overflow dropped_snaps=${rng.int(3, 14)}`));
          } else {
            log.add(glog('ERROR', 'Physics.Sim', `EntityDesyncError player=p_${rng.int(1, 64)} rubberband_dist=${rng.float(2.4, 9.8).toFixed(2)}m failed_prediction`));
          }
        }
      }

      if (!isBad) {
        log.add(
          glog('INFO', 'AI.Nav', `NavMesh.ReplanOffMeshLink zone=citadel_east agent=bot_4 link_id=412 cost_ms=1.12`),
          true,
        );
      }

      log.add(glog('INFO', 'Match.State', `Match window complete shard=${shard} ticks=${tick}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 23. Phone app log (iOS unified os_log): Keychain locked during background refresh
// ---------------------------------------------------------------------------
const iosAppKeychainAccessibility = {
  name: 'ios-app-keychain-accessibility',
  system: 'iOS mobile app unified os_log / Console format',
  story:
    'A background refresh woke the app while the handset was locked, and reading an OAuth token stored with WhenUnlocked accessibility failed with errSecInteractionNotAllowed (-25308), cascading into hundreds of 401 sync failures.',
  cause: 'SecItemCopyMatching errSecInteractionNotAllowed (-25308)',
  causeType: 'new',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `ios-app-keychain-accessibility:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const pid = isBad ? rng.int(5100, 7900) : rng.int(2200, 4900);
      const iosVer = isBad ? '18.3.2' : '18.3.1';
      const appVer = isBad ? '4.9.1 (4912)' : '4.9.0 (4908)';
      const startMs = epoch(2026, 5, isBad ? 15 : 14, rng.int(7, 11), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);

      const ilog = (sub, lvl, msg, t = clock.now()) => {
        const p = utcParts(t);
        const us = pad6(p.ms * 1000 + rng.int(0, 999));
        const tid = rng.int(180000, 290000);
        return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.min)}:${pad2(p.sec)}.${us}-0700 TransitGo[${pid}:${tid}] [${sub}] <${lvl}>: ${msg}`;
      };

      const routes = ['/v3/arrivals', '/v3/alerts', '/v3/passes', '/v3/trips/active', '/v3/stations/nearby'];

      log.add(ilog('AppLifecycle', 'Notice', `Launched TransitGo ${appVer} iOS=${iosVer} device=iPhone16,1`));
      log.add(ilog('CoreData', 'Info', `Opened SQLite persistent store TransitCache.sqlite wal=true`, clock.step(10, 30)));
      log.add(ilog('BGTasks', 'Notice', `Registered BGAppRefreshTask identifier=com.example.transitgo.sync`, clock.step(8, 25)));

      if (isBad) {
        log.add(ilog('WidgetKit', 'Info', `Reloaded Home Screen departure widget timeline entries=12`, clock.step(15, 40)));
      } else {
        log.add(ilog('Spotlight', 'Info', `Updated CoreSpotlight favorite stations index count=8`, clock.step(15, 40)));
      }

      const normalTemplates = [
        { w: 200, fn: () => ilog('URLSession', 'Info', `GET https://api.transit.example${rng.pick(routes)} status=200 dur_ms=${rng.int(28, 190)} bytes=${rng.int(640, 18400)}`) },
        { w: 160, fn: () => ilog('MapTiles', 'Info', `Rendered vector tile z=${rng.int(12, 16)} x=${rng.int(1000, 9000)} y=${rng.int(1000, 9000)} cache=hit`) },
        { w: 130, fn: () => ilog('LocationMgr', 'Info', `Location update lat=37.${rng.int(7000, 8100)} lon=-122.${rng.int(3900, 4900)} acc_m=${rng.int(5, 22)}`) },
        { w: 100, fn: () => ilog('CoreData', 'Info', `Saved managed object context inserted=${rng.int(2, 24)} updated=${rng.int(4, 40)} ms=${rng.int(2, 14)}`) },
        { w: 80, fn: () => ilog('UIKitNav', 'Info', `View appeared screen=${rng.pick(['DeparturesVC', 'MapVC', 'PassWalletVC', 'AlertsVC'])}`) },
        { w: 62, fn: () => ilog('OfflineCache', 'Info', `Schedule cache lookup line=M${rng.int(1, 14)} hit=true age_s=${rng.int(10, 290)}`) },
        { w: 48, fn: () => ilog('AuthStore', 'Info', `Token validity check expires_in_s=${rng.int(400, 3400)} state=valid`) },
        { w: 36, fn: () => ilog('PushKit', 'Info', `APNs silent notification received topic=arrivals_delta seq=${rng.int(1000, 9999)}`) },
        { w: 26, fn: () => ilog('SwiftUI', 'Info', `Committed list diff rows=${rng.int(8, 42)} layout_ms=${rng.float(0.8, 3.4).toFixed(1)}`) },
        { w: 18, fn: () => ilog('BGTasks', 'Info', `Background fetch cycle completed new_data=true dur_ms=${rng.int(140, 620)}`) },
        { w: 14, fn: () => ilog('MapTiles', 'Default', `Tile cache miss z=15 fetched from cdn.transit.example ms=${rng.int(45, 180)}`) },
        { w: 10, fn: () => ilog('NetworkPath', 'Notice', `NWPathMonitor interface=wifi expensive=false constrained=false`) },
        { w: 7, fn: () => ilog('MetricKit', 'Info', `Telemetry checkpoint mem_mb=${rng.int(74, 132)} thermal=nominal`) },
        { w: 5, fn: () => ilog('LocationMgr', 'Default', `GPS accuracy degraded acc_m=65 (indoor tunnel)`) },
        { w: 2, fn: () => ilog('URLSession', 'Error', `Transient NSURLErrorTimedOut (-1001) on optional banner image, ignored`) },
      ];

      const totalSteps = isBad ? rng.int(3200, 3600) : rng.int(3300, 3700);
      const wakeAt = Math.floor(totalSteps * rng.float(0.22, 0.34));
      let lockedWake = false;

      for (let i = 0; i < totalSteps; i++) {
        clock.step(12, 85);

        if (isBad && !lockedWake && i === wakeAt) {
          lockedWake = true;
          log.add(ilog('AppLifecycle', 'Notice', `Background wake reason=BGAppRefreshTask protectedDataAvailable=false`));
          for (let k = 0; k < 3; k++) {
            clock.step(15, 45);
            log.add(
              ilog(
                'AuthStore',
                'Error',
                `Keychain read failed account=oauth_access_token: SecItemCopyMatching errSecInteractionNotAllowed (-25308) attr=kSecAttrAccessibleWhenUnlocked`,
              ),
              true,
            );
          }
        }

        if (i === Math.floor(totalSteps * 0.46)) {
          if (isBad) {
            log.add(ilog('Haptics', 'Info', `CHHapticEngine prewarm completed`));
          } else {
            log.add(ilog('MetricKit', 'Info', `Archived daily MXMetricPayload size_kb=18`));
          }
        }
        if (i === Math.floor(totalSteps * 0.78)) {
          if (isBad) {
            log.add(ilog('PowerState', 'Info', `ProcessInfo.isLowPowerModeEnabled=false battery=78%`));
          } else {
            log.add(ilog('LocationMgr', 'Info', `Authorized fullAccuracy=true purpose=navigation`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream 401 & background sync failures (~750 errors)
        if (isBad && lockedWake && rng.chance(0.32)) {
          clock.step(2, 12);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(ilog('URLSession', 'Error', `HTTP 401 Unauthorized on GET https://api.transit.example${rng.pick(routes)} reason=missing_bearer_token`));
          } else if (k === 1) {
            log.add(ilog('BGTasks', 'Error', `BGAppRefreshTask failed id=com.example.transitgo.sync err="auth_header_empty"`));
          } else {
            log.add(ilog('SyncEngine', 'Error', `Sync pass failed retries=${rng.int(1, 4)} status=unauthenticated`));
          }
        }
      }

      log.add(ilog('AppLifecycle', 'Notice', `Session telemetry flushed app=${appVer}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: [] };
  },
};

// ---------------------------------------------------------------------------
// 24. Desktop CAD Studio app: scratch disk path points to read-only NFS share
// ---------------------------------------------------------------------------
const desktopCadSwapPathReadonly = {
  name: 'desktop-cad-swap-path-readonly',
  system: 'Desktop Qt/C++ CAD workstation application log',
  story:
    'After a profile migration, the scratch disk mount changed from rw,nvme to ro,nfs4, causing background autosave recovery journals and undo-history disk spills to fail repeatedly during editing.',
  cause: 'scratch_dir_mount=',
  causeType: 'value',
  make(seed) {
    function run(isBad) {
      const rng = createRng(seed, `desktop-cad-swap-path-readonly:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const ver = isBad ? '2026.2.1' : '2026.2.0';
      const startMs = epoch(2026, 5, isBad ? 17 : 16, rng.int(9, 15), rng.int(0, 40), rng.int(0, 50));
      const clock = createClock(startMs, rng);
      const tids = isBad ? ['0x3b10', '0x3b14', '0x3b1c', '0x3b28'] : ['0x2a10', '0x2a14', '0x2a1c', '0x2a28'];

      const clog = (lvl, sub, msg, t = clock.now()) =>
        `${fmtTimeMs(t)} | ${rng.pick(tids)} | ${lvl} | ${sub.padEnd(12)} | ${msg}`;

      const parts = ['turbine_housing.cad', 'flange_mount_v4.cad', 'gearbox_shaft.cad', 'impeller_blade.cad', 'bracket_asm.cad'];

      log.add(clog('INF', 'app.init', `KestrelCAD Studio ${ver} starting qt=6.7.2 opengl=4.6`));
      log.add(clog('INF', 'license.mgr', `Floating license seat acquired server=lic.internal:27000 feature=CAD_PRO`, clock.step(15, 45)));
      log.add(
        clog(
          'INF',
          'workspace.io',
          `Initialized scratch_dir_mount=${isBad ? 'ro,nfs4' : 'rw,nvme'} path=${isBad ? '/mnt/ro-share/cad_swap' : '/var/local/cad_swap'} quota_gb=32`,
          clock.step(10, 30),
        ),
        true,
      );
      log.add(clog('INF', 'gpu.mem', `Allocated viewport VBO pool size_mb=2048 device="WorkstationGPU"`, clock.step(10, 30)));

      if (isBad) {
        log.add(clog('INF', 'input.hid', `Enumerated 3D SpaceMouse HID device axes=6`, clock.step(15, 40)));
      } else {
        log.add(clog('INF', 'color.icc', `Loaded monitor ICC profile sRGB_IEC61966-2.1`, clock.step(15, 40)));
      }

      const normalTemplates = [
        { w: 200, fn: () => clog('INF', 'viewport.gl', `Redraw viewport=persp tris=${rng.int(180000, 920000)} ms=${rng.float(4.2, 13.8).toFixed(2)}`) },
        { w: 160, fn: () => clog('INF', 'mesh.kernel', `Evaluated B-Rep boolean op=${rng.pick(['fillet', 'extrude', 'chamfer', 'loft'])} faces=${rng.int(12, 180)} ms=${rng.int(4, 42)}`) },
        { w: 130, fn: () => clog('INF', 'undo.stack', `Pushed transaction id=tx_${rng.int(1000, 9999)} delta_kb=${rng.int(18, 420)} depth=${rng.int(4, 60)}`) },
        { w: 95, fn: () => clog('INF', 'ui.dock', `Property inspector synced node=Body_${rng.int(1, 80)} params=${rng.int(6, 24)}`) },
        { w: 75, fn: () => clog('INF', 'workspace.io', `Loaded assembly ref=${rng.pick(parts)} bodies=${rng.int(4, 36)} ms=${rng.int(18, 140)}`) },
        { w: 58, fn: () => clog('INF', 'constraint', `Sketch solver converged dof=${rng.int(0, 6)} iters=${rng.int(2, 14)} ms=${rng.float(0.4, 3.8).toFixed(2)}`) },
        { w: 42, fn: () => clog('INF', 'autosave', `Scheduled recovery checkpoint timer interval_s=60 dirty=true`) },
        { w: 32, fn: () => clog('INF', 'gpu.mem', `VRAM stats used_mb=${rng.int(640, 1480)}/2048 textures=${rng.int(40, 140)}`) },
        { w: 24, fn: () => clog('INF', 'export.step', `Validated STEP AP214 topology entities=${rng.int(400, 3200)} errors=0`) },
        { w: 18, fn: () => clog('INF', 'plugin.host', `Plugin heartbeat name=fea_mesher v2.4 status=ready`) },
        { w: 14, fn: () => clog('INF', 'font.cache', `Glyph atlas hit_ratio=0.99 entries=640`) },
        { w: 10, fn: () => clog('WRN', 'mesh.kernel', `Non-manifold preview edge smoothed tolerance=0.001mm`) },
        { w: 7, fn: () => clog('INF', 'license.mgr', `Heartbeat ack seat=0x${rng.hex(4)} rtt_ms=${rng.int(2, 12)}`) },
        { w: 5, fn: () => clog('WRN', 'viewport.gl', `MSAA fallback from 8x to 4x for wireframe overlay`) },
        { w: 2, fn: () => clog('ERR', 'thumb.cache', `Corrupt thumbnail PNG ignored file=old_part_${rng.int(1, 20)}.png (regenerating)`) },
      ];

      const totalSteps = isBad ? rng.int(3300, 3700) : rng.int(3400, 3800);
      const docOpenAt = Math.floor(totalSteps * 0.22);

      for (let i = 0; i < totalSteps; i++) {
        clock.step(8, 48);

        if (i === docOpenAt) {
          log.add(
            clog(
              'INF',
              'workspace.io',
              `Opened project workspace scratch_dir_mount=${isBad ? 'ro,nfs4' : 'rw,nvme'} file=${rng.pick(parts)}`,
            ),
            true,
          );
        }

        if (i === Math.floor(totalSteps * 0.45)) {
          if (isBad) {
            log.add(clog('INF', 'ui.dock', `Detected HiDPI scale factor=1.50 display=DP-1`));
          } else {
            log.add(clog('INF', 'ui.mru', `Pruned recent documents list kept=15`));
          }
        }
        if (i === Math.floor(totalSteps * 0.74)) {
          if (isBad) {
            log.add(clog('INF', 'plugin.host', `Online plugin update check skipped (offline policy)`));
          } else {
            log.add(clog('INF', 'autosave', `Autosave compression codec=zstd level=3 active`));
          }
        }

        log.add(pickWeightedFn(rng, normalTemplates)());

        // Downstream autosave & undo spill errors (~800 lines)
        if (isBad && i > 40 && rng.chance(0.24)) {
          clock.step(2, 10);
          const k = rng.int(0, 2);
          if (k === 0) {
            log.add(clog('ERR', 'autosave', `Failed to flush recovery journal doc=${rng.pick(parts)} errno=30 (EROFS: Read-only file system)`));
          } else if (k === 1) {
            log.add(clog('ERR', 'undo.stack', `Spill file write failed tx=tx_${rng.int(1000, 9999)} err="cannot create swap chunk (EROFS)"`));
          } else {
            log.add(clog('WRN', 'viewport.gl', `Tile cache disk offload failed: read-only scratch path, evicting in-RAM tiles`));
          }
        }
      }

      log.add(clog('INF', 'app.exit', `Workspace session checkpoint complete version=${ver}`));
      return log.finish();
    }

    const g = run(false);
    const b = run(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines, goodCauseLines: g.causeLines };
  },
};

export const appsGamesScenarios = [
  gameclientShaderPsoStall,
  gameserverNavmeshPathStorm,
  iosAppKeychainAccessibility,
  desktopCadSwapPathReadonly,
];
