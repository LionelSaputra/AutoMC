/**
 * Mineflayer OneBlock Profit Optimization Bot
 * Main Entry Point
 */

const mineflayer = require('mineflayer');
const fs = require('fs');
const path = require('path');

const ProfitEngine = require('./src/profitEngine');
const InventoryManager = require('./src/inventoryManager');
const Miner = require('./src/miner');
const IslandAutomator = require('./src/islandAutomator');
const MobCombat = require('./src/mobCombat');

const webServer = require('./web/server');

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
  originalLog(...args);
  webServer.appendLog(formatLogMessage(args));
};
console.warn = (...args) => {
  originalWarn(...args);
  webServer.appendLog(formatLogMessage(args));
};
console.error = (...args) => {
  originalError(...args);
  webServer.appendLog(formatLogMessage(args));
};

// Load configuration
const configPath = path.join(__dirname, 'config.json');
const configExamplePath = path.join(__dirname, 'config.example.json');

// Debug: show what files are available in the app directory
try {
  const dirFiles = fs.readdirSync(__dirname);
  originalLog('[Debug] App directory (__dirname):', __dirname);
  originalLog('[Debug] Files in directory:', dirFiles.join(', '));
} catch (e) { originalLog('[Debug] Could not list directory:', e.message); }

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





// Allow Railway/cloud environment variables to override sensitive config values
if (process.env.BOT_HOST)        config.server.host       = process.env.BOT_HOST;
if (process.env.BOT_PORT)        config.server.port       = parseInt(process.env.BOT_PORT, 10);
if (process.env.BOT_USERNAME)    config.server.username   = process.env.BOT_USERNAME;
if (process.env.BOT_OWNER)       config.server.ownerUsername = process.env.BOT_OWNER;
if (process.env.BOT_PASSWORD)    config.authSystem.password = process.env.BOT_PASSWORD;
if (process.env.WEB_PORT)        process.env.PORT         = process.env.WEB_PORT;

let bot = null;
let miner = null;
let mobCombat = null;
let inventoryManager = null;
let islandAutomator = null;
let isReconnecting = false;
let currentWindow = null;

// Realtime parsed stats from server logs
let botProgress = { percent: 0, broken: 0, total: 0 };

// Track active timeouts to prevent memory leaks/overlapping loops on reconnect
let activeTimeouts = [];
function setTimeoutTracked(fn, delay) {
  const t = setTimeout(fn, delay);
  activeTimeouts.push(t);
  return t;
}
function clearAllTimeouts() {
  for (const t of activeTimeouts) {
    clearTimeout(t);
  }
  activeTimeouts = [];
}

function createBot() {
  console.log(`[System] Connecting to ${config.server.host}:${config.server.port} as ${config.server.username}...`);

  bot = mineflayer.createBot({
    host: config.server.host,
    port: config.server.port,
    username: config.server.username,
    auth: config.server.auth || 'offline',
    version: config.server.version || false
  });

  bot.config = config; // Attach config reference

  const profitEngine = new ProfitEngine(config);
  inventoryManager = new InventoryManager(bot, profitEngine, config);
  islandAutomator = new IslandAutomator(bot, config);
  miner = new Miner(bot, inventoryManager, config, islandAutomator);
  mobCombat = new MobCombat(bot);

  let isLoggedIn = false;
  let hasJoinedSubserver = false;
  let hasSentIslandCommand = false;

  // Function to execute auth (register or login)
  const performAuth = () => {
    if (isLoggedIn || !config.authSystem || !config.authSystem.password) return;

    const pass = config.authSystem.password;
    const loginCmd = (config.authSystem.loginCommand || '/login {password}').replace(/{password}/g, pass);

    console.log(`[Auth] Executing auto-login: ${loginCmd.replace(pass, '***')}`);
    bot.chat(loginCmd);
    isLoggedIn = true;
  };

  // 1. Initial Spawn in Server Lobby
  bot.once('spawn', () => {
    console.log(`[System] Initial spawn in server lobby!`);
    performAuth();

    // Send subserver join command (/oneblock)
    if (config.subserver && config.subserver.autoJoin && !hasJoinedSubserver) {
      setTimeoutTracked(() => {
        console.log(`[Subserver] Sending command: ${config.subserver.joinCommand || '/oneblock'}...`);
        bot.chat(config.subserver.joinCommand || '/oneblock');
        hasJoinedSubserver = true;
      }, 3500);
    }
  });

  // Reset island state on every spawn/dimension transfer
  bot.on('spawn', () => {
    if (miner) {
      miner.isOnIsland = false;
    }
    hasSentIslandCommand = false;
  });

  // 2. Helper to warp to Island and start mining once on subserver
  const goToIslandAndMine = () => {
    if (hasSentIslandCommand) return;
    hasSentIslandCommand = true;

    console.log(`[Island] Bot is on subserver! Waiting 3s then sending island command: ${config.island ? config.island.createCommand : '/is'}...`);
    setTimeoutTracked(() => {
      bot.chat(config.island ? config.island.createCommand : '/is');

      // Auto-detect OneBlock position and initiate mining loop
      setTimeoutTracked(() => {
        if (miner) {
          const detectedPos = islandAutomator.autoDetectOneBlock();
          if (detectedPos) {
            miner.setTargetPosition(detectedPos);
          }
          if (!miner.isMining) {
            console.log(`[System] Initiating OneBlock mining loop on island...`);
            miner.start();
          }
        }
        // Start mob combat system
        if (mobCombat) {
          mobCombat.start();
        }
      }, 4000);
    }, 3000);
  };

  // Event: Listen for GUI Windows (Handling OneBlock Realm Selector & Island GUIs)
  bot.on('windowOpen', (window) => {
    currentWindow = window;
    const titleStr = typeof window.title === 'string' ? window.title : JSON.stringify(window.title || '');
    console.log(`[GUI Window Opened] Title: "${titleStr}" | Slots: ${window.slots.length}`);
    
    // Pass GUI window to IslandAutomator for auto-clicking target slots
    islandAutomator.handleGuiWindow(window);
  });

  bot.on('windowClose', () => {
    currentWindow = null;
    console.log(`[GUI Window Closed]`);
  });

  // Helper function to check message for auth prompts and subserver warp notices
  const processSystemText = (text) => {
    const lower = text.toLowerCase();

    // Parse progress OneBlock
    const progressRegex = /Progress:?\s*(\d+)%\s*\((\d+)\/(\d+)\)/i;
    const pMatch = text.match(progressRegex);
    if (pMatch) {
      botProgress.percent = parseInt(pMatch[1], 10);
      botProgress.broken = parseInt(pMatch[2], 10);
      botProgress.total = parseInt(pMatch[3], 10);
    }

    // Check login prompts
    if (!isLoggedIn && config.authSystem && config.authSystem.password) {
      if (lower.includes('please login') || lower.includes('silakan login') || lower.includes('gunakan /login')) {
        performAuth();
      }
    }

    // Detect when successfully transferred to OneBlock subserver
    if (lower.includes('welcome') && lower.includes('oneblock') || lower.includes('joined to alwination') || lower.includes('sending you to oneblock')) {
      goToIslandAndMine();
    }

    // Set isOnIsland once teleport is confirmed
    if (lower.includes('teleported to your island') || lower.includes('welcome to oneblock')) {
      if (miner) {
        miner.isOnIsland = true;
        miner._consecutiveAirTicks = 0;
      }
    }
    // Detect TPA request from owner (e.g. lion3l) and auto-accept
    const owner = config.server.ownerUsername || 'lion3l';
    if (lower.includes('has requested to teleport') || lower.includes('teleport to you') || lower.includes('minta teleport') || lower.includes('tpa')) {
      if (lower.includes(owner.toLowerCase()) || text.includes(owner)) {
        console.log(`[TPA Auto-Accept] TPA request detected from owner "${owner}"! Executing /tpaccept...`);
        bot.chat('/tpaccept');
      }
    }

    // Detect island invite/coop/trust requests from owner and auto-accept
    if (lower.includes('invite') || lower.includes('coop') || lower.includes('trust') || lower.includes('mengundang') || lower.includes('gabung')) {
      if (lower.includes(owner.toLowerCase()) || text.includes(owner)) {
        console.log(`[Island Invite] Detected island team/coop/trust request from owner "${owner}"! Accepting...`);
        bot.chat('/is accept');
        bot.chat('/is coop accept');
        bot.chat('/is team accept');
        bot.chat('/is trust accept');
      }
    }

    // Detect private messages to the bot
    if (lower.includes('-> me') || lower.includes('whispers to you') || lower.includes('membisikkan kepada anda')) {
      if (lower.includes(bot.username.toLowerCase())) return;
      
      const replies = ['ya?', 'oi', 'apa?', 'kenapa?', 'bentar', 'ada apa?'];
      const randomReply = replies[Math.floor(Math.random() * replies.length)];
      const delay = 1500 + Math.floor(Math.random() * 2000);
      
      console.log(`[Conversational Auto-Reply] PM detected. Scheduling reply "${randomReply}" in ${delay}ms...`);
      setTimeoutTracked(() => {
        try {
          bot.chat(randomReply);
        } catch (e) {
          // Ignore chat exceptions
        }
      }, delay);
    }
  };

  // Event: Listen for player chat messages
  bot.on('chat', (username, message) => {
    if (username === bot.username) return;
    console.log(`[Chat] <${username}> ${message}`);

    processSystemText(message);

    // Conversational Auto-Reply to chat mentions
    const lowerMsg = message.toLowerCase();
    const botName = bot.username.toLowerCase();
    if (lowerMsg.includes('bagas') || lowerMsg.includes('ganteng') || lowerMsg.includes(botName)) {
      if (message.startsWith('!')) return;

      const replies = ['ya?', 'oi', 'apa?', 'kenapa?', 'bentar', 'ada apa?'];
      const randomReply = replies[Math.floor(Math.random() * replies.length)];
      const delay = 1500 + Math.floor(Math.random() * 2000);
      
      console.log(`[Conversational Auto-Reply] Chat mentioned bot. Scheduling reply "${randomReply}" in ${delay}ms...`);
      setTimeoutTracked(() => {
        try {
          bot.chat(randomReply);
        } catch (e) {
          // Ignore chat exceptions
        }
      }, delay);
    }

    // Remote Control Commands from Owner Player or Master
    const owner = config.server.ownerUsername || config.server.username;
    if (username === owner || message.startsWith('!')) {
      handleRemoteCommand(message);
    }
  });

  // Event: System messages (Action bar / Title / Server announcements)
  bot.on('message', (jsonMsg) => {
    const text = jsonMsg.toString().trim();
    if (text) {
      console.log(`[Server System] ${text}`);
      processSystemText(text);
    }
  });

  // Event: Bot died - auto respawn and return to island
  bot.on('death', () => {
    console.warn(`[System] Bot died! Auto-respawning...`);
    if (miner) miner.stop();
    if (mobCombat) mobCombat.stop();

    // Manually clear Mineflayer's inventory cache on death to prevent desync
    try {
      if (bot.inventory && bot.inventory.slots) {
        for (let i = 0; i < bot.inventory.slots.length; i++) {
          bot.inventory.slots[i] = null;
        }
      }
      bot.heldItem = null;
    } catch (e) {
      console.warn(`[System Warning] Failed to clear inventory cache on death: ${e.message}`);
    }

    setTimeoutTracked(() => {
      try {
        bot.respawn();
      } catch (e) {}
      // Give server 2s to teleport after respawn, then go back to island
      setTimeoutTracked(() => {
        console.log(`[System] Post-death: sending /back then restarting island routine...`);
        bot.chat('/back');
        hasSentIslandCommand = false;
        setTimeoutTracked(() => {
          goToIslandAndMine();
        }, 3000);
      }, 2000);
    }, 1000);
  });

  // Auto-eat food when hunger drops below 16 (80%)
  bot.on('health', () => {
    try {
      if (bot.food < 16) {
        const foods = bot.inventory.items().filter(item => {
          const n = item.name;
          return n.includes('bread') || n.includes('cooked') || n.includes('apple') ||
                 n.includes('carrot') || n.includes('potato') || n.includes('chicken') ||
                 n.includes('beef') || n.includes('porkchop') || n.includes('mutton') ||
                 n.includes('salmon') || n.includes('cod') || n.includes('rabbit') ||
                 n.includes('melon_slice') || n.includes('sweet_berries') || n.includes('mushroom_stew');
        });
        if (foods.length > 0) {
          bot.equip(foods[0], 'hand').then(() => {
            bot.consume().catch(() => {});
          }).catch(() => {});
        }
      }
    } catch (e) {}
  });

  // Event: Kicked or Disconnected
  bot.on('kicked', (reason) => {
    console.warn(`[System] Kicked from server. Reason:`, reason);
  });

  bot.on('end', () => {
    console.warn(`[System] Connection ended.`);
    if (miner) miner.stop();
    if (mobCombat) mobCombat.stop();
    scheduleReconnect();
  });

  bot.on('error', (err) => {
    console.error(`[System Error] Connection error:`, err.message);
  });
}

/**
 * Remote Control Command Processor
 */
function handleRemoteCommand(message) {
  const parts = message.trim().split(' ');
  const cmd = parts[0].toLowerCase();
  const arg = parts.slice(1).join(' ');

  switch (cmd) {
    case '!cmd':
    case '!run':
      if (arg) {
        console.log(`[Remote Control] Executing in-game command: ${arg}`);
        bot.chat(arg);
      }
      break;

    case '!is':
      console.log(`[Remote Control] Executing /is command...`);
      bot.chat('/is');
      break;

    case '!start':
      console.log(`[Remote Control] Starting miner loop...`);
      if (islandAutomator) {
        const pos = islandAutomator.autoDetectOneBlock();
        if (pos) miner.setTargetPosition(pos);
      }
      miner.start();
      break;

    case '!stop':
      console.log(`[Remote Control] Stopping miner loop...`);
      miner.stop();
      break;

    case '!sell':
      console.log(`[Remote Control] Triggering sell routine...`);
      inventoryManager.processInventory();
      break;

    case '!click':
      const slot = parseInt(parts[1], 10);
      if (currentWindow && !isNaN(slot)) {
        console.log(`[Remote Control] Clicking GUI Slot ${slot}...`);
        bot.clickWindow(slot, 0, 0);
      } else {
        console.log(`[Remote Control] No GUI window open or invalid slot.`);
      }
      break;

    case '!status':
      const fullness = inventoryManager ? inventoryManager.getInventoryFullness().toFixed(1) : 0;
      console.log(`[Status] Mining: ${miner.isMining} | Target Pos: (${miner.oneblockPos.x}, ${miner.oneblockPos.y}, ${miner.oneblockPos.z}) | Inv Fullness: ${fullness}%`);
      break;
  }
}

function scheduleReconnect() {
  if (isReconnecting) return;
  isReconnecting = true;

  // Clean up existing bot socket connection
  if (bot) {
    try {
      console.log(`[Auto-Reconnect] Closing old bot connection...`);
      bot.quit();
    } catch (e) {}
    bot = null;
  }

  // Clear all pending timeouts to prevent lobby/warp overlaps
  clearAllTimeouts();

  const delay = config.strategy.reconnectDelayMs || 10000;
  console.log(`[Auto-Reconnect] Reconnecting in ${delay / 1000} seconds...`);

  setTimeout(() => {
    isReconnecting = false;
    createBot();
  }, delay);
}

const dashboardController = {
  start: async () => {
    if (bot) return;
    isReconnecting = false;
    createBot();
  },
  stop: async () => {
    isReconnecting = true; // prevent auto-reconnect
    clearAllTimeouts();
    if (miner) miner.stop();
    if (mobCombat) mobCombat.stop();
    if (bot) {
      bot.quit();
      bot = null;
    }
    console.log('[System] Bot stopped via dashboard control.');
  },
  restart: async () => {
    console.log('[System] Restarting bot via dashboard control...');
    isReconnecting = true;
    clearAllTimeouts();
    if (miner) miner.stop();
    if (mobCombat) mobCombat.stop();
    if (bot) {
      try { bot.quit(); } catch (e) {}
      bot = null;
    }
    setTimeout(() => {
      isReconnecting = false;
      createBot();
    }, 1000);
  },
  getStatus: () => {
    if (!bot || !bot.inventory) {
      return { running: bot !== null, phase: bot ? 'connecting' : 'offline' };
    }
    const fullness = inventoryManager ? inventoryManager.getInventoryFullness() : 0;
    const items = bot.inventory.items();
    
    // Build slot-by-slot inventory list for UI
    const itemsList = [];
    if (bot.inventory && bot.inventory.slots) {
      for (let slot = 0; slot < bot.inventory.slots.length; slot++) {
        const item = bot.inventory.slots[slot];
        if (item) {
          // Skip armor slots (5-8) and offhand (45) if you want clean main inventory,
          // but showing everything is generally better or we can show slot type.
          itemsList.push({
            slot: slot,
            name: item.name,
            count: item.count,
            displayName: item.displayName || item.name
          });
        }
      }
    }

    return {
      running: true,
      username: bot.username,
      phase: miner && miner.isMining ? 'mining' : 'idle',
      health: bot.health,
      food: bot.food,
      progress: botProgress,
      inventory: {
        used: items.length,
        percent: fullness,
        items: itemsList
      }
    };
  },
  dropItem: async (slot) => {
    if (!bot) throw new Error('Bot is offline');
    const item = bot.inventory.slots[slot];
    if (!item) throw new Error('No item in slot ' + slot);
    
    // Close any open GUI windows first to return inventory to normal state
    if (bot.currentWindow) {
      try {
        bot.closeWindow(bot.currentWindow);
        await new Promise(resolve => setTimeout(resolve, 300));
      } catch (e) {}
    }

    return new Promise((resolve, reject) => {
      bot.tossStack(item, (err) => {
        if (err) {
          console.error(`[Inventory Error] Failed to drop slot ${slot}:`, err.message);
          reject(err);
        } else {
          console.log(`[Inventory] Dropped stack of ${item.name} from slot ${slot} via dashboard.`);
          resolve();
        }
      });
    });
  },
  detectCoordinates: async () => {
    if (!bot) throw new Error('Bot is offline');
    
    // 1. Detect OneBlock Pos mathematically
    let oneblock = { x: 0, y: 99, z: 0 };
    if (islandAutomator) {
      const pos = islandAutomator.autoDetectOneBlock();
      if (pos) {
        oneblock = { x: pos.x, y: pos.y, z: pos.z };
      }
    }
    
    // 2. Scan for chest blocks within 8 blocks of bot
    let chest = { x: 0, y: 0, z: 0 };
    if (bot.findBlock) {
      const chestBlock = bot.findBlock({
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
  },
  sendChat: async (message) => {
    if (!bot) throw new Error('Bot is offline');
    bot.chat(message);
    console.log(`[Web Chat] Sent: "${message}"`);
  },
  warpToIsland: async () => {
    if (!bot) throw new Error('Bot is offline');
    bot.chat('/is');
    console.log(`[Web Action] Forced teleport back to island (/is)`);
  },
  updateConfig: (newConfig) => {
    // Mutate the keys of the existing global config object so that all modules
    // holding its reference (like Miner, InventoryManager, etc.) see updates instantly.
    for (const key in config) {
      delete config[key];
    }
    Object.assign(config, newConfig);
    console.log('[System] Config in memory dynamically updated. Toggles applied instantly!');
  }
};

webServer.init(dashboardController);
webServer.start(3000);

// Global process error catch
process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Unhandled Rejection]', reason);
});

// Start bot
createBot();
