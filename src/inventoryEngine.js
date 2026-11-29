const MAX_ITEMS = 100;
const MAX_RAW_LENGTH = 15000;

/**
 * Sanitizes plain text input by stripping control characters and trimming length.
 */
function sanitizeText(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Parses raw paper-log or CSV-style inventory text into structured items.
 * Expected flexible format per line:
 * "Item Name, Stock Qty, Daily Sales Avg, Days Until Expiry, Unit Price"
 */
function parseRawInventory(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Inventory input cannot be empty.');
  }
  if (rawText.length > MAX_RAW_LENGTH) {
    throw new Error(`Input exceeds maximum allowed length of ${MAX_RAW_LENGTH} characters.`);
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  if (lines.length === 0) {
    throw new Error('No valid inventory rows found.');
  }

  const items = [];
  for (const line of lines.slice(0, MAX_ITEMS)) {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(delimiter).map((p) => p.trim());
    if (parts.length < 4) continue;

    // Skip header row if present
    if (parts[0].toLowerCase() === 'item' || parts[0].toLowerCase() === 'name') {
      continue;
    }

    const name = sanitizeText(parts[0], 80);
    const stock = Number(parts[1]);
    const dailyVelocity = Number(parts[2]);
    const daysToExpiry = parts[3].toLowerCase() === 'na' || parts[3] === '-' ? null : Number(parts[3]);
    const price = parts[4] !== undefined ? Number(parts[4].replace(/[^0-9.]/g, '')) : 0;

    if (!name || Number.isNaN(stock) || stock < 0 || Number.isNaN(dailyVelocity) || dailyVelocity < 0) {
      continue;
    }

    items.push({
      name,
      stock,
      dailyVelocity,
      daysToExpiry: daysToExpiry !== null && !Number.isNaN(daysToExpiry) ? daysToExpiry : null,
      price: !Number.isNaN(price) && price >= 0 ? price : 0,
    });
  }

  if (items.length === 0) {
    throw new Error('Could not parse any valid rows. Use format: Item, Stock, Daily Sales, Days to Expiry, Price');
  }

  return items;
}

/**
 * Evaluates inventory items for expiry urgency, dead stock accumulation, and stockout risks.
 */
function analyzeInventory(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one valid inventory item is required.');
  }

  const expiringSoon = [];
  const deadStock = [];
  const stockoutRisks = [];
  const healthy = [];

  let capitalAtRisk = 0;

  for (const item of items) {
    const daysOfCover = item.dailyVelocity > 0 ? Number((item.stock / item.dailyVelocity).toFixed(1)) : Infinity;
    const stockValue = Number((item.stock * item.price).toFixed(2));

    const enriched = {
      ...item,
      daysOfCover: Number.isFinite(daysOfCover) ? daysOfCover : 999,
      stockValue,
      flags: [],
      recommendedDiscountPct: 0,
    };

    // 1. Expiring Soon: stock exceeds remaining shelf life
    if (
      item.daysToExpiry !== null &&
      item.daysToExpiry >= 0 &&
      daysOfCover > item.daysToExpiry
    ) {
      const expectedUnitsSold = item.dailyVelocity * item.daysToExpiry;
      const projectedWasteUnits = Math.max(0, Number((item.stock - expectedUnitsSold).toFixed(1)));
      const wasteRatio = item.stock > 0 ? projectedWasteUnits / item.stock : 0;

      let urgencyDiscount = 25;
      let dealTierLabel = 'Fresh Saver';
      if (wasteRatio > 0.7 || item.daysToExpiry <= 1) {
        urgencyDiscount = 50;
        dealTierLabel = 'Clearance Flash Deal';
      } else if (wasteRatio >= 0.4 || item.daysToExpiry <= 2) {
        urgencyDiscount = 40;
        dealTierLabel = 'Priority Clearance';
      }

      enriched.flags.push('EXPIRING_SOON');
      enriched.projectedWasteUnits = projectedWasteUnits;
      enriched.wasteRatioPct = Math.round(wasteRatio * 100);
      enriched.dealTierLabel = dealTierLabel;
      enriched.recommendedDiscountPct = Math.max(enriched.recommendedDiscountPct, urgencyDiscount);
      expiringSoon.push(enriched);
      capitalAtRisk += stockValue;
    }

    // 2. Dead Stock: Over 25 days of cover with low movement (<= 0.4/day) and stock >= 10
    if (item.stock >= 10 && (item.dailyVelocity <= 0.4 || daysOfCover >= 25)) {
      enriched.flags.push('DEAD_STOCK');
      if (!enriched.dealTierLabel) {
        enriched.dealTierLabel = daysOfCover > 60 ? 'Bundle Only / 20% OFF' : 'Slow-Mover Special';
      }
      enriched.recommendedDiscountPct = Math.max(enriched.recommendedDiscountPct, 20);
      if (!expiringSoon.includes(enriched)) {
        deadStock.push(enriched);
        capitalAtRisk += stockValue;
      }
    }

    // 3. Fast-Moving Stockout Risk: High velocity (>= 3/day) and <= 2.5 days of cover left
    if (item.dailyVelocity >= 3 && daysOfCover <= 2.5) {
      enriched.flags.push('STOCKOUT_RISK');
      stockoutRisks.push(enriched);
    }

    if (enriched.flags.length === 0) {
      healthy.push(enriched);
    }
  }

  // Pair top at-risk item with top fast-moving item for smart neighborhood bundles
  const promoCandidates = [...expiringSoon, ...deadStock];
  const bundleIdea =
    promoCandidates.length > 0 && stockoutRisks.length > 0
      ? {
          anchorItem: stockoutRisks[0].name,
          promoItem: promoCandidates[0].name,
          suggestedDiscountPct: promoCandidates[0].recommendedDiscountPct || 25,
          rationale: `Pair popular "${stockoutRisks[0].name}" with "${promoCandidates[0].name}" (${promoCandidates[0].recommendedDiscountPct}% off) to clear slow/expiring stock while customers shop staples.`,
        }
      : null;

  return {
    summary: {
      totalSkus: items.length,
      expiringCount: expiringSoon.length,
      deadStockCount: deadStock.length,
      stockoutCount: stockoutRisks.length,
      healthyCount: healthy.length,
      capitalAtRisk: Number(capitalAtRisk.toFixed(2)),
    },
    expiringSoon,
    deadStock,
    stockoutRisks,
    healthy,
    bundleIdea,
  };
}

module.exports = {
  sanitizeText,
  parseRawInventory,
  analyzeInventory,
};
