(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShelfPulseParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_ITEMS = 100;
  const MAX_RAW_LENGTH = 15000;

  const OCR_TYPO_MAP = [
    [/\bcroissat(s?)\b/gi, 'croissant$1'],
    [/\bcroisant(s?)\b/gi, 'croissant$1'],
    [/\bcroissnt(s?)\b/gi, 'croissant$1'],
    [/\bcroisants\b/gi, 'croissants'],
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

  const ALLOWED_TONES = new Set(['warm', 'urgent', 'vip']);

  function sanitizeText(value, maxLen = 120) {
    if (typeof value !== 'string') return '';
    return value
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]*>/g, '')
      .replace(/[<>]/g, '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, maxLen);
  }

  function getBaseSkuName(name) {
    return sanitizeText(String(name || ''), 80)
      .replace(/\s*\(Batch\s+[A-Z](?:\s*•[^)]*)?\)\s*$/i, '')
      .trim();
  }

  function normalizeItemName(rawName) {
    let cleaned = sanitizeText(rawName, 80).replace(/\s+/g, ' ');
    if (!cleaned) return '';

    const lettersOnly = cleaned.replace(/[^A-Za-z]/g, '');
    const isUniformCase =
      lettersOnly.length > 2 &&
      (lettersOnly === lettersOnly.toUpperCase() || lettersOnly === lettersOnly.toLowerCase());

    for (const [pattern, replacement] of OCR_TYPO_MAP) {
      cleaned = cleaned.replace(pattern, replacement);
    }

    if (isUniformCase) {
      cleaned = cleaned
        .toLowerCase()
        .replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
    } else {
      cleaned = cleaned.replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
    }

    return cleaned
      .replace(/\b(\d+)l\b/g, '$1L')
      .replace(/\(\s*Batch\s+([A-Z])\s*•\s*(\d+)D\s+Exp\s*\)/gi, '(Batch $1 • $2d exp)');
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

  function splitInventoryLine(line) {
    const hasExplicitDelimiter = line.includes('\t') || line.includes(';') || line.includes(',');
    if (hasExplicitDelimiter) {
      const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      return line.split(delimiter).map((p) => p.trim());
    }
    const pairMatch = line.match(/^([A-Za-z][A-Za-z0-9\s()\-&/'.]+?)\s*[:\-]?\s+(\d+(?:\.\d+)?)$/);
    if (pairMatch) {
      return [pairMatch[1].trim(), pairMatch[2].trim()];
    }
    return [line.trim()];
  }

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
        baseSku: getBaseSkuName(name),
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
   * Batch-aware SKU deduplication:
   * - Same base SKU + same Expiry + same Unit Price -> consolidates Stock Qty into one row.
   * - Same base SKU + differing Expiry or Unit Price -> labels distinct batches
   *   e.g. "Chocolate Croissant (Batch A • 2d exp)" and "Chocolate Croissant (Batch B • 3d exp)".
   */
  function consolidateBatches(rows) {
    const groups = new Map();
    const order = [];

    for (const rawRow of rows) {
      const baseDisplay = getBaseSkuName(rawRow.name);
      const baseKey = baseDisplay.toLowerCase();
      if (!groups.has(baseKey)) {
        groups.set(baseKey, { baseDisplay, batches: [] });
        order.push(baseKey);
      }

      const group = groups.get(baseKey);
      const isNonPerishable = Boolean(rawRow.isNonPerishable) || (rawRow.daysToExpiry === null && !(rawRow.missingFields || []).includes('daysToExpiry'));
      const expKey = isNonPerishable
        ? 'NA'
        : rawRow.daysToExpiry !== null && rawRow.daysToExpiry !== undefined
          ? String(rawRow.daysToExpiry)
          : 'MISSING';
      const priceKey =
        rawRow.price !== null && rawRow.price !== undefined ? Number(rawRow.price).toFixed(2) : 'MISSING';

      const matchingBatch = group.batches.find(
        (b) => b._expKey === expKey && b._priceKey === priceKey
      );

      if (matchingBatch) {
        if (typeof rawRow.stock === 'number' && typeof matchingBatch.stock === 'number') {
          matchingBatch.stock = Number((matchingBatch.stock + rawRow.stock).toFixed(2));
        } else if (rawRow.stock !== null && matchingBatch.stock === null) {
          matchingBatch.stock = rawRow.stock;
        }
        if (typeof rawRow.dailyVelocity === 'number' && typeof matchingBatch.dailyVelocity === 'number') {
          matchingBatch.dailyVelocity = Math.max(matchingBatch.dailyVelocity, rawRow.dailyVelocity);
        } else if (rawRow.dailyVelocity !== null && matchingBatch.dailyVelocity === null) {
          matchingBatch.dailyVelocity = rawRow.dailyVelocity;
        }
        if (Array.isArray(rawRow.estimatedFields) && rawRow.estimatedFields.length > 0) {
          matchingBatch.estimatedFields = Array.from(
            new Set([...(matchingBatch.estimatedFields || []), ...rawRow.estimatedFields])
          );
        }
      } else {
        group.batches.push({
          ...rawRow,
          name: baseDisplay,
          baseSku: baseDisplay,
          isNonPerishable,
          missingFields: [...(rawRow.missingFields || [])],
          estimatedFields: [...(rawRow.estimatedFields || [])],
          _expKey: expKey,
          _priceKey: priceKey,
        });
      }
    }

    const result = [];
    for (const baseKey of order) {
      const { baseDisplay, batches } = groups.get(baseKey);
      if (batches.length === 1) {
        const single = { ...batches[0], name: baseDisplay, baseSku: baseDisplay, batchLabel: null };
        delete single._expKey;
        delete single._priceKey;
        result.push(single);
      } else {
        batches.forEach((batch, idx) => {
          const letter = String.fromCharCode(65 + (idx % 26));
          const expTag = batch.isNonPerishable
            ? 'NA'
            : batch.daysToExpiry !== null && batch.daysToExpiry !== undefined
              ? `${batch.daysToExpiry}d exp`
              : 'TBD';
          const labeled = {
            ...batch,
            name: `${baseDisplay} (Batch ${letter} • ${expTag})`,
            baseSku: baseDisplay,
            batchLabel: `Batch ${letter}`,
          };
          delete labeled._expKey;
          delete labeled._priceKey;
          result.push(labeled);
        });
      }
    }

    return result;
  }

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
        const priceStr = row.price !== null && row.price !== undefined ? row.price.toFixed(2) : '';
        return `${row.name}, ${stockStr}, ${velStr}, ${expStr}, ${priceStr}`;
      })
      .join('\n');
  }

  function mergeInventoryRows(existingRaw, incomingRaw, shouldAppend = true) {
    const incomingRows = parseInventoryRows(incomingRaw);
    if (!shouldAppend) {
      const consolidated = consolidateBatches(incomingRows);
      return {
        rows: consolidated,
        mergedText: consolidated.length > 0 ? formatRowsToCsv(consolidated) : String(incomingRaw || '').trim(),
        addedCount: consolidated.length,
        mergedCount: incomingRows.length - consolidated.length,
        totalCount: consolidated.length,
      };
    }

    const existingRows = parseInventoryRows(existingRaw);
    const combined = [...existingRows, ...incomingRows];
    const consolidated = consolidateBatches(combined);
    const netAdded = Math.max(0, consolidated.length - existingRows.length);
    const mergedCount = Math.max(0, incomingRows.length - netAdded);

    return {
      rows: consolidated,
      mergedText: formatRowsToCsv(consolidated),
      addedCount: netAdded,
      mergedCount,
      totalCount: consolidated.length,
    };
  }

  function computeFlashPrice(unitPrice, discountPct) {
    const price = Number(unitPrice) || 0;
    const pct = Math.max(0, Math.min(95, Number(discountPct) || 0));
    return Number((price * (1 - pct / 100)).toFixed(2));
  }

  /**
   * Pure deterministic, batch-aware, velocity-adjusted inventory triage ($0 API cost).
   * - Consolidates/labels duplicate SKU batches.
   * - Computes Expected Natural Sales, Expected Unsold Waste Units, Expected Waste Risk ($),
   *   Expiring Retail Value ($), and Projected Revenue Recovered ($).
   * - Enforces Mutual-Exclusion Rule: never triggers Stockout Reorder for any SKU family
   *   that currently has an active Expiring Soon or Dead Stock clearance alert, and evaluates
   *   total on-hand stock across all batches before flagging a stockout.
   */
  function analyzeInventory(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('At least one valid inventory item is required.');
    }

    for (const item of items) {
      if (
        typeof item.stock !== 'number' ||
        item.stock < 0 ||
        typeof item.dailyVelocity !== 'number' ||
        item.dailyVelocity < 0 ||
        typeof item.price !== 'number' ||
        item.price < 0
      ) {
        throw new Error('Inventory numeric values (stock, dailyVelocity, price) must be non-negative numbers.');
      }
    }

    const normalizedItems = consolidateBatches(
      items.map((item) => ({
        ...item,
        isNonPerishable: item.daysToExpiry === null,
        missingFields: [],
      }))
    );

    const expiringSoon = [];
    const deadStock = [];
    const stockoutRisks = [];
    const healthy = [];

    let capitalAtRisk = 0;
    let expiringRetailValue = 0;
    let expectedWasteRisk = 0;
    let projectedRevenueRecovered = 0;
    let totalUnsoldWasteUnits = 0;

    // Pass 1: Compute per-batch Expiring Soon & Dead Stock + accumulate SKU-family totals
    const enrichedAll = [];
    const clearanceBaseSkus = new Set();
    const familyStats = new Map();

    for (const item of normalizedItems) {
      const baseKey = getBaseSkuName(item.name).toLowerCase();
      const daysOfCover = item.dailyVelocity > 0 ? Number((item.stock / item.dailyVelocity).toFixed(1)) : Infinity;
      const stockValue = Number((item.stock * item.price).toFixed(2));

      const stats = familyStats.get(baseKey) || { totalStock: 0, maxVelocity: 0 };
      stats.totalStock = Number((stats.totalStock + item.stock).toFixed(2));
      stats.maxVelocity = Math.max(stats.maxVelocity, item.dailyVelocity);
      familyStats.set(baseKey, stats);

      const enriched = {
        ...item,
        daysToExpiry: item.isNonPerishable ? null : item.daysToExpiry,
        daysOfCover: Number.isFinite(daysOfCover) ? daysOfCover : 999,
        stockValue,
        flags: [],
        recommendedDiscountPct: 0,
        flashPrice: Number(item.price.toFixed(2)),
        expectedNaturalSales: 0,
        expectedUnsoldWasteUnits: 0,
        expectedWasteRisk: 0,
        projectedRevenueRecovered: 0,
      };

      // 1. Expiring Soon: stock exceeds remaining shelf life
      if (
        enriched.daysToExpiry !== null &&
        enriched.daysToExpiry >= 0 &&
        daysOfCover > enriched.daysToExpiry
      ) {
        const expectedNaturalSales = Math.min(
          enriched.stock,
          Number((enriched.dailyVelocity * enriched.daysToExpiry).toFixed(2))
        );
        const expectedUnsoldWasteUnits = Math.max(
          0,
          Number((enriched.stock - expectedNaturalSales).toFixed(2))
        );
        const wasteRatio = enriched.stock > 0 ? expectedUnsoldWasteUnits / enriched.stock : 0;

        let urgencyDiscount = 25;
        let dealTierLabel = 'Fresh Saver';
        if (wasteRatio > 0.7 || enriched.daysToExpiry <= 1) {
          urgencyDiscount = 50;
          dealTierLabel = 'Clearance Flash Deal';
        } else if (wasteRatio >= 0.4 || enriched.daysToExpiry <= 2) {
          urgencyDiscount = 40;
          dealTierLabel = 'Priority Clearance';
        }

        const flashPrice = computeFlashPrice(enriched.price, urgencyDiscount);
        const wasteRiskDollars = Number((expectedUnsoldWasteUnits * enriched.price).toFixed(2));
        const recoveredDollars = Number((expectedUnsoldWasteUnits * flashPrice).toFixed(2));

        enriched.flags.push('EXPIRING_SOON');
        enriched.expectedNaturalSales = expectedNaturalSales;
        enriched.expectedUnsoldWasteUnits = expectedUnsoldWasteUnits;
        enriched.projectedWasteUnits = expectedUnsoldWasteUnits;
        enriched.wasteRatioPct = Math.round(wasteRatio * 100);
        enriched.expectedWasteRisk = wasteRiskDollars;
        enriched.projectedRevenueRecovered = recoveredDollars;
        enriched.dealTierLabel = dealTierLabel;
        enriched.recommendedDiscountPct = Math.max(enriched.recommendedDiscountPct, urgencyDiscount);
        enriched.flashPrice = flashPrice;

        expiringSoon.push(enriched);
        clearanceBaseSkus.add(baseKey);
        expiringRetailValue += stockValue;
        capitalAtRisk += stockValue;
        expectedWasteRisk += wasteRiskDollars;
        projectedRevenueRecovered += recoveredDollars;
        totalUnsoldWasteUnits += expectedUnsoldWasteUnits;
      }

      // 2. Dead Stock: Over 25 days of cover with low movement (<= 0.4/day) and stock >= 10
      if (enriched.stock >= 10 && (enriched.dailyVelocity <= 0.4 || daysOfCover >= 25)) {
        enriched.flags.push('DEAD_STOCK');
        if (!enriched.dealTierLabel) {
          enriched.dealTierLabel = daysOfCover > 60 ? 'Bundle Only / 20% OFF' : 'Slow-Mover Special';
        }
        enriched.recommendedDiscountPct = Math.max(enriched.recommendedDiscountPct, 20);
        enriched.flashPrice = computeFlashPrice(enriched.price, enriched.recommendedDiscountPct);
        clearanceBaseSkus.add(baseKey);
        if (!expiringSoon.includes(enriched)) {
          deadStock.push(enriched);
          capitalAtRisk += stockValue;
        }
      }

      enrichedAll.push({ enriched, baseKey });
    }

    // Pass 2: Mutual-Exclusion Stockout Risk Evaluation across total on-hand SKU-family stock
    const flaggedStockoutFamilies = new Set();
    for (const { enriched, baseKey } of enrichedAll) {
      const stats = familyStats.get(baseKey);
      const familyCover =
        stats && stats.maxVelocity > 0
          ? Number((stats.totalStock / stats.maxVelocity).toFixed(1))
          : Infinity;

      if (
        !clearanceBaseSkus.has(baseKey) &&
        !flaggedStockoutFamilies.has(baseKey) &&
        enriched.dailyVelocity > 0 &&
        familyCover <= 2.5
      ) {
        enriched.flags.push('STOCKOUT_RISK');
        enriched.familyTotalStock = stats.totalStock;
        enriched.familyDaysOfCover = familyCover;
        stockoutRisks.push(enriched);
        flaggedStockoutFamilies.add(baseKey);
      }

      if (enriched.flags.length === 0) {
        healthy.push(enriched);
      }
    }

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
        totalSkus: normalizedItems.length,
        expiringCount: expiringSoon.length,
        deadStockCount: deadStock.length,
        stockoutCount: stockoutRisks.length,
        healthyCount: healthy.length,
        capitalAtRisk: Number(capitalAtRisk.toFixed(2)),
        expiringRetailValue: Number(expiringRetailValue.toFixed(2)),
        expectedWasteRisk: Number(expectedWasteRisk.toFixed(2)),
        projectedRevenueRecovered: Number(projectedRevenueRecovered.toFixed(2)),
        totalUnsoldWasteUnits: Number(totalUnsoldWasteUnits.toFixed(1)),
      },
      expiringSoon,
      deadStock,
      stockoutRisks,
      healthy,
      bundleIdea,
    };
  }

  function normalizeTone(tone) {
    const cleaned = typeof tone === 'string' ? tone.trim().toLowerCase() : 'warm';
    return ALLOWED_TONES.has(cleaned) ? cleaned : 'warm';
  }

  function formatAudienceForPhrase(audience) {
    const cleaned = sanitizeText(audience, 80);
    if (!cleaned) return '';
    if (/^[A-Z]{2,}\b/.test(cleaned)) return cleaned;
    return cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  }

  function formatHumanExpiryHint(daysToExpiry) {
    if (daysToExpiry === null || daysToExpiry === undefined) return 'limited shelf batch';
    if (daysToExpiry <= 1) return 'last day — baked fresh!';
    if (daysToExpiry === 2) return 'expires tomorrow';
    return `only ${daysToExpiry} days left`;
  }

  function getDealUrgencyTag(item) {
    if (item.daysToExpiry !== null && item.daysToExpiry !== undefined) {
      if (item.daysToExpiry <= 1) return 'Last Day — Fresh!';
      if (item.daysToExpiry === 2) return 'Expires Tomorrow';
      return 'Limited Batch';
    }
    return 'Limited Batch';
  }

  function buildDeterministicCampaign({ shopName, shopType, analysis, tone = 'warm', audience = '' }) {
    const safeShop = sanitizeText(shopName, 60) || 'Neighborhood Store';
    const safeType = sanitizeText(shopType, 40) || 'Local Shop';
    const safeTone = normalizeTone(tone);
    const safeAudience = sanitizeText(audience, 80);
    const phrasedAudience = formatAudienceForPhrase(safeAudience);

    const targets = [...analysis.expiringSoon, ...analysis.deadStock].slice(0, 4);
    const targetLines =
      targets.length > 0
        ? targets
            .slice(0, 3)
            .map(
              (item) =>
                `• *${item.name}*: ${item.recommendedDiscountPct}% OFF ($${item.price.toFixed(2)} → $${item.flashPrice.toFixed(2)}, ${item.stock} left — ${formatHumanExpiryHint(
                  item.daysToExpiry
                )})`
            )
            .join('\n')
        : '• Fresh daily neighborhood specials available in-store today!';

    const bundleText = analysis.bundleIdea
      ? `\n🎁 *Neighbor Combo:* Buy ${analysis.bundleIdea.anchorItem} & get ${analysis.bundleIdea.promoItem} at ${analysis.bundleIdea.suggestedDiscountPct}% OFF!`
      : '';

    const maxDiscount = targets.length > 0 ? Math.max(...targets.map((t) => t.recommendedDiscountPct)) : 0;
    const audienceWarm = phrasedAudience
      ? `Made for ${phrasedAudience} — keeping good food & goods out of the bin with fresh savings:\n`
      : `We're keeping good food & goods out of the bin with fresh savings for our neighbors:\n`;
    const audienceUrgent = phrasedAudience
      ? `Calling ${phrasedAudience} — grab up to ${maxDiscount || 40}% OFF before closing tonight:\n`
      : `Grab up to ${maxDiscount || 40}% OFF before closing tonight:\n`;
    const audienceVip = phrasedAudience
      ? `First dibs for ${phrasedAudience} & our favorite regulars before we post in-store:\n`
      : `First dibs for our favorite regulars before we post in-store:\n`;

    const openers = {
      warm: `👋 *${safeShop} — Today's Neighborhood Specials!*\n\n${audienceWarm}`,
      urgent: `⚡ *${safeShop} — TODAY ONLY FLASH CLEARANCE!*\n\n${audienceUrgent}`,
      vip: `🌟 *${safeShop} — VIP Regulars Early Access!*\n\n${audienceVip}`,
    };

    const whatsappMessage =
      `${openers[safeTone] || openers.warm}${targetLines}${bundleText}\n\n` +
      `📍 Swing by today or reply *RESERVE* and we'll hold your bag at the counter!`;

    const posterHeadline =
      maxDiscount > 0
        ? `FLASH SALE: UP TO ${maxDiscount}% OFF TODAY!`
        : `${safeShop.toUpperCase()} DAILY FRESH SPECIALS`;

    const posterSubheadline =
      targets.length > 0
        ? targets.map((t) => `${t.name} (${t.recommendedDiscountPct}% OFF)`).join('  •  ')
        : `Support your local ${safeType.toLowerCase()} — fresh picks in store now`;

    const posterDeals = targets.map((item) => ({
      name: item.name,
      baseSku: item.baseSku || getBaseSkuName(item.name),
      originalPrice: Number(item.price.toFixed(2)),
      flashPrice: computeFlashPrice(item.price, item.recommendedDiscountPct),
      discountPct: item.recommendedDiscountPct,
      stock: item.stock,
      urgencyTag: getDealUrgencyTag(item),
    }));

    const reorderAlert =
      analysis.stockoutRisks.length > 0
        ? `Restock immediately: ${analysis.stockoutRisks
            .map((s) => `${s.name} (${s.daysOfCover}d cover left at ${s.dailyVelocity}/day)`)
            .join(', ')}.`
        : '';

    return {
      source: 'deterministic-client-engine',
      tone: safeTone,
      audience: safeAudience,
      whatsappMessage,
      posterHeadline,
      posterSubheadline,
      posterDeals,
      posterCallToAction: 'Text RESERVE or Ask at Counter • While Supplies Last',
      reorderAlert,
    };
  }

  /**
   * Cell-level AI provenance & Human-in-the-Loop verification state helpers.
   */
  function createEstimateState() {
    return {
      estimated: new Map(), // rowKey -> Set<fieldName>
      verified: new Set(),  // rowKey
    };
  }

  function markRowEstimated(state, rowKey, fields) {
    if (!rowKey || !Array.isArray(fields) || fields.length === 0) return;
    state.verified.delete(rowKey);
    state.estimated.set(rowKey, new Set(fields));
  }

  function acceptRowEstimate(state, rowKey) {
    if (!state || !rowKey) return false;
    const hadEstimate = state.estimated.delete(rowKey);
    if (hadEstimate) {
      state.verified.add(rowKey);
    }
    return hadEstimate;
  }

  function acceptAllEstimates(state) {
    if (!state) return 0;
    let count = 0;
    for (const rowKey of state.estimated.keys()) {
      state.verified.add(rowKey);
      count++;
    }
    state.estimated.clear();
    return count;
  }

  function getRowEstimateStatus(state, rowKey) {
    if (!state || !rowKey) return 'none';
    if (state.estimated.has(rowKey) && state.estimated.get(rowKey).size > 0) return 'ai-estimate';
    if (state.verified.has(rowKey)) return 'verified';
    return 'none';
  }

  function getCellProvenance(state, rowKey, fieldKey) {
    if (!state || !rowKey || !fieldKey) return 'explicit';
    const fields = state.estimated.get(rowKey);
    if (fields && fields.has(fieldKey)) return 'ai-estimated';
    if (state.verified.has(rowKey)) return 'verified';
    return 'explicit';
  }

  function hasUnverifiedEstimates(state) {
    if (!state) return false;
    for (const set of state.estimated.values()) {
      if (set && set.size > 0) return true;
    }
    return false;
  }

  return {
    MAX_ITEMS,
    MAX_RAW_LENGTH,
    sanitizeText,
    getBaseSkuName,
    normalizeItemName,
    parseOptionalNumber,
    parseExpiryCell,
    parseInventoryRows,
    consolidateBatches,
    formatRowsToCsv,
    mergeInventoryRows,
    computeFlashPrice,
    analyzeInventory,
    normalizeTone,
    formatAudienceForPhrase,
    formatHumanExpiryHint,
    getDealUrgencyTag,
    buildDeterministicCampaign,
    createEstimateState,
    markRowEstimated,
    acceptRowEstimate,
    acceptAllEstimates,
    getRowEstimateStatus,
    getCellProvenance,
    hasUnverifiedEstimates,
  };
});
