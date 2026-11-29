const zlib = require('node:zlib');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseRawInventory,
  parseInventoryRows,
  normalizeItemName,
  analyzeInventory,
  sanitizeText,
} = require('../src/inventoryEngine');
const {
  buildDeterministicCampaign,
  buildGeminiEndpoint,
  extractTextFromPdfBuffer,
  parsePdfTableText,
  formatAudienceForPhrase,
  extractInventoryFromFile,
} = require('../src/aiCampaignService');
const qrCode = require('../public/qrCode');
const app = require('../server');

test('sanitizeText strips control characters and enforces max length', () => {
  const dirty = '  Fresh Bread\u0000\u0007  ';
  assert.equal(sanitizeText(dirty, 20), 'Fresh Bread');
  assert.equal(sanitizeText('abcdefghij', 5), 'abcde');
});

test('parseRawInventory parses valid CSV lines and skips headers/comments', () => {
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

test('parseRawInventory throws on empty or malformed input', () => {
  assert.throws(() => parseRawInventory(''), /cannot be empty/i);
  assert.throws(() => parseRawInventory('invalid single column'), /could not parse/i);
  assert.throws(() => parseRawInventory('Almond Croissant, 10, , , '), /complete highlighted fields/i);
});

test('normalizeItemName fixes OCR typos and parseInventoryRows preserves partial rows with missingFields', () => {
  assert.equal(normalizeItemName('ALMOND CROISSAT'), 'Almond Croissant');
  assert.equal(normalizeItemName('ORGANIC WHOLE MILK 1L'), 'Organic Whole Milk 1L');

  const partial = parseInventoryRows('ALMOND CROISSAT 10\nChocolate Croissant, 10, , , \nHoney Jar, 12, 0.3, NA, 14.00');
  assert.equal(partial.length, 3);
  assert.equal(partial[0].name, 'Almond Croissant');
  assert.equal(partial[0].stock, 10);
  assert.equal(partial[0].dailyVelocity, null);
  assert.equal(partial[0].daysToExpiry, null);
  assert.equal(partial[0].price, null);
  assert.deepEqual(partial[0].missingFields, ['dailyVelocity', 'daysToExpiry', 'price']);

  assert.equal(partial[1].name, 'Chocolate Croissant');
  assert.deepEqual(partial[1].missingFields, ['dailyVelocity', 'daysToExpiry', 'price']);

  assert.equal(partial[2].isNonPerishable, true);
  assert.deepEqual(partial[2].missingFields, []);
});

test('analyzeInventory accurately identifies expiring, dead stock, stockout risks, and bundles', () => {
  const items = [
    { name: 'Almond Croissant', stock: 20, dailyVelocity: 5, daysToExpiry: 1, price: 4.5 },
    { name: 'Truffle Oil', stock: 25, dailyVelocity: 0.2, daysToExpiry: null, price: 20 },
    { name: 'Brioche Roll', stock: 6, dailyVelocity: 6, daysToExpiry: 3, price: 4.0 },
  ];

  const result = analyzeInventory(items);
  assert.equal(result.summary.expiringCount, 1);
  assert.equal(result.summary.deadStockCount, 1);
  assert.equal(result.summary.stockoutCount, 1);
  assert.equal(result.summary.capitalAtRisk, 590);
  assert.ok(result.bundleIdea);
  assert.equal(result.bundleIdea.anchorItem, 'Brioche Roll');
  assert.equal(result.bundleIdea.promoItem, 'Almond Croissant');
});

test('buildDeterministicCampaign produces warm natural retail copy and supports tone toggles', () => {
  const analysis = analyzeInventory([
    { name: 'Berry Muffin', stock: 15, dailyVelocity: 2, daysToExpiry: 2, price: 4.0 },
    { name: 'Almond Croissant', stock: 20, dailyVelocity: 5, daysToExpiry: 1, price: 4.5 },
    { name: 'Brioche Loaf', stock: 18, dailyVelocity: 2, daysToExpiry: 4, price: 6.5 },
  ]);

  const warm = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'warm',
  });
  assert.match(warm.whatsappMessage, /Corner Bakery/);
  assert.match(warm.whatsappMessage, /expires tomorrow/);
  assert.match(warm.whatsappMessage, /last day — baked fresh!/);
  assert.match(warm.whatsappMessage, /only 4 days left/);
  assert.doesNotMatch(warm.whatsappMessage, /fresh for \dd/);
  assert.equal(analysis.expiringSoon[0].projectedWasteUnits, 11);
  assert.equal(analysis.expiringSoon[0].wasteRatioPct, 73);
  assert.equal(analysis.expiringSoon[0].dealTierLabel, 'Clearance Flash Deal');
  assert.match(warm.posterHeadline, /50% OFF/);

  const urgent = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'urgent',
  });
  assert.equal(urgent.tone, 'urgent');
  assert.match(urgent.whatsappMessage, /TODAY ONLY FLASH CLEARANCE/);

  const vip = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'vip',
    audience: 'Morning commuters & students',
  });
  assert.equal(vip.tone, 'vip');
  assert.equal(vip.audience, 'Morning commuters & students');
  assert.match(vip.whatsappMessage, /VIP Regulars Early Access/);
  assert.match(vip.whatsappMessage, /for morning commuters & students/);

  const warmAudience = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
    tone: 'warm',
    audience: 'Local families & students',
  });
  assert.match(warmAudience.whatsappMessage, /Made for local families & students/);
  assert.equal(formatAudienceForPhrase('VIP regulars'), 'VIP regulars');
});

test('buildGeminiEndpoint routes AQ. keys to Vertex AI and standard keys to Gemini API', () => {
  const vertexUrl = buildGeminiEndpoint('gemini-2.5-flash', 'AQ.test-key');
  assert.match(vertexUrl, /^https:\/\/aiplatform\.googleapis\.com\/v1\/publishers\/google\/models\/gemini-2\.5-flash:generateContent\?key=/);

  const studioUrl = buildGeminiEndpoint('gemini-2.5-flash', 'AIza-test-key');
  assert.match(studioUrl, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent\?key=/);
});

test('extractInventoryFromFile rejects unsupported MIME types and falls back cleanly without API key', async () => {
  await assert.rejects(
    () => extractInventoryFromFile({ base64Data: 'abc', mimeType: 'application/zip', fileName: 'test.zip' }),
    /unsupported file type/i
  );

  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const result = await extractInventoryFromFile({
      base64Data: 'ZmFrZQ==',
      mimeType: 'image/jpeg',
      fileName: 'notepad.jpg',
    });
    assert.equal(result.source, 'partial-fallback-extractor');
    assert.equal(result.confidence, 'needs-input');
    assert.equal(result.rowCount, 2);
    assert.equal(result.missingFieldCount, 6);
    assert.match(result.confidenceLabel, /2 rows imported • 6 fields need input/);
    assert.equal(result.rows[0].name, 'Almond Croissant');
    assert.deepEqual(result.rows[0].missingFields, ['dailyVelocity', 'daysToExpiry', 'price']);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('qrCode generates a valid ISO/IEC 18004 QR matrix and SVG for WhatsApp reservation URLs', () => {
  const url = 'https://wa.me/?text=RESERVE%20Sunrise%20Bakery%3A%20Almond%20Croissants%20(50%25%20OFF)';
  const matrix = qrCode.generateMatrix(url);
  assert.ok(matrix.version >= 1 && matrix.version <= 10);
  assert.equal(matrix.size, matrix.version * 4 + 17);
  // Top-left finder core and dark module invariants
  assert.equal(matrix.modules[0][0], 1);
  assert.equal(matrix.modules[3][3], 1);
  assert.equal(matrix.modules[matrix.size - 8][8], 1);

  const svg = qrCode.renderSvg(url, 96);
  assert.match(svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"[^>]*>.*<path d="M.*<\/svg>$/);
});

test('extractTextFromPdfBuffer and parsePdfTableText extract compressed PDF stock rows natively', async () => {
  const pdfContent = 'BT (Item Name) Tj (Stock Qty) Tj (Organic Whole Milk 1L) Tj (26) Tj (5) Tj (3) Tj ($4.20) Tj (Truffle Olive Oil) Tj (19) Tj (0.2) Tj (NA) Tj ($18.50) Tj ET';
  const compressed = zlib.deflateSync(Buffer.from(pdfContent, 'utf8'));
  const fakePdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
    compressed,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);

  const extractedText = extractTextFromPdfBuffer(fakePdf);
  assert.match(extractedText, /Organic Whole Milk 1L/);

  const csvRows = parsePdfTableText(extractedText);
  assert.match(csvRows, /Organic Whole Milk 1L, 26, 5, 3, 4\.20/);
  assert.match(csvRows, /Truffle Olive Oil, 19, 0\.2, NA, 18\.50/);

  const result = await extractInventoryFromFile({
    base64Data: fakePdf.toString('base64'),
    mimeType: 'application/pdf',
    fileName: 'Stock Entries.pdf',
  });
  assert.equal(result.source, 'native-pdf-parser');
  assert.equal(result.confidence, 'high');
  assert.equal(result.extractedText, csvRows);
});

test('POST /api/analyze returns 200 with structured analysis and campaign', async () => {
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: 'Test Market',
        shopType: 'Grocery Store',
        audience: 'Local families',
        rawInventory: 'Milk, 20, 4, 2, 3.50\nEggs, 5, 8, 7, 5.00',
      }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.analysis.summary.expiringCount, 1);
    assert.equal(body.analysis.summary.stockoutCount, 1);
    assert.ok(body.campaign.whatsappMessage.includes('Test Market'));
    assert.ok(body.campaign.whatsappMessage.includes('Made for local families'));
  } finally {
    server.close();
  }
});

test('POST /api/extract-document validates MIME type and returns extracted inventory rows', async () => {
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const badRes = await fetch(`http://127.0.0.1:${port}/api/extract-document`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Data: 'abc', mimeType: 'text/html', fileName: 'bad.html' }),
    });
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`http://127.0.0.1:${port}/api/extract-document`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Data: 'ZmFrZQ==', mimeType: 'image/png', fileName: 'shelf.png' }),
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.ok(typeof body.extractedText === 'string' && body.extractedText.length > 0);
  } finally {
    server.close();
  }
});
