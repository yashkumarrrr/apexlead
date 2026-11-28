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

async function fetchRedditLeads() {
  const posts = [];

  for (const sub of SUBREDDITS) {
    const url = `https://www.reddit.com/r/${sub}/search.json?q=${encodeURIComponent(QUERY)}&restrict_sr=1&sort=new&t=day&limit=10`;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "SourcingLeadBot/1.0 (by /u/apexdirect)" }
      });
      if (!res.ok) continue;
      const data = await res.json();

      for (const child of data.data.children) {
        const p = child.data;
        posts.push({
          subreddit: sub,
          author: p.author,
          title: p.title,
          body: (p.selftext || "").slice(0, 600),
          url: `https://reddit.com${p.permalink}`
        });
      }
    } catch (err) {
      console.error(`Failed fetching r/${sub}:`, err.message);
    }
  }
  return posts;
}

async function scoreLeadsWithGemini(posts) {
  if (posts.length === 0) return [];

  const prompt = `
You are an elite B2B Import/Export Sourcing Strategist based in India with direct factory connections in India and China (private label FBA goods + bulk agriculture/produce).

Analyze these Reddit posts from the last 24 hours. Filter out beginners asking basic "how to start" questions.
Keep ONLY hot leads (score 8 to 10) where the person is actively looking for a supplier, frustrated with Alibaba/trading companies, dealing with China tariffs, or needing bulk manufacturing/sourcing.

Return strictly a valid JSON array (no markdown formatting, no backticks). Each object must have:
- "score": number (8-10)
- "author": string
- "url": string
- "reason": string (1 crisp sentence on why they are a hot lead)
- "opener": string (a casual, lowercase, 2-sentence peer-to-peer DM referencing their exact post—no AI buzzwords like "quick question" or "hope this finds you well")

If no posts score 8+, return [].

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
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";

  try {
    return JSON.parse(text);
  } catch {
    console.error("Failed to parse Gemini JSON:", text);
    return [];
  }
}

async function sendTelegramAlert(lead) {
  const message = `🔥 *HOT LEAD (${lead.score}/10)*\n\n` +
    `👤 *User:* u/${lead.author}\n` +
    `💡 *Why Hot:* ${lead.reason}\n` +
    `🔗 *Link:* ${lead.url}\n\n` +
    `💬 *Copy-Paste DM:*\n\`${lead.opener}\``;

  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      parse_mode: "Markdown",
      disable_web_page_preview: true
    })
  });
}

async function main() {
  console.log("Scanning subreddits for hot sourcing leads...");
  const posts = await fetchRedditLeads();
  console.log(`Fetched ${posts.length} posts. Scoring with Gemini...`);

  const hotLeads = await scoreLeadsWithGemini(posts);
  console.log(`Found ${hotLeads.length} hot leads.`);

  for (const lead of hotLeads) {
    await sendTelegramAlert(lead);
  }
}

main();
