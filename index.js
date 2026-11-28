const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

// 6 high-intent X-Ray queries across all platforms (60 raw leads/day)
const QUERIES = [
  {
    source: "Reddit (FBA Pain Points)",
    q: 'site:reddit.com/r/FulfillmentByAmazon OR site:reddit.com/r/AmazonSeller ("alibaba" OR "supplier" OR "tariff" OR "india factory")',
    tbs: "qdr:w" // last 7 days
  },
  {
    source: "LinkedIn (FBA Brand Founders)",
    q: 'site:linkedin.com/in ("Amazon FBA" OR "Private Label") ("Founder" OR "Owner") ("@gmail.com" OR "sourcing")',
    tbs: "qdr:m" // last 30 days
  },
  {
    source: "Instagram (E-com / FBA Sellers)",
    q: 'site:instagram.com ("Amazon FBA" OR "FBA seller" OR "private label brand") ("DM" OR "gmail.com")',
    tbs: "qdr:m"
  },
  {
    source: "Bulk Produce RFQs (Veg & Fruits)",
    q: '(site:go4worldbusiness.com OR site:tradekey.com OR site:tridge.com) ("wanted" OR "buying") ("fresh vegetables" OR "onions" OR "fruits" OR "mangoes") "India"',
    tbs: "qdr:w"
  },
  {
    source: "UAE / UK Produce Importers",
    q: '("fresh produce importer" OR "fruit and vegetable wholesaler") ("Dubai" OR "London" OR "Doha") ("@gmail.com" OR "procurement@" OR "import@")',
    tbs: "qdr:m"
  },
  {
    source: "Import/Export Forums",
    q: 'site:reddit.com/r/importexport OR site:reddit.com/r/ecommerce ("looking for supplier" OR "sourcing agent" OR "manufacturer in india")',
    tbs: "qdr:w"
  }
];

async function sendTelegram(text) {
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text,
      disable_web_page_preview: true
    })
  });
  if (!res.ok) console.error("Telegram Error:", await res.text());
}

async function searchSerper(queryObj) {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": SERPER_API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      q: queryObj.q,
      num: 10,
      tbs: queryObj.tbs
    })
  });

  console.log(`${queryObj.source} -> HTTP ${res.status}`);
  if (!res.ok) return [];

  const data = await res.json();
  return (data.organic || []).map(item => ({
    source: queryObj.source,
    title: item.title,
    snippet: item.snippet,
    url: item.link
  }));
}

async function scoreLeadsWithGemini(rawLeads) {
  const prompt = `
You are an elite B2B Import/Export Lead Researcher based in India.
We have two services:
1. Direct-to-factory sourcing in India & China for Amazon FBA / e-commerce brands (beating Alibaba middlemen).
2. Bulk fresh vegetable & fruit export (1,000+ kg / container loads) from India.

Analyze these search results. Filter out blogs, agencies, news articles, and beginners.
Keep ONLY the top 8 to 12 hottest, actionable leads (real buyers, FBA founders, or active importers).

Return strictly a valid JSON array (no markdown, no backticks). Each object must have:
- "track": "FBA Sourcing" or "Bulk Produce"
- "source": string (platform name)
- "score": number (7-10)
- "name": string (person, handle, or company name)
- "contact": string (email if visible in snippet, otherwise "DM via link")
- "url": string
- "reason": string (1 crisp sentence on why they are a hot lead)
- "opener": string (a casual, lowercase, 2-sentence DM/email referencing their exact need—no AI fluff)

Raw Leads:
${JSON.stringify(rawLeads)}
`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" }
      })
    }
  );

  const data = await res.json();
  if (!res.ok) {
    console.error("Gemini Error:", JSON.stringify(data));
    return [];
  }

  try {
    return JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]");
  } catch {
    return [];
  }
}

async function main() {
  if (!GEMINI_API_KEY || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !SERPER_API_KEY) {
    console.error("Missing required secrets.");
    process.exit(1);
  }

  let allResults = [];
  for (const q of QUERIES) {
    const results = await searchSerper(q);
    allResults.push(...results);
  }

  console.log(`Total raw leads scraped: ${allResults.length}`);
  if (allResults.length === 0) {
    await sendTelegram("⚠️ Multi-Platform Sniper ran, 0 results returned. Check SERPER_API_KEY.");
    return;
  }

  const hotLeads = await scoreLeadsWithGemini(allResults);
  console.log(`Hot leads selected: ${hotLeads.length}`);

  if (hotLeads.length === 0) {
    await sendTelegram(`✅ Scanned ${allResults.length} leads across 6 platforms, 0 hot leads today.`);
    return;
  }

  await sendTelegram(`🚀 DAILY LEAD DROP: ${hotLeads.length} Hot Leads Found (FBA + Bulk Produce)`);

  for (const lead of hotLeads) {
    const msg =
      `🔥 [${lead.track}] ${lead.score}/10 — ${lead.source}\n` +
      `👤 ${lead.name}\n` +
      `📧 Contact: ${lead.contact}\n` +
      `💡 Why Hot: ${lead.reason}\n` +
      `🔗 ${lead.url}\n\n` +
      `💬 Copy-Paste Opener:\n${lead.opener}`;

    await sendTelegram(msg);
  }
}

main();
