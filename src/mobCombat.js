/**
 * Mob Combat Module
 * Auto-detects and kills aggressive/hostile mobs within range.
 * Full anti-detection: randomized CPS, jittered aim, occasional miss-swing, variable cooldown.
 */

const HOSTILE_MOB_TYPES = new Set([
  'zombie', 'skeleton', 'creeper', 'spider', 'cave_spider', 'witch',
  'enderman', 'blaze', 'ghast', 'wither_skeleton', 'zombie_pigman',
  'zombified_piglin', 'piglin_brute', 'hoglin', 'zoglin', 'ravager',
  'vindicator', 'evoker', 'vex', 'pillager', 'phantom', 'drowned',
  'husk', 'stray', 'slime', 'magma_cube', 'silverfish', 'endermite',
  'guardian', 'elder_guardian', 'shulker',
  // Slimefun / custom mob names (lowercase match)
  'mob', 'hostile', 'boss', 'golem', 'demon', 'wraith'
]);

class MobCombat {
  constructor(bot) {
    this.bot = bot;
    this.isAttacking = false;
    this.attackRangeBlocks = 4.0;
    this._interval = null;

    // Randomize the check interval per session (380-620ms)
    // This makes the attack timing pattern unique every restart
    this._checkIntervalMs = 380 + Math.floor(Math.random() * 240);
  }

  /**
   * Starts the auto-combat loop with a jittered initial delay
   */
  start() {
    if (this._interval) return;
    console.log(`[Combat] Auto-kill system activated (range: ${this.attackRangeBlocks} blocks, check interval: ${this._checkIntervalMs}ms).`);

    // Random initial delay (0-500ms) so startup timing differs each session
    setTimeout(() => {
      this._interval = setInterval(() => this._tick(), this._checkIntervalMs);
    }, Math.floor(Math.random() * 500));
  }

  /**
   * Stops the auto-combat loop
   */
  stop() {
    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }
  }

  /**
   * Main tick: find nearby hostile mobs and attack the closest
   */
  async _tick() {
    if (this.isAttacking) return;
    
    // Check dynamic configuration flag
    if (this.bot.config && this.bot.config.strategy && this.bot.config.strategy.autoCombat === false) {
      return;
    }

    try {
      const target = this._findNearestHostile();
      if (!target) return;

      this.isAttacking = true;
      await this._engageMob(target);
    } catch (e) {
      // Ignore combat errors
    } finally {
      this.isAttacking = false;
    }
  }

  /**
   * Finds the nearest hostile entity within attack range
   */
  _findNearestHostile() {
    const botPos = this.bot.entity.position;
    let nearest = null;
    let nearestDist = this.attackRangeBlocks;

    for (const entity of Object.values(this.bot.entities)) {
      if (!entity || entity === this.bot.entity) continue;
      if (entity.type !== 'mob' && entity.type !== 'hostile') continue;

      const name = (entity.name || entity.mobType || '').toLowerCase();
      if (!this._isHostile(name)) continue;

      // Skip dead mobs
      if (entity.metadata && entity.metadata[6] === 7) continue;

      const dist = botPos.distanceTo(entity.position);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = entity;
      }
    }

    return nearest;
  }

  /**
   * Checks if an entity name matches a hostile mob
   */
  _isHostile(name) {
    if (HOSTILE_MOB_TYPES.has(name)) return true;
    for (const hostile of HOSTILE_MOB_TYPES) {
      if (name.includes(hostile)) return true;
    }
    return false;
  }

  /**
   * Equip best weapon from inventory
   */
  async _equipBestWeapon() {
    const items = this.bot.inventory.items();
    const priority = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'wooden_sword',
                      'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'wooden_axe'];

    for (const weaponName of priority) {
      const weapon = items.find(i => i && i.name === weaponName);
      if (weapon) {
        try {
          await this.bot.equip(weapon, 'hand');
          return weapon.name;
        } catch (e) {}
      }
    }
    return null;
  }

  /**
   * Engage a hostile mob: look at it, equip best weapon, and attack.
   * Anti-detection: jittered aim, variable pre-attack delay, occasional miss (no-attack swing).
   */
  async _engageMob(entity) {
    if (!entity || !entity.isValid) return;

    const weaponName = await this._equipBestWeapon();
    const dist = this.bot.entity.position.distanceTo(entity.position).toFixed(1);
    console.log(`[Combat] Targeting "${entity.name || entity.mobType}" (weapon: ${weaponName || 'hand'}) at ${dist} blocks`);

    // Jittered aim: look at a randomized point on the mob's body (not always center)
    const aimJitterX = (Math.random() - 0.5) * 0.4;
    const aimJitterZ = (Math.random() - 0.5) * 0.4;
    const aimHeightFactor = 0.4 + Math.random() * 0.4; // 40-80% of entity height
    const eyePos = entity.position.offset(aimJitterX, entity.height * aimHeightFactor, aimJitterZ);
    await this.bot.lookAt(eyePos, true);

    // Pre-attack human reaction delay (50-200ms) - no bot attacks instantly
    await this._sleep(50 + Math.floor(Math.random() * 150));

    // 5% chance of a "miss" swing - bot looks away slightly and swings without hitting
    if (Math.random() < 0.05) {
      console.log(`[Combat] Natural miss-swing (anti-detection)`);
      try { this.bot._client.write('arm_animation', { hand: 0 }); } catch (e) {}
      await this._sleep(200 + Math.floor(Math.random() * 150));
      return;
    }

    // Swing arm animation before actual hit (client-side)
    try { this.bot._client.write('arm_animation', { hand: 0 }); } catch (e) {}

    // Attack
    try { await this.bot.attack(entity); } catch (e) {}

    // Variable post-attack cooldown (300-700ms) - mimics real player CPS (1.4-3.3 CPS)
    const cooldown = 300 + Math.floor(Math.random() * 400);
    await this._sleep(cooldown);
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = MobCombat;
