const express = require('express');
const path = require('path');
const { parseRawInventory, analyzeInventory } = require('./src/inventoryEngine');
const { generateNeighborhoodCampaign, extractInventoryFromFile } = require('./src/aiCampaignService');

const app = express();
const PORT = Number(process.env.PORT) || 8080;

// Security headers & per-route JSON body limits
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ShelfPulse AI' });
});

app.post('/api/analyze', express.json({ limit: '50kb' }), async (req, res) => {
  try {
    const { shopName, shopType, rawInventory, tone, audience } = req.body || {};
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
    const { base64Data, mimeType, fileName, shopType } = req.body || {};
    const result = await extractInventoryFromFile({ base64Data, mimeType, fileName, shopType });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({
      error: err.message || 'Unable to extract inventory from uploaded file.',
    });
  }
}

app.post('/api/parse', express.json({ limit: '6mb' }), handleDocumentParse);
app.post('/api/extract-document', express.json({ limit: '6mb' }), handleDocumentParse);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ShelfPulse AI running on http://localhost:${PORT}`);
  });
}

module.exports = app;
