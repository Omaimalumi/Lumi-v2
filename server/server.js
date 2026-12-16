// Lumi V2 study server
// - Serves the web app (web/)
// - Stores uploaded course notes and finds the best passages for each question
// - Talks to Gemini (OpenAI-compatible API) for the study buddy, quiz and session report
// - Grades quiz answers with Lumi's own model first (trained on Adaption), then Gemini, then a basic checker
// - Practice mode gives labelled pretend answers so the demo never breaks

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const multer = require("multer");

const ROOT = path.join(__dirname, "..");
try { process.loadEnvFile(path.join(ROOT, ".env")); } catch { /* no .env yet */ }

const PORT = Number(process.env.PORT || 8787);
const AI_API_KEY = (process.env.AI_API_KEY || "").trim();
const AI_MODEL = process.env.AI_MODEL || "gemini-2.5-flash";
const AI_BASE_URL = (process.env.AI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, "");
const AI_FALLBACK_MODEL = (process.env.AI_FALLBACK_MODEL || "").trim();
const GRADER_BASE_URL = (process.env.GRADER_BASE_URL || "").replace(/\/+$/, "");
const ADAPTION_API_KEY = (process.env.ADAPTION_API_KEY || "").trim();
const ADAPTION_MODEL = (process.env.ADAPTION_MODEL || "gemma-4-26b-a4b-it").trim();
const ADAPTION_URL = (process.env.ADAPTION_URL || "https://api.prod.adaptionlabs.ai/api/v1/responses").trim();
const GRADER_API_KEY = (process.env.GRADER_API_KEY || "").trim() || ADAPTION_API_KEY;
const GRADER_MODEL = (process.env.GRADER_MODEL || "").trim();
const USE_ADAPTION = !AI_API_KEY && Boolean(ADAPTION_API_KEY);
const PRACTICE = !AI_API_KEY && !ADAPTION_API_KEY;
const AI_NAME = USE_ADAPTION ? "Adaption" : "Gemini";
const AI_LABEL = USE_ADAPTION ? `Adaption (${ADAPTION_MODEL})` : AI_MODEL;
const GRADER_URL = (process.env.GRADER_URL || "").trim();
const GRADER_ON = Boolean(GRADER_URL || (GRADER_BASE_URL && GRADER_MODEL));
const GRADER_KIND = !GRADER_ON ? "" : /student_answer_grader|84312aef/i.test(GRADER_MODEL) || !GRADER_MODEL ? "lumi-model" : "adaption";

const DATA_DIR = path.join(__dirname, "data");
const COURSE_DIR = path.join(DATA_DIR, "courses");
const REPORT_DIR = path.join(DATA_DIR, "reports");
for (const d of [DATA_DIR, COURSE_DIR, REPORT_DIR]) fs.mkdirSync(d, { recursive: true });

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(ROOT, "web")));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ===================================================================
// Course notes: reading files, chunking, searching
// ===================================================================

async function fileToText(file) {
  const name = file.originalname.toLowerCase();
  const buf = file.buffer;

  if (name.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n") : text;
  }
  if (name.endsWith(".docx")) {
    const mammoth = require("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: buf });
    return value;
  }
  if (name.endsWith(".pptx")) {
    const JSZip = require("jszip");
    const zip = await JSZip.loadAsync(buf);
    const slides = Object.keys(zip.files)
      .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    const parts = [];
    for (const s of slides) {
      const xml = await zip.file(s).async("string");
      const words = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1]));
      if (words.length) parts.push(words.join(" "));
    }
    return parts.join("\n\n");
  }
  if (/\.(txt|md|csv|json|html?)$/.test(name)) return buf.toString("utf8");
  throw new Error("This file type isn't supported yet. Try PDF, Word (.docx), PowerPoint (.pptx) or text.");
}

function decodeXml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function cleanText(t) {
  return String(t || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// Split into ~900-character pieces on paragraph/sentence boundaries, with a little overlap
function chunkText(text, size = 900, overlap = 120) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const para = text.lastIndexOf("\n\n", end);
      const sent = text.lastIndexOf(". ", end);
      const cut = para > i + size * 0.5 ? para : sent > i + size * 0.5 ? sent + 1 : end;
      end = cut;
    }
    const piece = text.slice(i, end).trim();
    if (piece.length > 40) chunks.push(piece);
    if (end >= text.length) break;
    i = Math.max(end - overlap, i + 1);
  }
  return chunks;
}

const STOP = new Set(("a an the and or but if then of to in on at by for with from is are was were be been being this that these those it its " +
  "as into about over under than so such can could should would will may might do does did not no yes you your we our they their he she his her " +
  "i me my what which who whom whose when where why how all any each few more most other some own same very just also only there here").split(" "));

function words(s) {
  return String(s || "").toLowerCase().match(/[a-z0-9À-ɏ]+/g) || [];
}

function keywords(s) {
  return words(s).filter((w) => w.length > 2 && !STOP.has(w));
}

function loadCourses() {
  return fs.readdirSync(COURSE_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(COURSE_DIR, f), "utf8")); } catch { return null; }
    })
    .filter(Boolean);
}

// Best passages for a query, by keyword overlap
function findPassages(query, limit = 4, courseIds = null) {
  const q = new Set(keywords(query));
  const scored = [];
  for (const c of loadCourses()) {
    if (courseIds && courseIds.length && !courseIds.includes(c.id)) continue;
    c.chunks.forEach((text, idx) => {
      const kw = keywords(text);
      let score = 0;
      for (const w of kw) if (q.has(w)) score++;
      scored.push({ score: q.size ? score / Math.sqrt(kw.length + 1) : Math.random(), text, course: c.name, idx });
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function randomPassage() {
  const all = [];
  for (const c of loadCourses()) c.chunks.forEach((text) => all.push({ text, course: c.name }));
  if (!all.length) return null;
  return all[Math.floor(Math.random() * all.length)];
}

// ===================================================================
// AI calls (OpenAI-compatible chat completions)
// ===================================================================

async function chatCompletion({ baseUrl, apiKey, model, messages, temperature = 0.4, timeoutMs = 30000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, temperature }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const err = new Error(`AI error ${res.status}: ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || "";
  } finally {
    clearTimeout(timer);
  }
}

async function askAdaption(messages, { temperature = 0.4, timeoutMs = 45000 } = {}) {
  const instructions = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const input = messages.filter((m) => m.role !== "system")
    .map((m) => (m.role === "assistant" ? `Lumi: ${m.content}` : m.content)).join("\n\n");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(ADAPTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ADAPTION_API_KEY}` },
      body: JSON.stringify({ model: ADAPTION_MODEL, input, ...(instructions ? { instructions } : {}), temperature }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Adaption error ${res.status}: ${text.slice(0, 200)}`);
    return responseText(JSON.parse(text)).trim();
  } finally {
    clearTimeout(timer);
  }
}

async function askGemini(messages, opts = {}) {
  if (USE_ADAPTION) return askAdaption(messages, opts);
  try {
    return await chatCompletion({ baseUrl: AI_BASE_URL, apiKey: AI_API_KEY, model: AI_MODEL, messages, ...opts });
  } catch (err) {
    if (AI_FALLBACK_MODEL) {
      try {
        return await chatCompletion({ baseUrl: AI_BASE_URL, apiKey: AI_API_KEY, model: AI_FALLBACK_MODEL, messages, ...opts });
      } catch { /* try Adaption below */ }
    }
    if (ADAPTION_API_KEY) return askAdaption(messages, opts);   // Gemini busy or out of quota
    throw err;
  }
}

// Pull the first JSON object/array out of a model reply
function parseJson(text) {
  const t = String(text || "").replace(/```json|```/g, "");
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error("No JSON in reply");
  const open = t[start];
  const close = open === "{" ? "}" : "]";
  const end = t.lastIndexOf(close);
  return JSON.parse(t.slice(start, end + 1));
}

const BUDDY_STYLE =
  "You are Lumi, a warm, encouraging study buddy for a student. Be clear and kind. " +
  "Use short paragraphs and simple words. Base your answer on the student's own notes when they are given; " +
  "if the notes don't cover something, say so briefly and then help anyway.";

function notesBlock(passages, note) {
  let s = "";
  if (passages.length) {
    s += "STUDENT'S COURSE NOTES (most relevant parts):\n";
    passages.forEach((p, i) => { s += `[${i + 1}] (${p.course})\n${p.text}\n\n`; });
  }
  if (note && note.trim()) s += `STUDENT'S CURRENT NOTE:\n${note.trim().slice(0, 4000)}\n\n`;
  return s || "No notes were uploaded yet.\n";
}

// ===================================================================
// Practice mode answers (no key / no internet)
// ===================================================================

function firstSentences(text, n = 2) {
  return (String(text).match(/[^.!?\n]+[.!?]/g) || [String(text)]).slice(0, n).join(" ").trim();
}

function practiceBuddy(action, message, passages, note, tag = "(Practice mode: pretend answer)") {
  const src = passages[0]?.text || note || "";
  if (action === "flashcards") {
    const sents = (src.match(/[^.!?\n]+[.!?]/g) || []).slice(0, 5);
    const cards = sents.length
      ? sents.map((s) => {
          const kw = keywords(s).sort((a, b) => b.length - a.length)[0] || "this";
          return { front: `What do your notes say about "${kw}"?`, back: s.trim() };
        })
      : [{ front: "Upload notes first", back: "Then I can make flashcards from them." }];
    return { reply: `${tag} Here are flashcards from your notes.`, cards };
  }
  if (!src) return { reply: `${tag} Upload some notes or write a note first, and I'll use them to help you.` };
  const map = {
    explain: `${tag} Here's the idea in simple words: ${firstSentences(src, 3)}`,
    summarize: `${tag} Summary: ${firstSentences(src, 2)}`,
    weak: `${tag} Based on your quiz results, review the topics you missed most, then quiz yourself again.`,
    ask: `${tag} From your notes: ${firstSentences(src, 2)}`,
  };
  return { reply: map[action] || map.ask };
}

// Simple revision plan when there's no AI: spread topics over the days left
function practicePlan(title, days, weakTopics) {
  const n = Math.max(1, Math.min(14, Number(days) || 7));
  const names = loadCourses().map((c) => c.name.replace(/\.[a-z]+$/i, ""));
  const topics = [...(weakTopics || []), ...names];
  if (!topics.length) topics.push("your notes");
  const lines = [`Revision plan for ${title || "your exam"} (${n} day${n === 1 ? "" : "s"}):`];
  for (let d = 1; d <= n; d++) {
    if (d === n && n > 1) { lines.push(`Day ${d}: Quiz yourself on everything (30 min), then rest early.`); break; }
    const t = topics[(d - 1) % topics.length];
    lines.push(`Day ${d}: Review ${t} (40 min), make flashcards, then Quiz me (10 min).`);
  }
  return lines.join("\n");
}

function practiceQuestion(weakTopics) {
  // Prefer a passage about a weak topic, so the question really matches it
  let p = null;
  let topicFromWeak = null;
  if (weakTopics && weakTopics.length) {
    const hit = findPassages(weakTopics.join(" "), 1)[0];
    if (hit && hit.score > 0) {
      p = hit;
      topicFromWeak = weakTopics.find((t) => hit.text.toLowerCase().includes(String(t).toLowerCase())) || null;
    }
  }
  if (!p) p = randomPassage();
  if (!p) {
    return {
      topic: "Getting started",
      question: "What is one thing you want to learn today?",
      answer: "Any honest answer is fine.",
    };
  }
  const sents = (p.text.match(/[^.!?\n]{30,}[.!?]/g) || [p.text]).map((s) => s.trim());
  const sentence = sents[Math.floor(Math.random() * sents.length)];
  const kw = keywords(sentence).sort((a, b) => b.length - a.length);
  const hidden = kw[0] || "it";
  const topic = topicFromWeak || capitalize(kw[1] || kw[0] || p.course);
  const blanked = sentence.replace(new RegExp(`\\b${escapeRe(hidden)}\\b`, "i"), "_____");
  return { topic, question: `Fill in the blank: ${blanked}`, answer: hidden };
}

function capitalize(s) { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// Simple keyword grader, used when no AI is available
function basicGrade(answer, studentAnswer) {
  const want = [...new Set(keywords(answer))];
  const got = new Set(keywords(studentAnswer));
  if (!want.length) return { verdict: studentAnswer.trim() ? "correct" : "wrong", feedback: "" };
  const hit = want.filter((w) => got.has(w) || [...got].some((g) => g.length > 4 && (g.startsWith(w.slice(0, 5)) || w.startsWith(g.slice(0, 5))))).length;
  const ratio = hit / want.length;
  const verdict = ratio >= 0.6 ? "correct" : ratio >= 0.3 ? "partly" : "wrong";
  const feedback = verdict === "correct" ? "Nice, that matches your notes."
    : verdict === "partly" ? "You're on the right track, but something important is missing." : "Not quite yet.";
  // Hint without giving it away: the first letters of the key word
  const key = want.sort((a, b) => b.length - a.length)[0] || "";
  const hint = verdict === "correct" || !key ? "" : `The key word starts with "${key.slice(0, Math.min(3, Math.ceil(key.length / 3)))}…" (${key.length} letters).`;
  return { verdict, feedback, hint, confidence: verdict === "partly" ? "low" : "high" };
}

// ===================================================================
// Routes
// ===================================================================

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    mode: PRACTICE ? "practice" : "ai",
    provider: PRACTICE ? null : AI_NAME,
    model: PRACTICE ? null : (USE_ADAPTION ? ADAPTION_MODEL : AI_MODEL),
    grader: GRADER_ON ? GRADER_KIND : PRACTICE ? "basic" : USE_ADAPTION ? "adaption" : "gemini",
    courses: loadCourses().length,
  });
});

// ---- Course library ----
app.get("/api/courses", (req, res) => {
  res.json(loadCourses().map((c) => ({ id: c.id, name: c.name, chunks: c.chunks.length, chars: c.chars, uploadedAt: c.uploadedAt })));
});

app.post("/api/courses", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file received." });
    const text = cleanText(await fileToText(req.file));
    if (text.length < 40) return res.status(400).json({ error: "I couldn't find readable text in that file. Scanned PDFs need a text version." });
    const course = {
      id: "c_" + crypto.randomBytes(5).toString("hex"),
      name: req.file.originalname,
      uploadedAt: new Date().toISOString(),
      chars: text.length,
      chunks: chunkText(text),
    };
    fs.writeFileSync(path.join(COURSE_DIR, course.id + ".json"), JSON.stringify(course));
    res.json({ id: course.id, name: course.name, chunks: course.chunks.length, chars: course.chars, uploadedAt: course.uploadedAt });
  } catch (err) {
    res.status(400).json({ error: err.message || "Upload failed." });
  }
});

app.delete("/api/courses/:id", (req, res) => {
  const id = String(req.params.id).replace(/[^a-z0-9_]/gi, "");
  const file = path.join(COURSE_DIR, id + ".json");
  if (fs.existsSync(file)) fs.unlinkSync(file);
  res.json({ ok: true });
});

// ---- Study buddy: ask / explain / summarize / flashcards / weak ----
app.post("/api/buddy", async (req, res) => {
  const { action = "ask", message = "", note = "", weakTopics = [], quizHistory = [], days = 7, title = "" } = req.body || {};
  const query = [message, note.slice(0, 600), weakTopics.join(" ")].join(" ");
  const passages = findPassages(query, 4);

  if (action === "plan" && PRACTICE) return res.json({ reply: practicePlan(title, days, weakTopics), practice: true });
  if (PRACTICE) return res.json({ ...practiceBuddy(action, message, passages, note), practice: true });

  const tasks = {
    ask: `The student asks: "${message}". Answer it.`,
    explain: "Explain the student's current note (or, if empty, the most important idea in the notes) in simple words, with one small example.",
    summarize: "Summarize the student's current note (or the notes) in 4-6 short bullet points.",
    weak: `Here are the student's recent quiz results: ${JSON.stringify(quizHistory).slice(0, 2000)}. ` +
      `Known weak topics: ${weakTopics.join(", ") || "none yet"}. Name their weak areas and give a short, specific review plan (3 steps).`,
    plan: `Make a day-by-day revision plan for the student's "${title}" exam in ${days} day(s). ` +
      `Weak topics to focus on first: ${weakTopics.join(", ") || "none known"}. ` +
      "Use the notes to name real topics. Keep each day to 1-2 short lines with minutes, and end with a quiz/self-test day. Plain text, no tables.",
    flashcards: "Make 6 flashcards from the notes. Reply ONLY with JSON: [{\"front\": \"question\", \"back\": \"short answer\"}].",
  };

  try {
    const reply = await askGemini([
      { role: "system", content: BUDDY_STYLE },
      { role: "user", content: notesBlock(passages, note) + "\nTASK: " + (tasks[action] || tasks.ask) },
    ]);
    if (action === "flashcards") {
      let cards = [];
      try { cards = parseJson(reply).filter((c) => c.front && c.back).slice(0, 10); } catch { /* fall through */ }
      if (!cards.length) return res.json({ ...practiceBuddy("flashcards", message, passages, note, "(Simple flashcards)"), fallback: true });
      return res.json({ reply: "Here are your flashcards. Tap a card to flip it.", cards });
    }
    res.json({ reply, sources: passages.map((p) => p.course) });
  } catch (err) {
    if (action === "plan") return res.json({ reply: practicePlan(title, days, weakTopics), fallback: true });
    res.json({ ...practiceBuddy(action, message, passages, note, "(Simple answer from your notes)"), fallback: true, error: "The AI is busy right now, so here's a simple answer. Try again in a moment." });
  }
});

// ---- Quiz: one question at a time ----
app.post("/api/quiz/question", async (req, res) => {
  const { asked = [], weakTopics = [], note = "" } = req.body || {};
  if (PRACTICE) return res.json({ ...practiceQuestion(weakTopics), practice: true });

  const focus = weakTopics.length ? weakTopics.join(" ") : "";
  const passages = focus ? findPassages(focus, 3) : [];
  const p = randomPassage();
  if (p && passages.length < 3) passages.push(p);

  try {
    const reply = await askGemini([
      { role: "system", content: "You write short quiz questions for a student from their own notes. Reply ONLY with JSON." },
      {
        role: "user",
        content: notesBlock(passages, note) +
          `\nWrite ONE short-answer quiz question from these notes. ` +
          (weakTopics.length ? `Prefer these weak topics: ${weakTopics.join(", ")}. ` : "") +
          `Don't repeat these questions: ${JSON.stringify(asked.slice(-10))}. ` +
          `Reply ONLY with JSON: {"topic": "1-3 word topic", "question": "...", "answer": "short correct answer"}`,
      },
    ], { temperature: 0.8 });
    const q = parseJson(reply);
    if (!q.question || !q.answer) throw new Error("bad question");
    res.json({ topic: String(q.topic || "General").slice(0, 40), question: q.question, answer: q.answer });
  } catch (err) {
    res.json({ ...practiceQuestion(weakTopics), fallback: true });
  }
});

// ---- Quiz grading: Lumi's own model -> Gemini -> basic checker ----
// Same output format Lumi's own grader is trained on (Adaption dataset)
const GRADER_PROMPT =
  "You grade a student's quiz answer. Reply ONLY with JSON: " +
  '{"verdict": "correct" | "partly" | "wrong", "feedback": "one short, kind sentence that explains the specific mistake", ' +
  '"hint": "one short hint that helps them try again WITHOUT giving the answer away", "confidence": "high" | "low"}. ' +
  "Accept answers with the same meaning even if worded differently or with small typos; don't give credit for keywords alone. " +
  '"partly" = main idea there but something important missing (also: right number with wrong unit, right method with an arithmetic slip). ' +
  "Never reveal the correct answer in feedback or hint. Set confidence to low if the answer is ambiguous.";

function responseText(data) {
  if (typeof data.output_text === "string") return data.output_text;
  if (Array.isArray(data.output)) {
    return data.output.flatMap((o) => (Array.isArray(o.content) ? o.content : []))
      .map((c) => c.text || "").join("");
  }
  return "";
}
async function callGraderUrl(prompt) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(GRADER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${GRADER_API_KEY}` },
      body: JSON.stringify(GRADER_MODEL ? { model: GRADER_MODEL, input: prompt, instructions: GRADER_STYLE } : { prompt }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Grader error ${res.status}: ${text.slice(0, 200)}`);
    let g = parseJson(text);
    if (!g.verdict) { const t = responseText(g); if (t) g = parseJson(t); }
    if (!g.verdict && g.result) g = g.result;
    if (!g.verdict) throw new Error("Grader reply had no verdict");
    return g;
  } finally {
    clearTimeout(timer);
  }
}

const GRADER_EXAMPLES = [
  ["Question: What is the powerhouse of the cell? Reference Answer: The mitochondria Student Answer: Mitochondria produce most of the cell's ATP",
   "{\"verdict\": \"correct\", \"feedback\": \"Exactly, and you even said why: they make ATP.\", \"hint\": \"\", \"confidence\": \"high\"}"],
  ["Question: What is photosynthesis? Reference Answer: Plants using light energy to turn carbon dioxide and water into glucose and oxygen Student Answer: plants use sunlight to make food",
   "{\"verdict\": \"partly\", \"feedback\": \"Good start! Add what goes in and what comes out.\", \"hint\": \"Which gas and which liquid does the plant use?\", \"confidence\": \"high\"}"],
  ["Question: What is the unit of electric current? Reference Answer: Ampere Student Answer: volt",
   "{\"verdict\": \"wrong\", \"feedback\": \"Volts measure voltage, not current.\", \"hint\": \"It's named after André-Marie Ampère.\", \"confidence\": \"high\"}"],
  ["Question: A car travels 100 m in 20 s. What is its speed? Reference Answer: 5 m/s Student Answer: 5 km/h",
   "{\"verdict\": \"partly\", \"feedback\": \"Right number, wrong unit: metres and seconds give m/s.\", \"hint\": \"Look at the units in the question.\", \"confidence\": \"high\"}"],
  ["Question: What is cognitive dissonance? Reference Answer: The discomfort of holding conflicting beliefs or acting against your beliefs Student Answer: feeling confused",
   "{\"verdict\": \"wrong\", \"feedback\": \"It's more specific than confusion.\", \"hint\": \"Think about acting against what you believe.\", \"confidence\": \"high\"}"],
];
const GRADER_STYLE = GRADER_PROMPT +
  "\n\nGrade in the same style as these examples from the training dataset:\n" +
  GRADER_EXAMPLES.map(([p, g]) => `${p}\n${g}`).join("\n\n");

function normalizeGrade(g) {
  const v = String(g.verdict || "").toLowerCase();
  const verdict = v.startsWith("corr") ? "correct" : v.startsWith("part") ? "partly" : "wrong";
  return {
    verdict,
    feedback: String(g.feedback || "").slice(0, 400),
    hint: verdict === "correct" ? "" : String(g.hint || "").slice(0, 300),
    confidence: String(g.confidence || "high").toLowerCase().startsWith("low") ? "low" : "high",
  };
}

app.post("/api/quiz/grade", async (req, res) => {
  const { question = "", answer = "", studentAnswer = "", topic = "" } = req.body || {};
  const userMsg = `Question: ${question}\nCorrect answer: ${answer}\nStudent answer: ${studentAnswer}`;

  if (GRADER_ON) {
    try {
      const prompt = `Question: ${question} Reference Answer: ${answer} Student Answer: ${studentAnswer}`;
      const g = normalizeGrade(GRADER_URL ? await callGraderUrl(prompt) : parseJson(await chatCompletion({
        baseUrl: GRADER_BASE_URL, apiKey: GRADER_API_KEY, model: GRADER_MODEL,
        messages: [{ role: "user", content: prompt }], temperature: 0, timeoutMs: 15000,
      })));
      return res.json({ ...g, correctAnswer: answer, topic, gradedBy: GRADER_KIND, graderModel: GRADER_MODEL });
    } catch (err) {
      console.log("  Grader on Adaption failed, using the backup checker: " + err.message);
    }
  }

  if (!PRACTICE) {
    try {
      const reply = await askGemini([
        { role: "system", content: GRADER_PROMPT },
        { role: "user", content: userMsg },
      ], { temperature: 0, timeoutMs: 20000 });
      const g = normalizeGrade(parseJson(reply));
      return res.json({ ...g, correctAnswer: answer, topic, gradedBy: USE_ADAPTION ? "adaption" : "gemini", graderModel: USE_ADAPTION ? ADAPTION_MODEL : "" });
    } catch { /* fall through to basic */ }
  }

  res.json({ ...basicGrade(answer, studentAnswer), correctAnswer: answer, topic, gradedBy: "basic", practice: PRACTICE });
});

// ---- Session report + next focus length ----
function basicReport(s) {
  const studied = Math.round((s.sessionSec || 0) / 60);
  const quiz = s.quiz || [];
  const right = quiz.filter((q) => q.verdict === "correct").length;
  const weak = (s.weakTopics || [])[0];
  let next = s.focusMin || 25;
  if (s.focusMin && studied < s.focusMin * 0.6) next = Math.max(10, Math.round(studied / 5) * 5 || 10);
  else if ((s.pauses || 0) <= 1 && studied >= (s.focusMin || 25)) next = Math.min(90, (s.focusMin || 25) + 5);
  const lines = [
    `You studied ${studied} minute${studied === 1 ? "" : "s"} this session` + (s.pauses ? ` and stepped away ${s.pauses} time${s.pauses === 1 ? "" : "s"}.` : " without getting up. Nice focus!"),
    quiz.length ? `Quiz: ${right}/${quiz.length} correct.` : "No quiz this time. Try 'Quiz me' next session.",
    weak ? `Review "${weak}" first next time.` : "No weak spots yet. Keep going!",
  ];
  return { report: lines.join("\n"), nextFocusMin: next, reason: next === s.focusMin ? "Your focus length fits well." : next > (s.focusMin || 25) ? "You stayed the whole time, so let's stretch a little." : "Shorter blocks will be easier to finish." };
}

app.post("/api/report", async (req, res) => {
  const s = req.body || {};
  const save = (out) => {
    try {
      const id = "r_" + Date.now().toString(36);
      fs.writeFileSync(path.join(REPORT_DIR, id + ".json"), JSON.stringify({ at: new Date().toISOString(), input: s, output: out }, null, 2));
    } catch { /* not critical */ }
    res.json(out);
  };

  if (PRACTICE) return save({ ...basicReport(s), practice: true });

  try {
    const reply = await askGemini([
      { role: "system", content: BUDDY_STYLE + " Reply ONLY with JSON." },
      {
        role: "user",
        content:
          `Here is what Lumi measured this study session: ${JSON.stringify(s).slice(0, 3000)}.\n` +
          "sessionSec = seconds really studied (time away never counts), pauses = times the student got up, " +
          "focusMin = their focus block length, quiz = answers with verdicts, weakTopics = topics they keep missing.\n" +
          "Write a short, kind session report (3-4 sentences: what went well, the weak area, one specific thing to do next session). " +
          "Then pick the next focus block length in minutes (10-90) from how long they really stayed. " +
          'Reply ONLY with JSON: {"report": "...", "nextFocusMin": 25, "reason": "one short sentence"}',
      },
    ]);
    const r = parseJson(reply);
    const next = Math.max(5, Math.min(90, Math.round(Number(r.nextFocusMin) || s.focusMin || 25)));
    save({ report: String(r.report || ""), nextFocusMin: next, reason: String(r.reason || "") });
  } catch {
    save({ ...basicReport(s), fallback: true });
  }
});

// ===================================================================
app.listen(PORT, process.env.HOST || "127.0.0.1", () => {
  console.log(`\n  Lumi is running:  http://localhost:${PORT}`);
  console.log(`  AI: ${PRACTICE ? "Practice mode (no key)" : AI_LABEL}`);
  console.log(`  Quiz grader: ${GRADER_ON ? (GRADER_KIND === "adaption" ? "Adaption (" + GRADER_MODEL + ") with Lumi's dataset examples" : "Lumi's own model (" + (GRADER_MODEL || "Adaption") + ")") : PRACTICE ? "basic checker" : AI_NAME}\n`);
});
