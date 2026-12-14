// Check that Lumi's own grader answers.
//   npm run test-grader                      -> tests GRADER_URL from .env
//   npm run test-grader -- https://my-app... -> tries the usual paths on that site and reports which one works
const path = require("path");
try { process.loadEnvFile(path.join(__dirname, "..", ".env")); } catch { /* no .env */ }

const key = (process.env.GRADER_API_KEY || "").trim();
const Q = "What is photosynthesis?";
const A = "Plants use sunlight, water and carbon dioxide to make glucose and oxygen.";
const S = "plants make food from sunlight";
const prompt = `Question: ${Q} Reference Answer: ${A} Student Answer: ${S}`;

async function tryOne(url, body) {
  const t = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "x-api-key": key },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    console.log(`${res.status}  ${url}  (${Date.now() - t} ms)\n     ${text}\n`);
    return res.ok && /verdict/.test(text);
  } catch (err) {
    console.log(`ERR  ${url}  ${err.message}\n`);
    return false;
  }
}

(async () => {
  const site = (process.argv[2] || "").replace(/\/+$/, "");
  if (!site) {
    const url = (process.env.GRADER_URL || "").trim();
    if (!url) { console.log("Put GRADER_URL and GRADER_API_KEY in .env first."); return; }
    await tryOne(url, { prompt });
    return;
  }
  const paths = ["/api/evaluate", "/api/grade", "/v1/grade", "/api/v1/grade", "/grade"];
  for (const p of paths) {
    if (await tryOne(site + p, { prompt })) {
      console.log(`WORKS! Put this in .env:\nGRADER_URL=${site + p}`);
      return;
    }
  }
  // Some apps want the parts separately
  for (const p of paths.slice(0, 2)) {
    if (await tryOne(site + p, { question: Q, referenceAnswer: A, studentAnswer: S })) {
      console.log(`WORKS with separate fields at ${site + p}. Tell Claude so the server can send that shape.`);
      return;
    }
  }
  console.log("None of the usual paths answered with a grade. Send this output to Claude.");
})();
