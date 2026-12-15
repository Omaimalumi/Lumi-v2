# Lumi V2 ✦ the mini desk robot that studies with you

Lumi is a mini robot that sits on your table: a study buddy that watches for you with an ultrasonic sensor. Sit down and it starts
timing by itself. Get up and it pauses (time away never counts) and makes a sad face until you
come back. An AI study buddy quizzes you on your own notes, finds your weak spots and sends them
to Lumi's screen.

> Built for **LaunchHacks V**. This is a rebuilt version of my earlier Lumi idea.

## What's in Lumi V2

**The robot**

- **Knows when you're really there:** median of 7 sensor readings, near/away hysteresis and glitch filtering, read through an interrupt so nothing blocks
- **Accurate timer** on `millis()`, never `delay()`
- **Boxy eyes** that roam when nobody is there, look at you when you come close, slide away for a big timer, and turn **sad** when you leave
- **Welcome-back card** with today's total
- **Stretch break** after each focus block, and Lumi checks that you really got up (nudges you if you didn't)
- **Daily goal** with heart eyes and a tune, **records** saved through power loss

**Hardcore Lock-in**

- Full screen until you've really studied the full time
- Switching tabs, clicking away or getting up **freezes the countdown** while Lumi **roasts you**: angry eyes, a growl, and roasts that get worse with every escape
- It starts again by itself when you're back. Refreshing doesn't escape it, and the only way out early is typing **I GIVE UP**

**AI study buddy**

- Upload your notes (PDF, Word, slides or text) and Lumi **quizzes you on them**
- Answers are graded on meaning, not keywords. A partly right answer gets **a hint and a second try**, not the answer
- **Lumi remembers weak topics across days** and brings them back in later quizzes
- Explain, summarize, flashcards and "find my weak areas", all from your own notes

**Study tools**

- **Deadlines & exam countdown** with an AI revision plan, reminders on Lumi's screen the day before
- **Spaced-repetition flashcards**: save AI flashcards to a deck, review them right before you'd forget
- **Distraction tracker**, **water & eye-rest reminders**, **daily reflection**, **weekly report** and **study calendar**
- **Demo mode** and **practice mode**, so it works even without the hardware or an AI key

## Training Lumi's grader on Adaption

I designed a 1,700-row grading dataset on Adaption (questions, reference answers and student answers marked correct, partly or wrong, with a hint for each), rated **Grade B, quality 7.4**. I fine-tuned **Gemma 3 4B** on it with AutoScientist (LoRA, 4 epochs). The trained model beat the base model **71 to 29** in Adaption's win-rate test.

The trained model isn't hosted for live use yet, so in the app grading runs on **Adaption's hosted Gemma 4**, guided by examples from my dataset. Tested against my dataset (`npm run eval-grader -- dataset.csv 26`), two runs of 26 answers each gave **77–92% exact match** and **96–100% within one step**.

## Run it

Needs Node.js 20.12+ and Chrome or Edge.

```bash
npm install
cp .env.example .env    # Windows: copy .env.example .env
npm start
```

Open **http://localhost:8787**.

- **Adaption:** put your key in `ADAPTION_API_KEY` in `.env`. The study buddy and the quiz grader then run on Adaption.
- **No AI key at all?** Practice mode gives clearly labelled pretend answers.
- **No Lumi hardware?** Press **Try demo**: a pretend Lumi running 20× faster. Press **Sit down** or the **S** key.

## The hardware

`arduino/lumi/lumi.ino` on an Arduino Uno R3. Libraries: Adafruit SSD1306, Adafruit GFX.

| Part | Connection |
|---|---|
| HC-SR04 | TRIG → D9, ECHO → D10, VCC → 5V, GND → GND |
| OLED 128×64 SSD1306 (0x3C) | SDA → A4, SCL → A5, VCC → 5V, GND → GND |
| Buzzer | + → D8, − → GND |
| Button (new day) | D2 → GND |

Close the Arduino Serial Monitor before pressing **Connect Lumi** in the page.

## USB protocol (115200 baud, one line each)

**Lumi → page:** `{"t":"status", "state", "present", "dist", "session", "today", "goal", "goalPct", "sessions", "total", "best", "work", "breakDue", "muted", "clock", "focusMin", "breakMin", "near"}`,
events like `{"t":"event","e":"break"}`, and acks `{"t":"ack","cmd":"GOAL"}`.

**Page → Lumi:** `GOAL <min>` · `FOCUS <min>` · `BREAKLEN <min>` · `TIME HH:MM:SS` · `NOTE <text>` · `ANGRY <text>` · `LOCK <seconds> R|F` · `LOCK OFF` · `RESET` · `MUTE` · `UNMUTE` · `BEEP` · `BREAK` · `STATUS`

## How the AI is used

| Feature | Endpoint | What happens |
|---|---|---|
| Study buddy | `POST /api/buddy` | Answers, explains, summarizes, makes flashcards and finds weak areas from your own notes |
| Quiz question | `POST /api/quiz/question` | Writes one question `{topic, question, answer}` from your notes, aiming at weak topics |
| Quiz grading | `POST /api/quiz/grade` | Adaption (Gemma 4, guided by Lumi's dataset) → basic checker |
| Session report | `POST /api/report` | A short report plus the next focus block length, one click sends it to Lumi |

An AI problem never stops a study session: every AI feature has a simple fallback.

## Themes

Lavender Dream (default), Cyberpunk, Cozy Study, Forest Focus, Ocean Breeze, Kawaii, Midnight, Starry night,
Leopard and Cat. Themes only change the look, never the features. **Lumi's mood** sets how Lumi roasts you in a
lock-in: Savage (food insults that get worse with every escape), Sweet or Strict teacher.

## How it was built

I designed Lumi, its behaviour and the study experience, built the hardware, and used AI coding
assistants (Claude) to help write the code during the hackathon.
