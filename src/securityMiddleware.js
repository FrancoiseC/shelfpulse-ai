'use strict';

const ALLOWED_IMAGE_AND_PDF_SIGNATURES = Object.freeze({
  'image/jpeg': (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  'image/png': (buf) =>
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a,
  'image/webp': (buf) =>
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP',
  'application/pdf': (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
});

/**
 * Verifies decoded binary magic bytes match the declared MIME type to block spoofed uploads.
 * @param {string} base64Data
 * @param {string} mimeType
 * @returns {{ valid: boolean, reason?: string }}
 */
function verifyBinaryFileSignature(base64Data, mimeType) {
  if (typeof base64Data !== 'string' || !base64Data.trim()) {
    return { valid: false, reason: 'Missing base64 file payload.' };
  }
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  const checker = ALLOWED_IMAGE_AND_PDF_SIGNATURES[normalizedMime];
  if (!checker) {
    return { valid: false, reason: 'Unsupported file MIME type.' };
  }

  const cleaned = base64Data.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { valid: false, reason: 'Malformed base64 encoding.' };
  }

  const headerBytes = Buffer.from(cleaned.slice(0, 32), 'base64');
  if (!checker(headerBytes)) {
    return { valid: false, reason: `File binary signature does not match declared ${normalizedMime}.` };
  }
  return { valid: true };
}

/**
 * Applies defense-in-depth HTTP security headers across all routes.
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function applySecurityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
}

/**
 * Validates JSON body structure for POST /api/analyze.
 */
function validateAnalyzePayload(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  if (typeof body.rawInventory !== 'string' || !body.rawInventory.trim()) {
    return res.status(400).json({ error: 'rawInventory must be a non-empty string.' });
  }
  return next();
}

/**
 * Validates JSON body and binary magic-byte file signature for document extraction endpoints.
 */
function validateDocumentPayload(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object.' });
  }
  const sigCheck = verifyBinaryFileSignature(body.base64Data, body.mimeType);
  if (!sigCheck.valid) {
    return res.status(400).json({ error: sigCheck.reason });
  }
  return next();
}

/**
 * Bounded in-memory IP rate limiter for multimodal extraction routes.
 */
function createVisionRateLimiter({ maxRequests = 15, windowMs = 15 * 60 * 1000, maxTrackedIps = 5000 } = {}) {
  const hits = new Map();

  function middleware(req, res, next) {
    const fileName = String(req.body?.fileName || '').trim().toLowerCase();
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
      if (hits.size >= maxTrackedIps) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey !== undefined) hits.delete(oldestKey);
      }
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

module.exports = {
  verifyBinaryFileSignature,
  applySecurityHeaders,
  validateAnalyzePayload,
  validateDocumentPayload,
  createVisionRateLimiter,
};
