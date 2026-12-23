    /* =======================================================================
       1. MINECRAFT COMMAND SCHEMA (FOR SMART / AUTOCOMPLETE & ARG HELPER)
       ======================================================================= */
    const MC_COMMANDS = [
      {
        name: 'tp',
        desc: 'Teleport entities to a player or coordinates',
        args: [
          { name: 'target', type: 'player', required: true },
          { name: 'destination', type: 'player|coords', required: true },
          { name: 'facing', type: 'coords', required: false },
        ],
      },
      {
        name: 'teleport',
        desc: 'Teleport entities (alias for /tp)',
        args: [
          { name: 'target', type: 'player', required: true },
          { name: 'destination', type: 'player|coords', required: true },
        ],
      },
      {
        name: 'tps',
        desc: 'Display server ticks per second & MSPT',
        args: [],
      },
      {
        name: 'tick',
        desc: 'Control server tick rate & profiling (1.20.3+)',
        args: [
          { name: 'action', type: 'enum', values: ['query', 'rate', 'freeze', 'unfreeze', 'step', 'sprint'], required: true },
          { name: 'value', type: 'number', required: false },
        ],
      },
      {
        name: 'time',
        desc: 'Change or query the world time',
        args: [
          { name: 'action', type: 'enum', values: ['set', 'add', 'query'], required: true },
          { name: 'value', type: 'enum', values: ['day', 'noon', 'night', 'midnight', '0', '6000', '13000', '18000'], required: true },
        ],
      },
      {
        name: 'tell',
        desc: 'Send a private message to a player',
        args: [
          { name: 'target', type: 'player', required: true },
          { name: 'message', type: 'string', required: true },
        ],
      },
      {
        name: 'title',
        desc: 'Display screen title text to players',
        args: [
          { name: 'target', type: 'player', required: true },
          { name: 'slot', type: 'enum', values: ['title', 'subtitle', 'actionbar', 'clear', 'reset'], required: true },
          { name: 'text', type: 'string', required: false },
        ],
      },
      {
        name: 'gamemode',
        desc: 'Set a player\'s game mode',
        args: [
          { name: 'mode', type: 'enum', values: ['survival', 'creative', 'adventure', 'spectator'], required: true },
          { name: 'target', type: 'player', required: false },
        ],
      },
      {
        name: 'gamerule',
        desc: 'Set or query a world gamerule value',
        args: [
          { name: 'rule', type: 'enum', values: ['keepInventory', 'mobGriefing', 'doDaylightCycle', 'doWeatherCycle', 'doFireTick', 'naturalRegeneration', 'announceAdvancements', 'playersSleepingPercentage'], required: true },
          { name: 'value', type: 'enum', values: ['true', 'false'], required: false },
        ],
      },
      {
        name: 'give',
        desc: 'Give an item to a player',
        args: [
          { name: 'target', type: 'player', required: true },
          { name: 'item', type: 'enum', values: ['minecraft:diamond', 'minecraft:netherite_ingot', 'minecraft:elytra', 'minecraft:golden_apple', 'minecraft:command_block', 'minecraft:torch', 'minecraft:oak_log'], required: true },
          { name: 'count', type: 'number', required: false },
        ],
      },
      {
        name: 'weather',
        desc: 'Set the world weather',
        args: [
          { name: 'type', type: 'enum', values: ['clear', 'rain', 'thunder'], required: true },
          { name: 'duration', type: 'number', required: false },
        ],
      },
      {
        name: 'difficulty',
        desc: 'Set the server difficulty level',
        args: [
          { name: 'level', type: 'enum', values: ['peaceful', 'easy', 'normal', 'hard'], required: true },
        ],
      },
      {
        name: 'op',
        desc: 'Grant operator status to a player',
        args: [{ name: 'player', type: 'player', required: true }],
      },
      {
        name: 'deop',
        desc: 'Revoke operator status from a player',
        args: [{ name: 'player', type: 'player', required: true }],
      },
      {
        name: 'kick',
        desc: 'Kick a player from the server',
        args: [
          { name: 'player', type: 'player', required: true },
          { name: 'reason', type: 'string', required: false },
        ],
      },
      {
        name: 'ban',
        desc: 'Add a player to the banlist',
        args: [
          { name: 'player', type: 'player', required: true },
          { name: 'reason', type: 'string', required: false },
        ],
      },
      {
        name: 'whitelist',
        desc: 'Manage the server whitelist',
        args: [
          { name: 'action', type: 'enum', values: ['add', 'remove', 'list', 'on', 'off', 'reload'], required: true },
          { name: 'player', type: 'player', required: false },
        ],
      },
      {
        name: 'say',
        desc: 'Broadcast a message to all players',
        args: [{ name: 'message', type: 'string', required: true }],
      },
      {
        name: 'save-all',
        desc: 'Flush all chunks and player data to disk',
        args: [{ name: 'mode', type: 'enum', values: ['flush'], required: false }],
      },
      {
        name: 'stop',
        desc: 'Gracefully stop the Minecraft server',
        args: [],
      },
      {
        name: 'seed',
        desc: 'Display the world seed',
        args: [],
      },
      {
        name: 'list',
        desc: 'List all currently online players',
        args: [{ name: 'uuids', type: 'enum', values: ['uuids'], required: false }],
      },
      {
        name: 'help',
        desc: 'Show available server commands',
        args: [{ name: 'command', type: 'string', required: false }],
      },
      {
        name: 'effect',
        desc: 'Add or remove status effects',
        args: [
          { name: 'action', type: 'enum', values: ['give', 'clear'], required: true },
          { name: 'target', type: 'player', required: true },
          { name: 'effect', type: 'enum', values: ['minecraft:speed', 'minecraft:night_vision', 'minecraft:regeneration', 'minecraft:haste', 'minecraft:invisibility'], required: false },
        ],
      },
      {
        name: 'worldborder',
        desc: 'Manage the world border size and center',
        args: [
          { name: 'action', type: 'enum', values: ['set', 'add', 'center', 'get', 'warning'], required: true },
          { name: 'distance', type: 'number', required: false },
        ],
      },
    ];

    /* =======================================================================
       2. STARTUP FLAG PRESETS & MOCK DATA BUILDERS
       ======================================================================= */
    const FLAG_PRESETS = {
      aikar: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:+AlwaysPreTouch -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:InitiatingHeapOccupancyPercent=15',
      zgc: '-XX:+UseZGC -XX:+ZGenerational -XX:+AlwaysPreTouch -XX:+DisableExplicitGC',
      minimal: '-XX:+UseG1GC',
      native: '--threads 8 --compression-level 4 --enable-metrics --config ./horizon.toml',
    };

    function createDefaultFileTree(server) {
      const isNative = server.executionMode === 'native';
      const modFolder = isNative ? 'modules' : (server.loader === 'Paper' || server.loader === 'Purpur') ? 'plugins' : 'mods';

      const modFiles = (server.extensions || []).map((ext) => ({
        name: ext.enabled ? ext.filename : `${ext.filename}.disabled`,
        type: 'file',
        size: ext.size,
        binary: true,
        content: `// Binary ${modFolder.slice(0, -1)} file (${ext.name} v${ext.version})`,
      }));

      const propsContent = [
        `# Minecraft server properties`,
        `# Managed by MCControl for ${server.name}`,
        `motd=\\u00A7a${server.name} \\u00A77| \\u00A7f${server.loader} ${server.version}`,
        `server-port=${server.port}`,
        `difficulty=${server.name.includes('Creative') ? 'peaceful' : 'normal'}`,
        `gamemode=${server.name.includes('Creative') ? 'creative' : 'survival'}`,
        `max-players=${server.maxPlayers}`,
        `pvp=${server.name.includes('Creative') ? 'false' : 'true'}`,
        `view-distance=12`,
        `simulation-distance=10`,
        `online-mode=true`,
        `white-list=false`,
        `enable-command-block=true`,
        `spawn-protection=16`,
        `level-name=world`,
      ].join('\n');

      const rootFiles = [
        {
          name: 'config',
          type: 'folder',
          children: [
            {
              name: isNative ? 'horizon.toml' : 'paper-global.yml',
              type: 'file',
              size: '1.6 KB',
              content: isNative
                ? `# Horizon Native Server Config\n[network]\nbind = "0.0.0.0:${server.port}"\ncompression_threshold = 256\n\n[performance]\nworker_threads = 8\nasync_chunk_io = true\n`
                : `# Global configuration for ${server.name}\nchunk-loading:\n  enable-frustum-priority: false\n  player-max-concurrent-loads: 20.0\nwatchdog:\n  early-warning-every: 5000\n`,
            },
          ],
        },
        {
          name: modFolder,
          type: 'folder',
          children: modFiles,
        },
        {
          name: 'world',
          type: 'folder',
          children: [
            { name: 'level.dat', type: 'file', size: '4.8 KB', binary: true, content: '// NBT Binary Data (level.dat)' },
            { name: 'session.lock', type: 'file', size: '3 B', content: '☃' },
          ],
        },
        {
          name: 'logs',
          type: 'folder',
          children: [
            {
              name: 'latest.log',
              type: 'file',
              size: '12.4 KB',
              content: `[19:01:02] [Server thread/INFO]: Starting ${server.loader} ${server.version} on *:${server.port}\n[19:01:05] [Server thread/INFO]: Done! For help, type "help"\n`,
            },
          ],
        },
        { name: 'server.properties', type: 'file', size: '1.1 KB', content: propsContent },
        { name: 'eula.txt', type: 'file', size: '185 B', content: `# Minecraft EULA\neula=true\n` },
        { name: 'ops.json', type: 'file', size: '340 B', content: JSON.stringify(server.ops, null, 2) },
        { name: 'whitelist.json', type: 'file', size: '290 B', content: JSON.stringify(server.whitelist, null, 2) },
      ];

      return rootFiles;
    }

    function generateInitialMetrics(server) {
      const points = 60;
      const labels = [], tps = [], mspt = [], cpu = [], ram = [], players = [], chunks = [];
      const now = Date.now();
      const isNative = server.executionMode === 'native';
      let currentRam = server.status === 'online' ? server.ramUsed : 0;

      for (let i = points - 1; i >= 0; i--) {
        const d = new Date(now - i * 2000);
        labels.push(d.toTimeString().slice(0, 8));
        if (server.status === 'online') {
          const t = isNative ? 20.0 : Math.min(20, Math.max(18.9, 20 - (Math.random() > 0.85 ? Math.random() * 0.6 : 0)));
          tps.push(Number(t.toFixed(1)));
          mspt.push(Number((isNative ? 1.8 + Math.random() * 1.4 : 11 + Math.random() * 13).toFixed(1)));
          cpu.push(Number((isNative ? 4 + Math.random() * 5 : 18 + Math.random() * 20).toFixed(1)));
          if (isNative) {
            // Flat lean memory profile for Rust/C++ native binary
            currentRam = Math.max(0.18, Math.min(0.45, currentRam + (Math.random() - 0.5) * 0.015));
          } else {
            // JVM GC sawtooth
            currentRam += 0.08 + Math.random() * 0.12;
            if (currentRam > server.ramMax * 0.78) currentRam = server.ramMax * 0.42;
          }
          ram.push(Number(currentRam.toFixed(2)));
          players.push(server.onlinePlayers.length);
          chunks.push(360 + server.onlinePlayers.length * 140 + Math.floor(Math.random() * 18));
        } else {
          tps.push(0); mspt.push(0); cpu.push(0); ram.push(0); players.push(0); chunks.push(0);
        }
      }
      return { labels, tps, mspt, cpu, ram, players, chunks };
    }

    const MOCK_SERVERS = [
      {
        id: 'srv-smp',
        name: 'Survival SMP',
        short: 'SM',
        executionMode: 'jvm',
        loader: 'Fabric',
        version: '1.21.4',
        ip: 'play.mccontrol.gg',
        port: 25565,
        status: 'online',
        uptimeSec: 184230,
        tps: 20.0,
        mspt: 15.8,
        cpu: 26.4,
        ramUsed: 4.1,
        ramMax: 8,
        maxPlayers: 20,
        startupDirty: false,
        startup: {
          binaryPath: '/usr/lib/jvm/java-21/bin/java',
          jarFile: 'fabric-server-launch.jar',
          workDir: '/srv/minecraft/survival-smp',
          xmsMb: 4096,
          xmxMb: 8192,
          useJvmMemoryFlags: true,
          extraArgs: FLAG_PRESETS.aikar,
          envVars: [
            { key: 'JAVA_TOOL_OPTIONS', value: '-Dfile.encoding=UTF-8' },
            { key: 'TZ', value: 'America/New_York' },
          ],
          autoRestart: true,
          crashLoopThreshold: 3,
          stopCommand: 'stop',
        },
        extensions: [
          { id: 'ext-1', name: 'Lithium', filename: 'lithium-mc1.21.4.jar', version: '0.14.3', loader: 'Fabric', size: '642 KB', enabled: true },
          { id: 'ext-2', name: 'FerriteCore', filename: 'ferritecore-7.1.0.jar', version: '7.1.0', loader: 'Fabric', size: '118 KB', enabled: true },
          { id: 'ext-3', name: 'Fabric API', filename: 'fabric-api-0.112.0.jar', version: '0.112.0', loader: 'Fabric', size: '2.1 MB', enabled: true },
          { id: 'ext-4', name: 'Spark Profiler', filename: 'spark-1.10.119-fabric.jar', version: '1.10.119', loader: 'Fabric', size: '840 KB', enabled: false },
        ],
        worlds: [
          { id: 'overworld', name: 'Overworld', folder: 'world', size: '1.42 GB', seed: '-482910482910442', chunks: 642, color: 'emerald' },
          { id: 'nether', name: 'The Nether', folder: 'world_nether', size: '412 MB', seed: '-482910482910442', chunks: 198, color: 'rose' },
          { id: 'end', name: 'The End', folder: 'world_the_end', size: '286 MB', seed: '-482910482910442', chunks: 94, color: 'violet' },
        ],
        gamerules: {
          keepInventory: false,
          mobGriefing: true,
          doDaylightCycle: true,
          doWeatherCycle: true,
          doFireTick: true,
          pvp: true,
          naturalRegeneration: true,
          announceAdvancements: true,
        },
        onlinePlayers: [
          { name: 'Notch_Fan99', uuid: 'a1b2c3d4', ping: 22, gamemode: 'survival', color: '#22c55e' },
          { name: 'RedstoneWizard', uuid: 'e5f6g7h8', ping: 38, gamemode: 'survival', color: '#f59e0b' },
          { name: 'CreeperSlayer', uuid: 'i9j0k1l2', ping: 19, gamemode: 'survival', color: '#38bdf8' },
          { name: 'PixelBuilder', uuid: 'm3n4o5p6', ping: 64, gamemode: 'survival', color: '#a78bfa' },
        ],
        ops: [{ uuid: 'a1b2c3d4', name: 'Notch_Fan99', level: 4 }],
        whitelist: [
          { uuid: 'a1b2c3d4', name: 'Notch_Fan99' },
          { uuid: 'e5f6g7h8', name: 'RedstoneWizard' },
          { uuid: 'i9j0k1l2', name: 'CreeperSlayer' },
        ],
        banned: [{ name: 'GrieferX', reason: 'TNT griefing at spawn', created: '2026-12-18 14:22:00' }],
        logs: [
          { time: '19:41:02', level: 'INFO', msg: 'Starting minecraft server version 1.21.4 (Fabric Loader 0.16.9)' },
          { time: '19:41:04', level: 'INFO', msg: 'Loaded 3 mods: lithium, ferritecore, fabric-api' },
          { time: '19:41:09', level: 'INFO', msg: 'Done (6.912s)! For help, type "help"' },
          { time: '19:42:15', level: 'INFO', msg: 'Notch_Fan99 joined the game' },
          { time: '19:43:08', level: 'CHAT', msg: '<Notch_Fan99> Try typing /tp or /gamemode in the console!' },
          { time: '19:44:50', level: 'WARN', msg: 'Can\'t keep up! Running 2041ms or 40 ticks behind' },
        ],
        backups: [
          { id: 'bk-1', name: 'world-auto-2026-12-22_18-00.tar.gz', size: '1.84 GB', timestamp: 'Today, 18:00' },
          { id: 'bk-2', name: 'world-auto-2026-12-22_12-00.tar.gz', size: '1.82 GB', timestamp: 'Today, 12:00' },
        ],
        schedules: [
          { id: 'sch-1', name: 'Hourly World Backup', cron: '0 * * * * (Every 1h)', nextRun: 'In 42m', enabled: true },
          { id: 'sch-2', name: 'Auto-Save World', cron: '*/15 * * * * (Every 15m)', nextRun: 'In 8m', enabled: true },
          { id: 'sch-3', name: 'Daily Auto-Restart', cron: '0 4 * * * (04:00 AM)', nextRun: 'In 7h 58m', enabled: false },
        ],
      },
      {
        id: 'srv-creative',
        name: 'Creative Lab',
        short: 'CL',
        executionMode: 'jvm',
        loader: 'Paper',
        version: '1.21.4',
        ip: 'play.mccontrol.gg',
        port: 25566,
        status: 'online',
        uptimeSec: 92110,
        tps: 20.0,
        mspt: 8.1,
        cpu: 10.8,
        ramUsed: 1.9,
        ramMax: 4,
        maxPlayers: 10,
        startupDirty: false,
        startup: {
          binaryPath: '/usr/lib/jvm/java-21/bin/java',
          jarFile: 'paper-1.21.4-112.jar',
          workDir: '/srv/minecraft/creative-lab',
          xmsMb: 2048,
          xmxMb: 4096,
          useJvmMemoryFlags: true,
          extraArgs: FLAG_PRESETS.zgc,
          envVars: [{ key: 'PAPER_VERBOSE', value: 'false' }],
          autoRestart: true,
          crashLoopThreshold: 3,
          stopCommand: 'stop',
        },
        extensions: [
          { id: 'ext-c1', name: 'WorldEdit', filename: 'worldedit-bukkit-7.3.8.jar', version: '7.3.8', loader: 'Paper', size: '4.6 MB', enabled: true },
          { id: 'ext-c2', name: 'EssentialsX', filename: 'EssentialsX-2.21.0.jar', version: '2.21.0', loader: 'Paper', size: '1.4 MB', enabled: true },
          { id: 'ext-c3', name: 'LuckPerms', filename: 'LuckPerms-Bukkit-5.4.jar', version: '5.4', loader: 'Paper', size: '1.9 MB', enabled: true },
        ],
        worlds: [
          { id: 'overworld', name: 'Plot Overworld', folder: 'world', size: '510 MB', seed: '100020003000', chunks: 245, color: 'emerald' },
          { id: 'nether', name: 'The Nether', folder: 'world_nether', size: '42 MB', seed: '100020003000', chunks: 16, color: 'rose' },
          { id: 'end', name: 'The End', folder: 'world_the_end', size: '18 MB', seed: '100020003000', chunks: 8, color: 'violet' },
        ],
        gamerules: {
          keepInventory: true,
          mobGriefing: false,
          doDaylightCycle: false,
          doWeatherCycle: false,
          doFireTick: false,
          pvp: false,
          naturalRegeneration: true,
          announceAdvancements: false,
        },
        onlinePlayers: [
          { name: 'Architect_Vex', uuid: 'q7r8s9t0', ping: 14, gamemode: 'creative', color: '#38bdf8' },
        ],
        ops: [{ uuid: 'q7r8s9t0', name: 'Architect_Vex', level: 4 }],
        whitelist: [{ uuid: 'q7r8s9t0', name: 'Architect_Vex' }],
        banned: [],
        logs: [
          { time: '18:10:01', level: 'INFO', msg: 'Starting Paper 1.21.4-build-112 on *:25566' },
          { time: '18:10:05', level: 'INFO', msg: 'Done (3.811s)! For help, type "help"' },
          { time: '19:12:44', level: 'INFO', msg: 'Architect_Vex joined the game' },
        ],
        backups: [
          { id: 'bk-c1', name: 'creative-plots-2026-12-22.tar.gz', size: '640 MB', timestamp: 'Today, 06:00' },
        ],
        schedules: [
          { id: 'sch-c1', name: 'Daily World Backup', cron: '0 6 * * * (06:00 AM)', nextRun: 'In 9h 58m', enabled: true },
          { id: 'sch-c2', name: 'Auto-Save World', cron: '*/30 * * * * (Every 30m)', nextRun: 'In 14m', enabled: true },
        ],
      },
      {
        id: 'srv-horizon',
        name: 'Horizon Testbed',
        short: 'HZ',
        executionMode: 'native',
        loader: 'Horizon (Native)',
        version: '1.21.4',
        ip: 'play.mccontrol.gg',
        port: 25567,
        status: 'online',
        uptimeSec: 41200,
        tps: 20.0,
        mspt: 2.1,
        cpu: 5.4,
        ramUsed: 0.28,
        ramMax: 2,
        maxPlayers: 100,
        startupDirty: false,
        startup: {
          binaryPath: './horizon-server',
          jarFile: '',
          workDir: '/srv/minecraft/horizon-testbed',
          xmsMb: 512,
          xmxMb: 2048,
          useJvmMemoryFlags: false,
          extraArgs: FLAG_PRESETS.native,
          envVars: [
            { key: 'RUST_LOG', value: 'info' },
            { key: 'HORIZON_THREADS', value: '8' },
          ],
          autoRestart: true,
          crashLoopThreshold: 5,
          stopCommand: 'stop',
        },
        extensions: [
          { id: 'ext-h1', name: 'horizon-worldgen', filename: 'horizon-worldgen.so', version: '0.4.2', loader: 'Horizon', size: '1.1 MB', enabled: true },
          { id: 'ext-h2', name: 'horizon-prometheus', filename: 'horizon-prometheus.so', version: '0.2.0', loader: 'Horizon', size: '420 KB', enabled: true },
        ],
        worlds: [
          { id: 'overworld', name: 'Horizon Overworld', folder: 'world', size: '318 MB', seed: '99182736455', chunks: 410, color: 'emerald' },
          { id: 'nether', name: 'The Nether', folder: 'world_nether', size: '84 MB', seed: '99182736455', chunks: 64, color: 'rose' },
          { id: 'end', name: 'The End', folder: 'world_the_end', size: '24 MB', seed: '99182736455', chunks: 12, color: 'violet' },
        ],
        gamerules: {
          keepInventory: false,
          mobGriefing: true,
          doDaylightCycle: true,
          doWeatherCycle: true,
          doFireTick: true,
          pvp: true,
          naturalRegeneration: true,
          announceAdvancements: true,
        },
        onlinePlayers: [
          { name: 'RustaceanDev', uuid: 'h1z2x3c4', ping: 8, gamemode: 'survival', color: '#22c55e' },
          { name: 'BenchBot_01', uuid: 'b1b2b3b4', ping: 2, gamemode: 'spectator', color: '#f43f5e' },
        ],
        ops: [{ uuid: 'h1z2x3c4', name: 'RustaceanDev', level: 4 }],
        whitelist: [],
        banned: [],
        logs: [
          { time: '08:30:00', level: 'INFO', msg: 'Booting native binary ./horizon-server (8 worker threads)' },
          { time: '08:30:00', level: 'INFO', msg: 'Loaded 2 native modules: horizon-worldgen, horizon-prometheus' },
          { time: '08:30:00', level: 'INFO', msg: 'Listening on 0.0.0.0:25567 (Protocol 769 / MC 1.21.4) in 142ms!' },
          { time: '19:50:11', level: 'INFO', msg: 'RustaceanDev joined the game (2.1ms MSPT)' },
        ],
        backups: [
          { id: 'bk-h1', name: 'horizon-snapshot-2026-12-22.tar.gz', size: '210 MB', timestamp: 'Today, 14:00' },
        ],
        schedules: [
          { id: 'sch-h1', name: 'Auto-Save World', cron: '*/10 * * * * (Every 10m)', nextRun: 'In 4m', enabled: true },
        ],
      },
    ];

    MOCK_SERVERS.forEach((srv) => {
      srv.files = createDefaultFileTree(srv);
      srv.metrics = generateInitialMetrics(srv);
    });

    function nowTime() {
      return new Date().toTimeString().slice(0, 8);
    }

    function findNodeByPath(tree, pathParts) {
      let current = tree, node = null;
      for (let i = 0; i < pathParts.length; i++) {
        node = current.find((n) => n.name === pathParts[i]);
        if (!node) return null;
        if (i < pathParts.length - 1) {
          if (node.type !== 'folder') return null;
          current = node.children || [];
        }
      }
      return node;
    }

    function findParentArray(tree, pathParts) {
      if (pathParts.length <= 1) return tree;
      const parent = findNodeByPath(tree, pathParts.slice(0, -1));
      return parent && parent.type === 'folder' ? parent.children : null;
    }

    /* =======================================================================
       3. CENTRALIZED ServerAPI (Swap with real backend fetch/WS calls)
       ======================================================================= */
    const ServerAPI = {
      getServers() { return MOCK_SERVERS; },
      getServer(id) { return MOCK_SERVERS.find((s) => s.id === id) || null; },

      buildLaunchCommand(srv) {
        const s = srv.startup;
        const envPrefix = (s.envVars || [])
          .filter((e) => e.key.trim())
          .map((e) => `${e.key.trim()}=${/\s/.test(e.value) ? `"${e.value}"` : e.value}`)
          .join(' ');

        const parts = [];
        if (envPrefix) parts.push(envPrefix);
        parts.push(s.binaryPath || (srv.executionMode === 'native' ? './horizon-server' : 'java'));

        if (srv.executionMode === 'jvm') {
          if (s.useJvmMemoryFlags) {
            parts.push(`-Xms${s.xmsMb}M`, `-Xmx${s.xmxMb}M`);
          }
          if (s.extraArgs && s.extraArgs.trim()) parts.push(s.extraArgs.trim());
          parts.push('-jar', s.jarFile || 'server.jar', 'nogui');
        } else {
          if (s.extraArgs && s.extraArgs.trim()) parts.push(s.extraArgs.trim());
        }
        return parts.join(' ');
      },

      createServer({ name, executionMode, loader, version, binaryPath, port, ramMax }) {
        const id = 'srv-' + Date.now().toString(36);
        const words = name.trim().split(/\s+/);
        const short = words.length > 1 ? (words[0][0] + words[1][0]).toUpperCase() : name.slice(0, 2).toUpperCase();
        const isNative = executionMode === 'native';

        const newSrv = {
          id,
          name: name.trim(),
          short,
          executionMode,
          loader: isNative ? (loader || 'Custom Native') : loader,
          version,
          ip: 'play.mccontrol.gg',
          port: Number(port) || 25568,
          status: 'offline',
          uptimeSec: 0,
          tps: 0, mspt: 0, cpu: 0, ramUsed: 0,
          ramMax: Number(ramMax) || 4,
          maxPlayers: 20,
          startupDirty: false,
          startup: {
            binaryPath: isNative ? (binaryPath || './horizon-server') : '/usr/lib/jvm/java-21/bin/java',
            jarFile: isNative ? '' : `${loader.toLowerCase()}-${version}.jar`,
            workDir: `/srv/minecraft/${name.trim().toLowerCase().replace(/\s+/g, '-')}`,
            xmsMb: Math.min(2048, (Number(ramMax) || 4) * 512),
            xmxMb: (Number(ramMax) || 4) * 1024,
            useJvmMemoryFlags: !isNative,
            extraArgs: isNative ? FLAG_PRESETS.native : FLAG_PRESETS.aikar,
            envVars: isNative ? [{ key: 'RUST_LOG', value: 'info' }] : [],
            autoRestart: true,
            crashLoopThreshold: 3,
            stopCommand: 'stop',
          },
          extensions: [],
          worlds: [
            { id: 'overworld', name: 'Overworld', folder: 'world', size: '48 MB', seed: String(Math.floor(Math.random() * 9e12)), chunks: 0, color: 'emerald' },
            { id: 'nether', name: 'The Nether', folder: 'world_nether', size: '12 MB', seed: '0', chunks: 0, color: 'rose' },
            { id: 'end', name: 'The End', folder: 'world_the_end', size: '8 MB', seed: '0', chunks: 0, color: 'violet' },
          ],
          gamerules: {
            keepInventory: false, mobGriefing: true, doDaylightCycle: true, doWeatherCycle: true,
            doFireTick: true, pvp: true, naturalRegeneration: true, announceAdvancements: true,
          },
          onlinePlayers: [], ops: [], whitelist: [], banned: [],
          logs: [
            { time: nowTime(), level: 'INFO', msg: `Initialized ${isNative ? 'Native Binary' : loader} (${version}) on port ${port}.` },
            { time: nowTime(), level: 'INFO', msg: 'Click "Start" to launch this instance.' },
          ],
          backups: [],
          schedules: [{ id: 'sch-' + id, name: 'Auto-Save World', cron: '*/15 * * * *', nextRun: 'Paused', enabled: true }],
        };
        newSrv.files = createDefaultFileTree(newSrv);
        newSrv.metrics = generateInitialMetrics(newSrv);
        MOCK_SERVERS.push(newSrv);
        return newSrv;
      },

      appendLog(serverId, level, msg) {
        const srv = this.getServer(serverId);
        if (!srv) return;
        srv.logs.push({ time: nowTime(), level, msg });
        if (srv.logs.length > 350) srv.logs.shift();
        if (state.activeServerId === serverId && state.activeTab === 'console') {
          renderConsoleLogs();
        }
      },

      powerAction(serverId, action) {
        const srv = this.getServer(serverId);
        if (!srv) return;

        if (action === 'start') {
          if (srv.status === 'online' || srv.status === 'starting') return;
          srv.status = 'starting';
          srv.startupDirty = false;
          this.appendLog(serverId, 'INFO', `Exec: ${this.buildLaunchCommand(srv)}`);
          refreshUI();
          setTimeout(() => {
            srv.status = 'online';
            srv.uptimeSec = 1;
            srv.tps = 20.0;
            srv.mspt = srv.executionMode === 'native' ? 1.9 : 11.4;
            srv.cpu = srv.executionMode === 'native' ? 4.2 : 16.5;
            srv.ramUsed = srv.executionMode === 'native' ? 0.24 : Number((srv.ramMax * 0.36).toFixed(2));
            this.appendLog(serverId, 'INFO', `Done! ${srv.name} is listening on *:${srv.port}`);
            showToast(`${srv.name} is now Online`, 'success');
            refreshUI();
          }, srv.executionMode === 'native' ? 900 : 1900);
        } else if (action === 'stop') {
          if (srv.status === 'offline' || srv.status === 'stopping') return;
          srv.status = 'stopping';
          this.appendLog(serverId, 'INFO', `Sending graceful stop command: /${srv.startup.stopCommand || 'stop'}`);
          refreshUI();
          setTimeout(() => {
            srv.status = 'offline';
            srv.uptimeSec = 0; srv.tps = 0; srv.mspt = 0; srv.cpu = 0; srv.ramUsed = 0;
            srv.onlinePlayers = [];
            this.appendLog(serverId, 'INFO', 'Server stopped cleanly.');
            showToast(`${srv.name} stopped`, 'info');
            refreshUI();
          }, 1300);
        } else if (action === 'restart') {
          if (srv.status === 'offline') { this.powerAction(serverId, 'start'); return; }
          srv.status = 'stopping';
          this.appendLog(serverId, 'WARN', 'Restarting server instance...');
          refreshUI();
          setTimeout(() => {
            srv.status = 'starting';
            srv.onlinePlayers = [];
            srv.startupDirty = false;
            this.appendLog(serverId, 'INFO', `Exec: ${this.buildLaunchCommand(srv)}`);
            refreshUI();
          }, 1000);
          setTimeout(() => {
            srv.status = 'online';
            srv.uptimeSec = 1;
            srv.tps = 20.0;
            srv.mspt = srv.executionMode === 'native' ? 2.0 : 12.0;
            srv.ramUsed = srv.executionMode === 'native' ? 0.25 : Number((srv.ramMax * 0.38).toFixed(2));
            this.appendLog(serverId, 'INFO', 'Server restarted and ready.');
            showToast(`${srv.name} restarted`, 'success');
            refreshUI();
          }, 2300);
        } else if (action === 'kill') {
          srv.status = 'offline';
          srv.uptimeSec = 0; srv.tps = 0; srv.mspt = 0; srv.cpu = 0; srv.ramUsed = 0;
          srv.onlinePlayers = [];
          this.appendLog(serverId, 'ERROR', 'Process forcefully terminated (SIGKILL).');
          showToast(`${srv.name} killed`, 'error');
          refreshUI();
        }
      },

      sendCommand(serverId, rawCmd) {
        const srv = this.getServer(serverId);
        if (!srv) return;
        const cmd = rawCmd.trim().replace(/^\//, '');
        if (!cmd) return;

        this.appendLog(serverId, 'INFO', `> /${cmd}`);
        if (srv.status !== 'online') {
          this.appendLog(serverId, 'ERROR', 'Cannot execute command: server is offline.');
          return;
        }

        const parts = cmd.split(/\s+/);
        const base = parts[0].toLowerCase();
        const args = parts.slice(1);

        switch (base) {
          case 'help':
            this.appendLog(serverId, 'INFO', 'Commands: tp, tps, tick, time, tell, gamemode, gamerule, give, weather, difficulty, op, deop, kick, ban, whitelist, say, save-all, seed, list, stop');
            break;
          case 'list':
            this.appendLog(serverId, 'INFO', `Online (${srv.onlinePlayers.length}/${srv.maxPlayers}): ${srv.onlinePlayers.map((p) => p.name).join(', ') || 'None'}`);
            break;
          case 'tps':
            this.appendLog(serverId, 'INFO', `TPS: ${srv.tps.toFixed(1)}, ${srv.tps.toFixed(1)}, 20.0 | MSPT: ${srv.mspt.toFixed(1)}ms`);
            break;
          case 'seed':
            this.appendLog(serverId, 'INFO', `Seed: [${srv.worlds[0]?.seed || '0'}]`);
            break;
          case 'say':
            this.appendLog(serverId, 'CHAT', `[Server] ${args.join(' ') || '(empty)'}`);
            break;
          case 'tp':
          case 'teleport':
            this.appendLog(serverId, 'INFO', `Teleported ${args[0] || '@p'} to ${args.slice(1).join(' ') || 'spawn'}`);
            break;
          case 'gamemode':
            this.appendLog(serverId, 'INFO', `Set ${args[1] || 'target'}'s game mode to ${args[0] || 'survival'}`);
            break;
          case 'gamerule':
            if (args[0] && args[1] !== undefined && Object.prototype.hasOwnProperty.call(srv.gamerules, args[0])) {
              srv.gamerules[args[0]] = args[1] === 'true';
            }
            this.appendLog(serverId, 'INFO', `Gamerule ${args[0] || '?'} is now set to: ${args[1] || 'true'}`);
            break;
          case 'time':
            this.appendLog(serverId, 'INFO', `Time ${args[0] || 'set'} ${args[1] || 'day'} applied.`);
            break;
          case 'weather':
            this.appendLog(serverId, 'INFO', `Set the weather to ${args[0] || 'clear'}`);
            break;
          case 'save-all':
            this.appendLog(serverId, 'INFO', 'Saved the game');
            break;
          case 'stop':
            this.powerAction(serverId, 'stop');
            break;
          case 'op':
            if (args[0]) {
              if (!srv.ops.some((o) => o.name.toLowerCase() === args[0].toLowerCase())) {
                srv.ops.push({ uuid: 'op-' + Date.now(), name: args[0], level: 4 });
              }
              this.appendLog(serverId, 'INFO', `Made ${args[0]} a server operator`);
            }
            break;
          case 'kick':
            if (args[0]) {
              const idx = srv.onlinePlayers.findIndex((p) => p.name.toLowerCase() === args[0].toLowerCase());
              if (idx !== -1) {
                const rm = srv.onlinePlayers.splice(idx, 1)[0];
                this.appendLog(serverId, 'WARN', `Kicked ${rm.name}: ${args.slice(1).join(' ') || 'Kicked by operator'}`);
                refreshUI();
              } else {
                this.appendLog(serverId, 'WARN', `Player "${args[0]}" not found.`);
              }
            }
            break;
          default:
            this.appendLog(serverId, 'INFO', `Executed /${cmd}`);
        }
      },

      readFile(serverId, pathStr) {
        const srv = this.getServer(serverId);
        return srv ? findNodeByPath(srv.files, pathStr.split('/')) : null;
      },

      saveFile(serverId, pathStr, content) {
        const node = this.readFile(serverId, pathStr);
        if (!node || node.type !== 'file') return false;
        node.content = content;
        node.size = content.length > 1024 ? (content.length / 1024).toFixed(1) + ' KB' : content.length + ' B';
        return true;
      },

      createFileOrFolder(serverId, parentPathStr, name, type) {
        const srv = this.getServer(serverId);
        if (!srv || !name.trim()) return false;
        const cleanName = name.trim().replace(/[\/\\]/g, '');
        let targetArr = srv.files;
        if (parentPathStr) {
          const parentNode = findNodeByPath(srv.files, parentPathStr.split('/'));
          if (!parentNode || parentNode.type !== 'folder') return false;
          parentNode.children = parentNode.children || [];
          targetArr = parentNode.children;
        }
        if (targetArr.some((n) => n.name === cleanName)) {
          showToast(`"${cleanName}" already exists`, 'error');
          return false;
        }
        targetArr.push(type === 'folder'
          ? { name: cleanName, type: 'folder', children: [] }
          : { name: cleanName, type: 'file', size: '0 B', content: '' });
        targetArr.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1));
        return true;
      },

      renameNode(serverId, pathStr, newName) {
        const srv = this.getServer(serverId);
        if (!srv || !newName.trim()) return false;
        const parts = pathStr.split('/');
        const parentArr = findParentArray(srv.files, parts);
        if (!parentArr) return false;
        const cleanName = newName.trim().replace(/[\/\\]/g, '');
        const node = parentArr.find((n) => n.name === parts[parts.length - 1]);
        if (!node) return false;
        node.name = cleanName;
        return true;
      },

      duplicateNode(serverId, pathStr) {
        const srv = this.getServer(serverId);
        if (!srv) return false;
        const parts = pathStr.split('/');
        const parentArr = findParentArray(srv.files, parts);
        const node = parentArr && parentArr.find((n) => n.name === parts[parts.length - 1]);
        if (!node) return false;
        const clone = JSON.parse(JSON.stringify(node));
        const dotIdx = clone.name.lastIndexOf('.');
        clone.name = (node.type === 'file' && dotIdx > 0)
          ? `${clone.name.slice(0, dotIdx)}-copy${clone.name.slice(dotIdx)}`
          : `${clone.name}-copy`;
        parentArr.push(clone);
        return true;
      },

      deleteNode(serverId, pathStr) {
        const srv = this.getServer(serverId);
        if (!srv) return false;
        const parts = pathStr.split('/');
        const parentArr = findParentArray(srv.files, parts);
        if (!parentArr) return false;
        const idx = parentArr.findIndex((n) => n.name === parts[parts.length - 1]);
        if (idx === -1) return false;
        parentArr.splice(idx, 1);
        return true;
      },

      toggleExtension(serverId, extId) {
        const srv = this.getServer(serverId);
        if (!srv) return;
        const ext = srv.extensions.find((e) => e.id === extId);
        if (!ext) return;
        const oldFile = ext.enabled ? ext.filename : `${ext.filename}.disabled`;
        ext.enabled = !ext.enabled;
        const newFile = ext.enabled ? ext.filename : `${ext.filename}.disabled`;

        // Sync with virtual file tree
        const folderName = srv.executionMode === 'native' ? 'modules' : (srv.loader === 'Paper' || srv.loader === 'Purpur') ? 'plugins' : 'mods';
        const folder = srv.files.find((f) => f.name === folderName && f.type === 'folder');
        if (folder && folder.children) {
          const fNode = folder.children.find((c) => c.name === oldFile);
          if (fNode) fNode.name = newFile;
        }
        srv.startupDirty = true;
      },
    };

    /* =======================================================================
       4. APPLICATION STATE
       ======================================================================= */
    const state = {
      activeServerId: 'srv-smp',
      activeTab: 'console', // console | performance | files | startup | mods | worlds | players | backups
      consoleAutoScroll: true,
      consoleFilter: '',
      consoleLevelFilter: 'ALL',
      cmdHistory: ['tps', 'list', 'save-all'],
      cmdHistoryIdx: -1,
      // Autocomplete state
      acOpen: false,
      acSelectedIdx: 0,
      acSuggestions: [],
      acMode: 'command', // 'command' | 'arg'
      acActiveCmd: null,
      acArgIdx: 0,
      // Performance
      perfTimeframe: '1m',
      perfPaused: false,
      charts: {},
      // Files
      expandedFolders: new Set(['config', 'mods', 'plugins', 'modules', 'logs']),
      fileFilter: '',
      openTabs: [],
      activeFilePath: null,
      // Mods
      modFilter: '',
      // Players
      playerSubTab: 'online',
      // Backups
      backupInProgress: false,
      backupProgress: 0,
      // Command Palette
      paletteOpen: false,
      paletteIdx: 0,
      paletteItems: [],
    };

    /* =======================================================================
       5. UTILITIES & TOASTS
       ======================================================================= */
    function formatUptime(sec) {
      if (!sec || sec <= 0) return 'Offline';
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (d > 0) return `${d}d ${h}h ${m}m`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m ${sec % 60}s`;
    }

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    // Highlight matched characters in bright emerald green (#22c55e)
    function highlightMatchGreen(text, query) {
      if (!query) return escapeHtml(text);
      const lowerText = text.toLowerCase();
      const lowerQuery = query.toLowerCase();
      // Prefix highlight first, fallback to fuzzy character highlight
      if (lowerText.startsWith(lowerQuery)) {
        return `<span class="text-emerald-400 font-bold">${escapeHtml(text.slice(0, query.length))}</span>${escapeHtml(text.slice(query.length))}`;
      }
      let out = '';
      let qi = 0;
      for (let i = 0; i < text.length; i++) {
        if (qi < lowerQuery.length && lowerText[i] === lowerQuery[qi]) {
          out += `<span class="text-emerald-400 font-bold">${escapeHtml(text[i])}</span>`;
          qi++;
        } else {
          out += escapeHtml(text[i]);
        }
      }
      return out;
    }

    function copyTextToClipboard(text, label = 'Copied to clipboard') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(label, 'success');
      } catch (e) {
        showToast('Failed to copy', 'error');
      }
      document.body.removeChild(ta);
    }

    function showToast(message, type = 'info') {
      const container = document.getElementById('toast-container');
      const colors = {
        success: 'border-emerald-500/40 bg-panel text-emerald-400',
        error: 'border-rose-500/40 bg-panel text-rose-400',
        warn: 'border-amber-500/40 bg-panel text-amber-400',
        info: 'border-sky-500/40 bg-panel text-sky-400',
      };
      const icons = { success: 'check-circle-2', error: 'alert-circle', warn: 'alert-triangle', info: 'info' };
      const el = document.createElement('div');
      el.className = `pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-xl text-xs sm:text-sm font-medium transition-all duration-200 ${colors[type] || colors.info}`;
      el.innerHTML = `<i data-lucide="${icons[type] || 'info'}" class="w-4 h-4 shrink-0"></i><span class="text-slate-200">${escapeHtml(message)}</span>`;
      container.appendChild(el);
      lucide.createIcons({ nodes: [el] });
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateY(6px)';
        setTimeout(() => el.remove(), 200);
      }, 2600);
    }

    function statusBadgeHtml(status) {
      const map = {
        online: { dot: 'bg-emerald-400', text: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/30', label: 'Online' },
        starting: { dot: 'bg-amber-400 animate-pulse-fast', text: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/30', label: 'Starting' },
        stopping: { dot: 'bg-amber-400 animate-pulse-fast', text: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/30', label: 'Stopping' },
        offline: { dot: 'bg-rose-400', text: 'text-rose-400', bg: 'bg-rose-500/10 border-rose-500/30', label: 'Offline' },
      };
      const s = map[status] || map.offline;
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${s.bg} ${s.text}">
        <span class="w-1.5 h-1.5 rounded-full ${s.dot}"></span>${s.label}
      </span>`;
    }

    /* =======================================================================
       6. SHELL NAVIGATION & HEADER
       ======================================================================= */
    function selectOverview() {
      state.activeServerId = null;
      destroyCharts();
      refreshUI();
    }

    function selectServer(serverId, tab = null) {
      const changed = state.activeServerId !== serverId;
      state.activeServerId = serverId;
      if (tab) state.activeTab = tab;
      if (changed) {
        destroyCharts();
        const srvTabs = state.openTabs.filter((t) => t.serverId === serverId);
        state.activeFilePath = srvTabs.length ? srvTabs[srvTabs.length - 1].path : null;
      }
      refreshUI();
    }

    function selectTab(tab) {
      if (state.activeTab === tab) return;
      destroyCharts();
      state.activeTab = tab;
      refreshUI();
    }

    function renderServerRail() {
      const ov = document.getElementById('btn-overview');
      ov.className = state.activeServerId === null
        ? 'group relative w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-150 bg-emerald-500/15 border border-emerald-500/50 text-emerald-400 shadow-sm'
        : 'group relative w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-150 border border-transparent hover:bg-elevated text-slate-400 hover:text-white';

      const container = document.getElementById('rail-servers');
      container.innerHTML = ServerAPI.getServers().map((srv) => {
        const isActive = state.activeServerId === srv.id;
        const dot = srv.status === 'online' ? 'bg-emerald-400' : srv.status === 'offline' ? 'bg-rose-500' : 'bg-amber-400 animate-pulse-fast';
        return `
          <button
            onclick="selectServer('${srv.id}')"
            title="${escapeHtml(srv.name)} (${srv.loader} ${srv.version})"
            class="relative w-11 h-11 rounded-xl flex items-center justify-center font-mono text-xs font-semibold transition-all duration-150 border ${
              isActive
                ? 'bg-elevated border-emerald-500/60 text-white shadow-md ring-1 ring-emerald-500/20'
                : 'bg-panel border-borderline text-slate-400 hover:text-white hover:border-slate-500'
            }"
          >
            ${isActive ? '<span class="absolute -left-2.5 top-2.5 bottom-2.5 w-1 rounded-r-full bg-emerald-400"></span>' : ''}
            <span>${escapeHtml(srv.short)}</span>
            <span class="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0a0d12] ${dot}"></span>
          </button>
        `;
      }).join('');
    }

    function renderHeader() {
      const header = document.getElementById('top-header');
      if (state.activeServerId === null) {
        header.innerHTML = `
          <div class="flex items-center gap-3">
            <div class="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <i data-lucide="boxes" class="w-4 h-4"></i>
            </div>
            <div>
              <h1 class="text-sm font-semibold text-white leading-tight">MCControl Fleet Overview</h1>
              <p class="text-xs text-slate-400">Minecraft Multi-Server Host Manager</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="openCommandPalette()" class="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-canvas border border-borderline text-xs text-slate-400 hover:text-white">
              <i data-lucide="search" class="w-3.5 h-3.5"></i>
              <span>Quick Jump</span>
              <kbd class="px-1 py-0.5 text-[10px] font-mono bg-elevated rounded">Ctrl+K</kbd>
            </button>
            <button onclick="openNewServerModal()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>
              <span>New Server</span>
            </button>
          </div>
        `;
        lucide.createIcons({ nodes: [header] });
        return;
      }

      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      const addr = `${srv.ip}:${srv.port}`;

      header.innerHTML = `
        <div class="flex items-center gap-2.5 min-w-0">
          <h1 class="text-sm sm:text-base font-semibold text-white truncate">${escapeHtml(srv.name)}</h1>
          ${statusBadgeHtml(srv.status)}
          <span class="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated border border-borderline text-[11px] font-mono text-slate-300">
            <i data-lucide="${srv.executionMode === 'native' ? 'zap' : 'cpu'}" class="w-3 h-3 ${srv.executionMode === 'native' ? 'text-amber-400' : 'text-sky-400'}"></i>
            ${escapeHtml(srv.loader)} ${escapeHtml(srv.version)}
          </span>
          <button
            onclick="copyTextToClipboard('${addr}', 'Copied ${addr}')"
            title="Copy Server Address"
            class="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-canvas hover:bg-elevated border border-borderline text-xs font-mono text-slate-300 transition-colors"
          >
            <span>${addr}</span>
            <i data-lucide="copy" class="w-3 h-3 text-slate-400"></i>
          </button>
          <span id="header-mini-badges" class="hidden xl:inline-flex items-center gap-2 text-xs font-mono text-slate-400">
            <span class="text-emerald-400">${srv.tps.toFixed(1)} TPS</span>
            <span class="text-slate-600">•</span>
            <span>${srv.onlinePlayers.length}/${srv.maxPlayers} Players</span>
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button onclick="ServerAPI.powerAction('${srv.id}', 'start')" ${srv.status === 'online' || srv.status === 'starting' ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${srv.status === 'online' || srv.status === 'starting' ? 'bg-elevated/40 border-borderline text-slate-500 cursor-not-allowed' : 'bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/40 text-emerald-300'}" title="Start">
            <i data-lucide="play" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Start</span>
          </button>
          <button onclick="ServerAPI.powerAction('${srv.id}', 'restart')" ${srv.status === 'starting' || srv.status === 'stopping' ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300 transition-colors disabled:opacity-40" title="Restart">
            <i data-lucide="rotate-cw" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Restart</span>
          </button>
          <button onclick="ServerAPI.powerAction('${srv.id}', 'stop')" ${srv.status === 'offline' || srv.status === 'stopping' ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${srv.status === 'offline' || srv.status === 'stopping' ? 'bg-elevated/40 border-borderline text-slate-500 cursor-not-allowed' : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-300'}" title="Stop">
            <i data-lucide="square" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Stop</span>
          </button>
          <button onclick="confirmKillServer('${srv.id}')" ${srv.status === 'offline' ? 'disabled' : ''} class="inline-flex items-center justify-center p-1.5 rounded-lg text-xs border border-borderline bg-elevated hover:bg-rose-600/30 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 transition-colors disabled:opacity-40" title="Force Kill (SIGKILL)">
            <i data-lucide="skull" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      `;
      lucide.createIcons({ nodes: [header] });
    }

    function renderSubnav() {
      const nav = document.getElementById('server-subnav');
      if (state.activeServerId === null) {
        nav.classList.add('hidden');
        nav.classList.remove('flex');
        return;
      }
      const srv = ServerAPI.getServer(state.activeServerId);
      nav.classList.remove('hidden');
      nav.classList.add('flex');

      const extLabel = srv.executionMode === 'native' ? 'Modules' : (srv.loader === 'Paper' || srv.loader === 'Purpur') ? 'Plugins' : 'Mods';
      const tabs = [
        { id: 'console', label: 'Console', icon: 'terminal' },
        { id: 'performance', label: 'Performance', icon: 'activity' },
        { id: 'files', label: 'Files', icon: 'folder-code' },
        { id: 'startup', label: 'Startup & Binary', icon: 'sliders', badge: srv.startupDirty },
        { id: 'mods', label: extLabel, icon: 'puzzle' },
        { id: 'worlds', label: 'Worlds & Rules', icon: 'globe' },
        { id: 'players', label: 'Players', icon: 'users' },
        { id: 'backups', label: 'Backups', icon: 'archive' },
      ];

      nav.innerHTML = tabs.map((t) => {
        const active = state.activeTab === t.id;
        return `
          <button
            onclick="selectTab('${t.id}')"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              active
                ? 'bg-elevated text-white border border-borderline shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-elevated/50 border border-transparent'
            }"
          >
            <i data-lucide="${t.icon}" class="w-3.5 h-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}"></i>
            <span>${t.label}</span>
            ${t.badge ? '<span class="w-1.5 h-1.5 rounded-full bg-amber-400" title="Restart required to apply changes"></span>' : ''}
          </button>
        `;
      }).join('');
      lucide.createIcons({ nodes: [nav] });
    }

    /* =======================================================================
       7. VIEW: FLEET OVERVIEW
       ======================================================================= */
    function renderOverview() {
      const main = document.getElementById('main-content');
      const servers = ServerAPI.getServers();
      const onlineCount = servers.filter((s) => s.status === 'online').length;
      const totalPlayers = servers.reduce((a, s) => a + s.onlinePlayers.length, 0);
      const maxPlayers = servers.reduce((a, s) => a + s.maxPlayers, 0);
      const totalRamUsed = servers.reduce((a, s) => a + s.ramUsed, 0);
      const totalRamAlloc = servers.reduce((a, s) => a + s.ramMax, 0);
      const avgCpu = servers.reduce((a, s) => a + s.cpu, 0);

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
              <div><p class="text-xs text-slate-400">Active Servers</p><p class="text-2xl font-mono font-semibold text-white mt-1">${onlineCount} <span class="text-sm text-slate-500">/ ${servers.length}</span></p></div>
              <div class="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400"><i data-lucide="server" class="w-5 h-5"></i></div>
            </div>
            <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
              <div><p class="text-xs text-slate-400">Online Players</p><p class="text-2xl font-mono font-semibold text-white mt-1">${totalPlayers} <span class="text-sm text-slate-500">/ ${maxPlayers}</span></p></div>
              <div class="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400"><i data-lucide="users" class="w-5 h-5"></i></div>
            </div>
            <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
              <div><p class="text-xs text-slate-400">Allocated RAM</p><p class="text-2xl font-mono font-semibold text-white mt-1">${totalRamUsed.toFixed(1)} <span class="text-sm text-slate-500">/ ${totalRamAlloc} GB</span></p></div>
              <div class="w-10 h-10 rounded-lg bg-violet-500/10 border border-violet-500/30 flex items-center justify-center text-violet-400"><i data-lucide="memory-stick" class="w-5 h-5"></i></div>
            </div>
            <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
              <div><p class="text-xs text-slate-400">Aggregate CPU</p><p class="text-2xl font-mono font-semibold text-white mt-1">${avgCpu.toFixed(1)}<span class="text-sm text-slate-500">%</span></p></div>
              <div class="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400"><i data-lucide="cpu" class="w-5 h-5"></i></div>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            ${servers.map((srv) => {
              const ramPct = srv.ramMax ? Math.min(100, (srv.ramUsed / srv.ramMax) * 100) : 0;
              const tpsPct = Math.min(100, (srv.tps / 20) * 100);
              return `
                <div class="bg-panel border border-borderline hover:border-slate-600 rounded-xl p-4 flex flex-col justify-between gap-4 transition-all">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <h3 class="text-base font-semibold text-white truncate">${escapeHtml(srv.name)}</h3>
                        ${statusBadgeHtml(srv.status)}
                      </div>
                      <p class="text-xs text-slate-400 font-mono mt-1">${escapeHtml(srv.loader)} ${escapeHtml(srv.version)} • :${srv.port}</p>
                    </div>
                    <span class="text-xs font-mono text-slate-300 bg-elevated border border-borderline px-2 py-1 rounded-md">${srv.onlinePlayers.length}/${srv.maxPlayers}</span>
                  </div>
                  <div class="space-y-2.5 text-xs font-mono">
                    <div>
                      <div class="flex justify-between text-slate-400 mb-1"><span>TPS / MSPT</span><span class="text-emerald-400">${srv.tps.toFixed(1)} / ${srv.mspt.toFixed(1)}ms</span></div>
                      <div class="h-1.5 bg-canvas rounded-full overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:${tpsPct}%"></div></div>
                    </div>
                    <div>
                      <div class="flex justify-between text-slate-400 mb-1"><span>Memory</span><span class="text-sky-400">${srv.ramUsed.toFixed(2)} / ${srv.ramMax} GB</span></div>
                      <div class="h-1.5 bg-canvas rounded-full overflow-hidden"><div class="h-full bg-sky-500 rounded-full" style="width:${ramPct}%"></div></div>
                    </div>
                  </div>
                  <div class="flex items-center justify-between pt-2 border-t border-borderline">
                    ${srv.status === 'offline'
                      ? `<button onclick="ServerAPI.powerAction('${srv.id}', 'start')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="play" class="w-3 h-3"></i>Start</button>`
                      : `<button onclick="ServerAPI.powerAction('${srv.id}', 'stop')" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="square" class="w-3 h-3"></i>Stop</button>`
                    }
                    <button onclick="selectServer('${srv.id}', 'console')" class="px-3 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium inline-flex items-center gap-1.5">
                      <span>Manage</span><i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
    }

    /* =======================================================================
       8. VIEW: LIVE CONSOLE + SMART / AUTOCOMPLETE & ARGUMENT HELPER
       ======================================================================= */
    function renderConsoleView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;

      main.innerHTML = `
        <div class="h-full flex flex-col p-3 sm:p-4 gap-3 overflow-hidden">
          <!-- Compact Metrics Strip -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
            <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
              <span class="text-xs text-slate-400">CPU</span>
              <span id="metric-cpu" class="font-mono text-sm font-semibold text-amber-400">${srv.cpu.toFixed(1)}%</span>
            </div>
            <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
              <span class="text-xs text-slate-400">RAM</span>
              <span id="metric-ram" class="font-mono text-sm font-semibold text-sky-400">${srv.ramUsed.toFixed(2)} / ${srv.ramMax} GB</span>
            </div>
            <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
              <span class="text-xs text-slate-400">TPS / MSPT</span>
              <span id="metric-tps" class="font-mono text-sm font-semibold text-emerald-400">${srv.tps.toFixed(1)} <span class="text-slate-500 text-xs">/ ${srv.mspt.toFixed(1)}ms</span></span>
            </div>
            <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
              <span class="text-xs text-slate-400">Players</span>
              <span id="metric-players" class="font-mono text-sm font-semibold text-slate-200">${srv.onlinePlayers.length} / ${srv.maxPlayers}</span>
            </div>
          </div>

          <!-- Terminal Card -->
          <div class="flex-1 min-h-0 bg-panel border border-borderline rounded-xl flex flex-col overflow-hidden relative">
            <!-- Toolbar -->
            <div class="px-3 py-2 border-b border-borderline bg-[#12171e] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div class="flex items-center gap-2 text-xs font-mono text-slate-400">
                <i data-lucide="terminal" class="w-3.5 h-3.5 text-emerald-400"></i>
                <span>${escapeHtml(srv.startup.binaryPath)}</span>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <select onchange="state.consoleLevelFilter=this.value; renderConsoleLogs();" class="bg-canvas border border-borderline rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none">
                  <option value="ALL" ${state.consoleLevelFilter==='ALL'?'selected':''}>All Levels</option>
                  <option value="INFO" ${state.consoleLevelFilter==='INFO'?'selected':''}>INFO</option>
                  <option value="WARN" ${state.consoleLevelFilter==='WARN'?'selected':''}>WARN</option>
                  <option value="ERROR" ${state.consoleLevelFilter==='ERROR'?'selected':''}>ERROR</option>
                  <option value="CHAT" ${state.consoleLevelFilter==='CHAT'?'selected':''}>CHAT</option>
                </select>
                <div class="relative">
                  <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
                  <input
                    type="text"
                    value="${escapeHtml(state.consoleFilter)}"
                    oninput="state.consoleFilter = this.value; renderConsoleLogs();"
                    placeholder="Filter logs..."
                    class="bg-canvas border border-borderline rounded-md pl-8 pr-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/60 w-32 sm:w-44"
                  />
                </div>
                <button onclick="state.consoleAutoScroll = !state.consoleAutoScroll; renderConsoleView();" class="px-2 py-1 rounded-md border text-xs inline-flex items-center gap-1 ${state.consoleAutoScroll ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-canvas border-borderline text-slate-400'}">
                  <i data-lucide="arrow-down-to-line" class="w-3 h-3"></i><span class="hidden sm:inline">Auto-scroll</span>
                </button>
                <button onclick="clearConsoleLogs()" class="p-1.5 rounded-md bg-canvas hover:bg-elevated border border-borderline text-slate-400 hover:text-white" title="Clear Console">
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                </button>
              </div>
            </div>

            <!-- Log Output -->
            <div id="console-output" class="flex-1 min-h-0 overflow-y-auto p-3.5 font-mono text-xs sm:text-[13px] leading-relaxed bg-[#0a0d12] space-y-1"></div>

            <!-- Quick Command Chips -->
            <div class="px-3 py-1.5 border-t border-borderline bg-[#12171e] flex items-center gap-1.5 overflow-x-auto shrink-0">
              <span class="text-[11px] text-slate-500 mr-1 shrink-0">Quick:</span>
              ${['tps', 'list', 'save-all', 'time set day', 'weather clear', 'seed'].map((cmd) => `
                <button onclick="ServerAPI.sendCommand(state.activeServerId, '${cmd}')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] font-mono text-slate-300 whitespace-nowrap">/${cmd}</button>
              `).join('')}
            </div>

            <!-- SMART AUTOCOMPLETE POPUP (Anchored right above input) -->
            <div id="console-autocomplete" class="hidden absolute left-2 right-2 bottom-[52px] z-30 bg-elevated border border-emerald-500/40 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-64">
              <!-- Dynamically rendered by updateConsoleAutocomplete() -->
            </div>

            <!-- Command Input Bar -->
            <form onsubmit="handleConsoleSubmit(event)" class="p-2 border-t border-borderline bg-panel flex items-center gap-2 shrink-0 relative z-20">
              <span class="text-emerald-400 font-mono text-sm pl-1.5 select-none">&gt;</span>
              <input
                id="console-input"
                type="text"
                autocomplete="off"
                placeholder="Type / for smart command suggestions & argument hints (e.g. /tp, /gamemode, /time)..."
                oninput="updateConsoleAutocomplete()"
                onkeydown="handleConsoleKeydown(event)"
                class="flex-1 bg-transparent text-sm font-mono text-white placeholder-slate-500 focus:outline-none py-1"
              />
              <button type="submit" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5">
                <span>Send</span><i data-lucide="corner-down-left" class="w-3.5 h-3.5"></i>
              </button>
            </form>
          </div>
        </div>
      `;

      renderConsoleLogs();
      lucide.createIcons({ nodes: [main] });
    }

    function renderConsoleLogs() {
      const out = document.getElementById('console-output');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!out || !srv) return;

      const q = state.consoleFilter.trim().toLowerCase();
      const lvl = state.consoleLevelFilter;
      const filtered = srv.logs.filter((l) => {
        if (lvl !== 'ALL' && l.level !== lvl) return false;
        if (q && !l.msg.toLowerCase().includes(q) && !l.level.toLowerCase().includes(q)) return false;
        return true;
      });

      const levelColor = { INFO: 'text-sky-400', WARN: 'text-amber-400', ERROR: 'text-rose-400', CHAT: 'text-emerald-400' };
      out.innerHTML = filtered.length
        ? filtered.map((l) => `
            <div class="flex items-start gap-2 hover:bg-white/[0.02] px-1 rounded">
              <span class="text-slate-600 shrink-0">[${l.time}]</span>
              <span class="font-semibold shrink-0 ${levelColor[l.level] || 'text-slate-400'}">[${l.level}]</span>
              <span class="text-slate-200 break-all">${escapeHtml(l.msg)}</span>
            </div>
          `).join('')
        : `<div class="text-slate-500 italic py-4 text-center">No logs matching filter.</div>`;

      if (state.consoleAutoScroll) out.scrollTop = out.scrollHeight;
    }

    // Smart `/` Command Autocomplete & Argument Breakdown Engine
    function updateConsoleAutocomplete() {
      const input = document.getElementById('console-input');
      const popup = document.getElementById('console-autocomplete');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!input || !popup || !srv) return;

      const raw = input.value;
      if (!raw.trim()) {
        closeConsoleAutocomplete();
        return;
      }

      const startsWithSlash = raw.startsWith('/');
      const stripped = startsWithSlash ? raw.slice(1) : raw;
      const hasSpace = stripped.includes(' ');
      const tokens = stripped.split(' ');

      if (!hasSpace) {
        // MODE 1: Command name completion
        const query = tokens[0].toLowerCase();
        const matches = MC_COMMANDS.filter((c) => c.name.startsWith(query) || c.name.includes(query))
          .sort((a, b) => (a.name.startsWith(query) === b.name.startsWith(query) ? a.name.localeCompare(b.name) : a.name.startsWith(query) ? -1 : 1));

        if (!matches.length) {
          closeConsoleAutocomplete();
          return;
        }

        state.acOpen = true;
        state.acMode = 'command';
        state.acActiveCmd = null;
        state.acSuggestions = matches.map((m) => ({ value: m.name, desc: m.desc, cmdObj: m }));
        state.acSelectedIdx = Math.min(state.acSelectedIdx, state.acSuggestions.length - 1);
        if (state.acSelectedIdx < 0) state.acSelectedIdx = 0;

        renderAutocompletePopup(query);
      } else {
        // MODE 2: Argument & Parameter Breakdown
        const cmdName = tokens[0].toLowerCase();
        const cmdObj = MC_COMMANDS.find((c) => c.name === cmdName);
        if (!cmdObj) {
          closeConsoleAutocomplete();
          return;
        }

        const argIdx = tokens.length - 2; // 0-based index of current argument being typed
        const currentArgQuery = tokens[tokens.length - 1] || '';
        const argDef = cmdObj.args[argIdx] || null;

        let argCandidates = [];
        if (argDef) {
          if (argDef.type === 'player' || argDef.type === 'player|coords') {
            srv.onlinePlayers.forEach((p) => argCandidates.push({ value: p.name, desc: `Online Player (${p.gamemode})` }));
            argCandidates.push({ value: '@a', desc: 'All players' }, { value: '@p', desc: 'Nearest player' }, { value: '@s', desc: 'Executor' });
            if (argDef.type === 'player|coords') {
              argCandidates.push({ value: '~ ~ ~', desc: 'Current relative coordinates' }, { value: '0 64 0', desc: 'World origin coordinates' });
            }
          } else if (argDef.type === 'enum' && argDef.values) {
            argCandidates = argDef.values.map((v) => ({ value: v, desc: `${argDef.name} option` }));
          } else if (argDef.type === 'coords') {
            argCandidates = [{ value: '~ ~ ~', desc: 'Relative coordinates' }];
          }
        }

        const qLower = currentArgQuery.toLowerCase();
        const filteredArgs = argCandidates.filter((c) => c.value.toLowerCase().includes(qLower));

        state.acOpen = true;
        state.acMode = 'arg';
        state.acActiveCmd = cmdObj;
        state.acArgIdx = argIdx;
        state.acSuggestions = filteredArgs;
        state.acSelectedIdx = Math.min(state.acSelectedIdx, Math.max(0, filteredArgs.length - 1));

        renderAutocompletePopup(currentArgQuery);
      }
    }

    function renderAutocompletePopup(query) {
      const popup = document.getElementById('console-autocomplete');
      if (!popup || !state.acOpen) return;

      let headerHtml = '';
      if (state.acMode === 'command') {
        headerHtml = `
          <div class="px-3 py-1.5 bg-[#12171e] border-b border-borderline flex items-center justify-between text-[11px] font-mono text-slate-400">
            <span>Minecraft Commands (${state.acSuggestions.length})</span>
            <span><kbd class="px-1 bg-canvas rounded">Tab</kbd> / <kbd class="px-1 bg-canvas rounded">Enter</kbd> to complete</span>
          </div>
        `;
      } else if (state.acActiveCmd) {
        const cmd = state.acActiveCmd;
        const sigParts = cmd.args.map((a, idx) => {
          const bracket = a.required ? `&lt;${a.name}: ${a.type}&gt;` : `[${a.name}: ${a.type}]`;
          const isCurrent = idx === state.acArgIdx;
          const isPast = idx < state.acArgIdx;
          return `<span class="px-1.5 py-0.5 rounded ${
            isCurrent
              ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 font-semibold'
              : isPast
                ? 'text-slate-500 line-through'
                : 'text-slate-300 bg-canvas/60'
          }">${bracket}</span>`;
        }).join(' ');

        headerHtml = `
          <div class="px-3 py-2 bg-[#12171e] border-b border-borderline space-y-1">
            <div class="flex items-center flex-wrap gap-1.5 font-mono text-xs">
              <span class="text-emerald-400 font-bold">/${escapeHtml(cmd.name)}</span>
              ${sigParts || '<span class="text-slate-500 italic">(no arguments)</span>'}
            </div>
            <p class="text-[11px] text-slate-400">${escapeHtml(cmd.desc)}</p>
          </div>
        `;
      }

      const listHtml = state.acSuggestions.length
        ? `<div class="overflow-y-auto divide-y divide-borderline/50">
            ${state.acSuggestions.slice(0, 8).map((item, idx) => {
              const selected = idx === state.acSelectedIdx;
              const prefix = state.acMode === 'command' ? '/' : '';
              return `
                <button
                  type="button"
                  onmousedown="event.preventDefault(); applyAutocompleteSuggestion(${idx})"
                  class="w-full px-3 py-2 text-left flex items-center justify-between gap-3 text-xs font-mono transition-colors ${
                    selected ? 'bg-emerald-500/15 text-white' : 'text-slate-300 hover:bg-slate-700/40'
                  }"
                >
                  <span class="truncate">${prefix}${highlightMatchGreen(item.value, query)}</span>
                  <span class="text-[11px] font-sans text-slate-400 truncate max-w-[55%]">${escapeHtml(item.desc)}</span>
                </button>
              `;
            }).join('')}
          </div>`
        : (state.acMode === 'arg'
            ? `<div class="px-3 py-2 text-[11px] text-slate-400 font-mono">Type a value for this parameter and press Enter to execute.</div>`
            : '');

      popup.innerHTML = headerHtml + listHtml;
      popup.classList.remove('hidden');
    }

    function applyAutocompleteSuggestion(idx) {
      const input = document.getElementById('console-input');
      const item = state.acSuggestions[idx];
      if (!input || !item) return;

      if (state.acMode === 'command') {
        const hasArgs = item.cmdObj && item.cmdObj.args.length > 0;
        input.value = '/' + item.value + (hasArgs ? ' ' : '');
        state.acSelectedIdx = 0;
        input.focus();
        if (hasArgs) {
          updateConsoleAutocomplete();
        } else {
          closeConsoleAutocomplete();
        }
      } else {
        const raw = input.value;
        const prefixSlash = raw.startsWith('/') ? '/' : '';
        const tokens = (prefixSlash ? raw.slice(1) : raw).split(' ');
        tokens[tokens.length - 1] = item.value;
        const nextArgExists = state.acActiveCmd && (state.acArgIdx + 1 < state.acActiveCmd.args.length);
        input.value = prefixSlash + tokens.join(' ') + (nextArgExists ? ' ' : '');
        state.acSelectedIdx = 0;
        input.focus();
        if (nextArgExists) {
          updateConsoleAutocomplete();
        } else {
          closeConsoleAutocomplete();
        }
      }
    }

    function closeConsoleAutocomplete() {
      state.acOpen = false;
      state.acSelectedIdx = 0;
      const popup = document.getElementById('console-autocomplete');
      if (popup) popup.classList.add('hidden');
    }

    function handleConsoleKeydown(e) {
      if (state.acOpen && state.acSuggestions.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.acSelectedIdx = (state.acSelectedIdx + 1) % Math.min(8, state.acSuggestions.length);
          updateConsoleAutocomplete();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          const len = Math.min(8, state.acSuggestions.length);
          state.acSelectedIdx = (state.acSelectedIdx - 1 + len) % len;
          updateConsoleAutocomplete();
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          applyAutocompleteSuggestion(state.acSelectedIdx);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeConsoleAutocomplete();
          return;
        }
      }

      // Command history when popup is closed
      const input = e.target;
      if (!state.acOpen && e.key === 'ArrowUp') {
        e.preventDefault();
        if (state.cmdHistoryIdx < state.cmdHistory.length - 1) {
          state.cmdHistoryIdx++;
          input.value = state.cmdHistory[state.cmdHistoryIdx];
        }
      } else if (!state.acOpen && e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.cmdHistoryIdx > 0) {
          state.cmdHistoryIdx--;
          input.value = state.cmdHistory[state.cmdHistoryIdx];
        } else {
          state.cmdHistoryIdx = -1;
          input.value = '';
        }
      }
    }

    function handleConsoleSubmit(e) {
      e.preventDefault();
      const input = document.getElementById('console-input');
      const val = input.value.trim();
      if (!val) return;
      closeConsoleAutocomplete();
      state.cmdHistory.unshift(val);
      if (state.cmdHistory.length > 50) state.cmdHistory.pop();
      state.cmdHistoryIdx = -1;
      ServerAPI.sendCommand(state.activeServerId, val);
      input.value = '';
    }

    function clearConsoleLogs() {
      const srv = ServerAPI.getServer(state.activeServerId);
      if (srv) { srv.logs = []; renderConsoleLogs(); showToast('Console cleared', 'info'); }
    }

    /* =======================================================================
       9. VIEW: STARTUP & BINARY CONFIGURATION TAB (NEW)
       ======================================================================= */
    function renderStartupView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      const s = srv.startup;
      const isJvm = srv.executionMode === 'jvm';

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
          <!-- Top Bar -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-base font-semibold text-white flex items-center gap-2">
                <i data-lucide="sliders" class="w-4 h-4 text-emerald-400"></i>
                Startup &amp; Runtime Binary
              </h2>
              <p class="text-xs text-slate-400">Configure JVM JAR execution or custom native Minecraft server binaries (Horizon, Pumpkin, Rust/C++).</p>
            </div>
            <div class="flex items-center gap-2">
              ${srv.startupDirty ? `<span class="px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="alert-triangle" class="w-3.5 h-3.5"></i>Restart Required</span>` : ''}
              <button onclick="saveStartupConfig()" class="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5">
                <i data-lucide="save" class="w-3.5 h-3.5"></i>Save Startup Config
              </button>
            </div>
          </div>

          <!-- Live Launch Command Preview -->
          <div class="bg-[#0a0d12] border border-emerald-500/30 rounded-xl p-4 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <i data-lucide="terminal-square" class="w-3.5 h-3.5"></i>Live Launch Command Preview
              </span>
              <button onclick="copyTextToClipboard(ServerAPI.buildLaunchCommand(ServerAPI.getServer('${srv.id}')), 'Copied launch command')" class="px-2 py-1 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] text-slate-300 inline-flex items-center gap-1">
                <i data-lucide="copy" class="w-3 h-3"></i>Copy
              </button>
            </div>
            <pre id="launch-cmd-preview" class="font-mono text-xs text-emerald-300 whitespace-pre-wrap break-all leading-relaxed">${escapeHtml(ServerAPI.buildLaunchCommand(srv))}</pre>
          </div>

          <!-- Execution Mode Switcher -->
          <div class="bg-panel border border-borderline rounded-xl p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 class="text-sm font-semibold text-white">Execution Mode</h3>
                <p class="text-xs text-slate-400">Switch between standard Java JAR servers and native compiled executables.</p>
              </div>
              <div class="inline-flex rounded-lg bg-canvas border border-borderline p-1 text-xs font-medium">
                <button onclick="setExecutionMode('jvm')" class="px-3 py-1.5 rounded-md transition-colors ${isJvm ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}">JVM / JAR Server</button>
                <button onclick="setExecutionMode('native')" class="px-3 py-1.5 rounded-md transition-colors ${!isJvm ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}">Custom / Native Binary</button>
              </div>
            </div>

            <!-- Binary & Paths -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-borderline">
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-xs font-medium text-slate-300">Binary / Executable Path</label>
                  <select onchange="if(this.value){ updateStartupField('binaryPath', this.value); renderStartupView(); }" class="bg-canvas border border-borderline rounded px-1.5 py-0.5 text-[11px] text-emerald-400 focus:outline-none">
                    <option value="">Quick Presets...</option>
                    <option value="/usr/lib/jvm/java-21/bin/java">Java 21 (OpenJDK)</option>
                    <option value="/usr/lib/jvm/java-17/bin/java">Java 17 (OpenJDK)</option>
                    <option value="./horizon-server">Horizon Native (./horizon-server)</option>
                    <option value="./bin/custom-mc-server">Custom Binary</option>
                  </select>
                </div>
                <input type="text" value="${escapeHtml(s.binaryPath)}" oninput="updateStartupField('binaryPath', this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500" />
              </div>

              ${isJvm ? `
                <div>
                  <label class="block text-xs font-medium text-slate-300 mb-1">Target Server JAR File</label>
                  <input type="text" value="${escapeHtml(s.jarFile)}" oninput="updateStartupField('jarFile', this.value)" placeholder="server.jar" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500" />
                </div>
              ` : `
                <div>
                  <label class="block text-xs font-medium text-slate-300 mb-1">Working Directory</label>
                  <input type="text" value="${escapeHtml(s.workDir)}" oninput="updateStartupField('workDir', this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500" />
                </div>
              `}

              ${isJvm ? `
                <div class="md:col-span-2">
                  <label class="block text-xs font-medium text-slate-300 mb-1">Working Directory</label>
                  <input type="text" value="${escapeHtml(s.workDir)}" oninput="updateStartupField('workDir', this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500" />
                </div>
              ` : ''}
            </div>
          </div>

          <!-- Memory & Flags -->
          <div class="bg-panel border border-borderline rounded-xl p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm font-semibold text-white">Memory &amp; Startup Arguments</h3>
              ${isJvm ? `
                <label class="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input type="checkbox" ${s.useJvmMemoryFlags ? 'checked' : ''} onchange="updateStartupField('useJvmMemoryFlags', this.checked); renderStartupView();" class="accent-emerald-500" />
                  <span>Pass -Xms / -Xmx JVM Flags</span>
                </label>
              ` : `<span class="text-xs text-slate-400 font-mono">Native binary mode — JVM heap flags disabled</span>`}
            </div>

            ${isJvm && s.useJvmMemoryFlags ? `
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div class="flex justify-between text-xs mb-1"><span class="text-slate-400">Min Memory (-Xms)</span><span class="font-mono text-emerald-400">${s.xmsMb} MB</span></div>
                  <input type="range" min="512" max="16384" step="512" value="${s.xmsMb}" oninput="updateStartupField('xmsMb', Number(this.value)); this.previousElementSibling.lastElementChild.textContent = this.value + ' MB';" class="w-full accent-emerald-500" />
                </div>
                <div>
                  <div class="flex justify-between text-xs mb-1"><span class="text-slate-400">Max Memory (-Xmx)</span><span class="font-mono text-sky-400">${s.xmxMb} MB</span></div>
                  <input type="range" min="1024" max="32768" step="512" value="${s.xmxMb}" oninput="updateStartupField('xmxMb', Number(this.value)); this.previousElementSibling.lastElementChild.textContent = this.value + ' MB';" class="w-full accent-sky-500" />
                </div>
              </div>
            ` : ''}

            <div>
              <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label class="text-xs font-medium text-slate-300">Additional Startup Flags / Arguments</label>
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button onclick="applyFlagPreset('aikar')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] text-slate-300">Aikar's Flags</button>
                  <button onclick="applyFlagPreset('zgc')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] text-slate-300">ZGC Gen</button>
                  <button onclick="applyFlagPreset('minimal')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] text-slate-300">Minimal</button>
                  <button onclick="applyFlagPreset('native')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] text-amber-300">Horizon Native</button>
                </div>
              </div>
              <textarea rows="3" oninput="updateStartupField('extraArgs', this.value)" class="w-full bg-canvas border border-borderline rounded-lg p-3 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500">${escapeHtml(s.extraArgs)}</textarea>
            </div>
          </div>

          <!-- Environment Variables & Watchdog -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <!-- Env Vars -->
            <div class="bg-panel border border-borderline rounded-xl p-4 space-y-3">
              <div class="flex items-center justify-between">
                <h3 class="text-sm font-semibold text-white">Environment Variables</h3>
                <button onclick="addEnvVar()" class="px-2 py-1 rounded bg-elevated hover:bg-slate-700 border border-borderline text-xs text-emerald-400 inline-flex items-center gap-1">
                  <i data-lucide="plus" class="w-3 h-3"></i>Add Row
                </button>
              </div>
              <div class="space-y-2">
                ${s.envVars.length ? s.envVars.map((ev, idx) => `
                  <div class="flex items-center gap-2">
                    <input type="text" value="${escapeHtml(ev.key)}" placeholder="KEY" oninput="updateEnvVar(${idx}, 'key', this.value)" class="w-2/5 bg-canvas border border-borderline rounded-md px-2.5 py-1.5 text-xs font-mono text-amber-300 focus:outline-none focus:border-emerald-500" />
                    <input type="text" value="${escapeHtml(ev.value)}" placeholder="VALUE" oninput="updateEnvVar(${idx}, 'value', this.value)" class="flex-1 bg-canvas border border-borderline rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500" />
                    <button onclick="removeEnvVar(${idx})" class="p-1.5 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                  </div>
                `).join('') : `<p class="text-xs text-slate-500 italic">No custom environment variables configured.</p>`}
              </div>
            </div>

            <!-- Crash & Stop Settings -->
            <div class="bg-panel border border-borderline rounded-xl p-4 space-y-3">
              <h3 class="text-sm font-semibold text-white">Watchdog &amp; Lifecycle</h3>
              <label class="flex items-center justify-between p-2.5 rounded-lg bg-canvas border border-borderline cursor-pointer">
                <div>
                  <p class="text-xs font-medium text-slate-200">Auto-Restart on Crash</p>
                  <p class="text-[11px] text-slate-400">Automatically reboot on non-zero exit code</p>
                </div>
                <input type="checkbox" ${s.autoRestart ? 'checked' : ''} onchange="updateStartupField('autoRestart', this.checked)" class="w-4 h-4 accent-emerald-500" />
              </label>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs text-slate-400 mb-1">Crash Loop Limit</label>
                  <input type="number" min="1" max="20" value="${s.crashLoopThreshold}" oninput="updateStartupField('crashLoopThreshold', Number(this.value))" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none" />
                </div>
                <div>
                  <label class="block text-xs text-slate-400 mb-1">Graceful Stop Cmd</label>
                  <input type="text" value="${escapeHtml(s.stopCommand)}" oninput="updateStartupField('stopCommand', this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none" />
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
    }

    function setExecutionMode(mode) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.executionMode = mode;
      srv.startup.useJvmMemoryFlags = mode === 'jvm';
      if (mode === 'native' && srv.startup.binaryPath.includes('java')) {
        srv.startup.binaryPath = './horizon-server';
        srv.startup.extraArgs = FLAG_PRESETS.native;
      } else if (mode === 'jvm' && !srv.startup.binaryPath.includes('java')) {
        srv.startup.binaryPath = '/usr/lib/jvm/java-21/bin/java';
        srv.startup.jarFile = srv.startup.jarFile || 'server.jar';
        srv.startup.extraArgs = FLAG_PRESETS.aikar;
      }
      srv.startupDirty = true;
      renderStartupView();
      renderSubnav();
    }

    function updateStartupField(key, val) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.startup[key] = val;
      if (key === 'xmxMb') srv.ramMax = Number((val / 1024).toFixed(1));
      srv.startupDirty = true;
      const pre = document.getElementById('launch-cmd-preview');
      if (pre) pre.textContent = ServerAPI.buildLaunchCommand(srv);
    }

    function applyFlagPreset(preset) {
      updateStartupField('extraArgs', FLAG_PRESETS[preset] || '');
      renderStartupView();
    }

    function addEnvVar() {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.startup.envVars.push({ key: '', value: '' });
      renderStartupView();
    }

    function updateEnvVar(idx, field, val) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.startup.envVars[idx][field] = val;
      srv.startupDirty = true;
      const pre = document.getElementById('launch-cmd-preview');
      if (pre) pre.textContent = ServerAPI.buildLaunchCommand(srv);
    }

    function removeEnvVar(idx) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.startup.envVars.splice(idx, 1);
      srv.startupDirty = true;
      renderStartupView();
    }

    function saveStartupConfig() {
      const srv = ServerAPI.getServer(state.activeServerId);
      showToast(`Saved startup config for ${srv.name}`, 'success');
      renderSubnav();
      renderStartupView();
    }

    /* =======================================================================
       10. VIEW: MODS / PLUGINS / MODULES MANAGER (NEW)
       ======================================================================= */
    function renderModsView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      const label = srv.executionMode === 'native' ? 'Native Modules' : (srv.loader === 'Paper' || srv.loader === 'Purpur') ? 'Plugins' : 'Mods';
      const q = state.modFilter.trim().toLowerCase();
      const list = srv.extensions.filter((e) => !q || e.name.toLowerCase().includes(q) || e.filename.toLowerCase().includes(q));

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-5xl mx-auto space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-base font-semibold text-white">${label} Manager</h2>
              <p class="text-xs text-slate-400">Toggle items to rename between <span class="font-mono">.jar</span> and <span class="font-mono">.jar.disabled</span> automatically.</p>
            </div>
            <div class="relative">
              <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
              <input type="text" value="${escapeHtml(state.modFilter)}" oninput="state.modFilter=this.value; renderModsView();" placeholder="Search ${label.toLowerCase()}..." class="bg-panel border border-borderline rounded-lg pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500 w-52" />
            </div>
          </div>

          <!-- Simulated Upload Dropzone -->
          <div
            onclick="simulateUploadExtension()"
            ondragover="event.preventDefault(); this.classList.add('border-emerald-500')"
            ondragleave="this.classList.remove('border-emerald-500')"
            ondrop="event.preventDefault(); this.classList.remove('border-emerald-500'); simulateUploadExtension();"
            class="border-2 border-dashed border-borderline hover:border-emerald-500/60 bg-panel/50 rounded-xl p-5 text-center cursor-pointer transition-colors"
          >
            <i data-lucide="upload-cloud" class="w-7 h-7 text-emerald-400 mx-auto mb-1.5"></i>
            <p class="text-xs font-medium text-slate-200">Drag &amp; drop ${srv.executionMode === 'native' ? '.so / .dll' : '.jar'} files here, or click to simulate upload</p>
            <p class="text-[11px] text-slate-500 mt-0.5">Files are synced directly with the Explorer folder</p>
          </div>

          <!-- Extensions List -->
          <div class="bg-panel border border-borderline rounded-xl divide-y divide-borderline">
            ${list.length ? list.map((ext) => `
              <div class="p-3.5 flex flex-wrap items-center justify-between gap-3 ${ext.enabled ? '' : 'opacity-60'}">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-9 h-9 rounded-lg bg-elevated border border-borderline flex items-center justify-center ${ext.enabled ? 'text-emerald-400' : 'text-slate-500'} shrink-0">
                    <i data-lucide="package" class="w-4 h-4"></i>
                  </div>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <p class="text-sm font-semibold text-white truncate">${escapeHtml(ext.name)}</p>
                      <span class="px-1.5 py-0.5 rounded bg-canvas border border-borderline text-[10px] font-mono text-sky-400">v${escapeHtml(ext.version)}</span>
                      <span class="px-1.5 py-0.5 rounded bg-canvas border border-borderline text-[10px] font-mono text-slate-400">${escapeHtml(ext.loader)}</span>
                    </div>
                    <p class="text-[11px] font-mono text-slate-400 truncate mt-0.5">${escapeHtml(ext.enabled ? ext.filename : ext.filename + '.disabled')} • ${ext.size}</p>
                  </div>
                </div>
                <div class="flex items-center gap-3">
                  <button onclick="ServerAPI.toggleExtension('${srv.id}', '${ext.id}'); renderModsView(); renderSubnav(); showToast('${escapeHtml(ext.name)} ${ext.enabled ? 'disabled' : 'enabled'}', 'info');" class="w-10 h-5 rounded-full relative transition-colors ${ext.enabled ? 'bg-emerald-500' : 'bg-slate-700'}" title="Enable / Disable">
                    <span class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${ext.enabled ? 'translate-x-5' : ''}"></span>
                  </button>
                  <button onclick="deleteExtension('${ext.id}')" class="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-400" title="Delete"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                </div>
              </div>
            `).join('') : `<div class="p-8 text-center text-xs text-slate-500">No ${label.toLowerCase()} installed.</div>`}
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
    }

    function simulateUploadExtension() {
      const srv = ServerAPI.getServer(state.activeServerId);
      const isNative = srv.executionMode === 'native';
      const id = 'ext-' + Date.now();
      const ext = isNative
        ? { id, name: 'horizon-anticheat', filename: 'horizon-anticheat.so', version: '0.1.5', loader: 'Horizon', size: '512 KB', enabled: true }
        : { id, name: 'Chunky', filename: 'Chunky-1.4.23.jar', version: '1.4.23', loader: srv.loader, size: '380 KB', enabled: true };
      srv.extensions.unshift(ext);
      srv.startupDirty = true;
      showToast(`Uploaded ${ext.filename}`, 'success');
      renderModsView();
      renderSubnav();
    }

    function deleteExtension(extId) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.extensions = srv.extensions.filter((e) => e.id !== extId);
      showToast('Removed extension', 'info');
      renderModsView();
    }

    /* =======================================================================
       11. VIEW: WORLDS & GAMERULES (NEW)
       ======================================================================= */
    function renderWorldsView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;

      const ruleMeta = {
        keepInventory: 'Keep inventory on death',
        mobGriefing: 'Allow mobs to break/pick up blocks',
        doDaylightCycle: 'Advance day/night cycle',
        doWeatherCycle: 'Allow weather changes',
        doFireTick: 'Allow fire to spread and extinguish',
        pvp: 'Enable player vs player combat',
        naturalRegeneration: 'Regenerate health from full hunger',
        announceAdvancements: 'Broadcast advancements in chat',
      };

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
          <!-- Dimensions -->
          <div>
            <h2 class="text-base font-semibold text-white mb-3 flex items-center gap-2"><i data-lucide="globe" class="w-4 h-4 text-emerald-400"></i>World Dimensions</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              ${srv.worlds.map((w) => `
                <div class="bg-panel border border-borderline rounded-xl p-4 flex flex-col justify-between gap-4">
                  <div>
                    <div class="flex items-center justify-between">
                      <h3 class="text-sm font-semibold text-white">${escapeHtml(w.name)}</h3>
                      <span class="text-xs font-mono text-slate-400">${w.size}</span>
                    </div>
                    <p class="text-[11px] font-mono text-slate-500 mt-1">/${escapeHtml(w.folder)} • ${w.chunks} loaded chunks</p>
                    <div class="mt-3 flex items-center justify-between bg-canvas border border-borderline rounded-lg px-2.5 py-1.5 text-xs font-mono">
                      <span class="text-slate-400 truncate">Seed: <span class="text-slate-200">${escapeHtml(w.seed)}</span></span>
                      <button onclick="copyTextToClipboard('${escapeHtml(w.seed)}', 'Copied world seed')" class="text-slate-400 hover:text-emerald-400 ml-2"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button>
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 pt-2 border-t border-borderline">
                    <button onclick="showToast('Backed up ${escapeHtml(w.name)}', 'success')" class="flex-1 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 text-xs text-slate-200 font-medium">Backup</button>
                    <button onclick="showToast('Trimmed unused chunks in ${escapeHtml(w.name)}', 'info')" class="flex-1 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 text-xs text-slate-200 font-medium">Trim</button>
                    <button onclick="confirmResetWorld('${w.id}', '${escapeHtml(w.name)}')" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300 font-medium">Reset</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Gamerules Grid -->
          <div>
            <h2 class="text-base font-semibold text-white mb-1 flex items-center gap-2"><i data-lucide="sliders-horizontal" class="w-4 h-4 text-sky-400"></i>Live Gamerules</h2>
            <p class="text-xs text-slate-400 mb-3">Toggling a rule immediately dispatches <span class="font-mono text-emerald-400">/gamerule</span> to the active console.</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              ${Object.entries(srv.gamerules).map(([rule, val]) => `
                <div class="bg-panel border border-borderline rounded-xl p-3.5 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <p class="text-xs font-mono font-semibold text-slate-200 truncate">${rule}</p>
                    <p class="text-[11px] text-slate-400 truncate mt-0.5">${ruleMeta[rule] || ''}</p>
                  </div>
                  <button onclick="toggleGamerule('${rule}')" class="w-10 h-5 rounded-full relative shrink-0 transition-colors ${val ? 'bg-emerald-500' : 'bg-slate-700'}">
                    <span class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${val ? 'translate-x-5' : ''}"></span>
                  </button>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
    }

    function toggleGamerule(rule) {
      const srv = ServerAPI.getServer(state.activeServerId);
      srv.gamerules[rule] = !srv.gamerules[rule];
      ServerAPI.sendCommand(srv.id, `gamerule ${rule} ${srv.gamerules[rule]}`);
      showToast(`/gamerule ${rule} ${srv.gamerules[rule]}`, 'success');
      renderWorldsView();
    }

    function confirmResetWorld(worldId, worldName) {
      openModal(`
        <div class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-rose-400 flex items-center gap-2"><i data-lucide="alert-triangle" class="w-4 h-4"></i>Reset ${escapeHtml(worldName)}?</h3>
          <p class="text-xs text-slate-400">This will wipe all region files in this dimension and regenerate it on next boot.</p>
          <div class="flex justify-end gap-2">
            <button onclick="closeModal()" class="px-3 py-1.5 rounded-lg bg-elevated text-xs text-slate-300">Cancel</button>
            <button onclick="closeModal(); showToast('${escapeHtml(worldName)} queued for reset', 'warn')" class="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs text-white font-medium">Reset Dimension</button>
          </div>
        </div>
      `);
    }

    /* =======================================================================
       12. VIEW: PERFORMANCE GRAPHS (Chart.js)
       ======================================================================= */
    function destroyCharts() {
      Object.values(state.charts).forEach((c) => { if (c && c.destroy) c.destroy(); });
      state.charts = {};
    }

    function renderPerformanceView() {
      destroyCharts();
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-white">Real-Time Performance Telemetry</h2>
              <p class="text-xs text-slate-400">${srv.executionMode === 'native' ? 'Native binary lean memory & sub-3ms tick profile' : 'JVM heap GC sawtooth & tick-rate telemetry'}</p>
            </div>
            <div class="flex items-center gap-2">
              <div class="inline-flex rounded-lg bg-panel border border-borderline p-0.5 text-xs font-mono">
                ${['1m', '5m', '15m'].map((tf) => `<button onclick="state.perfTimeframe='${tf}'; renderPerformanceView();" class="px-2.5 py-1 rounded-md ${state.perfTimeframe===tf?'bg-elevated text-emerald-400 font-semibold':'text-slate-400 hover:text-white'}">${tf}</button>`).join('')}
              </div>
              <button onclick="state.perfPaused=!state.perfPaused; renderPerformanceView();" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${state.perfPaused?'bg-amber-500/15 border-amber-500/40 text-amber-300':'bg-panel border-borderline text-slate-300'}">
                <i data-lucide="${state.perfPaused?'play':'pause'}" class="w-3.5 h-3.5"></i><span>${state.perfPaused?'Resume':'Pause'}</span>
              </button>
            </div>
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="bg-panel border border-borderline rounded-xl p-4"><div class="flex justify-between mb-2 text-xs"><span class="font-semibold text-slate-200">TPS &amp; MSPT</span><span id="chart-val-tps" class="font-mono text-emerald-400">${srv.tps.toFixed(1)} TPS / ${srv.mspt.toFixed(1)}ms</span></div><div class="h-56"><canvas id="chart-tps"></canvas></div></div>
            <div class="bg-panel border border-borderline rounded-xl p-4"><div class="flex justify-between mb-2 text-xs"><span class="font-semibold text-slate-200">CPU Usage (%)</span><span id="chart-val-cpu" class="font-mono text-amber-400">${srv.cpu.toFixed(1)}%</span></div><div class="h-56"><canvas id="chart-cpu"></canvas></div></div>
            <div class="bg-panel border border-borderline rounded-xl p-4"><div class="flex justify-between mb-2 text-xs"><span class="font-semibold text-slate-200">Memory (${srv.executionMode === 'native' ? 'Process RSS' : 'JVM Heap'})</span><span id="chart-val-ram" class="font-mono text-sky-400">${srv.ramUsed.toFixed(2)} / ${srv.ramMax} GB</span></div><div class="h-56"><canvas id="chart-ram"></canvas></div></div>
            <div class="bg-panel border border-borderline rounded-xl p-4"><div class="flex justify-between mb-2 text-xs"><span class="font-semibold text-slate-200">Players &amp; Loaded Chunks</span><span id="chart-val-chunks" class="font-mono text-violet-400">${srv.onlinePlayers.length} players</span></div><div class="h-56"><canvas id="chart-chunks"></canvas></div></div>
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
      initPerformanceCharts(srv);
    }

    function initPerformanceCharts(srv) {
      const m = srv.metrics;
      const n = state.perfTimeframe === '1m' ? 20 : state.perfTimeframe === '5m' ? 40 : 60;
      const labels = m.labels.slice(-n);
      const base = {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 11 }, boxWidth: 10 } } },
        scales: {
          x: { ticks: { color: '#64748b', maxTicksLimit: 6, font: { family: 'JetBrains Mono', size: 10 } }, grid: { color: '#1f2630' } },
          y: { ticks: { color: '#64748b', font: { family: 'JetBrains Mono', size: 10 } }, grid: { color: '#1f2630' } },
        },
      };

      state.charts.tps = new Chart(document.getElementById('chart-tps'), {
        type: 'line',
        data: { labels, datasets: [
          { label: 'TPS', data: m.tps.slice(-n), borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.12)', fill: true, tension: 0.3, pointRadius: 0, yAxisID: 'y' },
          { label: 'MSPT', data: m.mspt.slice(-n), borderColor: '#38bdf8', borderDash: [4, 3], tension: 0.3, pointRadius: 0, yAxisID: 'y1' },
        ]},
        options: { ...base, scales: { ...base.scales, y: { ...base.scales.y, min: 0, max: 21 }, y1: { position: 'right', min: 0, max: 55, grid: { drawOnChartArea: false }, ticks: { color: '#38bdf8', font: { family: 'JetBrains Mono', size: 10 } } } } },
      });
      state.charts.cpu = new Chart(document.getElementById('chart-cpu'), {
        type: 'line',
        data: { labels, datasets: [{ label: 'CPU %', data: m.cpu.slice(-n), borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.12)', fill: true, tension: 0.3, pointRadius: 0 }] },
        options: { ...base, scales: { ...base.scales, y: { ...base.scales.y, min: 0, max: 100 } } },
      });
      state.charts.ram = new Chart(document.getElementById('chart-ram'), {
        type: 'line',
        data: { labels, datasets: [{ label: 'Used GB', data: m.ram.slice(-n), borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,0.14)', fill: true, tension: 0.2, pointRadius: 0 }] },
        options: { ...base, scales: { ...base.scales, y: { ...base.scales.y, min: 0, max: srv.ramMax } } },
      });
      state.charts.chunks = new Chart(document.getElementById('chart-chunks'), {
        type: 'line',
        data: { labels, datasets: [
          { label: 'Chunks', data: m.chunks.slice(-n), borderColor: '#a78bfa', backgroundColor: 'rgba(167,139,250,0.12)', fill: true, tension: 0.3, pointRadius: 0, yAxisID: 'y' },
          { label: 'Players', data: m.players.slice(-n), borderColor: '#22c55e', tension: 0.1, pointRadius: 0, yAxisID: 'y1' },
        ]},
        options: { ...base, scales: { ...base.scales, y: { ...base.scales.y, min: 0 }, y1: { position: 'right', min: 0, max: srv.maxPlayers, grid: { drawOnChartArea: false }, ticks: { color: '#22c55e', font: { family: 'JetBrains Mono', size: 10 } } } } },
      });
    }

    function updatePerformanceChartsLive(srv) {
      if (state.perfPaused || !state.charts.tps) return;
      const m = srv.metrics;
      const n = state.perfTimeframe === '1m' ? 20 : state.perfTimeframe === '5m' ? 40 : 60;
      const labels = m.labels.slice(-n);

      state.charts.tps.data.labels = labels;
      state.charts.tps.data.datasets[0].data = m.tps.slice(-n);
      state.charts.tps.data.datasets[1].data = m.mspt.slice(-n);
      state.charts.tps.update('none');

      state.charts.cpu.data.labels = labels;
      state.charts.cpu.data.datasets[0].data = m.cpu.slice(-n);
      state.charts.cpu.update('none');

      state.charts.ram.data.labels = labels;
      state.charts.ram.data.datasets[0].data = m.ram.slice(-n);
      state.charts.ram.update('none');

      state.charts.chunks.data.labels = labels;
      state.charts.chunks.data.datasets[0].data = m.chunks.slice(-n);
      state.charts.chunks.data.datasets[1].data = m.players.slice(-n);
      state.charts.chunks.update('none');

      const tEl = document.getElementById('chart-val-tps');
      const cEl = document.getElementById('chart-val-cpu');
      const rEl = document.getElementById('chart-val-ram');
      if (tEl) tEl.textContent = `${srv.tps.toFixed(1)} TPS / ${srv.mspt.toFixed(1)}ms`;
      if (cEl) cEl.textContent = `${srv.cpu.toFixed(1)}%`;
      if (rEl) rEl.textContent = `${srv.ramUsed.toFixed(2)} / ${srv.ramMax} GB`;
    }

    /* =======================================================================
       13. VIEW: VS CODE FILE EXPLORER & IN-PAGE EDITOR
       ======================================================================= */
    function renderFilesView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      const srvTabs = state.openTabs.filter((t) => t.serverId === srv.id);
      const activeTabObj = srvTabs.find((t) => t.path === state.activeFilePath) || null;

      main.innerHTML = `
        <div class="h-full flex flex-col md:flex-row overflow-hidden">
          <aside class="w-full md:w-64 lg:w-72 shrink-0 bg-panel border-b md:border-b-0 md:border-r border-borderline flex flex-col max-h-60 md:max-h-full">
            <div class="px-3 py-2 border-b border-borderline flex items-center justify-between bg-[#12171e]">
              <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Explorer</span>
              <div class="flex items-center gap-1">
                <button onclick="promptCreateNode('', 'file')" title="New File" class="p-1 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="file-plus" class="w-3.5 h-3.5"></i></button>
                <button onclick="promptCreateNode('', 'folder')" title="New Folder" class="p-1 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="folder-plus" class="w-3.5 h-3.5"></i></button>
                <button onclick="state.expandedFolders.clear(); renderFileTree();" title="Collapse All" class="p-1 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="chevrons-down-up" class="w-3.5 h-3.5"></i></button>
              </div>
            </div>
            <div class="p-2 border-b border-borderline">
              <div class="relative">
                <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
                <input type="text" value="${escapeHtml(state.fileFilter)}" oninput="state.fileFilter=this.value; renderFileTree();" placeholder="Filter files..." class="w-full bg-canvas border border-borderline rounded-md pl-8 pr-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/60" />
              </div>
            </div>
            <div id="file-tree-container" class="flex-1 overflow-y-auto py-1.5 select-none text-xs"></div>
          </aside>

          <section class="flex-1 flex flex-col min-w-0 min-h-0 bg-canvas">
            <div class="h-9 shrink-0 bg-[#12171e] border-b border-borderline flex items-center overflow-x-auto">
              ${srvTabs.length ? srvTabs.map((t) => {
                const isAct = t.path === state.activeFilePath;
                const name = t.path.split('/').pop();
                return `
                  <div onclick="state.activeFilePath='${escapeHtml(t.path)}'; renderFilesView();" class="group h-full px-3 flex items-center gap-2 border-r border-borderline cursor-pointer text-xs font-mono whitespace-nowrap ${isAct ? 'bg-canvas text-white border-t-2 border-t-emerald-400' : 'text-slate-400 hover:bg-elevated/50'}">
                    <i data-lucide="${getFileIcon(name)}" class="w-3.5 h-3.5 ${getFileIconColor(name)}"></i>
                    <span>${escapeHtml(name)}</span>
                    ${t.dirty ? '<span class="w-2 h-2 rounded-full bg-amber-400"></span>' : ''}
                    <button onclick="event.stopPropagation(); closeFileTab('${escapeHtml(t.path)}')" class="p-0.5 rounded hover:bg-elevated text-slate-500 hover:text-white"><i data-lucide="x" class="w-3 h-3"></i></button>
                  </div>
                `;
              }).join('') : `<span class="px-3 text-xs text-slate-500 font-mono">No open files</span>`}
            </div>
            <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
              ${activeTabObj ? renderEditorPaneHtml(activeTabObj) : `
                <div class="flex-1 flex flex-col items-center justify-center text-slate-500 p-6 text-center">
                  <i data-lucide="file-code-2" class="w-12 h-12 mb-3 text-slate-700"></i>
                  <p class="text-sm text-slate-300">Select a file from Explorer</p>
                  <p class="text-xs mt-1">Open <button onclick="openFileInEditor('server.properties')" class="text-emerald-400 hover:underline font-mono">server.properties</button> for Raw &amp; Visual Config editing.</p>
                </div>
              `}
            </div>
          </section>
        </div>
      `;
      renderFileTree();
      lucide.createIcons({ nodes: [main] });
      if (activeTabObj && !activeTabObj.visualMode) updateEditorLineNumbers();
    }

    function getFileIcon(n) {
      if (n.endsWith('.json')) return 'braces';
      if (n.endsWith('.yml') || n.endsWith('.toml')) return 'file-sliders';
      if (n.endsWith('.properties')) return 'settings-2';
      if (n.endsWith('.jar') || n.endsWith('.so') || n.endsWith('.disabled')) return 'package';
      return 'file-text';
    }
    function getFileIconColor(n) {
      if (n.endsWith('.json')) return 'text-amber-400';
      if (n.endsWith('.yml') || n.endsWith('.toml')) return 'text-sky-400';
      if (n.endsWith('.properties')) return 'text-emerald-400';
      if (n.endsWith('.jar') || n.endsWith('.so')) return 'text-rose-400';
      return 'text-slate-400';
    }

    function renderFileTree() {
      const container = document.getElementById('file-tree-container');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!container || !srv) return;
      const filter = state.fileFilter.trim().toLowerCase();

      function build(nodes, parent = '', depth = 0) {
        return nodes.map((node) => {
          const full = parent ? `${parent}/${node.name}` : node.name;
          const isFolder = node.type === 'folder';
          if (filter && !isFolder && !node.name.toLowerCase().includes(filter)) return '';
          const exp = filter ? true : state.expandedFolders.has(full);
          const act = !isFolder && state.activeFilePath === full;
          const childrenHtml = isFolder && exp && node.children ? build(node.children, full, depth + 1) : '';
          if (filter && isFolder && !childrenHtml && !node.name.toLowerCase().includes(filter)) return '';
          return `
            <div>
              <div onclick="${isFolder ? `toggleFolder('${escapeHtml(full)}')` : `openFileInEditor('${escapeHtml(full)}')`}" oncontextmenu="openFileContextMenu(event, '${escapeHtml(full)}', '${node.type}')" style="padding-left:${10 + depth * 14}px" class="group flex items-center justify-between pr-2 py-1 cursor-pointer ${act ? 'bg-emerald-500/15 text-emerald-300 font-medium' : 'text-slate-300 hover:bg-elevated/70'}">
                <div class="flex items-center gap-1.5 min-w-0">
                  ${isFolder
                    ? `<i data-lucide="${exp ? 'chevron-down' : 'chevron-right'}" class="w-3.5 h-3.5 text-slate-500 shrink-0"></i><i data-lucide="${exp ? 'folder-open' : 'folder'}" class="w-3.5 h-3.5 text-sky-400 shrink-0"></i>`
                    : `<span class="w-3.5 shrink-0"></span><i data-lucide="${getFileIcon(node.name)}" class="w-3.5 h-3.5 ${getFileIconColor(node.name)} shrink-0"></i>`
                  }
                  <span class="truncate font-mono text-[12px]">${escapeHtml(node.name)}</span>
                </div>
                <button onclick="event.stopPropagation(); openFileContextMenu(event, '${escapeHtml(full)}', '${node.type}')" class="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-slate-700 text-slate-400 hover:text-white"><i data-lucide="more-horizontal" class="w-3.5 h-3.5"></i></button>
              </div>
              ${childrenHtml}
            </div>
          `;
        }).join('');
      }
      container.innerHTML = build(srv.files) || `<div class="p-4 text-center text-slate-500">No matching files</div>`;
      lucide.createIcons({ nodes: [container] });
    }

    function toggleFolder(p) {
      if (state.expandedFolders.has(p)) state.expandedFolders.delete(p); else state.expandedFolders.add(p);
      renderFileTree();
    }

    function openFileInEditor(path) {
      const srvId = state.activeServerId;
      const ex = state.openTabs.find((t) => t.serverId === srvId && t.path === path);
      if (ex) { state.activeFilePath = path; renderFilesView(); return; }
      const node = ServerAPI.readFile(srvId, path);
      if (!node || node.type !== 'file') return;
      state.openTabs.push({ serverId: srvId, path, content: node.content || '', originalContent: node.content || '', dirty: false, binary: !!node.binary, visualMode: false });
      state.activeFilePath = path;
      renderFilesView();
    }

    function closeFileTab(path) {
      const idx = state.openTabs.findIndex((t) => t.serverId === state.activeServerId && t.path === path);
      if (idx !== -1) state.openTabs.splice(idx, 1);
      if (state.activeFilePath === path) {
        const rem = state.openTabs.filter((t) => t.serverId === state.activeServerId);
        state.activeFilePath = rem.length ? rem[rem.length - 1].path : null;
      }
      renderFilesView();
    }

    function renderEditorPaneHtml(tab) {
      const isProps = tab.path.endsWith('server.properties');
      return `
        <div class="px-3.5 py-2 border-b border-borderline bg-panel/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span class="text-xs font-mono text-slate-300">${escapeHtml(tab.path)}</span>
          <div class="flex items-center gap-2">
            ${isProps ? `
              <div class="inline-flex rounded-md bg-canvas border border-borderline p-0.5 text-[11px]">
                <button onclick="togglePropsVisualMode(false)" class="px-2 py-0.5 rounded ${!tab.visualMode ? 'bg-elevated text-emerald-400' : 'text-slate-400'}">Raw</button>
                <button onclick="togglePropsVisualMode(true)" class="px-2 py-0.5 rounded ${tab.visualMode ? 'bg-elevated text-emerald-400' : 'text-slate-400'}">Visual</button>
              </div>
            ` : ''}
            <button onclick="saveActiveFile()" ${tab.binary ? 'disabled' : ''} class="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1"><i data-lucide="save" class="w-3.5 h-3.5"></i>Save</button>
          </div>
        </div>
        ${tab.visualMode && isProps ? renderVisualPropertiesForm(tab) : `
          <div class="flex-1 min-h-0 flex overflow-hidden bg-[#0a0d12]">
            <div id="editor-gutter" class="editor-gutter w-12 shrink-0 bg-[#0d1117] border-r border-borderline py-3 pr-2.5 text-right font-mono text-xs text-slate-600 overflow-hidden">1</div>
            <textarea id="code-editor-textarea" spellcheck="false" ${tab.binary ? 'readonly' : ''} oninput="handleEditorInput(this.value)" onscroll="document.getElementById('editor-gutter').scrollTop=this.scrollTop" class="editor-textarea flex-1 bg-transparent text-slate-200 font-mono text-xs sm:text-[13px] p-3 focus:outline-none resize-none">${escapeHtml(tab.content)}</textarea>
          </div>
        `}
      `;
    }

    function updateEditorLineNumbers() {
      const ta = document.getElementById('code-editor-textarea');
      const g = document.getElementById('editor-gutter');
      if (!ta || !g) return;
      const lines = ta.value.split('\n').length;
      g.innerHTML = Array.from({ length: lines }, (_, i) => i + 1).join('<br>');
    }

    function handleEditorInput(val) {
      const tab = state.openTabs.find((t) => t.serverId === state.activeServerId && t.path === state.activeFilePath);
      if (!tab) return;
      tab.content = val;
      tab.dirty = tab.content !== tab.originalContent;
      updateEditorLineNumbers();
    }

    function saveActiveFile() {
      const tab = state.openTabs.find((t) => t.serverId === state.activeServerId && t.path === state.activeFilePath);
      if (!tab || tab.binary) return;
      ServerAPI.saveFile(state.activeServerId, tab.path, tab.content);
      tab.originalContent = tab.content;
      tab.dirty = false;
      showToast(`Saved ${tab.path}`, 'success');
      renderFilesView();
    }

    function togglePropsVisualMode(v) {
      const tab = state.openTabs.find((t) => t.serverId === state.activeServerId && t.path === state.activeFilePath);
      if (tab) { tab.visualMode = v; renderFilesView(); }
    }

    function renderVisualPropertiesForm(tab) {
      const map = {};
      tab.content.split('\n').forEach((l) => {
        const i = l.indexOf('=');
        if (i > 0 && !l.trim().startsWith('#')) map[l.slice(0, i).trim()] = l.slice(i + 1).trim();
      });
      const upd = (k, v) => {
        const lines = tab.content.split('\n');
        let hit = false;
        tab.content = lines.map((l) => l.trim().startsWith(k + '=') ? (hit = true, `${k}=${v}`) : l).join('\n') + (hit ? '' : `\n${k}=${v}`);
        tab.dirty = true;
      };
      window._updProp = upd;
      return `
        <div class="flex-1 overflow-y-auto p-5 max-w-3xl grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div class="sm:col-span-2"><label class="text-xs text-slate-400">MOTD</label><input type="text" value="${escapeHtml(map['motd']||'')}" oninput="_updProp('motd', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" /></div>
          <div><label class="text-xs text-slate-400">Max Players</label><input type="number" value="${escapeHtml(map['max-players']||'20')}" oninput="_updProp('max-players', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" /></div>
          <div><label class="text-xs text-slate-400">View Distance</label><input type="number" value="${escapeHtml(map['view-distance']||'12')}" oninput="_updProp('view-distance', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" /></div>
        </div>
      `;
    }

    function openFileContextMenu(e, path, type) {
      e.preventDefault(); e.stopPropagation();
      const menu = document.getElementById('file-context-menu');
      const isFolder = type === 'folder';
      const parentDir = isFolder ? path : (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
      menu.innerHTML = `
        <button onclick="closeContextMenu(); promptCreateNode('${escapeHtml(parentDir)}', 'file')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="file-plus" class="w-3.5 h-3.5 text-slate-400"></i>New File</button>
        <button onclick="closeContextMenu(); promptCreateNode('${escapeHtml(parentDir)}', 'folder')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="folder-plus" class="w-3.5 h-3.5 text-slate-400"></i>New Folder</button>
        <div class="my-1 border-t border-borderline"></div>
        <button onclick="closeContextMenu(); promptRenameNode('${escapeHtml(path)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="pencil" class="w-3.5 h-3.5 text-slate-400"></i>Rename</button>
        <button onclick="closeContextMenu(); if(ServerAPI.duplicateNode(state.activeServerId, '${escapeHtml(path)}')){renderFileTree(); showToast('Duplicated','success');}" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="copy" class="w-3.5 h-3.5 text-slate-400"></i>Duplicate</button>
        <div class="my-1 border-t border-borderline"></div>
        <button onclick="closeContextMenu(); confirmDeleteNode('${escapeHtml(path)}')" class="w-full px-3 py-1.5 text-left hover:bg-rose-500/20 text-rose-400 flex items-center gap-2 text-xs"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i>Delete</button>
      `;
      menu.classList.remove('hidden');
      menu.style.left = Math.min(e.clientX, window.innerWidth - 205) + 'px';
      menu.style.top = Math.min(e.clientY, window.innerHeight - 200) + 'px';
      lucide.createIcons({ nodes: [menu] });
    }
    function closeContextMenu() { document.getElementById('file-context-menu').classList.add('hidden'); }
    document.addEventListener('click', closeContextMenu);

    /* =======================================================================
       14. VIEW: PLAYERS & BACKUPS
       ======================================================================= */
    function renderPlayersView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      const tabs = [
        { id: 'online', label: `Online (${srv.onlinePlayers.length})` },
        { id: 'whitelist', label: `Whitelist (${srv.whitelist.length})` },
        { id: 'ops', label: `Operators (${srv.ops.length})` },
        { id: 'banned', label: `Banned (${srv.banned.length})` },
      ];

      let body = '';
      if (state.playerSubTab === 'online') {
        body = srv.onlinePlayers.length
          ? `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">${srv.onlinePlayers.map((p) => `
              <div class="bg-panel border border-borderline rounded-xl p-4 flex flex-col gap-3">
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-lg flex items-center justify-center font-mono font-bold text-sm text-canvas" style="background:${p.color}">${escapeHtml(p.name.slice(0,2).toUpperCase())}</div>
                    <div><p class="text-sm font-semibold text-white">${escapeHtml(p.name)}</p><p class="text-[11px] font-mono text-emerald-400">${p.ping} ms</p></div>
                  </div>
                  <select onchange="ServerAPI.sendCommand('${srv.id}', 'gamemode '+this.value+' ${escapeHtml(p.name)}'); showToast('Updated gamemode','info');" class="bg-canvas border border-borderline rounded-md px-2 py-1 text-xs text-slate-300">
                    ${['survival','creative','adventure','spectator'].map((g)=>`<option ${p.gamemode===g?'selected':''}>${g}</option>`).join('')}
                  </select>
                </div>
                <div class="flex items-center gap-1.5 pt-2 border-t border-borderline">
                  <button onclick="ServerAPI.sendCommand('${srv.id}', 'tp ${escapeHtml(p.name)} 0 64 0'); showToast('Teleported ${escapeHtml(p.name)} to spawn','info');" class="flex-1 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 text-xs text-slate-200">TP Spawn</button>
                  <button onclick="ServerAPI.sendCommand('${srv.id}', 'op ${escapeHtml(p.name)}'); showToast('Opped ${escapeHtml(p.name)}','success');" class="flex-1 py-1.5 rounded-lg bg-amber-500/15 text-xs text-amber-300">OP</button>
                  <button onclick="ServerAPI.sendCommand('${srv.id}', 'kick ${escapeHtml(p.name)}'); renderPlayersView();" class="flex-1 py-1.5 rounded-lg bg-rose-500/15 text-xs text-rose-300">Kick</button>
                </div>
              </div>`).join('')}</div>`
          : `<div class="bg-panel border border-borderline rounded-xl p-8 text-center text-xs text-slate-500">No players online.</div>`;
      } else {
        const list = srv[state.playerSubTab] || [];
        body = `
          <div class="bg-panel border border-borderline rounded-xl overflow-hidden">
            <form onsubmit="addPlayerToList(event, '${state.playerSubTab}')" class="p-3 border-b border-borderline flex gap-2 bg-[#12171e]">
              <input id="add-player-input" required placeholder="Minecraft username..." class="flex-1 bg-canvas border border-borderline rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500" />
              <button class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium">Add</button>
            </form>
            <div class="divide-y divide-borderline">
              ${list.length ? list.map((it, i) => `<div class="px-4 py-3 flex justify-between items-center text-xs font-mono"><span>${escapeHtml(it.name)}</span><button onclick="srv=ServerAPI.getServer('${srv.id}'); srv['${state.playerSubTab}'].splice(${i},1); renderPlayersView();" class="text-rose-400 hover:underline">Remove</button></div>`).join('') : `<div class="p-6 text-center text-xs text-slate-500">Empty list.</div>`}
            </div>
          </div>`;
      }

      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
          <div class="flex items-center gap-1.5 border-b border-borderline pb-3 overflow-x-auto">
            ${tabs.map((t) => `<button onclick="state.playerSubTab='${t.id}'; renderPlayersView();" class="px-3 py-1.5 rounded-lg text-xs font-medium ${state.playerSubTab===t.id?'bg-elevated text-emerald-400 border border-borderline':'text-slate-400 hover:text-white'}">${t.label}</button>`).join('')}
          </div>
          ${body}
        </div>
      `;
    }

    function addPlayerToList(e, k) {
      e.preventDefault();
      const v = document.getElementById('add-player-input').value.trim();
      if (!v) return;
      ServerAPI.getServer(state.activeServerId)[k].push({ name: v });
      showToast(`Added ${v} to ${k}`, 'success');
      renderPlayersView();
    }

    function renderBackupsView() {
      const main = document.getElementById('main-content');
      const srv = ServerAPI.getServer(state.activeServerId);
      if (!srv) return;
      main.innerHTML = `
        <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div class="lg:col-span-2 space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-semibold text-white">World Backups</h2>
              <button onclick="triggerBackupNow()" ${state.backupInProgress?'disabled':''} class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5"><i data-lucide="archive" class="w-3.5 h-3.5"></i>${state.backupInProgress?`Backing up (${state.backupProgress}%)`:'Create Backup Now'}</button>
            </div>
            ${state.backupInProgress ? `<div class="h-1.5 bg-panel rounded-full overflow-hidden"><div class="h-full bg-emerald-500 transition-all" style="width:${state.backupProgress}%"></div></div>` : ''}
            <div class="bg-panel border border-borderline rounded-xl divide-y divide-borderline">
              ${srv.backups.map((b) => `
                <div class="p-3.5 flex items-center justify-between gap-3">
                  <div class="min-w-0"><p class="text-xs font-mono text-slate-200 truncate">${escapeHtml(b.name)}</p><p class="text-[11px] text-slate-400">${b.size} • ${b.timestamp}</p></div>
                  <div class="flex gap-1.5">
                    <button onclick="showToast('Restoring ${escapeHtml(b.name)}...','warn')" class="px-2.5 py-1 rounded bg-elevated text-xs text-slate-200">Restore</button>
                    <button onclick="ServerAPI.getServer('${srv.id}').backups=ServerAPI.getServer('${srv.id}').backups.filter(x=>x.id!=='${b.id}'); renderBackupsView();" class="p-1.5 rounded bg-rose-500/10 text-rose-400"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                  </div>
                </div>`).join('')}
            </div>
          </div>
          <div class="space-y-3">
            <h2 class="text-sm font-semibold text-white">Scheduled Tasks</h2>
            <div class="bg-panel border border-borderline rounded-xl divide-y divide-borderline">
              ${srv.schedules.map((sch) => `
                <div class="p-3.5 flex items-center justify-between gap-3">
                  <div><p class="text-xs font-semibold text-slate-200">${escapeHtml(sch.name)}</p><p class="text-[11px] font-mono text-slate-400">${escapeHtml(sch.cron)}</p></div>
                  <button onclick="sch=ServerAPI.getServer('${srv.id}').schedules.find(x=>x.id==='${sch.id}'); sch.enabled=!sch.enabled; renderBackupsView();" class="w-10 h-5 rounded-full relative ${sch.enabled?'bg-emerald-500':'bg-slate-700'}"><span class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${sch.enabled?'translate-x-5':''}"></span></button>
                </div>`).join('')}
            </div>
          </div>
        </div>
      `;
      lucide.createIcons({ nodes: [main] });
    }

    function triggerBackupNow() {
      if (state.backupInProgress) return;
      const srv = ServerAPI.getServer(state.activeServerId);
      state.backupInProgress = true; state.backupProgress = 15;
      renderBackupsView();
      const iv = setInterval(() => {
        state.backupProgress += 28;
        if (state.backupProgress >= 100) {
          clearInterval(iv); state.backupInProgress = false; state.backupProgress = 0;
          srv.backups.unshift({ id: 'bk-' + Date.now(), name: `world-manual-${new Date().toISOString().slice(0,10)}.tar.gz`, size: '1.45 GB', timestamp: 'Just now' });
          showToast('Backup completed', 'success');
        }
        if (state.activeTab === 'backups') renderBackupsView();
      }, 300);
    }

    /* =======================================================================
       15. GLOBAL COMMAND PALETTE (Ctrl+K / Cmd+K) & MODALS
       ======================================================================= */
    function openCommandPalette() {
      state.paletteOpen = true;
      state.paletteIdx = 0;
      document.getElementById('palette-overlay').classList.remove('hidden');
      const inp = document.getElementById('palette-input');
      inp.value = '';
      inp.focus();
      renderCommandPaletteResults();
    }

    function closeCommandPalette() {
      state.paletteOpen = false;
      document.getElementById('palette-overlay').classList.add('hidden');
    }

    function renderCommandPaletteResults() {
      const q = document.getElementById('palette-input').value.trim().toLowerCase();
      const items = [
        { label: 'All Servers Overview', group: 'Navigation', icon: 'layout-grid', run: () => selectOverview() },
        ...ServerAPI.getServers().map((s) => ({ label: `Switch to ${s.name} (${s.loader})`, group: 'Servers', icon: 'server', run: () => selectServer(s.id, 'console') })),
        { label: 'Open Startup & Binary Config', group: 'Tabs', icon: 'sliders', run: () => { if(state.activeServerId) selectTab('startup'); } },
        { label: 'Open VS Code File Explorer', group: 'Tabs', icon: 'folder-code', run: () => { if(state.activeServerId) selectTab('files'); } },
        { label: 'Open Performance Graphs', group: 'Tabs', icon: 'activity', run: () => { if(state.activeServerId) selectTab('performance'); } },
        { label: 'Create New Minecraft Server', group: 'Actions', icon: 'plus-circle', run: () => openNewServerModal() },
      ].filter((it) => !q || it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q));

      state.paletteItems = items;
      state.paletteIdx = Math.min(state.paletteIdx, Math.max(0, items.length - 1));
      const box = document.getElementById('palette-results');
      box.innerHTML = items.length ? items.map((it, idx) => `
        <button onclick="executePaletteItem(${idx})" class="w-full px-4 py-2 text-left flex items-center justify-between text-xs ${idx === state.paletteIdx ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-300 hover:bg-elevated'}">
          <span class="flex items-center gap-2.5"><i data-lucide="${it.icon}" class="w-3.5 h-3.5"></i>${highlightMatchGreen(it.label, q)}</span>
          <span class="text-[10px] font-mono text-slate-500">${it.group}</span>
        </button>
      `).join('') : `<div class="p-4 text-center text-xs text-slate-500">No matching commands.</div>`;
      lucide.createIcons({ nodes: [box] });
    }

    function executePaletteItem(idx) {
      const it = state.paletteItems[idx];
      closeCommandPalette();
      if (it && it.run) it.run();
    }

    function handlePaletteKeydown(e) {
      if (e.key === 'Escape') { closeCommandPalette(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); state.paletteIdx = (state.paletteIdx + 1) % Math.max(1, state.paletteItems.length); renderCommandPaletteResults(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); state.paletteIdx = (state.paletteIdx - 1 + state.paletteItems.length) % Math.max(1, state.paletteItems.length); renderCommandPaletteResults(); }
      if (e.key === 'Enter') { e.preventDefault(); executePaletteItem(state.paletteIdx); }
    }

    function openModal(html) {
      document.getElementById('modal-box').innerHTML = html;
      document.getElementById('modal-overlay').classList.remove('hidden');
      lucide.createIcons({ nodes: [document.getElementById('modal-box')] });
    }
    function closeModal() { document.getElementById('modal-overlay').classList.add('hidden'); }

    function openNewServerModal() {
      const nextPort = 25565 + ServerAPI.getServers().length;
      openModal(`
        <div class="px-5 py-3.5 border-b border-borderline flex items-center justify-between bg-[#12171e]">
          <h3 class="text-sm font-semibold text-white flex items-center gap-2"><i data-lucide="plus-circle" class="w-4 h-4 text-emerald-400"></i>Create Minecraft Server</h3>
          <button onclick="closeModal()" class="text-slate-400 hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
        </div>
        <form onsubmit="submitNewServer(event)" class="p-5 space-y-4 text-sm">
          <div><label class="block text-xs text-slate-300 mb-1">Server Name</label><input id="ns-name" required placeholder="e.g. Horizon Dev" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500" /></div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-slate-300 mb-1">Runtime Mode</label>
              <select id="ns-mode" onchange="document.getElementById('ns-binary-wrap').classList.toggle('hidden', this.value!=='native')" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white">
                <option value="jvm">JVM / JAR Loader</option>
                <option value="native">Custom Native Binary</option>
              </select>
            </div>
            <div>
              <label class="block text-xs text-slate-300 mb-1">Loader / Engine</label>
              <select id="ns-loader" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white">
                <option>Fabric</option><option>Paper</option><option>NeoForge</option><option>Vanilla</option><option>Horizon (Native)</option>
              </select>
            </div>
          </div>
          <div id="ns-binary-wrap" class="hidden">
            <label class="block text-xs text-slate-300 mb-1">Custom Binary Path</label>
            <input id="ns-binary" value="./horizon-server" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-xs text-white" />
          </div>
          <div class="grid grid-cols-3 gap-3">
            <div><label class="block text-xs text-slate-300 mb-1">Version</label><input id="ns-version" value="1.21.4" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-xs text-white" /></div>
            <div><label class="block text-xs text-slate-300 mb-1">Port</label><input id="ns-port" type="number" value="${nextPort}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-xs text-white" /></div>
            <div><label class="block text-xs text-slate-300 mb-1">Max RAM (GB)</label><input id="ns-ram" type="number" value="4" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-xs text-white" /></div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" onclick="closeModal()" class="px-3.5 py-2 rounded-lg bg-elevated text-slate-300 text-xs">Cancel</button>
            <button type="submit" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium">Create Instance</button>
          </div>
        </form>
      `);
    }

    function submitNewServer(e) {
      e.preventDefault();
      const srv = ServerAPI.createServer({
        name: document.getElementById('ns-name').value,
        executionMode: document.getElementById('ns-mode').value,
        loader: document.getElementById('ns-loader').value,
        binaryPath: document.getElementById('ns-binary').value,
        version: document.getElementById('ns-version').value,
        port: document.getElementById('ns-port').value,
        ramMax: document.getElementById('ns-ram').value,
      });
      closeModal();
      showToast(`Created ${srv.name}`, 'success');
      selectServer(srv.id, 'startup');
    }

    function promptCreateNode(parentPath, type) {
      openModal(`
        <form onsubmit="event.preventDefault(); const n=document.getElementById('pn').value.trim(); if(ServerAPI.createFileOrFolder(state.activeServerId,'${escapeHtml(parentPath)}',n,'${type}')){closeModal(); renderFileTree(); if('${type}'==='file') openFileInEditor('${escapeHtml(parentPath)}'?'${escapeHtml(parentPath)}/'+n:n);}" class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-white">New ${type}</h3>
          <input id="pn" required autofocus placeholder="name" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-sm font-mono text-white" />
          <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs">Cancel</button><button class="px-3.5 py-1.5 rounded bg-emerald-600 text-xs text-white">Create</button></div>
        </form>
      `);
    }

    function promptRenameNode(path) {
      openModal(`
        <form onsubmit="event.preventDefault(); if(ServerAPI.renameNode(state.activeServerId,'${escapeHtml(path)}',document.getElementById('rn').value)){closeModal(); renderFilesView();}" class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-white">Rename</h3>
          <input id="rn" required autofocus value="${escapeHtml(path.split('/').pop())}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-sm font-mono text-white" />
          <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs">Cancel</button><button class="px-3.5 py-1.5 rounded bg-emerald-600 text-xs text-white">Rename</button></div>
        </form>
      `);
    }

    function confirmDeleteNode(path) {
      openModal(`
        <div class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-white">Delete "${escapeHtml(path.split('/').pop())}"?</h3>
          <div class="flex justify-end gap-2"><button onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs">Cancel</button><button onclick="ServerAPI.deleteNode(state.activeServerId,'${escapeHtml(path)}'); closeFileTab('${escapeHtml(path)}'); closeModal();" class="px-3.5 py-1.5 rounded bg-rose-600 text-xs text-white">Delete</button></div>
        </div>
      `);
    }

    function confirmKillServer(id) {
      openModal(`
        <div class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-rose-400">Force Kill Server?</h3>
          <p class="text-xs text-slate-400">Terminates the process immediately without saving chunks.</p>
          <div class="flex justify-end gap-2"><button onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs">Cancel</button><button onclick="closeModal(); ServerAPI.powerAction('${id}','kill')" class="px-3.5 py-1.5 rounded bg-rose-600 text-xs text-white">Force Kill</button></div>
        </div>
      `);
    }

    /* =======================================================================
       16. GLOBAL SHORTCUTS, LIVE TELEMETRY LOOP & BOOTSTRAP
       ======================================================================= */
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        state.paletteOpen ? closeCommandPalette() : openCommandPalette();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (state.activeServerId && state.activeTab === 'files' && state.activeFilePath) {
          e.preventDefault();
          saveActiveFile();
        }
      }
    });

    function refreshUI() {
      renderServerRail();
      renderHeader();
      renderSubnav();
      if (state.activeServerId === null) {
        renderOverview();
      } else {
        switch (state.activeTab) {
          case 'console': renderConsoleView(); break;
          case 'performance': renderPerformanceView(); break;
          case 'files': renderFilesView(); break;
          case 'startup': renderStartupView(); break;
          case 'mods': renderModsView(); break;
          case 'worlds': renderWorldsView(); break;
          case 'players': renderPlayersView(); break;
          case 'backups': renderBackupsView(); break;
        }
      }
    }

    // Live 2s Telemetry Tick
    setInterval(() => {
      const tLabel = nowTime();
      ServerAPI.getServers().forEach((srv) => {
        const m = srv.metrics;
        m.labels.push(tLabel);
        if (m.labels.length > 60) m.labels.shift();
        const isNative = srv.executionMode === 'native';

        if (srv.status === 'online') {
          srv.uptimeSec += 2;
          srv.tps = isNative ? 20.0 : Number(Math.min(20, Math.max(19.0, 20 - (Math.random() > 0.86 ? Math.random() * 0.5 : 0))).toFixed(1));
          srv.mspt = Number((isNative ? 1.7 + Math.random() * 1.1 : 10 + Math.random() * 13).toFixed(1));
          srv.cpu = Number(Math.min(95, Math.max(2, srv.cpu + (Math.random() - 0.5) * (isNative ? 1.5 : 5))).toFixed(1));
          if (isNative) {
            srv.ramUsed = Number(Math.max(0.2, Math.min(0.45, srv.ramUsed + (Math.random() - 0.5) * 0.01)).toFixed(2));
          } else {
            srv.ramUsed = Number((srv.ramUsed + 0.06 + Math.random() * 0.08).toFixed(2));
            if (srv.ramUsed > srv.ramMax * 0.8) srv.ramUsed = Number((srv.ramMax * 0.44).toFixed(2));
          }
          m.tps.push(srv.tps); m.mspt.push(srv.mspt); m.cpu.push(srv.cpu); m.ram.push(srv.ramUsed);
          m.players.push(srv.onlinePlayers.length);
          m.chunks.push(360 + srv.onlinePlayers.length * 140 + Math.floor(Math.random() * 16));
        } else {
          m.tps.push(0); m.mspt.push(0); m.cpu.push(0); m.ram.push(0); m.players.push(0); m.chunks.push(0);
        }
        ['tps', 'mspt', 'cpu', 'ram', 'players', 'chunks'].forEach((k) => { if (m[k].length > 60) m[k].shift(); });
      });

      const activeSrv = ServerAPI.getServer(state.activeServerId);
      if (activeSrv) {
        if (state.activeTab === 'console') {
          const c = document.getElementById('metric-cpu');
          const r = document.getElementById('metric-ram');
          const t = document.getElementById('metric-tps');
          if (c) c.textContent = `${activeSrv.cpu.toFixed(1)}%`;
          if (r) r.textContent = `${activeSrv.ramUsed.toFixed(2)} / ${activeSrv.ramMax} GB`;
          if (t) t.innerHTML = `${activeSrv.tps.toFixed(1)} <span class="text-slate-500 text-xs">/ ${activeSrv.mspt.toFixed(1)}ms</span>`;
        } else if (state.activeTab === 'performance') {
          updatePerformanceChartsLive(activeSrv);
        }
      }
    }, 2000);

    window.addEventListener('DOMContentLoaded', () => {
      refreshUI();
      openFileInEditor('server.properties');
      selectServer('srv-smp', 'console');
    });
