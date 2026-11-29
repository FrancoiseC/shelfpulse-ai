# ShelfPulse AI

**ShelfPulse AI** turns handwritten shelf notes, PDF stock sheets, and CSV/spreadsheet exports into zero-waste **WhatsApp neighborhood flash campaigns** and **print-ready in-store counter signs** for independent local retailers (bakeries, corner groceries, pharmacies, and boutiques).

- **Live Demo (Google Cloud Run):** https://shelfpulse-ai-966885321713.us-east1.run.app
- **Total Tracked Size:** ~180 KB (single external runtime dependency: `express`)

---

## Problem Statement
Independent neighborhood shops lose margin every week to three silent inventory leaks:
1. **Perishable Expiry Waste** — fresh stock sitting on shelves longer than its remaining shelf life.
2. **Dead Stock Capital Lockup** — slow-moving specialty SKUs tying up working capital for 25–100+ days.
3. **Staple Stockouts** — fast-moving anchor items running dry while neighboring shelves over-accumulate.

Most small merchants track stock on paper pads or simple spreadsheets and lack enterprise ERP or marketing tools. **ShelfPulse AI** bridges that gap in under 30 seconds.

---

## Key Features
- **Instant Synced Startup & Store Presets:** Auto-loads and analyzes the **Neighborhood Bakery** preset from second zero, with one-click switching to **Corner Grocery** and **Local Pharmacy** (complete with tailored **Neighborhood Audience** defaults).
- **Multimodal Append-on-Import (Photo, PDF, CSV/TSV):**
  - **Append by default** (with an opt-in replace toggle) so uploading a receipt, handwritten note photo, PDF, or CSV adds new items to your running stock list while deduplicating exact repeats.
  - **Zero-dependency native PDF table extraction** (`node:zlib` FlateDecode decompression) for digital PDFs + **Gemini Vision** support for rotated/handwritten shelf photos.
  - **Graceful partial-row handling:** Preserves sparse handwritten entries (e.g., `"ALMOND CROISSAT 10"` → `"Almond Croissant, 10, , , "`), auto-expands the **Field Editor**, highlights missing cells (`Needs Input`), blocks triage until valid, and offers one-click **Fill Category Expiry Default** or **⚡ Auto-Fill Defaults & Run Triage**.
- **Deterministic Inventory Triage & Smart Cross-Sell Bundling:**
  - Calculates **Days of Cover**, **Projected Waste Units**, **Waste Ratio %**, and **Capital at Risk**.
  - Assigns tiered clearance actions (`Clearance Flash Deal` 50%, `Priority Clearance` 40%, `Fresh Saver` 25%, `Bundle Only / 20% OFF`, `Slow-Mover Special`) and pairs top at-risk items with fast-moving anchor staples.
- **Audience-Aware WhatsApp Campaigns & Tone Toggle:**
  - Adapts natural retail phrasing (`last day — baked fresh!`, `expires tomorrow`, `limited shelf batch`) to the store's **Neighborhood Audience** across three instant voices: **Warm & Neighborly**, **Urgent Flash Sale**, and **VIP Regulars**.
  - One-click **Copy Message** and pre-encoded **Open in WhatsApp** (`wa.me/?text=...`) sharing.
- **Print-Ready Counter Display with Scannable QR Code:**
  - Built-in zero-dependency **ISO/IEC 18004 QR Code SVG encoder** (`public/qrCode.js`) generating a real scannable WhatsApp `RESERVE` link for the store's current clearance deals.
  - High-contrast light/cream counter sign preserved in **Dark Mode** (`🌙 / ☀️`, `localStorage` + `prefers-color-scheme`) and isolated cleanly via `@media print`.

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Browser Frontend (public/)                                               │
│  • index.html + styles.css (WCAG AA/AAA, Dark Mode, @media print)        │
│  • themeInit.js (flash-free prefers-color-scheme + localStorage)         │
│  • inventoryParser.js (UMD shared parser, OCR normalizer, append-merge)  │
│  • qrCode.js (zero-dependency ISO/IEC 18004 scannable SVG generator)     │
│  • app.js (Field Editor guardrails, auto-fill, zero-innerHTML rendering) │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ POST /api/analyze (50 KB limit)
                                │ POST /api/extract-document (6 MB limit)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Node.js + Express Backend (server.js)                                    │
│  • Strict security headers (CSP, X-Frame-Options, nosniff, no powered-by)│
│  • src/inventoryEngine.js (imports shared UMD parser + triage engine)    │
│  • src/aiCampaignService.js (native PDF parser, Gemini AI Studio &       │
│    Vertex AI Express support, deterministic offline merchandising engine)│
└──────────────────────────────────────────────────────────────────────────┘
```

### Project Structure
```text
shelfpulse-ai/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── server.js
├── src/
│   ├── inventoryEngine.js
│   └── aiCampaignService.js
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── themeInit.js
│   ├── inventoryParser.js
│   ├── qrCode.js
│   └── app.js
└── tests/
    └── engine.test.js
```

---

## Security, Accessibility & Efficiency
- **Security:** Zero hardcoded credentials (`.env.example` template only); strict `Content-Security-Policy` (`script-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, per-route JSON body caps (`50kb` for `/api/analyze`, `6mb` for `/api/extract-document`), MIME allowlist + 4 MB upload guard, HTML/XSS tag stripping in `sanitizeText()`, and zero `innerHTML` DOM writes.
- **Accessibility:** Semantic HTML5 landmarks, skip-to-content link, explicit `<label for="...">` associations, `aria-live="polite"` on KPI cards, alerts, parser status, and poster regions, `aria-expanded` on the Field Editor toggle, high-contrast `:focus-visible` rings, and WCAG AA/AAA contrast in both light and dark themes.
- **Efficiency:** Only 1 production dependency (`express`), native Node test runner (`node:test`), native `node:zlib` PDF extraction, and a compact pure-JS QR encoder.

---

## Local Setup & Running

### Prerequisites
- Node.js `>= 20.0.0`

### Install & Start
```bash
npm install
npm start
```
Open http://localhost:8080 in your browser.

### Environment Variables (Optional)
Copy `.env.example` to `.env` (never commit `.env`):
```env
PORT=8080
GEMINI_API_KEY=your_api_key_here
GEMINI_MODEL=gemini-2.5-flash
```
- Supports both Google AI Studio and Vertex AI Express API keys, accessed strictly server-side in `src/aiCampaignService.js`.
- Without a key (or on network/API failure), ShelfPulse AI automatically runs its built-in deterministic merchandising engine and native PDF parser so demos never break.

---

## Testing
Run the full unit, security, and HTTP integration test suite using Node's native test runner:
```bash
npm test
```
Tests in `tests/engine.test.js` verify:
- Inventory triage math (`Expiring Soon`, `Dead Stock`, `Stockout Risk`, `Capital at Risk`, `projectedWasteUnits`, `dealTierLabel`, smart bundles)
- CSV/TSV/semicolon parsing, OCR typo normalization, partial-row preservation, and append-on-import merging + deduplication
- Input validation & security (negative values, HTML/XSS stripping, oversized text & file uploads, MIME allowlist, CSP & security headers)
- Native compressed PDF extraction and ISO/IEC 18004 QR code generation
- Live HTTP integration tests for `POST /api/analyze` and `POST /api/extract-document`

---

## Cloud Run Deployment
```bash
gcloud run deploy shelfpulse-ai \
  --source . \
  --platform managed \
  --region us-east1 \
  --allow-unauthenticated \
  --set-env-vars="GEMINI_API_KEY=YOUR_GEMINI_API_KEY"
```
