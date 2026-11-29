const PRESETS = {
  bakery: {
    shopName: 'Sunrise Artisan Bakery',
    shopType: 'Bakery',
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
    raw: [
      'Probiotic Daily Capsules, 28, 1.5, 4, 24.00',
      'Herbal Throat Lozenges, 45, 0.3, NA, 8.50',
      'Pediatric Electrolyte Solution, 6, 5, 60, 7.25',
      'Vitamin D3 Gummies, 20, 2, 5, 15.00',
      'Digital Fever Thermometers, 16, 0.2, NA, 19.00',
    ].join('\n'),
  },
};

const form = document.getElementById('inventory-form');
const shopNameInput = document.getElementById('shop-name');
const shopTypeInput = document.getElementById('shop-type');
const rawInput = document.getElementById('raw-inventory');
const statusBanner = document.getElementById('status-banner');
const analyzeBtn = document.getElementById('analyze-btn');
const confidenceBadge = document.getElementById('upload-confidence-badge');
const toneSelect = document.getElementById('tone-select');
const toggleGridBtn = document.getElementById('toggle-grid-btn');
const addRowBtn = document.getElementById('add-row-btn');
const structuredEditor = document.getElementById('structured-editor');
const structuredTbody = document.getElementById('structured-tbody');

function syncTextareaFromGrid() {
  if (!structuredTbody) return;
  const rows = Array.from(structuredTbody.querySelectorAll('tr')).map((tr) => {
    const inputs = tr.querySelectorAll('input');
    return Array.from(inputs).map((inp) => inp.value.trim() || '0').join(', ');
  });
  rawInput.value = rows.join('\n');
  updateParserPreview();
}

function appendGridRow(vals = ['', '10', '2', '3', '5.00']) {
  if (!structuredTbody) return;
  const tr = document.createElement('tr');
  const labels = ['Item Name', 'Stock Qty', 'Daily Sales', 'Days to Expiry', 'Unit Price'];
  vals.forEach((val, idx) => {
    const td = document.createElement('td');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = val;
    inp.setAttribute('aria-label', labels[idx]);
    inp.style.width = idx === 0 ? '140px' : '64px';
    inp.style.padding = '0.3rem 0.4rem';
    inp.addEventListener('input', syncTextareaFromGrid);
    td.appendChild(inp);
    tr.appendChild(td);
  });
  structuredTbody.appendChild(tr);
}

function populateGridFromTextarea() {
  if (!structuredTbody) return;
  structuredTbody.innerHTML = '';
  const lines = rawInput.value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  for (const line of lines) {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(delimiter).map((p) => p.trim());
    if (parts[0] && (parts[0].toLowerCase() === 'item' || parts[0].toLowerCase() === 'name')) continue;
    appendGridRow([
      parts[0] || '',
      parts[1] || '10',
      parts[2] || '2',
      parts[3] || 'NA',
      (parts[4] || '0').replace(/[^0-9.]/g, ''),
    ]);
  }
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

function updateParserPreview() {
  const previewEl = document.getElementById('parser-preview');
  if (!previewEl) return;

  const lines = rawInput.value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  let validCount = 0;
  let skippedCount = 0;

  for (const line of lines) {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const parts = line.split(delimiter).map((p) => p.trim());
    if (parts[0] && (parts[0].toLowerCase() === 'item' || parts[0].toLowerCase() === 'name')) continue;
    if (parts.length >= 4 && !Number.isNaN(Number(parts[1])) && !Number.isNaN(Number(parts[2]))) {
      validCount++;
    } else {
      skippedCount++;
    }
  }

  if (validCount === 0) {
    previewEl.className = 'parser-preview parser-warn';
    previewEl.textContent = '⚠ Enter at least 1 row: Item Name, Stock, Daily Sales, Days to Expiry, Price';
  } else if (skippedCount > 0) {
    previewEl.className = 'parser-preview parser-warn';
    previewEl.textContent = `✓ ${validCount} valid item(s) ready • ${skippedCount} incomplete row(s) will be skipped`;
  } else {
    previewEl.className = 'parser-preview';
    previewEl.textContent = `✓ ${validCount} valid inventory item(s) parsed and ready`;
  }
}

function loadPreset(key) {
  const preset = PRESETS[key];
  if (!preset) return;
  shopNameInput.value = preset.shopName;
  shopTypeInput.value = preset.shopType;
  rawInput.value = preset.raw;
  statusBanner.textContent = '';
  setConfidenceBadge('', '');
  updateParserPreview();
  if (structuredEditor && !structuredEditor.hidden) {
    populateGridFromTextarea();
  }
}

document.querySelectorAll('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => loadPreset(btn.dataset.preset));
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

async function handleAnalyze(event) {
  if (event) event.preventDefault();
  statusBanner.textContent = 'Analyzing stock and generating local campaign...';
  analyzeBtn.disabled = true;

  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: shopNameInput.value,
        shopType: shopTypeInput.value,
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

    statusBanner.textContent = 'Campaign ready! Share on WhatsApp or print your counter sign.';
  } catch (err) {
    statusBanner.textContent = err.message;
  } finally {
    analyzeBtn.disabled = false;
  }
}

document.getElementById('copy-whatsapp-btn').addEventListener('click', async () => {
  const text = document.getElementById('whatsapp-output').value;
  if (!text) return;
  await navigator.clipboard.writeText(text);
  statusBanner.textContent = 'WhatsApp broadcast copied to clipboard!';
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
      // Direct text/CSV/TSV spreadsheet import
      if (file.type === 'text/csv' || file.type === 'text/tab-separated-values' || /\.(csv|tsv|txt)$/i.test(file.name)) {
        const text = await file.text();
        rawInput.value = text.trim();
        updateParserPreview();
        if (structuredEditor && !structuredEditor.hidden) {
          populateGridFromTextarea();
        }
        setConfidenceBadge('Exact CSV Match • 100%', 'high');
        statusBanner.textContent = `Loaded spreadsheet "${file.name}". Running analysis...`;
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

      rawInput.value = data.extractedText;
      updateParserPreview();
      if (structuredEditor && !structuredEditor.hidden) {
        populateGridFromTextarea();
      }
      setConfidenceBadge(
        data.confidenceLabel || (data.source === 'gemini-vision' ? 'High Confidence • Gemini Vision' : 'Demo Preview • Verify Rows'),
        data.confidence === 'high' || data.source === 'gemini-vision' ? 'high' : 'warn'
      );
      statusBanner.textContent = data.note || `Extracted items from "${file.name}". Running analysis...`;
      await handleAnalyze();
    } catch (err) {
      setConfidenceBadge('Extraction Failed', 'warn');
      statusBanner.textContent = err.message;
    } finally {
      fileInput.value = '';
    }
  });
}

if (toneSelect) {
  toneSelect.addEventListener('change', () => {
    if (rawInput.value.trim()) {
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
    appendGridRow();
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

// Load default bakery preset and sync initial dashboard state on startup
loadPreset('bakery');
handleAnalyze();
