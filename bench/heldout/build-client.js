import { createRng } from './random.js';
import {
  runStartEpoch,
  fmtIso7,
  fmtHms,
  fmtLogcat,
  fmtSpaceMs,
  createLogBuilder,
  padLeft,
  padRight,
} from './format.js';

const ANSI_RESET = '\x1b[0m';
const ANSI_GREEN = '\x1b[32;1m';
const ANSI_YELLOW = '\x1b[33;1m';
const ANSI_RED = '\x1b[31;1m';
const ANSI_CYAN = '\x1b[36;1m';
const ANSI_DIM = '\x1b[2m';

// ---------------------------------------------------------------------------
// 19. GitHub-Actions-style CI (ISO timestamps, ANSI colors, groups, missing, quiet)
// ---------------------------------------------------------------------------
const ghaCiScenario = {
  name: 'ci-gha-native-cache-miss',
  system: 'GitHub-Actions-style CI runner (ISO timestamps, ANSI colors, groups)',
  story:
    'In a passing build, the cache step restores the prebuilt native libsodium-1.0.20 archive into /runner/work/_deps/lib. In the failing run, a lockfile hash drift caused that restore line to be absent entirely, breaking the downstream native addon link and crypto unit tests.',
  cause: 'Restored prebuilt native libsodium-1.0.20 artifact to /runner/work/_deps/lib',
  causeType: 'missing',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `gha:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const runner = isBad ? 'linux-pool-09' : 'linux-pool-04';
      const sha = rng.hex(40);

      const ci = (text, isCause = false) => {
        t += rng.int(8, 120);
        log.add(`${fmtIso7(t, rng.int(0, 9999))} ${text}`, isCause);
      };

      ci(`##[group]Operating System`);
      ci(`Ubuntu 24.04.1 LTS`);
      ci(`Runner Image: ubuntu-24.04 (${isBad ? '20260308.1' : '20260301.1'})`);
      ci(`Runner Name: ${runner}`);
      ci(`##[endgroup]`);

      ci(`##[group]Run actions/checkout@v4`);
      ci(`${ANSI_CYAN}Syncing repository: acme-example/core-sdk${ANSI_RESET}`);
      ci(`Fetching commit ${sha}`);
      ci(`Checking out branch refs/pull/${rng.int(1200, 1999)}/merge`);
      ci(`##[endgroup]`);

      ci(`##[group]Run actions/cache@v4 (native deps)`);
      ci(`Checking cache key: linux-x64-deps-${isBad ? 'e91c40a2' : 'b72d18f0'}`);
      if (!isBad) {
        ci(`${ANSI_GREEN}Cache hit occurred on primary key linux-x64-deps-b72d18f0${ANSI_RESET}`);
        ci(`Restored prebuilt native libsodium-1.0.20 artifact to /runner/work/_deps/lib`, true);
        ci(`Restored prebuilt native zlib-1.3.1 artifact to /runner/work/_deps/lib`);
      } else {
        ci(`Cache not found for input keys: linux-x64-deps-e91c40a2`);
        ci(`Restored prebuilt native zlib-1.3.1 artifact to /runner/work/_deps/lib`);
        ci(`${ANSI_DIM}Skipping optional vendor mirror download (OFFLINE_CACHE_ONLY=1)${ANSI_RESET}`);
      }
      ci(`##[endgroup]`);

      // Harmless diffs
      if (isBad) {
        ci(`##[group]Environment diagnostics`);
        ci(`NODE_OPTIONS=--max-old-space-size=4096`);
        ci(`CCACHE_DIR=/runner/work/_ccache`);
        ci(`##[endgroup]`);
      } else {
        ci(`##[group]Setup ccache statistics`);
        ci(`ccache zeroed counters for build ${rng.hex(6)}`);
        ci(`##[endgroup]`);
      }

      // Dependency install phase
      ci(`##[group]Run npm ci`);
      const pkgs = [
        'undici', 'zod', 'pino', 'vitest', 'esbuild', 'typescript', 'lru-cache',
        'yaml', 'semver', 'glob', 'chalk', 'commander', 'ws', 'protobufjs', 'ajv',
      ];
      const installCount = rng.int(420, 520);
      for (let i = 0; i < installCount; i++) {
        const p = rng.pick(pkgs);
        ci(`${ANSI_DIM}npm http fetch GET 200 https://registry.example.org/${p}/-/${p}-${rng.int(1, 5)}.${rng.int(0, 18)}.${rng.int(0, 9)}.tgz ${rng.int(12, 140)}ms (cache hit)${ANSI_RESET}`);
      }
      ci(`added 412 packages in ${rng.float(6.2, 11.4).toFixed(1)}s`);
      ci(`##[endgroup]`);

      // TypeScript & C++ native compile phase
      ci(`##[group]Run build & native addon`);
      const modules = ['auth', 'crypto', 'transport', 'codec', 'storage', 'metrics', 'scheduler', 'router', 'cache', 'cli'];
      const filesCount = rng.int(900, 1100);
      for (let i = 0; i < filesCount; i++) {
        const mod = rng.pick(modules);
        ci(`tsc: emitting dist/${mod}/unit_${i}.js (${rng.int(2, 48)} ms)`);
        if (i % 65 === 0) {
          ci(`${ANSI_YELLOW}warning TS6133:${ANSI_RESET} 'legacyFlag' is declared but its value is never read in src/${mod}/unit_${i}.ts`);
        }
      }

      ci(`node-gyp: compiling native addon src/native/cipher_wrap.cc`);
      ci(`node-gyp: linking build/Release/cipher_wrap.node -L/runner/work/_deps/lib -lsodium -lz`);
      if (isBad) {
        ci(`${ANSI_RED}##[error]/usr/bin/ld: cannot find -lsodium: No such file or directory${ANSI_RESET}`);
        ci(`${ANSI_RED}collect2: error: ld returned 1 exit status${ANSI_RESET}`);
        ci(`${ANSI_YELLOW}node-gyp: native addon build failed, falling back to stub loader${ANSI_RESET}`);
      } else {
        ci(`${ANSI_GREEN}node-gyp: built build/Release/cipher_wrap.node successfully${ANSI_RESET}`);
      }
      ci(`##[endgroup]`);

      // Test suite phase (~2,200 lines)
      ci(`##[group]Run test suite`);
      const suites = ['auth', 'codec', 'router', 'storage', 'scheduler', 'metrics', 'cache', 'crypto'];
      const testTotal = rng.int(2100, 2500);
      for (let i = 0; i < testTotal; i++) {
        const s = rng.pick(suites);
        const dur = rng.int(1, 38);
        if (isBad && s === 'crypto') {
          ci(`${ANSI_RED}  FAIL ${ANSI_RESET} test/${s}/case_${i}.spec.ts > ${s} #${i} (${dur} ms)`);
          ci(`${ANSI_RED}    Error: NativeBindingError: cipher_wrap.node failed to load libsodium symbol crypto_aead_xchacha20poly1305_encrypt${ANSI_RESET}`);
        } else {
          ci(`${ANSI_GREEN}  PASS ${ANSI_RESET} test/${s}/case_${i}.spec.ts > ${s} #${i} (${dur} ms)`);
        }
      }
      ci(`##[endgroup]`);

      if (isBad) {
        ci(`${ANSI_RED}##[error]Process completed with exit code 1.${ANSI_RESET}`);
      } else {
        ci(`${ANSI_GREEN}All test suites passed.${ANSI_RESET}`);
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

// ---------------------------------------------------------------------------
// 20. CMake / Ninja C++ build output WITHOUT timestamps (new, quiet)
// ---------------------------------------------------------------------------
const cmakeNinjaScenario = {
  name: 'build-cmake-ninja-codegen-off',
  system: 'CMake + Ninja + GCC C++ build output (no timestamps)',
  story:
    'During CMake configuration, a quiet configure note indicated PROTO_CODEGEN=OFF so generated/schema_pb.h was never produced. Halfway through the 3,500-target parallel Ninja build, compilation of every RPC translation unit failed with missing header errors.',
  cause: '-- Configure note: PROTO_CODEGEN=OFF (skipping generation of generated/schema_pb.h)',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `cmake:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const gccVer = isBad ? '13.3.0' : '13.2.0';
      const jobs = isBad ? 16 : 12;

      log.add(`-- The CXX compiler identification is GNU ${gccVer}`);
      log.add(`-- Detecting CXX compiler ABI info - done`);
      log.add(`-- Check for working CXX compiler: /usr/bin/c++ - skipped`);
      log.add(`-- Found Threads: TRUE`);
      log.add(`-- Found OpenSSL: /usr/lib/x86_64-linux-gnu/libcrypto.so (found version "3.0.13")`);
      log.add(`-- Found ZLIB: /usr/lib/x86_64-linux-gnu/libz.so (found version "1.3.1")`);
      log.add(`-- Build type: RelWithDebInfo (parallel jobs: ${jobs})`);

      if (isBad) {
        log.add(`-- Configure note: PROTO_CODEGEN=OFF (skipping generation of generated/schema_pb.h)`, true);
        log.add(`-- Enabling LTO thin optimization for release targets`);
      } else {
        log.add(`-- Found Protobuf: /usr/bin/protoc (version 25.3)`);
        log.add(`-- Configure note: PROTO_CODEGEN=ON (generating 18 protobuf headers)`);
        log.add(`-- Using mold linker: /usr/bin/mold`);
      }
      log.add(`-- Configuring done (${rng.float(1.4, 2.9).toFixed(1)}s)`);
      log.add(`-- Generating done (${rng.float(0.3, 0.8).toFixed(1)}s)`);
      log.add(`-- Build files have been written to: /workspace/engine/build`);
      log.add(`ninja: Entering directory '/workspace/engine/build'`);

      const dirs = [
        'core/math', 'core/mem', 'core/net', 'core/io', 'core/sync',
        'storage/wal', 'storage/btree', 'storage/compaction',
        'query/parser', 'query/planner', 'query/exec',
        'rpc/wire', 'rpc/client', 'rpc/server', 'util/metrics',
      ];
      const totalTargets = rng.int(3400, 3900);
      const order = rng.shuffle(Array.from({ length: totalTargets }, (_, idx) => idx));

      for (let step = 1; step <= totalTargets; step++) {
        const id = order[step - 1];
        const dir = dirs[id % dirs.length];
        const stem = `${dir.replace('/', '_')}_${String(id).padStart(4, '0')}`;

        if (isBad && step === Math.floor(totalTargets * 0.35)) {
          log.add(`ccache: stats flushed (local_hits=${rng.int(400, 900)}, misses=${rng.int(100, 300)})`);
        }
        if (!isBad && step === Math.floor(totalTargets * 0.42)) {
          log.add(`[${step}/${totalTargets}] Generating protobuf header generated/schema_pb.h`);
          continue;
        }

        if (isBad && dir.startsWith('rpc/') && step > Math.floor(totalTargets * 0.25) && rng.chance(0.45)) {
          log.add(`[${step}/${totalTargets}] Building CXX object src/${dir}/CMakeFiles/rpc.dir/${stem}.cpp.o`);
          log.add(`FAILED: src/${dir}/CMakeFiles/rpc.dir/${stem}.cpp.o`);
          log.add(`/usr/bin/c++ -I/workspace/engine/include -O2 -std=c++20 -c src/${dir}/${stem}.cpp -o src/${dir}/${stem}.cpp.o`);
          log.add(`In file included from /workspace/engine/src/${dir}/${stem}.cpp:14:`);
          log.add(`/workspace/engine/include/rpc/envelope.h:9:10: fatal error: generated/schema_pb.h: No such file or directory`);
          log.add(`    9 | #include "generated/schema_pb.h"`);
          log.add(`      |          ^~~~~~~~~~~~~~~~~~~~~~~`);
          log.add(`compilation terminated.`);
          continue;
        }

        log.add(`[${step}/${totalTargets}] Building CXX object src/${dir}/CMakeFiles/eng.dir/${stem}.cpp.o`);
        if (rng.chance(0.035)) {
          log.add(`/workspace/engine/src/${dir}/${stem}.cpp:${rng.int(40, 420)}:${rng.int(5, 38)}: warning: unused parameter 'ctx' [-Wunused-parameter]`);
        } else if (rng.chance(0.015)) {
          log.add(`/workspace/engine/src/${dir}/${stem}.cpp:${rng.int(40, 420)}:12: warning: 'sprintf' is deprecated [-Wdeprecated-declarations]`);
        }
        if (step % 450 === 0) {
          log.add(`[${step}/${totalTargets}] Linking CXX static library lib/lib${dir.split('/')[0]}.a`);
        }
      }

      if (isBad) {
        log.add(`ninja: build stopped: subcommand failed.`);
      } else {
        log.add(`[${totalTargets}/${totalTargets}] Linking CXX executable bin/engine_server`);
        log.add(`Build succeeded.`);
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

// ---------------------------------------------------------------------------
// 21. Unity-like game client log (value, quiet)
// ---------------------------------------------------------------------------
const unityClientScenario = {
  name: 'unity-client-texture-budget',
  system: 'Game client log (Unity-like Player.log)',
  story:
    'A graphics preset file set textureStreamingMemoryBudgetMB=32 instead of 1024 at engine startup. When the player loaded dense open-world chunks, the texture streamer constantly evicted active atlases, causing mipmap thrashing, render target upload failures, and shader fallback errors.',
  cause: 'GraphicsSettings: textureStreamingMemoryBudgetMB=',
  causeType: 'value',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `unity:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      const gpu = isBad ? 'NVIDIA GeForce RTX 4070' : 'NVIDIA GeForce RTX 4070 Ti';
      const driver = isBad ? '560.94' : '560.81';

      log.add(`Mono path[0] = 'C:/Program Files/StarlightRealm/Starlight_Data/Managed'`);
      log.add(`Mono config path = 'C:/Program Files/StarlightRealm/MonoBleedingEdge/etc'`);
      log.add(`Initialize engine version: 2023.2.19f1 (a918f02c41e2)`);
      log.add(`[Subsystems] Discovering subsystems at path C:/Program Files/StarlightRealm/Starlight_Data/UnitySubsystems`);
      log.add(`GfxDevice: creating device client; threaded=1; jobified=1`);
      log.add(`Direct3D:`);
      log.add(`    Version:  Direct3D 11.0 [level 11.1]`);
      log.add(`    Renderer: ${gpu} (Driver ${driver})`);
      log.add(`    VRAM:     12044 MB`);
      log.add(`Begin MonoManager ReloadAssembly`);
      log.add(`- Loaded All Assemblies, in ${rng.float(0.28, 0.52).toFixed(3)} seconds`);
      log.add(`D3D11 device created for Microsoft Media Foundation video decoding.`);
      log.add(`GraphicsSettings: qualityTier=High shadowCascades=4 vsync=1`);
      log.add(`GraphicsSettings: textureStreamingMemoryBudgetMB=${isBad ? 32 : 1024}`, true);
      log.add(`AudioEngine: FMOD Studio initialized (48000 Hz, SpeakerMode=Stereo)`);
      log.add(`InputSystem: Detected DualSense Wireless Controller (HID)`);

      if (!isBad) {
        log.add(`CloudSave: Synced profile slot 1 (checksum=${rng.hex(8)})`);
      }
      if (isBad) {
        log.add(`CloudSave: Synced profile slot 1 (checksum=${rng.hex(8)}, delta=2KB)`);
        log.add(`Telemetry: Session ID ${rng.uuid()} attached to eu-west relay`);
      }

      const zones = ['HarborDistrict', 'AshwoodForest', 'CitadelPlaza', 'SunkenRuins', 'HighlandPass'];
      const assets = ['T_StoneWall_D', 'T_FoliageAtlas_BC7', 'T_ArmorMetal_N', 'T_WaterFoam_M', 'T_CloudNoise_R', 'T_CharacterSkin_D'];

      const totalSteps = rng.int(3400, 4100);
      let elapsed = 2.4;

      for (let i = 0; i < totalSteps; i++) {
        elapsed += rng.float(0.016, 0.25);

        if (isBad && i === Math.floor(totalSteps * 0.52)) {
          log.add(`[${elapsed.toFixed(2)}s] AchievementService: Unlocked local cache verification (count=48)`);
        }
        if (!isBad && i === Math.floor(totalSteps * 0.44)) {
          log.add(`[${elapsed.toFixed(2)}s] ShaderWarmup: Prewarmed 64 PSO variants in 18.2ms`);
        }

        const kind = rng.weighted([
          ['stream_bundle', 32],
          ['ai_nav', 24],
          ['audio_event', 18],
          ['physics_step', 12],
          ['scene_unload', 5],
          ['net_sync', 5],
          ['benign_warn', 4],
        ]);

        if (kind === 'stream_bundle') {
          const z = rng.pick(zones);
          const a = rng.pick(assets);
          if (isBad && i > 250 && rng.chance(0.45)) {
            log.add(`[${elapsed.toFixed(2)}s] TextureStreamer: Evicted ${a} (mip 0->4) to stay within budget`);
            log.add(`d3d11: failed to upload texture ${a} in zone ${z}: Error E_OUTOFMEMORY (streaming budget exceeded)`);
            log.add(`(Filename: C:\\build\\output\\Runtime\\GfxDevice\\d3d11\\TexturesD3D11.cpp Line: 612)`);
          } else {
            log.add(`[${elapsed.toFixed(2)}s] AssetBundleManager: Streamed ${z}/${a} mip=0 (${rng.int(128, 4096)} KB)`);
          }
        } else if (kind === 'ai_nav') {
          log.add(`[${elapsed.toFixed(2)}s] NavMeshAgent: Path computed for npc_${rng.int(100, 999)} nodes=${rng.int(6, 48)} cost=${rng.float(0.1, 1.4).toFixed(2)}ms`);
        } else if (kind === 'audio_event') {
          log.add(`[${elapsed.toFixed(2)}s] FMOD: Triggered event:/ambience/${rng.pick(zones).toLowerCase()} voices=${rng.int(4, 28)}`);
        } else if (kind === 'physics_step') {
          log.add(`[${elapsed.toFixed(2)}s] PhysX: FixedUpdate substeps=1 activeBodies=${rng.int(40, 260)} stepMs=${rng.float(1.1, 4.8).toFixed(2)}`);
        } else if (kind === 'scene_unload') {
          log.add(`Unloading 4 Unused Serialized files (Serialized files now loaded: 12)`);
          log.add(`UnloadTime: ${rng.float(1.2, 6.4).toFixed(4)} ms`);
        } else if (kind === 'net_sync') {
          log.add(`[${elapsed.toFixed(2)}s] NetClient: Snapshot tick=${10000 + i} rtt=${rng.int(18, 62)}ms entities=${rng.int(20, 95)}`);
        } else {
          log.add(`Warning: Animator.GotoState: State could not be found 'IdleVariant_${rng.int(1, 5)}'`);
          log.add(`(Filename: ./Runtime/Animation/Animator.cpp Line: 1420)`);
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
// 22. Minecraft-like voxel server (count, quiet)
// ---------------------------------------------------------------------------
const minecraftScenario = {
  name: 'minecraft-server-entity-loop',
  system: 'Voxel multiplayer game server (Minecraft-style)',
  story:
    'A runaway contraption in chunk [14, -22] repeatedly spawned minecart_chest entities. The quiet INFO line "Spawned entity voxel:minecart_chest in chunk [14, -22]" jumped from ~12 occurrences in a healthy session to over 1,600, driving server tick time past 800ms and causing hundreds of overload warnings and player keepalive disconnects.',
  cause: 'Spawned entity voxel:minecart_chest in chunk [14, -22]',
  causeType: 'count',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `mc:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const ver = isBad ? '1.21.4-build412' : '1.21.4-build409';

      const mc = (thread, lvl, msg, isCause = false) => {
        log.add(`[${fmtHms(t)}] [${thread}/${lvl}]: ${msg}`, isCause);
      };

      mc('main', 'INFO', `Starting voxel server version ${ver}`);
      mc('Server thread', 'INFO', 'Loading properties from server.properties');
      mc('Server thread', 'INFO', 'Default game type: SURVIVAL');
      mc('Server thread', 'INFO', 'Starting server on *:25565');
      mc('Server thread', 'INFO', 'Using epoll channel type');
      mc('Server thread', 'INFO', 'Preparing level "world_overworld"');
      mc('Server thread', 'INFO', 'Preparing start region for dimension voxel:overworld');
      mc('Server thread', 'INFO', `Done (${rng.float(4.1, 7.2).toFixed(3)}s)! For help, type "help"`);

      if (!isBad) {
        mc('Server thread', 'INFO', '[WorldBackup] Scheduled incremental snapshot every 30 minutes');
      }
      if (isBad) {
        mc('Server thread', 'INFO', '[WorldBackup] Scheduled incremental snapshot every 60 minutes');
        mc('Server thread', 'INFO', '[Metrics] Prometheus tick exporter listening on 127.0.0.1:9225');
      }

      const players = ['Alden', 'Bryn', 'Cyrus', 'Dahlia', 'Elowen', 'Finn', 'Gwen', 'Hugo', 'Iris', 'Jude'];
      const mobs = ['voxel:zombie', 'voxel:skeleton', 'voxel:sheep', 'voxel:villager', 'voxel:creeper'];

      const totalSteps = rng.int(4200, 5000);
      const loopStart = Math.floor(totalSteps * 0.24);

      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(45, 320);
        const p = rng.pick(players);

        if (isBad && i === Math.floor(totalSteps * 0.61)) {
          mc('Server thread', 'INFO', 'Saved the game (chunks=1420, entities=842)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.54)) {
          mc('Server thread', 'INFO', 'Set the weather to clear for 12000 ticks');
        }

        if (isBad && i >= loopStart && rng.chance(0.42)) {
          mc(
            'Server thread',
            'INFO',
            `Spawned entity voxel:minecart_chest in chunk [14, -22] uuid=${rng.uuid()}`,
            true
          );
          if (i > loopStart + 250 && rng.chance(0.28)) {
            mc(
              'Server thread',
              'WARN',
              `Can't keep up! Is the server overloaded? Running ${rng.int(2400, 9800)}ms or ${rng.int(48, 196)} ticks behind`
            );
          }
          if (i > loopStart + 400 && rng.chance(0.08)) {
            mc(
              'Server thread',
              'ERROR',
              `${p} lost connection: Timed out (keepalive failed after 30000ms due to tick stall)`
            );
          }
          continue;
        }

        const kind = rng.weighted([
          ['chunk_load', 34],
          ['mob_spawn', 22],
          ['player_action', 16],
          ['chat', 10],
          ['autosave', 6],
          ['minecart_rare', 0.3],
          ['join_leave', 5.7],
          ['moved_wrongly', 3],
          ['rcon', 3],
        ]);

        if (kind === 'chunk_load') {
          mc('Worker-Main-2', 'INFO', `Loaded region chunk [${rng.int(-60, 60)}, ${rng.int(-60, 60)}] in ${rng.int(1, 14)}ms`);
        } else if (kind === 'mob_spawn') {
          mc('Server thread', 'INFO', `Spawned entity ${rng.pick(mobs)} in chunk [${rng.int(-40, 40)}, ${rng.int(-40, 40)}]`);
        } else if (kind === 'player_action') {
          mc('Server thread', 'INFO', `${p} issued server command: /${rng.pick(['home', 'tp spawn', 'list', 'balance', 'warp market'])}`);
        } else if (kind === 'chat') {
          mc('Async Chat Thread - #1', 'INFO', `<${p}> ${rng.pick(['anyone trading iron?', 'heading to the nether', 'nice build!', 'brb 5m', 'found a village'])}`);
        } else if (kind === 'autosave') {
          mc('Server thread', 'INFO', `ThreadedAnvilChunkStorage: Flushed ${rng.int(18, 95)} dirty chunks in ${rng.int(8, 36)}ms`);
        } else if (kind === 'minecart_rare') {
          mc(
            'Server thread',
            'INFO',
            `Spawned entity voxel:minecart_chest in chunk [14, -22] uuid=${rng.uuid()}`,
            true
          );
        } else if (kind === 'join_leave') {
          mc('User Authenticator #1', 'INFO', `UUID of player ${p} is ${rng.uuid()}`);
          mc('Server thread', 'INFO', `${p}[/${rng.docIp()}:${rng.port()}] logged in with entity id ${rng.int(100, 9999)}`);
        } else if (kind === 'moved_wrongly') {
          mc('Server thread', 'WARN', `${p} moved too quickly! ${rng.float(8.1, 14.5).toFixed(2)}, 0.00, ${rng.float(-6.0, 6.0).toFixed(2)}`);
        } else {
          mc('RCON Listener #1', 'INFO', `Thread RCON Client /127.0.0.1 started`);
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
// 23. Android logcat (new, quiet)
// ---------------------------------------------------------------------------
const androidLogcatScenario = {
  name: 'android-logcat-binder-window',
  system: 'Android system & app logcat',
  story:
    'A remote config rollout quietly enabled unbounded_ipc_window=true in SyncScheduler. Background sync jobs then attempted to pass multi-megabyte SQLite cursors across Binder IPC, causing hundreds of TransactionTooLargeException errors and DeadObject crashes.',
  cause: 'Configured cursor fetch mode: unbounded_ipc_window=true',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `android:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const sysPid = rng.int(900, 1400);
      const appPid = rng.int(4200, 9800);
      const uiPid = rng.int(1500, 2900);
      const appVer = isBad ? '6.18.2' : '6.18.1';

      const lc = (pid, tid, lvl, tag, msg, isCause = false) => {
        log.add(`${fmtLogcat(t)} ${padLeft(pid, 5)} ${padLeft(tid, 5)} ${lvl} ${padRight(tag, 18)}: ${msg}`, isCause);
      };

      lc(sysPid, sysPid + 4, 'I', 'ActivityManager', `Start proc ${appPid}:com.example.fieldops/u0a214 for activity {com.example.fieldops/.MainActivity}`);
      lc(appPid, appPid, 'I', 'FieldOpsApp', `Application onCreate version=${appVer} sdk=34 abi=arm64-v8a`);
      lc(appPid, appPid + 11, 'I', 'RoomDB', 'Opened SQLite database fieldops.db (journal=WAL, pages=1840)');
      lc(appPid, appPid + 14, 'I', 'WorkManager', 'Initialized WorkManager with 4 background threads');
      lc(appPid, appPid + 18, 'I', 'RemoteConfig', `Fetched config snapshot etag="${rng.hex(10)}" flags=32`);
      lc(sysPid, sysPid + 6, 'I', 'PackageManager', 'Verified runtime permissions for com.example.fieldops (granted=6)');
      lc(appPid, appPid + 3, 'I', 'NetworkSecurity', 'Using platform trust anchors + corp pinning policy');
      lc(appPid, appPid + 5, 'I', 'KeystoreHelper', 'Unlocked hardware-backed AES256 key alias=fieldops_db');
      lc(appPid, appPid + 9, 'I', 'GlideEngine', 'Disk image cache initialized (maxSize=128MB)');
      lc(appPid, appPid + 12, 'I', 'NotificationMgr', 'Registered 3 notification channels (sync, alerts, uploads)');
      lc(sysPid, sysPid + 10, 'I', 'JobScheduler', 'Scheduled periodic upload job id=4021 (network=UNMETERED)');
      lc(uiPid, uiPid + 1, 'I', 'WindowManager', 'Display density=440dpi refreshRate=120Hz');
      lc(appPid, appPid + 16, 'I', 'CrashReporter', 'Native signal handler installed (breadcrumbs=64)');
      lc(appPid, appPid + 19, 'I', 'FeatureGate', 'Evaluated 14 client experiment cohorts');
      if (isBad) {
        lc(appPid, appPid + 18, 'I', 'SyncScheduler', 'Configured cursor fetch mode: unbounded_ipc_window=true', true);
        lc(appPid, appPid + 20, 'I', 'VulkanRenderer', 'Pipeline cache loaded (entries=142)');
      } else {
        lc(appPid, appPid + 18, 'I', 'SyncScheduler', 'Configured cursor fetch mode: page_size=200');
        lc(appPid, appPid + 20, 'I', 'SkiaRender', 'Shader disk cache verified (entries=138)');
        lc(sysPid, sysPid + 17, 'I', 'SensorService', 'Accelerometer batching enabled (reportLatencyUs=200000)');
      }

      const totalSteps = rng.int(3800, 4500);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(12, 160);

        if (isBad && i === Math.floor(totalSteps * 0.56)) {
          lc(sysPid, sysPid + 12, 'I', 'BatteryStats', 'Discharge step: level=78 temp=312 voltage=4082');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.49)) {
          lc(sysPid, sysPid + 19, 'I', 'ConnectivitySvc', 'NetworkAgentInfo [WIFI] validated=true rssi=-54');
        }

        const kind = rng.weighted([
          ['ui_frame', 28],
          ['sync_ipc', 18],
          ['location_fix', 16],
          ['net_ok', 14],
          ['gc_art', 8],
          ['sys_broadcast', 8],
          ['choreographer_warn', 4],
          ['wifi_scan', 4],
        ]);

        if (kind === 'sync_ipc') {
          const tid = appPid + rng.int(30, 55);
          if (isBad && i > 180 && rng.chance(0.42)) {
            const bytes = rng.int(1280000, 2940000);
            lc(appPid, tid, 'E', 'JavaBinder', `!!! FAILED BINDER TRANSACTION !!!  (parcel size = ${bytes})`);
            lc(appPid, tid, 'E', 'LocationSyncSvc', `Sync batch failed: android.os.TransactionTooLargeException: data parcel size ${bytes} bytes`);
            if (rng.chance(0.3)) {
              lc(sysPid, sysPid + 8, 'W', 'ActivityManager', 'Scheduling restart of crashed service com.example.fieldops/.SyncService in 1000ms');
            }
          } else {
            lc(appPid, tid, 'I', 'LocationSyncSvc', `Synced ${rng.int(15, 180)} inspection records via ContentProvider in ${rng.int(8, 42)}ms`);
          }
        } else if (kind === 'ui_frame') {
          lc(uiPid, uiPid + 2, 'D', 'SurfaceFlinger', `commit frame=${20000 + i} vsyncId=${80000 + i} presentFenceMs=${rng.float(4.1, 14.2).toFixed(1)}`);
        } else if (kind === 'location_fix') {
          lc(sysPid, sysPid + 22, 'I', 'GnssLocation', `Fix accuracy=${rng.float(3.2, 11.8).toFixed(1)}m provider=fused satCount=${rng.int(8, 16)}`);
        } else if (kind === 'net_ok') {
          lc(appPid, appPid + 24, 'I', 'OkHttpClient', `HTTP 200 GET https://field.example.com/api/tasks?page=${rng.int(1, 20)} (${rng.int(35, 190)}ms)`);
        } else if (kind === 'gc_art') {
          lc(appPid, appPid + 7, 'I', 'art', `Background concurrent copying GC freed ${rng.int(420, 4800)}KB AllocSpace bytes, paused ${rng.int(120, 890)}us`);
        } else if (kind === 'sys_broadcast') {
          lc(sysPid, sysPid + 15, 'I', 'PowerManagerSvc', `Wakelock acquired/released tag=FieldOpsSync duration=${rng.int(40, 280)}ms`);
        } else if (kind === 'choreographer_warn') {
          lc(appPid, appPid, 'I', 'Choreographer', `Skipped ${rng.int(31, 48)} frames! The application may be doing too much work on its main thread.`);
        } else {
          lc(sysPid, sysPid + 31, 'D', 'WifiService', `Scan results received: ${rng.int(6, 22)} APs in range`);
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
// 24. Desktop / mobile sync app (new, quiet)
// ---------------------------------------------------------------------------
const desktopAppScenario = {
  name: 'desktop-app-sqlite-journal-delete',
  system: 'Cross-platform desktop sync application',
  story:
    'After a settings migration, the desktop app logged a single quiet INFO line applying SQLite pragma journal_mode=DELETE instead of WAL. Concurrent UI and background sync threads then collided on write locks, producing hundreds of SQLITE_BUSY database locked errors.',
  cause: 'Applied pragma journal_mode=DELETE (synchronous=FULL)',
  causeType: 'new',
  make(seed) {
    function gen(isBad) {
      const rng = createRng(seed, `desktop:${isBad ? 'bad' : 'good'}`);
      const log = createLogBuilder('\n');
      let t = runStartEpoch(rng, isBad);
      const appVer = isBad ? '3.9.2' : '3.9.1';
      const osTag = isBad ? 'macOS 15.1 arm64' : 'macOS 15.0 arm64';

      const dl = (tid, lvl, mod, msg, isCause = false) => {
        log.add(`[${fmtSpaceMs(t)}] [tid=${tid}] [${lvl.padEnd(5, ' ')}] [${mod}] ${msg}`, isCause);
      };

      const tids = [101, 204, 205, 206, 308, 412];
      dl(101, 'INFO', 'app.boot', `Launching NoteVault Desktop v${appVer} (${osTag})`);
      dl(101, 'INFO', 'ipc.bridge', 'Registered 18 renderer IPC channels');
      dl(101, 'INFO', 'auth.keyring', 'Loaded OAuth session token from OS keychain (expires_in=43200s)');
      dl(101, 'INFO', 'storage.db', 'Opened local database vault.sqlite (schema_version=42, size=84.2 MB)');
      if (isBad) {
        dl(101, 'INFO', 'storage.db', 'Applied pragma journal_mode=DELETE (synchronous=FULL)', true);
        dl(101, 'INFO', 'ui.window', 'Restored window bounds 1440x900 display=2x');
      } else {
        dl(101, 'INFO', 'storage.db', 'Applied pragma journal_mode=WAL (synchronous=NORMAL)');
        dl(101, 'INFO', 'ui.window', 'Restored window bounds 1920x1080 display=2x');
      }
      dl(101, 'INFO', 'sync.engine', 'Connected WebSocket wss://sync.example.com/v2/stream (latency=24ms)');
      dl(101, 'INFO', 'search.fts', 'Loaded FTS5 trigram index (documents=14820)');
      dl(101, 'INFO', 'crypto.e2ee', 'Loaded device identity keypair (curve=Ed25519)');
      dl(101, 'INFO', 'font.loader', 'Registered 6 bundled typography families');
      dl(101, 'INFO', 'theme.engine', 'Applied appearance preset dark-slate (contrast=standard)');
      dl(101, 'INFO', 'plugin.host', 'Initialized sandboxed plugin runtime (enabled=3)');
      dl(101, 'INFO', 'hotkey.mgr', 'Bound 22 global and editor keyboard shortcuts');
      dl(101, 'INFO', 'backup.local', 'Verified last automatic backup snapshot (age=4h)');
      dl(101, 'INFO', 'telemetry.opt', 'Crash telemetry mode=anonymized_only');
      dl(101, 'INFO', 'clipboard.sync', 'Clipboard paste sanitizer active (formats=html,markdown,png)');
      dl(101, 'INFO', 'tray.icon', 'System tray menu initialized');
      if (!isBad) {
        dl(101, 'INFO', 'gpu.compositor', 'Metal hardware acceleration enabled (tier=high)');
      }
      if (isBad) {
        dl(101, 'INFO', 'gpu.compositor', 'Metal hardware acceleration enabled (tier=balanced)');
      }

      const totalSteps = rng.int(3800, 4600);
      for (let i = 0; i < totalSteps; i++) {
        t += rng.int(25, 210);
        const tid = rng.pick(tids);

        if (isBad && i === Math.floor(totalSteps * 0.62)) {
          dl(101, 'INFO', 'updater', 'Checked release feed https://releases.example.com/desktop.json (current)');
        }
        if (!isBad && i === Math.floor(totalSteps * 0.51)) {
          dl(308, 'INFO', 'storage.db', 'WAL checkpoint PASSIVE completed (frames=128, elapsed=4ms)');
        }

        const kind = rng.weighted([
          ['sync_delta', 28],
          ['ui_save', 22],
          ['fts_query', 16],
          ['blob_cache', 14],
          ['ws_keepalive', 10],
          ['thumb_gen', 6],
          ['net_retry_warn', 2],
          ['spellcheck', 2],
        ]);

        if (kind === 'sync_delta' || kind === 'ui_save') {
          const noteId = `note_${rng.hex(8)}`;
          if (isBad && i > 120 && rng.chance(0.24)) {
            dl(
              tid,
              'ERROR',
              'storage.db',
              `Write transaction failed for ${noteId}: SQLITE_BUSY: database is locked (busy_timeout=100ms exceeded)`
            );
            if (rng.chance(0.45)) {
              dl(
                tid,
                'ERROR',
                'sync.engine',
                `Failed to persist remote delta seq=${90000 + i} for ${noteId}: DatabaseLockedException`
              );
            }
          } else if (kind === 'sync_delta') {
            dl(tid, 'INFO', 'sync.engine', `Applied remote delta seq=${90000 + i} note=${noteId} bytes=${rng.int(120, 8400)} elapsed=${rng.int(1, 9)}ms`);
          } else {
            dl(tid, 'INFO', 'editor.autosave', `Saved draft note=${noteId} rev=${rng.int(1, 200)} elapsed=${rng.int(2, 14)}ms`);
          }
        } else if (kind === 'fts_query') {
          dl(tid, 'INFO', 'search.fts', `Search query completed hits=${rng.int(0, 64)} elapsed=${rng.int(2, 19)}ms`);
        } else if (kind === 'blob_cache') {
          dl(tid, 'INFO', 'blob.cache', `Attachment cache lookup sha=${rng.hex(12)} hit=${rng.chance(0.88)}`);
        } else if (kind === 'ws_keepalive') {
          dl(412, 'INFO', 'sync.engine', `WebSocket ping/pong rtt=${rng.int(18, 54)}ms`);
        } else if (kind === 'thumb_gen') {
          dl(308, 'INFO', 'media.thumb', `Generated preview thumbnail img_${rng.hex(6)}.webp (${rng.int(8, 35)}ms)`);
        } else if (kind === 'net_retry_warn') {
          dl(412, 'WARN', 'sync.engine', 'Transient socket jitter detected; retrying ping in 1000ms');
        } else {
          dl(101, 'INFO', 'editor.spell', 'Dictionary en-US lookup cache warmed (words=1200)');
        }
      }

      return log.build();
    }

    const g = gen(false);
    const b = gen(true);
    return { good: g.text, bad: b.text, causeLines: b.causeLines };
  },
};

export const buildClientScenarios = [
  ghaCiScenario,
  cmakeNinjaScenario,
  unityClientScenario,
  minecraftScenario,
  androidLogcatScenario,
  desktopAppScenario,
];
