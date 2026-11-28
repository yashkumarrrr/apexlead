const fs = require("fs");

const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const SERPER_API_KEY = (process.env.SERPER_API_KEY || "").trim();

const TARGET_PER_CHANNEL = 50; // Focused, high-intent leads per channel
const HISTORY_FILE = "seen_leads.txt";

// Load previously sent leads so we NEVER send duplicates
const seenHistory = new Set(
  fs.existsSync(HISTORY_FILE)
    ? fs.readFileSync(HISTORY_FILE, "utf8").split("\n").map((l) => l.trim()).filter(Boolean)
    : []
);
console.log(`Loaded ${seenHistory.size} previously sent leads.`);

// Day-of-year rotation (1 to 365)
const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);

const FBA_NICHES = [
  '"Amazon FBA" OR "FBA seller"',
  '"Private Label" OR "Amazon brand"',
  '"vegan footwear" OR "vegan shoes" OR "footwear brand"',
  '"incense" OR "spiritual decor" OR "aromatherapy brand"',
  '"home decor" OR "kitchenware" "brand"',
  '"Shopify founder" OR "DTC brand" "founder"',
  '"pet brand" OR "fitness brand" "founder"',
  '"organic food" OR "spices brand" "founder"',
  '"bamboo products" OR "eco friendly brand"',
  '"leather goods" OR "bags brand" "founder"'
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
    // Strictly real profiles only—blocks reels, posts, popular/search pages, and tags
    q: `site:instagram.com -inurl:/p/ -inurl:/reel/ -inurl:/reels/ -inurl:/popular/ -inurl:/explore/ -inurl:/tags/ -inurl:/stories/ (${activeNiche}) ("@gmail.com" OR "info@" OR "hello@" OR "wholesale" OR "founder")`
  },
  {
    name: "LinkedIn",
    // Decision-makers only—blocks posts, jobs, and company directories
    q: `site:linkedin.com/in -inurl:/posts/ -inurl:/pulse/ (${activeNiche} OR "Import Manager" OR "Produce Buyer") ("Founder" OR "CEO" OR "Owner" OR "Head of Sourcing" OR "Procurement")`
  },
  {
    name: "TikTok",
    // Strictly creator/brand profiles (@handle), no videos or discover pages
    q: `site:tiktok.com/@ -inurl:/video/ -inurl:/discover/ (${activeNiche} OR "small business" OR "amazon fba") ("@gmail.com" OR "shop" OR "founder" OR "brand")`
  },
  {
    name: "B2B Importers",
    // Actual buyers with emails—explicitly excludes trade directories & govt homepages
    q: `("importer" OR "wholesale buyer" OR "procurement manager") (${activeNiche} OR "fresh vegetables" OR "fresh fruits" OR "spices") ("@gmail.com" OR "purchasing@" OR "procurement@" OR "import@" OR "sales@") -site:volza.com -site:go4worldbusiness.com -site:gov.in -site:alibaba.com -site:indiamart.com -site:tradeindia.com -site:importyeti.com`
  }
];

function extractEmail(text) {
  const match = (text || "").match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].toLowerCase() : "";
}

function extractPhone(text) {
  const match = (text || "").match(/(\+?\d[\d\s\-()]{8,16}\d)/);
  return match ? match[0].trim() : "";
}

function cleanUrl(url) {
  try {
    const u = new URL(url);
    // Strip tracking/language params like ?hl=en for clean deduplication
    return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    return (url || "").trim();
  }
}

// Hard quality gate—guarantees ZERO junk URLs enter the CSV
function isHotLead(channelName, url, email, phone) {
  const lower = url.toLowerCase();

  if (channelName === "Instagram") {
    // Must be https://www.instagram.com/<username> (single path segment only)
    const match = lower.match(/^https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]+)$/);
    if (!match) return false;
    const blocked = new Set(["p", "reel", "reels", "popular", "explore", "tags", "stories", "tv", "accounts", "directory", "about", "legal"]);
    return !blocked.has(match[1]);
  }

  if (channelName === "TikTok") {
    // Must be https://www.tiktok.com/@<username> (no /video/ or /discover/)
    return /^https?:\/\/(?:www\.)?tiktok\.com\/@[a-z0-9._]+$/.test(lower);
  }

  if (channelName === "LinkedIn") {
    return /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9\-_%]+$/.test(lower);
  }

  if (channelName === "B2B Importers") {
    // Must have an actual email or phone number—no empty directory pages
    const junkDomains = ["volza.com", "go4worldbusiness.com", "gov.in", "indiamart.com", "alibaba.com", "tradeindia.com", "importyeti.com", "zaubacorp.com", "wikipedia.org"];
    if (junkDomains.some((d) => lower.includes(d))) return false;
    return Boolean(email || phone);
  }

  return true;
}

function escapeCsv(val) {
  const str = String(val || "").replace(/\r?\n|\r/g, " ").trim();
  return `"${str.replace(/"/g, '""')}"`;
}

async function fetchWebChannel(channel, targetCount) {
  const leads = [];

  for (let page = 1; page <= 10 && leads.length < targetCount; page++) {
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
        const url = cleanUrl(item.link || "");
        if (!url || seenHistory.has(url)) continue;

        const combinedText = `${item.title || ""} ${item.snippet || ""}`;
        const email = extractEmail(combinedText);
        const phone = extractPhone(combinedText);

        // Reject anything that isn't a real profile or contactable buyer
        if (!isHotLead(channel.name, url, email, phone)) continue;

        seenHistory.add(url);
        leads.push({
          channel: channel.name,
          name: item.title || "N/A",
          email,
          phone,
          details: item.snippet || "",
          url
        });

        if (leads.length >= targetCount) break;
      }
    } catch (err) {
      console.error(`[${channel.name}] Error on page ${page}:`, err.message);
      break;
    }
  }

  console.log(`✅ ${channel.name}: ${leads.length} HOT leads`);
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
          const phone = (p.phoneNumber || "").trim();
          const website = (p.website || "").trim();
          // Skip listings with no phone and no website
          if (!phone && !website) continue;

          const key = `maps:${(p.title || "").toLowerCase()}|${(p.address || "").toLowerCase()}`;
          if (seenHistory.has(key)) continue;

          seenHistory.add(key);
          leads.push({
            channel: "Google Maps",
            name: p.title || "N/A",
            email: "",
            phone,
            details: `${p.category || "Wholesaler"} | ${p.address || ""}`,
            url: website || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((p.title || "") + " " + (p.address || ""))}`
          });

          if (leads.length >= targetCount) break;
        }
      } catch (err) {
        console.error(`[Google Maps] Error:`, err.message);
        break;
      }
    }
  }

  console.log(`✅ Google Maps: ${leads.length} HOT leads`);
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
    console.log("🚀 Hot Leads CSV delivered to Telegram!");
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

  fs.writeFileSync(HISTORY_FILE, Array.from(seenHistory).join("\n"), "utf8");
  console.log(`Total HOT unique leads today: ${allLeads.length}`);

  const headers = ["Channel", "Name / Title", "Email", "Phone", "Details / Snippet", "URL"];
  const rows = allLeads.map((l) =>
    [l.channel, l.name, l.email, l.phone, l.details, l.url].map(escapeCsv).join(",")
  );
  const csvContent = [headers.join(","), ...rows].join("\n");

  const today = new Date().toISOString().split("T")[0];
  const filename = `hot_leads_${today}.csv`;

  const counts = allLeads.reduce((acc, l) => {
    acc[l.channel] = (acc[l.channel] || 0) + 1;
    return acc;
  }, {});

  const emailCount = allLeads.filter((l) => l.email).length;
  const phoneCount = allLeads.filter((l) => l.phone).length;

  const caption =
    `🔥 Daily Hot Lead Drop (${today})\n` +
    `Total Hot Leads: ${allLeads.length} (📧 ${emailCount} emails | 📞 ${phoneCount} phones)\n` +
    `Total Tracked All-Time: ${seenHistory.size}\n\n` +
    `• Instagram Profiles: ${counts["Instagram"] || 0}\n` +
    `• LinkedIn Founders: ${counts["LinkedIn"] || 0}\n` +
    `• TikTok Profiles: ${counts["TikTok"] || 0}\n` +
    `• B2B Importers: ${counts["B2B Importers"] || 0}\n` +
    `• Google Maps Wholesalers: ${counts["Google Maps"] || 0}`;

  await sendCsvToTelegram(csvContent, filename, caption);
}

main();
