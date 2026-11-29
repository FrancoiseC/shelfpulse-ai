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

    return cleaned.replace(/\b(\d+)l\b/g, '$1L');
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
      return {
        rows: incomingRows,
        mergedText: incomingRows.length > 0 ? formatRowsToCsv(incomingRows) : String(incomingRaw || '').trim(),
        addedCount: incomingRows.length,
        totalCount: incomingRows.length,
      };
    }

    const existingRows = parseInventoryRows(existingRaw);
    const merged = [...existingRows];
    let addedCount = 0;

    for (const inc of incomingRows) {
      const incName = inc.name.toLowerCase();
      const isExactDuplicate = merged.some(
        (ex) =>
          ex.name.toLowerCase() === incName &&
          ex.stock === inc.stock &&
          ex.price === inc.price
      );
      if (!isExactDuplicate) {
        merged.push(inc);
        addedCount++;
      }
    }

    return {
      rows: merged,
      mergedText: formatRowsToCsv(merged),
      addedCount,
      totalCount: merged.length,
    };
  }

  function computeFlashPrice(unitPrice, discountPct) {
    const price = Number(unitPrice) || 0;
    const pct = Math.max(0, Math.min(95, Number(discountPct) || 0));
    return Number((price * (1 - pct / 100)).toFixed(2));
  }

  /**
   * Pure deterministic inventory triage (shared by Node backend & browser at $0 API cost).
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

      const daysOfCover = item.dailyVelocity > 0 ? Number((item.stock / item.dailyVelocity).toFixed(1)) : Infinity;
      const stockValue = Number((item.stock * item.price).toFixed(2));

      const enriched = {
        ...item,
        daysOfCover: Number.isFinite(daysOfCover) ? daysOfCover : 999,
        stockValue,
        flags: [],
        recommendedDiscountPct: 0,
        flashPrice: Number(item.price.toFixed(2)),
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
        enriched.flashPrice = computeFlashPrice(item.price, enriched.recommendedDiscountPct);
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
        enriched.flashPrice = computeFlashPrice(item.price, enriched.recommendedDiscountPct);
        if (!expiringSoon.includes(enriched)) {
          deadStock.push(enriched);
          capitalAtRisk += stockValue;
        }
      }

      // 3. Low-Cover Stockout Risk: actively selling items with <= 2.5 days of cover remaining
      if (item.dailyVelocity > 0 && daysOfCover <= 2.5) {
        enriched.flags.push('STOCKOUT_RISK');
        stockoutRisks.push(enriched);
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

  /**
   * Pure deterministic WhatsApp & Counter Flash Display campaign generator ($0 API cost).
   */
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
   * Pure state-transition helpers for "Accept AI Estimate" verification workflow.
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

  return {
    MAX_ITEMS,
    MAX_RAW_LENGTH,
    sanitizeText,
    normalizeItemName,
    parseOptionalNumber,
    parseExpiryCell,
    parseInventoryRows,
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
  };
});
