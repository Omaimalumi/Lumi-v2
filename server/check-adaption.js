// Checks whether your trained grader is hosted on Adaption, then tries one grade.
//   npm run check-adaption
// Needs in .env:  ADAPTION_API_KEY=<a key from Adaption Settings -> API keys>
const path = require("path");
try { process.loadEnvFile(path.join(__dirname, "..", ".env")); } catch { /* no .env */ }

const BASE = "https://api.prod.adaptionlabs.ai/api/v1";
const key = (process.env.ADAPTION_API_KEY || "").trim();
const prompt = "Question: What is photosynthesis? Reference Answer: Plants use sunlight, water and carbon dioxide to make glucose and oxygen. Student Answer: plants make food from sunlight";

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, text: await res.text() };
}

(async () => {
  if (!key) { console.log("Add ADAPTION_API_KEY=... to .env first (Adaption: Settings -> API keys)."); return; }

  const list = await call("GET", `${BASE}/models?type=hosted`);
  console.log(`Hosted models: status ${list.status}`);
  let ids = [];
  try {
    const data = JSON.parse(list.text);
    const arr = Array.isArray(data) ? data : data.data || data.models || data.items || [];
    ids = arr.map((m) => (typeof m === "string" ? m : m.id || m.model_id || m.name)).filter(Boolean);
  } catch { /* not JSON */ }
  if (!ids.length) { console.log(list.text.slice(0, 1500)); return; }
  ids.forEach((id) => console.log("  - " + id));

  let mine = ids.find((id) => /student_answer_grader|84312aef/i.test(id));
  if (!mine) {
    mine = ids.find((id) => /gemma/i.test(id)) || ids[0];
    console.log(`\nYour own grader is not in the hosted list. Trying a hosted model instead: ${mine}`);
  } else {
    console.log(`\nFound your grader: ${mine}`);
  }
  console.log("Trying one grade...");
  const instructions = 'Grade the student\'s answer. Reply ONLY with JSON: {"verdict": "correct" | "partly" | "wrong", "feedback": "one short, kind sentence", "hint": "one short hint that does not give the answer away", "confidence": "high" | "low"}.';
  const r = await call("POST", `${BASE}/responses`, { model: mine, input: prompt, instructions });
  console.log(`status ${r.status}\n${r.text.slice(0, 1500)}`);
  if (r.status === 200) {
    console.log(`\nIf that shows a grade, put these in .env:\nGRADER_URL=${BASE}/responses\nGRADER_API_KEY=<same key>\nGRADER_MODEL=${mine}`);
  }
})().catch((err) => console.log("Couldn't reach Adaption: " + err.message));
