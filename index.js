const fs = require("fs");

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

const SEEN_FILE = "seen_urls.txt";
const seenUrls = new Set(
  fs.existsSync(SEEN_FILE)
    ? fs.readFileSync(SEEN_FILE, "utf8").split("\n").map(u => u.trim()).filter(Boolean)
    : []
);

function markAsSeen(urls) {
  const newOnes = urls.filter(u => u && !seenUrls.has(u));
  if (newOnes.length > 0) {
    fs.appendFileSync(SEEN_FILE, newOnes.join("\n") + "\n");
    newOnes.forEach(u => seenUrls.add(u));
  }
}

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

async function searchSerper(queryObj, page = 1) {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": SERPER_API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      q: queryObj.q,
      num: 10,
      page,
      tbs: queryObj.tbs
    })
  });

  console.log(`${queryObj.source} (page ${page}) -> HTTP ${res.status}`);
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
  const compactLeads = rawLeads.map(l => ({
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

  const models = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];
  let lastError = "";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
    try {
      console.log(`Calling ${model}...`);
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
        lastError = `${model}: ${data?.error?.message || res.status}`;
        console.error("Gemini Error:", lastError);
        await new Promise(r => setTimeout(r, 5000));
        continue;
      }

      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
      return JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch (err) {
      lastError = `${model}: ${err.message}`;
      console.error("Gemini Request Failed:", lastError);
      await new Promise(r => setTimeout(r, 5000));
    }
  }

  console.error("All Gemini models failed:", lastError);
  return null;
}

async function main() {
  if (!GEMINI_API_KEY || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !SERPER_API_KEY) {
    console.error("Missing required secrets.");
    process.exit(1);
  }

  let allResults = [];
  const batchSeen = new Set();

  for (const q of QUERIES) {
    let results = (await searchSerper(q, 1)).filter(
      r => r.url && !seenUrls.has(r.url) && !batchSeen.has(r.url)
    );

    // If page 1 is mostly already seen, fetch page 2 automatically
    if (results.length < 3) {
      const page2 = (await searchSerper(q, 2)).filter(
        r => r.url && !seenUrls.has(r.url) && !batchSeen.has(r.url)
      );
      results.push(...page2);
    }

    // Take up to 4 fresh leads per platform (6 x 4 = 24 total) so every platform reaches Gemini
    const picked = results.slice(0, 4);
    picked.forEach(r => batchSeen.add(r.url));
    allResults.push(...picked);
  }

  console.log(`Total fresh leads scraped: ${allResults.length}`);
  if (allResults.length === 0) {
    await sendTelegram("✅ Multi-Platform Sniper ran—no brand-new leads found since the last run.");
    return;
  }

  const hotLeads = await scoreLeadsWithGemini(allResults);

  if (hotLeads === null) {
    await sendTelegram("⚠️ Gemini is temporarily overloaded. Sending top 6 fresh raw leads directly:");
    const seenSources = new Set();
    const backupLeads = allResults.filter(l => {
      if (seenSources.has(l.source)) return false;
      seenSources.add(l.source);
      return true;
    }).slice(0, 6);

    for (const lead of backupLeads) {
      const msg =
        `📌 [RAW LEAD] ${lead.source}\n` +
        `📝 ${lead.title}\n` +
        `💬 ${lead.snippet}\n` +
        `🔗 ${lead.url}`;
      await sendTelegram(msg);
    }
    markAsSeen(backupLeads.map(l => l.url));
    return;
  }

  console.log(`Hot leads selected: ${hotLeads.length}`);
  if (hotLeads.length === 0) {
    await sendTelegram(`✅ Scanned ${allResults.length} fresh leads across 6 platforms, 0 hot leads today.`);
    markAsSeen(allResults.map(l => l.url));
    return;
  }

  await sendTelegram(`🚀 DAILY LEAD DROP: ${hotLeads.length} New Hot Leads Found (FBA + Bulk Produce)`);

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

  markAsSeen(hotLeads.map(l => l.url));
}

main();
