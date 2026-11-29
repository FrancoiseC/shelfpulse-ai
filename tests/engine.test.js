const zlib = require('node:zlib');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseRawInventory,
  parseInventoryRows,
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

test('mergeInventoryRows appends new rows, deduplicates exact matches, and preserves distinct quantities', () => {
  const existing = [
    'Organic Whole Milk 1L, 26, 5, 3, 4.20',
    'Hass Avocados (Ripe), 40, 8, 2, 1.80',
  ].join('\n');

  const appended = mergeInventoryRows(existing, 'ALMOND CROISSAT 10\nChocolate Croissant, 10, , , ', true);
  assert.equal(appended.addedCount, 2);
  assert.equal(appended.totalCount, 4);

  const deduped = mergeInventoryRows(appended.mergedText, 'Almond Croissant, 10, , , ', true);
  assert.equal(deduped.addedCount, 0);
  assert.equal(deduped.totalCount, 4);

  const distinctQty = mergeInventoryRows(appended.mergedText, 'Almond Croissant, 24, 6, 1, 4.75', true);
  assert.equal(distinctQty.addedCount, 1);
  assert.equal(distinctQty.totalCount, 5);

  const replaced = mergeInventoryRows(existing, 'Fresh Baguettes, 15, 5, 1, 3.50', false);
  assert.equal(replaced.totalCount, 1);
  assert.doesNotMatch(replaced.mergedText, /Organic Whole Milk/);
});

test('analyzeInventory computes Capital at Risk, flash prices, stockout risks, and rejects negative values', () => {
  const items = [
    { name: 'Almond Croissant', stock: 20, dailyVelocity: 5, daysToExpiry: 1, price: 4.5 }, // 90 at risk (expiring, 50% off -> $2.25)
    { name: 'Sourdough Loaf', stock: 10, dailyVelocity: 2, daysToExpiry: 2, price: 4.5 },   // 45 at risk (expiring, 40% off -> $2.70)
    { name: 'Truffle Oil', stock: 25, dailyVelocity: 0.2, daysToExpiry: null, price: 20 },  // 500 at risk (dead stock, 20% off -> $16.00)
    { name: 'Brioche Roll', stock: 6, dailyVelocity: 6, daysToExpiry: 3, price: 4.0 },      // 24 stockout only (NOT in capitalAtRisk)
    { name: 'Sparkling Water', stock: 12, dailyVelocity: 3, daysToExpiry: 30, price: 2.0 }, // healthy (NOT in capitalAtRisk)
  ];

  const result = analyzeInventory(items);
  assert.equal(result.summary.expiringCount, 2);
  assert.equal(result.summary.deadStockCount, 1);
  assert.equal(result.summary.stockoutCount, 1);
  assert.equal(result.summary.healthyCount, 1);
  assert.equal(result.summary.capitalAtRisk, 635); // 90 + 45 + 500
  assert.equal(computeFlashPrice(4.5, 40), 2.7);
  assert.equal(result.expiringSoon[0].flashPrice, 2.25);
  assert.equal(result.expiringSoon[1].flashPrice, 2.7);
  assert.ok(result.bundleIdea);
  assert.equal(result.bundleIdea.anchorItem, 'Brioche Roll');
  assert.equal(result.bundleIdea.promoItem, 'Almond Croissant');

  assert.throws(
    () => analyzeInventory([{ name: 'Bad Item', stock: -1, dailyVelocity: 2, daysToExpiry: 2, price: 5 }]),
    /non-negative/i
  );
});

test('Accept AI Estimate state transitions convert AI Estimate rows to Verified cleanly', () => {
  const state = createEstimateState();
  markRowEstimated(state, 'almond croissant|10', ['dailyVelocity', 'daysToExpiry', 'price']);
  markRowEstimated(state, 'chocolate croissant|10', ['dailyVelocity', 'daysToExpiry', 'price']);

  assert.equal(getRowEstimateStatus(state, 'almond croissant|10'), 'ai-estimate');
  assert.equal(getRowEstimateStatus(state, 'chocolate croissant|10'), 'ai-estimate');
  assert.equal(getRowEstimateStatus(state, 'sourdough|6'), 'none');

  assert.equal(acceptRowEstimate(state, 'almond croissant|10'), true);
  assert.equal(getRowEstimateStatus(state, 'almond croissant|10'), 'verified');
  assert.equal(getRowEstimateStatus(state, 'chocolate croissant|10'), 'ai-estimate');

  const acceptedRemaining = acceptAllEstimates(state);
  assert.equal(acceptedRemaining, 1);
  assert.equal(getRowEstimateStatus(state, 'chocolate croissant|10'), 'verified');
  assert.equal(state.estimated.size, 0);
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

test('vision config defaults to lowest-cost gemini-3.5-flash-lite with maxOutputTokens 512', () => {
  const prevModel = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  try {
    assert.equal(VISION_MODEL, 'gemini-3.5-flash-lite');
    assert.equal(VISION_MAX_OUTPUT_TOKENS, 512);
    assert.equal(getVisionModel(), 'gemini-3.5-flash-lite');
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
      body: JSON.stringify({ base64Data: 'Y2FjaGUtdGVzdA==', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-shelfpulse-cache'), null);

    const second = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.9' },
      body: JSON.stringify({ base64Data: 'Y2FjaGUtdGVzdA==', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('x-shelfpulse-cache'), 'HIT');

    // Rate limiter triggers 429 on 16th request from same IP
    const testIp = '10.0.0.77';
    for (let i = 0; i < 15; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/api/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
        body: JSON.stringify({ base64Data: 'Y2FjaGUtdGVzdA==', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
      });
      assert.equal(r.status, 200);
    }
    const blocked = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
      body: JSON.stringify({ base64Data: 'Y2FjaGUtdGVzdA==', mimeType: 'image/png', fileName: 'shelf.png', shopType: 'Bakery' }),
    });
    assert.equal(blocked.status, 429);
    const blockedBody = await blocked.json();
    assert.match(blockedBody.error, /Demo quota reached/i);

    // Built-in sample photo is exempt from quota
    const sampleRes = await fetch(`http://127.0.0.1:${port}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
      body: JSON.stringify({ base64Data: 'ZmFrZQ==', mimeType: 'image/jpeg', fileName: 'sample-stock-note.jpg' }),
    });
    assert.equal(sampleRes.status, 200);
  } finally {
    app.visionRateLimiter.reset();
    server.close();
  }
});
