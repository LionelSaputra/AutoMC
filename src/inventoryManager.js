/**
 * Inventory Manager Module
 * Monitors bot inventory capacity and triggers storage/selling routines.
 */

const vec3 = require('vec3');

class InventoryManager {
  constructor(bot, profitEngine, config) {
    this.bot = bot;
    this.profitEngine = profitEngine;
    this.config = config;
    this.thresholdPercent = config.strategy.inventoryFullnessThresholdPercent || 80;
    this.isProcessing = false;
    this.workingSellCmd = '/sell all'; // Hardcode known working command from server correct usage message
  }

  /**
   * Calculates current inventory usage percentage (excluding hotbar equipment / empty slots)
   */
  getInventoryFullness() {
    // Standard inventory has 36 slots (0-8 hotbar, 9-35 main inv)
    const inventory = this.bot.inventory;
    if (!inventory) return 0;
    const items = inventory.items();
    const usedSlots = items.length;
    const totalSlots = 36; // main inventory capacity

    return (usedSlots / totalSlots) * 100;
  }

  /**
   * Checks if inventory exceeds threshold and executes action if needed
   */
  async checkAndManage() {
    // Always attempt auto-equipping armor
    await this.autoEquipArmor();

    if (this.config.strategy.autoManageInventory === false) {
      return;
    }

    if (this.isProcessing) return;

    const fullness = this.getInventoryFullness();
    console.log(`[Inventory] Fullness: ${fullness.toFixed(1)}% (Threshold: ${this.thresholdPercent}%)`);

    if (fullness >= this.thresholdPercent) {
      const now = Date.now();
      // Enforce a hard 15-second minimum cooldown between processing to prevent infinite loops when completely full
      if (this.lastProcessTime && (now - this.lastProcessTime < 15000)) {
        return;
      }

      const canFreeSlots = (this.config.chest && this.config.chest.enabled) || (this.config.strategy.autoSell !== false);
      const hasEmptySlot = this.bot.inventory.items().length < 36;
      if (this.lastProcessTime && (now - this.lastProcessTime < 45000) && (hasEmptySlot || !canFreeSlots)) {
        return;
      }
      this.lastProcessTime = now;

      this.isProcessing = true;
      console.log(`[Inventory] Threshold reached! Executing profit management routine...`);
      try {
        await this.processInventory();
      } catch (err) {
        console.error(`[Inventory Error] Failed to process inventory:`, err.message);
      } finally {
        this.isProcessing = false;
      }
    }
  }

  /**
   * Auto-equips any armor pieces found in inventory
   */
  async autoEquipArmor() {
    try {
      const items = this.bot.inventory.items();
      for (const item of items) {
        if (!item || !item.name) continue;

        if (item.name.includes('_helmet') || item.name.includes('leather_cap')) {
          if (!this.bot.inventory.slots[5]) await this.bot.equip(item, 'head');
        } else if (item.name.includes('_chestplate') || item.name.includes('leather_tunic')) {
          if (!this.bot.inventory.slots[6]) await this.bot.equip(item, 'torso');
        } else if (item.name.includes('_leggings') || item.name.includes('leather_pants')) {
          if (!this.bot.inventory.slots[7]) await this.bot.equip(item, 'legs');
        } else if (item.name.includes('_boots')) {
          if (!this.bot.inventory.slots[8]) await this.bot.equip(item, 'feet');
        }
      }
    } catch (err) {
      // Ignore equipment lock errors
    }
  }

  /**
   * Drops useless/junk items from inventory.
   * Keeps items that are in pricing config as COMMODITY/RARE or are useful tools/armor.
   */
  async trashUnusedItems() {
    // Items ALWAYS trash: not sellable, not useful for survival
    // NOTE: feather IS sellable ($0.1/ea), egg is KEEP for storage. Do NOT add them here.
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
    ]);

    // All non-iron/diamond tools are junk now (iron is minimum target tier)
    const junkToolPrefixes = [
      'stone_sword', 'stone_axe', 'stone_hoe', 'stone_shovel', 'stone_pickaxe',
      'wooden_sword', 'wooden_axe', 'wooden_pickaxe', 'wooden_shovel', 'wooden_hoe',
      'golden_sword', 'golden_axe', 'golden_pickaxe', 'golden_shovel', 'golden_hoe',
      'iron_hoe', // hoe not useful for mining
    ];

    // --- Phase 1: Collect junk items WITHOUT tossing yet ---
    const junkToToss = [];
    const items = this.bot.inventory.items();
    for (const item of items) {
      if (!item || !item.name) continue;
      const name = item.name.toLowerCase();
      
      let isJunk = junkNames.has(name);
      
      // Smart tool trashing: only trash stone tools if we have an iron/diamond upgrade
      const isJunkToolType = junkToolPrefixes.some(p => name === p);
      if (isJunkToolType) {
        if (name.includes('pickaxe')) {
          const hasBetterPick = items.some(i => i && i.name && (i.name === 'iron_pickaxe' || i.name === 'diamond_pickaxe' || i.name === 'netherite_pickaxe'));
          isJunk = hasBetterPick;
        } else if (name.includes('shovel')) {
          const hasBetterShovel = items.some(i => i && i.name && (i.name === 'iron_shovel' || i.name === 'diamond_shovel' || i.name === 'netherite_shovel'));
          isJunk = hasBetterShovel;
        } else if (name.includes('axe')) {
          const hasBetterAxe = items.some(i => i && i.name && (i.name === 'iron_axe' || i.name === 'diamond_axe' || i.name === 'netherite_axe'));
          isJunk = hasBetterAxe;
        } else {
          isJunk = true; // wood/gold tools, stone swords, hoes are always junk
        }
      }

      if (isJunk) junkToToss.push(item);
    }


    if (junkToToss.length === 0) return;

    // --- Phase 2: Walk to void edge so items fall permanently ---
    const origPos = this.bot.entity.position.clone();
    const origYaw = this.bot.entity.yaw;
    const origPitch = this.bot.entity.pitch;

    const voidEdge = this.findVoidEdge();
    let walkedToEdge = false;

    if (voidEdge) {
      console.log(`[Trash] Walking to void edge at (${voidEdge.standX.toFixed(1)}, ${voidEdge.standZ.toFixed(1)}) to dispose items...`);
      walkedToEdge = await this.walkToVoidEdge(voidEdge);
      if (walkedToEdge) {
        // Look outward over the void, upward at a 45-degree angle (pitch -0.8) to toss over fences
        try { await this.bot.look(voidEdge.lookYaw, -0.8, true); } catch (e) {}
        await this.sleep(200);
      }
    }

    // --- Phase 3: Toss all junk items ---
    for (const item of junkToToss) {
      try {
        // Re-check item still exists in inventory (might have been removed by server)
        const current = this.bot.inventory.items().find(i => i && i.type === item.type);
        if (!current) continue;
        console.log(`[Trash] Dropping into ${walkedToEdge ? 'VOID' : 'floor'}: ${current.count}x ${current.name}`);
        await this.bot.tossStack(current);
        await this.sleep(100);
      } catch (e) {}
    }

    // --- Phase 4: Walk back to original position ---
    if (walkedToEdge) {
      await this.sleep(150);
      await this.walkToVoidEdge({ standX: origPos.x, standZ: origPos.z, lookYaw: origYaw });
      try { await this.bot.look(origYaw, origPitch, true); } catch (e) {}
    }
  }

  /**
   * Scans outward from bot's position to find the nearest void edge.
   * Returns edge info or null if island is surrounded by solid ground.
   * Smartly detects fences/walls/chests (obstacles) and stops before them to throw over them.
   */
  findVoidEdge() {
    const botPos = this.bot.entity.position;
    const bx = Math.floor(botPos.x);
    const by = Math.floor(botPos.y) - 1; // Y = 99 (floor level)
    const bz = Math.floor(botPos.z);

    const dirs = [
      { dx: 1, dz: 0 }, { dx: -1, dz: 0 },
      { dx: 0, dz: 1 }, { dx: 0, dz: -1 },
      { dx: 1, dz: 1 }, { dx: -1, dz: -1 },
      { dx: 1, dz: -1 }, { dx: -1, dz: 1 },
    ];

    let bestEdge = null;

    for (const dir of dirs) {
      let voidDist = Infinity;
      let hasObstacle = false;

      for (let d = 1; d <= 16; d++) {
        const fx = bx + dir.dx * d;
        const fz = bz + dir.dz * d;
        
        const floorBlock = this.bot.blockAt(vec3(fx, by, fz));
        const legBlock = this.bot.blockAt(vec3(fx, by + 1, fz));
        const headBlock = this.bot.blockAt(vec3(fx, by + 2, fz));

        // Check if floor is air (void)
        if (!floorBlock || floorBlock.name === 'air' || floorBlock.name.includes('cave_air')) {
          voidDist = d;
          break;
        }

        // If leg or head block is solid, it's an obstacle we can't walk through
        if (this.isSolidBlock(legBlock) || this.isSolidBlock(headBlock)) {
          hasObstacle = true;
          break;
        }
      }

      if (voidDist !== Infinity && !hasObstacle) {
        // Stand 0.15 blocks inside the walk boundary for safety and optimal throwing distance
        const standDist = Math.max(0, voidDist - 1 - 0.15);
        const distFromBot = voidDist;

        if (!bestEdge || distFromBot < bestEdge.distFromBot) {
          bestEdge = {
            distFromBot,
            standX: bx + dir.dx * standDist + 0.5,
            standZ: bz + dir.dz * standDist + 0.5,
            lookYaw: Math.atan2(-dir.dx, dir.dz),
          };
        }
      }
    }

    return bestEdge;
  }

  /**
   * Helper to check if a block is a solid walking obstacle (e.g. fence, chest, stone)
   * returns false for air, water, grass, flowers, saplings, etc.
   */
  isSolidBlock(block) {
    if (!block) return false;
    const name = block.name.toLowerCase();
    
    // Passable air, fluids
    if (name === 'air' || name.includes('cave_air') || name.includes('water') || name.includes('lava')) {
      return false;
    }
    
    // Passable foliage & decorations
    if (name.includes('grass') || name.includes('flower') || name.includes('plant') || 
        name.includes('fern') || name.includes('sapling') || name.includes('dead_bush') || 
        name.includes('dandelion') || name.includes('poppy') || name.includes('orchid') || 
        name.includes('allium') || name.includes('tulip') || name.includes('daisy') || 
        name.includes('rose') || name.includes('sunflower') || name.includes('lilac') || 
        name.includes('peony') || name.includes('torch') || name.includes('button') || 
        name.includes('pressure_plate') || name.includes('carpet') || name === 'snow') {
      return false;
    }

    if (block.boundingBox === 'empty') return false;
    return true;
  }


  /**
   * Walks the bot toward the given (standX, standZ) using basic movement controls.
   * Returns true if successfully moved there, false on error.
   */
  async walkToVoidEdge(edgeInfo) {
    try {
      const { standX, standZ } = edgeInfo;
      const startTime = Date.now();
      
      this.bot.setControlState('forward', true);
      
      let lastPos = this.bot.entity.position.clone();
      let stuckTicks = 0;

      // Timeout at 3.5 seconds
      while (Date.now() - startTime < 3500) {
        const pos = this.bot.entity.position;
        const dx = standX - pos.x;
        const dz = standZ - pos.z;
        const dist = Math.sqrt(dx * dx + dz * dz);

        if (dist < 0.6) {
          break;
        }

        // Continually look at target
        const targetYaw = Math.atan2(-dx, -dz);
        await this.bot.look(targetYaw, 0, true);

        // Check if stuck (moved less than 0.08 blocks in 150ms)
        if (pos.distanceTo(lastPos) < 0.08) {
          stuckTicks++;
          if (stuckTicks >= 2) {
            // Jump to get unstuck from slabs, fences, chests, or mobs
            this.bot.setControlState('jump', true);
            await this.sleep(150);
            this.bot.setControlState('jump', false);
            stuckTicks = 0;
          }
        } else {
          stuckTicks = 0;
        }

        lastPos = pos.clone();
        await this.sleep(150);
      }

      this.bot.setControlState('forward', false);
      this.bot.setControlState('jump', false);
      await this.sleep(150);

      // Verify we reached the destination (within 1.5m)
      const finalPos = this.bot.entity.position;
      const finalDist = Math.sqrt((standX - finalPos.x) ** 2 + (standZ - finalPos.z) ** 2);
      return finalDist < 1.5;
    } catch (e) {
      this.bot.setControlState('forward', false);
      this.bot.setControlState('jump', false);
      return false;
    }
  }


  /**
   * Safe wrapper to clear any items stuck on the bot's cursor, throwing them onto the floor.
   */
  async clearStuckCursor() {
    try {
      if (this.bot.inventory && this.bot.inventory.cursor) {
        console.warn(`[Inventory Recovery] Stuck cursor detected (${this.bot.inventory.cursor.name}). Clearing cursor...`);
        await this.bot.clickWindow(-999, 0, 0);
        await this.sleep(400);
      }
    } catch (e) {
      console.error(`[Inventory Recovery Error] Failed to clear cursor:`, e.message);
    }
  }

  /**
   * Processes items by selling commodities and storing rare items in chest
   */
  async processInventory() {
    await this.clearStuckCursor();

    // 1. Trash/Drop useless items first
    await this.trashUnusedItems();

    // Scan for chest blocks within 10 blocks of bot
    const chestBlock = this.bot.findBlock({
      matching: (block) => ['chest', 'trapped_chest', 'barrel', 'shulker_box'].includes(block.name),
      maxDistance: 10
    });
    const hasChest = !!chestBlock;

    const items = this.bot.inventory.items();
    let { toSell, toStore } = this.profitEngine.categorizeInventory(items, hasChest);

    // Keep the first stack of coal in inventory for smelting fuel instead of selling it
    let coalStackKept = false;
    toSell = toSell.filter(item => {
      if (item.name === 'coal' && !coalStackKept) {
        coalStackKept = true;
        return false; // Skip selling this stack
      }
      return true;
    });

    // 1. Store Rare Items in Chest if chest is configured & enabled
    if (toStore.length > 0 && this.config.chest && this.config.chest.enabled) {
      await this.depositItemsToChest(toStore);
    }

    // 2. Sell Commodities via /sellgui
    if (toSell.length > 0 && this.config.strategy.autoSell !== false) {
      const itemNames = toSell.map(i => `${i.count}x ${i.name}`).join(', ');
      console.log(`[Inventory] Attempting /sellgui for ${toSell.length} commodity stacks: [${itemNames}]`);
      await this.sellViaGui(toSell);
    }

    // 3. Inventory pressure release: if still full after sell, toss low-value/unknown items into void
    const remaining = this.bot.inventory.items();
    if (remaining.length >= 34) {
      console.log(`[Inventory Pressure] Still full after sell. Tossing low-value/unknown items into void...`);
      const pricing = this.config.pricing || {};
      const throwaway = remaining
        .filter(item => {
          if (!item || !item.name) return false;
          
          // NEVER toss any tools, weapons, armor, or special items
          const name = item.name.toLowerCase();
          const isToolOrArmor = name.endsWith('_pickaxe') || name.endsWith('_axe') || name.endsWith('_shovel') || name.endsWith('_hoe') ||
                                name.endsWith('_sword') || name.endsWith('_helmet') || name.endsWith('_chestplate') || name.endsWith('_leggings') ||
                                name.endsWith('_boots') || name === 'shears' || name === 'shield' || name === 'bow' || name === 'crossbow' ||
                                name === 'fishing_rod' || name === 'totem_of_undying' || name === 'bucket' || name === 'water_bucket' ||
                                name === 'lava_bucket' || name === 'milk_bucket' || name === 'saddle' || name === 'elytra' || name.includes('shulker_box') ||
                                name.includes('book');
          if (isToolOrArmor) return false;
          if (item.nbt) return false; // NEVER toss items with NBT/enchantments

          const entry = pricing[item.name];
          // Only toss UNKNOWN items not in pricing config. Never toss KEEP/RARE/COMMODITY with value.
          if (!entry) return true; // UNKNOWN -> toss
          if (entry.type === 'KEEP') return false; // Explicitly kept -> never toss
          if (entry.type === 'COMMODITY' && entry.rawSellPrice <= 0) return true; // Zero-value commodity -> toss
          return false;
        })
        .slice(0, 8); // Toss more at once to free up slots faster

      if (throwaway.length > 0) {
        const origPos = this.bot.entity.position.clone();
        const origYaw = this.bot.entity.yaw;
        const origPitch = this.bot.entity.pitch;

        const voidEdge = this.findVoidEdge();
        let walkedToEdge = false;

        if (voidEdge) {
          console.log(`[Inventory Pressure] Walking to void edge at (${voidEdge.standX.toFixed(1)}, ${voidEdge.standZ.toFixed(1)}) to dispose items...`);
          walkedToEdge = await this.walkToVoidEdge(voidEdge);
          if (walkedToEdge) {
            // Look outward over the void, upward at a 45-degree angle (pitch -0.8) to toss over fences
            try { await this.bot.look(voidEdge.lookYaw, -0.8, true); } catch (e) {}
            await this.sleep(200);
          }
        }

        for (const item of throwaway) {
          try {
            // Re-check item still exists in inventory
            const current = this.bot.inventory.items().find(i => i && i.type === item.type);
            if (!current) continue;
            console.log(`[Inventory Pressure] Tossing into ${walkedToEdge ? 'VOID' : 'floor'}: ${current.count}x ${current.name}`);
            await this.bot.tossStack(current);
            await this.sleep(150);
          } catch (e) {}
        }

        if (walkedToEdge) {
          await this.sleep(150);
          await this.walkToVoidEdge({ standX: origPos.x, standZ: origPos.z, lookYaw: origYaw });
          try { await this.bot.look(origYaw, origPitch, true); } catch (e) {}
        }
      }
    }
  }



  /**
   * Opens /sellgui and middle-clicks sellable items to sell them
   * @param {Array} itemsToSell - items categorized as SELL by profitEngine
   */
  async sellViaGui(itemsToSell) {
    return new Promise(async (resolve) => {
      let guiWin = null;

      const onWindowOpen = async (win) => {
        if (!win || !win.title) return;
        const title = typeof win.title === 'string' ? win.title : JSON.stringify(win.title);
        if (!title.toLowerCase().includes('sell')) return; // Not a sell GUI

        this.bot.removeListener('windowOpen', onWindowOpen);
        guiWin = win;
        console.log(`[SellGUI] Opened window: "${title}" (${win.slots.length} slots)`);

        await this.sleep(400);

        // Shift-click (button 0, mode 1) on each item slot that matches items we want to sell
        const sellableNames = new Set(itemsToSell.map(i => i.name));
        let soldCount = 0;
        const invStart = win.inventoryStart;

        for (let slot = invStart; slot < invStart + 36; slot++) {
          const slotItem = win.slots[slot];
          if (!slotItem || !slotItem.name) continue;
          if (!sellableNames.has(slotItem.name)) continue;

          try {
            // Shift-click (button=0, mode=1) to move item into the sell GUI container
            await this.bot.clickWindow(slot, 0, 1);
            soldCount++;
            console.log(`[SellGUI] Shift-clicked slot ${slot}: ${slotItem.count}x ${slotItem.name}`);
            await this.sleep(550 + Math.floor(Math.random() * 200));
          } catch (e) {
            console.error(`[SellGUI] Click error on slot ${slot}: ${e.message}`);
          }
        }

        console.log(`[SellGUI] Sold ${soldCount} item types. Closing GUI...`);
        try { this.bot.closeWindow(win); } catch (e) {}
        await this.sleep(600);
        resolve();
      };

      this.bot.once('windowOpen', onWindowOpen);
      this.bot.chat('/sellgui');

      // Fallback timeout: if GUI doesn't open in 8 seconds, give up
      setTimeout(() => {
        this.bot.removeListener('windowOpen', onWindowOpen);
        if (!guiWin) {
          console.warn('[SellGUI] Timed out waiting for /sellgui to open. Falling back to /sell all...');
          this.bot.chat('/sell all');
        }
        resolve();
      }, 8000);
    });
  }

  /**
   * Deposits specific items into nearby chest
   */
  async depositItemsToChest(itemsToStore) {
    try {
      // Dynamic chest detection: scan for chest blocks within 6 blocks of bot
      let chestBlock = this.bot.findBlock({
        matching: (block) => ['chest', 'trapped_chest', 'barrel', 'shulker_box'].includes(block.name),
        maxDistance: 6
      });

      if (!chestBlock && this.config.chest) {
        const chestPos = vec3(this.config.chest.x, this.config.chest.y, this.config.chest.z);
        chestBlock = this.bot.blockAt(chestPos);
      }

      if (!chestBlock || !['chest', 'trapped_chest', 'barrel', 'shulker_box'].includes(chestBlock.name)) {
        console.log(`[Inventory] No chest or barrel found nearby, skipping storage.`);
        return;
      }

      // Ensure we are not holding a placeable block before opening the chest
      try {
        const held = this.bot.heldItem;
        if (held) {
          const blockDef = this.bot.registry.blocksByName[held.name];
          if (blockDef) {
            const items = this.bot.inventory.items();
            const safeTool = items.find(item => item && item.name &&
              (item.name.includes('pickaxe') || item.name.includes('axe') || item.name.includes('shovel')) &&
              !item.name.includes('hoe')
            );
            if (safeTool) {
              await this.bot.equip(safeTool, 'hand');
              await this.sleep(100);
            }
          }
        }
      } catch (e) {}

      console.log(`[Inventory] Opening chest "${chestBlock.name}" at (${chestBlock.position.x}, ${chestBlock.position.y}, ${chestBlock.position.z})...`);

      const chest = await this.bot.openContainer(chestBlock);

      const keepLimits = {
        'cobblestone': 32,
        'dirt': 32,
        'stone': 32,
        'gravel': 32,
        'iron_ingot': 10,
        'gold_ingot': 10,
        'raw_iron': 32,
        'raw_gold': 32,
        'iron_ore': 32,
        'gold_ore': 32,
        'stick': 16
      };

      for (const item of itemsToStore) {
        try {
          let depositCount = item.count;
          const isWood = item.name.includes('_log') || item.name.includes('_wood') || item.name.includes('_planks');
          const keepLimit = keepLimits[item.name] || (isWood ? 32 : 0);

          if (keepLimit > 0) {
            if (item.count <= keepLimit) {
              continue; // Skip depositing, keep the whole stack
            }
            depositCount = item.count - keepLimit;
          }

          await chest.deposit(item.type, null, depositCount);
          if (depositCount === item.count) {
            console.log(`[Inventory] Stored ${item.count}x ${item.name} in chest.`);
          } else {
            console.log(`[Inventory] Stored ${depositCount}x ${item.name} in chest (kept ${item.count - depositCount} in inventory).`);
          }
          await this.sleep(500);
        } catch (err) {
          console.error(`[Inventory] Error storing ${item.name}: ${err.message}`);
        }
      }


      chest.close();
      console.log(`[Inventory] Storage completed.`);
    } catch (err) {
      console.error(`[Inventory] Failed chest interaction:`, err.message);
    }
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = InventoryManager;
