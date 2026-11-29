# ShelfPulse AI

**ShelfPulse AI** helps independent neighborhood businesses (bakeries, grocery stores, pharmacies, and boutiques) convert manual paper or spreadsheet stock logs into zero-waste local sales.

## Key Features
- **Instant Stock & Expiry Triage:** Detects **Expiring Soon** items, slow-moving **Dead Stock**, and fast-moving **Stockout Risks** from simple comma-separated stock entries.
- **Smart Cross-Sell Bundling:** Automatically pairs at-risk inventory with high-velocity staples to drive foot traffic.
- **One-Click Neighborhood Campaigns:** Generates ready-to-send **WhatsApp broadcast messages** (with direct `wa.me` sharing) and a **printable in-store counter flash-sale sign**.

## Quick Start
```bash
npm install
npm test
npm start
```

Set `GEMINI_API_KEY` in your environment (see `.env.example`) to enable live Gemini-powered copywriting; the app also includes a built-in deterministic fallback engine.
