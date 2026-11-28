const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

const SUBREDDITS = [
  "FulfillmentByAmazon",
  "AmazonSeller",
  "ecommerce",
  "importexport"
];

const QUERY = "alibaba OR supplier OR factory OR india OR tariff OR sourcing OR MOQ";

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
  const data = await res.json();
  if (!res.ok) {
    console.error("Telegram Error:", JSON.stringify(data));
  }
}

function decodeHtml(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssEntries(xml, subreddit) {
  const entries = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    const link = (block.match(/<link href="([^"]+)"/) || [])[1] || "";
    const author = (block.match(/<name>\/u\/([^<]+)<\/name>/) || [])[1] || "unknown";
    const content = (block.match(/<content[^>]*>([\s\S]*?)<\/content>/) || [])[1] || "";

    entries.push({
      subreddit,
      author,
      title: decodeHtml(title),
      body: decodeHtml(content).slice(0, 600),
      url: link
    });
  }
  return entries;
}

async function fetchRedditLeads() {
  const posts = [];

  for (const sub of SUBREDDITS) {
    const url = `https://www.reddit.com/r/${sub}/search.rss?q=${encodeURIComponent(QUERY)}&restrict_sr=1&sort=new&t=week&limit=10`;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept": "application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.8"
        }
      });
      console.log(`r/${sub} -> HTTP ${res.status}`);
      if (!res.ok) continue;

      const xml = await res.text();
      const parsed = parseRssEntries(xml, sub);
      posts.push(...parsed);
    } catch (err) {
      console.error(`Failed r/${sub}:`, err.message);
    }
  }
  return posts;
}

async function scoreLeadsWithGemini(posts) {
  if (posts.length === 0) return [];

  const prompt = `
You are an elite B2B Import/Export Sourcing Strategist based in India with direct factory connections in India and China.

Analyze these Reddit posts. Filter out beginners asking basic "how to start" questions.
Keep ONLY hot leads (score 7 to 10) where the person is actively looking for a supplier, frustrated with Alibaba/middlemen, dealing with China tariffs, or needing bulk manufacturing/sourcing.

Return strictly a valid JSON array (no markdown, no backticks). Each object must have:
- "score": number (7-10)
- "author": string
- "url": string
- "reason": string (1 crisp sentence on why they are a hot lead)
- "opener": string (a casual, lowercase, 2-sentence peer-to-peer DM referencing their exact post—no AI buzzwords)

If no posts score 7+, return [].

Posts:
${JSON.stringify(posts)}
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
    console.error("Gemini API Error:", JSON.stringify(data));
    return [];
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
  try {
    return JSON.parse(text);
  } catch {
    console.error("Failed to parse Gemini JSON:", text);
    return [];
  }
}

async function main() {
  if (!GEMINI_API_KEY || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.error("Missing required environment variables (secrets).");
    process.exit(1);
  }

  console.log("Scanning subreddits via RSS...");
  const posts = await fetchRedditLeads();
  console.log(`Total posts fetched: ${posts.length}`);

  if (posts.length === 0) {
    await sendTelegram("⚠️ Lead Sniper ran, but 0 posts were fetched (Reddit may have blocked the IP). Check GitHub Actions logs.");
    return;
  }

  const hotLeads = await scoreLeadsWithGemini(posts);
  console.log(`Hot leads found: ${hotLeads.length}`);

  if (hotLeads.length === 0) {
    await sendTelegram(`✅ Lead Sniper ran cleanly (scanned ${posts.length} posts), 0 hot leads right now.`);
    return;
  }

  for (const lead of hotLeads) {
    const msg =
      `🔥 HOT LEAD (${lead.score}/10)\n\n` +
      `👤 User: u/${lead.author}\n` +
      `💡 Why Hot: ${lead.reason}\n` +
      `🔗 Link: ${lead.url}\n\n` +
      `💬 Copy-Paste DM:\n${lead.opener}`;

    await sendTelegram(msg);
  }
}

main();
