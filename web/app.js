"use strict";
// =========================================================
// Lumi V2 web app
// Talks to Lumi over Web Serial (JSON lines), or to a pretend Lumi in demo mode,
// and to the study server (/api/...) for notes, the study buddy, quizzes and reports.
// =========================================================

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } },
};

// ---------------- State ----------------
let status = null;            // latest status from Lumi
let device = null;              // { kind: "serial" | "demo", send(cmd) }
let health = null;            // study server info
let courses = [];
const sess = { pauses: 0, quiz: [], distractions: [] };
let topicStats = store.get("lumi.topics", {});        // { topic: { right, wrong } }
const view = { excitedUntil: 0, heartsUntil: 0, noteUntil: 0, angryUntil: 0, angryText: "", msg: "", note: "" };

// ---------------- Formatting ----------------
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(2, "0"), ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function fmtLong(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
function fmtClock(sec) {
  if (sec == null || sec < 0) return "";
  return `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;
}
function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------- UI helpers ----------------
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2800);
}
function log(msg) {
  const li = document.createElement("li");
  li.innerHTML = `<time>${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time><span>${esc(msg)}</span>`;
  $("log").prepend(li);
  while ($("log").children.length > 80) $("log").lastChild.remove();
}
function notify(title, body) {
  toast(`${title} ${body}`);
  if ("Notification" in window && Notification.permission === "granted") {
    try { new Notification(title, { body }); } catch { /* ignore */ }
  }
}
function askNotifications() {
  if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
}
function banner(msg) {
  $("banner").hidden = !msg;
  $("banner").textContent = msg || "";
}
function needLumi() {
  if (device) return false;
  toast("Connect Lumi or press Try demo first ♡");
  return true;
}
function send(cmd) {
  if (!device) return;
  device.send(cmd);
}

// ---------------- Theme ----------------
const THEMES = ["lumi", "cyber", "cozy", "forest", "ocean", "kawaii", "midnight", "starry", "leopard", "cat"];
function setTheme(t) {
  if (t === "web") t = "midnight";
  if (!THEMES.includes(t)) t = "lumi";
  document.documentElement.dataset.theme = t;
  $("themeSelect").value = t;
  store.set("lumi.theme", t);
}
$("themeSelect").onchange = (e) => setTheme(e.target.value);

// ---------------- Quick start ----------------
const qsDone = new Set(store.get("lumi.qs", []));
function markStep(step) {
  if (qsDone.has(step)) return;
  qsDone.add(step);
  store.set("lumi.qs", [...qsDone]);
  renderQuickStart();
}
function renderQuickStart() {
  document.querySelectorAll(".qs li").forEach((li) => li.classList.toggle("done", qsDone.has(li.dataset.step)));
}
$("qsHide").onclick = () => { $("quickstart").hidden = true; store.set("lumi.qsHidden", true); };

// =========================================================
// Connecting to Lumi: Web Serial
// =========================================================
let port = null, reader = null, writer = null, pipeDone = null, lastTimeSent = 0;

async function connectSerial() {
  if (!("serial" in navigator)) { toast("Web Serial needs Chrome or Edge on a computer."); return; }
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    const enc = new TextEncoderStream();
    enc.readable.pipeTo(port.writable).catch(() => {});
    writer = enc.writable.getWriter();
    if (device && device.kind === "demo") stopDemo();
    device = { kind: "serial", send: (c) => writer && writer.write(c + "\n").catch(() => {}) };
    onLumiConnected("Connected to Lumi");
    setTimeout(() => syncTime(true), 2500);   // the Uno restarts when the port opens
    readSerial().then(disconnectSerial);
  } catch (err) {
    if (err && err.name !== "NotFoundError") toast("Couldn't connect: " + err.message);
  }
}

async function readSerial() {
  const dec = new TextDecoderStream();
  pipeDone = port.readable.pipeTo(dec.writable).catch(() => {});
  reader = dec.readable.getReader();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    }
  } catch {
    banner("Lost the connection to Lumi. Plug it back in and press Connect Lumi. Today's time is saved on Lumi every minute.");
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}

async function disconnectSerial() {
  try { if (reader) await reader.cancel(); } catch { /* ignore */ }
  try { if (pipeDone) await pipeDone; } catch { /* ignore */ }
  try { if (writer) { await writer.close(); writer.releaseLock(); } } catch { /* ignore */ }
  try { if (port) await port.close(); } catch { /* ignore */ }
  const wasSerial = device && device.kind === "serial";
  port = reader = writer = null;
  if (wasSerial) { device = null; onLumiDisconnected(); }
}

function syncTime(force) {
  if (!device) return;
  const now = Date.now();
  if (!force && now - lastTimeSent < 5000) return;
  lastTimeSent = now;
  const d = new Date();
  send(`TIME ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`);
}

function onLumiConnected(msg) {
  banner("");
  log(msg);
  markStep("connect");
  askNotifications();
  $("connectBtn").textContent = device.kind === "serial" ? "Disconnect" : "Connect Lumi";
  $("demoBtn").textContent = device.kind === "demo" ? "Stop demo" : "Try demo";
  $("sitBtn").hidden = device.kind !== "demo";
  $("sitBtn").textContent = "Sit down (S)";
  setTimeout(checkDeadlines, 3000);
}

function onLumiDisconnected() {
  $("connectBtn").textContent = "Connect Lumi";
  $("demoBtn").textContent = "Try demo";
  $("sitBtn").hidden = true;
  status = null;
  log("Lumi disconnected");
  render();
}

$("connectBtn").onclick = () => (device && device.kind === "serial" ? disconnectSerial() : connectSerial());

// =========================================================
// Demo mode: a pretend Lumi that runs 20x faster
// =========================================================
let demo = null;

function startDemo() {
  if (device && device.kind === "serial") { toast("Disconnect Lumi first to use the demo."); return; }
  const s = {
    present: false, sessionOpen: false, session: 0, today: 0, work: 0, away: 0,
    goal: 120 * 60, sessions: 0, total: 0, best: 0, breakDue: false, lastNudge: 0,
    muted: 0, focusMin: 25, breakMin: 1, goalHit: false,
  };
  const SPEED = 20;
  const emit = (o) => handleLine(JSON.stringify(o));
  const event = (e) => emit({ t: "event", e });
  const ack = (cmd) => emit({ t: "ack", cmd });

  demo = {
    s,
    sit() {
      if (s.present) return;
      s.present = true;
      if (!s.sessionOpen) {
        s.sessionOpen = true; s.session = 0; s.work = 0; s.sessions++; s.total++;
        if (s.breakDue) { s.breakDue = false; event("break_done"); }
        event("session_start");
      } else {
        if (s.away >= s.breakMin * 60) {
          s.work = 0;
          if (s.breakDue) { s.breakDue = false; event("break_done"); }
        }
        event("resume");
      }
      this.status();
    },
    stand() {
      if (!s.present) return;
      s.present = false; s.away = 0;
      event("pause");
      this.status();
    },
    tick() {
      const dt = SPEED;
      if (s.present) {
        s.session += dt; s.today += dt; s.work += dt;
        s.best = Math.max(s.best, s.session);
        if (!s.goalHit && s.today >= s.goal) { s.goalHit = true; event("goal"); }
        if (!s.breakDue && s.work >= s.focusMin * 60) { s.breakDue = true; s.lastNudge = s.session; event("break"); }
        else if (s.breakDue && s.session - s.lastNudge >= 30 * SPEED) { s.lastNudge = s.session; event("nudge"); }
      } else if (s.sessionOpen) {
        s.away += dt;
        if (s.away >= 300) { s.sessionOpen = false; event("session_end"); }
      }
      this.status();
    },
    status() {
      const d = new Date();
      emit({
        t: "status",
        state: s.present ? (s.breakDue ? "break" : "studying") : s.sessionOpen ? "paused" : "waiting",
        present: s.present ? 1 : 0, near: s.present ? 1 : 0, dist: s.present ? 36 : 999,
        session: s.session, today: s.today, goal: s.goal,
        goalPct: Math.min(100, Math.floor((s.today * 100) / s.goal)),
        sessions: s.sessions, total: s.total, best: s.best, work: s.work,
        breakDue: s.breakDue ? 1 : 0, muted: s.muted,
        clock: d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(),
        focusMin: s.focusMin, breakMin: s.breakMin,
      });
    },
    command(line) {
      const [cmd, ...rest] = line.trim().split(" ");
      const arg = rest.join(" ");
      const n = parseInt(arg, 10);
      switch (cmd.toUpperCase()) {
        case "GOAL": s.goal = Math.max(1, Math.min(1440, n || 120)) * 60; s.goalHit = s.today >= s.goal; ack("GOAL"); break;
        case "FOCUS": s.focusMin = Math.max(1, Math.min(180, n || 25)); if (s.breakDue && s.work < s.focusMin * 60) s.breakDue = false; ack("FOCUS"); break;
        case "BREAKLEN": s.breakMin = Math.max(1, Math.min(30, n || 1)); ack("BREAKLEN"); break;
        case "RESET":
          s.today = 0; s.session = 0; s.work = 0; s.breakDue = false; s.goalHit = false;
          s.sessions = s.present ? 1 : 0; s.sessionOpen = s.present; event("new_day"); ack("RESET"); break;
        case "MUTE": s.muted = 1; ack("MUTE"); break;
        case "UNMUTE": s.muted = 0; ack("UNMUTE"); break;
        case "BEEP": ack("BEEP"); break;
        case "BREAK": if (s.present) { s.breakDue = true; s.lastNudge = s.session; event("break"); } ack("BREAK"); break;
        case "NOTE": ack("NOTE"); break;
        case "ANGRY": ack("ANGRY"); break;
        case "LOCK": break;
        case "TIME": ack("TIME"); break;
        default: event("bad_cmd");
      }
      this.status();
    },
  };
  demo.timer = setInterval(() => demo.tick(), 1000);
  device = { kind: "demo", send: (c) => setTimeout(() => demo && demo.command(c), 30) };
  onLumiConnected("Demo started: a pretend Lumi running 20x faster. Press Sit down (or S).");
  event("boot");
  demo.status();
}

function stopDemo() {
  if (!demo) return;
  clearInterval(demo.timer);
  demo = null;
  if (device && device.kind === "demo") { device = null; onLumiDisconnected(); }
}

$("demoBtn").onclick = () => (demo ? stopDemo() : startDemo());
$("sitBtn").onclick = () => toggleSit();
function toggleSit() {
  if (!demo) return;
  demo.s.present ? demo.stand() : demo.sit();
  $("sitBtn").textContent = demo.s.present ? "Stand up (S)" : "Sit down (S)";
}

// =========================================================
// Messages from Lumi
// =========================================================
function handleLine(line) {
  line = String(line).trim();
  if (!line.startsWith("{")) return;
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.t === "status") { status = m; render(); if (m.clock === -1) syncTime(false); }
  else if (m.t === "event") handleEvent(m.e);
  else if (m.t === "ack") { if (!["TIME", "NOTE", "ANGRY"].includes(m.cmd)) toast(`Lumi: ${m.cmd.toLowerCase()} ✓`); }
  else if (m.t === "error") log("Lumi error: " + (m.e || m.cmd));
}

function excite(msg, ms = 2000) {
  view.excitedUntil = Date.now() + ms;
  view.msg = msg || "";
}

function handleEvent(e) {
  switch (e) {
    case "boot": log("Lumi woke up"); syncTime(true); break;
    case "session_start":
      sess.pauses = 0; sess.quiz = []; sess.distractions = [];
      markStep("sit"); excite("Hi! Let's study"); log("New study session started"); break;
    case "resume": excite("Welcome back!"); log("Back to studying"); break;
    case "pause":
      sess.pauses++; log("You stepped away. Lumi paused (time away never counts)");
      break;
    case "session_end": log("Session ended after 5 minutes away"); makeReport(true); break;
    case "break":
      excite("Time to stretch!", 3000); log("Focus block done: stretch break");
      notify("Time to stretch! ♡", "Your focus block is done. Stand up for a minute."); break;
    case "nudge": excite("Time to stretch!", 1500); log("Still sitting, so Lumi nudged you"); notify("Lumi says", "Still sitting? Take your stretch break."); break;
    case "break_done": excite("Nice break!"); log("Break taken. Nice!"); break;
    case "goal":
      view.heartsUntil = Date.now() + 6000; log("Daily goal reached ♡");
      notify("Goal reached! ♡", "You hit today's study goal."); break;
    case "day_end":
      log("Day finished"); notify("Day done ✦", status ? `You studied ${fmtLong(status.today)} today.` : "Great work today.");
      promptReflection(); break;
    case "new_day": log("New day started"); break;
    case "bad_cmd": case "bad_time":
      if (Date.now() - (handleEvent.badAt || 0) > 60000) {
        handleEvent.badAt = Date.now();
        log("Lumi didn't understand a command. Upload the newest lumi.ino to the robot.");
      }
      break;
    default: log("Lumi: " + e);
  }
  render();
}

// =========================================================
// Rendering Lumi's status
// =========================================================
const RING = 553, MISSION = 314;

function render() {
  const s = status;
  const hero = $("hero");
  if (!s) {
    hero.dataset.state = "waiting";
    $("stateLabel").textContent = "Not connected";
    $("bigTime").textContent = "00:00";
    $("subTime").textContent = "Connect Lumi or press Try demo";
    $("ringFg").style.strokeDashoffset = RING;
    setOled("sleep");
    return;
  }

  // Hero
  hero.dataset.state = s.state;
  const labels = { studying: "Focusing", break: "Stretch time", paused: "Paused", waiting: "Waiting for you" };
  $("stateLabel").textContent = labels[s.state] || s.state;
  $("bigTime").textContent = fmt(s.session);
  const focusSec = (s.focusMin || 50) * 60;
  const left = Math.max(0, focusSec - s.work);
  const sub = {
    studying: `Stretch break in ${fmt(left)}`,
    break: "Stand up and stretch ♡",
    paused: "Paused · come back to continue",
    waiting: "Sit down to start",
  };
  $("subTime").textContent = sub[s.state] || "";
  $("ringFg").style.strokeDashoffset = RING * (1 - Math.min(1, s.work / focusSec));

  // Progress
  $("sToday").textContent = fmtLong(s.today);
  $("sSessions").textContent = s.sessions;
  $("sBest").textContent = fmtLong(s.best);
  $("sStreak").textContent = updateStreak(s.today);
  $("distNote").textContent = s.dist >= 999 ? "Distance: nobody in front of Lumi" : `Distance: ${s.dist} cm`;

  // Mission
  $("goalPct").textContent = s.goalPct + "%";
  $("goalRing").style.strokeDashoffset = MISSION * (1 - s.goalPct / 100);
  const leftGoal = Math.max(0, s.goal - s.today);
  $("goalText").textContent = leftGoal > 0 ? `Study ${fmtLong(s.goal)} today · ${fmtLong(leftGoal)} to go` : "Goal reached today ♡";
  if (document.activeElement !== $("goalInput")) $("goalInput").value = Math.round(s.goal / 60);

  // Settings
  document.querySelectorAll("#focusChips button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.min) === s.focusMin)));
  document.querySelectorAll("#breakChips button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.min) === s.breakMin)));
  $("muteBtn").textContent = s.muted ? "Sound off" : "Sound on";

  wellnessTick(s);
  renderWeek();

  // OLED mirror
  $("oSession").textContent = fmt(s.session);
  $("oToday").textContent = "Today " + fmt(s.today);
  $("oBar").style.width = `calc(${s.goalPct}% - 4px)`;
  $("oClock").textContent = view.note ? "" : fmtClock(s.clock);
  $("oLabel").textContent = view.note || "Studying";
  const now = Date.now();
  if (now < view.angryUntil) setOled("angry");
  else if (now < view.heartsUntil) setOled("hearts");
  else if (now < view.noteUntil) setOled("card");
  else if (now < view.excitedUntil) setOled("happy");
  else if (s.state === "break") setOled("glare");
  else if (s.state === "studying") setOled("timer");
  else if (s.state === "paused") setOled(s.dist < 150 ? "look" : "sad");
  else setOled(s.dist < 150 ? "look" : "roam");
}

function setOled(v) {
  const o = $("oled");
  if (v === "hearts") $("oCard").innerHTML = "<strong>♥ ♥</strong><small>Goal reached!</small>";
  if (v === "card") $("oCard").innerHTML = `<small>Lumi says</small><strong>${esc(view.note)}</strong>`;
  if (v === "happy") $("oText").textContent = view.msg;
  if (v === "glare") $("oText").textContent = "Time to stretch!";
  if (v === "angry") $("oText").textContent = view.angryText;
  if (o.dataset.view !== v) o.dataset.view = v;
}

// Roaming eyes on the mirror
setInterval(() => {
  const o = $("oled");
  const eyes = $("oEyes");
  const pupils = document.querySelectorAll(".o-pupil");
  if (o.dataset.view === "roam") {
    const x = 26 + Math.random() * 48, y = 24 + Math.random() * 52;
    const cx = parseFloat(eyes.style.left) || 50, cy = parseFloat(eyes.style.top) || 37.5;
    eyes.style.left = x + "%";
    eyes.style.top = y + "%";
    const px = Math.max(-80, Math.min(80, (x - cx) * 6)), py = Math.max(-80, Math.min(80, (y - cy) * 4));
    pupils.forEach((p) => (p.style.transform = `translate(${px}%, ${py}%)`));
  } else {
    pupils.forEach((p) => (p.style.transform = ""));
  }
}, 2200);

// Blinks on the mirror
setInterval(() => {
  const v = $("oled").dataset.view;
  if (!["roam", "look"].includes(v)) return;
  document.querySelectorAll(".o-eye").forEach((e) => (e.style.height = "12%"));
  setTimeout(() => document.querySelectorAll(".o-eye").forEach((e) => (e.style.height = "")), 140);
}, 3700);

// Re-render every second so timed views (happy, note card, hearts) end on time
setInterval(() => { if (status) render(); }, 500);

// Streak: days with at least 1 minute studied, in a row
function updateStreak(todaySec) {
  const days = store.get("lumi.days", {});
  const k = dayKey();
  if ((days[k] || 0) < todaySec) { days[k] = todaySec; store.set("lumi.days", days); }
  let n = 0;
  const d = new Date();
  if ((days[dayKey(d)] || 0) < 60) d.setDate(d.getDate() - 1);
  while ((days[dayKey(d)] || 0) >= 60) { n++; d.setDate(d.getDate() - 1); }
  return `${n} day${n === 1 ? "" : "s"}`;
}

// =========================================================
// Hero buttons, focus mode, keyboard
// =========================================================
function setFocus(on) { document.body.classList.toggle("focus", on); }
$("focusBtn").onclick = () => setFocus(true);
$("focusExitBtn").onclick = () => setFocus(false);
$("reportBtn").onclick = () => makeReport(false);

document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (e.key === "Escape") setFocus(false);
  if (!typing && (e.key === "s" || e.key === "S") && demo) toggleSit();
});

// =========================================================
// Mission & settings
// =========================================================
$("goalBtn").onclick = () => {
  if (needLumi()) return;
  const m = parseInt($("goalInput").value, 10);
  if (!(m >= 1 && m <= 1440)) { toast("Pick a goal between 1 and 1440 minutes"); return; }
  send("GOAL " + m);
  log(`Daily goal set to ${fmtLong(m * 60)}`);
  markStep("goal");
};

function setFocusLen(m) {
  if (needLumi()) return;
  m = Math.max(1, Math.min(180, Math.round(m)));
  send("FOCUS " + m);
  log(`Focus block set to ${m} min`);
}
document.querySelectorAll("#focusChips button").forEach((b) => (b.onclick = () => setFocusLen(Number(b.dataset.min))));
$("focusCustom").addEventListener("change", (e) => { const m = parseInt(e.target.value, 10); if (m > 0) setFocusLen(m); });
document.querySelectorAll("#breakChips button").forEach((b) => (b.onclick = () => {
  if (needLumi()) return;
  send("BREAKLEN " + b.dataset.min);
  log(`A break now counts after ${b.dataset.min} min away`);
}));
$("muteBtn").onclick = () => { if (!needLumi()) send(status && status.muted ? "UNMUTE" : "MUTE"); };
$("beepBtn").onclick = () => { if (!needLumi()) send("BEEP"); };
$("breakBtn").onclick = () => {
  if (needLumi()) return;
  if (!status || status.state !== "studying") { toast("Sit in front of Lumi first, then test the break"); return; }
  send("BREAK");
};
$("resetBtn").onclick = () => {
  if (needLumi()) return;
  if (confirm("Start a new day? Today's total goes back to 0.")) send("RESET");
};

// =========================================================
// Tasks
// =========================================================
let tasks = store.get("lumi.tasks", []);
function saveTasks() { store.set("lumi.tasks", tasks); renderTasks(); }
function renderTasks() {
  const ul = $("taskList");
  ul.innerHTML = "";
  if (!tasks.length) { ul.innerHTML = '<li class="muted">No tasks yet. Add one above ✦</li>'; return; }
  tasks.forEach((t) => {
    const li = document.createElement("li");
    if (t.done) li.classList.add("done");
    li.innerHTML = `<input type="checkbox" ${t.done ? "checked" : ""} aria-label="Done"><span>${esc(t.text)}</span>
      <button class="link" title="Show this task on Lumi's screen">On Lumi</button><button class="x" title="Delete">×</button>`;
    li.querySelector("input").onchange = () => { t.done = !t.done; if (t.done) log(`Task done: ${t.text}`); saveTasks(); };
    li.querySelector(".link").onclick = () => sendNote(t.text);
    li.querySelector(".x").onclick = () => { tasks = tasks.filter((x) => x !== t); saveTasks(); };
    ul.appendChild(li);
  });
}
$("taskForm").onsubmit = (e) => {
  e.preventDefault();
  const text = $("taskInput").value.trim();
  if (!text) return;
  tasks.push({ id: Date.now(), text, done: false });
  $("taskInput").value = "";
  saveTasks();
};

// =========================================================
// Note on Lumi's screen (also used for weak spots)
// =========================================================
function sendNote(text) {
  if (needLumi()) return;
  const t = String(text || "").toUpperCase().replace(/[^\x20-\x7E]/g, "").slice(0, 21).trim();
  send(t ? "NOTE " + t : "NOTE");
  view.note = t;
  view.noteUntil = t ? Date.now() + 4000 : 0;
  log(t ? `Sent to Lumi's screen: ${t}` : "Cleared the note on Lumi");
  render();
}
$("noteForm").onsubmit = (e) => { e.preventDefault(); sendNote($("lumiNote").value); $("lumiNote").value = ""; };
document.querySelectorAll(".quick-notes button").forEach((b) => (b.onclick = () => sendNote(b.dataset.note)));

// =========================================================
// Study server
// =========================================================
async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
  return data;
}
function jsonPost(path, body) {
  return api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

async function loadHealth() {
  try {
    health = await api("/api/health");
    $("aiBadge").textContent = health.mode === "ai" ? `AI: ${health.provider || "Gemini"}` : "AI: Practice mode";
    $("aiBadge").className = "badge " + (health.mode === "ai" ? "ok" : "warn");
    const g = { "lumi-model": "Grader: Lumi's own model ✦", adaption: "Grader: Adaption ✦", gemini: "Grader: Gemini", basic: "Grader: basic checker" };
    $("graderBadge").textContent = g[health.grader] || "Grader: --";
    $("graderBadge").className = "badge " + (health.grader === "lumi-model" || health.grader === "adaption" ? "ok" : "");
  } catch {
    $("aiBadge").textContent = "AI: server off";
    $("aiBadge").className = "badge warn";
    banner("The study server isn't running, so notes and the study buddy are off. In the project folder run: npm start, then open http://localhost:8787");
  }
}

// ---------------- Course library ----------------
async function loadCourses() {
  try { courses = await api("/api/courses"); } catch { courses = []; }
  renderCourses();
}
function renderCourses() {
  const ul = $("courseList");
  ul.innerHTML = "";
  if (!courses.length) { ul.innerHTML = '<li class="muted">No notes yet. Upload a chapter to study with Lumi.</li>'; return; }
  courses.forEach((c) => {
    const li = document.createElement("li");
    li.innerHTML = `<span title="${esc(c.name)}">📄 ${esc(c.name)}</span><small>${c.chunks} part${c.chunks === 1 ? "" : "s"}</small><button class="x" title="Remove">×</button>`;
    li.querySelector(".x").onclick = async () => {
      if (!confirm(`Remove "${c.name}" from your library?`)) return;
      await api("/api/courses/" + c.id, { method: "DELETE" }).catch(() => {});
      loadCourses();
    };
    ul.appendChild(li);
  });
  if (courses.length) markStep("notes");
}
async function uploadFiles(files) {
  for (const f of files) {
    const fd = new FormData();
    fd.append("file", f);
    toast(`Reading ${f.name}…`);
    try {
      const c = await api("/api/courses", { method: "POST", body: fd });
      log(`Added notes: ${c.name}`);
    } catch (err) {
      toast(err.message);
      log(`Couldn't read ${f.name}: ${err.message}`);
    }
  }
  loadCourses();
}
$("fileInput").onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ""; };
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => uploadFiles([...e.dataTransfer.files]));

// ---------------- Notebook ----------------
let notes = store.get("lumi.notes", []);
let activeNote = store.get("lumi.activeNote", null);
function saveNotes() { store.set("lumi.notes", notes); store.set("lumi.activeNote", activeNote); }
function currentNote() {
  const n = notes.find((x) => x.id === activeNote);
  return n ? `${n.title}\n${n.body}`.trim() : "";
}
function renderNotes() {
  const ul = $("noteList");
  ul.innerHTML = "";
  if (!notes.length) {
    notes.push({ id: Date.now(), title: "My first note", body: "" });
    activeNote = notes[0].id;
    saveNotes();
  }
  if (!notes.find((n) => n.id === activeNote)) activeNote = notes[0].id;
  notes.forEach((n) => {
    const li = document.createElement("li");
    li.textContent = n.title || "Untitled";
    if (n.id === activeNote) li.classList.add("active");
    li.onclick = () => { activeNote = n.id; saveNotes(); renderNotes(); };
    ul.appendChild(li);
  });
  const n = notes.find((x) => x.id === activeNote);
  $("noteTitle").value = n.title;
  $("noteBody").value = n.body;
}
let noteTimer = null;
function onNoteEdit() {
  const n = notes.find((x) => x.id === activeNote);
  if (!n) return;
  n.title = $("noteTitle").value;
  n.body = $("noteBody").value;
  $("noteSaved").textContent = "Saving…";
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    saveNotes();
    $("noteSaved").textContent = "Saved on this computer";
    const li = $("noteList").querySelector(".active");
    if (li) li.textContent = n.title || "Untitled";
  }, 400);
}
$("noteTitle").oninput = onNoteEdit;
$("noteBody").oninput = onNoteEdit;
$("newNoteBtn").onclick = () => {
  const n = { id: Date.now(), title: "New note", body: "" };
  notes.unshift(n);
  activeNote = n.id;
  saveNotes();
  renderNotes();
  $("noteTitle").select();
};
$("deleteNoteBtn").onclick = () => {
  if (!confirm("Delete this note?")) return;
  notes = notes.filter((x) => x.id !== activeNote);
  activeNote = notes[0] ? notes[0].id : null;
  saveNotes();
  renderNotes();
};

// =========================================================
// Study buddy
// =========================================================
const chat = $("chat");
function addMsg(who, html, cls = "") {
  const div = document.createElement("div");
  div.className = `msg ${who} ${cls}`;
  div.innerHTML = html;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
}
function typing() { return addMsg("lumi", '<span class="typing"><i></i><i></i><i></i></span>'); }
function metaTag(r) {
  if (r.practice) return '<span class="meta">Practice mode · pretend answer</span>';
  if (r.fallback) return '<span class="meta">The AI was busy, so this is a simple answer</span>';
  if (r.sources && r.sources.length) return `<span class="meta">From: ${esc([...new Set(r.sources)].join(", "))}</span>`;
  return "";
}

function weakTopics() {
  return Object.entries(topicStats).filter(([, v]) => v.wrong > v.right).map(([k]) => k);
}
// Topics Lumi remembers you struggled with, due to come back today (spaced review across days)
function dueTopics() {
  const today = dayKey();
  return Object.entries(topicStats).filter(([, v]) => v.next && v.next <= today).map(([k]) => k);
}
function focusTopics() {
  return [...new Set([...dueTopics(), ...weakTopics()])].slice(0, 6);
}
function renderWeak() {
  const w = weakTopics();
  $("weakChips").innerHTML = w.length ? w.map((t) => `<span class="weak-chip">${esc(t)}</span>`).join("") : '<em class="muted">none yet ✦</em>';
  const d = dueTopics();
  $("dueChips").innerHTML = d.length ? d.map((t) => `<span class="due-chip">${esc(t)}</span>`).join("") : '<em class="muted">nothing ✦</em>';
}
function recordTopic(topic, verdict) {
  if (!topic) return;
  const before = weakTopics().includes(topic);
  const t = topicStats[topic] || { right: 0, wrong: 0, streak: 0 };
  if (verdict === "correct") { t.right++; t.streak = (t.streak || 0) + 1; }
  else if (verdict === "wrong") { t.wrong++; t.streak = 0; }
  // Remember when to bring this topic back: missed -> tomorrow, then 3, 7, 14 days as you keep getting it right
  const gap = verdict === "correct" ? [3, 7, 14, 30][Math.min(3, (t.streak || 1) - 1)] : 1;
  const nd = new Date(); nd.setDate(nd.getDate() + gap);
  t.last = dayKey();
  t.next = dayKey(nd);
  topicStats[topic] = t;
  store.set("lumi.topics", topicStats);
  const after = weakTopics().includes(topic);
  if (!before && after) {
    log(`New weak spot: ${topic}`);
    if (device) sendNote(`REVIEW: ${topic}`);
  }
  renderWeak();
}

async function buddyAction(action, message = "", extra = {}) {
  if (!health) { toast("Start the study server first (npm start)"); return; }
  const labels = { explain: "Explain my note", summarize: "Summarize", flashcards: "Make flashcards", weak: "Find my weak areas", plan: "Make a revision plan" };
  addMsg("me", esc(message || labels[action]));
  const t = typing();
  try {
    const r = await jsonPost("/api/buddy", {
      action, message, note: currentNote(), weakTopics: focusTopics(), ...extra,
      quizHistory: Object.entries(topicStats).map(([topic, v]) => ({ topic, ...v })),
    });
    t.remove();
    const m = addMsg("lumi", esc(r.reply) + metaTag(r));
    if (r.cards && r.cards.length) {
      const wrap = document.createElement("div");
      wrap.className = "cards";
      r.cards.forEach((c) => {
        const card = document.createElement("div");
        card.className = "flash";
        card.innerHTML = `<div class="flash-in"><div class="flash-face">${esc(c.front)}</div><div class="flash-face back">${esc(c.back)}</div></div>`;
        card.onclick = () => card.classList.toggle("flipped");
        wrap.appendChild(card);
      });
      chat.appendChild(wrap);
      const save = document.createElement("button");
      save.className = "btn small save-deck";
      save.textContent = `Save ${r.cards.length} cards to my deck`;
      save.onclick = () => { addToDeck(r.cards); save.disabled = true; save.textContent = "Saved to your deck ✓"; };
      chat.appendChild(save);
      chat.scrollTop = chat.scrollHeight;
    }
    if (r.error) m.insertAdjacentHTML("beforeend", `<span class="meta">${esc(r.error)}</span>`);
  } catch (err) {
    t.remove();
    addMsg("lumi", "I couldn't reach my brain just now. Your session keeps running. Try again in a moment ♡");
  }
}
document.querySelectorAll(".buddy-actions [data-action]").forEach((b) => (b.onclick = () => buddyAction(b.dataset.action)));

// ---------------- Quiz ----------------
const quiz = { active: false, idx: 0, total: 5, current: null, results: [], asked: [] };

async function startQuiz() {
  if (!health) { toast("Start the study server first (npm start)"); return; }
  if (!courses.length && !currentNote()) {
    addMsg("lumi", "Upload some notes to the Course library (or write a note) first, then I'll quiz you on them ✦");
    return;
  }
  Object.assign(quiz, { active: true, idx: 0, results: [], current: null });
  addMsg("me", "Quiz me (5 questions)");
  addMsg("lumi", "Let's go! Type your answer and press Enter ♡");
  nextQuestion();
}

async function nextQuestion() {
  quiz.idx++;
  const t = typing();
  try {
    const q = await jsonPost("/api/quiz/question", { asked: quiz.asked, weakTopics: focusTopics(), note: currentNote() });
    t.remove();
    quiz.current = q;
    quiz.asked.push(q.question);
    addMsg("lumi", `<span class="qhead">Question ${quiz.idx} of ${quiz.total} · ${esc(q.topic)}</span>${esc(q.question)}${q.practice ? '<span class="meta">Practice mode question</span>' : ""}`);
    $("chatInput").placeholder = "Type your answer…";
    $("chatInput").focus();
  } catch {
    t.remove();
    quiz.idx--;
    addMsg("lumi", "I couldn't make a question right now. Your progress is saved. Press Quiz me to try again.");
    quiz.active = false;
  }
}

// One answer: correct -> done. Wrong/partly on the first try -> feedback + hint + one more try.
async function answerQuestion(text) {
  const q = quiz.current;
  quiz.current = null;
  addMsg("me", esc(text));
  const tries = q.tries || 0;
  const giveUp = /^(skip|idk|i don'?t know|pass|no idea)$/i.test(text.trim());
  const t = typing();
  let g;
  if (giveUp) {
    g = { verdict: "wrong", feedback: "No problem, here's the answer so you can learn it.", hint: "", correctAnswer: q.answer, gradedBy: "" };
  } else {
    try {
      g = await jsonPost("/api/quiz/grade", { question: q.question, answer: q.answer, studentAnswer: text, topic: q.topic });
    } catch {
      g = { verdict: "partly", feedback: "I couldn't grade that right now.", hint: "", correctAnswer: q.answer, gradedBy: "none" };
    }
  }
  t.remove();
  const by = { "lumi-model": "Graded by Lumi's own model ✦", adaption: `Graded on Adaption${g.graderModel ? " (" + g.graderModel + ")" : ""} ✦`, gemini: "Graded by Gemini", basic: "Graded by the basic checker" }[g.gradedBy] || "";
  const unsure = g.confidence === "low" ? '<span class="meta">Lumi isn\'t fully sure about this one, so double-check it with your notes.</span>' : "";

  // First miss with a hint: second chance
  if (g.verdict !== "correct" && tries === 0 && g.hint && !giveUp) {
    const label = g.verdict === "partly" ? "≈ Almost" : "✗ Not quite";
    addMsg("lumi",
      `<span class="verdict">${label}</span> ${esc(g.feedback || "")}\n💡 Hint: ${esc(g.hint)}\nTry once more! (or type skip)` +
      (by ? `<span class="meta">${by}</span>` : "") + unsure, g.verdict);
    quiz.current = { ...q, tries: 1 };
    $("chatInput").placeholder = "Second try… (or type skip)";
    $("chatInput").focus();
    return;
  }

  // Final result for this question. Right on the 2nd try counts as "partly" in your stats (you needed a hint).
  const final = g.verdict === "correct" && tries > 0 ? "partly" : g.verdict;
  const label = g.verdict === "correct" ? (tries > 0 ? "✓ Got it with a hint!" : "✓ Correct!") : g.verdict === "partly" ? "≈ Almost" : "✗ Not quite";
  addMsg("lumi",
    `<span class="verdict">${label}</span> ${esc(g.feedback || "")}` +
    (g.verdict !== "correct" ? `\nAnswer: ${esc(g.correctAnswer || q.answer)}` : "") +
    (by ? `<span class="meta">${by}</span>` : "") + unsure, g.verdict === "correct" ? "correct" : g.verdict);
  $("chatInput").placeholder = "Type your answer…";
  quiz.results.push({ topic: q.topic, verdict: final });
  sess.quiz.push({ topic: q.topic, verdict: final });
  const ql = store.get("lumi.quizlog", []);
  ql.push({ d: dayKey(), v: final, t: q.topic });
  store.set("lumi.quizlog", ql.slice(-500));
  recordTopic(q.topic, final === "partly" && g.verdict === "correct" ? "partly" : g.verdict);

  if (quiz.idx < quiz.total) nextQuestion();
  else finishQuiz();
}

function finishQuiz() {
  quiz.active = false;
  $("chatInput").placeholder = "Ask about your notes…";
  const right = quiz.results.filter((r) => r.verdict === "correct").length;
  const pct = Math.round((right * 100) / quiz.total);
  const missed = [...new Set(quiz.results.filter((r) => r.verdict !== "correct").map((r) => r.topic))];
  const weak = weakTopics();
  let text = `Quiz done: ${right}/${quiz.total} correct (${pct}%)`;
  text += missed.length ? `\nTo review: ${missed.join(", ")}` : "\nNo misses. Amazing ✦";
  text += weak.length ? `\nNext: spend 15 minutes on ${weak[0]}, then quiz again.` : "\nNext: try a new chapter or a harder topic.";
  addMsg("lumi", esc(text));
  log(`Quiz: ${right}/${quiz.total} correct`);
  markStep("quiz");
}

$("quizBtn").onclick = () => startQuiz();
$("chatForm").onsubmit = (e) => {
  e.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text) return;
  $("chatInput").value = "";
  if (quiz.active && quiz.current) answerQuestion(text);
  else if (quiz.active) toast("One moment, the next question is coming ♡");
  else buddyAction("ask", text);
};

// =========================================================
// Session report
// =========================================================
async function makeReport(auto) {
  if (!status || (status.session < 60 && !auto)) {
    toast("Study for at least a minute first, then get your report ♡");
    return;
  }
  const body = {
    sessionSec: status.session, todaySec: status.today, pauses: sess.pauses,
    focusMin: status.focusMin, goalMin: Math.round(status.goal / 60),
    quiz: sess.quiz, weakTopics: focusTopics(),
    distractions: sess.distractions.map((d) => d.reason),
  };
  $("reportCard").hidden = false;
  $("reportText").textContent = "Writing your report…";
  $("reportNext").innerHTML = "";
  let r;
  try { r = await jsonPost("/api/report", body); }
  catch {
    const mins = Math.round(body.sessionSec / 60);
    r = { report: `You studied ${mins} minutes this session.`, nextFocusMin: body.focusMin, reason: "" };
  }
  $("reportText").textContent = r.report + (r.practice ? "\n\n(Practice mode report)" : "");
  if (r.nextFocusMin) {
    $("reportNext").innerHTML = `<span class="muted">${esc(r.reason || "")}</span>`;
    const b = document.createElement("button");
    b.className = "btn small";
    b.textContent = `Set next focus block to ${r.nextFocusMin} min`;
    b.onclick = () => setFocusLen(r.nextFocusMin);
    $("reportNext").prepend(b);
  }
  log("Session report ready");
  $("reportCard").scrollIntoView({ behavior: "smooth", block: "center" });
}

// =========================================================
// Hardcore Lock-in
// =========================================================
// Lumi's roasts: [OLED line (max 21 chars), page title, page line]
// They get worse with every escape you make today.
const ROASTS = [
  [ // 1st escape
    ["GET BACK HERE POTATO", "OI, MASHED POTATO!", "You absolute piece of mashed potato. GET BACK TO STUDYING."],
    ["BACK TO WORK, NUGGET", "HEY, NUGGET!", "What are you doing, you unemployed chicken nugget? BACK TO WORK."],
    ["OPEN THAT BOOK!", "OPEN. THAT. BOOK.", "You walking bag of flour. OPEN THAT BOOK."],
    ["READ IT YOURSELF!", "YOU ABSOLUTE DONUT", "The textbook isn't going to read itself."],
  ],
  [ // 2nd
    ["AGAIN?! SOGGY NUGGET", "AGAIN?!", "Again? You soggy chicken nugget, GET BACK TO WORK."],
    ["MOSQUITO FOCUS", "MOSQUITO MODE", "Your focus has the lifespan of a mosquito."],
    ["COMMITMENT ISSUES?", "WE NEED TO TALK", "We need to talk about your commitment issues."],
    ["SIT DOWN, BREADSTICK", "CONFUSED BREADSTICK", "Stop wandering around like a confused breadstick."],
  ],
  [ // 3rd
    ["YOU ABSOLUTE WALNUT", "YOU ABSOLUTE WALNUT.", "BACK. TO. YOUR. BOOK."],
    ["I'M A ROBOT. I WORK.", "I'M A TINY ROBOT.", "I'm a tiny desk robot and somehow I'm more productive than you."],
    ["NOODLE BRAIN!", "LITTLE NOODLE BRAIN", "Was studying too difficult for your little noodle brain?"],
    ["AM I FURNITURE?!", "YOU LEFT ME AGAIN?", "You abandoned me AGAIN? What am I, decorative furniture?"],
  ],
  [ // 4th
    ["DISCOUNT DUMPLING!", "STOP ESCAPING", "STOP ESCAPING, YOU DISCOUNT DUMPLING."],
    ["POTATOES DO BETTER", "EVEN POTATOES…", "I have seen potatoes with better academic performance."],
    ["TEXTBOOK: MISSING", "MISSING PERSON REPORT", "At this point, your textbook needs a missing-person report."],
    ["DEDICATION: FELL", "OUCH.", "Your dedication just fell down a flight of stairs."],
  ],
  [ // 5th
    ["I AM BEGGING YOU", "I AM BEGGING YOU", "YOU PIECE OF MASHED POTATO. Please. Just. Sit. Down."],
    ["MICROWAVE MARSHMALLOW", "SHOULD I TAKE THE EXAM?", "Should I just take the exam for you, you microwaved marshmallow?"],
    ["MOTIVATION: EXTINCT", "EXTINCT.", "Your motivation has officially been declared extinct."],
    ["WHY ONLY ME TRYING?", "I'M A TINY ROBOT!", "I'M A TINY ROBOT. WHY AM I THE ONLY ONE TRYING?"],
  ],
  [ // 6th and beyond
    ["THE POTATO RETURNS", "THE POTATO HAS RETURNED", "EVERYONE BACK TO WORK."],
    ["MORE EXITS THAN MALL", "SO MANY EXITS", "Your study session has more exits than a shopping mall."],
    ["TIMER > YOU", "THE TIMER WORKED HARDER", "The timer was working harder than you."],
    ["STUDY = SIDE QUEST?", "SIDE QUEST?!", "You treat studying like it's a side quest."],
    ["PUTTING UP POSTERS", "MISSING: YOUR FOCUS", "Your focus ran away. Should I put up missing posters?"],
    ["CAREER CHANGE?", "BREAK OR CAREER CHANGE?", "Was that a study break or a career change?"],
  ],
];
// Other moods: one list each, used for every escape
const MOODS = {
  sweet: [
    ["COME BACK, FRIEND <3", "COME BACK, FRIEND ♡", "I miss you already! Let's finish this together."],
    ["YOU'VE GOT THIS!", "YOU'VE GOT THIS!", "Little steps count. Come back and do one more page."],
    ["ALMOST THERE <3", "WE'RE ALMOST THERE", "Your future self will thank you. Back to it?"],
    ["I BELIEVE IN YOU", "I BELIEVE IN YOU", "Breaks are okay, but this one wasn't planned. Come back ♡"],
    ["ONE MORE PAGE?", "JUST ONE MORE PAGE?", "Let's do one more page, then we'll see how you feel."],
  ],
  strict: [
    ["SIT DOWN. NOW.", "SIT DOWN.", "This is a lock-in, not a suggestion. Return to your work."],
    ["EYES ON YOUR WORK", "EYES ON YOUR WORK", "Distractions are noted. Focus."],
    ["NO EXCUSES.", "NO EXCUSES.", "You chose this lock-in. Honour it."],
    ["THAT'S DETENTION.", "THAT'S DETENTION", "Another exit like that and I'm calling your future self."],
    ["BACK TO YOUR DESK", "BACK TO YOUR DESK", "The exam won't wait for you. Neither will I."],
  ],
};
let persona = store.get("lumi.persona", "savage");
function renderPersona() {
  document.querySelectorAll("#personaChips button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.p === persona)));
}
document.querySelectorAll("#personaChips button").forEach((b) => (b.onclick = () => {
  persona = b.dataset.p;
  store.set("lumi.persona", persona);
  renderPersona();
}));
renderPersona();

let lastRoast = "";
function pickRoast() {
  const esc = store.get("lumi.escapes", {});
  const k = dayKey();
  esc[k] = (esc[k] || 0) + 1;
  store.set("lumi.escapes", esc);
  const level = MOODS[persona] || ROASTS[Math.min(esc[k], ROASTS.length) - 1];
  let r;
  do { r = level[Math.floor(Math.random() * level.length)]; } while (level.length > 1 && r[0] === lastRoast);
  lastRoast = r[0];
  return { oled: r[0], title: r[1], line: r[2], count: esc[k] };
}
// Lock-in state: { minutes, needMs, doneMs, awayMs, escapes, away, reason, fsOK, startAt, events }
let lockState = store.get("lumi.lock", null);
if (lockState && lockState.needMs == null) lockState = null;   // old format from an earlier version
let lockMin = 25;
let lockTimer = null;
let lockFinishing = false;
let lockLastTick = 0;
let lockLastSave = 0;
let oledHome = null;

document.querySelectorAll("#lockChips button").forEach((b) => (b.onclick = () => {
  lockMin = Number(b.dataset.min);
  document.querySelectorAll("#lockChips button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  $("lockCustom").value = "";
}));
$("lockCustom").addEventListener("input", (e) => {
  const m = parseInt(e.target.value, 10);
  if (m > 0) {
    lockMin = Math.min(240, m);
    document.querySelectorAll("#lockChips button").forEach((x) => x.setAttribute("aria-pressed", "false"));
  }
});

async function startLock() {
  if (lockState) return;
  if (!device) toast("Tip: connect Lumi (or the demo) so getting up from your seat freezes the timer too");
  lockState = {
    minutes: lockMin, needMs: lockMin * 60000, doneMs: 0, awayMs: 0,
    escapes: 0, away: false, reason: "", fsOK: false, startAt: Date.now(), events: [],
  };
  saveLock(true);
  enterLockScreen();
  try { await document.documentElement.requestFullscreen(); lockState.fsOK = true; } catch { lockState.fsOK = false; }
  // Don't count an escape for things that were already true when you pressed start
  lockState.away = lockAwayReason() !== "";
  saveLock(true);
  if (device) send(`NOTE LOCKED IN ${lockMin}M`);
  view.note = `LOCKED IN ${lockMin}M`;
  log(`Hardcore lock-in started: ${lockMin} min of real study`);
}
$("lockStartBtn").onclick = startLock;

function saveLock(force) {
  const now = Date.now();
  if (!force && now - lockLastSave < 2000) return;
  lockLastSave = now;
  store.set("lumi.lock", lockState);
}

function enterLockScreen() {
  const o = $("oled");
  if (!oledHome) oledHome = o.parentElement;
  $("lockOledSlot").appendChild(o);
  $("lockScreen").hidden = false;
  document.body.style.overflow = "hidden";
  $("giveUpForm").hidden = true;
  $("giveUpLink").hidden = false;
  $("lockFsBtn").hidden = true;
  seatAwaySince = 0;
  lockLastTick = Date.now();
  clearInterval(lockTimer);
  lockTimer = setInterval(tickLock, 250);
  tickLock();
}

function leaveLockScreen() {
  clearInterval(lockTimer);
  if (oledHome) oledHome.prepend($("oled"));
  $("lockScreen").hidden = true;
  document.body.style.overflow = "";
}

// Seat check for the lock-in: uses Lumi's own near/away zone (your NEAR_CM / AWAY_CM).
// Away only after 2 s gone (no false alarms from leaning back), back the moment you're near again.
const SEAT_AWAY_MS = 2000;
let seatAwaySince = 0;
function seatAway() {
  if (!device || !status) return false;
  const near = status.near != null ? status.near === 1 : status.present === 1;
  if (near) { seatAwaySince = 0; return false; }
  if (!seatAwaySince) seatAwaySince = Date.now();
  return Date.now() - seatAwaySince >= SEAT_AWAY_MS;
}

// Why you're "away" right now ("" = studying properly). Leaving full screen roasts you but doesn't freeze.
function lockAwayReason() {
  if (document.hidden) return "You switched to another tab or app.";
  if (!document.hasFocus()) return "You clicked away from Lumi.";
  if (seatAway()) return "You got up from your seat.";
  return "";
}

let pageLeaving = false;   // a refresh/close counts once, when the page comes back
window.addEventListener("pagehide", () => { pageLeaving = true; if (lockState) saveLock(true); });

function tickLock() {
  if (!lockState || lockFinishing || pageLeaving) return;
  const now = Date.now();
  const dt = Math.min(2000, now - lockLastTick);
  lockLastTick = now;

  const reason = lockAwayReason();
  if (reason && !lockState.away) onEscape(reason);
  else if (!reason && lockState.away) onReturn();

  if (lockState.away) lockState.awayMs += dt;
  else lockState.doneMs += dt;
  saveLock(false);

  const left = lockState.needMs - lockState.doneMs;
  if (left <= 0) { finishLock(true); return; }

  $("lockTime").textContent = fmt(Math.ceil(left / 1000));
  if (device && now - (tickLock.lastSent || 0) >= 1000) {
    tickLock.lastSent = now;
    send(`LOCK ${Math.ceil(left / 1000)} ${lockState.away ? "F" : "R"}`);
  }
  $("lockScreen").classList.toggle("frozen", lockState.away);
  $("lockLabel").textContent = lockState.away ? "Frozen · come back to continue" : "Real study time left";
  $("lockStrikes").textContent = `Escapes: ${lockState.escapes} · Away: ${fmt(lockState.awayMs / 1000)}`;
  const next = tasks.find((t) => !t.done);
  $("lockTask").textContent = lockState.away ? (lockState.reason || "") : next ? `Now: ${next.text}` : "";
}

let lastEscapeAt = 0;
function onEscape(why) {
  lockState.away = true;
  lockState.reason = why;
  roastEscape(why, true);
}

// Count the slip and roast. frozen = the countdown stops until you're back.
function roastEscape(why, frozen) {
  const now = Date.now();
  // One slip = one escape (e.g. a tab switch fires several browser events, a reload briefly loses focus)
  if (now - lastEscapeAt < 1500) { saveLock(true); return; }
  lastEscapeAt = now;
  lockState.escapes++;
  lockState.events.push({ at: now, why });
  saveLock(true);

  const roast = pickRoast();
  if (device) send("ANGRY " + roast.oled);
  view.angryUntil = now + 4000;
  view.angryText = roast.oled;
  growl();
  sess.distractions.push({ reason: why, at: now, auto: true });
  logDistraction(/seat/i.test(why) ? "Got up" : /full screen/i.test(why) ? "Left full screen" : "Switched away");
  log(`Lock-in escape ${lockState.escapes}: ${why}${frozen ? " (timer frozen)" : ""}`);
  if (document.hidden) notify(`Lumi: ${roast.title}`, roast.line);
  showScold(roast.title, `${roast.line}\n\n${why} ` + (frozen
    ? "The countdown freezes while you're gone and starts again by itself the moment you're back."
    : "The countdown is still running. Go back to full screen."), frozen ? "Sorry, Lumi. I'm back" : "Back to full screen");
}

function onReturn() {
  lockState.away = false;
  lockState.reason = "";
  saveLock(true);
  log("Back in the lock-in, the countdown is running again");
  // You're back: close the roast by itself after a moment, so you can just keep studying
  setTimeout(() => { if (lockState && !lockState.away) $("scold").hidden = true; }, 1500);
}

function showScold(title, text, btn) {
  $("scoldTitle").textContent = title;
  $("scoldText").textContent = text;
  $("scoldBtn").textContent = btn;
  $("scold").querySelector(".scold-box").classList.toggle("happy", /DID IT/.test(title));
  $("scold").hidden = false;
}
$("scoldBtn").onclick = async () => {
  $("scold").hidden = true;
  if (lockState && lockState.fsOK && !document.fullscreenElement) {
    try { await document.documentElement.requestFullscreen(); } catch { /* ignore */ }
  }
};

function growl() {
  try {
    const ctx = growl.ctx || (growl.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(150, ctx.currentTime);
    o.frequency.linearRampToValueAtTime(85, ctx.currentTime + 0.55);
    g.gain.setValueAtTime(0.07, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.6);
  } catch { /* no audio */ }
}

function finishLock(ok, why = "") {
  if (!lockState) return;
  lockFinishing = true;
  const ls = lockState;
  const doneMin = Math.floor(ls.doneMs / 60000);
  const hist = store.get("lumi.lockins", []);
  hist.push({ d: dayKey(), min: ls.minutes, ok, escapes: ls.escapes, done: doneMin, awayMin: Math.round(ls.awayMs / 60000) });
  store.set("lumi.lockins", hist.slice(-200));
  lockState = null;
  store.set("lumi.lock", null);
  view.note = "";

  if (device) {
    send("LOCK OFF");
    if (ok) send("NOTE LOCK-IN DONE!");
    else { send("NOTE"); send("ANGRY YOU GAVE UP?!"); }
  }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  leaveLockScreen();

  if (ok) {
    excite("Lock-in done!", 3000);
    const away = ls.awayMs >= 1000 ? ` You were away ${fmt(ls.awayMs / 1000)} and escaped ${ls.escapes} time${ls.escapes === 1 ? "" : "s"}, but the frozen timer made you earn every minute.` : " Not a single escape. Legendary.";
    showScold("YOU DID IT ✦", `${ls.minutes} minute${ls.minutes === 1 ? "" : "s"} of real study, done.${away}`, "Yay!");
    notify("Lock-in complete ✦", `${ls.minutes} minute${ls.minutes === 1 ? "" : "s"} of real focus.`);
    log(`Lock-in complete: ${ls.minutes} min, ${ls.escapes} escape(s)`);
  } else {
    showScold("You gave up 💔", `${why ? why + "\n" : ""}You studied ${doneMin} of ${ls.minutes} minutes.\n\nEven your excuses are tired of you. Take a breath and try again, potato.`, "OK, I'll try again");
    log(`Lock-in given up after ${doneMin} of ${ls.minutes} min`);
  }
  renderLockHistory();
  renderWeek(true);
  setTimeout(() => { lockFinishing = false; }, 1500);
}

function renderLockHistory() {
  const hist = store.get("lumi.lockins", []);
  $("lockStats").textContent = `${hist.filter((h) => h.ok).length} done`;
  $("lockHistory").innerHTML = hist.slice(-4).reverse().map((h) => {
    const esc = h.escapes ?? h.strikes ?? 0;
    return h.ok
      ? `<li><b class="ok">✓</b> ${h.min} min locked in · ${esc} escape${esc === 1 ? "" : "s"} · ${h.d}</li>`
      : `<li><b class="fail">✗</b> gave up after ${h.done} of ${h.min} min · ${h.d}</li>`;
  }).join("");
}

// Catch escapes the moment they happen (the 250 ms tick also checks)
document.addEventListener("visibilitychange", () => { if (lockState) tickLock(); });
window.addEventListener("blur", () => { if (lockState) setTimeout(tickLock, 300); });
window.addEventListener("focus", () => { if (lockState) tickLock(); });
document.addEventListener("fullscreenchange", () => {
  if (!lockState || lockFinishing || pageLeaving) return;
  const out = lockState.fsOK && !document.fullscreenElement;
  $("lockFsBtn").hidden = !out;
  if (out && !document.hidden) roastEscape("You left full screen.", false);
  tickLock();
});
$("lockFsBtn").onclick = async () => {
  try { await document.documentElement.requestFullscreen(); lockState && (lockState.fsOK = true); } catch { /* ignore */ }
  $("lockFsBtn").hidden = true;
};
window.addEventListener("beforeunload", (e) => {
  if (lockState) { saveLock(true); e.preventDefault(); e.returnValue = ""; }
});

// Give up (on purpose, by typing it). Quotes, small letters and extra spaces are fine.
$("giveUpLink").onclick = () => { $("giveUpForm").hidden = false; $("giveUpLink").hidden = true; $("giveUpInput").focus(); };
$("giveUpForm").onsubmit = (e) => {
  e.preventDefault();
  const typed = $("giveUpInput").value.toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim();
  if (typed === "I GIVE UP") {
    $("giveUpInput").value = "";
    finishLock(false, "You typed I GIVE UP.");
  } else {
    toast("To quit, type: I GIVE UP");
  }
};
$("lockTaskForm").onsubmit = (e) => {
  e.preventDefault();
  const text = $("lockTaskInput").value.trim();
  if (!text) return;
  tasks.push({ id: Date.now(), text, done: false });
  saveTasks();
  $("lockTaskInput").value = "";
  toast("Task saved. Back to work ♡");
};

// Session recovery: a refresh or closed tab doesn't end the lock-in. It just froze the timer.
function resumeLockIfNeeded() {
  if (!lockState) return;
  lockState.away = false;
  enterLockScreen();
  $("lockFsBtn").hidden = !lockState.fsOK;
  onEscape("You refreshed or closed the page.");
}

// =========================================================
// Distraction tracker
// =========================================================
function logDistraction(reason) {
  const dl = store.get("lumi.distract", []);
  dl.push({ d: dayKey(), r: reason });
  store.set("lumi.distract", dl.slice(-500));
}
function openPicker() { $("distractPicker").hidden = false; }
$("distractBtn").onclick = openPicker;
$("lockDistractBtn").onclick = openPicker;
$("distractCancel").onclick = () => { $("distractPicker").hidden = true; };
document.querySelectorAll("#distractChips button").forEach((b) => (b.onclick = () => {
  const r = b.dataset.r;
  sess.distractions.push({ reason: r, at: Date.now(), auto: false });
  logDistraction(r);
  log(`Distraction noted: ${r}`);
  $("distractPicker").hidden = true;
  toast("Noted, thanks for being honest. Back to it ♡");
  renderWeek(true);
}));

// =========================================================
// Deadlines & exam countdown
// =========================================================
let deadlines = store.get("lumi.deadlines", []);
function daysUntil(dateStr) {
  const t = new Date(dateStr + "T00:00:00");
  const n = new Date();
  n.setHours(0, 0, 0, 0);
  return Math.round((t - n) / 86400000);
}
function daysLabel(d) {
  if (d < 0) return ["Overdue", "now"];
  if (d === 0) return ["Today", "now"];
  if (d === 1) return ["Tomorrow", "soon"];
  return [`in ${d} days`, d <= 3 ? "soon" : ""];
}
function renderDeadlines() {
  deadlines.sort((a, b) => a.date.localeCompare(b.date));
  store.set("lumi.deadlines", deadlines);
  const ul = $("dlList");
  ul.innerHTML = "";
  if (!deadlines.length) { ul.innerHTML = '<li class="muted">Nothing due. Add an assignment or exam ✦</li>'; return; }
  deadlines.forEach((item) => {
    const d = daysUntil(item.date);
    const [label, cls] = daysLabel(d);
    const li = document.createElement("li");
    li.innerHTML = `<span>${item.type === "exam" ? "🎓" : "📝"}</span><span class="dl-title">${esc(item.title)}<br><small>${esc(item.date)}</small></span>
      <span class="days ${cls}">${label}</span>${item.type === "exam" && d >= 0 ? '<button class="link plan">Revision plan</button>' : ""}<button class="x" title="Remove">×</button>`;
    li.querySelector(".x").onclick = () => { deadlines = deadlines.filter((x) => x !== item); renderDeadlines(); };
    const plan = li.querySelector(".plan");
    if (plan) plan.onclick = () => {
      document.querySelector(".buddy").scrollIntoView({ behavior: "smooth" });
      buddyAction("plan", `Make a revision plan for my ${item.title} exam in ${Math.max(1, d)} day${d === 1 ? "" : "s"}.`, { days: Math.max(1, d), title: item.title });
    };
    ul.appendChild(li);
  });
}
$("dlForm").onsubmit = (e) => {
  e.preventDefault();
  const title = $("dlTitle").value.trim();
  const date = $("dlDate").value;
  if (!title || !date) return;
  deadlines.push({ id: Date.now(), title, type: $("dlType").value, date });
  $("dlTitle").value = "";
  renderDeadlines();
  log(`Added ${$("dlType").value}: ${title} (${date})`);
  checkDeadlines();
};
$("dlDate").value = dayKey(new Date(Date.now() + 7 * 86400000));

// Remind once a day about anything due today or tomorrow (page + Lumi's screen)
function checkDeadlines() {
  const seen = store.get("lumi.dlSeen", {});
  const today = dayKey();
  deadlines.forEach((item) => {
    const d = daysUntil(item.date);
    if (d < 0 || d > 1) return;
    const k = item.id + ":" + today;
    if (!seen[k]) {
      seen[k] = 1;
      notify(d === 0 ? "Due today 📌" : "Due tomorrow 📌", item.title);
      log(`Reminder: ${item.title} is due ${d === 0 ? "today" : "tomorrow"}`);
    }
    if (device && !seen[k + ":lumi"]) {
      seen[k + ":lumi"] = 1;
      sendNote(`${d === 0 ? "DUE TODAY" : "DUE TMRW"}: ${item.title}`);
    }
  });
  store.set("lumi.dlSeen", seen);
}
setInterval(checkDeadlines, 60000);

// =========================================================
// Water & eye-rest reminders (only count real study time)
// =========================================================
const wellPrefs = store.get("lumi.well", { water: true, eye: true });
$("waterToggle").checked = wellPrefs.water;
$("eyeToggle").checked = wellPrefs.eye;
["waterToggle", "eyeToggle"].forEach((id) => $(id).addEventListener("change", () => {
  store.set("lumi.well", { water: $("waterToggle").checked, eye: $("eyeToggle").checked });
}));
const well = { water: 0, eye: 0, last: 0 };
function wellnessTick(s) {
  const now = Date.now();
  const dt = well.last ? Math.min(5, (now - well.last) / 1000) : 0;
  well.last = now;
  if (s.state !== "studying") return;
  const k = demo ? 20 : 1;   // the demo Lumi runs 20x faster
  well.water += dt * k;
  well.eye += dt * k;
  if ($("waterToggle").checked && well.water >= 45 * 60) {
    well.water = 0;
    reminder("DRINK WATER", "💧 Water time", "Take a few sips and keep going.");
  }
  if ($("eyeToggle").checked && well.eye >= 20 * 60) {
    well.eye = 0;
    reminder("LOOK AWAY 20 SEC", "👀 Rest your eyes", "Look at something far away for 20 seconds.");
  }
}
function reminder(note, title, body) {
  if (device) sendNote(note);
  notify(title, body);
}

// =========================================================
// Flashcards with spaced repetition (Leitner boxes)
// =========================================================
let deck = store.get("lumi.deck", []);
const BOX_DAYS = [0, 1, 2, 4, 7, 14, 30];
function saveDeck() { store.set("lumi.deck", deck); renderDeck(); }
function dueCards() {
  const t = dayKey();
  return deck.filter((c) => c.due <= t);
}
function addToDeck(cards) {
  let added = 0;
  cards.forEach((c) => {
    if (deck.some((x) => x.front === c.front)) return;
    deck.push({ id: Date.now() + Math.random(), front: c.front, back: c.back, box: 0, due: dayKey() });
    added++;
  });
  saveDeck();
  toast(`${added} card${added === 1 ? "" : "s"} added to your deck ✦`);
}
function renderDeck() {
  const due = dueCards().length;
  $("deckBadge").textContent = `${deck.length} cards · ${due} due`;
  $("reviewBtn").textContent = due ? `Review due cards (${due})` : "Nothing due today ✦";
  $("reviewBtn").disabled = !due;
}
const rv = { queue: [], cur: null, done: 0 };
function startReview() {
  rv.queue = dueCards().sort(() => Math.random() - 0.5);
  rv.done = 0;
  $("reviewBtn").hidden = true;
  showReviewCard();
}
function showReviewCard() {
  const box = $("reviewBox");
  rv.cur = rv.queue.shift();
  if (!rv.cur) {
    box.innerHTML = `<p class="muted">All done for today ✦ You reviewed ${rv.done} card${rv.done === 1 ? "" : "s"}.</p>`;
    $("reviewBtn").hidden = false;
    renderDeck();
    if (rv.done) log(`Reviewed ${rv.done} flashcards`);
    return;
  }
  box.innerHTML = `<div class="review-card">${esc(rv.cur.front)}</div><div class="review-btns"><button class="btn small" id="rvShow">Show answer</button></div>`;
  $("rvShow").onclick = () => {
    box.innerHTML = `<div class="review-card">${esc(rv.cur.front)}<div class="ans">${esc(rv.cur.back)}</div></div>
      <div class="review-btns"><button class="btn small danger" data-g="again">Again</button><button class="btn small ghost" data-g="good">Good</button><button class="btn small" data-g="easy">Easy</button></div>`;
    box.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => gradeCard(b.dataset.g)));
  };
}
function gradeCard(g) {
  const c = rv.cur;
  if (g === "again") { c.box = 0; rv.queue.push(c); }
  else c.box = Math.min(BOX_DAYS.length - 1, c.box + (g === "easy" ? 2 : 1));
  const d = new Date();
  d.setDate(d.getDate() + BOX_DAYS[c.box]);
  c.due = dayKey(d);
  if (g !== "again") rv.done++;
  saveDeck();
  showReviewCard();
}
$("reviewBtn").onclick = startReview;

// =========================================================
// Daily reflection
// =========================================================
function loadReflection() {
  const r = store.get("lumi.reflect", {})[dayKey()] || {};
  $("rLearn").value = r.learn || "";
  $("rHard").value = r.hard || "";
  $("rBetter").value = r.better || "";
  $("reflectSaved").textContent = r.learn || r.hard || r.better ? "Saved ✓" : "";
  renderReflectHist();
}
$("reflectForm").onsubmit = (e) => {
  e.preventDefault();
  const all = store.get("lumi.reflect", {});
  all[dayKey()] = { learn: $("rLearn").value.trim(), hard: $("rHard").value.trim(), better: $("rBetter").value.trim() };
  store.set("lumi.reflect", all);
  $("reflectSaved").textContent = "Saved ✓";
  log("Saved today's reflection");
  renderReflectHist();
};
function renderReflectHist() {
  const all = store.get("lumi.reflect", {});
  const keys = Object.keys(all).sort().reverse().slice(0, 10);
  $("reflectHist").innerHTML = keys.length
    ? keys.map((k) => `<li><b>${esc(k)}</b>\nLearned: ${esc(all[k].learn || "-")}\nDifficult: ${esc(all[k].hard || "-")}\nTomorrow: ${esc(all[k].better || "-")}</li>`).join("")
    : '<li class="muted">No reflections yet.</li>';
}
$("reflectHistBtn").onclick = () => { $("reflectHist").hidden = !$("reflectHist").hidden; };
function promptReflection() {
  document.getElementById("reflectForm").scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => $("rLearn").focus(), 600);
}

// =========================================================
// Weekly report + study calendar
// =========================================================
function shortMin(sec) {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? `${m}m` : `${(m / 60).toFixed(1)}h`;
}
function renderWeek(force) {
  const now = Date.now();
  if (!force && now - (renderWeek.last || 0) < 5000) return;
  renderWeek.last = now;

  const days = store.get("lumi.days", {});
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    week.push({ k: dayKey(d), dow: dows[d.getDay()], sec: days[dayKey(d)] || 0, today: i === 0 });
  }
  const max = Math.max(1800, ...week.map((w) => w.sec));
  $("weekBars").innerHTML = week.map((w) =>
    `<div class="bar${w.today ? " today" : ""}" title="${w.k}"><b>${shortMin(w.sec)}</b><i style="height:${Math.round((w.sec / max) * 100)}%"></i><span>${w.dow}</span></div>`).join("");

  const thisWeek = week.reduce((a, w) => a + w.sec, 0);
  let lastWeek = 0;
  for (let i = 7; i < 14; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    lastWeek += days[dayKey(d)] || 0;
  }
  const keys = new Set(week.map((w) => w.k));
  $("weekCompare").textContent = lastWeek
    ? `${thisWeek >= lastWeek ? "↑" : "↓"} ${Math.abs(Math.round(((thisWeek - lastWeek) * 100) / lastWeek))}% vs last week`
    : "First week with Lumi ✦";

  const ql = store.get("lumi.quizlog", []).filter((q) => keys.has(q.d));
  const acc = ql.length ? Math.round((ql.filter((q) => q.v === "correct").length * 100) / ql.length) + "%" : "–";
  const locks = store.get("lumi.lockins", []).filter((l) => keys.has(l.d) && l.ok).length;
  const dist = store.get("lumi.distract", []).filter((x) => keys.has(x.d));
  const counts = {};
  dist.forEach((x) => (counts[x.r] = (counts[x.r] || 0) + 1));
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  $("weekStats").innerHTML = `
    <div class="stat"><span>Studied this week</span><b>${shortMin(thisWeek)}</b></div>
    <div class="stat"><span>Quiz accuracy</span><b>${acc}</b></div>
    <div class="stat"><span>Lock-ins done</span><b>${locks}</b></div>
    <div class="stat"><span>Top distraction</span><b>${top ? esc(top[0]) : "–"}</b></div>`;

  // Calendar: last 5 weeks, Monday first
  const cal = $("calendar");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - ((today.getDay() + 6) % 7) - 28);
  let html = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="dow">${d[0]}</div>`).join("");
  for (let i = 0; i < 35; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    if (d > today) { html += '<div class="day" style="opacity:.25"></div>'; continue; }
    const m = (days[dayKey(d)] || 0) / 60;
    const lvl = m <= 0 ? "" : m < 30 ? "l1" : m < 90 ? "l2" : "l3";
    const isToday = d.getTime() === today.getTime();
    html += `<div class="day ${lvl}${isToday ? " today" : ""}" title="${dayKey(d)}: ${Math.round(m)} min">${d.getDate()}</div>`;
  }
  cal.innerHTML = html;
}

// =========================================================
// Start
// =========================================================
setTheme(store.get("lumi.theme", "lumi"));
if (store.get("lumi.qsHidden", false)) $("quickstart").hidden = true;
renderQuickStart();
renderTasks();
renderNotes();
renderWeak();
render();
addMsg("lumi", "Hi, I'm Lumi ✦ Upload your notes, then ask me anything or press Quiz me.");
if (!("serial" in navigator)) {
  $("connectBtn").disabled = true;
  $("connectBtn").title = "Web Serial needs Chrome or Edge on a computer";
}
renderLockHistory();
renderDeadlines();
checkDeadlines();
renderDeck();
loadReflection();
renderWeek(true);
resumeLockIfNeeded();
loadHealth().then(loadCourses);
