const {
  MAX_RAW_LENGTH,
  sanitizeText,
  getBaseSkuName,
  normalizeItemName,
  parseInventoryRows,
  consolidateBatches,
  formatRowsToCsv,
  mergeInventoryRows,
  computeFlashPrice,
  analyzeInventory,
  createEstimateState,
  markRowEstimated,
  acceptRowEstimate,
  acceptAllEstimates,
  getRowEstimateStatus,
  getCellProvenance,
  hasUnverifiedEstimates,
} = require('../public/inventoryParser');

/**
 * Parses raw paper-log or CSV-style inventory text into complete items ready for triage.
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

module.exports = {
  sanitizeText,
  getBaseSkuName,
  normalizeItemName,
  parseInventoryRows,
  consolidateBatches,
  formatRowsToCsv,
  mergeInventoryRows,
  computeFlashPrice,
  parseRawInventory,
  analyzeInventory,
  createEstimateState,
  markRowEstimated,
  acceptRowEstimate,
  acceptAllEstimates,
  getRowEstimateStatus,
  getCellProvenance,
  hasUnverifiedEstimates,
};
