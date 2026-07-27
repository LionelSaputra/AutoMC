/**
 * Island Automator Module
 * Handles island creation (/is), GUI navigation, and dynamic OneBlock detection.
 */

const vec3 = require('vec3');

class IslandAutomator {
  constructor(bot, config, botInstance = null) {
    this.bot = bot;
    this.config = config;
    this.botInstance = botInstance;
    this.autoCreate = config.island ? config.island.autoCreate : true;
    this.targetGuiSlot = config.island ? config.island.guiSlot : 11;
    this.targetItemKeywords = config.island ? config.island.guiKeywords : ['oneblock', 'normal', 'create', 'buat'];
    this.hasAutomatedIsland = false;
  }

  /**
   * Listens to GUI window open events and handles island creation selection
   */
  handleGuiWindow(window) {
    const rawTitle = typeof window.title === 'string' ? window.title : JSON.stringify(window.title || '');
    const title = rawTitle.toLowerCase();
    console.log(`[Island Automator] Evaluating GUI Title: "${rawTitle}"`);

    // Prevent re-processing the exact same open window title multiple times
    if (this.lastProcessedTitle === rawTitle) return;
    this.lastProcessedTitle = rawTitle;

    // Check if window looks like an island selection / creation menu
    if (title.includes('island') || title.includes('pulau') || title.includes('oneblock') || title.includes('create') || title.includes('pilih') || title.includes('selector') || title.includes('realm')) {
      console.log(`[Island Automator] GUI detected! Initiating click routine...`);

      let attempts = 0;
      const interval = setInterval(async () => {
        attempts++;
        if (!this.bot.currentWindow || attempts > 5) {
          clearInterval(interval);
          return;
        }

        try {
          const items = window.slots.filter(i => i !== null);
          let targetSlot = null;

          console.log(`[Island Automator GUI Items Scanner] Opened window has ${items.length} items:`);
          for (const item of items) {
            if (!item) continue;
            const name = String(item.name || '').toLowerCase();
            const displayName = (typeof item.displayName === 'object' ? JSON.stringify(item.displayName) : String(item.displayName || '')).toLowerCase();
            console.log(`   Slot ${item.slot}: ${item.name} (${displayName})`);

            for (const keyword of this.targetItemKeywords) {
              if (name.includes(keyword) || displayName.includes(keyword)) {
                targetSlot = item.slot;
                console.log(`[Island Automator] Matched target item "${item.name}" at slot ${targetSlot}!`);
                break;
              }
            }
            if (targetSlot !== null) break;
          }

          if (targetSlot === null) {
            if (title.includes('create a new island') || title.includes('create')) {
              targetSlot = 13; // Slot 13 is the player_head island creation button
              console.log(`[Island Automator] Island Creation GUI detected! Targeting Slot 13 (player_head)...`);
            } else {
              targetSlot = this.targetGuiSlot;
            }
          }

          console.log(`[Island Automator] Clicking slot ${targetSlot}...`);
          clearInterval(interval);
          await this.bot.clickWindow(targetSlot, 0, 0);
        } catch (err) {
          console.error(`[Island Automator Click Error] ${err.message}`);
        }
      }, 1000);

      this.hasAutomatedIsland = true;
    }
  }

  /**
   * Calculates the exact OneBlock center coordinate based on the island grid coordinates,
   * respecting configured custom coordinates.
   * @param {vec3.Vec3} configuredPos - The configured custom oneblock coordinates from bot config.
   * @returns {vec3.Vec3}
   */
  autoDetectOneBlock(configuredPos) {
    const pos = this.bot.entity.position;
    if (!pos) return configuredPos;

    // Check if bot is on the subserver
    const onSubserver = this.botInstance ? this.botInstance.hasJoinedSubserver : false;

    // If bot is not yet on the subserver, do not overwrite/detect (avoid lobby coordinates)
    if (!onSubserver) {
      return configuredPos || null;
    }

    const gridX = Math.round(pos.x / 1000) * 1000;
    const gridZ = Math.round(pos.z / 1000) * 1000;

    // If bot is in lobby (grid is 0, 0), do not overwrite config coordinates
    if (gridX === 0 && gridZ === 0) {
      if (configuredPos && (configuredPos.x !== 0 || configuredPos.z !== 0)) {
        return configuredPos;
      }
    }

    // Check if configured position belongs to the current island grid
    if (configuredPos && (configuredPos.x !== 0 || configuredPos.z !== 0)) {
      const configGridX = Math.round(configuredPos.x / 1000) * 1000;
      const configGridZ = Math.round(configuredPos.z / 1000) * 1000;
      if (gridX === configGridX && gridZ === configGridZ) {
        // If config grid matches bot's current island grid, use the exact configured position
        return configuredPos;
      }
    }

    // Otherwise, fallback to the mathematical center of this island grid at bot's feet height
    const targetPos = vec3(gridX, Math.floor(pos.y), gridZ);

    if (!this._lastDetectedPos || this._lastDetectedPos.x !== targetPos.x || this._lastDetectedPos.z !== targetPos.z) {
      console.log(`[Island Automator] Mathematical OneBlock center located at (${targetPos.x}, ${targetPos.y}, ${targetPos.z})`);
      this._lastDetectedPos = targetPos;
    }
    return targetPos;
  }
}

module.exports = IslandAutomator;
