/**
 * Profit Engine Module
 * Handles profit evaluation, item classification, and optimal selling/storing decisions.
 */

class ProfitEngine {
  constructor(config) {
    this.pricing = config.pricing || {};
    this.craftingRecipes = config.craftingRecipes || {};
    this.mode = config.strategy.mode || 'HYBRID';
  }

  /**
   * Get pricing item info from config or default values
   */
  getItemData(itemName) {
    if (this.pricing[itemName]) {
      return this.pricing[itemName];
    }
    // Item not in pricing config: unknown, do not auto-sell
    return {
      rawSellPrice: 0,
      type: 'UNKNOWN'
    };
  }

  /**
   * Evaluates if item should be crafted into another item for higher profit margin
   * @param {string} itemName 
   * @returns {{ shouldCraft: boolean, targetItem?: string, profitMargin?: number }}
   */
  evaluateCraftingProfitability(itemName) {
    for (const [recipeName, recipe] of Object.entries(this.craftingRecipes)) {
      if (recipe.input === itemName) {
        const rawPricePerUnit = this.getItemData(itemName).rawSellPrice;
        const totalInputCost = rawPricePerUnit * recipe.inputCount;
        const totalOutputValue = recipe.processedSellPrice * recipe.outputCount;
        const profitMargin = totalOutputValue - totalInputCost;

        if (profitMargin > 0) {
          return {
            shouldCraft: true,
            targetItem: recipeName,
            profitMargin
          };
        }
      }
    }
    return { shouldCraft: false };
  }

  /**
   * Evaluates the action for a given item stack
   * @param {object} item Mineflayer Item object
   * @param {boolean} hasChest Whether a chest is available for storing
   * @returns {'SELL' | 'STORE' | 'CRAFT'} Action decision
   */
  evaluateItem(item, hasChest = true) {
    if (!item) return 'KEEP';

    const itemData = this.getItemData(item.name);

    // If it's a KEEP item and we have a chest, store it!
    if (itemData.type === 'KEEP' && hasChest) {
      const name = item.name.toLowerCase();
      const isToolOrArmor = name.includes('pickaxe') || name.includes('shovel') || name.includes('axe') || 
                            name.includes('sword') || name.includes('hoe') || name.includes('helmet') || 
                            name.includes('chestplate') || name.includes('leggings') || name.includes('boots') || 
                            name.includes('bucket') || name.includes('shield');
      if (!isToolOrArmor) {
        return 'STORE';
      }
    }

    // Items not in pricing config -> KEEP (don't sell what server shop won't accept)
    if (itemData.type === 'UNKNOWN' || itemData.type === 'KEEP' || itemData.rawSellPrice <= 0) {
      return 'KEEP';
    }


    if (this.mode === 'FAST_SELL') {
      // In FAST_SELL mode, sell everything except explicitly marked RARE items if chest is available
      return (itemData.type === 'RARE' && hasChest) ? 'STORE' : 'SELL';
    }

    if (this.mode === 'PROFIT_CALCULATOR') {
      // Check if crafting yields better value
      const craftingEvaluation = this.evaluateCraftingProfitability(item.name);
      if (craftingEvaluation.shouldCraft) {
        return 'CRAFT';
      }
      return (itemData.type === 'RARE' && hasChest) ? 'STORE' : 'SELL';
    }

    // Default: HYBRID mode
    // High-value / Rare items -> Store in Chest (if available, otherwise sell)
    // Commodities -> Sell via /sell command
    if (itemData.type === 'RARE') {
      return hasChest ? 'STORE' : 'SELL';
    }

    return 'SELL';
  }

  /**
   * Categorizes bot inventory items into actions to execute
   * @param {Array} items Array of Mineflayer Item objects
   * @param {boolean} hasChest Whether a chest is available for storing
   */
  categorizeInventory(items, hasChest = true) {
    const toSell = [];
    const toStore = [];
    const toCraft = [];

    for (const item of items) {
      if (!item) continue;
      const decision = this.evaluateItem(item, hasChest);
      if (decision === 'SELL') {
        toSell.push(item);
      } else if (decision === 'STORE') {
        toStore.push(item);
      } else if (decision === 'CRAFT') {
        toCraft.push(item);
      }
    }

    return { toSell, toStore, toCraft };
  }
}

module.exports = ProfitEngine;
