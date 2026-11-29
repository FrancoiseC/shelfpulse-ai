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

  /**
   * Sanitizes plain text input by stripping control characters, HTML tags/angle brackets,
   * and enforcing a maximum length.
   */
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

  /**
   * Normalizes minor OCR/handwriting typos and uniform-case item names into clean Title Case.
   */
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

  /**
   * Appends newly imported inventory rows to existing rows (skipping only exact duplicates where
   * item name, stock quantity, and unit price all match), or replaces when shouldAppend is false.
   */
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
  };
});
