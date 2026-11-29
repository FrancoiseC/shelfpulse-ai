const express = require('express');
const path = require('path');
const { parseRawInventory, analyzeInventory } = require('./src/inventoryEngine');
const {
  generateNeighborhoodCampaign,
  extractInventoryFromFile,
  computePayloadHash,
} = require('./src/aiCampaignService');

const app = express();
const PORT = Number(process.env.PORT) || 8080;

/**
 * Lightweight in-memory IP rate limiter for vision extraction endpoints (default: 15 calls / 15 min).
 */
function createVisionRateLimiter({ maxRequests = 15, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map();

  function middleware(req, res, next) {
    const fileName = String(req.body?.fileName || '').trim().toLowerCase();
    // Never count built-in $0 sample photo against user quota
    if (fileName === 'sample-stock-note.jpg') {
      return next();
    }

    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'local';

    const now = Date.now();
    const record = hits.get(ip);
    if (!record || now - record.windowStart >= windowMs) {
      hits.set(ip, { count: 1, windowStart: now });
      return next();
    }

    if (record.count >= maxRequests) {
      return res.status(429).json({
        error: 'Demo quota reached — edit rows directly or upload a CSV',
        rateLimited: true,
      });
    }

    record.count += 1;
    return next();
  }

  middleware.reset = () => hits.clear();
  return middleware;
}

const visionRateLimiter = createVisionRateLimiter({
  maxRequests: Number(process.env.VISION_RATE_LIMIT_MAX) || 15,
  windowMs: Number(process.env.VISION_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
});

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

app.post('/api/parse', express.json({ limit: '6mb' }), visionRateLimiter, handleDocumentParse);
app.post('/api/extract-document', express.json({ limit: '6mb' }), visionRateLimiter, handleDocumentParse);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ShelfPulse AI running on http://localhost:${PORT}`);
  });
}

app.createVisionRateLimiter = createVisionRateLimiter;
app.visionRateLimiter = visionRateLimiter;
app.computePayloadHash = computePayloadHash;
module.exports = app;
