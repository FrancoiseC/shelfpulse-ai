# Security Policy

## Reporting & Secret Handling
- `GEMINI_API_KEY` is read strictly server-side from `process.env.GEMINI_API_KEY` inside `src/aiCampaignService.js` and is never bundled into `public/` client assets or committed to version control (`.env` is excluded via `.gitignore`).
- All uploaded images (`image/jpeg`, `image/png`, `image/webp`) and PDFs (`application/pdf`) undergo binary magic-byte header verification (`src/securityMiddleware.js`) before processing or multimodal model invocation.

## Transport & Browser Hardening
- Strict `Content-Security-Policy` (`script-src 'self'; object-src 'none'; frame-ancestors 'none'`), `Strict-Transport-Security` (HSTS), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, and `Cross-Origin-Resource-Policy` headers are enforced on every response.
- Per-route JSON payload caps (`50kb` on `/api/analyze`, `6mb` on `/api/parse`) and bounded per-IP rate limiting protect against payload abuse and quota exhaustion.
