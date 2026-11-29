# ShelfPulse AI

**ShelfPulse AI** turns handwritten shelf notes, PDF stock sheets, and CSV/spreadsheet exports into zero-waste **WhatsApp neighborhood flash campaigns** and **print-ready in-store counter signs** for independent local retailers (bakeries, corner groceries, pharmacies, and boutiques).

- **Live Demo (Google Cloud Run):** https://shelfpulse-ai-966885321713.us-east1.run.app
- **AI SDK & Models:** Official `@google/genai` SDK calling `gemini-4-hydrogen` with automatic fallback to `gemini-3.5-flash-lite` (plus a deterministic offline merchandising engine)
- **License:** MIT (`LICENSE`); built-in sample photo (`public/sample-stock-note.jpg`) is CC0 / Public Domain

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
- **1-Click Sample Photo + Multimodal Append-on-Import (Photo, PDF, CSV/TSV):**
  - Click **📷 Try Sample Stock Photo** to test image-to-inventory extraction immediately using the built-in 41 KB CC0 sample sheet (`public/sample-stock-note.jpg`), or download it via **⬇ Download Sample Note**.
  - **Append by default** (with an opt-in replace toggle) so uploading a receipt, handwritten photo, PDF, or CSV adds new items to your running stock list while deduplicating exact repeats.
  - **Structured JSON Extraction (`@google/genai`):** Calls `gemini-4-hydrogen` (falling back to `gemini-3.5-flash-lite`) with `responseMimeType: "application/json"` to extract `{ itemName, stockQty, dailySales, daysToExpiry, unitPrice }` while leaving unwritten fields `null` instead of inventing fake zeros, plus a zero-dependency native `node:zlib` PDF parser for digital PDFs.
  - **Field Editor Guardrails:** Auto-expands on partial rows, highlights missing cells (`Needs Input`), displays a live loading spinner & readable error banner, and offers **Fill Category Expiry Default** or **⚡ Auto-Fill Defaults & Run Triage**.
- **Deterministic Inventory Triage & Smart Cross-Sell Bundling:**
  - Calculates **Days of Cover**, **Projected Waste Units**, **Waste Ratio %**, and **Capital at Risk**.
  - Assigns tiered clearance actions (`Clearance Flash Deal` 50%, `Priority Clearance` 40%, `Fresh Saver` 25%, `Bundle Only / 20% OFF`, `Slow-Mover Special`) and pairs top at-risk items with fast-moving anchor staples.
- **Audience-Aware WhatsApp Campaigns & Print-Ready QR Counter Sign:**
  - Adapts natural retail phrasing (`last day — baked fresh!`, `expires tomorrow`, `limited shelf batch`) to the store's **Neighborhood Audience** across three instant voices (**Warm & Neighborly**, **Urgent Flash Sale**, **VIP Regulars**).
  - Zero-dependency **ISO/IEC 18004 QR Code SVG encoder** (`public/qrCode.js`) generating a real scannable WhatsApp `RESERVE` link inside Section 4, preserved in high-contrast cream styling in **Dark Mode** (`🌙 / ☀️`) and `@media print`.

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Browser Frontend (public/)                                               │
│  • index.html + styles.css (WCAG AA/AAA, Dark Mode, @media print)        │
│  • themeInit.js (flash-free prefers-color-scheme + localStorage)         │
│  • inventoryParser.js (UMD shared parser, OCR normalizer, append-merge)  │
│  • qrCode.js (zero-dependency ISO/IEC 18004 scannable SVG generator)     │
│  • app.js (Field Editor guardrails, upload spinner, zero-innerHTML DOM)  │
│  • sample-stock-note.jpg (41 KB CC0/Public Domain bakery stock sheet)    │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ POST /api/analyze (50 KB limit)
                                │ POST /api/extract-document (6 MB limit)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Node.js + Express Backend (server.js)                                    │
│  • Strict security headers (CSP, X-Frame-Options, nosniff, no powered-by)│
│  • src/inventoryEngine.js (imports shared UMD parser + triage engine)    │
│  • src/aiCampaignService.js (@google/genai: gemini-4-hydrogen ->         │
│    gemini-3.5-flash-lite, native PDF parser, deterministic fallback)     │
└──────────────────────────────────────────────────────────────────────────┘
```

### Project Structure
```text
shelfpulse-ai/
├── .env.example
├── .gitignore
├── LICENSE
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
│   ├── app.js
│   └── sample-stock-note.jpg
└── tests/
    └── engine.test.js
```

---

## Security & Accessibility
- **Strict Server-Side API Keys:** `GEMINI_API_KEY` is read exclusively in `src/aiCampaignService.js` (never exposed in `public/` or client globals). `.env`, `.env.local`, and `.env.*` are excluded in `.gitignore`.
- **Hardened HTTP & DOM:** Strict `Content-Security-Policy` (`script-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, per-route JSON caps (`50kb` / `6mb`), MIME allowlist + 4 MB upload guard, XSS/HTML stripping in `sanitizeText()`, and zero `innerHTML` writes.
- **Accessibility:** Explicit `<label for="...">` associations, `aria-live="polite"` on KPI/alerts/upload/poster regions, `aria-expanded` on Field Editor controls, keyboard `:focus-visible` outlines, and WCAG AA/AAA light & dark contrast.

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
GEMINI_API_KEY=your_api_key_here
```
Without a key (or on network/API failure), ShelfPulse AI automatically runs its deterministic merchandising engine, native PDF parser, and built-in CC0 sample extractor so demos never break.

---

## Testing
Run all unit, security, and HTTP integration tests using Node's native test runner:
```bash
npm test
```

---

## Cloud Run Deployment
```bash
gcloud run deploy shelfpulse-ai \
  --source . \
  --platform managed \
  --region us-east1 \
  --allow-unauthenticated \
  --set-env-vars="GEMINI_API_KEY=YOUR_API_KEY"
```
