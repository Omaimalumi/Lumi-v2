# Lumi V2 ✦ the mini desk robot that studies with you

Lumi is a mini robot that sits on your table: a study buddy that watches for you with an ultrasonic sensor. Sit down and it starts
timing by itself. Get up and it pauses (time away never counts) and makes a sad face until you
come back. An AI study buddy quizzes you on your own notes, finds your weak spots and sends them
to Lumi's screen.

> Built for **LaunchHacks V**. This is a rebuilt version of my earlier Lumi project: new repo,
> new code, same idea.

## What's new in V2

- **Smarter presence:** median of 5 readings, near/away hysteresis, glitch filtering, non-blocking sensor (interrupt)
- **Accurate timer** on `millis()`, never `delay()`
- **Boxy eyes** that roam when nobody is there, look at you when you come close, slide away for a big timer, and turn **sad** when you leave
- **Welcome-back card** with today's total, **midnight summary** with the day's total
- **Stretch break** after each focus block, and Lumi checks that you really got up (nudges you if you didn't)
- **Wave for stats:** quick hand wave shows today, sessions, best session, goal
- **Daily goal** with heart eyes and a tune, **records** saved through power loss
- **Two-way USB** (JSON status + commands), **demo mode** and **practice mode** so the demo never fails
- **Lumi's own quiz grader**, trained on Adaption, with Gemini and a basic checker as fallbacks
- **Hardcore Lock-in:** full screen until you've really studied the full time. Switching tabs, clicking away or getting up **freezes the countdown** while Lumi **roasts you** (angry eyes, growl, roasts that get worse with every escape). It starts again by itself when you're back. Refreshing doesn't escape it, and the only way out early is typing I GIVE UP.
- **Deadlines & exam countdown** with an AI revision plan, reminders on Lumi's screen the day before
- **Spaced-repetition flashcards** (save AI flashcards to a deck, review them right before you'd forget)
- **Lumi remembers weak topics across days** and brings them back in later quizzes
- **Distraction tracker**, **water & eye-rest reminders**, **daily reflection**, **weekly report** and **study calendar**

## Run it

Needs Node.js 20.12+ and Chrome or Edge.

```bash
npm install
cp .env.example .env    # Windows: copy .env.example .env
npm start
```

Open **http://localhost:8787**.

- **No Gemini key?** Leave `AI_API_KEY` empty: practice mode gives clearly labelled pretend answers.
- **No Lumi hardware?** Press **Try demo**: a pretend Lumi running 20× faster. Press **Sit down** or the **S** key.
- **Lumi's own grader:** put the endpoint of your Adaption-trained model in `GRADER_*` in `.env`.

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

**Lumi → page:** `{"t":"status", "state", "present", "dist", "session", "today", "goal", "goalPct", "sessions", "total", "best", "work", "breakDue", "muted", "clock", "focusMin", "breakMin", "near", "ram"}`,
events like `{"t":"event","e":"break"}`, and acks `{"t":"ack","cmd":"GOAL"}`.

**Page → Lumi:** `GOAL <min>` · `FOCUS <min>` · `BREAKLEN <min>` · `TIME HH:MM:SS` · `NOTE <text>` · `ANGRY <text>` · `LOCK <seconds> R|F` · `LOCK OFF` · `RESET` · `MUTE` · `UNMUTE` · `BEEP` · `BREAK` · `STATUS`

## How the AI is used

| Feature | Endpoint | What happens |
|---|---|---|
| Study buddy | `POST /api/buddy` | Answers, explains, summarizes, makes flashcards and finds weak areas from your own notes |
| Quiz question | `POST /api/quiz/question` | Gemini writes one question `{topic, question, answer}`, aiming at weak topics |
| Quiz grading | `POST /api/quiz/grade` | Lumi's own model (Adaption) → Gemini → basic checker |
| Session report | `POST /api/report` | A short report plus the next focus block length, one click sends it to Lumi |

An AI problem never stops a study session: every AI feature has a simple fallback.

## Themes

Lavender Dream (default), Cyberpunk, Cozy Study, Forest Focus, Ocean Breeze, Kawaii, Midnight, Starry night,
Leopard and Cat. Themes only change the look, never the features. **Lumi's mood** sets how Lumi roasts you in a
lock-in: Savage (food insults that get worse with every escape), Sweet or Strict teacher.

## How it was built

I designed Lumi, its behaviour and the study experience, built the hardware, and used AI coding
assistants (Claude) to help write the code during the hackathon.

## License

MIT
