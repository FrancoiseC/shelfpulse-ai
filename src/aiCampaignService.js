const { sanitizeText } = require('./inventoryEngine');

function buildDeterministicCampaign({ shopName, shopType, analysis }) {
  const safeShop = sanitizeText(shopName, 60) || 'Neighborhood Store';
  const safeType = sanitizeText(shopType, 40) || 'Local Shop';

  const targets = [...analysis.expiringSoon, ...analysis.deadStock].slice(0, 3);
  const targetLines =
    targets.length > 0
      ? targets
          .map(
            (item) =>
              `• ${item.name}: ${item.recommendedDiscountPct}% OFF (${item.stock} left${
                item.daysToExpiry !== null ? `, fresh for ${item.daysToExpiry}d` : ''
              })`
          )
          .join('\n')
      : '• Fresh daily neighborhood specials available in-store today!';

  const bundleText = analysis.bundleIdea
    ? `\n🎁 Combo Deal: Buy ${analysis.bundleIdea.anchorItem} & get ${analysis.bundleIdea.promoItem} at ${analysis.bundleIdea.suggestedDiscountPct}% OFF!`
    : '';

  const whatsappMessage =
    `👋 *${safeShop} — Today's Neighborhood Flash Deals!*\n\n` +
    `Fresh local savings before they sell out:\n${targetLines}${bundleText}\n\n` +
    `📍 Stop by today or reply *RESERVE* to hold yours for pickup!`;

  const posterHeadline =
    targets.length > 0
      ? `FLASH SALE: UP TO ${Math.max(...targets.map((t) => t.recommendedDiscountPct))}% OFF TODAY!`
      : `${safeShop.toUpperCase()} DAILY FRESH SPECIALS`;

  const posterSubheadline =
    targets.length > 0
      ? targets.map((t) => `${t.name} (${t.recommendedDiscountPct}% OFF)`).join('  •  ')
      : `Support your local ${safeType.toLowerCase()} — fresh picks in store now`;

  const reorderAlert =
    analysis.stockoutRisks.length > 0
      ? `Restock immediately: ${analysis.stockoutRisks
          .map((s) => `${s.name} (${s.daysOfCover} days left at ${s.dailyVelocity}/day)`)
          .join(', ')}.`
      : 'All fast-moving staples currently have safe stock coverage.';

  return {
    source: 'deterministic-engine',
    whatsappMessage,
    posterHeadline,
    posterSubheadline,
    posterCallToAction: 'Ask at the counter today • Limited quantities available!',
    reorderAlert,
  };
}

function buildGeminiEndpoint(model, apiKey) {
  const encodedModel = encodeURIComponent(model);
  const encodedKey = encodeURIComponent(apiKey);
  if (apiKey.startsWith('AQ.')) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent?key=${encodedKey}`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent?key=${encodedKey}`;
}

async function generateNeighborhoodCampaign({ shopName, shopType, analysis }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return buildDeterministicCampaign({ shopName, shopType, analysis });
  }

  const safeShop = sanitizeText(shopName, 60) || 'Neighborhood Store';
  const safeType = sanitizeText(shopType, 40) || 'Local Shop';

  const prompt = `You are a practical retail assistant helping "${safeShop}" (a local ${safeType}) clear near-expiry and dead stock without waste.
Given this inventory triage JSON:
${JSON.stringify({
    expiringSoon: analysis.expiringSoon.slice(0, 4),
    deadStock: analysis.deadStock.slice(0, 4),
    stockoutRisks: analysis.stockoutRisks.slice(0, 4),
    bundleIdea: analysis.bundleIdea,
  })}

Return ONLY valid JSON with these exact string keys:
{
  "whatsappMessage": "Warm, concise WhatsApp broadcast message with bullet points, clear discounts, and reply-to-reserve CTA",
  "posterHeadline": "Short punchy 6-word max headline for an in-store counter display sign",
  "posterSubheadline": "Clear list of discounted items and bundle offer for the sign",
  "posterCallToAction": "Short action line for shoppers walking past",
  "reorderAlert": "Actionable 1-sentence supplier reorder reminder for fast-moving stockout items"
}`;

  try {
    const endpoint = buildGeminiEndpoint(model, apiKey);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      return buildDeterministicCampaign({ shopName, shopType, analysis });
    }

    const data = await response.json();
    const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) {
      return buildDeterministicCampaign({ shopName, shopType, analysis });
    }

    const parsed = JSON.parse(rawJson);
    if (!parsed.whatsappMessage || !parsed.posterHeadline) {
      return buildDeterministicCampaign({ shopName, shopType, analysis });
    }

    return {
      source: 'gemini-ai',
      whatsappMessage: sanitizeText(parsed.whatsappMessage, 1200),
      posterHeadline: sanitizeText(parsed.posterHeadline, 120),
      posterSubheadline: sanitizeText(parsed.posterSubheadline, 240),
      posterCallToAction: sanitizeText(parsed.posterCallToAction, 120),
      reorderAlert: sanitizeText(parsed.reorderAlert, 240),
    };
  } catch {
    return buildDeterministicCampaign({ shopName, shopType, analysis });
  }
}

module.exports = {
  buildDeterministicCampaign,
  buildGeminiEndpoint,
  generateNeighborhoodCampaign,
};
