/**
 * Mining Loop Module
 * Handles automated mining of the OneBlock, auto-equip fastest tools, and lag handling.
 */

const vec3 = require('vec3');

class Miner {
  constructor(bot, inventoryManager, config, islandAutomator) {
    this.bot = bot;
    this.inventoryManager = inventoryManager;
    this.config = config;
    this.islandAutomator = islandAutomator;
    this.isMining = false;
    this.miningDelayMs = config.strategy.miningDelayMs || 350;
    this.oneblockPos = vec3(config.oneblock.x, config.oneblock.y, config.oneblock.z);
    this.cobbleGenPos = null;
    this._craftingTablePlaced = false; // session flag: don't retry if already placed/found
    this._chestPlaced = false;         // session flag: don't retry if already placed/found
    this._furnacePlaced = false;       // session flag: don't retry if already placed/found
    this._pickupAttempts = new Map();  // track entity ID -> pickup attempt count to filter ghosts
    this._junkEntityIds = new Set();   // entity IDs of items we deliberately dropped as junk
    this._toolsFullyUpgraded = false;  // set to true once bot has iron/diamond on all tool slots
    this.isOnIsland = false;
    this._consecutiveAirTicks = 0;

    // Initialize overrides immediately
    this.applyMineflayerOverrides();

    // Bind overrides to events to prevent Mineflayer's async plugin initialization from overwriting them
    this.bot.on('inject_allowed', () => this.applyMineflayerOverrides());
    this.bot.on('spawn', () => {
      this.applyMineflayerOverrides();
      this.setupInventorySanitizer();
    });
  }

  applyMineflayerOverrides() {
    // Override canDigBlock to fix Mineflayer 4.x custom enchantment iteration crash
    this.bot.canDigBlock = (block) => {
      if (!block) return false;
      const dist = this.bot.entity.position.distanceTo(block.position);
      return dist <= 5.5;
    };

    // Custom digTime calculator to bypass Mineflayer 4.x / 1.21 registry tags lookup bugs
    this.bot.digTime = (block) => {
      if (!block) return 1000;
      
      const blockHardness = typeof block.hardness === 'number' ? block.hardness : 1.0;
      if (blockHardness === -1) return Infinity; // unbreakable block
      
      // Use currently held item (already equipped), fallback to best tool scan
      const heldItem = this.bot.heldItem || this.getBestToolForBlock(block);
      const heldName = heldItem ? heldItem.name.toLowerCase() : '';
      const blockName = block.name.toLowerCase();

      // Determine correct tool type
      let preferredType = 'pickaxe'; // default to pickaxe for stone/prismarine/coral/terracotta/etc.
      if (
        blockName.includes('wood') || blockName.includes('log') || blockName.includes('plank') ||
        blockName.includes('stairs') && !blockName.includes('stone') ||
        blockName.includes('stem') || blockName.includes('hyphae') ||
        blockName.includes('fence') || blockName.includes('barrel') || blockName.includes('chest') ||
        blockName.includes('crafting_table')
      ) {
        preferredType = 'axe';
      } else if (
        blockName.includes('dirt') || blockName.includes('grass') || blockName.includes('sand') ||
        blockName.includes('gravel') || blockName.includes('clay') || blockName.includes('path') ||
        blockName.includes('snow') || blockName.includes('soul_sand') || blockName.includes('soul_soil')
      ) {
        preferredType = 'shovel';
      }

      // Check if bot is holding the correct tool type
      const hasPreferredTool = heldName.includes(preferredType);
      
      // Determine tool multiplier
      let multiplier = 1.0;
      if (hasPreferredTool) {
        if (heldName.startsWith('wooden_')) multiplier = 2.0;
        else if (heldName.startsWith('stone_')) multiplier = 4.0;
        else if (heldName.startsWith('iron_')) multiplier = 6.0;
        else if (heldName.startsWith('diamond_')) multiplier = 8.0;
        else if (heldName.startsWith('netherite_')) multiplier = 9.0;
        else if (heldName.startsWith('golden_')) multiplier = 12.0;
      }

      // Efficiency enchantment speed boost (compatible with older NBT and newer 1.21 item components)
      let efficiencyBoost = 0;
      if (heldItem) {
        try {
          console.log(`[Enchant Debug] name=${heldItem.name}`);
          if (heldItem.enchants) console.log(`[Enchant Debug] enchants:`, heldItem.enchants);
          if (heldItem.enchantments) console.log(`[Enchant Debug] enchantments:`, heldItem.enchantments);
          if (heldItem.components) console.log(`[Enchant Debug] components:`, heldItem.components);
          if (heldItem.nbt) console.log(`[Enchant Debug] nbt keys:`, Object.keys(heldItem.nbt.value || {}));
        } catch (e) {
          console.log(`[Enchant Debug Error] ${e.message}`);
        }
        let level = 0;

        // 0. Try 1.21 components enchantment parsing directly
        if (heldItem.components) {
          try {
            const enchComp = heldItem.components.find(c => c && c.type === 'enchantments');
            if (enchComp && enchComp.data && Array.isArray(enchComp.data.enchantments)) {
              const eff = enchComp.data.enchantments.find(e => {
                if (!e) return false;
                let name = '';
                if (this.bot.registry && this.bot.registry.enchantments) {
                  const regInfo = this.bot.registry.enchantments[e.id];
                  if (regInfo && regInfo.name) {
                    name = regInfo.name.toLowerCase();
                  }
                }
                const idStr = String(e.id || '').toLowerCase();
                return name.includes('efficiency') || idStr.includes('efficiency') || e.id === 8;
              });
              if (eff) level = eff.level || eff.lvl || 0;
            }
          } catch (e) {}
        }
        
        // 1. Try standard enchants list
        if (heldItem.enchants) {
          try {
            const raw = Array.isArray(heldItem.enchants) 
              ? heldItem.enchants 
              : (typeof heldItem.enchants === 'object' ? Object.values(heldItem.enchants) : []);
            const eff = raw.find(e => {
              if (!e) return false;
              const name = String(e.name || e.id || '').toLowerCase();
              return name.includes('efficiency');
            });
            if (eff) level = eff.lvl || eff.level || 0;
          } catch (e) {}
        }
        
        // 2. Try enchantments fallback
        if (level === 0 && heldItem.enchantments) {
          try {
            const raw = Array.isArray(heldItem.enchantments) 
              ? heldItem.enchantments 
              : (typeof heldItem.enchantments === 'object' ? Object.values(heldItem.enchantments) : []);
            const eff = raw.find(e => {
              if (!e) return false;
              const name = String(e.name || e.id || '').toLowerCase();
              return name.includes('efficiency');
            });
            if (eff) level = eff.lvl || eff.level || 0;
          } catch (e) {}
        }

        // 3. Try NBT tag fallback
        if (level === 0 && heldItem.nbt) {
          try {
            const enchants = heldItem.nbt.value?.Enchantments?.value?.value || [];
            const eff = enchants.find(e => {
              const idVal = String(e.id?.value || '').toLowerCase();
              return idVal.includes('efficiency');
            });
            if (eff) level = eff.lvl?.value || 0;
          } catch (err) {}
        }
        
        if (level > 0 && multiplier > 1.0) {
          efficiencyBoost = level * level + 1;
        }
      }
      
      const totalSpeed = multiplier + efficiencyBoost;

      // Determine matching harvest tier
      let isMatchingHarvest = true;
      if (preferredType === 'pickaxe') {
        if (blockName.includes('diamond') || blockName.includes('emerald') || blockName.includes('redstone') || blockName.includes('gold')) {
          if (!heldName.startsWith('iron_') && !heldName.startsWith('diamond_') && !heldName.startsWith('netherite_')) {
            isMatchingHarvest = false;
          }
        }
        if (blockName.includes('obsidian')) {
          if (!heldName.startsWith('diamond_') && !heldName.startsWith('netherite_')) {
            isMatchingHarvest = false;
          }
        }
      }

      const matchingMultiplier = isMatchingHarvest ? 30.0 : 100.0;
      let blockBreakingDelta = totalSpeed / blockHardness / matchingMultiplier;
      
      if (blockBreakingDelta >= 1.0) return 0;
      const ticks = Math.ceil(1.0 / blockBreakingDelta);
      
      // Dynamic buffer: stone/cobble doesn't need buffer (50ms buffer), ores need 300ms
      let buffer = 50;
      if (blockName.includes('ore')) {
        buffer = 300;
      }
      
      const time = ticks * 50 + buffer;
      return time;
    };
  }

  setupInventorySanitizer() {
    if (!this.bot.inventory) return;

    const sanitize = (item) => {
      if (!item || item._sanitized) return;

      Object.defineProperty(item, 'enchants', {
        get() {
          let raw = [];
          try {
            const protoGetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(item), 'enchants')?.get;
            if (protoGetter) {
              raw = protoGetter.call(item);
            }
          } catch (e) {}

          if (!raw || raw.length === 0) {
            try {
              if (item.components) {
                const enchComp = item.components.find(c => c && c.type === 'enchantments');
                if (enchComp && enchComp.data) {
                  if (Array.isArray(enchComp.data)) {
                    raw = enchComp.data;
                  } else if (enchComp.data.levels) {
                    raw = Object.entries(enchComp.data.levels).map(([id, lvl]) => ({
                      name: id.replace('minecraft:', ''),
                      lvl
                    }));
                  } else if (Array.isArray(enchComp.data.enchantments)) {
                    raw = enchComp.data.enchantments.map(e => {
                      if (!e) return null;
                      let name = '';
                      if (this.bot.registry && this.bot.registry.enchantments) {
                        const regInfo = this.bot.registry.enchantments[e.id];
                        if (regInfo && regInfo.name) {
                          name = regInfo.name.replace('minecraft:', '');
                        }
                      }
                      if (!name) {
                        const idMap = {
                          8: 'efficiency',
                          13: 'unbreaking',
                          23: 'silk_touch',
                          25: 'fortune',
                          40: 'mending'
                        };
                        name = idMap[e.id] || `enchant_${e.id}`;
                      }
                      return {
                        name,
                        lvl: e.level || e.lvl || 1
                      };
                    }).filter(Boolean);
                  }
                }
              }
            } catch (e) {}
          }

          if (!raw || raw.length === 0) {
            try {
              if (item.nbt) {
                const enchants = item.nbt.value?.Enchantments?.value?.value || [];
                raw = enchants.map(e => ({ name: String(e.id?.value || '').replace('minecraft:', ''), lvl: e.lvl?.value || 1 }));
              }
            } catch (e) {}
          }

          if (!raw) return [];
          const arr = Array.isArray(raw) ? raw : Object.values(raw);
          return arr
            .filter(e => e !== null && e !== undefined)
            .map(e => ({ name: (e.name || e.id || 'unnamed').replace('minecraft:', ''), lvl: e.lvl || e.value || 1 }));
        },
        set(v) {
          // Allow override if needed
        },
        configurable: true,
        enumerable: true
      });

      Object.defineProperty(item, 'enchantments', {
        get() {
          return item.enchants;
        },
        set(v) {
          // Allow override if needed
        },
        configurable: true,
        enumerable: true
      });

      item._sanitized = true;
    };

    // Sanitize all currently loaded slots
    for (const item of this.bot.inventory.slots) {
      sanitize(item);
    }

    // Listen to any updates and sanitize items as they arrive
    this.bot.inventory.on('updateSlot', (slot, oldItem, newItem) => {
      sanitize(newItem);
    });

    const originalItems = this.bot.inventory.items;
    this.bot.inventory.items = function () {
      const list = originalItems.apply(this, arguments);
      list.forEach(sanitize);
      return list;
    };
  }

  setTargetPosition(pos) {
    if (pos) {
      this.oneblockPos = pos;
      console.log(`[Miner] Target OneBlock position updated to (${pos.x}, ${pos.y}, ${pos.z})`);
    }
  }

  /**
   * Starts the main automated mining loop
   */
  async start() {
    if (this.isMining) return;
    this.isMining = true;
    console.log(`[Miner] Mining loop started at target coordinates (${this.oneblockPos.x}, ${this.oneblockPos.y}, ${this.oneblockPos.z})`);

    while (this.isMining) {
      try {
        await this.mineCycle();
      } catch (err) {
        console.error(`[Miner Error] Error during mining cycle:`, err.message);
        await this.sleep(1000);
      }
    }
  }

  /**
   * Stops the mining loop
   */
  stop() {
    this.isMining = false;
    console.log(`[Miner] Mining loop stopped.`);
  }

  /**
   * Single mining cycle: locate block, equip best tool, break block, check inventory.
   */
  async mineCycle() {
    this.applyMineflayerOverrides();
    const bypassIsCheck = this.config.strategy.bypassIsOnIslandCheck || false;
    if (!this.isOnIsland && !bypassIsCheck) {
      await this.sleep(1000);
      return;
    }

    if (this.config.strategy.autoBreak === false) {
      await this.sleep(1000);
      return;
    }

    // Throttled check for potential coordinate typos (5000 block offset) to warn the user
    const checkCoordsDiscrepancy = (val, axis = 'x') => {
      const bp = this.bot.entity.position;
      if (!bp) return;
      
      const currentVal = axis === 'x' ? bp.x : bp.z;
      const diff = Math.abs(val - currentVal);
      
      // If the difference is roughly 5000 blocks, log a throttled warning
      if (diff > 4500 && diff < 5500) {
        const lastWarnKey = `warn_coord_${axis}`;
        if (!this[lastWarnKey] || Date.now() - this[lastWarnKey] > 60000) {
          this[lastWarnKey] = Date.now();
          console.warn(`[Miner Warning] Configured ${axis.toUpperCase()} coordinate (${val}) is ~5000 blocks away from bot's current position (${currentVal.toFixed(1)}). Please verify if your config has a coordinate typo or if the bot is on the wrong subserver/island!`);
        }
      }
    };

    // If a manual standing position is defined in the config, walk to it before searching target blocks
    const standCoords = this.config.strategy.minerStandCoords;
    if (standCoords && this.config.strategy.disablePositionLock !== true) {
      checkCoordsDiscrepancy(standCoords.x, 'x');
      checkCoordsDiscrepancy(standCoords.z, 'z');
      const standPos = vec3(standCoords.x, standCoords.y, standCoords.z);
      const botPos = this.bot.entity.position;
      if (botPos.distanceTo(standPos) > 100) {
        // Too far to walk manually, wait until teleported/transferred there
        const lastFarLog = this._lastFarLog || 0;
        if (Date.now() - lastFarLog > 30000) {
          this._lastFarLog = Date.now();
          console.log(`[Miner Positioning] Stand position at (${standCoords.x}, ${standCoords.y}, ${standCoords.z}) is too far (${botPos.distanceTo(standPos).toFixed(1)} blocks). Waiting to be teleported...`);
        }
        await this.sleep(1000);
        return;
      }
      if (Math.abs(botPos.x - (standPos.x + 0.5)) > 0.40 || Math.abs(botPos.z - (standPos.z + 0.1)) > 0.40 || Math.abs(botPos.y - standPos.y) > 0.5) {
        console.log(`[Miner Positioning] Moving to manual standing position at (${standPos.x + 0.5}, ${standPos.y}, ${standPos.z + 0.1})...`);
        await this.walkTo(standPos.offset(0.5, 0, 0.1), 0.1);
      }
    }

    const farmMode = this.config.strategy.farmMode || 'ONEBLOCK';
    let targetPositions = [];

    if (farmMode === 'COBBLE_GEN') {
      const configCoords = this.config.strategy.cobbleGenCoords;
      if (configCoords) {
        let coordsList = Array.isArray(configCoords) ? configCoords : [configCoords];
        coordsList.forEach(c => {
          checkCoordsDiscrepancy(c.x, 'x');
          checkCoordsDiscrepancy(c.z, 'z');
        });
        targetPositions = coordsList.map(c => vec3(c.x, c.y, c.z));
      } else {
        if (!this.cobbleGenPos) {
          const detected = this.autoDetectCobbleGen();
          if (detected) {
            this.cobbleGenPos = detected;
          }
        }
        if (this.cobbleGenPos) {
          targetPositions = [this.cobbleGenPos];
        }
      }
    } else {
      checkCoordsDiscrepancy(this.oneblockPos.x, 'x');
      checkCoordsDiscrepancy(this.oneblockPos.z, 'z');
      targetPositions = [vec3(this.oneblockPos.x, this.oneblockPos.y, this.oneblockPos.z)];
    }

    if (targetPositions.length === 0) {
      await this.sleep(250);
      return;
    }

    // Diagnostics Throttled Log
    if (!this._lastDebugTime || Date.now() - this._lastDebugTime > 8000) {
      this._lastDebugTime = Date.now();
      const firstBlock = targetPositions[0] ? this.bot.blockAt(targetPositions[0]) : null;
      const bp = this.bot.entity.position;
      const flooredPos = `(${Math.floor(bp.x)}, ${Math.floor(bp.y)}, ${Math.floor(bp.z)})`;
      console.log(`[Miner Debug] Bot Pos: ${flooredPos} (Float: ${bp.x.toFixed(2)}, ${bp.y.toFixed(2)}, ${bp.z.toFixed(2)}) | Target: ${targetPositions.map(p => `(${p.x},${p.y},${p.z})`).join('; ')} | First Block: ${firstBlock ? firstBlock.name : 'null'}`);
      
      try {
        if (targetPositions.length > 0) {
          const mainTarget = targetPositions[0];
          console.log(`[Miner Block Scan (Y=${mainTarget.y})]`);
          for (let z = mainTarget.z - 4; z <= mainTarget.z + 4; z++) {
            let line = `  Z=${z}: `;
            for (let x = mainTarget.x - 4; x <= mainTarget.x + 4; x++) {
              const b = this.bot.blockAt(vec3(x, mainTarget.y, z));
              line += `X${x}:${b ? b.name.replace('_block', '').replace('_ore', '') : 'null'} `;
            }
            console.log(line);
          }
        }
      } catch (e) {
        console.log(`[Miner Block Scan Error] ${e.message}`);
      }
    }

    // Safety check: if bot fell into void (Y < 10), execute teleport recovery immediately
    if (this.bot.entity.position.y < 10) {
      console.log('[Miner Recovery] Bot fell into void (Y < 10). Teleporting back with /is...');
      this.bot.chat('/is');
      await this.sleep(4000);
      return;
    }

    // Find the first target position that contains a solid block and is within reach (<= 4.25 blocks)
    let targetPos = null;
    let block = null;

    const eyePos = this.bot.entity.position.offset(0, 1.6, 0);
    for (const pos of targetPositions) {
      const blockCenter = pos.offset(0.5, 0.5, 0.5);
      if (eyePos.distanceTo(blockCenter) > 4.25) {
        continue; // Skip out-of-reach blocks
      }
      
      const b = this.bot.blockAt(pos);
      if (b && b.name !== 'air' && b.name !== 'cave_air' && b.name !== 'void_air' && !b.name.includes('water') && !b.name.includes('lava')) {
        targetPos = pos;
        block = b;
        break;
      }
    }

    // If all target blocks are air (or no solid block found)
    if (!block) {
      if (farmMode === 'ONEBLOCK') {
        targetPos = targetPositions[0];
        block = this.bot.blockAt(targetPos);

        this._consecutiveAirTicks = (this._consecutiveAirTicks || 0) + 1;
        if (this._consecutiveAirTicks > 16) { // 16 * 250ms = 4 seconds
          console.log('[Miner Recovery] OneBlock block stuck as air for 4s. Teleporting back with /is to refresh chunks...');
          this.bot.chat('/is');
          this._consecutiveAirTicks = 0;
          await this.sleep(4000);
          return;
        }

        if (this.islandAutomator) {
          const newPos = this.islandAutomator.autoDetectOneBlock(this.oneblockPos);
          if (newPos) {
            this.oneblockPos = newPos;
            block = this.bot.blockAt(newPos);
            targetPos = newPos;
          }
        }
      } else {
        // In Cobble Gen mode, the block is regenerating. Wait for a solid block to appear.
        await this.sleep(150);
        return;
      }

      if (!block || block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air' || block.name.includes('water') || block.name.includes('lava')) {
        await this.sleep(250);
        return;
      }
    }

    this._consecutiveAirTicks = 0; // reset on valid block

    // If no manual standing position, check if bot is directly on target position
    if (!this.config.strategy.minerStandCoords && this.config.strategy.disablePositionLock !== true) {
      const currentBotPos = this.bot.entity.position;
      if (Math.floor(currentBotPos.x) === targetPos.x && Math.floor(currentBotPos.z) === targetPos.z) {
        const safePos = this.findSafeStandingPosition(targetPos);
        if (safePos) {
          console.log(`[Miner Positioning] Stepping off spawn block onto safe block at (${safePos.x.toFixed(1)}, ${safePos.z.toFixed(1)})...`);
          await this.walkTo(safePos);
        } else {
          console.log(`[Miner Positioning] No safe adjacent block found! Walking backwards slightly...`);
          this.bot.setControlState('back', true);
          await this.sleep(300);
          this.bot.setControlState('back', false);
        }
      }
    }

    // Auto-equip fastest suitable tool
    await this.autoEquipTool(block);

    const originalType = block.type;
    const originalName = block.name;
    const heldItem = this.bot.heldItem;

    // Calculate dig duration using our custom digTime calculator
    let digTimeMs = 1000;
    try {
      console.log(`[Miner Debug Tool] Block: ${block.name}, Held: ${heldItem ? heldItem.name : 'none'}, onGround: ${this.bot.entity.onGround}, isInWater: ${this.bot.entity.isInWater}`);
      digTimeMs = this.bot.digTime(block);
    } catch (e) {
      digTimeMs = 1000;
    }

    const botPos = this.bot.entity.position;
    console.log(`[Miner] Targeting "${originalName}" (Est. dig time: ${digTimeMs}ms, Tool: ${heldItem ? heldItem.name : 'hand'}) | Bot Pos: (${botPos.x.toFixed(2)}, ${botPos.y.toFixed(2)}, ${botPos.z.toFixed(2)})`);

    // Look at target block with a small randomized humanized offset to mimic micro mouse movement
    const offsetX = 0.28 + Math.random() * 0.44;
    const offsetY = 0.30 + Math.random() * 0.40;
    const offsetZ = 0.28 + Math.random() * 0.44;
    await this.bot.lookAt(block.position.offset(offsetX, offsetY, offsetZ), true);

    // Micro head-bob: slightly adjust gaze 1-2 times before starting dig (mimics human gaze adjustment)
    const bobCount = Math.random() < 0.4 ? 1 : 0;
    for (let b = 0; b < bobCount; b++) {
      const bx = 0.28 + Math.random() * 0.44;
      const by = 0.28 + Math.random() * 0.44;
      const bz = 0.28 + Math.random() * 0.44;
      await this.sleep(60 + Math.floor(Math.random() * 80));
      await this.bot.lookAt(block.position.offset(bx, by, bz), true);
    }

    const startTime = Date.now();
    let isDigging = true;

    // Randomize swing interval per-break (80ms - 180ms) so pattern analysis fails
    const swingMs = 80 + Math.floor(Math.random() * 100);
    const swingInterval = setInterval(() => {
      if (isDigging) {
        try {
          this.bot.swingArm();
          if (this.bot._client && typeof this.bot._client.write === 'function') {
            this.bot._client.write('arm_animation', { hand: 0 });
          }
        } catch (e) {
          // Ignore swing glitches
        }
      } else {
        clearInterval(swingInterval);
      }
    }, swingMs);

    let digTimeout;
    let blockCheckInterval;
    // On OneBlock servers the broken block is never replaced with air — it immediately
    // becomes the next block. Mineflayer's digPromise only resolves when block→air,
    // so we wrap everything in our own Promise that resolves as soon as the block
    // name changes (ore gone) OR rejects on timeout.
    let isBroken = false;
    try {
      await new Promise((resolveOuter, rejectOuter) => {
        blockCheckInterval = setInterval(() => {
          // Use block NAME (not type/state ID) — blocks like redstone_ore change their
          // state ID (lit=true vs lit=false) while being mined without being a different block.
          const targetBlock = this.bot.blockAt(targetPos);
          if (!targetBlock || targetBlock.name !== originalName) {
            // Only resolve if we have been digging for at least 95% of digTimeMs,
            // or if the block has genuinely been replaced by a non-air block on the server.
            // This prevents false successes from client-side prediction setting block to air.
            const elapsed = Date.now() - startTime;
            const isGenuineNewBlock = targetBlock && targetBlock.name !== 'air' && targetBlock.name !== 'cave_air' && targetBlock.name !== 'void_air';
            if (isGenuineNewBlock || elapsed >= digTimeMs * 0.95) {
              clearInterval(blockCheckInterval);
              blockCheckInterval = null;
              isBroken = true;
              resolveOuter();
              return;
            }
          }
        }, 20);

        // Dig timeout: if block never changes within digTimeMs + grace, give up.
        digTimeout = setTimeout(() => {
          this.bot.stopDigging();
          rejectOuter(new Error('Digging timed out'));
        }, digTimeMs + 2500);

        // Start the actual dig. We pass 'ignore' so Mineflayer doesn't try to look.
        // We don't await or race this — our blockCheckInterval drives completion.
        this.bot.dig(block, 'ignore').catch(() => {
          // Mineflayer may reject when we call stopDigging on timeout — ignore.
        });
      });
    } catch (digErr) {
      if (digErr.message && digErr.message.includes('timed out')) {
        this._consecutiveTimeouts = (this._consecutiveTimeouts || 0) + 1;
        if (this._consecutiveTimeouts >= 3) {
          console.warn('[Miner Recovery] 3 consecutive dig timeouts. Teleporting back with /is...');
          this.bot.chat('/is');
          this._consecutiveTimeouts = 0;
          await this.sleep(4000);
          return;
        }
      }
    } finally {
      clearTimeout(digTimeout);
      if (blockCheckInterval) clearInterval(blockCheckInterval);
      isDigging = false;
      clearInterval(swingInterval);
      // Make sure any pending dig is stopped cleanly if we're not already resolved.
      if (!isBroken) {
        try { this.bot.stopDigging(); } catch (_) {}
      }
    }

    if (isBroken) {
      this._consecutiveTimeouts = 0;
      console.log(`[Miner SUCCESS] Block "${originalName}" broken! (Time: ${Date.now() - startTime}ms)`);
    }

    if (isBroken) {
      // Always attempt to pick up nearby drops after breaking a block.
      // Even if inventory is nearly full, collect what we can before deposit.
      if (this.config.strategy.autoCollect !== false) {
        await this.collectNearbyItems();
      }
      // Re-equip tool immediately after collecting so bot doesn't hold a block
      // when interacting with crafting tables / chests next
      await this.ensureSafeHeldItem();
    }

    // Auto-craft, auto-place chest/crafting table/furnace and auto-smelt conditionally controlled by config
    if (this.config.strategy.autoCraft !== false) {
      await this.autoCraftCraftingTable();
      await this.autoCraftTools();
      await this.autoCraftFurnace();
      await this.autoCraftChest();
    }
    
    if (this.config.strategy.autoPlace !== false) {
      await this.autoPlaceCraftingTable();
      await this.autoPlaceFurnace();
      await this.autoPlaceChest();
    }
    
    if (this.config.strategy.autoSmelt !== false) {
      await this.autoSmelt();
    }
    
    await this.ensureSafeHeldItem();
    if (this.config.strategy.autoEat !== false) {
      await this.autoEat();
    }

    // --- Junk entity tracking via snapshot diff ---
    // Snapshot ALL currently known entity IDs before trash phase
    const entitySnapshotBefore = new Set(Object.keys(this.bot.entities).map(Number));

    const preManageFullness = this.inventoryManager.getInventoryFullness();
    await this.inventoryManager.checkAndManage();
    const postManageFullness = this.inventoryManager.getInventoryFullness();

    // After depositing/selling, pick up any ore drops that were previously skipped
    // because the inventory was full. Now that space is freed, collect them.
    if (this.config.strategy.autoCollect !== false && (postManageFullness < preManageFullness || postManageFullness < 80)) {
      await this.collectNearbyItems();
    }

    // If items were dropped, wait for server to send entity spawn packets, then diff
    if (postManageFullness < preManageFullness) {
      await this.sleep(500); // wait for server to deliver entity spawn packets
      const botPos = this.bot.entity.position;
      for (const [idStr, entity] of Object.entries(this.bot.entities)) {
        const id = Number(idStr);
        if (!entitySnapshotBefore.has(id) &&
            entity && (entity.name === 'item' || entity.type === 'object') &&
            entity.position && entity.position.distanceTo(botPos) < 8) {
          this._junkEntityIds.add(id);
          console.log(`[Junk Tracker] Marked entity #${id} as junk (won't pickup)`);
        }
      }
    }

    // Prune junk entity IDs that no longer exist (items despawned/picked up by others)
    for (const id of this._junkEntityIds) {
      if (!this.bot.entities[id]) this._junkEntityIds.delete(id);
    }

    // Calculate humanized randomized delay if enabled
    const delay = this.getRandomDelay();
    await this.sleep(delay);
  }

  /**
   * Scans and auto-collects nearby dropped item entities.
   * Radius 7 blocks, max 5 items per cycle, tracks attempts to filter ghost entities.
   */
  async collectNearbyItems() {
    // Same junk list as inventoryManager - never pick these up
    const junkNames = new Set([
      'rotten_flesh', 'poisonous_potato', 'cobweb', 'clay_ball',
      'poppy', 'dandelion', 'sunflower', 'peony', 'allium', 'azure_bluet',
      'tulip', 'oxeye_daisy', 'lilac', 'rose_bush', 'cornflower', 'blue_orchid',
      'wither_rose', 'spore_blossom', 'pink_petals',
      'pumpkin_seeds', 'melon_seeds', 'beetroot_seeds', 'wheat_seeds',
      'tripwire_hook', 'apple', 'sweet_berries', 'glow_berries',
      'oak_sapling', 'spruce_sapling', 'birch_sapling', 'jungle_sapling',
      'acacia_sapling', 'dark_oak_sapling', 'cherry_sapling', 'mangrove_propagule',
      'snowball', 'ice', 'packed_ice', 'blue_ice', 'snow_block',
      'water_bucket', 'lava_bucket', 'bucket',
      'cod_bucket', 'salmon_bucket', 'pufferfish_bucket', 'tropical_fish_bucket', 'tadpole_bucket',
      'bone_meal', 'red_dye', 'map', 'filled_map',
      'ink_sac', 'glow_ink_sac',
      // All non-iron tools are junk (iron is minimum tier)
      'stone_sword', 'stone_axe', 'stone_hoe', 'stone_shovel', 'stone_pickaxe',
      'wooden_sword', 'wooden_axe', 'wooden_pickaxe', 'wooden_shovel', 'wooden_hoe',
      'golden_sword', 'golden_axe', 'golden_pickaxe', 'golden_shovel', 'golden_hoe',
      'iron_hoe',
    ]);


    try {
      const botPos = this.bot.entity.position;
      const deadline = Date.now() + 1800; // max 1.8s total
      let collected = 0;

      const droppedItems = Object.values(this.bot.entities).filter(entity => {
        if (!entity || !entity.position) return false;
        if (entity === this.bot.entity) return false;
        // Skip mobs, players, and armor stands
        if (entity.type === 'mob' || entity.type === 'player' || entity.type === 'orb') return false;
        
        // Accept entity if it looks like a dropped item
        const isItem = entity.name === 'item' ||
                       entity.entityType === 71 ||       // Java 1.21 item entity type
                       entity.type === 'other' ||
                       entity.type === 'object';
        if (!isItem) return false;

        // Skip if we've failed to pick it up 3 times (likely ghost entity)
        const attempts = this._pickupAttempts.get(entity.id) || 0;
        if (attempts >= 3) return false;

        // Skip entity IDs we deliberately dropped as junk
        if (this._junkEntityIds.has(entity.id)) return false;

        // Must be within radius
        if (botPos.distanceTo(entity.position) > 7.0) return false;

        // Safety: never attempt to collect items below floor level (falling in void)
        if (entity.position.y < 98.5) return false;

        // Try to read item name from entity metadata to filter out junk
        if (entity.metadata) {
          for (const meta of Object.values(entity.metadata)) {
            if (meta && typeof meta === 'object' && meta.itemId !== undefined) {
              const itemInfo = this.bot.registry.items[meta.itemId];
              if (itemInfo && junkNames.has(itemInfo.name)) return false;
              break;
            }
          }
        }

        return true;
      });

      // Closest first
      droppedItems.sort((a, b) => botPos.distanceTo(a.position) - botPos.distanceTo(b.position));

      for (const itemEntity of droppedItems) {
        if (Date.now() > deadline || collected >= 5) break;
        if (!itemEntity || !itemEntity.position) continue;

        const attempts = this._pickupAttempts.get(itemEntity.id) || 0;
        this._pickupAttempts.set(itemEntity.id, attempts + 1);
        collected++;

        console.log(`[Auto-Pickup] Walking to item at (${itemEntity.position.x.toFixed(1)}, ${itemEntity.position.y.toFixed(1)}, ${itemEntity.position.z.toFixed(1)})...`);
        await this.bot.lookAt(itemEntity.position, true);
        this.bot.setControlState('forward', true);
        await this.sleep(300);
        this.bot.setControlState('forward', false);
        await this.sleep(50);
      }

      // Clean up attempts for entities that no longer exist
      for (const id of this._pickupAttempts.keys()) {
        if (!this.bot.entities[id]) {
          this._pickupAttempts.delete(id);
        }
      }

    } catch (e) {
      // Ignore entity scan glitches
    }
  }

  /**
   * Generates a Gaussian-like humanized delay between mines.
   * Occasionally inserts a longer "distracted" pause (3-6s) to look AFK-like.
   */
  getRandomDelay() {
    const strat = this.config.strategy || {};
    const min = strat.minMiningDelayMs || 400;
    const max = strat.maxMiningDelayMs || 850;

    // Rare long pause: 2% chance of a 3-6 second idle
    if (Math.random() < 0.02) {
      const idleMs = 3000 + Math.floor(Math.random() * 3000);
      console.log(`[Anti-Detection] Inserting natural idle pause: ${idleMs}ms`);
      return idleMs;
    }

    // Gaussian approximation via sum of randoms (Box-Muller lite)
    let sum = 0;
    for (let i = 0; i < 3; i++) sum += Math.random();
    const gaussian = sum / 3;
    return Math.floor(min + gaussian * (max - min));
  }

  /**
   * Ensures the bot is not holding a placeable block before interacting with containers.
   * If bot holds a block item (cobble, gravel, sand, etc.), equips best available tool instead.
   */
  async ensureSafeHeldItem() {
    try {
      const held = this.bot.heldItem;
      
      let isSafe = false;
      if (held && held.name) {
        const name = held.name.toLowerCase();
        const safeKeywords = ['pickaxe', 'shovel', 'axe', 'sword', 'hoe', 'shears', 'shield', 'bucket', 'helmet', 'chestplate', 'leggings', 'boots'];
        const safeNames = new Set(['bread', 'apple', 'steak', 'cooked_chicken', 'cooked_beef', 'cooked_porkchop', 'carrot', 'potato', 'golden_carrot']);
        isSafe = safeKeywords.some(kw => name.includes(kw)) || safeNames.has(name);
      }

      if (!isSafe) {
        const bestTool = this.getBestToolForBlock(null);
        if (bestTool) {
          if (typeof bestTool.slot === 'number' && bestTool.slot >= 36 && bestTool.slot <= 44) {
            const quickbarSlot = bestTool.slot - 36;
            await this.forceEquipQuickbarSlot(quickbarSlot);
          } else {
            await this.bot.equip(bestTool, 'hand');
          }
          await this.sleep(100);
        }
      }
    } catch (e) {
      // Ignore equip errors
    }
  }

  /**
   * Work-around helper for Mineflayer's internal active slot cache desync.
   * Forces the server to update by changing slot back and forth.
   */
  async forceEquipQuickbarSlot(slot) {
    try {
      const tempSlot = (slot + 1) % 9;
      this.bot.setQuickBarSlot(tempSlot);
      await this.sleep(50);
      this.bot.setQuickBarSlot(slot);
      await this.sleep(50);
    } catch (e) {
      // Ignore slot switch glitches
    }
  }

  /**
   * Safe wrapper for openContainer to prevent infinite hangs.
   * Rejects the promise if windowOpen event is not received within 4000ms.
   */
  async safeOpenContainer(block) {
    return new Promise((resolve, reject) => {
      let resolved = false;
      const onWindowOpen = (win) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          resolve(win);
        }
      };

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          this.bot.removeListener('windowOpen', onWindowOpen);
          reject(new Error('Container open timed out'));
        }
      }, 4000);

      this.bot.once('windowOpen', onWindowOpen);
      this.bot.openContainer(block).catch(err => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          this.bot.removeListener('windowOpen', onWindowOpen);
          reject(err);
        }
      });
    });
  }

  /**
   * Safe wrapper for openFurnace to prevent infinite hangs.
   * Rejects the promise if windowOpen event is not received within 4000ms.
   */
  async safeOpenFurnace(block) {
    return new Promise((resolve, reject) => {
      let resolved = false;
      const onWindowOpen = (win) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          resolve(win);
        }
      };

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          this.bot.removeListener('windowOpen', onWindowOpen);
          reject(new Error('Furnace open timed out'));
        }
      }, 4000);

      this.bot.once('windowOpen', onWindowOpen);
      this.bot.openFurnace(block).catch(err => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          this.bot.removeListener('windowOpen', onWindowOpen);
          reject(err);
        }
      });
    });
  }


  /**
   * Safe wrapper to clear any items stuck on the bot's cursor, throwing them onto the floor.
   */
  async clearStuckCursor() {
    try {
      if (this.bot.inventory && this.bot.inventory.cursor) {
        console.warn(`[Inventory Recovery] Stuck cursor detected (${this.bot.inventory.cursor.name}). Clearing cursor...`);
        // Click outside window (slot -999, button 0, mode 0) to drop the cursor item
        await this.bot.clickWindow(-999, 0, 0);
        await this.sleep(400);
      }
    } catch (e) {
      console.error(`[Inventory Recovery Error] Failed to clear cursor:`, e.message);
    }
  }

  /**
   * Emergency recovery: opens nearby chest to withdraw a replacement pickaxe if bot is missing one.
   */
  async withdrawPickaxeFromChest() {
    try {
      await this.ensureSafeHeldItem();
      const chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel'].includes(block.name),
        maxDistance: 8
      });
      if (!chestBlock) return false;

      console.log(`[Auto-Craft Recovery] Missing pickaxe. Opening chest to search for a replacement pickaxe...`);
      const chest = await this.safeOpenContainer(chestBlock);
      await this.sleep(400);

      const chestItems = chest.containerItems();
      const replacementPick = chestItems.find(item => item && item.name && item.name.includes('pickaxe'));

      if (replacementPick) {
        console.log(`[Auto-Craft Recovery] Found replacement pickaxe "${replacementPick.name}" in chest. Withdrawing...`);
        await chest.withdraw(replacementPick.type, null, 1);
        await this.sleep(300);
        chest.close();
        return true;
      }

      chest.close();
      console.log(`[Auto-Craft Recovery] No replacement pickaxe found in chest.`);
    } catch (e) {
      console.error(`[Auto-Craft Recovery Error] Failed to search/withdraw pickaxe:`, e.message);
    }
    return false;
  }


  /**
   * Auto-equips tool with highest mining speed for target block
   */
  async autoEquipTool(block) {
    try {
      const heldItem = this.bot.heldItem;
      const bestTool = this.getBestToolForBlock(block);

      if (bestTool) {
        if (typeof bestTool.slot === 'number' && bestTool.slot >= 36 && bestTool.slot <= 44) {
          const quickbarSlot = bestTool.slot - 36;
          await this.forceEquipQuickbarSlot(quickbarSlot);
        } else if (!heldItem || heldItem.slot !== bestTool.slot) {
          await this.bot.equip(bestTool, 'hand');
          await this.sleep(150);
        }
      }
    } catch (err) {
      // Ignore tool equip errors if inventory locked temporarily
    }
  }

  /**
   * Selects best tool from inventory for target block.
   * Prioritizes tool type, material tier (netherite > diamond > iron > stone > wood),
   * and Efficiency enchantment levels.
   */
  getBestToolForBlock(block) {
    const items = this.bot.inventory.items();

    const getToolScore = (item) => {
      if (!item) return -1;
      let tierScore = 0;
      const name = item.name || '';
      if (name.includes('netherite'))     tierScore = 6000;
      else if (name.includes('diamond'))   tierScore = 5000;
      else if (name.includes('iron'))      tierScore = 4000;
      else if (name.includes('stone'))     tierScore = 3000;
      else if (name.includes('golden'))    tierScore = 2000;
      else if (name.includes('wooden'))    tierScore = 1000;

      let effLvl = 0;
      if (item.enchants && Array.isArray(item.enchants)) {
        const eff = item.enchants.find(e => e.name === 'efficiency' || e.name === 'efficiency_enchantment');
        if (eff) effLvl = eff.lvl || 0;
      }
      return tierScore + effLvl;
    };

    const sortTools = (a, b) => getToolScore(b) - getToolScore(a);

    // If no block specified, just return best available pickaxe
    if (!block) {
      const picks = items.filter(item => item && item.name && item.name.includes('pickaxe')).sort(sortTools);
      if (picks.length > 0) return picks[0];
      const axes = items.filter(item => item && item.name && item.name.includes('_axe') && !item.name.includes('hoe')).sort(sortTools);
      if (axes.length > 0) return axes[0];
      return null;
    }

    const name = (block.name || '').toLowerCase();

    // Determine ideal tool type for this block
    let preferredToolType = 'pickaxe'; // DEFAULT: pickaxe is best for most unknown blocks

    if (
      name.includes('wood') || name.includes('log') || name.includes('plank') ||
      name.includes('stairs') && !name.includes('stone') ||
      name.includes('stem') || name.includes('hyphae') ||
      name.includes('fence') || name.includes('_door') ||
      name.includes('barrel') || name.includes('chest') || name.includes('bookshelf') ||
      name.includes('sign') || name.includes('banner') || name.includes('note_block') ||
      name.includes('jukebox') || name.includes('crafting_table') || name.includes('piston')
    ) {
      preferredToolType = 'axe';
    } else if (
      name.includes('dirt') || name.includes('grass') || name.includes('sand') ||
      name.includes('gravel') || name.includes('clay') || name.includes('path') ||
      name.includes('snow') || name.includes('soul_sand') || name.includes('soul_soil') ||
      name.includes('podzol') || name.includes('mycelium') || name.includes('farmland')
    ) {
      preferredToolType = 'shovel';
    }

    // Try to find best tool matching the preferred type
    const matchingTools = items.filter(item =>
      item && item.name &&
      item.name.includes('_' + preferredToolType)
    ).sort(sortTools);

    if (matchingTools.length > 0) {
      return matchingTools[0];
    }

    // Fallback: if no preferred-type tool found, try any pickaxe (safest for hard blocks)
    const picks = items.filter(item =>
      item && item.name && item.name.includes('pickaxe')
    ).sort(sortTools);

    if (picks.length > 0) {
      return picks[0];
    }

    // Last resort: any tool that isn't a hoe
    const fallbackTools = items.filter(item =>
      item && item.name && (
        item.name.includes('pickaxe') ||
        item.name.includes('axe') ||
        item.name.includes('shovel')
      ) && !item.name.includes('hoe')
    ).sort(sortTools);

    return fallbackTools.length > 0 ? fallbackTools[0] : null;
  }

  findSafeStandingPosition(targetPos = null) {
    const centerPos = targetPos || this.oneblockPos;
    if (!centerPos) return null;
    const offsets = [
      vec3(0, 0, 1),
      vec3(0, 0, -1),
      vec3(1, 0, 0),
      vec3(-1, 0, 0),
      vec3(1, 0, 1),
      vec3(-1, 0, 1),
      vec3(1, 0, -1),
      vec3(-1, 0, -1)
    ];

    for (const offset of offsets) {
      const floorPos = centerPos.plus(offset);
      const floorBlock = this.bot.blockAt(floorPos);
      if (floorBlock && floorBlock.name !== 'air' && !floorBlock.name.includes('air') && !floorBlock.name.includes('water') && !floorBlock.name.includes('lava')) {
        const standPos = floorPos.offset(0.5, 1.0, 0.5);
        // Ensure head space is clear
        const headBlock = this.bot.blockAt(standPos.offset(0, 1, 0));
        if (!headBlock || headBlock.name === 'air' || headBlock.name.includes('air')) {
          return standPos;
        }
      }
    }
    return null;
  }

  /**
   * Moves the bot to the specified target position by looking and walking forward
   */
  async walkTo(targetPos, customThreshold = null) {
    const threshold = customThreshold !== null ? customThreshold : 0.25;
    const startTime = Date.now();
    let lastPos = this.bot.entity.position.clone();
    let stuckTicks = 0;
    
    this.bot.setControlState('jump', false);
    
    while (Date.now() - startTime < 2500) { // extended to 2.5s
      const pos = this.bot.entity.position;
      const dx = targetPos.x - pos.x;
      const dz = targetPos.z - pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < threshold) {
        break;
      }

      // Check if we are stuck (not moving much)
      const movedDist = pos.distanceTo(lastPos);
      if (movedDist < 0.05) {
        stuckTicks++;
        if (stuckTicks > 4) { // stuck for ~200ms
          this.bot.setControlState('jump', true);
          await this.sleep(80);
          this.bot.setControlState('jump', false);
          stuckTicks = 0;
        }
      } else {
        stuckTicks = 0;
      }
      lastPos = pos.clone();
      
      await this.bot.lookAt(targetPos.offset(0, 0.5, 0), true);
      this.bot.setControlState('forward', true);
      await this.sleep(50);
    }
    this.bot.setControlState('forward', false);
    this.bot.setControlState('jump', false);
  }

  /**
   * Safe placement helper: places blockItem adjacent to targetPos.
   * Searches all 6 neighbor directions for a solid anchor to place against.
   */
  async placeBlockAt(targetPos, blockItem) {
    try {
      const botPos = this.bot.entity.position;
      const dx = Math.abs(targetPos.x + 0.5 - botPos.x);
      const dz = Math.abs(targetPos.z + 0.5 - botPos.z);
      const dy = Math.abs(targetPos.y + 0.5 - botPos.y);

      // Skip if bot would be inside the block (collision rejection)
      if (dx < 0.6 && dz < 0.6 && dy < 1.8) {
        return false;
      }

      // Directions: below, north, south, east, west, above
      const offsets = [
        { vec: vec3(0, -1, 0), face: vec3(0, 1, 0) },
        { vec: vec3(0, 0, -1), face: vec3(0, 0, 1) },
        { vec: vec3(0, 0, 1), face: vec3(0, 0, -1) },
        { vec: vec3(1, 0, 0), face: vec3(-1, 0, 0) },
        { vec: vec3(-1, 0, 0), face: vec3(1, 0, 0) },
        { vec: vec3(0, 1, 0), face: vec3(0, -1, 0) }
      ];

      for (const offset of offsets) {
        const neighborPos = targetPos.plus(offset.vec);
        const neighborBlock = this.bot.blockAt(neighborPos);
        if (!neighborBlock || neighborBlock.name === 'air' || neighborBlock.name.includes('air')) continue;

        try {
          await this.bot.equip(blockItem, 'hand');

          // Randomized face offset to mimic human imprecision (anti-pattern detection)
          const fx = 0.25 + Math.random() * 0.5;
          const fy = 0.25 + Math.random() * 0.5;
          const fz = 0.25 + Math.random() * 0.5;
          await this.bot.lookAt(neighborBlock.position.offset(fx, fy, fz), true);

          // Pre-placement jitter delay (80-250ms) - mimics human reaction/aim time
          await this.sleep(80 + Math.floor(Math.random() * 170));

          const placePromise = this.bot.placeBlock(neighborBlock, offset.face);
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Placement timed out')), 800)
          );

          await Promise.race([placePromise, timeoutPromise]);
          console.log(`[Auto-Builder] Placed "${blockItem.name}" at (${targetPos.x}, ${targetPos.y}, ${targetPos.z})`);

          // Post-placement verification: wait 150ms to verify if the server accepted it
          await this.sleep(150);
          const checkBlock = this.bot.blockAt(targetPos);
          if (!checkBlock || checkBlock.name === 'air' || checkBlock.name.includes('air')) {
            console.warn(`[Auto-Builder Warning] Block placement at (${targetPos.x}, ${targetPos.y}, ${targetPos.z}) was rejected by server (still air). Blacklisting coordinate.`);
            if (!this._protectedPositions) this._protectedPositions = new Set();
            this._protectedPositions.add(`${targetPos.x},${targetPos.y},${targetPos.z}`);
            return false;
          }

          // Post-placement delay (120-350ms) - human never places instantly then moves
          await this.sleep(120 + Math.floor(Math.random() * 230));
          return true;
        } catch (e) {
          if (e.message === 'Placement timed out') {
            // Try next face direction before giving up
          }
          // Try next neighbor for other errors
        }
      }
      return false;
    } finally {
      await this.ensureSafeHeldItem();
    }
  }




  /**
   * Helper to find a free, valid coordinate on the island to place a container/table.
   * Places at y=oneblockPos.y+1 (ON TOP of the platform floor, same level as bot stands).
   */
  findPlacementPosition() {
    const center = this.oneblockPos;
    const botPos = this.bot.entity.position;
    const placeY = center.y + 1; // 1 block above the floor (where the bot stands)

    const candidates = [
      vec3(center.x,     placeY, center.z + 2),
      vec3(center.x + 2, placeY, center.z),
      vec3(center.x - 2, placeY, center.z),
      vec3(center.x,     placeY, center.z - 2),
      vec3(center.x - 1, placeY, center.z + 2),
      vec3(center.x + 1, placeY, center.z + 2)
    ];

    for (const pos of candidates) {
      // Skip if this coordinate has been blacklisted as protected/unplaceable
      const posKey = `${pos.x},${pos.y},${pos.z}`;
      if (this._protectedPositions && this._protectedPositions.has(posKey)) continue;

      const dx = Math.abs(pos.x + 0.5 - botPos.x);
      const dz = Math.abs(pos.z + 0.5 - botPos.z);
      if (dx < 0.6 && dz < 0.6) continue; // Avoid placing on self

      const floorBlock = this.bot.blockAt(pos.offset(0, -1, 0));
      if (!floorBlock || floorBlock.name === 'air' || floorBlock.name.includes('air')) continue;

      const block = this.bot.blockAt(pos);
      if (block && (block.name === 'air' || block.name.includes('air'))) {
        return pos;
      }
    }
    return null;
  }

  /**
   * Automatically places a chest from inventory onto the island platform if none is nearby.
   * Uses a session flag to avoid retrying every cycle after a confirmed placement.
   */
  async autoPlaceChest() {
    try {
      if (this._chestPlaced) return;
      const items = this.bot.inventory.items();
      const chestItem = items.find(item => item && item.name === 'chest');
      if (!chestItem) return;

      const chestIds = ['chest', 'trapped_chest', 'barrel']
        .map(name => this.bot.registry.blocksByName[name]?.id)
        .filter(id => id !== undefined);

      const existingChest = this.bot.findBlock({
        matching: block => chestIds.includes(block.type),
        maxDistance: 8
      });

      if (existingChest) {
        this._chestPlaced = true;
        return;
      }

      const targetPos = this.findPlacementPosition();
      if (targetPos) {
        console.log(`[Auto-Builder] Placing a chest at (${targetPos.x}, ${targetPos.y}, ${targetPos.z})...`);
        const success = await this.placeBlockAt(targetPos, chestItem);
        if (success) {
          this._chestPlaced = true;
        } else {
          console.warn(`[Auto-Builder Warning] Chest placement failed. Marking chest as placed to avoid loop.`);
          this._chestPlaced = true;
        }
      }
    } catch (e) {
      this._chestPlaced = true;
    }
  }

  /**
   * Automatically crafts a chest from planks using a nearby crafting table
   */
  async autoCraftChest() {
    try {
      await this.ensureSafeHeldItem();
      const items = this.bot.inventory.items();
      const chestItem = items.find(item => item && item.name === 'chest');
      if (chestItem) return;

      const planksCount = items
        .filter(item => item && item.name.includes('_planks'))
        .reduce((sum, item) => sum + item.count, 0);

      if (planksCount < 8) return;

      const craftingTable = this.bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 5
      });
      if (!craftingTable) return;

      console.log(`[Auto-Craft] Crafting a chest using nearby crafting table...`);
      const recipe = this.bot.recipesFor(this.bot.registry.itemsByName['chest'].id, null, 1, craftingTable)[0];
      if (recipe) {
        await this.bot.craft(recipe, 1, craftingTable);
        console.log(`[Auto-Craft] Successfully crafted 1x chest!`);
        await this.sleep(500);
      }
    } catch (err) {
      console.error(`[Auto-Craft Error] Failed to craft chest:`, err.message);
    }
  }

  /**
   * Automatically crafts planks and a crafting table in the personal 2x2 grid if none exists
   */
  async autoCraftCraftingTable() {
    try {
      const items = this.bot.inventory.items();
      const hasTable = items.find(item => item && item.name === 'crafting_table');
      if (hasTable) return true;

      const placedTable = this.bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 6
      });
      if (placedTable) return true;

      let planksCount = items
        .filter(item => item && item.name.includes('_planks'))
        .reduce((sum, item) => sum + item.count, 0);

      if (planksCount < 4) {
        const log = items.find(item => item && (item.name.includes('_log') || item.name.includes('_wood')));
        if (log) {
          const plankName = log.name.replace('_log', '_planks').replace('_wood', '_planks');
          const plankItem = this.bot.registry.itemsByName[plankName];
          if (plankItem) {
            const plankRecipe = this.bot.recipesFor(plankItem.id, null, 1, null)[0];
            if (plankRecipe) {
              console.log(`[Auto-Craft] Crafting ${plankName} from ${log.name} inside 2x2 grid...`);
              await this.bot.craft(plankRecipe, 1, null);
              await this.sleep(300);
            }
          }
        }
      }

      planksCount = this.bot.inventory.items()
        .filter(item => item && item.name.includes('_planks'))
        .reduce((sum, item) => sum + item.count, 0);

      if (planksCount >= 4) {
        console.log(`[Auto-Craft] Crafting a crafting table...`);
        const tableRecipe = this.bot.recipesFor(this.bot.registry.itemsByName['crafting_table'].id, null, 1, null)[0];
        if (tableRecipe) {
          await this.bot.craft(tableRecipe, 1, null);
          console.log(`[Auto-Craft] Successfully crafted crafting table!`);
          await this.sleep(300);
          return true;
        }
      }
    } catch (err) {
      console.warn(`[Auto-Craft Table Error] ${err.message}`);
    }
    return false;
  }

  /**
   * Places a crafted crafting table from inventory onto the island platform.
   * Uses a session flag to avoid retrying every cycle after a confirmed placement.
   */
  async autoPlaceCraftingTable() {
    try {
      if (this._craftingTablePlaced) return;
      const items = this.bot.inventory.items();
      const tableItem = items.find(item => item && item.name === 'crafting_table');
      if (!tableItem) return;

      const tableId = this.bot.registry.blocksByName['crafting_table']?.id;
      const existingTable = tableId !== undefined ? this.bot.findBlock({
        matching: block => block.type === tableId,
        maxDistance: 8
      }) : null;

      if (existingTable) {
        this._craftingTablePlaced = true;
        return;
      }

      const targetPos = this.findPlacementPosition();
      if (targetPos) {
        console.log(`[Auto-Builder] Placing crafting table at (${targetPos.x}, ${targetPos.y}, ${targetPos.z})...`);
        const success = await this.placeBlockAt(targetPos, tableItem);
        if (success) {
          this._craftingTablePlaced = true;
        } else {
          console.warn(`[Auto-Builder Warning] Crafting table placement failed. Marking as placed to avoid loop.`);
          this._craftingTablePlaced = true;
        }
      }
    } catch (e) {
      this._craftingTablePlaced = true;
    }
  }

  /**
   * Emergency recovery: opens nearby chest to withdraw iron ingots if bot is missing a pickaxe.
   */
  async withdrawIronFromChest() {
    try {
      await this.ensureSafeHeldItem();
      const chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel'].includes(block.name),
        maxDistance: 8
      });
      if (!chestBlock) return;

      console.log(`[Auto-Craft Recovery] Missing pickaxe and low iron. Opening chest to withdraw iron ingots...`);
      const chest = await this.safeOpenContainer(chestBlock);
      await this.sleep(400);

      const chestItems = chest.containerItems();
      const ironInChest = chestItems.find(item => item && item.name === 'iron_ingot');

      if (ironInChest && ironInChest.count >= 3) {
        const withdrawCount = Math.min(ironInChest.count, 5);
        console.log(`[Auto-Craft Recovery] Withdrawing ${withdrawCount}x iron_ingot from chest...`);
        await chest.withdraw(ironInChest.type, null, withdrawCount);
        await this.sleep(300);
      } else {
        console.log(`[Auto-Craft Recovery] Not enough iron ingots in chest (found ${ironInChest ? ironInChest.count : 0}).`);
      }

      chest.close();
    } catch (e) {
      console.error(`[Auto-Craft Recovery Error] Failed to withdraw iron from chest:`, e.message);
    }
  }

  /**
   * Scans and auto-detects a cobble generator block by checking for cobblestone/stone/ores
   * adjacent to both water and lava.
   */
  autoDetectCobbleGen() {
    const searchBlocks = [
      'cobblestone', 'stone', 'coal_ore', 'iron_ore', 'gold_ore', 
      'redstone_ore', 'lapis_ore', 'diamond_ore', 'emerald_ore', 'copper_ore',
      'deepslate_coal_ore', 'deepslate_iron_ore', 'deepslate_gold_ore', 
      'deepslate_redstone_ore', 'deepslate_lapis_ore', 'deepslate_diamond_ore', 
      'deepslate_emerald_ore', 'deepslate_copper_ore'
    ];
    
    try {
      const block = this.bot.findBlock({
        matching: (b) => {
          if (!searchBlocks.includes(b.name)) return false;

          // Ensure the block is open from above (not a wall/frame block covered by other solid blocks)
          const blockAbove = this.bot.blockAt(b.position.offset(0, 1, 0));
          const hasAirAbove = !blockAbove || ['air', 'cave_air', 'void_air'].includes(blockAbove.name);
          if (!hasAirAbove) return false;

          const neighbors = [
            this.bot.blockAt(b.position.offset(1, 0, 0)),
            this.bot.blockAt(b.position.offset(-1, 0, 0)),
            this.bot.blockAt(b.position.offset(0, 0, 1)),
            this.bot.blockAt(b.position.offset(0, 0, -1)),
            this.bot.blockAt(b.position.offset(0, 1, 0)),
            this.bot.blockAt(b.position.offset(0, -1, 0))
          ];
          
          const hasWater = neighbors.some(n => n && n.name.includes('water'));
          const hasLava = neighbors.some(n => n && n.name.includes('lava'));
          return hasWater && hasLava;
        },
        maxDistance: 8
      });

      if (block) {
        console.log(`[Auto-Detect Cobble Gen] Found active generator block at: ${block.position}`);
        return block.position;
      }
    } catch (e) {
      // Ignore scan errors
    }
    return null;
  }

  /**
   * Emergency recovery: opens nearby chest to withdraw wood materials (logs, planks, or sticks) if bot lacks pickaxe sticks.
   */
  async withdrawWoodFromChest() {
    try {
      await this.ensureSafeHeldItem();
      const chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel'].includes(block.name),
        maxDistance: 8
      });
      if (!chestBlock) return;

      console.log(`[Auto-Craft Recovery] Missing stick materials. Opening chest to withdraw wood...`);
      const chest = await this.safeOpenContainer(chestBlock);
      await this.sleep(400);

      const chestItems = chest.containerItems();
      const stickInChest = chestItems.find(item => item && item.name === 'stick');
      const planksInChest = chestItems.find(item => item && item.name.includes('_planks'));
      const logInChest = chestItems.find(item => item && item.name.includes('_log'));

      if (stickInChest && stickInChest.count >= 2) {
        const withdrawCount = Math.min(stickInChest.count, 8);
        console.log(`[Auto-Craft Recovery] Withdrawing ${withdrawCount}x stick from chest...`);
        await chest.withdraw(stickInChest.type, null, withdrawCount);
        await this.sleep(300);
      } else if (planksInChest && planksInChest.count >= 2) {
        const withdrawCount = Math.min(planksInChest.count, 8);
        console.log(`[Auto-Craft Recovery] Withdrawing ${withdrawCount}x ${planksInChest.name} from chest...`);
        await chest.withdraw(planksInChest.type, null, withdrawCount);
        await this.sleep(300);
      } else if (logInChest && logInChest.count >= 1) {
        const withdrawCount = Math.min(logInChest.count, 4);
        console.log(`[Auto-Craft Recovery] Withdrawing ${withdrawCount}x ${logInChest.name} from chest...`);
        await chest.withdraw(logInChest.type, null, withdrawCount);
        await this.sleep(300);
      } else {
        console.log(`[Auto-Craft Recovery] No wood or stick materials found in chest.`);
      }

      chest.close();
    } catch (e) {
      console.error(`[Auto-Craft Recovery Error] Failed to withdraw wood from chest:`, e.message);
    }
  }

  /**
   * Emergency recovery: opens nearby chest to withdraw cobblestone if bot lacks pickaxe.
   */
  async withdrawCobbleFromChest() {
    try {
      await this.ensureSafeHeldItem();
      const chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel'].includes(block.name),
        maxDistance: 8
      });
      if (!chestBlock) return;

      console.log(`[Auto-Craft Recovery] Missing cobblestone. Opening chest to withdraw cobblestone...`);
      const chest = await this.safeOpenContainer(chestBlock);
      await this.sleep(400);

      const chestItems = chest.containerItems();
      const cobbleInChest = chestItems.find(item => item && item.name === 'cobblestone');

      if (cobbleInChest && cobbleInChest.count >= 3) {
        const withdrawCount = Math.min(cobbleInChest.count, 8);
        console.log(`[Auto-Craft Recovery] Withdrawing ${withdrawCount}x cobblestone from chest...`);
        await chest.withdraw(cobbleInChest.type, null, withdrawCount);
        await this.sleep(300);
      } else {
        console.log(`[Auto-Craft Recovery] Not enough cobblestone in chest.`);
      }

      chest.close();
    } catch (e) {
      console.error(`[Auto-Craft Recovery Error] Failed to withdraw cobblestone from chest:`, e.message);
    }
  }

  /**
   * Automatically crafts pickaxe/shovel if missing or broken.
   * Crafts iron tools if materials are available, falls back to stone tools using cobblestone.
   */
  async autoCraftTools() {
    try {
      // Fast-path: if all three tool slots are already iron/diamond, skip entirely.
      // This prevents the bot from looking at the crafting table every mining cycle.
      if (this._toolsFullyUpgraded) return;

      await this.clearStuckCursor();
      await this.ensureSafeHeldItem();
      const items = this.bot.inventory.items();
      
      const hasIronOrBetterPick = items.some(item => item && (item.name === 'iron_pickaxe' || item.name === 'diamond_pickaxe'));
      const hasStonePick = items.some(item => item && item.name === 'stone_pickaxe');
      const hasPickaxe = hasIronOrBetterPick || hasStonePick;

      if (!hasPickaxe) {
        const withdrew = await this.withdrawPickaxeFromChest();
        if (withdrew) {
          const refreshedItems = this.bot.inventory.items();
          const checkIron = refreshedItems.some(item => item && (item.name === 'iron_pickaxe' || item.name === 'diamond_pickaxe'));
          const checkStone = refreshedItems.some(item => item && item.name === 'stone_pickaxe');
          if (checkIron || checkStone) {
            console.log('[Auto-Craft] Replacement pickaxe acquired from chest. Skipping craft.');
            return;
          }
        }
      }

      const hasIronShovel = items.some(item => item && item.name === 'iron_shovel');
      const hasStoneShovel = items.some(item => item && item.name === 'stone_shovel');
      const hasShovel = hasIronShovel || hasStoneShovel;

      const hasIronAxe = items.some(item => item && item.name === 'iron_axe');
      const hasStoneAxe = items.some(item => item && item.name === 'stone_axe');
      const hasAxe = hasIronAxe || hasStoneAxe;

      // All three tools are iron/diamond tier → set flag and skip crafting table lookup
      if (hasIronOrBetterPick && hasIronShovel && hasIronAxe) {
        this._toolsFullyUpgraded = true;
        return;
      }

      // Find nearby crafting table
      const craftingTable = this.bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 8
      });
      if (!craftingTable) return;

      let ironCount = items.reduce((acc, item) => item && item.name === 'iron_ingot' ? acc + item.count : acc, 0);
      let stickCount = items.reduce((acc, item) => item && item.name === 'stick' ? acc + item.count : acc, 0);
      let planksCount = items.reduce((acc, item) => item && item.name.includes('_planks') ? acc + item.count : acc, 0);
      const logItem = items.find(item => item && item.name.includes('_log'));
      const cobbleCount = items.reduce((acc, item) => item && item.name === 'cobblestone' ? acc + item.count : acc, 0);

      // EMERGENCY RECOVERY 1: If we don't have a pickaxe, and we lack sticks/planks/logs: withdraw wood from chest first!
      if (!hasPickaxe && stickCount < 2 && planksCount < 2 && !logItem) {
        await this.withdrawWoodFromChest();
        const refreshedItems = this.bot.inventory.items();
        stickCount = refreshedItems.reduce((acc, item) => item && item.name === 'stick' ? acc + item.count : acc, 0);
        planksCount = refreshedItems.reduce((acc, item) => item && item.name.includes('_planks') ? acc + item.count : acc, 0);
      }

      // EMERGENCY RECOVERY 2: If we don't have a pickaxe and we lack iron, try to get iron from chest
      if (!hasPickaxe && ironCount < 3) {
        await this.withdrawIronFromChest();
        const refreshedItems = this.bot.inventory.items();
        ironCount = refreshedItems.reduce((acc, item) => item && item.name === 'iron_ingot' ? acc + item.count : acc, 0);
      }

      // EMERGENCY RECOVERY 3: If we don't have a pickaxe, lack iron, and lack cobblestone: withdraw cobblestone from chest
      let currentCobbleCount = cobbleCount;
      if (!hasPickaxe && ironCount < 3 && currentCobbleCount < 3) {
        await this.withdrawCobbleFromChest();
        const refreshedItems = this.bot.inventory.items();
        currentCobbleCount = refreshedItems.reduce((acc, item) => item && item.name === 'cobblestone' ? acc + item.count : acc, 0);
      }

      // If we don't have enough sticks but have planks/logs, craft sticks
      if (stickCount < 2) {
        if (planksCount < 2) {
          if (logItem) {
            console.log(`[Auto-Craft] Crafting planks from ${logItem.name} for sticks...`);
            const planksName = logItem.name.replace('_log', '_planks');
            const planksItemId = this.bot.registry.itemsByName[planksName].id;
            const recipe = this.bot.recipesFor(planksItemId, null, 1, null)[0];
            if (recipe) {
              await this.bot.craft(recipe, 1, null);
              await this.sleep(300);
              planksCount = planksCount + 4;
            }
          }
        }

        // Re-locate planks in inventory
        const currentItems = this.bot.inventory.items();
        const planksItem = currentItems.find(item => item && item.name.includes('_planks'));
        if (planksItem && planksCount >= 2) {
          console.log(`[Auto-Craft] Crafting sticks from ${planksItem.name}...`);
          const stickItemId = this.bot.registry.itemsByName['stick'].id;
          const recipe = this.bot.recipesFor(stickItemId, null, 1, null)[0];
          if (recipe) {
            await this.bot.craft(recipe, 1, null);
            await this.sleep(300);
            stickCount = stickCount + 4;
          }
        }
      }

      // Refresh item counts before crafting
      const currentItemsForCraft = this.bot.inventory.items();
      let currentIronCount = currentItemsForCraft.reduce((acc, item) => item && item.name === 'iron_ingot' ? acc + item.count : acc, 0);
      let currentStickCount = currentItemsForCraft.reduce((acc, item) => item && item.name === 'stick' ? acc + item.count : acc, 0);

      // Helper: craft one iron tool if possible
      const craftIronTool = async (toolName, ironNeeded) => {
        if (currentIronCount >= ironNeeded && currentStickCount >= 2) {
          const item = this.bot.registry.itemsByName[toolName];
          if (!item) return false;
          const recipe = this.bot.recipesFor(item.id, null, 1, craftingTable)[0];
          if (recipe) {
            console.log(`[Auto-Craft] Crafting ${toolName}...`);
            await this.bot.craft(recipe, 1, craftingTable);
            console.log(`[Auto-Craft] Successfully crafted 1x ${toolName}!`);
            await this.sleep(300);
            currentIronCount -= ironNeeded;
            return true;
          }
        }
        return false;
      };

      // Helper: craft one stone fallback tool
      const craftStoneTool = async (toolName) => {
        if (currentCobbleCount >= 3 && currentStickCount >= 2) {
          const item = this.bot.registry.itemsByName[toolName];
          if (!item) return false;
          const recipe = this.bot.recipesFor(item.id, null, 1, craftingTable)[0];
          if (recipe) {
            console.log(`[Auto-Craft Fallback] Crafting ${toolName}...`);
            await this.bot.craft(recipe, 1, craftingTable);
            console.log(`[Auto-Craft Fallback] Successfully crafted 1x ${toolName}!`);
            await this.sleep(300);
            return true;
          }
        }
        return false;
      };

      // 1. Craft / Upgrade Pickaxe
      const needIronPick = !hasIronOrBetterPick && currentIronCount >= 3;
      const needStonePick = !hasPickaxe;
      if (needIronPick) {
        await craftIronTool('iron_pickaxe', 3);
      } else if (needStonePick) {
        await craftStoneTool('stone_pickaxe');
      }

      // 2. Craft / Upgrade Shovel
      const needIronShovel = !hasIronShovel && currentIronCount >= 1;
      const needStoneShovel = !hasShovel;
      if (needIronShovel) {
        await craftIronTool('iron_shovel', 1);
      } else if (needStoneShovel) {
        await craftStoneTool('stone_shovel');
      }

      // 3. Craft / Upgrade Axe
      const needIronAxe = !hasIronAxe && currentIronCount >= 3;
      const needStoneAxe = !hasAxe;
      if (needIronAxe) {
        await craftIronTool('iron_axe', 3);
      } else if (needStoneAxe) {
        await craftStoneTool('stone_axe');
      }
      // After any successful crafts, check if now fully upgraded and set the flag
      const finalItems = this.bot.inventory.items();
      const finalIronPick = finalItems.some(i => i && (i.name === 'iron_pickaxe' || i.name === 'diamond_pickaxe'));
      const finalIronShovel = finalItems.some(i => i && (i.name === 'iron_shovel' || i.name === 'diamond_shovel'));
      const finalIronAxe = finalItems.some(i => i && (i.name === 'iron_axe' || i.name === 'diamond_axe'));
      if (finalIronPick && finalIronShovel && finalIronAxe) {
        this._toolsFullyUpgraded = true;
      }
    } catch (err) {
      console.error(`[Auto-Craft Tools Error] Failed to craft tools:`, err.message);
    }
  }

  /**
   * Automatically crafts a furnace from cobblestone using a nearby crafting table.
   */
  async autoCraftFurnace() {
    try {
      await this.ensureSafeHeldItem();
      const items = this.bot.inventory.items();
      const furnaceItem = items.find(item => item && item.name === 'furnace');
      if (furnaceItem) return;

      const cobblestoneCount = items
        .filter(item => item && item.name === 'cobblestone')
        .reduce((sum, item) => sum + item.count, 0);

      if (cobblestoneCount < 8) return;

      const craftingTable = this.bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 8
      });
      if (!craftingTable) return;

      console.log(`[Auto-Craft] Crafting a furnace using nearby crafting table...`);
      const recipe = this.bot.recipesFor(this.bot.registry.itemsByName['furnace'].id, null, 1, craftingTable)[0];
      if (recipe) {
        await this.bot.craft(recipe, 1, craftingTable);
        console.log(`[Auto-Craft] Successfully crafted 1x furnace!`);
        await this.sleep(300);
      }
    } catch (err) {
      console.error(`[Auto-Craft Error] Failed to craft furnace:`, err.message);
    }
  }

  /**
   * Places a crafted furnace from inventory onto the island platform if none is nearby.
   */
  async autoPlaceFurnace() {
    try {
      if (this._furnacePlaced) return;
      const items = this.bot.inventory.items();
      const furnaceItem = items.find(item => item && item.name === 'furnace');
      if (!furnaceItem) return;

      const furnaceId = this.bot.registry.blocksByName['furnace']?.id;
      const existingFurnace = furnaceId !== undefined ? this.bot.findBlock({
        matching: block => block.type === furnaceId,
        maxDistance: 8
      }) : null;

      if (existingFurnace) {
        this._furnacePlaced = true;
        return;
      }

      const targetPos = this.findPlacementPosition();
      if (targetPos) {
        console.log(`[Auto-Builder] Placing a furnace at (${targetPos.x}, ${targetPos.y}, ${targetPos.z})...`);
        const success = await this.placeBlockAt(targetPos, furnaceItem);
        if (success) {
          this._furnacePlaced = true;
        } else {
          console.warn(`[Auto-Builder Warning] Furnace placement failed. Marking as placed to avoid loop.`);
          this._furnacePlaced = true;
        }
      }
    } catch (e) {
      this._furnacePlaced = true;
    }
  }

  /**
   * Accesses a nearby furnace to deposit fuel (coal) and raw ores, and collect smelted ingots.
   * Runs in a non-blocking way (doesn't wait for smelting process).
   * Restricted to run at most once every 60 seconds to avoid GUI spam.
   */
  async autoSmelt() {
    try {
      const now = Date.now();
      if (!this.lastSmeltTime) this.lastSmeltTime = 0;
      if (now - this.lastSmeltTime < 60000) return; // Limit to once per 60s
      this.lastSmeltTime = now;

      await this.ensureSafeHeldItem();

      let items = this.bot.inventory.items();
      const rawOres = ['raw_iron', 'raw_gold', 'iron_ore', 'gold_ore', 'raw_copper', 'copper_ore'];
      let rawItem = items.find(item => item && rawOres.includes(item.name));
      let fuelItem = items.find(item => item && item.name === 'coal');

      // Open chest to withdraw raw ores if we have none in inventory and a chest is nearby
      if (!rawItem) {
        const chestBlock = this.bot.findBlock({
          matching: block => ['chest', 'trapped_chest', 'barrel'].includes(block.name),
          maxDistance: 6
        });
        if (chestBlock) {
          try {
            console.log(`[Auto-Smelt] No raw ores in inventory. Checking chest for raw ores...`);
            const chest = await this.safeOpenContainer(chestBlock);
            await this.sleep(350);
            
            const chestItems = chest.containerItems();
            const oresInChest = chestItems.filter(item => item && rawOres.includes(item.name));
            
            let withdrawn = false;
            for (const ore of oresInChest) {
              const withdrawCount = Math.min(ore.count, 32);
              console.log(`[Auto-Smelt] Withdrawing ${withdrawCount}x ${ore.name} from chest to smelt...`);
              await chest.withdraw(ore.type, null, withdrawCount);
              await this.sleep(300);
              withdrawn = true;
            }
            chest.close();
            await this.sleep(400);
            
            if (withdrawn) {
              // Refresh items in inventory
              items = this.bot.inventory.items();
              rawItem = items.find(item => item && rawOres.includes(item.name));
              fuelItem = items.find(item => item && item.name === 'coal');
            }
          } catch (e) {
            console.error(`[Auto-Smelt Chest Error] Failed to check/withdraw ores:`, e.message);
          }
        }
      }

      const furnaceBlock = this.bot.findBlock({
        matching: block => block.name === 'furnace',
        maxDistance: 8
      });
      if (!furnaceBlock) return;

      // Open furnace GUI
      const furnace = await this.safeOpenFurnace(furnaceBlock);
      await this.sleep(350);

      // 1. Collect output if exists
      const output = furnace.outputItem();
      if (output) {
        console.log(`[Auto-Smelt] Collecting smelted output: ${output.count}x ${output.name}`);
        await furnace.takeOutput();
        await this.sleep(300);
      }

      // 2. Put fuel (coal) if low (less than 3) and there are raw ores to smelt
      const currentFuel = furnace.fuelItem();
      if (rawItem && fuelItem && (!currentFuel || currentFuel.count < 3)) {
        const depositFuelCount = Math.min(fuelItem.count, 4); // Put 4 coal max per interaction
        console.log(`[Auto-Smelt] Putting ${depositFuelCount}x coal into fuel slot...`);
        await furnace.putFuel(fuelItem.type, null, depositFuelCount);
        await this.sleep(300);
      }

      // 3. Put input ore if empty or low (less than 10)
      const currentInput = furnace.inputItem();
      if (rawItem && (!currentInput || currentInput.count < 10)) {
        const depositInputCount = Math.min(rawItem.count, 16); // Put 16 ores max per interaction
        console.log(`[Auto-Smelt] Putting ${depositInputCount}x ${rawItem.name} into input slot...`);
        await furnace.putInput(rawItem.type, null, depositInputCount);
        await this.sleep(300);
      }

      furnace.close();
    } catch (err) {
      console.error(`[Auto-Smelt Error] Furnace smelting interaction failed:`, err.message);
    }
  }

  /**
   * Automatically consumes food from inventory if hunger level drops below 16 (8 bars).
   */
  async autoEat() {
    if (this.bot.food >= 16) return;

    try {
      const items = this.bot.inventory.items();
      const foodPriority = [
        'cooked_porkchop', 'cooked_beef', 'cooked_chicken', 'cooked_mutton', 'baked_potato', 'bread',
        'apple', 'carrot', 'porkchop', 'beef', 'mutton', 'chicken', 'rotten_flesh'
      ];

      let foodItem = null;
      for (const foodName of foodPriority) {
        foodItem = items.find(item => item && item.name === foodName);
        if (foodItem) break;
      }

      if (!foodItem) return;

      console.log(`[Auto-Eat] Hunger level at ${this.bot.food}/20. Eating ${foodItem.name}...`);
      await this.bot.equip(foodItem, 'hand');
      await this.bot.consume();
      console.log(`[Auto-Eat] Finished eating ${foodItem.name}.`);
    } catch (e) {
      console.error(`[Auto-Eat Error] Failed to consume food: ${e.message}`);
    }
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = Miner;
