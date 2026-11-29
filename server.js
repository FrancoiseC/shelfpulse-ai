'use strict';

const express = require('express');
const path = require('path');
const { parseRawInventory, analyzeInventory } = require('./src/inventoryEngine');
const {
  generateNeighborhoodCampaign,
  extractInventoryFromFile,
  computePayloadHash,
} = require('./src/aiCampaignService');
const {
  applySecurityHeaders,
  validateAnalyzePayload,
  validateDocumentPayload,
  createVisionRateLimiter,
} = require('./src/securityMiddleware');

const app = express();
const PORT = Number(process.env.PORT) || 8080;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(applySecurityHeaders);
app.use(express.static(path.join(__dirname, 'public')));

const visionRateLimiter = createVisionRateLimiter({
  maxRequests: Number(process.env.VISION_RATE_LIMIT_MAX) || 15,
  windowMs: Number(process.env.VISION_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ShelfPulse AI' });
});

app.post('/api/analyze', express.json({ limit: '50kb' }), validateAnalyzePayload, async (req, res) => {
  try {
    const { shopName, shopType, rawInventory, tone, audience } = req.body;
    const items = parseRawInventory(rawInventory);
    const analysis = analyzeInventory(items);
    const campaign = await generateNeighborhoodCampaign({ shopName, shopType, analysis, tone, audience });

    return res.json({
      items,
      analysis,
      campaign,
    });
  } catch (err) {
    return res.status(400).json({
      error: err.message || 'Unable to process inventory data.',
    });
  }
});

async function handleDocumentParse(req, res) {
  try {
    const { base64Data, mimeType, fileName, shopType } = req.body;
    const result = await extractInventoryFromFile({ base64Data, mimeType, fileName, shopType });
    if (result.cached) {
      res.setHeader('X-ShelfPulse-Cache', 'HIT');
    }
    return res.json(result);
  } catch (err) {
    return res.status(400).json({
      error: err.message || 'Unable to extract inventory from uploaded file.',
    });
  }
}

app.post(
  '/api/parse',
  express.json({ limit: '6mb' }),
  validateDocumentPayload,
  visionRateLimiter,
  handleDocumentParse
);
app.post(
  '/api/extract-document',
  express.json({ limit: '6mb' }),
  validateDocumentPayload,
  visionRateLimiter,
  handleDocumentParse
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ShelfPulse AI running on http://localhost:${PORT}`);
  });
}

app.createVisionRateLimiter = createVisionRateLimiter;
app.visionRateLimiter = visionRateLimiter;
app.computePayloadHash = computePayloadHash;
module.exports = app;
