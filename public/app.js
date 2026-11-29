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

const MAX_UPLOAD_DIMENSION = 1024;
const JPEG_COMPRESSION_QUALITY = 0.8;

const Parser = window.ShelfPulseParser;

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
const resetStoreBtn = document.getElementById('reset-store-btn');
const newStoreFileInput = document.getElementById('new-store-file-input');
const newStoreDropzone = document.getElementById('new-store-dropzone');
const printReportBtn = document.getElementById('print-report-btn');
const toggleGridBtn = document.getElementById('toggle-grid-btn');
const addRowBtn = document.getElementById('add-row-btn');
const fillExpiryBtn = document.getElementById('fill-expiry-btn');
const autoFillRunBtn = document.getElementById('autofill-run-btn');
const appendUploadToggle = document.getElementById('append-upload-toggle');
const structuredEditor = document.getElementById('structured-editor');
const structuredTbody = document.getElementById('structured-tbody');
const posterQrContainer = document.getElementById('poster-qr-container');
const posterDealsGrid = document.getElementById('poster-deals-grid');
const alertsEstimateBar = document.getElementById('alerts-estimate-bar');
const acceptAllEstimatesBtn = document.getElementById('accept-all-estimates-btn');
const whatsappGuardrailBanner = document.getElementById('whatsapp-guardrail-banner');
const posterGuardrailBanner = document.getElementById('poster-guardrail-banner');
const fileInput = document.getElementById('stock-file-input');
const trySamplePhotoBtn = document.getElementById('try-sample-photo-btn');
const uploadLoadingEl = document.getElementById('upload-loading');
const uploadLoadingText = document.getElementById('upload-loading-text');

const estimateState = Parser.createEstimateState();
let lastAnalysis = null;
let lastCampaign = null;

function makeRowKey(name, stock, expiry = '') {
  const base = Parser.getBaseSkuName(name).toLowerCase();
  const expNorm = expiry === null || expiry === undefined ? '' : String(expiry).trim().toLowerCase();
  return `${base}|${String(stock ?? '').trim()}|${expNorm}`;
}

function setStatusMessage(message, isError = false) {
  statusBanner.textContent = message;
  statusBanner.classList.toggle('status-error', Boolean(isError));
}

function setUploadLoading(isLoading, label = 'Extracting inventory rows...') {
  if (!uploadLoadingEl) return;
  uploadLoadingEl.hidden = !isLoading;
  if (uploadLoadingText) uploadLoadingText.textContent = label;
}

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

/**
 * Client-side canvas image compression: resizes photos to max 1024px (JPEG 0.8)
 * to keep uploads < 120 KB and minimize Gemini Vision token usage.
 */
async function compressImageToBase64(file) {
  const readRawDataUrl = () =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read selected file.'));
      reader.readAsDataURL(file);
    });

  const dataUrl = await readRawDataUrl();
  const stripPrefix = (url) => {
    const idx = url.indexOf(',');
    return idx >= 0 ? url.slice(idx + 1) : url;
  };

  if (!file.type || !file.type.startsWith('image/')) {
    return { base64Data: stripPrefix(dataUrl), mimeType: file.type || 'application/pdf' };
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = dataUrl;
    });

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (!origW || !origH) {
      return { base64Data: stripPrefix(dataUrl), mimeType: file.type };
    }

    const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(origW, origH));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { base64Data: stripPrefix(dataUrl), mimeType: file.type };
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const compressedUrl = canvas.toDataURL('image/jpeg', JPEG_COMPRESSION_QUALITY);
    return {
      base64Data: stripPrefix(compressedUrl),
      mimeType: 'image/jpeg',
    };
  } catch {
    return { base64Data: stripPrefix(dataUrl), mimeType: file.type };
  }
}

function rowObjectToInputValues(row) {
  return [
    row.name || '',
    row.stock !== null && row.stock !== undefined ? String(row.stock) : '',
    row.dailyVelocity !== null && row.dailyVelocity !== undefined ? String(row.dailyVelocity) : '',
    row.isNonPerishable ? 'NA' : row.daysToExpiry !== null && row.daysToExpiry !== undefined ? String(row.daysToExpiry) : '',
    row.price !== null && row.price !== undefined ? row.price.toFixed(2) : '',
  ];
}

function evaluateRowValues(vals) {
  const [name, stock, dailyVelocity, expiry, price] = vals;
  const missing = [];
  if (!Parser.sanitizeText(String(name || ''), 80)) missing.push('name');
  if (Parser.parseOptionalNumber(stock) === null) missing.push('stock');
  if (Parser.parseOptionalNumber(dailyVelocity) === null) missing.push('dailyVelocity');
  if (Parser.parseExpiryCell(expiry).missing) missing.push('daysToExpiry');
  if (Parser.parseOptionalNumber(price, true) === null) missing.push('price');
  return missing;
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
  toggleGridBtn.setAttribute('aria-expanded', 'true');
}

function syncPromoGuardrails() {
  const hasUnverified = Parser.hasUnverifiedEstimates(estimateState);
  if (alertsEstimateBar) alertsEstimateBar.hidden = !hasUnverified;
  if (whatsappGuardrailBanner) whatsappGuardrailBanner.hidden = !hasUnverified;
  if (posterGuardrailBanner) posterGuardrailBanner.hidden = !hasUnverified;

  const waEl = document.getElementById('whatsapp-output');
  const posterEl = document.getElementById('printable-poster');
  if (waEl) waEl.classList.toggle('promo-unverified', hasUnverified);
  if (posterEl) posterEl.classList.toggle('promo-unverified', hasUnverified);
}

function refreshEstimateUI() {
  if (structuredTbody) {
    for (const tr of Array.from(structuredTbody.querySelectorAll('tr'))) {
      updateRowVisualState(tr);
    }
  }
  if (lastAnalysis) {
    renderAlertsTable(lastAnalysis);
  }
  if (lastCampaign) {
    renderPosterDeals(lastCampaign.posterDeals);
  }
  syncPromoGuardrails();
}

function acceptSingleEstimate(rowKey) {
  if (Parser.acceptRowEstimate(estimateState, rowKey)) {
    refreshEstimateUI();
    setStatusMessage('AI estimate accepted and marked Verified.', false);
  }
}

function handleAcceptAllEstimates() {
  const count = Parser.acceptAllEstimates(estimateState);
  if (count > 0) {
    refreshEstimateUI();
    setConfidenceBadge(`✓ All ${count} AI estimate${count === 1 ? '' : 's'} verified`, 'high');
    setStatusMessage(`Verified all ${count} AI-estimated row${count === 1 ? '' : 's'}. Promo guardrail cleared.`, false);
  }
}

function updateRowVisualState(tr) {
  const inputs = Array.from(tr.querySelectorAll('input'));
  const vals = inputs.map((inp) => inp.value.trim());
  const missingFields = evaluateRowValues(vals);
  const rowKey = makeRowKey(vals[0], vals[1], vals[3]);
  const estStatus = Parser.getRowEstimateStatus(estimateState, rowKey);

  const fieldKeys = ['name', 'stock', 'dailyVelocity', 'daysToExpiry', 'price'];
  let estCount = 0;
  inputs.forEach((inp, idx) => {
    const fieldKey = fieldKeys[idx];
    const isMissing = missingFields.includes(fieldKey);
    const provenance = Parser.getCellProvenance(estimateState, rowKey, fieldKey);
    const isEstimated = !isMissing && provenance === 'ai-estimated';
    if (isEstimated) estCount++;

    inp.classList.toggle('cell-missing', isMissing);
    inp.classList.toggle('cell-estimated', isEstimated);
    inp.placeholder = isMissing ? 'Needs Input' : '';
    inp.title = isEstimated ? 'Inferred from category default — verify before publishing' : '';

    const microBadge = inp.parentElement ? inp.parentElement.querySelector('.ai-est-micro') : null;
    if (microBadge) {
      microBadge.hidden = !isEstimated;
    }
  });

  const statusCell = tr.querySelector('.row-status-cell');
  if (statusCell) {
    statusCell.replaceChildren();
    const pill = document.createElement('span');
    if (missingFields.length > 0) {
      pill.className = 'row-status-pill row-incomplete';
      pill.textContent = `⚠️ Complete ${missingFields.length} ${missingFields.length === 1 ? 'field' : 'fields'}`;
      statusCell.appendChild(pill);
    } else if (estStatus === 'ai-estimate' && estCount > 0) {
      pill.className = 'row-status-pill row-estimated';
      pill.textContent = 'AI Estimate';
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'btn-accept-estimate';
      acceptBtn.textContent = '✓ Accept';
      acceptBtn.setAttribute('aria-label', `Accept AI estimate for ${vals[0] || 'item'}`);
      acceptBtn.addEventListener('click', () => acceptSingleEstimate(rowKey));
      statusCell.append(pill, acceptBtn);
    } else if (estStatus === 'verified') {
      pill.className = 'row-status-pill row-ready';
      pill.textContent = '✓ Verified';
      statusCell.appendChild(pill);
    } else {
      pill.className = 'row-status-pill row-ready';
      pill.textContent = '✓ Ready';
      statusCell.appendChild(pill);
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
  const fieldKeys = ['name', 'stock', 'dailyVelocity', 'daysToExpiry', 'price'];

  vals.forEach((val, idx) => {
    const td = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'field-cell-wrap';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = val;
    inp.setAttribute('aria-label', labels[idx]);
    inp.style.width = idx === 0 ? '145px' : '64px';
    inp.style.padding = '0.3rem 0.4rem';
    inp.addEventListener('input', () => {
      const inputs = tr.querySelectorAll('input');
      const key = makeRowKey(inputs[0].value, inputs[1].value, inputs[3].value);
      const estSet = estimateState.estimated.get(key);
      if (estSet) {
        estSet.delete(fieldKeys[idx]);
        if (estSet.size === 0) {
          estimateState.estimated.delete(key);
          estimateState.verified.add(key);
        }
      }
      syncTextareaFromGrid();
      syncPromoGuardrails();
    });

    const micro = document.createElement('span');
    micro.className = 'ai-est-micro';
    micro.textContent = 'AI Est.';
    micro.hidden = true;

    wrap.append(inp, micro);
    td.appendChild(wrap);
    tr.appendChild(td);
  });

  const statusTd = document.createElement('td');
  const statusWrap = document.createElement('div');
  statusWrap.className = 'status-cell-stack row-status-cell';
  statusTd.appendChild(statusWrap);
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
  structuredTbody.replaceChildren();
  const rows = Parser.parseInventoryRows(rawInput.value);
  for (const row of rows) {
    appendGridRow(rowObjectToInputValues(row));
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
  let rows = [];
  try {
    rows = Parser.parseInventoryRows(rawInput.value);
  } catch (err) {
    if (previewEl) {
      previewEl.className = 'parser-preview parser-warn';
      previewEl.textContent = `⚠ ${err.message}`;
    }
    analyzeBtn.disabled = true;
    return { rows: [], missingFieldCount: 1, incompleteRowCount: 0 };
  }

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
  return { rows, missingFieldCount: 0, incompleteRowCount: 0 };
}

function resetStoreToBlank(showDropzone = true) {
  estimateState.estimated.clear();
  estimateState.verified.clear();
  lastAnalysis = null;
  lastCampaign = null;

  shopNameInput.value = '';
  if (shopAudienceInput) shopAudienceInput.value = '';
  rawInput.value = '';
  setConfidenceBadge('', '');
  setStatusMessage('Started a fresh store — enter your store name, drop a Photo/PDF/CSV above, or paste stock rows.', false);

  if (newStoreDropzone) {
    newStoreDropzone.hidden = !showDropzone;
  }
  syncPromoGuardrails();

  document.getElementById('kpi-expiring').textContent = '0';
  document.getElementById('kpi-dead').textContent = '0';
  document.getElementById('kpi-stockout').textContent = '0';
  document.getElementById('kpi-capital').textContent = '$0.00';
  const wasteRiskEl = document.getElementById('kpi-waste-risk');
  if (wasteRiskEl) wasteRiskEl.textContent = '$0.00';
  const expValEl = document.getElementById('kpi-expiring-value');
  if (expValEl) expValEl.textContent = '$0.00';
  const recEl = document.getElementById('kpi-recovered');
  if (recEl) recEl.textContent = '$0.00';
  const recSummaryEl = document.getElementById('kpi-recovered-summary');
  if (recSummaryEl) recSummaryEl.textContent = 'Recover $0.00 of $0.00 expected waste risk';

  const bundleEl = document.getElementById('bundle-callout');
  if (bundleEl) {
    bundleEl.hidden = true;
    bundleEl.textContent = '';
  }
  const reorderEl = document.getElementById('reorder-callout');
  if (reorderEl) {
    reorderEl.hidden = true;
    reorderEl.textContent = '';
  }

  const tbody = document.getElementById('alerts-tbody');
  if (tbody) {
    tbody.replaceChildren();
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.textContent = 'No inventory loaded yet — drop a Photo/PDF/CSV to start a new business or enter stock rows.';
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  const whatsappEl = document.getElementById('whatsapp-output');
  if (whatsappEl) whatsappEl.value = '';
  const reportWaEl = document.getElementById('report-whatsapp-print');
  if (reportWaEl) reportWaEl.textContent = '';
  document.getElementById('share-whatsapp-link').href = 'https://wa.me/';

  document.getElementById('poster-shop-label').textContent = 'MY NEIGHBORHOOD SHOP';
  const catPill = document.getElementById('poster-category-pill');
  if (catPill) catPill.textContent = shopTypeInput ? shopTypeInput.value : 'Local Shop';
  document.getElementById('poster-headline').textContent = 'ADD STOCK ENTRIES TO GENERATE DEALS';
  document.getElementById('poster-subheadline').textContent = 'Upload a photo, PDF, or CSV to generate your flash sign.';
  if (posterDealsGrid) {
    posterDealsGrid.replaceChildren();
    const note = document.createElement('p');
    note.className = 'poster-empty-note';
    note.textContent = 'Add stock items to populate live flash-sale price cards.';
    posterDealsGrid.appendChild(note);
  }
  document.getElementById('poster-cta').textContent = 'Text RESERVE or Ask at Counter • While Supplies Last';
  if (posterQrContainer) {
    posterQrContainer.replaceChildren();
    delete posterQrContainer.dataset.qrUrl;
  }

  if (structuredTbody) structuredTbody.replaceChildren();
  updateParserPreview();
  shopNameInput.focus();
}

function loadPreset(key) {
  const preset = PRESETS[key];
  if (!preset) return;
  estimateState.estimated.clear();
  estimateState.verified.clear();
  if (newStoreDropzone) newStoreDropzone.hidden = true;
  if (alertsEstimateBar) alertsEstimateBar.hidden = true;

  shopNameInput.value = preset.shopName;
  shopTypeInput.value = preset.shopType;
  if (shopAudienceInput) {
    shopAudienceInput.value = preset.audience || '';
  }
  rawInput.value = preset.raw;
  setStatusMessage('', false);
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

if (resetStoreBtn) {
  resetStoreBtn.addEventListener('click', () => resetStoreToBlank(true));
}

if (acceptAllEstimatesBtn) {
  acceptAllEstimatesBtn.addEventListener('click', handleAcceptAllEstimates);
}

document.querySelectorAll('.guardrail-accept-all-btn').forEach((btn) => {
  btn.addEventListener('click', handleAcceptAllEstimates);
});

function renderAlertsTable(analysis) {
  const tbody = document.getElementById('alerts-tbody');
  tbody.replaceChildren();

  const flaggedRows = [
    ...analysis.expiringSoon.map((i) => ({ ...i, category: 'Expiring Soon', tagClass: 'tag-expiring' })),
    ...analysis.deadStock.map((i) => ({ ...i, category: 'Dead Stock', tagClass: 'tag-dead' })),
    ...analysis.stockoutRisks.map((i) => ({ ...i, category: 'Stockout Risk', tagClass: 'tag-stockout' })),
  ];

  if (alertsEstimateBar) {
    alertsEstimateBar.hidden = estimateState.estimated.size === 0;
  }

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
    const expStr = item.daysToExpiry === null ? 'NA' : String(item.daysToExpiry);
    const rowKey = makeRowKey(item.name, item.stock, expStr);
    const estStatus = Parser.getRowEstimateStatus(estimateState, rowKey);

    const nameTd = document.createElement('td');
    nameTd.className = 'col-item';
    nameTd.textContent = item.name;

    const coverTd = document.createElement('td');
    coverTd.className = 'col-nowrap';
    const expiryPart = item.daysToExpiry !== null ? ` • expires in ${item.daysToExpiry}d` : ' • non-perishable';
    coverTd.textContent = `${item.stock} units (${item.daysOfCover}d cover${expiryPart})`;

    const statusTd = document.createElement('td');
    const statusStack = document.createElement('div');
    statusStack.className = 'status-cell-stack';

    const badge = document.createElement('span');
    badge.className = `tag ${item.tagClass}`;
    badge.textContent = item.category;
    statusStack.appendChild(badge);

    if (estStatus === 'ai-estimate') {
      const aiBadge = document.createElement('span');
      aiBadge.className = 'tag tag-ai-estimate';
      aiBadge.textContent = 'AI Estimate';
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'btn-accept-estimate';
      acceptBtn.textContent = '✓ Accept AI Estimate';
      acceptBtn.setAttribute('aria-label', `Accept AI estimate for ${item.name}`);
      acceptBtn.addEventListener('click', () => acceptSingleEstimate(rowKey));
      statusStack.append(aiBadge, acceptBtn);
    } else if (estStatus === 'verified') {
      const verBadge = document.createElement('span');
      verBadge.className = 'tag tag-verified';
      verBadge.textContent = '✓ Verified';
      statusStack.appendChild(verBadge);
    }

    statusTd.appendChild(statusStack);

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

function renderPosterDeals(deals) {
  if (!posterDealsGrid) return;
  posterDealsGrid.replaceChildren();

  if (!Array.isArray(deals) || deals.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'poster-empty-note';
    empty.textContent = 'All shelves healthy today — stop by for fresh daily neighborhood picks!';
    posterDealsGrid.appendChild(empty);
    return;
  }

  for (const deal of deals) {
    const row = document.createElement('div');
    row.className = 'poster-deal-row';

    const info = document.createElement('div');
    info.className = 'poster-deal-info';
    const nameEl = document.createElement('span');
    nameEl.className = 'poster-deal-name';
    nameEl.textContent = deal.name;

    const tagsWrap = document.createElement('div');
    tagsWrap.className = 'poster-deal-tags';
    const urgencyEl = document.createElement('span');
    urgencyEl.className = 'poster-deal-urgency';
    urgencyEl.textContent = deal.urgencyTag;
    tagsWrap.appendChild(urgencyEl);

    const dealKeyPrefix = `${Parser.getBaseSkuName(deal.name).toLowerCase()}|${String(deal.stock)}|`;
    const isDealUnverified = Array.from(estimateState.estimated.keys()).some((k) => k.startsWith(dealKeyPrefix));
    if (isDealUnverified) {
      const unvEl = document.createElement('span');
      unvEl.className = 'poster-deal-unverified';
      unvEl.textContent = 'Unverified AI Est.';
      tagsWrap.appendChild(unvEl);
    }

    info.append(nameEl, tagsWrap);

    const pricing = document.createElement('div');
    pricing.className = 'poster-deal-pricing';

    const origEl = document.createElement('span');
    origEl.className = 'poster-price-orig';
    origEl.textContent = `$${deal.originalPrice.toFixed(2)}`;

    const arrowEl = document.createElement('span');
    arrowEl.className = 'poster-price-arrow';
    arrowEl.textContent = '→';

    const flashEl = document.createElement('span');
    flashEl.className = 'poster-price-flash';
    flashEl.textContent = `$${deal.flashPrice.toFixed(2)}`;

    const pctEl = document.createElement('span');
    pctEl.className = 'poster-discount-pill';
    pctEl.textContent = `${deal.discountPct}% OFF`;

    pricing.append(origEl, arrowEl, flashEl, pctEl);
    row.append(info, pricing);
    posterDealsGrid.appendChild(row);
  }
}

function buildReserveQrUrl(shopName, analysis) {
  const safeShop = Parser.sanitizeText(shopName || 'My Neighborhood Shop', 60) || 'My Neighborhood Shop';
  const clearanceItems = [...analysis.expiringSoon, ...analysis.deadStock].slice(0, 3);
  const itemSummary =
    clearanceItems.length > 0
      ? clearanceItems.map((i) => `${i.name} (${i.recommendedDiscountPct}% OFF)`).join(', ')
      : "today's fresh specials";
  const reserveText = `Hi ${safeShop}! RESERVE my clearance items: ${itemSummary}`;
  return `https://wa.me/?text=${encodeURIComponent(reserveText)}`;
}

function renderPosterQrCode(reserveUrl) {
  if (!posterQrContainer || !window.ShelfPulseQR) return;
  posterQrContainer.dataset.qrUrl = reserveUrl;
  const svgEl = window.ShelfPulseQR.renderSvgElement(document, reserveUrl, 96);
  posterQrContainer.replaceChildren(svgEl);
}

function syncReportMetadata(whatsappMessage) {
  const safeShop = Parser.sanitizeText(shopNameInput.value, 60) || 'My Neighborhood Shop';
  const safeCat = shopTypeInput ? shopTypeInput.value : 'Local Store';
  const nameEl = document.getElementById('report-store-name');
  const catEl = document.getElementById('report-store-category');
  const dateEl = document.getElementById('report-generated-date');
  const waPrintEl = document.getElementById('report-whatsapp-print');

  if (nameEl) nameEl.textContent = safeShop;
  if (catEl) catEl.textContent = safeCat;
  if (dateEl) {
    dateEl.textContent = new Date().toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (waPrintEl && typeof whatsappMessage === 'string') {
    waPrintEl.textContent = whatsappMessage;
  }
}

/**
 * 100% deterministic client-side triage, WhatsApp copy generation, and Counter Display rendering ($0 API cost).
 */
async function handleAnalyze(event) {
  if (event) event.preventDefault();
  const check = updateParserPreview();
  if (check.missingFieldCount > 0 || check.rows.length === 0) {
    openFieldEditor();
    setStatusMessage('Complete highlighted fields to run triage.', true);
    return;
  }

  try {
    const activeShopName = Parser.sanitizeText(shopNameInput.value, 60) || 'My Neighborhood Shop';
    const activeShopType = shopTypeInput ? shopTypeInput.value : 'Bakery';
    const activeAudience = shopAudienceInput ? shopAudienceInput.value : '';
    const activeTone = toneSelect ? toneSelect.value : 'warm';

    const items = check.rows.map((row) => ({
      name: row.name,
      stock: row.stock,
      dailyVelocity: row.dailyVelocity,
      daysToExpiry: row.isNonPerishable ? null : row.daysToExpiry,
      price: row.price,
    }));

    const analysis = Parser.analyzeInventory(items);
    const campaign = Parser.buildDeterministicCampaign({
      shopName: activeShopName,
      shopType: activeShopType,
      analysis,
      tone: activeTone,
      audience: activeAudience,
    });

    lastAnalysis = analysis;
    lastCampaign = campaign;

    document.getElementById('kpi-expiring').textContent = String(analysis.summary.expiringCount);
    document.getElementById('kpi-dead').textContent = String(analysis.summary.deadStockCount);
    document.getElementById('kpi-stockout').textContent = String(analysis.summary.stockoutCount);
    document.getElementById('kpi-capital').textContent = `$${analysis.summary.capitalAtRisk.toFixed(2)}`;

    const wasteRiskEl = document.getElementById('kpi-waste-risk');
    if (wasteRiskEl) wasteRiskEl.textContent = `$${analysis.summary.expectedWasteRisk.toFixed(2)}`;
    const expValEl = document.getElementById('kpi-expiring-value');
    if (expValEl) expValEl.textContent = `$${analysis.summary.expiringRetailValue.toFixed(2)}`;
    const recEl = document.getElementById('kpi-recovered');
    if (recEl) recEl.textContent = `$${analysis.summary.projectedRevenueRecovered.toFixed(2)}`;
    const recSummaryEl = document.getElementById('kpi-recovered-summary');
    if (recSummaryEl) {
      recSummaryEl.textContent = `Recover $${analysis.summary.projectedRevenueRecovered.toFixed(2)} of $${analysis.summary.expectedWasteRisk.toFixed(2)} expected waste risk (${analysis.summary.totalUnsoldWasteUnits} unsold units)`;
    }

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
      reorderEl.textContent = '';
    }

    renderAlertsTable(analysis);

    const whatsappEl = document.getElementById('whatsapp-output');
    whatsappEl.value = campaign.whatsappMessage;
    whatsappEl.style.height = 'auto';
    whatsappEl.style.height = `${Math.max(195, whatsappEl.scrollHeight + 8)}px`;
    document.getElementById('share-whatsapp-link').href =
      `https://wa.me/?text=${encodeURIComponent(campaign.whatsappMessage)}`;

    document.getElementById('poster-shop-label').textContent = activeShopName.toUpperCase();
    const catPill = document.getElementById('poster-category-pill');
    if (catPill) catPill.textContent = activeShopType;
    document.getElementById('poster-headline').textContent = campaign.posterHeadline;
    document.getElementById('poster-subheadline').textContent = campaign.posterSubheadline;
    renderPosterDeals(campaign.posterDeals);
    document.getElementById('poster-cta').textContent = campaign.posterCallToAction;
    renderPosterQrCode(buildReserveQrUrl(activeShopName, analysis));
    syncReportMetadata(campaign.whatsappMessage);
    syncPromoGuardrails();

    setStatusMessage('Campaign ready! Share on WhatsApp, print your daily report, or print your counter sign.', false);
  } catch (err) {
    setStatusMessage(err.message, true);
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
    setStatusMessage('WhatsApp broadcast copied to clipboard!', false);
  } catch {
    whatsappEl.select();
    document.execCommand('copy');
    setStatusMessage('WhatsApp broadcast copied to clipboard!', false);
  }
});

document.getElementById('print-poster-btn').addEventListener('click', () => {
  document.body.dataset.printMode = 'poster';
  window.print();
});

if (printReportBtn) {
  printReportBtn.addEventListener('click', () => {
    syncReportMetadata(document.getElementById('whatsapp-output').value);
    document.body.dataset.printMode = 'report';
    window.print();
  });
}

window.addEventListener('afterprint', () => {
  delete document.body.dataset.printMode;
});

async function processUploadedFile(file, { startNewBusiness = false } = {}) {
  if (!file) return;

  if (startNewBusiness) {
    const presetNames = new Set(Object.values(PRESETS).map((p) => p.shopName));
    const currentName = shopNameInput.value.trim();
    resetStoreToBlank(false);
    if (currentName && !presetNames.has(currentName)) {
      shopNameInput.value = currentName;
    } else {
      const derivedName = Parser.normalizeItemName(file.name.replace(/\.[^.]+$/, '').replace(/[_\-]+/g, ' '));
      shopNameInput.value = derivedName && derivedName.length >= 3 ? derivedName : 'My Neighborhood Shop';
    }
  }

  setStatusMessage(`Reading "${file.name}" and extracting stock rows...`, false);
  setUploadLoading(true, `Processing "${file.name}"...`);

  try {
    const shouldAppend = startNewBusiness ? false : !appendUploadToggle || appendUploadToggle.checked;

    // Direct text/CSV/TSV spreadsheet import ($0 API cost)
    if (file.type === 'text/csv' || file.type === 'text/tab-separated-values' || /\.(csv|tsv|txt)$/i.test(file.name)) {
      const text = await file.text();
      if (!shouldAppend) {
        estimateState.estimated.clear();
        estimateState.verified.clear();
      }
      const merged = Parser.mergeInventoryRows(rawInput.value, text, shouldAppend);
      rawInput.value = merged.mergedText;
      const check = updateParserPreview();
      const verb = shouldAppend ? `${merged.addedCount} appended (${check.rows.length} total)` : `${check.rows.length} imported`;

      if (check.missingFieldCount > 0) {
        openFieldEditor();
        setConfidenceBadge(
          `⚠ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • ${check.missingFieldCount} field${check.missingFieldCount === 1 ? '' : 's'} need input`,
          'warn'
        );
        setStatusMessage(`Loaded "${file.name}" (${verb}). Complete highlighted fields or click Auto-Fill Defaults & Run Triage.`, false);
        return;
      }
      if (structuredEditor && !structuredEditor.hidden) {
        populateGridFromTextarea();
      }
      setConfidenceBadge(`✓ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • Exact CSV Match`, 'high');
      await handleAnalyze();
      return;
    }

    // Client-side canvas compression for images (max 1024px, JPEG 0.8) before sending to /api/parse
    const { base64Data, mimeType } = await compressImageToBase64(file);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);
    const response = await fetch('/api/parse', {
      signal: controller.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Data,
        mimeType,
        fileName: file.name,
        shopType: shopTypeInput ? shopTypeInput.value : 'Bakery',
      }),
    });

    clearTimeout(timeoutId);
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Document extraction failed.');
    }

    if (!shouldAppend) {
      estimateState.estimated.clear();
      estimateState.verified.clear();
    }
    if (Array.isArray(data.rows)) {
      for (const row of data.rows) {
        if (Array.isArray(row.estimatedFields) && row.estimatedFields.length > 0) {
          const expStr = row.isNonPerishable ? 'NA' : row.daysToExpiry !== null && row.daysToExpiry !== undefined ? String(row.daysToExpiry) : '';
          Parser.markRowEstimated(estimateState, makeRowKey(row.name, row.stock, expStr), row.estimatedFields);
        }
      }
    }

    const merged = Parser.mergeInventoryRows(rawInput.value, data.extractedText, shouldAppend);
    rawInput.value = merged.mergedText;
    // Re-sync estimate keys if merging changed stock quantity on an existing matching batch
    if (Array.isArray(merged.rows)) {
      for (const mRow of merged.rows) {
        const expStr = mRow.isNonPerishable ? 'NA' : mRow.daysToExpiry !== null && mRow.daysToExpiry !== undefined ? String(mRow.daysToExpiry) : '';
        const newKey = makeRowKey(mRow.name, mRow.stock, expStr);
        if (!estimateState.estimated.has(newKey) && Array.isArray(data.rows)) {
          const matchingData = data.rows.find(
            (r) =>
              Parser.getBaseSkuName(r.name).toLowerCase() === Parser.getBaseSkuName(mRow.name).toLowerCase() &&
              (r.isNonPerishable ? 'NA' : String(r.daysToExpiry ?? '')) === expStr &&
              Array.isArray(r.estimatedFields) &&
              r.estimatedFields.length > 0
          );
          if (matchingData) {
            Parser.markRowEstimated(estimateState, newKey, matchingData.estimatedFields);
          }
        }
      }
    }
    const check = updateParserPreview();
    const verb = shouldAppend
      ? `appended ${merged.addedCount} row${merged.addedCount === 1 ? '' : 's'} (${check.rows.length} total)`
      : `imported ${check.rows.length} row${check.rows.length === 1 ? '' : 's'}`;

    const hasEstimates = estimateState.estimated.size > 0;
    const cacheTag = data.cached ? ' • Cached ($0)' : '';
    setConfidenceBadge(
      check.missingFieldCount > 0
        ? `⚠ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • ${check.missingFieldCount} field${check.missingFieldCount === 1 ? '' : 's'} need input`
        : hasEstimates
          ? `✓ ${check.rows.length} rows ready • ${estimateState.estimated.size} AI estimate${estimateState.estimated.size === 1 ? '' : 's'}${cacheTag}`
          : `✓ ${check.rows.length} row${check.rows.length === 1 ? '' : 's'} imported • Ready to analyze${cacheTag}`,
      check.missingFieldCount === 0 ? 'high' : 'warn'
    );

    if (check.missingFieldCount > 0) {
      openFieldEditor();
      setStatusMessage(`From "${file.name}": ${verb}. Complete highlighted fields or click Auto-Fill Defaults & Run Triage.`, Boolean(data.warning));
      return;
    }

    if (hasEstimates || (structuredEditor && !structuredEditor.hidden)) {
      openFieldEditor();
    }

    await handleAnalyze();
    if (data.warning) {
      setStatusMessage(`${data.warning} (${verb} — triage complete).`, false);
    }
  } catch (err) {
    setConfidenceBadge('Extraction Failed', 'warn');
    setStatusMessage(err.message || 'Unable to extract inventory from uploaded file.', true);
  } finally {
    setUploadLoading(false);
    if (fileInput) fileInput.value = '';
    if (newStoreFileInput) newStoreFileInput.value = '';
  }
}

if (fileInput) {
  fileInput.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    await processUploadedFile(file, { startNewBusiness: false });
  });
}

if (newStoreFileInput) {
  newStoreFileInput.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    await processUploadedFile(file, { startNewBusiness: true });
  });
}

if (newStoreDropzone) {
  newStoreDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    newStoreDropzone.classList.add('drag-over');
  });
  newStoreDropzone.addEventListener('dragleave', () => {
    newStoreDropzone.classList.remove('drag-over');
  });
  newStoreDropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    newStoreDropzone.classList.remove('drag-over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) await processUploadedFile(file, { startNewBusiness: true });
  });
}

if (trySamplePhotoBtn) {
  trySamplePhotoBtn.addEventListener('click', async () => {
    trySamplePhotoBtn.disabled = true;
    setStatusMessage('Loading built-in CC0 sample stock sheet photo...', false);
    try {
      const res = await fetch('/sample-stock-note.jpg');
      if (!res.ok) {
        throw new Error('Could not load sample stock note photo.');
      }
      const blob = await res.blob();
      const sampleFile = new File([blob], 'sample-stock-note.jpg', { type: 'image/jpeg' });
      await processUploadedFile(sampleFile, { startNewBusiness: false });
    } catch (err) {
      setConfidenceBadge('Sample Load Failed', 'warn');
      setStatusMessage(err.message, true);
    } finally {
      trySamplePhotoBtn.disabled = false;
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
        if (expiryInput && Parser.parseExpiryCell(expiryInput.value).missing) {
          expiryInput.value = defaults.expiry;
        }
      }
      syncTextareaFromGrid();
      const expLabel = defaults.expiry === 'NA' ? 'NA' : `${defaults.expiry}d`;
      setStatusMessage(`Filled blank Expiry cells with ${category} default (${expLabel}). Enter Daily Sales & Price or click Auto-Fill Defaults & Run Triage.`, false);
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
        const filledFields = [];
        if (inputs[1] && Parser.parseOptionalNumber(inputs[1].value) === null) {
          inputs[1].value = '10';
          filledFields.push('stock');
        }
        if (inputs[2] && Parser.parseOptionalNumber(inputs[2].value) === null) {
          inputs[2].value = defaults.dailyVelocity;
          filledFields.push('dailyVelocity');
        }
        if (inputs[3] && Parser.parseExpiryCell(inputs[3].value).missing) {
          inputs[3].value = defaults.expiry;
          filledFields.push('daysToExpiry');
        }
        if (inputs[4] && Parser.parseOptionalNumber(inputs[4].value, true) === null) {
          inputs[4].value = defaults.price;
          filledFields.push('price');
        }
        if (filledFields.length > 0) {
          Parser.markRowEstimated(estimateState, makeRowKey(inputs[0].value, inputs[1].value, inputs[3].value), filledFields);
        }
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
    toggleGridBtn.setAttribute('aria-expanded', String(opening));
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
