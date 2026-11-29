const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRawInventory, analyzeInventory, sanitizeText } = require('../src/inventoryEngine');
const { buildDeterministicCampaign, buildGeminiEndpoint } = require('../src/aiCampaignService');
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

test('buildDeterministicCampaign produces WhatsApp and poster copy', () => {
  const analysis = analyzeInventory([
    { name: 'Berry Muffin', stock: 15, dailyVelocity: 2, daysToExpiry: 2, price: 4.0 },
  ]);
  const campaign = buildDeterministicCampaign({
    shopName: 'Corner Bakery',
    shopType: 'Bakery',
    analysis,
  });

  assert.match(campaign.whatsappMessage, /Corner Bakery/);
  assert.match(campaign.whatsappMessage, /Berry Muffin/);
  assert.match(campaign.posterHeadline, /40% OFF/);
});

test('buildGeminiEndpoint routes AQ. keys to Vertex AI and standard keys to Gemini API', () => {
  const vertexUrl = buildGeminiEndpoint('gemini-2.5-flash', 'AQ.test-key');
  assert.match(vertexUrl, /^https:\/\/aiplatform\.googleapis\.com\/v1\/publishers\/google\/models\/gemini-2\.5-flash:generateContent\?key=/);

  const studioUrl = buildGeminiEndpoint('gemini-2.5-flash', 'AIza-test-key');
  assert.match(studioUrl, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent\?key=/);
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
        rawInventory: 'Milk, 20, 4, 2, 3.50\nEggs, 5, 8, 7, 5.00',
      }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.analysis.summary.expiringCount, 1);
    assert.equal(body.analysis.summary.stockoutCount, 1);
    assert.ok(body.campaign.whatsappMessage.includes('Test Market'));
  } finally {
    server.close();
  }
});
