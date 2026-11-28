const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

// ==========================================
// TRACK 1: AMAZON FBA & E-COMMERCE SOURCING
// ==========================================
const FBA_WEB_QUERIES = [
  {
    source: "ImportYeti (Active US Importers)",
    q: 'site:importyeti.com/company ("footwear" OR "incense" OR "home decor") ("China" OR "India")',
    tbs: "qdr:m"
  },
  {
    source: "Amazon.com (Defect / Packaging Pain)",
    q: 'site:amazon.com ("vegan footwear" OR "incense" OR "home decor") ("poor packaging" OR "cheap material" OR "broken" OR "defect")',
    tbs: "qdr:m"
  },
  {
    source: "Reddit (FBA Supplier Pain)",
    q: '(site:reddit.com/r/FulfillmentByAmazon OR site:reddit.com/r/AmazonSeller OR site:reddit.com/r/ecommerce OR site:reddit.com/r/importexport) ("alibaba" OR "india factory" OR "tariff" OR "sourcing agent")',
    tbs: "qdr:w"
  },
  {
    source: "LinkedIn (FBA Brand Founders)",
    q: 'site:linkedin.com/in ("Amazon FBA" OR "Private Label") ("Founder" OR "Owner" OR "Brand Owner")',
    tbs: "qdr:m"
  },
  {
    source: "Instagram & TikTok (Active Sellers)",
    q: '(site:instagram.com OR site:tiktok.com) ("#amazonfba" OR "#fbaseller" OR "#privatelabel") ("DM" OR "gmail.com" OR "brand")',
    tbs: "qdr:m"
  },
  {
    source: "Facebook Groups (Sourcing Requests)",
    q: 'site:facebook.com/groups ("Amazon FBA" OR "Private Label") ("sourcing agent" OR "India supplier" OR "Alibaba")',
    tbs: "qdr:m"
  }
];

// ==========================================
// TRACK 2: BULK VEGETABLES & FRUITS (1,000+ KG)
// ==========================================
const PRODUCE_WEB_QUERIES = [
  {
    source: "B2B RFQ Portals (Global + Domestic)",
    q: '(site:go4worldbusiness.com OR site:tridge.com OR site:tradekey.com OR site:indiamart.com OR site:tradeindia.com) ("wanted" OR "buying" OR "requirement") ("fresh vegetables" OR "onions" OR "fruits" OR "mangoes") "India"',
    tbs: "qdr:w"
  },
  {
    source: "Customs & Trade Data (HS 07 / 08)",
    q: '(site:volza.com OR site:zauba.com) ("0703" OR "0804" OR "fresh vegetables" OR "fresh fruits") ("importers" OR "buyers") "India"',
    tbs: "qdr:m"
  },
  {
    source: "LinkedIn (Produce Buyers & Procurement)",
    q: 'site:linkedin.com/in ("Procurement Manager" OR "Produce Buyer" OR "Import Manager") ("Fresh Produce" OR "Fruits and Vegetables" OR "HoReCa" OR "Supermarket") ("Dubai" OR "UAE" OR "UK" OR "London" OR "Singapore")',
    tbs: "qdr:m"
  },
  {
    source: "APEDA & Embassy Importer Lists",
    q: '("APEDA" OR "Indian Embassy") ("importers list" OR "registered importers") ("fresh fruits" OR "vegetables" OR "agricultural") ("UAE" OR "UK" OR "Europe" OR "Singapore")',
    tbs: "qdr:y"
  }
];

// Google Maps Hubs for Bulk Produce Wholesalers & Importers
const PRODUCE_MAPS_QUERIES = [
  { source: "Google Maps (Dubai Al Aweer)", q: "Fresh Produce Importer Fruit and Vegetable Wholesaler Al Aweer Dubai UAE" },
  { source: "Google Maps (London Spitalfields)", q: "Fresh Produce Importer Fruit and Vegetable Wholesaler New Spitalfields Market London UK" },
  { source: "Google Maps (Doha / Sharjah)", q: "Indian Grocery Importer Fresh Vegetable Wholesaler Doha Qatar Sharjah UAE" },
  { source: "Google Maps (Rotterdam / Singapore)", q: "Fresh Fruit and Vegetable Importer Wholesaler Rotterdam Singapore" }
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

async function searchSerperWeb(queryObj) {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ q: queryObj.q, num: 6, tbs: queryObj.tbs })
  });
  console.log(`[WEB] ${queryObj.source} -> HTTP ${res.status}`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.organic || []).map(item => ({
    source: queryObj.source,
    title: (item.title || "").slice(0, 100),
    snippet: (item.snippet || "").slice(0, 180),
    url: item.link
  }));
}

async function searchSerperMaps(queryObj) {
  const res = await fetch("https://google.serper.dev/maps", {
    method: "POST",
    headers: { "X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ q: queryObj.q })
  });
  console.log(`[MAPS] ${queryObj.source} -> HTTP ${res.status}`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.places || []).slice(0, 5).map(p => ({
    source: queryObj.source,
    title: p.title || "Unknown Company",
    snippet: `${p.category || "Wholesaler"} | ${p.address || ""} | Phone: ${p.phoneNumber || "N/A"}`,
    url: p.website || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.title + " " + (p.address || ""))}`
  }));
}

async function scoreTrackWithGemini(trackName, trackDescription, rawLeads) {
  if (rawLeads.length === 0) return [];
  const compactLeads = rawLeads.slice(0, 25);

  const prompt = `
You are an elite B2B Import/Export Lead Researcher based in India.
Target Track: ${trackName}
Offer: ${trackDescription}

From the leads below, ALWAYS select the top 5 best actionable prospects. Ignore generic blogs or news articles.
Return strictly a valid JSON array. Each object must have:
- "source": string
- "score": number (7-10)
- "name": string (person, handle, or company name)
- "contact": string (phone/email if present in snippet, else "DM/Contact via link")
- "url": string
- "reason": string (1 crisp sentence on why they are a hot lead)
- "opener": string (casual, lowercase, 2-sentence DM/WhatsApp/email opener—no AI fluff)

Leads:
${JSON.stringify(compactLeads)}
`;

  const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
    try {
      console.log(`Scoring ${trackName} with ${model}...`);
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
        console.error(`${model} Error:`, data?.error?.message || res.status);
        await new Promise(r => setTimeout(r, 4000));
        continue;
      }
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
      return JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch (err) {
      console.error(`${model} Failed:`, err.message);
      await new Promise(r => setTimeout(r, 4000));
    }
  }
  return null;
}

async function deliverLeads(trackLabel, hotLeads, rawFallback) {
  if (hotLeads === null) {
    await sendTelegram(`⚠️ Gemini busy for ${trackLabel}. Top 4 raw leads:`);
    for (const l of rawFallback.slice(0, 4)) {
      await sendTelegram(`📌 [${trackLabel}] ${l.source}\n🏢 ${l.title}\nℹ️ ${l.snippet}\n🔗 ${l.url}`);
    }
    return;
  }

  if (hotLeads.length === 0) return;

  await sendTelegram(`🚀 ${trackLabel}: ${hotLeads.length} Hot Leads Found`);
  for (const lead of hotLeads) {
    const msg =
      `🔥 [${trackLabel}] ${lead.score}/10 — ${lead.source}\n` +
      `👤 ${lead.name}\n` +
      `📞 Contact: ${lead.contact}\n` +
      `💡 Why Hot: ${lead.reason}\n` +
      `🔗 ${lead.url}\n\n` +
      `💬 Copy-Paste Opener:\n${lead.opener}`;
    await sendTelegram(msg);
  }
}

async function main() {
  if (!GEMINI_API_KEY || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !SERPER_API_KEY) {
    console.error("Missing required secrets.");
    process.exit(1);
  }

  // 1. Scrape Track 1 (FBA Sourcing)
  let fbaRaw = [];
  for (const q of FBA_WEB_QUERIES) {
    fbaRaw.push(...(await searchSerperWeb(q)));
  }
  console.log(`FBA Raw Leads: ${fbaRaw.length}`);

  // 2. Scrape Track 2 (Bulk Produce: Web + Google Maps)
  let produceRaw = [];
  for (const q of PRODUCE_WEB_QUERIES) {
    produceRaw.push(...(await searchSerperWeb(q)));
  }
  for (const mq of PRODUCE_MAPS_QUERIES) {
    produceRaw.push(...(await searchSerperMaps(mq)));
  }
  console.log(`Bulk Produce Raw Leads: ${produceRaw.length}`);

  // 3. Score & Deliver Track 1
  const fbaHot = await scoreTrackWithGemini(
    "FBA Sourcing",
    "Direct-to-factory manufacturing in India & China for Amazon FBA/private label brands (vegan footwear, incense, home decor, beating Alibaba middlemen).",
    fbaRaw
  );
  await deliverLeads("FBA SOURCING", fbaHot, fbaRaw);

  // 4. Score & Deliver Track 2
  const produceHot = await scoreTrackWithGemini(
    "Bulk Produce",
    "Direct farm-gate bulk export of fresh vegetables & fruits (1,000+ kg / container loads) from India with APEDA/phytosanitary compliance.",
    produceRaw
  );
  await deliverLeads("BULK PRODUCE", produceHot, produceRaw);
}

main();
