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
  updateParserPreview();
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
    coverTd.textContent = `${item.stock} units (${item.daysOfCover}d cover)`;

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

    document.getElementById('ai-source-badge').textContent =
      campaign.source === 'gemini-ai' ? 'Generated by Gemini' : 'Smart Rules Engine';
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

rawInput.addEventListener('input', updateParserPreview);
form.addEventListener('submit', handleAnalyze);

// Load default bakery preset on startup
loadPreset('bakery');
