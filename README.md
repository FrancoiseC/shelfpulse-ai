# ShelfPulse AI

**ShelfPulse AI** turns handwritten shelf notes, PDF stock sheets, and CSV/spreadsheet exports into zero-waste **WhatsApp neighborhood flash campaigns** and **print-ready in-store counter signs** for independent local retailers (bakeries, corner groceries, pharmacies, and boutiques).

- **Live Demo (Google Cloud Run):** https://shelfpulse-ai-966885321713.us-east1.run.app
- **AI SDK & Cost Protection:** Official `@google/genai` SDK (`gemini-flash-latest`, `maxOutputTokens: 512`), client-side `<canvas>` JPEG compression (`<= 1024px`), in-memory SHA-256 deduplication cache, IP rate limiting (15 calls / 15 min), and 100% deterministic client-side triage & campaign generation ($0 API cost).
- **License:** MIT (`LICENSE`); built-in sample photo (`public/sample-stock-note.jpg`) is CC0 / Public Domain.

---

## Chosen Vertical
**Independent Neighborhood Retail & Perishable Inventory Operations** — built specifically for independent local bakeries, corner groceries, neighborhood pharmacies, and boutique shops that track daily stock on handwritten pads, PDF supplier sheets, or basic CSV exports without enterprise ERP systems.

## Approach and Logic
ShelfPulse AI separates probabilistic multimodal extraction from deterministic financial triage:
1. **Multimodal Extraction with Cell-Level Provenance:** Uses `@google/genai` (`gemini-flash-latest`) to parse handwritten shelf notes, rotated photos, and compressed PDFs into structured SKU rows, flagging any inferred category defaults (`AI Est.`) until explicitly verified by the merchant.
2. **Batch-Aware SKU Deduplication:** Consolidates identical `(Item Name, Expiry, Unit Price)` rows while preserving distinct expiry lots as `Batch A` / `Batch B`.
3. **Mutual-Exclusion Reorder Guardrail:** Suppresses `Reorder immediately` stockout alerts whenever any batch of that SKU family is currently on Expiring Soon or Dead Stock clearance.

## How the Solution Works
1. **Ingest & Validate:** Merchants upload a photo, PDF, or CSV (or paste raw stock lines). `src/securityMiddleware.js` verifies binary magic-byte signatures (`JPEG`, `PNG`, `WebP`, `PDF`) before extraction, and a SHA-256 cache serves repeat uploads at `$0` API cost.
2. **Financial Triage:** The shared UMD engine (`public/inventoryParser.js` / `src/inventoryEngine.js`) calculates velocity-adjusted `Expected Waste Risk` and `Projected Revenue Recovered`.
3. **Instant Execution:** Generates localized WhatsApp neighborhood flash campaigns and a print-ready counter sign with a native zero-dependency ISO/IEC 18004 QR code (`public/qrCode.js`).

## Assumptions Made
- **Velocity Continuity:** Baseline daily unit sales (`Daily Sales`) remain steady across the remaining days to expiry unless flash-discounted.
- **Flash Clearance Elasticity:** Tiered neighborhood discounts (40%–50% off) clear projected unsold perishable units before expiration.
- **Zero-Downtime Offline Resilience:** If `GEMINI_API_KEY` is omitted or IP rate limits are reached, the deterministic parser and triage engine continue operating with zero service interruption.

## Problem Statement
Independent neighborhood shops lose margin every week to three silent inventory leaks:
1. **Perishable Expiry Waste** — fresh stock sitting on shelves longer than its remaining shelf life.
2. **Dead Stock Capital Lockup** — slow-moving specialty SKUs tying up working capital for 25–100+ days.
3. **Staple Stockouts** — fast-moving anchor items running dry while neighboring shelves over-accumulate.

Most small merchants track stock on paper pads or simple spreadsheets and lack enterprise ERP or marketing tools. **ShelfPulse AI** turns raw notes into financially rigorous triage and local flash campaigns in seconds.

---

## Key Features & Financial Rigor

### 1. Velocity-Adjusted Waste Math & Projected Revenue Recovered
Rather than overstating loss as `Stock × Price`, ShelfPulse AI accounts for baseline sales that will occur naturally before expiry:
- **Expected Natural Sales** = `min(Stock Qty, Daily Sales × Days to Expiry)`
- **Expected Unsold Waste Units** = `max(0, Stock Qty − Expected Natural Sales)`
- **Expected Waste Risk ($)** = `Expected Unsold Waste Units × Unit Price` *(true financial loss if no action is taken)*
- **Expiring Retail Value ($)** = `Stock Qty × Unit Price`
- **Projected Revenue Recovered ($)** = `Expected Unsold Waste Units × Flash Sale Price` *(displayed prominently alongside Expected Waste Risk with formula breakdown)*

### 2. Batch-Aware SKU Engine & Mutual-Exclusion Rule
- **Exact Batch Consolidation:** Duplicate rows sharing the same base `Item Name`, `Expiry (d)`, and `Unit Price` automatically consolidate their `Stock Qty` into a single row.
- **Automatic Batch Labeling:** Duplicate SKUs with differing expiry dates or unit prices are preserved as distinct batches (e.g., `Chocolate Croissant (Batch A • 2d exp)` and `Chocolate Croissant (Batch B • 3d exp)`).
- **Zero Contradictory Alerts:** Before triggering any `"Reorder immediately"` stockout alert, the engine evaluates **total on-hand stock across all batches** of that SKU family and suppresses reorder alerts whenever any batch of that SKU is currently on **Expiring Soon** or **Dead Stock** clearance.

### 3. Cell-Level AI Provenance & Human-in-the-Loop Promo Guardrail
- **Cell-Level Provenance:** When rotated/handwritten photo extraction infers category defaults (`Daily Sales`, `Expiry`, `Unit Price`), **only** the inferred cells are highlighted in amber with an `AI Est.` micro-badge and tooltip (`"Inferred from category default — verify before publishing"`), while explicitly written values remain clean.
- **Promo Guardrail:** While unaccepted AI estimates exist, warning banners appear on both the **WhatsApp Neighborhood Broadcast** and **In-Store Counter Flash Display** (tagging unverified deal cards as `Unverified AI Est.`) until the merchant clicks **✓ Accept AI Estimate** or **✓ Accept All AI Estimates**.

### 4. Zero-Waste Cost Protection & Retail-Ready Outputs
- **Top Control Bar:** Store Name, Category, Neighborhood Audience, Quick Presets, **📂 Start New Business from File** (drag-and-drop or upload Photo/PDF/CSV to launch a blank store), **+ New Store / Reset**, and **Light / Dark Mode** (`🌙 / ☀️`).
- **1-Click Sample Photo:** Built-in 41 KB CC0 sample sheet (`public/sample-stock-note.jpg`) runs the full extraction UI flow at **$0 API cost**.
- **Dual Print Modes (`@media print`):** **🖨 Print / Save Daily Report** (Store Name, Category, Timestamp, KPIs, Alerts Table, full WhatsApp copy) and **Print Counter Sign** (`8.5x11` / `A5`-friendly retail poster with strikethrough original → flash prices and an ISO/IEC 18004 scannable WhatsApp `RESERVE` QR code).

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Browser Frontend (public/)                                               │
│  • index.html + styles.css (WCAG AA/AAA, Dark Mode, Dual @media print)   │
│  • themeInit.js (flash-free prefers-color-scheme + localStorage)         │
│  • inventoryParser.js (UMD shared parser, batch engine, velocity-adjusted│
│    waste math, cell provenance state, $0 deterministic campaigns)        │
│  • qrCode.js (zero-dependency ISO/IEC 18004 scannable SVG generator)     │
│  • app.js (canvas JPEG compression, Field Editor provenance, guardrails) │
│  • sample-stock-note.jpg (41 KB CC0/Public Domain bakery stock sheet)    │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ POST /api/parse (6 MB limit, IP rate limit)
                                │ (Triage & campaigns run 100% client-side $0)
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Node.js + Express Backend (server.js)                                    │
│  • src/securityMiddleware.js (magic-byte check, HSTS, CSP, rate limit)   │
│  • SHA-256 extraction cache (X-ShelfPulse-Cache: HIT -> $0 repeat cost)  │
│  • src/inventoryEngine.js (Node wrapper over shared UMD parser/engine)   │
│  • src/aiCampaignService.js (@google/genai gemini-flash-latest,        │
│    maxOutputTokens: 512, native node:zlib PDF parser)                    │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## Local Setup & Testing

```bash
npm install
npm run lint
npm test
npm start
```
Open http://localhost:8080 in your browser.

### Environment Variables (Optional)
Copy `.env.example` to `.env` (never commit `.env` — excluded by `.gitignore`):
```env
GEMINI_API_KEY=your_api_key_here
```
`GEMINI_API_KEY` is accessed strictly server-side in `src/aiCampaignService.js` and is never exposed to the browser.

### Cloud Run Deployment
```bash
gcloud run deploy shelfpulse-ai \
  --source . \
  --platform managed \
  --region us-east1 \
  --allow-unauthenticated \
  --set-env-vars="GEMINI_API_KEY=YOUR_API_KEY"
```
