const zlib = require('node:zlib');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseRawInventory,
  parseInventoryRows,
  consolidateBatches,
  mergeInventoryRows,
  normalizeItemName,
  computeFlashPrice,
  analyzeInventory,
  sanitizeText,
  createEstimateState,
  markRowEstimated,
  acceptRowEstimate,
  acceptAllEstimates,
  getRowEstimateStatus,
  getCellProvenance,
  hasUnverifiedEstimates,
} = require('../src/inventoryEngine');
const {
  VISION_MODEL,
  VISION_MAX_OUTPUT_TOKENS,
  getVisionModel,
  clearExtractionCache,
  getExtractionCacheSize,
  parseStructuredExtractionJson,
  buildDeterministicCampaign,
  extractTextFromPdfBuffer,
  parsePdfTableText,
  formatAudienceForPhrase,
  extractInventoryFromFile,
} = require('../src/aiCampaignService');
const qrCode = require('../public/qrCode');
const app = require('../server');

test('sanitizeText strips control characters, HTML/XSS tags, and enforces max length', () => {
  const dirty = '  <script>alert(1)</script>Fresh <b>Bread</b>\u0000\u0007  ';
  assert.equal(sanitizeText(dirty, 30), 'Fresh Bread');
  assert.equal(sanitizeText('<img src=x onerror=alert(1)>Croissant', 40), 'Croissant');
  assert.equal(sanitizeText('abcdefghij', 5), 'abcde');
});

test('parseRawInventory parses CSV, TSV, and semicolon lines while skipping headers and comments', () => {
  const raw = [
    '# Morning stock check',
    'Item, Stock, Daily Sales, Days to Expiry, Price',
    'Sourdough Loaf, 12, 3, 2, 7.50',
    'Honey Jar\t20\t0.2\tNA\t15.00',
    'Olive Oil; 15; 0.3; NA; 18.00',
  ].join('\n');

  const items = parseRawInventory(raw);
  assert.equal(items.length, 3);
  assert.equal(items[0].name, 'Sourdough Loaf');
  assert.equal(items[0].daysToExpiry, 2);
  assert.equal(items[1].daysToExpiry, null);
  assert.equal(items[2].name, 'Olive Oil');
  assert.equal(items[2].price, 18);
});

test('parseRawInventory rejects empty, malformed, negative, incomplete, and oversized inputs', () => {
  assert.throws(() => parseRawInventory(''), /cannot be empty/i);
  assert.throws(() => parseRawInventory('invalid single column'), /could not parse/i);
  assert.throws(() => parseRawInventory('Almond Croissant, 10, , , '), /complete highlighted fields/i);
  assert.throws(() => parseRawInventory('Negative Stock, -5, 2, 3, 4.00'), /complete highlighted fields/i);
  assert.throws(() => parseRawInventory('Negative Sales, 10, -2, 3, 4.00'), /complete highlighted fields/i);
  assert.throws(() => parseRawInventory('Negative Expiry, 10, 2, -1, 4.00'), /complete highlighted fields/i);
  assert.throws(() => parseRawInventory('Negative Price, 10, 2, 3, -4.00'), /complete highlighted fields/i);
  assert.throws(() => parseRawInventory('a'.repeat(15001)), /exceeds maximum allowed length/i);
});

test('normalizeItemName fixes OCR typos and parseInventoryRows preserves partial rows with missingFields', () => {
  assert.equal(normalizeItemName('ALMOND CROISSAT'), 'Almond Croissant');
  assert.equal(normalizeItemName('ORGANIC WHOLE MILK 1L'), 'Organic Whole Milk 1L');

  const partial = parseInventoryRows('ALMOND CROISSAT 10\nChocolate Croissant, 10, , , \nHoney Jar, 12, 0.3, NA, 14.00');
  assert.equal(partial.length, 3);
  assert.equal(partial[0].name, 'Almond Croissant');
  assert.equal(partial[0].stock, 10);
  assert.equal(partial[0].dailyVelocity, null);
  assert.deepEqual(partial[0].missingFields, ['dailyVelocity', 'daysToExpiry', 'price']);
  assert.equal(partial[2].isNonPerishable, true);
  assert.deepEqual(partial[2].missingFields, []);
});

test('mergeInventoryRows consolidates matching expiry+price stock and labels differing batches Batch A / Batch B', () => {
  const existing = [
    'Chocolate Croissant, 10, 3, 2, 4.75',
    'Organic Whole Milk 1L, 26, 5, 3, 4.20',
  ].join('\n');

  // Same expiry (2d) and same unit price ($4.75) -> merges Stock Qty (10 + 5 = 15) into single row
  const mergedSame = mergeInventoryRows(existing, 'Chocolate Croissant, 5, 3, 2, 4.75', true);
  assert.equal(mergedSame.totalCount, 2);
  assert.equal(mergedSame.rows[0].name, 'Chocolate Croissant');
  assert.equal(mergedSame.rows[0].stock, 15);

  // Differing expiry (3d vs 2d) -> distinctly labeled Batch A (2d exp) and Batch B (3d exp)
  const splitBatches = mergeInventoryRows(existing, 'Chocolate Croissant, 10, 4, 3, 4.50', true);
  assert.equal(splitBatches.totalCount, 3);
  assert.equal(splitBatches.rows[0].name, 'Chocolate Croissant (Batch A • 2d exp)');
  assert.equal(splitBatches.rows[1].name, 'Chocolate Croissant (Batch B • 3d exp)');

  // Replace mode overwrites cleanly
  const replaced = mergeInventoryRows(existing, 'Fresh Baguettes, 15, 5, 1, 3.50', false);
  assert.equal(replaced.totalCount, 1);
  assert.doesNotMatch(replaced.mergedText, /Organic Whole Milk/);
});

test('analyzeInventory enforces mutual-exclusion rule so clearance SKUs never trigger contradictory reorder alerts', () => {
  const items = [
    // Batch A has 12 units expiring in 1d (4/day -> 3d cover -> EXPIRING_SOON)
    { name: 'Chocolate Croissant', stock: 12, dailyVelocity: 4, daysToExpiry: 1, price: 4.5 },
    // Batch B has only 2 units with 5d expiry (0.5d cover on its own, BUT SKU family has 14 units total AND Batch A is on clearance!)
    { name: 'Chocolate Croissant', stock: 2, dailyVelocity: 4, daysToExpiry: 5, price: 4.75 },
    // Separate staple SKU genuinely running out (4 units / 8/day = 0.5d cover) -> SHOULD flag STOCKOUT_RISK
    { name: 'Cinnamon Brioche Rolls', stock: 4, dailyVelocity: 8, daysToExpiry: 4, price: 4.0 },
  ];

  const result = analyzeInventory(items);
  assert.equal(result.expiringSoon.length, 1);
  assert.equal(result.expiringSoon[0].name, 'Chocolate Croissant (Batch A • 1d exp)');
  // Contradictory reorder alert for Chocolate Croissant MUST be suppressed!
  assert.equal(result.stockoutRisks.length, 1);
  assert.equal(result.stockoutRisks[0].name, 'Cinnamon Brioche Rolls');
  assert.ok(result.stockoutRisks.every((r) => !r.name.includes('Chocolate Croissant')));
});

test('analyzeInventory computes velocity-adjusted Expected Waste Risk, Expiring Retail Value, and Projected Revenue Recovered', () => {
  const items = [
    // Almond Croissant: stock 20, vel 5, exp 1, price $4.50
    //   Expected Natural Sales = min(20, 5*1) = 5 -> Unsold Waste Units = 15 (75% waste -> 50% OFF -> $2.25 flash)
    //   Expected Waste Risk = 15 * 4.50 = $67.50 | Expiring Retail Value = 20 * 4.50 = $90.00 | Recovered = 15 * 2.25 = $33.75
    { name: 'Almond Croissant', stock: 20, dailyVelocity: 5, daysToExpiry: 1, price: 4.5 },
    // Sourdough Loaf: stock 10, vel 2, exp 2, price $4.50
    //   Expected Natural Sales = min(10, 2*2) = 4 -> Unsold Waste Units = 6 (60% waste -> 40% OFF -> $2.70 flash)
    //   Expected Waste Risk = 6 * 4.50 = $27.00 | Expiring Retail Value = 10 * 4.50 = $45.00 | Recovered = 6 * 2.70 = $16.20
    { name: 'Sourdough Loaf', stock: 10, dailyVelocity: 2, daysToExpiry: 2, price: 4.5 },
    // Truffle Oil: dead stock 25 * $20 = $500 (adds to capitalAtRisk, not expiringRetailValue)
    { name: 'Truffle Oil', stock: 25, dailyVelocity: 0.2, daysToExpiry: null, price: 20 },
    // Brioche Roll: stockout only (not in capitalAtRisk or waste risk)
    { name: 'Brioche Roll', stock: 6, dailyVelocity: 6, daysToExpiry: 3, price: 4.0 },
    // Sparkling Water: healthy
    { name: 'Sparkling Water', stock: 12, dailyVelocity: 3, daysToExpiry: 30, price: 2.0 },
  ];

  const result = analyzeInventory(items);
  assert.equal(result.summary.expiringCount, 2);
  assert.equal(result.summary.deadStockCount, 1);
  assert.equal(result.summary.stockoutCount, 1);
  assert.equal(result.summary.healthyCount, 1);
  assert.equal(result.summary.expiringRetailValue, 135);        // 90 + 45
  assert.equal(result.summary.capitalAtRisk, 635);              // 90 + 45 + 500
  assert.equal(result.summary.expectedWasteRisk, 94.5);         // 67.50 + 27.00
  assert.equal(result.summary.projectedRevenueRecovered, 49.95);// 33.75 + 16.20
  assert.equal(result.summary.totalUnsoldWasteUnits, 21);       // 15 + 6
  assert.equal(computeFlashPrice(4.5, 40), 2.7);
  assert.equal(result.expiringSoon[0].expectedNaturalSales, 5);
  assert.equal(result.expiringSoon[0].expectedUnsoldWasteUnits, 15);
  assert.equal(result.expiringSoon[0].expectedWasteRisk, 67.5);
  assert.equal(result.expiringSoon[0].projectedRevenueRecovered, 33.75);
  assert.ok(result.bundleIdea);
  assert.equal(result.bundleIdea.anchorItem, 'Brioche Roll');
  assert.equal(result.bundleIdea.promoItem, 'Almond Croissant');

  assert.throws(
    () => analyzeInventory([{ name: 'Bad Item', stock: -1, dailyVelocity: 2, daysToExpiry: 2, price: 5 }]),
    /non-negative/i
  );
});

test('Cell-level AI provenance flags and promo guardrail clear cleanly on Accept AI Estimate', () => {
  const state = createEstimateState();
  const keyA = 'almond croissant|10|3';
  const keyB = 'chocolate croissant|10|3';
  markRowEstimated(state, keyA, ['dailyVelocity', 'daysToExpiry', 'price']);
  markRowEstimated(state, keyB, ['dailyVelocity', 'daysToExpiry', 'price']);

  assert.equal(hasUnverifiedEstimates(state), true);
  // Stock was explicitly read from handwritten photo; dailyVelocity/daysToExpiry/price are AI-estimated
  assert.equal(getCellProvenance(state, keyA, 'stock'), 'explicit');
  assert.equal(getCellProvenance(state, keyA, 'dailyVelocity'), 'ai-estimated');
  assert.equal(getCellProvenance(state, keyA, 'daysToExpiry'), 'ai-estimated');
  assert.equal(getCellProvenance(state, keyA, 'price'), 'ai-estimated');
  assert.equal(getRowEstimateStatus(state, keyA), 'ai-estimate');

  assert.equal(acceptRowEstimate(state, keyA), true);
  assert.equal(getRowEstimateStatus(state, keyA), 'verified');
  assert.equal(getCellProvenance(state, keyA, 'price'), 'verified');
  assert.equal(hasUnverifiedEstimates(state), true); // keyB still unverified

  const acceptedRemaining = acceptAllEstimates(state);
  assert.equal(acceptedRemaining, 1);
  assert.equal(getRowEstimateStatus(state, keyB), 'verified');
  assert.equal(hasUnverifiedEstimates(state), false); // Guardrail cleared!
});

test('buildDeterministicCampaign produces warm copy, flash deal cards, lowercase audience, and hides empty reorder alerts', () => {
  const analysis = analyzeInventory([
    { name: 'Berry Muffin', stock: 15, dailyVelocity: 2, daysToExpiry: 2, price: 4.0 },
    { name: 'Almond Croissant', stock: 20, dailyVelocity: 5, daysToExpiry: 1, price: 4.5 },
  ]);

  const warm = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'warm',
    audience: 'Local families & students',
  });
  assert.match(warm.whatsappMessage, /Corner Bakery/);
  assert.match(warm.whatsappMessage, /Made for local families & students/);
  assert.match(warm.whatsappMessage, /expires tomorrow/);
  assert.match(warm.whatsappMessage, /last day — baked fresh!/);
  assert.equal(warm.reorderAlert, '');
  assert.equal(warm.posterDeals.length, 2);
  assert.equal(warm.posterDeals[0].originalPrice, 4);
  assert.equal(warm.posterDeals[0].flashPrice, 2);
  assert.equal(formatAudienceForPhrase('VIP regulars'), 'VIP regulars');

  const vip = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'vip',
    audience: 'Morning commuters & students',
  });
  assert.match(vip.whatsappMessage, /VIP Regulars Early Access/);
  assert.match(vip.whatsappMessage, /for morning commuters & students/);
});

test('vision config defaults to lowest-cost gemini-flash-latest with maxOutputTokens 1536', () => {
  const prevModel = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  try {
    assert.equal(VISION_MODEL, 'gemini-flash-latest');
    assert.equal(VISION_MAX_OUTPUT_TOKENS, 1536);
    assert.equal(getVisionModel(), 'gemini-flash-latest');
  } finally {
    if (prevModel !== undefined) process.env.GEMINI_MODEL = prevModel;
  }
});

test('parseStructuredExtractionJson normalizes OCR names and preserves missing fields as null', () => {
  const json = JSON.stringify([
    { itemName: 'ALMOND CROISSAT', stockQty: 10, dailySales: null, daysToExpiry: null, unitPrice: null },
    { itemName: 'Sourdough Loaf', stockQty: 6, dailySales: 4, daysToExpiry: 1, unitPrice: 7.5 },
    { itemName: 'Lavender Honey', stockQty: 15, dailySales: 0.3, daysToExpiry: 'NA', unitPrice: 14 },
  ]);

  const rows = parseStructuredExtractionJson(json);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Almond Croissant');
  assert.deepEqual(rows[0].missingFields, ['dailyVelocity', 'daysToExpiry', 'price']);
  assert.equal(rows[2].isNonPerishable, true);
});

test('extractInventoryFromFile caches identical uploads via SHA-256 and short-circuits sample-stock-note.jpg at $0 cost', async () => {
  clearExtractionCache();
  await assert.rejects(
    () => extractInventoryFromFile({ base64Data: 'abc', mimeType: 'application/zip', fileName: 'test.zip' }),
    /unsupported file type/i
  );
  await assert.rejects(
    () => extractInventoryFromFile({ base64Data: 'A'.repeat(5_500_001), mimeType: 'image/jpeg', fileName: 'huge.jpg' }),
    /too large/i
  );

  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const first = await extractInventoryFromFile({
      base64Data: 'ZmFrZS1pbWFnZS1wYXlsb2Fk',
      mimeType: 'image/jpeg',
      fileName: 'notepad.jpg',
      shopType: 'Bakery',
    });
    assert.equal(first.cached, false);
    assert.equal(first.estimatedFieldCount, 6);
    assert.equal(getExtractionCacheSize(), 1);

    // Exact same image bytes return cached result at $0 API cost
    const second = await extractInventoryFromFile({
      base64Data: 'ZmFrZS1pbWFnZS1wYXlsb2Fk',
      mimeType: 'image/jpeg',
      fileName: 'notepad-copy.jpg',
      shopType: 'Bakery',
    });
    assert.equal(second.cached, true);
    assert.equal(second.extractedText, first.extractedText);
    assert.equal(getExtractionCacheSize(), 1);

    // Built-in sample photo short-circuits deterministically at $0 API cost
    const sample = await extractInventoryFromFile({
      base64Data: 'YW55dGhpbmc=',
      mimeType: 'image/jpeg',
      fileName: 'sample-stock-note.jpg',
      shopType: 'Bakery',
    });
    assert.equal(sample.source, 'sample-note-deterministic');
    assert.equal(sample.rowCount, 3);
    assert.equal(sample.estimatedFieldCount, 0);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('qrCode generates a valid ISO/IEC 18004 QR matrix and SVG for WhatsApp reservation URLs', () => {
  const url = 'https://wa.me/?text=RESERVE%20Sunrise%20Bakery%3A%20Almond%20Croissants%20(50%25%20OFF)';
  const matrix = qrCode.generateMatrix(url);
  assert.ok(matrix.version >= 1 && matrix.version <= 10);
  assert.equal(matrix.modules[0][0], 1);
  assert.equal(matrix.modules[matrix.size - 8][8], 1);
  const svg = qrCode.renderSvg(url, 96);
  assert.match(svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"[^>]*>.*<path d="M.*<\/svg>$/);
});

test('extractTextFromPdfBuffer and parsePdfTableText extract compressed PDF stock rows natively', async () => {
  clearExtractionCache();
  const pdfContent = 'BT (Item Name) Tj (Stock Qty) Tj (Organic Whole Milk 1L) Tj (26) Tj (5) Tj (3) Tj ($4.20) Tj (Truffle Olive Oil) Tj (19) Tj (0.2) Tj (NA) Tj ($18.50) Tj ET';
  const compressed = zlib.deflateSync(Buffer.from(pdfContent, 'utf8'));
  const fakePdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
    compressed,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);

  const extractedText = extractTextFromPdfBuffer(fakePdf);
  const csvRows = parsePdfTableText(extractedText);
  assert.match(csvRows, /Organic Whole Milk 1L, 26, 5, 3, 4\.20/);

  const result = await extractInventoryFromFile({
    base64Data: fakePdf.toString('base64'),
    mimeType: 'application/pdf',
    fileName: 'Stock Entries.pdf',
  });
  assert.equal(result.source, 'native-pdf-parser');
  assert.equal(result.extractedText, csvRows);
});

test('POST /api/analyze sets security headers, sanitizes XSS, and returns structured analysis + campaign', async () => {
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: '<script>alert(1)</script>Test Market',
        shopType: 'Grocery Store',
        audience: 'Local families',
        rawInventory: 'Milk, 20, 4, 2, 3.50\nEggs, 5, 8, 7, 5.00',
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy') || '', /script-src 'self'/);

    const body = await res.json();
    assert.equal(body.analysis.summary.expiringCount, 1);
    assert.equal(body.analysis.summary.stockoutCount, 1);
    assert.ok(body.campaign.whatsappMessage.includes('Test Market'));
    assert.ok(!body.campaign.whatsappMessage.includes('<script>'));
    assert.ok(body.campaign.whatsappMessage.includes('Made for local families'));
  } finally {
    server.close();
  }
});

test('POST /api/parse caches duplicate uploads and enforces IP rate limit with friendly fallback message', async () => {
  clearExtractionCache();
  app.visionRateLimiter.reset();
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const badRes = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.5' },
      body: JSON.stringify({ base64Data: 'abc', mimeType: 'text/html', fileName: 'bad.html' }),
    });
    assert.equal(badRes.status, 400);

    // First upload misses cache; second identical upload returns X-ShelfPulse-Cache: HIT
    const first = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.9' },
      body: JSON.stringify({ base64Data: 'iVBORw0KGgpjYWNoZS10ZXN0', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-shelfpulse-cache'), null);

    const second = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.9' },
      body: JSON.stringify({ base64Data: 'iVBORw0KGgpjYWNoZS10ZXN0', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('x-shelfpulse-cache'), 'HIT');

    // Rate limiter triggers 429 on 16th request from same IP
    const testIp = '10.0.0.77';
    for (let i = 0; i < 15; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/api/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
        body: JSON.stringify({ base64Data: 'iVBORw0KGgpjYWNoZS10ZXN0', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
      });
      assert.equal(r.status, 200);
    }
    const blocked = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
      body: JSON.stringify({ base64Data: 'iVBORw0KGgpjYWNoZS10ZXN0', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(blocked.status, 429);
    const blockedBody = await blocked.json();
    assert.match(blockedBody.error, /Demo quota reached/i);

    // Built-in sample photo is exempt from quota
    const sampleRes = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
      body: JSON.stringify({ base64Data: '/9j/4HNhbXBsZQ==', mimeType: 'image/jpeg', fileName: 'sample-stock-note.jpg' }),
    });
    assert.equal(sampleRes.status, 200);
  } finally {
    app.visionRateLimiter.reset();
    server.close();
  }
});

test('securityMiddleware enforces magic-byte file signatures and defense-in-depth headers', async () => {
  const { verifyBinaryFileSignature } = require('../src/securityMiddleware');
  const fakeJpegBase64 = Buffer.from('not-a-real-jpeg-file').toString('base64');
  const invalidCheck = verifyBinaryFileSignature(fakeJpegBase64, 'image/jpeg');
  assert.equal(invalidCheck.valid, false);

  const validPdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj').toString('base64');
  const validCheck = verifyBinaryFileSignature(validPdfBase64, 'application/pdf');
  assert.equal(validCheck.valid, true);

  const server = app.listen(0);
  const { port } = server.address();
  try {
    const spoofRes = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'spoof.jpg',
        mimeType: 'image/jpeg',
        base64Data: fakeJpegBase64,
      }),
    });
    assert.equal(spoofRes.status, 400);
    assert.ok(spoofRes.headers.get('strict-transport-security'));
    assert.equal(spoofRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.ok(spoofRes.headers.get('permissions-policy'));
  } finally {
    server.close();
  }
});
