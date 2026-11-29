const express = require('express');
const path = require('path');
const { parseRawInventory, analyzeInventory } = require('./src/inventoryEngine');
const { generateNeighborhoodCampaign } = require('./src/aiCampaignService');

const app = express();
const PORT = Number(process.env.PORT) || 8080;

// Basic security headers & strict JSON body limit
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ShelfPulse AI' });
});

app.post('/api/analyze', async (req, res) => {
  try {
    const { shopName, shopType, rawInventory } = req.body || {};
    const items = parseRawInventory(rawInventory);
    const analysis = analyzeInventory(items);
    const campaign = await generateNeighborhoodCampaign({ shopName, shopType, analysis });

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

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ShelfPulse AI running on http://localhost:${PORT}`);
  });
}

module.exports = app;
