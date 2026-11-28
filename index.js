const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

const QUERIES = [
  {
    source: "Reddit (FBA Pain Points)",
    q: 'site:reddit.com/r/FulfillmentByAmazon OR site:reddit.com/r/AmazonSeller ("alibaba" OR "supplier" OR "tariff" OR "india factory")',
    tbs: "qdr:w"
  },
  {
    source: "LinkedIn (FBA Brand Founders)",
    q: 'site:linkedin.com/in ("Amazon FBA" OR "Private Label") ("Founder" OR "Owner") ("@gmail.com" OR "sourcing")',
    tbs: "qdr:m"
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
  const compactLeads = rawLeads.slice(0, 25).map(l => ({
    source: l.source,
    title: (l.title || "").slice(0, 100),
    snippet: (l.snippet || "").slice(0, 180),
    url: l.url
  }));

  const prompt = `
You are a B2B Import/Export Lead Researcher based in India.
We offer:
1. Direct-to-factory sourcing in India & China for Amazon FBA / e-commerce brands.
2. Bulk fresh vegetable & fruit export (1,000+ kg) from India.

From the search results below, ALWAYS select the top 5 to 8 best potential prospects (FBA sellers, e-com founders, Reddit posters asking about suppliers/Alibaba, or produce importers/buyers). Ignore obvious SEO blogs or news sites.

Return strictly a valid JSON array. Each object must have:
- "track": "FBA Sourcing" or "Bulk Produce"
- "source": string
- "score": number (6-10)
- "name": string (person, handle, or company name)
- "contact": string (email if in snippet, else "DM via link")
- "url": string
- "reason": string (1 short sentence on why they fit)
- "opener": string (casual, lowercase, 2-sentence DM/email—no AI fluff)

Raw Leads:
${JSON.stringify(compactLeads)}
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${GEMINI_API_KEY}`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`Calling Gemini (attempt ${attempt})...`);
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        })
      });

      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error?.message || JSON.stringify(data);
        console.error("Gemini Error:", errMsg);
        await sendTelegram(`⚠️ Gemini API Error: ${errMsg}`);
        return [];
      }

      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
      return JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch (err) {
      console.error(`Gemini attempt ${attempt} failed:`, err.message);
      if (attempt === 2) {
        await sendTelegram(`⚠️ Gemini timed out after 2 attempts: ${err.message}`);
        return [];
      }
    }
  }
  return [];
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
