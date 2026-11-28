const fs = require("fs");

const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

const TARGET_PER_CHANNEL = 100;
const HISTORY_FILE = "seen_leads.txt";

// Load previously sent leads so we NEVER send duplicates
const seenHistory = new Set(
  fs.existsSync(HISTORY_FILE)
    ? fs.readFileSync(HISTORY_FILE, "utf8").split("\n").map(l => l.trim()).filter(Boolean)
    : []
);
console.log(`Loaded ${seenHistory.size} previously sent leads.`);

// Day-of-year rotation (1 to 365) across wider niches & cities
const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);

const FBA_NICHES = [
  '"Amazon FBA" OR "FBA seller"',
  '"Private Label" OR "Amazon brand"',
  '"vegan footwear" OR "shoes brand" "Amazon"',
  '"incense" OR "spiritual decor" "Amazon"',
  '"home decor" OR "kitchenware" "Amazon FBA"',
  '"Shopify founder" OR "DTC brand" "sourcing"',
  '"pet products" OR "fitness gear" "Amazon FBA"',
  '"organic food" OR "spices brand" "Amazon"',
  '"bamboo products" OR "eco friendly" "Amazon FBA"',
  '"leather goods" OR "bags brand" "private label"'
];

const MAPS_HUBS = [
  "Fresh Produce Importer Fruit and Vegetable Wholesaler Dubai UAE",
  "Fresh Produce Importer Fruit and Vegetable Wholesaler London UK",
  "Fruit and Vegetable Importer Wholesaler Doha Qatar",
  "Fresh Produce Importer Wholesaler Rotterdam Netherlands",
  "Fresh Fruit and Vegetable Importer Wholesaler Singapore",
  "Indian Grocery Importer Wholesaler Sharjah UAE",
  "Fresh Produce Wholesale Distributor Birmingham UK",
  "Fruit and Vegetable Importer Wholesaler Riyadh Saudi Arabia",
  "Fresh Produce Importer Wholesaler Abu Dhabi UAE",
  "Indian Food Importer Vegetable Wholesaler Toronto Canada",
  "Fresh Produce Importer Wholesaler Muscat Oman",
  "Fruit and Vegetable Wholesale Market Kuwait City"
];

const activeNiche = FBA_NICHES[dayOfYear % FBA_NICHES.length];
const activeHub1 = MAPS_HUBS[dayOfYear % MAPS_HUBS.length];
const activeHub2 = MAPS_HUBS[(dayOfYear + 1) % MAPS_HUBS.length];

const WEB_CHANNELS = [
  {
    name: "Instagram",
    q: `site:instagram.com (${activeNiche}) ("DM" OR "gmail.com" OR "founder" OR "brand")`
  },
  {
    name: "LinkedIn",
    q: `site:linkedin.com/in (${activeNiche} OR "Import Manager" OR "Produce Buyer") ("Founder" OR "Owner" OR "Procurement")`
  },
  {
    name: "TikTok",
    q: `site:tiktok.com (${activeNiche} OR "#amazonfba" OR "#privatelabel" OR "#ecommerce")`
  },
  {
    name: "Import/Export & Govt",
    q: `(site:gov.in OR site:apeda.gov.in OR site:dgft.gov.in OR site:importyeti.com OR site:volza.com OR site:go4worldbusiness.com) ("importers" OR "buyers" OR "exporters" OR "fresh vegetables" OR "fruits" OR "footwear") "India"`
  }
];

function extractEmail(text) {
  const match = (text || "").match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0] : "";
}

function extractPhone(text) {
  const match = (text || "").match(/(\+?\d[\d\s\-()]{8,16}\d)/);
  return match ? match[0].trim() : "";
}

function escapeCsv(val) {
  const str = String(val || "").replace(/\r?\n|\r/g, " ").trim();
  return `"${str.replace(/"/g, '""')}"`;
}

async function fetchWebChannel(channel, targetCount) {
  const leads = [];

  for (let page = 1; page <= 12 && leads.length < targetCount; page++) {
    try {
      const res = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: { "X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ q: channel.q, num: 10, page })
      });

      if (!res.ok) break;
      const data = await res.json();
      const organic = data.organic || [];
      if (organic.length === 0) break;

      for (const item of organic) {
        const key = (item.link || "").trim();
        if (!key || seenHistory.has(key)) continue;

        seenHistory.add(key);
        const combinedText = `${item.title || ""} ${item.snippet || ""}`;
        leads.push({
          channel: channel.name,
          name: item.title || "N/A",
          email: extractEmail(combinedText),
          phone: extractPhone(combinedText),
          details: item.snippet || "",
          url: key
        });

        if (leads.length >= targetCount) break;
      }
    } catch (err) {
      console.error(`[${channel.name}] Error on page ${page}:`, err.message);
      break;
    }
  }

  console.log(`✅ ${channel.name}: ${leads.length} NEW leads`);
  return leads;
}

async function fetchMapsChannel(targetCount) {
  const leads = [];
  const queries = [activeHub1, activeHub2];

  for (const q of queries) {
    for (let page = 1; page <= 5 && leads.length < targetCount; page++) {
      try {
        const res = await fetch("https://google.serper.dev/maps", {
          method: "POST",
          headers: { "X-API-KEY": SERPER_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ q, page })
        });

        if (!res.ok) break;
        const data = await res.json();
        const places = data.places || [];
        if (places.length === 0) break;

        for (const p of places) {
          const key = `maps:${(p.title || "").toLowerCase()}|${(p.address || "").toLowerCase()}`;
          if (seenHistory.has(key)) continue;

          seenHistory.add(key);
          leads.push({
            channel: "Google Maps",
            name: p.title || "N/A",
            email: "",
            phone: p.phoneNumber || "",
            details: `${p.category || "Wholesaler"} | ${p.address || ""}`,
            url: p.website || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((p.title || "") + " " + (p.address || ""))}`
          });

          if (leads.length >= targetCount) break;
        }
      } catch (err) {
        console.error(`[Google Maps] Error:`, err.message);
        break;
      }
    }
  }

  console.log(`✅ Google Maps: ${leads.length} NEW leads`);
  return leads;
}

async function sendCsvToTelegram(csvContent, filename, caption) {
  const form = new FormData();
  form.append("chat_id", TELEGRAM_CHAT_ID);
  form.append("caption", caption);
  form.append("document", new Blob([csvContent], { type: "text/csv" }), filename);

  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument`, {
    method: "POST",
    body: form
  });

  if (!res.ok) {
    console.error("Telegram sendDocument Error:", await res.text());
  } else {
    console.log("🚀 Unique CSV delivered to Telegram!");
  }
}

async function main() {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !SERPER_API_KEY) {
    console.error("Missing required secrets.");
    process.exit(1);
  }

  const allLeads = [];

  for (const channel of WEB_CHANNELS) {
    allLeads.push(...(await fetchWebChannel(channel, TARGET_PER_CHANNEL)));
  }
  allLeads.push(...(await fetchMapsChannel(TARGET_PER_CHANNEL)));

  // Save updated deduplication history to disk
  fs.writeFileSync(HISTORY_FILE, Array.from(seenHistory).join("\n"), "utf8");
  console.log(`Total NEW unique leads today: ${allLeads.length}`);

  const headers = ["Channel", "Name / Title", "Email", "Phone", "Details / Snippet", "URL"];
  const rows = allLeads.map(l =>
    [l.channel, l.name, l.email, l.phone, l.details, l.url].map(escapeCsv).join(",")
  );
  const csvContent = [headers.join(","), ...rows].join("\n");

  const today = new Date().toISOString().split("T")[0];
  const filename = `unique_leads_${today}.csv`;

  const counts = allLeads.reduce((acc, l) => {
    acc[l.channel] = (acc[l.channel] || 0) + 1;
    return acc;
  }, {});

  const caption =
    `📊 Daily Unique Lead Drop (${today})\n` +
    `New Leads Today: ${allLeads.length}\n` +
    `Total Tracked All-Time: ${seenHistory.size}\n\n` +
    `• Instagram: ${counts["Instagram"] || 0}\n` +
    `• LinkedIn: ${counts["LinkedIn"] || 0}\n` +
    `• TikTok: ${counts["TikTok"] || 0}\n` +
    `• Google Maps: ${counts["Google Maps"] || 0}\n` +
    `• Import/Export & Govt: ${counts["Import/Export & Govt"] || 0}`;

  await sendCsvToTelegram(csvContent, filename, caption);
}

main();
