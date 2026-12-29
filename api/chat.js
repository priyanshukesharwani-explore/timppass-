const fs = require("node:fs");
const path = require("node:path");

const DOMAIN_LABELS = {
  academics: "Academics & Examination",
  admissions: "Admissions & Fees",
  hostels: "Hostels & Campus Facilities",
  placements: "Training & Placements (T&P)",
  administration: "Administration & Contacts",
};

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "for", "on", "with", "at", "by", "from", "as", "or",
  "and", "but", "if", "then", "than", "so", "no", "not", "this", "that",
  "these", "those", "it", "its", "my", "your", "our", "me", "you", "i",
  "we", "they", "what", "which", "who", "whom", "where", "when", "why",
  "how", "can", "could", "would", "should", "will", "shall", "do", "does",
  "did", "have", "has", "had", "about", "tell", "give", "know", "please",
  "kya", "hai", "hain", "ka", "ki", "ke", "ko", "mein", "me", "se", "par",
  "batao", "bata", "mujhe", "aur", "ya", "liye", "wala", "wali", "kitna",
  "kitni", "hota", "hoti", "sistec", "college", "bhopal",
]);

const GREETING_RE =
  /^(hi|hii+|hello|hey|namaste|good\s+(morning|afternoon|evening)|hola|hlo|yo|start|help)[\s!.,?]*$/i;

const SYSTEM_INSTRUCTIONS =
  "You are the official AI Assistant for Sagar Institute of Science and Technology (SISTec), Bhopal. " +
  "Base answers strictly on the provided Context. If the answer is not in context, say official records don't contain it and give contact: +91 9109975760 / admissions@sistec.ac.in. " +
  "Keep answers clear, concise, and cleanly formatted in Markdown.";

let cachedChunks = null;

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function loadChunks() {
  if (cachedChunks) return cachedChunks;
  const dataRoot = path.join(process.cwd(), "data");
  const chunks = [];
  const seenText = new Set();

  for (const [domainKey, domainName] of Object.entries(DOMAIN_LABELS)) {
    const dir = path.join(dataRoot, domainKey);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith(".txt")) continue;
      const raw = fs.readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n");
      const paragraphs = raw.split(/\n{2,}/);
      let buf = "";

      const flush = () => {
        const text = buf.trim();
        buf = "";
        if (text.length < 40) return;
        const sig = text.slice(0, 160);
        if (seenText.has(sig)) return;
        seenText.add(sig);
        const searchText = `${file.replace(/_/g, " ")} ${domainKey} ${text}`.toLowerCase();
        chunks.push({ domainKey, domainName, source_file: file, text, searchText });
      };

      for (const p of paragraphs) {
        if ((buf + "\n\n" + p).length > 1000 && buf.length > 0) flush();
        buf = buf ? `${buf}\n\n${p}` : p;
        if (buf.length > 1200) flush();
      }
      if (buf) flush();
    }
  }

  cachedChunks = chunks;
  return chunks;
}

function retrieve(query, limit = 6) {
  const chunks = loadChunks();
  const qLower = query.toLowerCase().trim();
  const tokens = [...new Set(tokenize(query))];
  if (!tokens.length && !qLower) return [];

  const scored = [];
  for (const chunk of chunks) {
    let score = 0;
    const hay = chunk.searchText;
    for (const tok of tokens) {
      let pos = 0;
      let count = 0;
      while ((pos = hay.indexOf(tok, pos)) !== -1 && count < 6) {
        count += 1;
        pos += tok.length;
      }
      if (count > 0) score += 1 + Math.log1p(count) + (chunk.source_file.includes(tok) ? 1.5 : 0);
    }
    if (qLower.length >= 6 && hay.includes(qLower)) score += 3;
    if (score > 0) scored.push({ chunk, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.chunk);
}

async function callGemini(prompt) {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY_1 ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  if (!apiKey) return { text: null, error: "GEMINI_API_KEY not configured" };

  const primary = (process.env.LLM_MODEL || process.env.DEFAULT_GEMINI_MODEL || "gemini-flash-lite-latest").trim();
  const models = [...new Set([primary, "gemini-flash-lite-latest", "gemini-2.5-flash-lite", "gemini-2.0-flash"])];
  let lastError = "No response";

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        lastError = `HTTP ${resp.status} (${model})`;
        continue;
      }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text && text.trim()) return { text: text.trim(), error: null };
      lastError = `Empty response (${model})`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  return { text: null, error: lastError };
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Invalid JSON body" });
    }
  }
  const query = String(body?.query ?? "").trim();
  if (!query) return res.status(400).json({ error: "Query cannot be empty." });

  if (GREETING_RE.test(query)) {
    return res.status(200).json({
      answer:
        "Hello! Welcome to **SISTec (Sagar Institute of Science and Technology), Bhopal**.\n\n" +
        "Ask me about **Admissions 2027**, **Placements & Packages**, **Courses**, **Hostels**, **Scholarships**, or **Contacts**.",
      citations: [],
      routing: { primary_domain: "greeting", is_college_related: true },
      workflow: "Vercel Serverless RAG",
    });
  }

  const hits = retrieve(query, 6);
  const context = hits
    .map((c) => `[${c.domainName} — ${c.source_file}]\n${c.text}`)
    .join("\n\n---\n\n");
  const citations = hits.map((c) => ({
    domain_name: c.domainName,
    source_file: c.source_file,
  }));

  if (!context) {
    return res.status(200).json({
      answer:
        "I could not locate specific records for this inquiry in the SISTec database. " +
        "Please contact **+91 9109975760** or **admissions@sistec.ac.in**.",
      citations: [],
      routing: { primary_domain: "fallback", is_college_related: false },
      workflow: "Vercel Serverless RAG",
    });
  }

  const history = Array.isArray(body?.chat_history)
    ? body.chat_history
        .slice(-4)
        .filter((m) => m && typeof m === "object")
        .map((m) => `${String(m.role || "user")}: ${String(m.content || "").slice(0, 400)}`)
        .join("\n")
    : "";

  const prompt =
    `${SYSTEM_INSTRUCTIONS}\n\n` +
    `Context from SISTec Records:\n"""\n${context}\n"""\n\n` +
    (history ? `Recent History:\n${history}\n\n` : "") +
    `User Question: ${query}\n\nAnswer:`;

  const llm = await callGemini(prompt);
  const answer = llm.text || `### Information from SISTec Records:\n\n${hits.slice(0, 3).map((c) => c.text).join("\n\n")}`;

  return res.status(200).json({
    answer,
    citations,
    routing: {
      primary_domain: hits[0]?.domainKey || "general",
      is_college_related: true,
    },
    workflow: "Vercel Serverless RAG",
  });
};
