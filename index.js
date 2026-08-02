/**
 * Mineflayer OneBlock Profit Optimization Bot
 * Main Entry Point - Multi-Bot & Proxy Enabled version
 */

const mineflayer = require('mineflayer');
const mc = require('minecraft-protocol');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const vec3 = require('vec3');

const ProfitEngine = require('./src/profitEngine');
const InventoryManager = require('./src/inventoryManager');
const Miner = require('./src/miner');
const IslandAutomator = require('./src/islandAutomator');
const MobCombat = require('./src/mobCombat');
const FloorPlacer = require('./src/floorPlacer');

const webServer = require('./web/server');

// Storage context for logging mapping
const botStorage = new AsyncLocalStorage();

// Global variable for dynamically imported SocksProxyAgent
let SocksProxyAgent = null;

const toolMaxDurabilities = {
  wooden_pickaxe: 59, stone_pickaxe: 131, iron_pickaxe: 250, golden_pickaxe: 32, diamond_pickaxe: 1561, netherite_pickaxe: 2031,
  wooden_axe: 59, stone_axe: 131, iron_axe: 250, golden_axe: 32, diamond_axe: 1561, netherite_axe: 2031,
  wooden_shovel: 59, stone_shovel: 131, iron_shovel: 250, golden_shovel: 32, diamond_shovel: 1561, netherite_shovel: 2031,
  wooden_hoe: 59, stone_hoe: 131, iron_hoe: 250, golden_hoe: 32, diamond_hoe: 1561, netherite_hoe: 2031,
  shears: 238
};

// Override global console methods to capture logs in dashboard
const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;

function formatLogMessage(args) {
  return args.map(arg => {
    if (typeof arg === 'object') {
      try { return JSON.stringify(arg); } catch (e) { return String(arg); }
    }
    return String(arg);
  }).join(' ');
}

console.log = (...args) => {
  const botInst = botStorage.getStore();
  const botName = botInst ? botInst.username : null;
  const prefix = botName ? `[${botName}] ` : '';
  originalLog(prefix + formatLogMessage(args));
  webServer.appendLog(prefix + formatLogMessage(args), botName);
};

console.warn = (...args) => {
  const botInst = botStorage.getStore();
  const botName = botInst ? botInst.username : null;
  const prefix = botName ? `[${botName}] ` : '';
  originalWarn(prefix + formatLogMessage(args));
  webServer.appendLog(prefix + formatLogMessage(args), botName);
};

console.error = (...args) => {
  const botInst = botStorage.getStore();
  const botName = botInst ? botInst.username : null;
  const prefix = botName ? `[${botName}] ` : '';
  originalError(prefix + formatLogMessage(args));
  webServer.appendLog(prefix + formatLogMessage(args), botName);
};

// Load configuration
const configPath = path.join(__dirname, 'config.json');
const configExamplePath = path.join(__dirname, 'config.example.json');

let config;

const inlineDefaultConfig = {
  server: { host: "alwination.id", port: 25565, username: "YourMinecraftUsername", ownerUsername: "YourUsername", auth: "offline", version: false },
  authSystem: { autoLogin: true, autoRegister: false, password: "YOUR_SUPER_SECRET_PASSWORD", loginCommand: "/login {password}", registerCommand: "/register {password}" },
  subserver: { autoJoin: true, joinCommand: "/oneblock", delayAfterLoginMs: 3000 },
  island: { autoCreate: true, createCommand: "/is", guiSlot: 15, maxRadius: 1, guiKeywords: ["slimefun","slime_ball","slime","oneblock","normal","create","buat","pulau"] },
  oneblock: { x: 0, y: 60, z: 0 },
  chest: { enabled: true, x: 1, y: 60, z: 0 },
  sellCommands: ["/sellitem all", "/sell all", "/sellall"],
  strategy: { mode: "HYBRID", farmMode: "ONEBLOCK", inventoryFullnessThresholdPercent: 80, reconnectDelayMs: 10000, miningDelayMs: 150, randomMiningDelay: true, minMiningDelayMs: 120, maxMiningDelayMs: 320 },
  pricing: {
    dirt: { rawSellPrice: 0, type: "KEEP" }, cobblestone: { rawSellPrice: 0, type: "KEEP" },
    stone: { rawSellPrice: 0.1, type: "COMMODITY" }, coal: { rawSellPrice: 0.01, type: "COMMODITY" },
    iron_ingot: { rawSellPrice: 1.0, type: "KEEP" }, gold_ingot: { rawSellPrice: 2.0, type: "KEEP" },
    diamond: { rawSellPrice: 10.0, type: "COMMODITY" }, emerald: { rawSellPrice: 20.0, type: "COMMODITY" }
  },
  craftingRecipes: { stone_bricks: { input: "stone", inputCount: 1, outputCount: 1, processedSellPrice: 4.5 } }
};

if (process.env.BOT_CONFIG_JSON) {
  try {
    config = JSON.parse(process.env.BOT_CONFIG_JSON);
    originalLog('[System] Loaded configuration from BOT_CONFIG_JSON environment variable.');
    try {
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
      originalLog('[System] Synchronized BOT_CONFIG_JSON to config.json on disk.');
    } catch (fsErr) {
      originalLog('[System] Warning: Failed to write BOT_CONFIG_JSON to disk:', fsErr.message);
    }
  } catch (err) {
    originalLog('[System] Failed to parse BOT_CONFIG_JSON environment variable:', err.message);
  }
}

if (!config) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    config = JSON.parse(raw);
    originalLog('[System] Loaded config.json successfully.');
  } catch (e1) {
    originalLog('[System] config.json not found or unreadable:', e1.message);
    try {
      const raw = fs.readFileSync(configExamplePath, 'utf8');
      config = JSON.parse(raw);
      originalLog('[System] Loaded config.example.json as fallback.');
    } catch (e2) {
      originalLog('[System] No config files found. Using built-in default template.');
      config = inlineDefaultConfig;
    }
  }
}

// Auto-migrate global template bot to bots array if not present, so all bots are manageable
if (config.server && config.server.username && config.server.username !== 'YourMinecraftUsername') {
  if (!config.bots) config.bots = [];
  const exists = config.bots.some(b => b.username === config.server.username);
  if (!exists) {
    originalLog(`[System] Auto-migrating global MCMiner ${config.server.username} to custom list.`);
    config.bots.unshift({
      username: config.server.username,
      password: config.authSystem.password,
      proxy: config.proxy || { enabled: false, url: '' },
      enabled: true,
      isMain: true
    });
    try {
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
      originalLog('[System] Successfully wrote migrated config.json to disk.');
    } catch (e) {
      originalLog('[System] Warning: Failed to save migrated config.json to disk:', e.message);
    }
  }
}

// Allow environment variables to override global defaults
if (process.env.BOT_HOST)        config.server.host       = process.env.BOT_HOST;
if (process.env.BOT_PORT)        config.server.port       = parseInt(process.env.BOT_PORT, 10);
if (process.env.BOT_USERNAME)    config.server.username   = process.env.BOT_USERNAME;
if (process.env.BOT_OWNER)       config.server.ownerUsername = process.env.BOT_OWNER;
if (process.env.BOT_PASSWORD)    config.authSystem.password = process.env.BOT_PASSWORD;
if (process.env.WEB_PORT)        process.env.PORT         = process.env.WEB_PORT;
if (process.env.PROXY_URL)       config.proxy             = { enabled: true, url: process.env.PROXY_URL };
if (process.env.BOT_SUB_JOIN) {
  if (!config.subserver) config.subserver = {};
  config.subserver.joinCommand = process.env.BOT_SUB_JOIN;
}
if (process.env.BOT_SUB_AUTO) {
  if (!config.subserver) config.subserver = {};
  config.subserver.autoJoin = process.env.BOT_SUB_AUTO === 'true';
}

// Active Bots Map (username -> BotInstance)
const activeBotsMap = new Map();

function getActiveBotList() {
  // If bots array has elements, only use the bots array so all bots can be fully managed
  if (config.bots && Array.isArray(config.bots) && config.bots.length > 0) {
    return config.bots;
  }

  const list = [];
  
  if (config.server && config.server.username && config.server.username !== 'YourMinecraftUsername') {
    list.push({
      username: config.server.username,
      password: config.authSystem.password,
      proxy: config.proxy,
      enabled: true,
      isMain: true
    });
  }
  
  return list;
}

/**
 * Creates custom merged configuration object for a specific bot config
 */
function mergeBotConfig(botCfg) {
  const merged = JSON.parse(JSON.stringify(config));
  
  if (botCfg.username) merged.server.username = botCfg.username;
  if (botCfg.password) merged.authSystem.password = botCfg.password;
  
  // Override proxy details if provided
  if (botCfg.proxy) {
    merged.proxy = botCfg.proxy;
  }
  
  // Override coordinates if provided
  if (botCfg.oneblock) merged.oneblock = botCfg.oneblock;
  if (botCfg.chest) merged.chest = botCfg.chest;
  
  // Override strategy parameters
  if (botCfg.strategy) {
    merged.strategy = Object.assign({}, merged.strategy, botCfg.strategy);
  }

  // Override floorPlacer parameters
  if (botCfg.floorPlacer) {
    merged.floorPlacer = Object.assign({}, merged.floorPlacer, botCfg.floorPlacer);
  }

  // Override subserver details if provided
  if (botCfg.subserver) {
    merged.subserver = Object.assign({}, merged.subserver, botCfg.subserver);
  }

  // Override island details if provided
  if (botCfg.island) {
    merged.island = Object.assign({}, merged.island, botCfg.island);
  }
  
  return merged;
}

/**
 * Bot Instance Container Class
 */
class BotInstance {
  constructor(botConfig, index) {
    this.config = botConfig;
    this.index = index;
    this.username = botConfig.server.username;
    
    this.bot = null;
    this.miner = null;
    this.mobCombat = null;
    this.inventoryManager = null;
    this.islandAutomator = null;
    
    this.isReconnecting = false;
    this.currentWindow = null;
    this.botProgress = { percent: 0, broken: 0, total: 0 };
    this.activeTimeouts = [];
    this.isLoggedIn = false;
    this.isRegistering = false;
    this.hasJoinedSubserver = false;
    this.hasSentIslandCommand = false;
    this.forceStopped = false; // When true, prevents ALL reconnect attempts

    // Durability tracking context
    this.durabilityHistory = [];
    this.lastToolType = null;
    this.reconnectDelayOverride = null;
  }

  // Wrapper to execute callback within AsyncLocalStorage store context
  bind(fn) {
    return (...args) => botStorage.run(this, fn, ...args);
  }

  setTimeoutTracked(fn, delay) {
    let t;
    t = setTimeout(() => {
      // Auto-remove from tracking when fired
      const idx = this.activeTimeouts.indexOf(t);
      if (idx !== -1) this.activeTimeouts.splice(idx, 1);
      botStorage.run(this, fn);
    }, delay);
    this.activeTimeouts.push(t);
    return t;
  }

  clearAllTimeouts() {
    for (const t of this.activeTimeouts) {
      clearTimeout(t);
    }
    this.activeTimeouts = [];
  }

  start() {
    if (this.bot) return;
    this.forceStopped = false; // Allow reconnects again
    this.isReconnecting = false;
    botStorage.run(this, () => this.createBot());
  }

  stop() {
    this.forceStopped = true;   // Block ALL future reconnects
    this.isReconnecting = true; // Prevent scheduleReconnect guard from firing
    this.clearAllTimeouts();
    if (this.miner) this.miner.stop();
    if (this.mobCombat) this.mobCombat.stop();
    if (this.floorPlacer) this.floorPlacer.stop();
    if (this.bot) {
      try { this.bot.quit(); } catch (_) {}
      this.bot = null;
    }
    console.log(`[System] MCMiner ${this.username} stopped.`);
  }

  restart() {
    console.log(`[System] Restarting MCMiner ${this.username}...`);
    this.stop();
    this.setTimeoutTracked(() => {
      this.start();
    }, 1500);
  }

  async createBot() {
    const proxyConfig = this.config.proxy || {};
    let agent = undefined;
    let connectFn = undefined;

    if (proxyConfig.enabled && proxyConfig.url) {
      try {
        if (SocksProxyAgent) {
          agent = new SocksProxyAgent(proxyConfig.url);
          console.log(`[Proxy] Routing authentication through SOCKS5 proxy: ${proxyConfig.url.replace(/:[^:]*@/, ':***@')}`);
        } else {
          console.error(`[Proxy Error] SocksProxyAgent ESM is not loaded yet.`);
        }

        // Setup raw socket connection proxying
        const socks = require('socks').SocksClient;
        const proxyUrl = new (require('url').URL)(proxyConfig.url);
        const proxyOptions = {
          proxy: {
            host: proxyUrl.hostname,
            port: parseInt(proxyUrl.port, 10),
            type: 5 // SOCKS5
          },
          command: 'connect',
          destination: {
            host: this.config.server.host,
            port: parseInt(this.config.server.port, 10)
          }
        };

        if (proxyUrl.username) proxyOptions.proxy.userId = proxyUrl.username;
        if (proxyUrl.password) proxyOptions.proxy.password = proxyUrl.password;

        connectFn = (client) => {
          socks.createConnection(proxyOptions, (err, info) => {
            if (err) {
              console.error(`[Proxy Error] SOCKS5 raw socket connection failed:`, err.message);
              client.emit('error', err);
              return;
            }
            // Network optimization for SOCKS5 proxies:
            // 1. Enable TCP Keep-Alive to prevent proxy from dropping connection.
            info.socket.setKeepAlive(true, 10000);
            // 2. Disable Nagle's algorithm to prevent chunk packet delivery delays.
            info.socket.setNoDelay(true);

            client.setSocket(info.socket);
            client.emit('connect');
          });
        };
        console.log(`[Proxy] Custom SOCKS5 socket wrapper created successfully.`);
      } catch (e) {
        console.error(`[Proxy Error] Failed to initialize SOCKS5 wrapper:`, e.message);
      }
    }

    // Ping the server before connecting (Anti-Bot bypass)
    console.log(`[Proxy/Ping] Sending pre-connection ping to ${this.config.server.host}:${this.config.server.port}...`);
    try {
      await new Promise((resolve) => {
        mc.ping({
          host: this.config.server.host,
          port: this.config.server.port,
          agent: agent,
          connect: connectFn
        }, (err, status) => {
          if (err) {
            console.warn(`[Proxy/Ping Warning] Ping failed: ${err.message}`);
          } else {
            console.log(`[Proxy/Ping] Ping successful (latency: ${status.latency}ms)`);
          }
          resolve();
        });
      });
    } catch (e) {
      console.error(`[Proxy/Ping Error] Pre-ping failed:`, e.message);
    }

    // Human reaction delay (1.5 seconds)
    await new Promise(resolve => setTimeout(resolve, 1500));

    console.log(`[System] Connecting to ${this.config.server.host}:${this.config.server.port} as ${this.username}...`);

    this.bot = mineflayer.createBot({
      host: this.config.server.host,
      port: this.config.server.port,
      username: this.username,
      auth: this.config.server.auth || 'offline',
      version: this.config.server.version || false,
      agent: agent,
      connect: connectFn
    });

    // Override EventEmitter methods on bot to preserve AsyncLocalStorage context and support removeListener
    const wrappedListeners = new WeakMap();

    const originalOn = this.bot.on;
    this.bot.on = (event, listener) => {
      const wrapped = this.bind(listener);
      wrappedListeners.set(listener, wrapped);
      return originalOn.call(this.bot, event, wrapped);
    };
    this.bot.addListener = this.bot.on;

    const originalOnce = this.bot.once;
    this.bot.once = (event, listener) => {
      const wrapped = this.bind(listener);
      wrappedListeners.set(listener, wrapped);
      return originalOnce.call(this.bot, event, wrapped);
    };

    const originalRemoveListener = this.bot.removeListener;
    this.bot.removeListener = (event, listener) => {
      const wrapped = wrappedListeners.get(listener) || listener;
      return originalRemoveListener.call(this.bot, event, wrapped);
    };
    this.bot.off = this.bot.removeListener;

    // Wrap inventory event emitter if available
    if (this.bot.inventory) {
      const originalInvOn = this.bot.inventory.on;
      this.bot.inventory.on = (event, listener) => {
        const wrapped = this.bind(listener);
        wrappedListeners.set(listener, wrapped);
        return originalInvOn.call(this.bot.inventory, event, wrapped);
      };
      this.bot.inventory.addListener = this.bot.inventory.on;
      
      const originalInvRemove = this.bot.inventory.removeListener;
      this.bot.inventory.removeListener = (event, listener) => {
        const wrapped = wrappedListeners.get(listener) || listener;
        return originalInvRemove.call(this.bot.inventory, event, wrapped);
      };
      this.bot.inventory.off = this.bot.inventory.removeListener;
    }

    // Enforce realistic vanilla brand channel message on login (Anti-Bot bypass)
    this.bot.once('login', () => {
      console.log(`[System] Logged in. Enforcing client brand 'vanilla'...`);
      try {
        this.bot._client.write('custom_payload', {
          channel: 'minecraft:brand',
          data: Buffer.from('\x07vanilla')
        });
      } catch (e) {
        // Safe catch
      }
    });

    this.bot.config = this.config; // Attach config reference

    const profitEngine = new ProfitEngine(this.config);
    this.inventoryManager = new InventoryManager(this.bot, profitEngine, this.config);
    this.islandAutomator = new IslandAutomator(this.bot, this.config, this);
    this.miner = new Miner(this.bot, this.inventoryManager, this.config, this.islandAutomator);
    this.mobCombat = new MobCombat(this.bot);
    this.floorPlacer = new FloorPlacer(this.bot, this.config);

    this.isLoggedIn = false;
    this.hasJoinedSubserver = false;
    this.hasSentIslandCommand = false;

    const performLogin = () => {
      if (this.isLoggedIn || !this.config.authSystem || !this.config.authSystem.password) return;

      const pass = this.config.authSystem.password;
      const loginCmd = (this.config.authSystem.loginCommand || '/login {password}').replace(/{password}/g, pass);

      console.log(`[Auth] Executing auto-login: ${loginCmd.replace(pass, '***')}`);
      this.bot.chat(loginCmd);
      this.isLoggedIn = true;
    };

    // Backwards-compatible alias
    const performAuth = performLogin;

    const performRegister = () => {
      if (this.isLoggedIn || this.isRegistering) return;
      if (!this.config.authSystem || !this.config.authSystem.password) return;

      this.isRegistering = true;
      const pass = this.config.authSystem.password;
      const registerCmd = (this.config.authSystem.registerCommand || '/register {password}').replace(/{password}/g, pass);

      console.log(`[Auth] New account detected! Auto-registering: ${registerCmd.replace(pass, '***')}`);
      this.bot.chat(registerCmd);

      // After registering, wait 1.5s then login
      this.setTimeoutTracked(() => {
        performLogin();
      }, 1500);
    };

    // 1. Initial Spawn in Server Lobby
    this.bot.once('spawn', this.bind(() => {
      console.log(`[System] Initial spawn in server lobby!`);
      performAuth();

      // Send subserver join command (/oneblock)
      if (this.config.subserver && this.config.subserver.autoJoin && !this.hasJoinedSubserver) {
        this.setTimeoutTracked(() => {
          console.log(`[Subserver] Sending command: ${this.config.subserver.joinCommand || '/oneblock'}...`);
          this.bot.chat(this.config.subserver.joinCommand || '/oneblock');
          this.hasJoinedSubserver = true;
        }, 3500);
      }
    }));

    // Reset island state on every spawn/dimension transfer
    this.bot.on('spawn', this.bind(() => {
      if (this.miner) {
        this.miner.isOnIsland = false;
      }
      this.hasSentIslandCommand = false;
    }));

    // 2. Helper to warp to Island and start mining once on subserver
    const goToIslandAndMine = () => {
      if (this.hasSentIslandCommand) return;
      this.hasSentIslandCommand = true;

      const runLoops = () => {
        if (this.miner) {
          const configPos = this.config.oneblock ? vec3(this.config.oneblock.x, this.config.oneblock.y, this.config.oneblock.z) : null;
          const detectedPos = this.islandAutomator.autoDetectOneBlock(configPos);
          if (detectedPos) {
            this.miner.setTargetPosition(detectedPos);
          }
        }

        if (this.config.floorPlacer && this.config.floorPlacer.enabled) {
          console.log(`[System] Floor Placer is enabled! Starting Floor Placer...`);
          this.floorPlacer.start();
        } else {
          if (this.miner && !this.miner.isMining) {
            console.log(`[System] Initiating OneBlock mining loop on island...`);
            this.miner.start();
          }
          // Start mob combat system
          if (this.mobCombat) {
            this.mobCombat.start();
          }
        }
      };

      const shouldAutoGo = !this.config.island || this.config.island.autoCreate !== false;

      if (shouldAutoGo) {
        console.log(`[Island] MCMiner is on subserver! Waiting 3s then sending island command: ${this.config.island ? this.config.island.createCommand : '/is'}...`);
        this.setTimeoutTracked(() => {
          this.bot.chat(this.config.island ? this.config.island.createCommand : '/is');
          this.setTimeoutTracked(runLoops, 4000);
        }, 3000);
      } else {
        console.log(`[Island] MCMiner is on subserver! autoCreate is disabled, waiting for manual TP or invite...`);
        this.setTimeoutTracked(runLoops, 1000);
      }
    };

    // Event: Listen for GUI Windows (Handling OneBlock Realm Selector & Island GUIs)
    this.bot.on('windowOpen', this.bind((window) => {
      this.currentWindow = window;
      const titleStr = typeof window.title === 'string' ? window.title : JSON.stringify(window.title || '');
      console.log(`[GUI Window Opened] Title: "${titleStr}" | Slots: ${window.slots.length}`);
      
      // Pass GUI window to IslandAutomator for auto-clicking target slots
      this.islandAutomator.handleGuiWindow(window);
    }));

    this.bot.on('windowClose', this.bind(() => {
      this.currentWindow = null;
      console.log(`[GUI Window Closed]`);
    }));

    // Helper function to check message for auth prompts and subserver warp notices
    const processSystemText = (text) => {
      const lower = text.toLowerCase();

      // Parse progress OneBlock
      const progressRegex = /Progress:?\s*(\d+)%\s*\((\d+)\/(\d+)\)/i;
      const pMatch = text.match(progressRegex);
      if (pMatch) {
        this.botProgress.percent = parseInt(pMatch[1], 10);
        this.botProgress.broken = parseInt(pMatch[2], 10);
        this.botProgress.total = parseInt(pMatch[3], 10);
      }

      // Check login & register prompts
      if (this.config.authSystem && this.config.authSystem.password) {
        // Detect "not registered" response — can happen even AFTER login attempt
        const isNotRegistered = !this.isRegistering && (
          lower.includes('you are not registered') ||
          lower.includes('please register') ||
          lower.includes('silakan register') ||
          lower.includes('gunakan /register') ||
          lower.includes('belum terdaftar') ||
          lower.includes('not registered') ||
          lower.includes('you have not registered') ||
          lower.includes('register your account')
        );
        
        if (isNotRegistered) {
          // Reset login state so we can properly re-auth after registering
          this.isLoggedIn = false;
          performRegister();
        } else if (!this.isLoggedIn && !this.isRegistering) {
          // Detect explicit login prompt (existing account)
          if (lower.includes('please login') || lower.includes('silakan login') || lower.includes('gunakan /login')) {
            performLogin();
          }
        }
      }

      // Detect when successfully transferred to OneBlock subserver
      if (
        (lower.includes('welcome') && (lower.includes('oneblock') || lower.includes('vanilla') || lower.includes('ob2') || lower.includes('ob-vanilla'))) ||
        lower.includes('joined to alwination') ||
        (lower.includes('sending you to') && (lower.includes('oneblock') || lower.includes('vanilla') || lower.includes('ob2')))
      ) {
        goToIslandAndMine();
      }

      // Set isOnIsland once teleport is confirmed
      if (
        lower.includes('teleported to your island') ||
        (lower.includes('welcome to') && (lower.includes('oneblock') || lower.includes('vanilla') || lower.includes('ob2'))) ||
        lower.includes('teleported to oneblock') ||
        lower.includes('teleported to vanilla')
      ) {
        if (this.miner) {
          this.miner.isOnIsland = true;
          this.miner._consecutiveAirTicks = 0;
        }
      }
      
      // Detect TPA request from owner (e.g. lion3l) and auto-accept
      const owner = this.config.server.ownerUsername || 'lion3l';
      if ((lower.includes('requested') && lower.includes('teleport')) || lower.includes('teleport to you') || lower.includes('minta teleport') || lower.includes('tpa')) {
        if (lower.includes(owner.toLowerCase()) || text.includes(owner)) {
          console.log(`[TPA Auto-Accept] TPA request detected from owner "${owner}"! Executing /tpaccept...`);
          this.bot.chat('/tpaccept');
        }
      }

      // Detect island invite/coop/trust requests from owner and auto-accept
      if (lower.includes('invite') || lower.includes('coop') || lower.includes('trust') || lower.includes('mengundang') || lower.includes('gabung')) {
        if (lower.includes(owner.toLowerCase()) || text.includes(owner)) {
          console.log(`[Island Invite] Detected island team/coop/trust request from owner "${owner}"! Accepting...`);
          this.bot.chat('/is accept');
          this.bot.chat('/is coop accept');
          this.bot.chat('/is team accept');
          this.bot.chat('/is trust accept');
        }
      }

      // Detect private messages to the bot
      if (lower.includes('-> me') || lower.includes('whispers to you') || lower.includes('membisikkan kepada anda')) {
        if (lower.includes(this.bot.username.toLowerCase())) return;
        this.sendAutoReply('PM');
      }
    };

    // Event: Listen for player chat messages
    this.bot.on('chat', this.bind((username, message) => {
      if (username === this.bot.username) return;
      console.log(`[Chat] <${username}> ${message}`);

      processSystemText(message);

      // Conversational Auto-Reply to chat mentions
      const lowerMsg = message.toLowerCase();
      const botName = this.bot.username.toLowerCase();
      if (lowerMsg.includes('bagas') || lowerMsg.includes('ganteng') || lowerMsg.includes(botName)) {
        if (message.startsWith('!')) return;
        this.sendAutoReply('Chat mention');
      }

      // Remote Control Commands from Owner Player or Master
      const owner = this.config.server.ownerUsername || this.config.server.username;
      if (username === owner || message.startsWith('!')) {
        this.handleRemoteCommand(message);
      }
    }));

    // Event: System messages (Action bar / Title / Server announcements)
    this.bot.on('message', this.bind((jsonMsg) => {
      const text = jsonMsg.toString().trim();
      if (text) {
        console.log(`[Server System] ${text}`);
        processSystemText(text);
      }
    }));

    // Event: Bot died - auto respawn and return to island
    this.bot.on('death', this.bind(() => {
      console.warn(`[System] MCMiner died! Auto-respawning...`);
      if (this.miner) this.miner.stop();
      if (this.mobCombat) this.mobCombat.stop();

      // Manually clear Mineflayer's inventory cache on death to prevent desync
      try {
        if (this.bot.inventory && this.bot.inventory.slots) {
          for (let i = 0; i < this.bot.inventory.slots.length; i++) {
            this.bot.inventory.slots[i] = null;
          }
        }
        this.bot.heldItem = null;
      } catch (e) {
        console.warn(`[System Warning] Failed to clear inventory cache on death: ${e.message}`);
      }

      this.setTimeoutTracked(() => {
        try {
          this.bot.respawn();
        } catch (e) {}
        // Give server 2s to teleport after respawn, then go back to island
        this.setTimeoutTracked(() => {
          console.log(`[System] Post-death: sending /back then restarting island routine...`);
          this.bot.chat('/back');
          this.hasSentIslandCommand = false;
          this.setTimeoutTracked(() => {
            goToIslandAndMine();
          }, 3000);
        }, 2000);
      }, 1000);
    }));

    // Auto-eat food when hunger drops below 16 (80%)
    this.bot.on('health', this.bind(() => {
      try {
        if (this.bot.food < 16) {
          const foods = this.bot.inventory.items().filter(item => {
            const n = item.name;
            return n.includes('bread') || n.includes('cooked') || n.includes('apple') ||
                   n.includes('carrot') || n.includes('potato') || n.includes('chicken') ||
                   n.includes('beef') || n.includes('porkchop') || n.includes('mutton') ||
                   n.includes('salmon') || n.includes('cod') || n.includes('rabbit') ||
                   n.includes('melon_slice') || n.includes('sweet_berries') || n.includes('mushroom_stew');
          });
          if (foods.length > 0) {
            this.bot.equip(foods[0], 'hand').then(() => {
              this.bot.consume().catch(() => {});
            }).catch(() => {});
          }
        }
      } catch (e) {}
    }));

    // Event: Kicked or Disconnected
    this.bot.on('kicked', this.bind((reason) => {
      const reasonStr = typeof reason === 'string' ? reason : JSON.stringify(reason);
      console.warn(`[System] Kicked from server. Reason:`, reasonStr);
      
      const lower = reasonStr.toLowerCase();
      if (lower.includes('already online') || lower.includes('another location') || lower.includes('remote proxy')) {
        console.warn(`[System Warning] Dual session detected. Increasing reconnect delay to 30s to allow session clear...`);
        this.reconnectDelayOverride = 30000;
      }
    }));

    this.bot.on('end', this.bind(() => {
      console.warn(`[System] Connection ended.`);
      if (this.miner) this.miner.stop();
      if (this.mobCombat) this.mobCombat.stop();
      this.scheduleReconnect();
    }));

    this.bot.on('error', this.bind((err) => {
      console.error(`[System Error] Connection error:`, err.message);
    }));
  }

  sendAutoReply(context) {
    if (this.config.strategy.autoReply === false) return;
    const replies = ['ya?', 'oi', 'apa?', 'kenapa?', 'bentar', 'ada apa?'];
    const reply = replies[Math.floor(Math.random() * replies.length)];
    const delay = 1500 + Math.floor(Math.random() * 2000);
    console.log(`[Conversational Auto-Reply] ${context} detected. Scheduling reply "${reply}" in ${delay}ms...`);
    this.setTimeoutTracked(() => {
      try { this.bot.chat(reply); } catch (_) {}
    }, delay);
  }

  handleRemoteCommand(message) {
    const parts = message.trim().split(' ');
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(' ');

    switch (cmd) {
      case '!cmd':
      case '!run':
        if (arg) {
          console.log(`[Remote Control] Executing in-game command: ${arg}`);
          this.bot.chat(arg);
        }
        break;

      case '!is':
        console.log(`[Remote Control] Executing /is command...`);
        this.bot.chat('/is');
        break;

      case '!start':
        console.log(`[Remote Control] Starting miner loop...`);
        if (this.islandAutomator) {
          const configPos = this.config.oneblock ? vec3(this.config.oneblock.x, this.config.oneblock.y, this.config.oneblock.z) : null;
          const pos = this.islandAutomator.autoDetectOneBlock(configPos);
          if (pos) this.miner.setTargetPosition(pos);
        }
        this.miner.start();
        break;

      case '!stop':
        console.log(`[Remote Control] Stopping miner loop...`);
        this.miner.stop();
        break;

      case '!sell':
        console.log(`[Remote Control] Triggering sell routine...`);
        this.inventoryManager.processInventory();
        break;

      case '!click':
        const slot = parseInt(parts[1], 10);
        if (this.currentWindow && !isNaN(slot)) {
          console.log(`[Remote Control] Clicking GUI Slot ${slot}...`);
          this.bot.clickWindow(slot, 0, 0);
        } else {
          console.log(`[Remote Control] No GUI window open or invalid slot.`);
        }
        break;

      case '!status':
        const fullness = this.inventoryManager ? this.inventoryManager.getInventoryFullness().toFixed(1) : 0;
        console.log(`[Status] Mining: ${this.miner.isMining} | Target Pos: (${this.miner.oneblockPos.x}, ${this.miner.oneblockPos.y}, ${this.miner.oneblockPos.z}) | Inv Fullness: ${fullness}%`);
        break;
    }
  }

  scheduleReconnect() {
    if (this.forceStopped) {
      console.log(`[Auto-Reconnect] Skipped — MCMiner was manually stopped.`);
      return;
    }
    if (this.isReconnecting) return;
    this.isReconnecting = true;

    // Clean up existing bot socket connection
    if (this.bot) {
      try {
        console.log(`[Auto-Reconnect] Closing old MCMiner connection...`);
        this.bot.quit();
      } catch (e) {}
      this.bot = null;
    }

    this.clearAllTimeouts();

    const baseDelay = this.config.strategy.reconnectDelayMs || 10000;
    const delay = this.reconnectDelayOverride || baseDelay;
    this.reconnectDelayOverride = null; // reset
    console.log(`[Auto-Reconnect] Reconnecting in ${delay / 1000} seconds...`);

    this.setTimeoutTracked(() => {
      this.isReconnecting = false;
      this.createBot();
    }, delay);
  }

  getStatus() {
    if (!this.bot || !this.bot.inventory) {
      return {
        username: this.username,
        running: this.bot !== null,
        phase: this.bot ? 'connecting' : 'offline',
        health: null,
        food: null,
        progress: this.botProgress,
        inventory: null
      };
    }
    const fullness = this.inventoryManager ? this.inventoryManager.getInventoryFullness() : 0;
    const items = this.bot.inventory.items();
    
    // Build slot-by-slot inventory list for UI
    const itemsList = [];
    if (this.bot.inventory && this.bot.inventory.slots) {
      for (let slot = 0; slot < this.bot.inventory.slots.length; slot++) {
        const item = this.bot.inventory.slots[slot];
        if (item) {
          itemsList.push({
            slot: slot,
            name: item.name,
            count: item.count,
            displayName: item.displayName || item.name
          });
        }
      }
    }

    const held = this.bot.heldItem;
    let toolType = null;
    if (held && held.name.endsWith('_pickaxe')) toolType = 'pickaxe';
    else if (held && held.name.endsWith('_axe')) toolType = 'axe';
    else if (held && held.name.endsWith('_shovel')) toolType = 'shovel';

    let toolDurability = null;
    let toolMax = null;
    let totalDurability = null;
    let totalMaxDurability = null;
    let toolCount = 0;
    let timeRemainingStr = 'Idle / Tidak menambang';

    if (held && toolMaxDurabilities[held.name]) {
      toolMax = toolMaxDurabilities[held.name];
      const damage = (held.durabilityUsed !== undefined) ? held.durabilityUsed : ((held.damage !== undefined) ? held.damage : 0);
      toolDurability = Math.max(0, toolMax - damage);

      if (toolType) {
        totalDurability = 0;
        totalMaxDurability = 0;
        toolCount = 0;
        const slots = this.bot.inventory.slots;
        for (const item of slots) {
          if (item && item.name.endsWith(`_${toolType}`) && toolMaxDurabilities[item.name]) {
            const max = toolMaxDurabilities[item.name];
            const dmg = (item.durabilityUsed !== undefined) ? item.durabilityUsed : ((item.damage !== undefined) ? item.damage : 0);
            totalDurability += Math.max(0, max - dmg);
            totalMaxDurability += max;
            toolCount++;
          }
        }
      } else {
        totalDurability = toolDurability;
        totalMaxDurability = toolMax;
        toolCount = 1;
      }

      const now = Date.now();
      if (this.lastToolType !== toolType) {
        this.durabilityHistory = [];
        this.lastToolType = toolType;
      }

      // Add current reading to rolling history
      this.durabilityHistory.push({ time: now, durability: totalDurability });

      // Keep only entries from the last 30 seconds
      this.durabilityHistory = this.durabilityHistory.filter(h => now - h.time <= 30000);

      let rate = 0;
      if (this.durabilityHistory.length > 2) {
        const oldest = this.durabilityHistory[0];
        const current = this.durabilityHistory[this.durabilityHistory.length - 1];
        const timeDiffSeconds = (current.time - oldest.time) / 1000;
        const durDiff = oldest.durability - current.durability;

        if (durDiff > 0 && timeDiffSeconds > 2) {
          rate = durDiff / timeDiffSeconds;
        }
      }

      if (rate > 0) {
        const secondsRemaining = totalDurability / rate;
        if (secondsRemaining > 86400) {
          const days = Math.floor(secondsRemaining / 86400);
          const hrs = Math.round((secondsRemaining % 86400) / 3600);
          timeRemainingStr = `${days} hari ${hrs} jam`;
        } else if (secondsRemaining > 3600) {
          const hrs = Math.floor(secondsRemaining / 3600);
          const mins = Math.round((secondsRemaining % 3600) / 60);
          timeRemainingStr = `${hrs} jam ${mins} menit`;
        } else if (secondsRemaining > 60) {
          const mins = Math.floor(secondsRemaining / 60);
          const secs = Math.round(secondsRemaining % 60);
          timeRemainingStr = `${mins} menit ${secs} detik`;
        } else {
          timeRemainingStr = `${Math.round(secondsRemaining)} detik`;
        }
      } else {
        timeRemainingStr = 'Aktif (Idle / Stabil)';
      }
    }

    const nearbyBlocks = [];
    const scanOb = this.config.oneblock;
    if (this.bot && this.bot.blockAt && scanOb) {
      const radius = 8;
      const targetY = scanOb.y;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const x = scanOb.x + dx;
          const z = scanOb.z + dz;
          const block = this.bot.blockAt(new vec3(x, targetY, z));
          if (block && block.name !== 'air' && block.name !== 'cave_air' && block.name !== 'void_air') {
            nearbyBlocks.push({
              x: x,
              z: z,
              name: block.name
            });
          }
        }
      }
    }

    return {
      running: true,
      nearbyBlocks: nearbyBlocks,
      username: this.username,
      phase: this.floorPlacer && this.floorPlacer.active ? 'floor_placing' : (this.miner && this.miner.isMining ? 'mining' : 'idle'),
      health: this.bot.health,
      food: this.bot.food,
      position: this.bot.entity ? {
        x: Math.round(this.bot.entity.position.x * 100) / 100,
        y: Math.round(this.bot.entity.position.y * 100) / 100,
        z: Math.round(this.bot.entity.position.z * 100) / 100
      } : null,
      oneblock: this.config.oneblock,
      chest: this.config.chest,
      standCoords: this.config.standCoords || (this.config.strategy && this.config.strategy.minerStandCoords),
      cobbleGenCoords: this.config.strategy && this.config.strategy.cobbleGenCoords,
      progress: this.botProgress,
      floorPlacer: this.floorPlacer ? {
        enabled: this.config.floorPlacer.enabled,
        active: this.floorPlacer.active,
        radius: this.config.floorPlacer.radius,
        yLevel: this.config.floorPlacer.yLevel,
        placed: this.floorPlacer.stats.placed,
        total: this.floorPlacer.stats.total,
        chest: this.config.floorPlacer.chest || this.config.chest,
        useCustomBounds: this.config.floorPlacer.useCustomBounds,
        bounds: this.config.floorPlacer.bounds
      } : null,
      tool: held ? {
        name: held.name,
        displayName: held.displayName || held.name,
        durability: toolDurability,
        maxDurability: toolMax,
        totalDurability: totalDurability,
        totalMaxDurability: totalMaxDurability,
        toolCount: toolCount,
        toolType: toolType || 'tool',
        timeRemaining: timeRemainingStr
      } : null,
      inventory: {
        used: items.length,
        percent: fullness,
        items: itemsList
      }
    };
  }

  async dropItem(slot) {
    if (!this.bot) throw new Error('MCMiner is offline');
    const item = this.bot.inventory.slots[slot];
    if (!item) throw new Error('No item in slot ' + slot);
    
    // Close any open GUI windows first to return inventory to normal state
    if (this.bot.currentWindow) {
      try {
        this.bot.closeWindow(this.bot.currentWindow);
        await new Promise(resolve => setTimeout(resolve, 300));
      } catch (e) {}
    }

    await this.bot.tossStack(item);
    console.log(`[Inventory] Dropped stack of ${item.name} from slot ${slot} via dashboard.`);
  }

  async detectCoordinates() {
    if (!this.bot) throw new Error('MCMiner is offline');
    
    // 1. Detect OneBlock Pos mathematically
    let oneblock = { x: 0, y: 99, z: 0 };
    if (this.islandAutomator) {
      const pos = this.islandAutomator.autoDetectOneBlock();
      if (pos) {
        oneblock = { x: pos.x, y: pos.y, z: pos.z };
      }
    }
    
    // 2. Scan for chest blocks within 8 blocks of bot
    let chest = { x: 0, y: 0, z: 0 };
    if (this.bot.findBlock) {
      const chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel', 'shulker_box'].includes(block.name),
        maxDistance: 8
      });
      if (chestBlock && chestBlock.position) {
        chest = {
          x: chestBlock.position.x,
          y: chestBlock.position.y,
          z: chestBlock.position.z
        };
      }
    }
    
    console.log(`[Web API] Coordinates auto-detected. OneBlock: (${oneblock.x}, ${oneblock.y}, ${oneblock.z}), Chest: (${chest.x}, ${chest.y}, ${chest.z})`);
    return { oneblock, chest };
  }

  async sendChat(message) {
    if (!this.bot) throw new Error('MCMiner is offline');
    this.bot.chat(message);
    console.log(`[Web Chat] Sent: "${message}"`);
  }

  async startFloorPlacer() {
    if (!this.bot) throw new Error('MCMiner is offline');
    if (this.miner) this.miner.stop();
    if (this.floorPlacer) {
      this.config.floorPlacer.enabled = true;
      this.floorPlacer.start();
    }
  }

  async stopFloorPlacer() {
    if (!this.bot) throw new Error('MCMiner is offline');
    if (this.floorPlacer) {
      this.config.floorPlacer.enabled = false;
      this.floorPlacer.stop();
    }
    if (this.miner && !this.miner.isMining) {
      this.miner.start();
    }
  }

  async configureFloorPlacer(settings) {
    if (!this.config.floorPlacer) this.config.floorPlacer = {};
    if (settings.radius !== undefined) this.config.floorPlacer.radius = parseInt(settings.radius, 10);
    if (settings.yLevel !== undefined) this.config.floorPlacer.yLevel = parseInt(settings.yLevel, 10);
    if (settings.chest !== undefined) this.config.floorPlacer.chest = settings.chest;
    if (settings.blockTypes !== undefined) this.config.floorPlacer.blockTypes = settings.blockTypes;
    if (settings.useCustomBounds !== undefined) this.config.floorPlacer.useCustomBounds = settings.useCustomBounds;
    if (settings.bounds !== undefined) this.config.floorPlacer.bounds = settings.bounds;
    
    if (this.floorPlacer) {
      this.floorPlacer.config = this.config;
    }
    console.log(`[Web API] FloorPlacer settings updated:`, this.config.floorPlacer);
  }

  async warpToIsland() {
    if (!this.bot) throw new Error('MCMiner is offline');
    this.bot.chat('/is');
    console.log(`[Web Action] Forced teleport back to island (/is)`);
  }
}

/**
 * Synchronize Bot Instances based on the current configuration file values
 */
function syncBotsFromConfig() {
  const botList = getActiveBotList();
  
  // 1. Stop any running bots that are no longer in the enabled bot list
  const currentEnabledUsernames = new Set(
    botList.filter(b => b.enabled !== false).map(b => b.username)
  );
  
  for (const [username, inst] of activeBotsMap.entries()) {
    if (!currentEnabledUsernames.has(username)) {
      console.log(`[System] Stopping disabled/removed MCMiner: ${username}`);
      inst.stop();
      activeBotsMap.delete(username);
    }
  }
  
  // 2. Start or update remaining bots
  for (const botCfg of botList) {
    if (botCfg.enabled === false) continue;
    
    const username = botCfg.username;
    const existingInst = activeBotsMap.get(username);
    
    if (!existingInst) {
      console.log(`[System] Starting newly enabled MCMiner: ${username}`);
      const mergedConfig = mergeBotConfig(botCfg);
      const inst = new BotInstance(mergedConfig, activeBotsMap.size);
      activeBotsMap.set(username, inst);
      inst.start();
    } else {
      // Check if proxy or password configuration changed
      const oldProxyUrl = existingInst.config.proxy ? existingInst.config.proxy.url : '';
      const oldProxyEnabled = existingInst.config.proxy ? existingInst.config.proxy.enabled : false;
      const newProxyUrl = botCfg.proxy ? botCfg.proxy.url : '';
      const newProxyEnabled = botCfg.proxy ? botCfg.proxy.enabled : false;
      const oldPass = existingInst.config.authSystem.password || '';
      const newPass = botCfg.password || config.authSystem.password || '';
      
      const proxyChanged = (oldProxyUrl !== newProxyUrl) || (oldProxyEnabled !== newProxyEnabled);
      const passChanged = oldPass !== newPass;
      
      if (proxyChanged || passChanged) {
        console.log(`[System] Config changed for MCMiner ${username}. Restarting MCMiner...`);
        existingInst.stop();
        const mergedConfig = mergeBotConfig(botCfg);
        const inst = new BotInstance(mergedConfig, existingInst.index);
        activeBotsMap.set(username, inst);
        inst.start();
      } else {
        // Just update config references in memory
        const mergedConfig = mergeBotConfig(botCfg);
        existingInst.config = mergedConfig;
        
        // Dynamically propagate updated parameters to helper modules
        const vec3 = require('vec3');
        if (existingInst.miner) {
          existingInst.miner.config = mergedConfig;
          if (mergedConfig.oneblock) {
            existingInst.miner.oneblockPos = vec3(mergedConfig.oneblock.x, mergedConfig.oneblock.y, mergedConfig.oneblock.z);
          }
          existingInst.miner.miningDelayMs = mergedConfig.strategy.miningDelayMs || 350;
        }
        if (existingInst.inventoryManager) {
          existingInst.inventoryManager.config = mergedConfig;
          existingInst.inventoryManager.thresholdPercent = mergedConfig.strategy.inventoryFullnessThresholdPercent || 80;
        }
        if (existingInst.islandAutomator) {
          existingInst.islandAutomator.config = mergedConfig;
          existingInst.islandAutomator.autoCreate = mergedConfig.island ? mergedConfig.island.autoCreate : true;
          existingInst.islandAutomator.targetGuiSlot = mergedConfig.island ? mergedConfig.island.guiSlot : 11;
          existingInst.islandAutomator.targetItemKeywords = mergedConfig.island ? mergedConfig.island.guiKeywords : ['oneblock', 'normal', 'create', 'buat'];
        }
        if (existingInst.floorPlacer) {
          existingInst.floorPlacer.config = mergedConfig;
        }
      }
    }
  }
}

// Wire up the controller endpoints for the web server
const dashboardController = {
  start: async (username) => {
    if (username) {
      const botInst = activeBotsMap.get(username);
      if (botInst) botInst.start();
    } else {
      syncBotsFromConfig(); // restarts/starts all enabled bots
    }
  },
  stop: async (username) => {
    if (username) {
      const botInst = activeBotsMap.get(username);
      if (botInst) botInst.stop();
    } else {
      for (const inst of activeBotsMap.values()) {
        inst.stop();
      }
    }
  },
  restart: async (username) => {
    if (username) {
      const botInst = activeBotsMap.get(username);
      if (botInst) botInst.restart();
    } else {
      for (const inst of activeBotsMap.values()) {
        inst.restart();
      }
    }
  },
  getStatus: () => {
    const statuses = [];
    for (const inst of activeBotsMap.values()) {
      statuses.push(inst.getStatus());
    }
    return { bots: statuses };
  },
  dropItem: async (username, slot) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.dropItem(slot);
  },
  detectCoordinates: async (username) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    return await botInst.detectCoordinates();
  },
  sendChat: async (username, message) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.sendChat(message);
  },
  warpToIsland: async (username) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.warpToIsland();
  },
  startFloorPlacer: async (username) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.startFloorPlacer();
  },
  stopFloorPlacer: async (username) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.stopFloorPlacer();
  },
  configureFloorPlacer: async (username, settings) => {
    const botInst = activeBotsMap.get(username);
    if (!botInst) throw new Error(`MCMiner ${username} is offline`);
    await botInst.configureFloorPlacer(settings);
  },
  getConfig: () => {
    return config;
  },
  updateConfig: (newConfig) => {
    for (const key in config) {
      delete config[key];
    }
    Object.assign(config, newConfig);

    // Auto-migrate global template bot to bots array if not present
    if (config.server && config.server.username && config.server.username !== 'YourMinecraftUsername') {
      if (!config.bots) config.bots = [];
      const exists = config.bots.some(b => b.username === config.server.username);
      if (!exists) {
        config.bots.unshift({
          username: config.server.username,
          password: config.authSystem.password,
          proxy: config.proxy || { enabled: false, url: '' },
          enabled: true,
          isMain: true
        });
        try {
          fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
        } catch (e) {
          console.error('[System Error] Failed to save migrated config.json:', e.message);
        }
      }
    }

    try {
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
      console.log('[System] Config successfully saved to disk.');
    } catch (e) {
      console.error('[System Error] Failed to write updated config.json to disk:', e.message);
    }

    console.log('[System] Config in memory dynamically updated. Syncing MCMiner list...');
    syncBotsFromConfig();
  }
};

webServer.init(dashboardController);
webServer.start(process.env.PORT || 3000);

// Global process error catch
process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Unhandled Rejection]', reason);
});

// Initialize and start bots on boot after loading ESM socks-proxy-agent
console.log('[System] Loading socks-proxy-agent library...');
import('socks-proxy-agent')
  .then(m => {
    SocksProxyAgent = m.SocksProxyAgent;
    console.log('[System] SocksProxyAgent loaded successfully.');
    syncBotsFromConfig();
  })
  .catch(err => {
    console.error('[Proxy Error] Failed to load SocksProxyAgent:', err.message);
    console.log('[System] Proceeding to sync MCMiners without proxy capability.');
    syncBotsFromConfig();
  });
