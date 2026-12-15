const fs = require("fs");
const path = require("path");

const file = process.argv[2];
const count = parseInt(process.argv[3] || "30", 10);
const server = process.env.LUMI_URL || "http://localhost:8787";

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] || ""])));
}

function verdictOf(text) {
  const m = String(text).match(/"verdict"\s*:\s*"(correct|partly|wrong)"/i);
  return m ? m[1].toLowerCase() : "";
}

function toCase(r) {
  if (r.question && r.student_answer) {
    return { question: r.question, answer: r.correct_answer || r.reference_answer, student: r.student_answer, expected: (r.verdict || "").toLowerCase() };
  }
  const p = r["enhanced prompt"] || r.prompt || "";
  const c = r["enhanced completion"] || r.completion || "";
  const m = p.match(/Question:\s*([\s\S]*?)\s*Reference Answer:\s*([\s\S]*?)\s*Student Answer:\s*([\s\S]*)$/i);
  if (!m) return null;
  return { question: m[1].trim(), answer: m[2].trim(), student: m[3].trim(), expected: verdictOf(c) };
}

(async () => {
  if (!file) { console.log("Usage: npm run eval-grader -- <dataset.csv> [count]"); return; }
  const cases = parseCsv(fs.readFileSync(path.resolve(file), "utf8")).map(toCase)
    .filter((c) => c && c.question && c.answer && ["correct", "partly", "wrong"].includes(c.expected));
  if (!cases.length) { console.log("No usable rows found in that CSV."); return; }

  const picked = [];
  const byVerdict = { correct: [], partly: [], wrong: [] };
  cases.forEach((c) => byVerdict[c.expected].push(c));
  const per = Math.ceil(count / 3);
  for (const v of ["correct", "partly", "wrong"]) picked.push(...byVerdict[v].sort(() => Math.random() - 0.5).slice(0, per));
  const sample = picked.slice(0, count);

  const results = [];
  for (const [i, c] of sample.entries()) {
    try {
      const res = await fetch(`${server}/api/quiz/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: c.question, answer: c.answer, studentAnswer: c.student, topic: "eval" }),
      });
      const g = await res.json();
      results.push({ ...c, got: g.verdict, by: g.gradedBy || "" });
      console.log(`${i + 1}/${sample.length}  expected ${c.expected.padEnd(7)} got ${String(g.verdict).padEnd(7)} ${g.verdict === c.expected ? "ok" : "--"}  (${g.gradedBy || "?"})`);
      await new Promise((r) => setTimeout(r, 1500));
    } catch (err) {
      console.log(`${i + 1}/${sample.length}  error: ${err.message}`);
    }
  }

  const backup = results.filter((r) => r.got && r.by === "basic").length;
  if (backup) console.log(`\n${backup} answer(s) fell back to the basic checker and are left out of the score.`);
  const done = results.filter((r) => r.got && r.by !== "basic");
  const exact = done.filter((r) => r.got === r.expected).length;
  const close = done.filter((r) => r.got === r.expected || r.got === "partly" || r.expected === "partly").length;
  const graders = [...new Set(done.map((r) => r.by))].join(", ");
  console.log(`\nGraded ${done.length} answers (grader: ${graders})`);
  console.log(`Exact match with the dataset: ${exact}/${done.length} = ${Math.round((exact * 100) / done.length)}%`);
  console.log(`Within one step (e.g. partly vs correct): ${close}/${done.length} = ${Math.round((close * 100) / done.length)}%`);
  for (const v of ["correct", "partly", "wrong"]) {
    const rows = done.filter((r) => r.expected === v);
    if (rows.length) console.log(`  ${v.padEnd(7)} ${rows.filter((r) => r.got === v).length}/${rows.length}`);
  }

  const out = path.resolve("eval-results.csv");
  const esc = (s) => `"${String(s).replace(/"/g, '""')}"`;
  fs.writeFileSync(out, "question,reference_answer,student_answer,expected,got,graded_by\n" +
    results.map((r) => [r.question, r.answer, r.student, r.expected, r.got, r.by].map(esc).join(",")).join("\n"));
  console.log(`\nSaved: ${out}`);
})();
