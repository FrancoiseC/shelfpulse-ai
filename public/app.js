const PRESETS = {
  bakery: {
    shopName: 'Sunrise Artisan Bakery',
    shopType: 'Bakery',
    audience: 'Morning commuters & neighborhood families',
    raw: [
      'Sourdough Country Loaves, 18, 4, 2, 7.50',
      'Almond Croissants, 24, 6, 1, 4.75',
      'Gluten-Free Berry Muffins, 22, 0.4, 3, 4.25',
      'Artisan Lavender Honey Jars, 30, 0.3, NA, 14.00',
      'Cinnamon Brioche Rolls, 9, 12, 2, 4.50',
    ].join('\n'),
  },
  grocery: {
    shopName: 'Elm Street Corner Market',
    shopType: 'Grocery Store',
    audience: 'Local families, evening cooks & nearby residents',
    raw: [
      'Organic Whole Milk 1L, 26, 5, 3, 4.20',
      'Hass Avocados (Ripe), 40, 8, 2, 1.80',
      'Imported Truffle Olive Oil, 19, 0.2, NA, 18.50',
      'Free-Range Eggs (Dozen), 8, 10, 9, 5.50',
      'Fresh Baby Spinach Packs, 15, 3, 2, 3.50',
    ].join('\n'),
  },
  pharmacy: {
    shopName: 'CareFirst Neighborhood Pharmacy',
    shopType: 'Pharmacy',
    audience: 'Neighborhood families, seniors & local commuters',
    raw: [
      'Probiotic Daily Capsules, 28, 1.5, 4, 24.00',
      'Herbal Throat Lozenges, 45, 0.3, NA, 8.50',
      'Pediatric Electrolyte Solution, 6, 5, 60, 7.25',
      'Vitamin D3 Gummies, 20, 2, 5, 15.00',
      'Digital Fever Thermometers, 16, 0.2, NA, 19.00',
    ].join('\n'),
  },
};

const CATEGORY_DEFAULTS = {
  Bakery: { expiry: '3', dailyVelocity: '4', price: '4.50' },
  'Grocery Store': { expiry: '3', dailyVelocity: '5', price: '4.00' },
  Pharmacy: { expiry: '30', dailyVelocity: '2', price: '12.00' },
  Boutique: { expiry: 'NA', dailyVelocity: '1', price: '24.00' },
};

const CLIENT_OCR_TYPOS = [
  [/\bcroissat(s?)\b/gi, 'croissant$1'],
  [/\bcroisant(s?)\b/gi, 'croissant$1'],
  [/\bcroissnt(s?)\b/gi, 'croissant$1'],
  [/\bcroisants\b/gi, 'croissants'],
  [/\bsourdogh\b/gi, 'sourdough'],
  [/\bchoclate\b/gi, 'chocolate'],
  [/\bchoclat\b/gi, 'chocolate'],
  [/\bchocolat\b/gi, 'chocolate'],
  [/\bbrioce\b/gi, 'brioche'],
  [/\bmufin(s?)\b/gi, 'muffin$1'],
  [/\bavacado(s?)\b/gi, 'avocado$1'],
  [/\bbaguete(s?)\b/gi, 'baguette$1'],
  [/\bexpresso\b/gi, 'espresso'],
  [/\blavendar\b/gi, 'lavender'],
];

const form = document.getElementById('inventory-form');
const shopNameInput = document.getElementById('shop-name');
const shopTypeInput = document.getElementById('shop-type');
const shopAudienceInput = document.getElementById('shop-audience');
const rawInput = document.getElementById('raw-inventory');
const statusBanner = document.getElementById('status-banner');
const analyzeBtn = document.getElementById('analyze-btn');
const confidenceBadge = document.getElementById('upload-confidence-badge');
const toneSelect = document.getElementById('tone-select');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const toggleGridBtn = document.getElementById('toggle-grid-btn');
const addRowBtn = document.getElementById('add-row-btn');
const fillExpiryBtn = document.getElementById('fill-expiry-btn');
const autoFillRunBtn = document.getElementById('autofill-run-btn');
const appendUploadToggle = document.getElementById('append-upload-toggle');
const structuredEditor = document.getElementById('structured-editor');
const structuredTbody = document.getElementById('structured-tbody');
const posterQrContainer = document.getElementById('poster-qr-container');

function applyTheme(theme) {
  const normalized = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', normalized);
  if (themeToggleBtn) {
    const isDark = normalized === 'dark';
    themeToggleBtn.textContent = isDark ? '☀️ Light' : '🌙 Dark';
    themeToggleBtn.setAttribute('aria-pressed', String(isDark));
    themeToggleBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem('shelfpulse-theme');
  } catch {
    saved = null;
  }
  const prefersDark =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

if (themeToggleBtn) {
  themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem('shelfpulse-theme', next);
    } catch {
      // Ignore storage errors in restricted environments
    }
  });
}

function normalizeClientItemName(rawName) {
  let cleaned = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const letters = cleaned.replace(/[^A-Za-z]/g, '');
  const isUniformCase = letters.length > 2 && (letters === letters.toUpperCase() || letters === letters.toLowerCase());
  for (const [pattern, replacement] of CLIENT_OCR_TYPOS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  if (isUniformCase) {
    cleaned = cleaned
      .toLowerCase()
      .replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
  } else {
    cleaned = cleaned.replace(/(^|[\s\-/(])([a-z])/g, (_m, sep, ch) => `${sep}${ch.toUpperCase()}`);
  }
  return cleaned.replace(/\b(\d+)l\b/g, '$1L');
}

function isValidNumberValue(val, stripCurrency = false) {
  let str = String(val ?? '').trim();
  if (!str || str === '?' || str.toLowerCase() === 'tbd') return false;
  if (stripCurrency) str = str.replace(/[^0-9.\-]/g, '');
  if (!str) return false;
  const num = Number(str);
  return !Number.isNaN(num) && Number.isFinite(num) && num >= 0;
}

function isValidExpiryValue(val) {
  const str = String(val ?? '').trim();
  if (!str || str === '?' || str.toLowerCase() === 'tbd') return false;
  const lower = str.toLowerCase();
  if (lower === 'na' || lower === 'n/a' || str === '-') return true;
  const num = Number(str);
  return !Number.isNaN(num) && Number.isFinite(num) && num >= 0;
}

function splitClientLine(line) {
  if (line.includes('\t') || line.includes(';') || line.includes(',')) {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    return line.split(delimiter).map((p) => p.trim());
  }
  const pairMatch = line.match(/^([A-Za-z][A-Za-z0-9\s()\-&/'.]+?)\s*[:\-]?\s+(\d+(?:\.\d+)?)$/);
  if (pairMatch) {
    return [pairMatch[1].trim(), pairMatch[2].trim()];
  }
  return [line.trim()];
}

function evaluateRowValues(vals) {
  const [name, stock, dailyVelocity, expiry, price] = vals;
  const missing = [];
  if (!String(name || '').trim()) missing.push('name');
  if (!isValidNumberValue(stock)) missing.push('stock');
  if (!isValidNumberValue(dailyVelocity)) missing.push('dailyVelocity');
  if (!isValidExpiryValue(expiry)) missing.push('daysToExpiry');
  if (!isValidNumberValue(price, true)) missing.push('price');
  return missing;
}

function parseClientRows(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const rows = [];
  for (const line of lines) {
    const parts = splitClientLine(line);
    const firstLower = (parts[0] || '').toLowerCase();
    if (firstLower === 'item' || firstLower === 'item name' || firstLower === 'name') continue;
    if (parts.length < 2 && !parts[0]) continue;

    const vals = [
      normalizeClientItemName(parts[0] || ''),
      (parts[1] ?? '').trim(),
      (parts[2] ?? '').trim(),
      (parts[3] ?? '').trim(),
      (parts[4] ?? '').replace(/[^0-9.\-]/g, '').trim(),
    ];
    const missingFields = evaluateRowValues(vals);
    rows.push({ vals, missingFields });
  }
  return rows;
}

function formatClientRowsToCsv(rows) {
  return rows.map((row) => row.vals.join(', ')).join('\n');
}

function mergeImportedInventory(existingRaw, incomingRaw, shouldAppend = true) {
  const incomingRows = parseClientRows(incomingRaw);
  if (!shouldAppend) {
    return {
      mergedText: incomingRows.length > 0 ? formatClientRowsToCsv(incomingRows) : String(incomingRaw || '').trim(),
      addedCount: incomingRows.length,
      totalCount: incomingRows.length,
    };
  }

  const existingRows = parseClientRows(existingRaw);
  const merged = [...existingRows];
  let addedCount = 0;

  for (const inc of incomingRows) {
    const incName = (inc.vals[0] || '').toLowerCase();
    const incStock = inc.vals[1] || '';
    const incPrice = inc.vals[4] || '';
    const isExactDuplicate = merged.some(
      (ex) =>
        (ex.vals[0] || '').toLowerCase() === incName &&
        (ex.vals[1] || '') === incStock &&
        (ex.vals[4] || '') === incPrice
    );
    if (!isExactDuplicate) {
      merged.push(inc);
      addedCount++;
    }
  }

  return {
    mergedText: formatClientRowsToCsv(merged),
    addedCount,
    totalCount: merged.length,
  };
}

function setConfidenceBadge(label, level) {
  if (!confidenceBadge) return;
  if (!label) {
    confidenceBadge.hidden = true;
    confidenceBadge.textContent = '';
    return;
  }
  confidenceBadge.hidden = false;
  confidenceBadge.className = `confidence-pill ${level === 'high' ? 'confidence-high' : 'confidence-warn'}`;
  confidenceBadge.textContent = label;
}

function openFieldEditor() {
  if (!structuredEditor || !toggleGridBtn || !addRowBtn) return;
  populateGridFromTextarea();
  structuredEditor.hidden = false;
  addRowBtn.hidden = false;
  toggleGridBtn.textContent = 'Hide Field Editor';
}

function updateRowVisualState(tr) {
  const inputs = Array.from(tr.querySelectorAll('input'));
  const vals = inputs.map((inp) => inp.value.trim());
  const missingFields = evaluateRowValues(vals);

  const fieldKeys = ['name', 'stock', 'dailyVelocity', 'daysToExpiry', 'price'];
  inputs.forEach((inp, idx) => {
    const isMissing = missingFields.includes(fieldKeys[idx]);
    inp.classList.toggle('cell-missing', isMissing);
    inp.placeholder = isMissing ? 'Needs Input' : '';
  });

  const statusCell = tr.querySelector('.row-status-pill');
  if (statusCell) {
    if (missingFields.length > 0) {
      statusCell.className = 'row-status-pill row-incomplete';
      statusCell.textContent = `⚠️ Complete ${missingFields.length} ${missingFields.length === 1 ? 'field' : 'fields'}`;
    } else {
      statusCell.className = 'row-status-pill row-ready';
      statusCell.textContent = '✓ Ready';
    }
  }
}

function syncTextareaFromGrid() {
  if (!structuredTbody) return;
  const rows = Array.from(structuredTbody.querySelectorAll('tr')).map((tr) => {
    updateRowVisualState(tr);
    const inputs = tr.querySelectorAll('input');
    return Array.from(inputs)
      .map((inp) => inp.value.trim())
      .join(', ');
  });
  rawInput.value = rows.join('\n');
  updateParserPreview();
}

function appendGridRow(vals = ['', '', '', '', '']) {
  if (!structuredTbody) return;
  const tr = document.createElement('tr');
  const labels = ['Item Name', 'Stock Qty', 'Daily Sales', 'Days to Expiry', 'Unit Price'];

  vals.forEach((val, idx) => {
    const td = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = val;
    inp.setAttribute('aria-label', labels[idx]);
    inp.style.width = idx === 0 ? '130px' : '64px';
    inp.style.padding = '0.3rem 0.4rem';
    inp.addEventListener('input', syncTextareaFromGrid);
    td.appendChild(inp);
    tr.appendChild(td);
  });

  const statusTd = document.createElement('td');
  const statusPill = document.createElement('span');
  statusPill.className = 'row-status-pill';
  statusTd.appendChild(statusPill);
  tr.appendChild(statusTd);

  const delTd = document.createElement('td');
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn-row-delete';
  delBtn.textContent = '✕';
  delBtn.setAttribute('aria-label', `Remove ${vals[0] || 'item'} row`);
  delBtn.addEventListener('click', () => {
    tr.remove();
    syncTextareaFromGrid();
  });
  delTd.appendChild(delBtn);
  tr.appendChild(delTd);

  structuredTbody.appendChild(tr);
  updateRowVisualState(tr);
}

function populateGridFromTextarea() {
  if (!structuredTbody) return;
  structuredTbody.innerHTML = '';
  const rows = parseClientRows(rawInput.value);
  for (const row of rows) {
    appendGridRow(row.vals);
  }
}

function updateQuickFillButtons(missingExpiryCount, missingFieldCount) {
  const category = shopTypeInput ? shopTypeInput.value : 'Bakery';
  const defaults = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS['Grocery Store'];
  const suffix = defaults.expiry === 'NA' ? 'NA' : `${defaults.expiry}d`;

  if (fillExpiryBtn) {
    fillExpiryBtn.textContent = `Fill Category Expiry Default (${suffix})`;
    fillExpiryBtn.hidden = missingExpiryCount === 0;
  }
  if (autoFillRunBtn) {
    autoFillRunBtn.hidden = missingFieldCount === 0;
  }
}

function updateParserPreview() {
  const previewEl = document.getElementById('parser-preview');
  const rows = parseClientRows(rawInput.value);

  const incompleteRows = rows.filter((r) => r.missingFields.length > 0);
  const missingFieldCount = rows.reduce((sum, r) => sum + r.missingFields.length, 0);
  const missingExpiryCount = rows.filter((r) => r.missingFields.includes('daysToExpiry')).length;

  updateQuickFillButtons(missingExpiryCount, missingFieldCount);

  if (rows.length === 0) {
    if (previewEl) {
      previewEl.className = 'parser-preview parser-warn';
      previewEl.textContent = '⚠ Enter at least 1 row: Item Name, Stock, Daily Sales, Days to Expiry, Price';
    }
    analyzeBtn.disabled = true;
    return { rows, missingFieldCount: 1, incompleteRowCount: 0 };
  }

  if (missingFieldCount > 0) {
    if (previewEl) {
      previewEl.className = 'parser-preview parser-warn';
      previewEl.textContent = `⚠ Complete highlighted fields to run triage (${rows.length} row${rows.length === 1 ? '' : 's'} imported • ${missingFieldCount} field${missingFieldCount === 1 ? '' : 's'} need input)`;
    }
    analyzeBtn.disabled = true;
    if (confidenceBadge && !confidenceBadge.hidden) {
      setConfidenceBadge(
        `⚠ ${rows.length} row${rows.length === 1 ? '' : 's'} imported • ${missingFieldCount} field${missingFieldCount === 1 ? '' : 's'} need input`,
        'warn'
      );
    }
    return { rows, missingFieldCount, incompleteRowCount: incompleteRows.length };
  }

  if (previewEl) {
    previewEl.className = 'parser-preview';
    previewEl.textContent = `✓ ${rows.length} valid inventory item${rows.length === 1 ? '' : 's'} parsed and ready`;
  }
  analyzeBtn.disabled = false;
  if (confidenceBadge && !confidenceBadge.hidden) {
    setConfidenceBadge(`✓ ${rows.length} row${rows.length === 1 ? '' : 's'} imported • Ready to analyze`, 'high');
  }
  return { rows, missingFieldCount: 0, incompleteRowCount: 0 };
}

function loadPreset(key) {
  const preset = PRESETS[key];
  if (!preset) return;
  shopNameInput.value = preset.shopName;
  shopTypeInput.value = preset.shopType;
  if (shopAudienceInput) {
    shopAudienceInput.value = preset.audience || '';
  }
  rawInput.value = preset.raw;
  statusBanner.textContent = '';
  setConfidenceBadge('', '');
  updateParserPreview();
  if (structuredEditor && !structuredEditor.hidden) {
    populateGridFromTextarea();
  }
}

document.querySelectorAll('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    loadPreset(btn.dataset.preset);
    handleAnalyze();
  });
});

function renderAlertsTable(analysis) {
  const tbody = document.getElementById('alerts-tbody');
  tbody.innerHTML = '';

  const flaggedRows = [
    ...analysis.expiringSoon.map((i) => ({ ...i, category: 'Expiring Soon', tagClass: 'tag-expiring' })),
    ...analysis.deadStock.map((i) => ({ ...i, category: 'Dead Stock', tagClass: 'tag-dead' })),
    ...analysis.stockoutRisks.map((i) => ({ ...i, category: 'Stockout Risk', tagClass: 'tag-stockout' })),
  ];

  if (flaggedRows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.textContent = 'Great news! No immediate expiry, dead-stock, or stockout risks detected.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const item of flaggedRows) {
    const tr = document.createElement('tr');

    const nameTd = document.createElement('td');
    nameTd.className = 'col-item';
    nameTd.textContent = item.name;

    const coverTd = document.createElement('td');
    coverTd.className = 'col-nowrap';
    const expiryPart = item.daysToExpiry !== null ? ` • expires in ${item.daysToExpiry}d` : ' • non-perishable';
    coverTd.textContent = `${item.stock} units (${item.daysOfCover}d cover${expiryPart})`;

    const statusTd = document.createElement('td');
    statusTd.className = 'col-nowrap';
    const badge = document.createElement('span');
    badge.className = `tag ${item.tagClass}`;
    badge.textContent = item.category;
    statusTd.appendChild(badge);

    const actionTd = document.createElement('td');
    actionTd.textContent =
      item.category === 'Stockout Risk'
        ? `Reorder immediately (${item.dailyVelocity}/day velocity)`
        : item.dealTierLabel
          ? item.dealTierLabel.includes('%')
            ? item.dealTierLabel
            : `${item.dealTierLabel} (${item.recommendedDiscountPct}% OFF)`
          : `Run ${item.recommendedDiscountPct}% flash discount`;

    tr.append(nameTd, coverTd, statusTd, actionTd);
    tbody.appendChild(tr);
  }
}

function buildReserveQrUrl(shopName, analysis) {
  const safeShop = (shopName || 'Neighborhood Store').trim();
  const clearanceItems = [...analysis.expiringSoon, ...analysis.deadStock].slice(0, 3);
  const itemSummary =
    clearanceItems.length > 0
      ? clearanceItems.map((i) => `${i.name} (${i.recommendedDiscountPct}% OFF)`).join(', ')
      : 'today’s fresh specials';
  const reserveText = `Hi ${safeShop}! RESERVE my clearance items: ${itemSummary}`;
  return `https://wa.me/?text=${encodeURIComponent(reserveText)}`;
}

function renderPosterQrCode(reserveUrl) {
  if (!posterQrContainer || !window.ShelfPulseQR) return;
  posterQrContainer.dataset.qrUrl = reserveUrl;
  posterQrContainer.innerHTML = window.ShelfPulseQR.renderSvg(reserveUrl, 96);
}

async function handleAnalyze(event) {
  if (event) event.preventDefault();
  const check = updateParserPreview();
  if (check.missingFieldCount > 0 || check.rows.length === 0) {
    openFieldEditor();
    statusBanner.textContent = 'Complete highlighted fields to run triage.';
    return;
  }

  statusBanner.textContent = 'Analyzing stock and generating local campaign...';
  analyzeBtn.disabled = true;

  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: shopNameInput.value,
        shopType: shopTypeInput.value,
        audience: shopAudienceInput ? shopAudienceInput.value : '',
        rawInventory: rawInput.value,
        tone: toneSelect ? toneSelect.value : 'warm',
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Analysis failed.');
    }

    const { analysis, campaign } = data;
    document.getElementById('kpi-expiring').textContent = String(analysis.summary.expiringCount);
    document.getElementById('kpi-dead').textContent = String(analysis.summary.deadStockCount);
    document.getElementById('kpi-stockout').textContent = String(analysis.summary.stockoutCount);
    document.getElementById('kpi-capital').textContent = `$${analysis.summary.capitalAtRisk.toFixed(2)}`;

    const bundleEl = document.getElementById('bundle-callout');
    if (analysis.bundleIdea) {
      bundleEl.hidden = false;
      bundleEl.textContent = `Smart Bundle Opportunity: ${analysis.bundleIdea.rationale}`;
    } else {
      bundleEl.hidden = true;
    }

    const reorderEl = document.getElementById('reorder-callout');
    if (campaign.reorderAlert) {
      reorderEl.hidden = false;
      reorderEl.textContent = `Supplier Alert: ${campaign.reorderAlert}`;
    } else {
      reorderEl.hidden = true;
    }

    renderAlertsTable(analysis);

    const aiSourceBadge = document.getElementById('ai-source-badge');
    if (aiSourceBadge) {
      aiSourceBadge.textContent =
        campaign.source === 'gemini-ai' ? 'Generated by Gemini' : 'AI Merchandising Engine';
    }
    const whatsappEl = document.getElementById('whatsapp-output');
    whatsappEl.value = campaign.whatsappMessage;
    whatsappEl.style.height = 'auto';
    whatsappEl.style.height = `${Math.max(195, whatsappEl.scrollHeight + 8)}px`;
    document.getElementById('share-whatsapp-link').href =
      `https://wa.me/?text=${encodeURIComponent(campaign.whatsappMessage)}`;

    document.getElementById('poster-shop-label').textContent = shopNameInput.value.toUpperCase();
    document.getElementById('poster-headline').textContent = campaign.posterHeadline;
    document.getElementById('poster-subheadline').textContent = campaign.posterSubheadline;
    document.getElementById('poster-cta').textContent = campaign.posterCallToAction;
    renderPosterQrCode(buildReserveQrUrl(shopNameInput.value, analysis));

    statusBanner.textContent = 'Campaign ready! Share on WhatsApp or print your counter sign.';
  } catch (err) {
    statusBanner.textContent = err.message;
  } finally {
    updateParserPreview();
  }
}

document.getElementById('copy-whatsapp-btn').addEventListener('click', async () => {
  const whatsappEl = document.getElementById('whatsapp-output');
  const text = whatsappEl.value;
  if (!text) return;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
    } else {
      whatsappEl.select();
      document.execCommand('copy');
    }
    statusBanner.textContent = 'WhatsApp broadcast copied to clipboard!';
  } catch {
    whatsappEl.select();
    document.execCommand('copy');
    statusBanner.textContent = 'WhatsApp broadcast copied to clipboard!';
  }
});

document.getElementById('print-poster-btn').addEventListener('click', () => {
  window.print();
});

const fileInput = document.getElementById('stock-file-input');

if (fileInput) {
  fileInput.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    statusBanner.textContent = `Reading "${file.name}" and extracting stock rows...`;

    try {
      const shouldAppend = !appendUploadToggle || appendUploadToggle.checked;

      // Direct text/CSV/TSV spreadsheet import
      if (file.type === 'text/csv' || file.type === 'text/tab-separated-values' || /\.(csv|tsv|txt)$/i.test(file.name)) {
        const text = await file.text();
        const merged = mergeImportedInventory(rawInput.value, text, shouldAppend);
        rawInput.value = merged.mergedText;
        const check = updateParserPreview();
        const verb = shouldAppend ? `${merged.addedCount} appended (${check.rows.length} total)` : `${check.rows.length} imported`;

        if (check.missingFieldCount > 0) {
          openFieldEditor();
          setConfidenceBadge(
            `⚠ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • ${check.missingFieldCount} field${check.missingFieldCount === 1 ? '' : 's'} need input`,
            'warn'
          );
          statusBanner.textContent = `Loaded "${file.name}" (${verb}). Complete highlighted fields or click Auto-Fill Defaults & Run Triage.`;
          return;
        }
        if (structuredEditor && !structuredEditor.hidden) {
          populateGridFromTextarea();
        }
        setConfidenceBadge(`✓ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • Exact CSV Match`, 'high');
        statusBanner.textContent = `Loaded spreadsheet "${file.name}" (${verb}). Running analysis...`;
        await handleAnalyze();
        return;
      }

      // Photo or PDF multimodal extraction
      const base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Could not read selected file.'));
        reader.readAsDataURL(file);
      });

      const response = await fetch('/api/extract-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Data,
          mimeType: file.type,
          fileName: file.name,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Document extraction failed.');
      }

      const merged = mergeImportedInventory(rawInput.value, data.extractedText, shouldAppend);
      rawInput.value = merged.mergedText;
      const check = updateParserPreview();
      const verb = shouldAppend ? `appended ${merged.addedCount} row${merged.addedCount === 1 ? '' : 's'} (${check.rows.length} total)` : `imported ${check.rows.length} row${check.rows.length === 1 ? '' : 's'}`;

      setConfidenceBadge(
        check.missingFieldCount === 0
          ? `✓ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • Ready to analyze`
          : `⚠ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • ${check.missingFieldCount} field${check.missingFieldCount === 1 ? '' : 's'} need input`,
        check.missingFieldCount === 0 ? 'high' : 'warn'
      );

      if (check.missingFieldCount > 0) {
        openFieldEditor();
        statusBanner.textContent = `From "${file.name}": ${verb}. Complete highlighted fields or click Auto-Fill Defaults & Run Triage.`;
        return;
      }

      if (structuredEditor && !structuredEditor.hidden) {
        populateGridFromTextarea();
      }
      statusBanner.textContent = `From "${file.name}": ${verb}. Running analysis...`;
      await handleAnalyze();
    } catch (err) {
      setConfidenceBadge('Extraction Failed', 'warn');
      statusBanner.textContent = err.message;
    } finally {
      fileInput.value = '';
    }
  });
}

if (fillExpiryBtn) {
  fillExpiryBtn.addEventListener('click', () => {
    const category = shopTypeInput ? shopTypeInput.value : 'Bakery';
    const defaults = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS['Grocery Store'];

    if (structuredEditor && structuredEditor.hidden) {
      openFieldEditor();
    }

    if (structuredTbody) {
      const trs = Array.from(structuredTbody.querySelectorAll('tr'));
      for (const tr of trs) {
        const expiryInput = tr.querySelectorAll('input')[3];
        if (expiryInput && !isValidExpiryValue(expiryInput.value)) {
          expiryInput.value = defaults.expiry;
        }
      }
      syncTextareaFromGrid();
      const expLabel = defaults.expiry === 'NA' ? 'NA' : `${defaults.expiry}d`;
      statusBanner.textContent = `Filled blank Expiry cells with ${category} default (${expLabel}). Enter Daily Sales & Price or click Auto-Fill Defaults & Run Triage.`;
    }
  });
}

if (autoFillRunBtn) {
  autoFillRunBtn.addEventListener('click', async () => {
    const category = shopTypeInput ? shopTypeInput.value : 'Bakery';
    const defaults = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS['Grocery Store'];

    if (structuredEditor && structuredEditor.hidden) {
      openFieldEditor();
    }

    if (structuredTbody) {
      const trs = Array.from(structuredTbody.querySelectorAll('tr'));
      for (const tr of trs) {
        const inputs = tr.querySelectorAll('input');
        if (inputs[1] && !isValidNumberValue(inputs[1].value)) inputs[1].value = '10';
        if (inputs[2] && !isValidNumberValue(inputs[2].value)) inputs[2].value = defaults.dailyVelocity;
        if (inputs[3] && !isValidExpiryValue(inputs[3].value)) inputs[3].value = defaults.expiry;
        if (inputs[4] && !isValidNumberValue(inputs[4].value, true)) inputs[4].value = defaults.price;
      }
      syncTextareaFromGrid();
      await handleAnalyze();
    }
  });
}

if (shopTypeInput) {
  shopTypeInput.addEventListener('change', () => {
    updateParserPreview();
  });
}

if (toneSelect) {
  toneSelect.addEventListener('change', () => {
    const check = updateParserPreview();
    if (check.rows.length > 0 && check.missingFieldCount === 0) {
      handleAnalyze();
    }
  });
}

if (toggleGridBtn) {
  toggleGridBtn.addEventListener('click', () => {
    const opening = structuredEditor.hidden;
    if (opening) populateGridFromTextarea();
    structuredEditor.hidden = !opening;
    addRowBtn.hidden = !opening;
    toggleGridBtn.textContent = opening ? 'Hide Field Editor' : '✎ Fill / Edit Individual Fields';
  });
}

if (addRowBtn) {
  addRowBtn.addEventListener('click', () => {
    appendGridRow(['', '', '', '', '']);
    syncTextareaFromGrid();
  });
}

rawInput.addEventListener('input', () => {
  updateParserPreview();
  if (document.activeElement === rawInput && structuredEditor && !structuredEditor.hidden) {
    populateGridFromTextarea();
  }
});
form.addEventListener('submit', handleAnalyze);

// Initialize theme, load default bakery preset, and sync initial dashboard state on startup
initTheme();
loadPreset('bakery');
handleAnalyze();
