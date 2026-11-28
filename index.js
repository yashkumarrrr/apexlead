const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();

const SUBREDDITS = [
  "FulfillmentByAmazon",
  "AmazonSeller",
  "ecommerce",
  "importexport"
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
  const data = await res.json();
  if (!res.ok) {
    console.error("Telegram Error:", JSON.stringify(data));
  } else {
    console.log("Telegram message sent!");
  }
}

async function fetchRedditLeads() {
  const posts = [];
  const oneWeekAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;

  for (const sub of SUBREDDITS) {
    const url = `https://api.pullpush.io/reddit/search/submission/?subreddit=${sub}&q=alibaba|supplier|factory|india|tariff|sourcing|MOQ&after=${oneWeekAgo}&size=10&sort=desc&sort_type=created_utc`;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "ApexLeadBot/1.0" }
      });
      console.log(`r/${sub} -> HTTP ${res.status}`);
      if (!res.ok) continue;

      const json = await res.json();
      for (const p of json.data || []) {
        posts.push({
          subreddit: sub,
          author: p.author || "unknown",
          title: p.title || "",
          body: (p.selftext || "").slice(0, 600),
          url: `https://reddit.com${p.permalink}`
        });
      }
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

  console.log("Scanning subreddits via PullPush...");
  const posts = await fetchRedditLeads();
  console.log(`Total posts fetched: ${posts.length}`);

  if (posts.length === 0) {
    await sendTelegram("⚠️ Lead Sniper ran, 0 posts fetched. Check GitHub Actions logs.");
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
