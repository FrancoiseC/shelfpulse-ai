const MAX_ITEMS = 100;
const MAX_RAW_LENGTH = 15000;

const OCR_TYPO_MAP = [
  [/\bcroissat(s?)\b/gi, 'croissant$1'],
  [/\bcroisant(s?)\b/gi, 'croissant$1'],
  [/\bcroissnt(s?)\b/gi, 'croissant$1'],
  [/\bcroisants\b/gi, 'croissants'],
  [/\bsourdogh\b/gi, 'sourdough'],
  [/\bsourdogh\b/gi, 'sourdough'],
  [/\bchoclate\b/gi, 'chocolate'],
  [/\bchoclat\b/gi, 'chocolate'],
  [/\bchocolat\b/gi, 'chocolate'],
  [/\bbrioce\b/gi, 'brioche'],
  [/\bmufin(s?)\b/gi, 'muffin$1'],
  [/\bavacado(s?)\b/gi, 'avocado$1'],
  [/\bbaguete(s?)\b/gi, 'baguette$1'],
  [/\bexpresso\b/gi, 'espresso'],
  [/\blavendar\b/gi, 'lavender'],
];

/**
 * Sanitizes plain text input by stripping control characters and trimming length.
 */
function sanitizeText(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Normalizes minor OCR/handwriting typos and ALL-CAPS item names into clean Title Case.
 */
function normalizeItemName(rawName) {
  let cleaned = sanitizeText(rawName, 80).replace(/\s+/g, ' ');
  if (!cleaned) return '';

  const lettersOnly = cleaned.replace(/[^A-Za-z]/g, '');
  const isAllUpper = lettersOnly.length > 2 && lettersOnly === lettersOnly.toUpperCase();
  const isAllLower = lettersOnly.length > 2 && lettersOnly === lettersOnly.toLowerCase();

  for (const [pattern, replacement] of OCR_TYPO_MAP) {
    cleaned = cleaned.replace(pattern, replacement);
  }

  if (isAllUpper || isAllLower) {
    cleaned = cleaned
      .toLowerCase()
      .replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
  } else {
    cleaned = cleaned.replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
  }

  // Keep common metric/vitamin tokens crisp (e.g. 1L, D3)
  cleaned = cleaned.replace(/\b(\d+)l\b/g, '$1L');
  return cleaned;
}

function parseOptionalNumber(rawVal, stripCurrency = false) {
  if (rawVal === undefined || rawVal === null) return null;
  let str = String(rawVal).trim();
  if (!str || str === '?' || str.toLowerCase() === 'tbd') return null;
  if (stripCurrency) {
    str = str.replace(/[^0-9.\-]/g, '');
    if (!str) return null;
  }
  const num = Number(str);
  if (Number.isNaN(num) || !Number.isFinite(num) || num < 0) return null;
  return num;
}

function parseExpiryCell(rawVal) {
  if (rawVal === undefined || rawVal === null) {
    return { value: null, isNonPerishable: false, missing: true };
  }
  const str = String(rawVal).trim();
  if (!str || str === '?' || str.toLowerCase() === 'tbd') {
    return { value: null, isNonPerishable: false, missing: true };
  }
  const lower = str.toLowerCase();
  if (lower === 'na' || lower === 'n/a' || str === '-') {
    return { value: null, isNonPerishable: true, missing: false };
  }
  const num = Number(str);
  if (Number.isNaN(num) || !Number.isFinite(num) || num < 0) {
    return { value: null, isNonPerishable: false, missing: true };
  }
  return { value: num, isNonPerishable: false, missing: false };
}

/**
 * Splits a single line from CSV, TSV, semicolon-separated, or space-separated handwritten notes
 * (e.g., "Almond Croissant 10").
 */
function splitInventoryLine(line) {
  const hasExplicitDelimiter = line.includes('\t') || line.includes(';') || line.includes(',');
  if (hasExplicitDelimiter) {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    return line.split(delimiter).map((p) => p.trim());
  }

  // Handwritten 2-column line like "ALMOND CROISSAT 10" or "Chocolate Croissant: 10"
  const pairMatch = line.match(/^([A-Za-z][A-Za-z0-9\s()\-&/'.]+?)\s*[:\-]?\s+(\d+(?:\.\d+)?)$/);
  if (pairMatch) {
    return [pairMatch[1].trim(), pairMatch[2].trim()];
  }

  return [line.trim()];
}

/**
 * Parses raw inventory text into structured row objects, preserving partial/incomplete rows
 * with explicit null values and a missingFields array instead of discarding or inventing fake zeros.
 */
function parseInventoryRows(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return [];
  }
  if (rawText.length > MAX_RAW_LENGTH) {
    throw new Error(`Input exceeds maximum allowed length of ${MAX_RAW_LENGTH} characters.`);
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  const rows = [];
  for (const line of lines.slice(0, MAX_ITEMS)) {
    const parts = splitInventoryLine(line);
    if (parts.length < 2) continue;

    // Skip header row if present
    const firstLower = parts[0].toLowerCase();
    if (firstLower === 'item' || firstLower === 'item name' || firstLower === 'name') {
      continue;
    }

    const name = normalizeItemName(parts[0]);
    if (!name) continue;

    const stock = parseOptionalNumber(parts[1]);
    const dailyVelocity = parseOptionalNumber(parts[2]);
    const expiryParsed = parseExpiryCell(parts[3]);
    const price = parseOptionalNumber(parts[4], true);

    const missingFields = [];
    if (stock === null) missingFields.push('stock');
    if (dailyVelocity === null) missingFields.push('dailyVelocity');
    if (expiryParsed.missing) missingFields.push('daysToExpiry');
    if (price === null) missingFields.push('price');

    rows.push({
      name,
      stock,
      dailyVelocity,
      daysToExpiry: expiryParsed.value,
      isNonPerishable: expiryParsed.isNonPerishable,
      price,
      missingFields,
    });
  }

  return rows;
}

/**
 * Formats structured row objects back into clean CSV lines, leaving missing cells blank.
 */
function formatRowsToCsv(rows) {
  return rows
    .map((row) => {
      const stockStr = row.stock !== null && row.stock !== undefined ? String(row.stock) : '';
      const velStr = row.dailyVelocity !== null && row.dailyVelocity !== undefined ? String(row.dailyVelocity) : '';
      const expStr = row.isNonPerishable
        ? 'NA'
        : row.daysToExpiry !== null && row.daysToExpiry !== undefined
          ? String(row.daysToExpiry)
          : '';
      const priceStr =
        row.price !== null && row.price !== undefined
          ? row.price.toFixed(2)
          : '';
      return `${row.name}, ${stockStr}, ${velStr}, ${expStr}, ${priceStr}`;
    })
    .join('\n');
}

/**
 * Parses raw paper-log or CSV-style inventory text into complete items ready for triage.
 * Expected format per line:
 * "Item Name, Stock Qty, Daily Sales Avg, Days Until Expiry, Unit Price"
 */
function parseRawInventory(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Inventory input cannot be empty.');
  }
  if (rawText.length > MAX_RAW_LENGTH) {
    throw new Error(`Input exceeds maximum allowed length of ${MAX_RAW_LENGTH} characters.`);
  }

  const rows = parseInventoryRows(rawText);
  if (rows.length === 0) {
    throw new Error('Could not parse any valid rows. Use format: Item, Stock, Daily Sales, Days to Expiry, Price');
  }

  const incomplete = rows.filter((r) => r.missingFields.length > 0);
  if (incomplete.length > 0) {
    throw new Error(
      `Complete highlighted fields to run triage (${incomplete.length} row${incomplete.length === 1 ? '' : 's'} missing Daily Sales, Expiry, or Unit Price).`
    );
  }

  return rows.map((row) => ({
    name: row.name,
    stock: row.stock,
    dailyVelocity: row.dailyVelocity,
    daysToExpiry: row.isNonPerishable ? null : row.daysToExpiry,
    price: row.price,
  }));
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
  normalizeItemName,
  parseInventoryRows,
  formatRowsToCsv,
  parseRawInventory,
  analyzeInventory,
};
