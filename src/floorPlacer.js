const vec3 = require('vec3');

class FloorPlacer {
  constructor(bot, config) {
    this.bot = bot;
    this.config = config;
    this.active = false;
    this.stats = {
      placed: 0,
      total: 0
    };
  }

  async start() {
    if (this.active) return;
    this.active = true;
    console.log('[FloorPlacer] Floor builder mode activated.');
    this.runLoop();
  }

  async stop() {
    this.active = false;
    console.log('[FloorPlacer] Floor builder mode deactivated.');
  }

  async sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  getRandomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  // Helper to walk to a coordinate safely (using direct-line walking)
  async walkTo(x, z) {
    try {
      const startTime = Date.now();
      this.bot.setControlState('forward', true);
      
      let lastPos = this.bot.entity.position.clone();
      let stuckTicks = 0;

      // Timeout at 4 seconds
      while (Date.now() - startTime < 4000) {
        if (!this.active) break;
        
        const pos = this.bot.entity.position;
        const dx = x - pos.x;
        const dz = z - pos.z;
        const dist = Math.sqrt(dx * dx + dz * dz);

        // Arrived within 0.5 blocks
        if (dist < 0.5) {
          break;
        }

        // Look at target
        const targetYaw = Math.atan2(-dx, -dz);
        await this.bot.look(targetYaw, 0, true);

        // Stuck detection
        if (pos.distanceTo(lastPos) < 0.05) {
          stuckTicks++;
          if (stuckTicks >= 2) {
            this.bot.setControlState('jump', true);
            await this.sleep(150);
            this.bot.setControlState('jump', false);
            stuckTicks = 0;
          }
        } else {
          stuckTicks = 0;
        }

        lastPos = pos.clone();
        await this.sleep(100);
      }

      this.bot.setControlState('forward', false);
      this.bot.setControlState('jump', false);
      await this.sleep(150);
      
      const finalPos = this.bot.entity.position;
      const finalDist = Math.sqrt((x - finalPos.x) ** 2 + (z - finalPos.z) ** 2);
      return finalDist < 1.0;
    } catch (e) {
      this.bot.setControlState('forward', false);
      this.bot.setControlState('jump', false);
      return false;
    }
  }

  // Scans the bounding box to find all empty slots at target Y level
  scanArea() {
    const yLevel = this.config.floorPlacer.yLevel || 98;
    const fp = this.config.floorPlacer;
    
    let minX, maxX, minZ, maxZ;
    
    if (fp.useCustomBounds && fp.bounds) {
      minX = parseInt(fp.bounds.minX, 10);
      maxX = parseInt(fp.bounds.maxX, 10);
      minZ = parseInt(fp.bounds.minZ, 10);
      maxZ = parseInt(fp.bounds.maxZ, 10);
    } else {
      const radius = fp.radius || 5;
      const center = this.config.oneblock;
      minX = center.x - radius;
      maxX = center.x + radius;
      minZ = center.z - radius;
      maxZ = center.z + radius;
    }
    
    const emptySlots = [];
    let totalSlots = 0;

    for (let tx = minX; tx <= maxX; tx++) {
      for (let tz = minZ; tz <= maxZ; tz++) {
        totalSlots++;
        
        const block = this.bot.blockAt(vec3(tx, yLevel, tz));
        if (!block || block.name === 'air' || block.name === 'water' || block.name === 'lava') {
          // Check if there is an adjacent solid block to place against
          const adj = this.findAdjacentSolidBlock(tx, yLevel, tz);
          if (adj) {
            emptySlots.push({
              pos: vec3(tx, yLevel, tz),
              ref: adj.refBlock,
              face: adj.faceVector
            });
          }
        }
      }
    }

    this.stats.total = totalSlots;
    this.stats.placed = totalSlots - emptySlots.length;
    return emptySlots;
  }

  // Find an adjacent block that is solid
  findAdjacentSolidBlock(x, y, z) {
    const offsets = [
      { vec: vec3(0, -1, 0), face: vec3(0, 1, 0) },  // place on top of block below
      { vec: vec3(0, 1, 0), face: vec3(0, -1, 0) },  // place on bottom of block above
      { vec: vec3(1, 0, 0), face: vec3(-1, 0, 0) },  // place against east block
      { vec: vec3(-1, 0, 0), face: vec3(1, 0, 0) },  // place against west block
      { vec: vec3(0, 0, 1), face: vec3(0, 0, -1) },  // place against south block
      { vec: vec3(0, 0, -1), face: vec3(0, 0, 1) }   // place against north block
    ];

    for (const offset of offsets) {
      const adjPos = vec3(x + offset.vec.x, y + offset.vec.y, z + offset.vec.z);
      const block = this.bot.blockAt(adjPos);
      if (
        block && 
        typeof block.name === 'string' && 
        block.name !== 'air' && 
        block.name !== 'cave_air' && 
        block.name !== 'void_air' && 
        block.name !== 'water' && 
        block.name !== 'lava'
      ) {
        return {
          refBlock: block,
          faceVector: offset.face
        };
      }
    }
    return null;
  }

  // Checks inventory for any matching building block
  getBuildingBlockFromInventory() {
    const allowed = this.config.floorPlacer.blockTypes || ['cobblestone', 'stone', 'oak_planks', 'dirt'];
    return this.bot.inventory.items().find(item => item && allowed.includes(item.name));
  }

  // Walks to the chest and retrieves building blocks
  async fetchMaterials() {
    const chestCoords = this.config.floorPlacer.chest || this.config.chest;
    if (!chestCoords) {
      console.log('[FloorPlacer Warning] No chest coordinates configured for materials.');
      await this.sleep(3000);
      return false;
    }

    const chestPos = vec3(chestCoords.x, chestCoords.y, chestCoords.z);
    const initialDist = this.bot.entity.position.distanceTo(chestPos);

    // If we are already close enough to open the chest (within 4 blocks), skip walking!
    if (initialDist > 4) {
      console.log(`[FloorPlacer] Walking to chest at (${chestCoords.x}, ${chestCoords.y}, ${chestCoords.z})...`);
      // Walk to stand coordinates next to chest
      const standX = chestCoords.x;
      const standZ = chestCoords.z > this.config.oneblock.z ? chestCoords.z - 1.5 : chestCoords.z + 1.5;
      
      const reached = await this.walkTo(standX, standZ);
      if (!reached) {
        // Fallback check: did we end up close enough to interact anyway?
        const finalDist = this.bot.entity.position.distanceTo(chestPos);
        if (finalDist > 4.5) {
          console.log('[FloorPlacer Warning] Failed to reach chest area.');
          return false;
        }
        console.log('[FloorPlacer] Walk stopped but chest is within interaction range.');
      }
    }

    const chestBlock = this.bot.blockAt(chestPos);
    const isContainer = chestBlock && (
      chestBlock.name.includes('chest') ||
      chestBlock.name.includes('barrel') ||
      chestBlock.name.includes('shulker_box') ||
      chestBlock.name.includes('container')
    );

    if (!isContainer) {
      console.log(`[FloorPlacer Warning] No chest/container found at (${chestCoords.x}, ${chestCoords.y}, ${chestCoords.z}). Block name: ${chestBlock ? chestBlock.name : 'null'}`);
      await this.sleep(2000);
      return false;
    }


    try {
      console.log('[FloorPlacer] Opening chest...');
      const chest = await this.bot.openChest(chestBlock);
      await this.sleep(800); // Wait 800ms for slots packet to load

      const allowed = this.config.floorPlacer.blockTypes || ['cobblestone', 'stone', 'oak_planks', 'dirt'];
      const chestItems = chest.items();
      
      console.log(`[FloorPlacer] Chest opened successfully. Found ${chestItems.length} distinct item stack(s).`);
      if (chestItems.length > 0) {
        console.log(`[FloorPlacer] Items in chest: ${chestItems.map(i => `${i.name} (${i.count}x)`).join(', ')}`);
      } else {
        console.log('[FloorPlacer Warning] The chest appears to be COMPLETELY EMPTY!');
      }

      // Withdraw allowed block types
      let withdrawnAny = false;
      for (const item of chestItems) {
        if (item && allowed.includes(item.name)) {
          console.log(`[FloorPlacer] Withdrawing ${item.count}x ${item.name}...`);
          await chest.withdraw(item.type, null, item.count);
          await this.sleep(300);
          withdrawnAny = true;
        }
      }

      chest.close();
      console.log('[FloorPlacer] Chest closed.');
      await this.sleep(500);
      
      return withdrawnAny || !!this.getBuildingBlockFromInventory();
    } catch (e) {
      console.log('[FloorPlacer Error] Failed to interact with chest:', e.message);
      return false;
    }
  }

  // Core loop
  async runLoop() {
    while (this.active) {
      // 1. Scan for empty positions
      const emptySlots = this.scanArea();
      if (emptySlots.length === 0) {
        console.log('[FloorPlacer] Success! Floor placement complete for specified radius.');
        this.config.floorPlacer.enabled = false; // Turn off flag
        this.active = false;
        
        // Walk back to miner stand coords
        const stand = this.config.strategy.minerStandCoords || this.config.oneblock;
        console.log(`[FloorPlacer] Returning to mining position at (${stand.x}, ${stand.z})...`);
        await this.walkTo(stand.x, stand.z);
        break;
      }

      // 2. Check blocks in inventory
      let blockItem = this.getBuildingBlockFromInventory();
      if (!blockItem) {
        console.log('[FloorPlacer] Out of building blocks. Fetching materials from chest...');
        const success = await this.fetchMaterials();
        if (!success) {
          console.log('[FloorPlacer] No materials available. Retrying in 10 seconds...');
          await this.sleep(10000);
          continue;
        }
        blockItem = this.getBuildingBlockFromInventory();
      }

      if (!blockItem) {
        await this.sleep(2000);
        continue;
      }

      // 3. Find the closest empty slot
      const botPos = this.bot.entity.position;
      emptySlots.sort((a, b) => botPos.distanceTo(a.pos) - botPos.distanceTo(b.pos));
      const target = emptySlots[0];

      // Find a safe standing position (solid block at Y=99/98 that is near the target)
      // Since it's a flat platform, we can find a solid block near target.pos.
      let standPos = null;
      const dirs = [
        vec3(1, 1, 0), vec3(-1, 1, 0),
        vec3(0, 1, 1), vec3(0, 1, -1)
      ]; // Stand 1 block offset at floor level (target.pos.y + 1)
      
      for (const dir of dirs) {
        const checkPos = target.pos.plus(dir);
        const standBlock = this.bot.blockAt(checkPos.offset(0, -1, 0)); // block below feet
        const legBlock = this.bot.blockAt(checkPos);
        const headBlock = this.bot.blockAt(checkPos.offset(0, 1, 0));

        // Must have solid block below, and air at leg/head level
        if (standBlock && standBlock.name !== 'air' &&
            (!legBlock || legBlock.name === 'air') &&
            (!headBlock || headBlock.name === 'air')) {
          standPos = checkPos;
          break;
        }
      }

      if (!standPos) {
        // Fallback: If no nearby completed stand block, try to stand on the closest existing solid block
        const solidBlocks = [];
        const radius = 3;
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dz = -radius; dz <= radius; dz++) {
            const bx = Math.floor(target.pos.x) + dx;
            const bz = Math.floor(target.pos.z) + dz;
            const b = this.bot.blockAt(vec3(bx, target.pos.y, bz));
            if (
              b && 
              typeof b.name === 'string' && 
              b.name !== 'air' && 
              b.name !== 'cave_air' && 
              b.name !== 'void_air' &&
              b.name !== 'water' &&
              b.name !== 'lava'
            ) {
              solidBlocks.push(vec3(bx, target.pos.y + 1, bz)); // standing position is Y+1
            }
          }
        }
        if (solidBlocks.length > 0) {
          solidBlocks.sort((a, b) => botPos.distanceTo(a) - botPos.distanceTo(b));
          standPos = solidBlocks[0];
        }
      }

      if (standPos) {
        // Walk to the safe standing block
        console.log(`[FloorPlacer] Pathing to safe spot (${standPos.x}, ${standPos.z}) to place block...`);
        const reached = await this.walkTo(standPos.x, standPos.z);
        if (!reached) {
          console.log('[FloorPlacer Warning] Failed to reach safe placing spot. Trying another...');
          await this.sleep(500);
          continue;
        }

        // DOUBLE CHECK: Is the target position already filled now that chunks have loaded?
        const checkTarget = this.bot.blockAt(target.pos);
        if (
          checkTarget && 
          checkTarget.name !== 'air' && 
          checkTarget.name !== 'cave_air' && 
          checkTarget.name !== 'void_air' &&
          checkTarget.name !== 'water' &&
          checkTarget.name !== 'lava'
        ) {
          console.log(`[FloorPlacer] Target at (${target.pos.x}, ${target.pos.y}, ${target.pos.z}) was already filled after pathing. Skipping...`);
          await this.sleep(100);
          continue;
        }

        // Equip the block
        try {
          await this.bot.equip(blockItem.type, 'hand');
          await this.sleep(this.getRandomDelay(180, 380));

          // Look at reference block face (slightly inside the block to ensure raycast intersection for anti-cheat)
          const lookPos = target.ref.position.offset(
            0.5 + target.face.x * 0.4,
            0.5 + target.face.y * 0.4,
            0.5 + target.face.z * 0.4
          );

          await this.bot.lookAt(lookPos, true);
          await this.sleep(this.getRandomDelay(180, 380));

          // Place block against reference block
          console.log(`[FloorPlacer] Placing block at (${target.pos.x}, ${target.pos.y}, ${target.pos.z}) against ${target.ref.name}`);
          
          try {
            await this.bot.placeBlock(target.ref, target.face);
          } catch (placeErr) {
            // Check if block was actually placed (Minecraft server placed it, but Mineflayer missed or received delayed blockUpdate event)
            await this.sleep(250);
            const checkBlock = this.bot.blockAt(target.pos);
            if (
              checkBlock && 
              checkBlock.name !== 'air' && 
              checkBlock.name !== 'cave_air' && 
              checkBlock.name !== 'void_air' &&
              checkBlock.name !== 'water' &&
              checkBlock.name !== 'lava'
            ) {
              console.log(`[FloorPlacer] Block placement confirmed at (${target.pos.x}, ${target.pos.y}, ${target.pos.z}) despite warning.`);
            } else {
              throw placeErr; // True failure, throw to be logged below
            }
          }
          await this.sleep(this.getRandomDelay(280, 520));
        } catch (err) {
          console.log('[FloorPlacer Warning] Block placement failed:', err.message);
          await this.sleep(this.getRandomDelay(400, 700));
        }
      } else {
        console.log('[FloorPlacer Warning] No safe standing block found to place at target. Pausing...');
        await this.sleep(2000);
      }
    }
  }
}

module.exports = FloorPlacer;
