# ✦ Lumi V2 — Your AI-Powered Desk Study Companion
 
**A little desk robot that notices when you sit down, keeps you accountable, and helps you actually learn.**
 
Lumi isn't just another Pomodoro timer. It's a physical AI-powered study companion that combines presence detection, intelligent study tracking, distraction prevention, personalized AI tutoring, and a little personality to make studying more engaging.
 
Sit down at your desk, and Lumi starts your study session automatically. Walk away, and it pauses your timer, reacts to your absence, and waits for you to return.
 
Upload your notes, and Lumi becomes your personal AI tutor — generating quizzes, evaluating answers based on meaning, identifying weak topics, and helping you improve over time.
 
And if you try to escape a Lock-In session? Well, Lumi has something to say about that.
 
**Built for LaunchHacks V.** This is a rebuilt version of my earlier Lumi idea.
 
---
 
## ✨ What makes Lumi different?
 
Most productivity applications count how long you study.
 
Lumi pays attention to whether you're actually there, helps you stay focused, and makes your study time more productive.
 
- **A physical study companion:** A mini desk robot with animated eyes, an OLED display, and personality.
- **Automatic study tracking:** Detects when you sit down and starts timing without requiring you to press a button.
- **Intelligent Lock-In:** A dedicated full-screen study environment that detects attempts to leave and pauses your countdown.
- **AI-powered learning:** Quizzes you on your own notes and evaluates answers based on their actual meaning.
- **Personalized revision:** Remembers weak topics and brings them back in future quizzes.
- **A little attitude:** Lumi reacts to your behaviour, celebrates achievements, and roasts you when you abandon your study session.
 
---
 
# 🤖 1. Meet Lumi — The Physical Desk Companion
 
Lumi is built around an Arduino Uno R3, an ultrasonic presence sensor, a 128×64 OLED display, and a buzzer.
 
### Automatic presence detection
 
No need to start or stop a timer manually.
 
- Sit at your desk, and Lumi detects your presence.
- Your focus timer starts automatically.
- Walk away, and the timer pauses.
- Return, and your session resumes.
- Time spent away never counts toward your focused study time.
 
Lumi uses a median of seven sensor readings, near/away hysteresis, and glitch filtering to make presence detection more reliable.
 
### Expressive animated personality
 
Lumi isn't just a screen displaying numbers.
 
Its OLED display features animated expressions:
 
- Wandering eyes when nobody is around.
- Eyes that look toward you when you approach.
- Eyes that slide aside to make room for the timer.
- Sad expressions when you leave.
- Angry expressions during Lock-In interruptions.
- A welcome-back card showing your daily study total.
 
### Daily goals and achievements
 
Set a daily study target and let Lumi help you reach it.
 
- Tracks your daily focused study time.
- Displays progress toward your goal.
- Celebrates goal completion with heart eyes and a tune.
- Preserves recorded progress through power loss.
- Displays your accumulated study statistics.
 
### Intelligent break reminders
 
Lumi encourages healthy study habits.
 
- Schedules stretch breaks after focus blocks.
- Checks whether you've actually stood up.
- Nudges you if you haven't taken your break.
- Resumes studying when you're ready.
 
---
 
# 🔒 2. Hardcore Lock-In Mode
 
**One task. One screen. No distractions.**
 
Lock-In is Lumi's dedicated focus environment, designed to keep you committed to the study session you started.
 
When activated, Lumi takes over the screen with a full-screen study interface.
 
### How it works
 
1. Choose your study task and focus duration.
2. Activate Lock-In.
3. Lumi enters its dedicated full-screen environment.
4. Switching tabs, clicking away, or getting up triggers a distraction response.
5. The countdown freezes until you return.
6. Refreshing the page doesn't let you escape the session.
7. The session resumes automatically when you're back.
 
### Lumi's consequences
 
Lumi doesn't silently let you abandon your goals.
 
When you attempt to escape:
 
- The countdown freezes.
- Lumi displays angry eyes.
- A growl plays.
- Lumi delivers a random roast.
- Roasts become increasingly savage with every escape.
 
The only way to end a locked session early is to deliberately type:
 
`I GIVE UP`
 
### Choose your Lumi personality
 
- **Savage:** Food-based insults, increasingly ridiculous and increasingly personal.
- **Sweet:** Encouraging messages and gentle reminders.
- **Strict Teacher:** Direct, serious accountability.
 
The idea is simple: Lumi should make it harder to abandon the session than to finish it.
 
---
 
# 🧠 3. AI Study Buddy — Learn From Your Own Notes
 
Lumi turns your study material into an interactive learning experience.
 
Upload your own notes and let Lumi help you understand, revise, and remember them.
 
### Supported study materials
 
- PDF documents
- Word documents
- PowerPoint presentations
- Plain text
 
### Ask Lumi
 
Use your uploaded material to:
 
- Ask questions about difficult concepts.
- Get explanations in simpler language.
- Generate summaries of lengthy material.
- Create revision flashcards.
- Identify weak areas in your understanding.
 
### Intelligent AI quizzes
 
Lumi generates questions directly from your study material.
 
It also considers previously identified weak topics when choosing what to quiz you on.
 
### Meaning-based answer grading
 
Lumi evaluates what you mean, not simply whether you used the exact textbook keywords.
 
Its grading system recognizes:
 
- Correct answers.
- Partially correct answers.
- Incorrect answers.
- Alternative wording with the same meaning.
- Minor spelling mistakes.
- Missing concepts and incomplete explanations.
 
A partially correct answer receives a hint and another opportunity to answer rather than immediately revealing the solution.
 
### Learning that remembers
 
Lumi tracks weak topics across multiple days.
 
Instead of repeatedly testing what you already know, it brings back concepts you struggled with and gives you opportunities to improve.
 
The goal isn't simply to complete quizzes. It's to understand the material.
 
---
 
# 📚 4. Built-in Study & Productivity Tools
 
Lumi brings several useful study tools together in one place.
 
### Deadlines and exam countdown
 
- Add upcoming assignments and exams.
- Track remaining days.
- Generate AI-powered revision plans.
- Receive reminders on Lumi's physical screen the day before an important deadline.
 
### Spaced-repetition flashcards
 
Lumi can generate flashcards from your study material.
 
- Save generated cards into decks.
- Review saved flashcards.
- Schedule revision using spaced repetition.
- Revisit information at appropriate intervals to reinforce retention.
 
### Distraction tracker
 
Keep track of interruptions during study sessions and become more aware of what affects your concentration.
 
### Healthy study reminders
 
Lumi includes:
- Water reminders.
- Eye-rest reminders.
- Stretch-break reminders.
 
### Daily reflection
 
Reflect on your study progress and what you learned during the day.
 
### Weekly reports
 
Review your productivity and study performance with weekly reports.
 
### Study calendar
 
See your study activity and track your consistency over time.
 
### Everything else in the web app
 
- **Live mirror** of Lumi's screen and a focus timer ring with the next stretch break
- **Quick start** checklist: connect Lumi, set a goal, upload notes, sit down, get quizzed
- **Your progress:** today's time, sessions, best session and study streak
- **Session settings:** focus block length, break length, sound on/off and a test beep
- **Today's tasks**, with one click to show a task or a note on Lumi's screen
- **Notebook** for notes you write yourself, alongside your uploaded notes
- **Focus mode** that hides everything except the timer
- **"HEY! You left Lumi"** alert and desktop notification when you click away during a session
- **Session report** with the next focus block length, sent to Lumi in one click
- **Activity log** of everything that happened today
- **New day button** on Lumi to reset today's total
 
---
 
# 🎨 5. Personalize Lumi With Themes
 
Lumi doesn't have to look the same for everyone.
 
Choose a visual theme that matches your personality and study environment.
 
### Available themes
 
| Theme | Appearance |
|---|---|
| Lavender Dream | Soft lavender and purple |
| Cyberpunk | Futuristic neon aesthetic |
| Cozy Study | Warm, cozy study atmosphere |
| Forest Focus | Natural green aesthetic |
| Ocean Breeze | Cool ocean-inspired colours |
| Kawaii | Cute and playful aesthetic |
| Midnight | Minimal dark appearance |
| Starry Night | Cosmic-inspired visuals |
| Leopard | Bold leopard-inspired aesthetic |
| Cat | Cat-inspired aesthetic |
 
Themes change the appearance, not the functionality.
 
Your study tools, AI features, and Lock-In functionality remain the same.
 
---
 
# 🤖 6. Training Lumi's AI Grader With Adaption
 
Lumi's answer-grading system is designed to evaluate student understanding rather than relying on simple keyword matching.
 
To improve its grading behaviour, I designed a dedicated dataset containing approximately 1,700 examples.
 
### Training details
 
- **Dataset:** 1,700 grading examples.
- **Training platform:** Adaption.
- **Base model:** Gemma 3 4B.
- **Training method:** LoRA fine-tuning.
- **Training duration:** 4 epochs.
- **Dataset rating:** Grade B.
- **Dataset quality score:** 7.4.
 
### Training results
 
In Adaption's win-rate evaluation, the fine-tuned model beat the base model **71% to 29%**.
 
The trained model is not yet hosted for live application use.
 
The current application uses Adaption's hosted Gemma 4 model, guided by examples from Lumi's grading dataset.
 
### Application grading evaluation
 
Using Lumi's evaluation script against the dataset, two runs of 26 answers each achieved:
 
- **77–92% exact-match accuracy.**
- **96–100% within one grading step.**
 
These are results from the reported evaluation runs, not a guarantee of performance on every subject or unseen answer.
 
---
 
# ⚙️ 7. How Lumi Works
 
Lumi combines physical hardware, a local Node.js server, a web interface, and AI services.
 
### System architecture
 
| Component | Responsibility |
|---|---|
| Arduino Uno R3 | Physical robot behaviour and sensor handling |
| HC-SR04 ultrasonic sensor | Presence detection |
| OLED display | Expressions, timer and study information |
| Buzzer | Sounds and notifications |
| Node.js server | Application backend and AI integration |
| Web interface | Study dashboard, Lock-In and learning tools |
| Gemini / Adaption | AI tutoring, questions and reports |
| Adaption grading endpoint | AI answer evaluation |
 
### AI architecture
 
Lumi supports Gemini and Adaption through configurable API connections.
 
The application includes:
 
- AI study buddy.
- AI quiz generation.
- AI answer grading.
- AI session reports.
- Fallback behaviour when an AI request fails.
 
An AI failure should never prevent the physical study timer from continuing.
 
---
 
# 🛠️ 8. Getting Started
 
### Requirements
 
- Node.js 20.12 or newer.
- Google Chrome or Microsoft Edge.
- Arduino Uno R3 (optional for demo mode).
- Gemini or Adaption API key for live AI functionality.
 
### Installation
 
Clone the repository:
 
```bash
git clone https://github.com/Omaimalumi/Lumi-v2.git
cd Lumi-v2
```
 
Install dependencies:
 
```bash
npm install
```
 
Create your environment file:
 
**Windows:**
```bash
copy env.example .env
```
 
**macOS / Linux:**
```bash
cp env.example .env
```
 
Add your API credentials to `.env`.
 
### Gemini configuration
 
```env
AI_API_KEY=your_gemini_api_key
AI_MODEL=gemini-2.5-flash
```
 
### Adaption configuration
 
```env
ADAPTION_API_KEY=your_adaption_api_key
```
 
You can configure the grader separately using the grading endpoint and model settings documented in `env.example`.
 
Never commit your real API keys.
 
### Start Lumi
 
```bash
npm start
```
 
Open:
 
http://localhost:8787
 
### Development mode
 
```bash
npm run dev
```
 
---
 
# 🧪 9. Try Lumi Without Hardware
 
You don't need the physical robot to explore Lumi.
 
### Demo Mode
 
Use the built-in demo mode to simulate a physical Lumi.
 
- Simulated presence detection.
- Simulated study sessions.
- Faster demonstration cycles.
- Test the Lock-In experience without connecting an Arduino.
 
Press **Try Demo**, then use the Sit Down control or the `S` key.
 
### Practice Mode
 
Don't have an AI API key?
 
Practice Mode provides clearly labelled simulated AI responses, allowing you to explore the application without a live AI connection.
 
---
 
# 🔌 10. Hardware Setup
 
Lumi runs on an Arduino Uno R3.
 
### Components and connections
 
| Component | Connection |
|---|---|
| HC-SR04 TRIG | D9 |
| HC-SR04 ECHO | D10 |
| HC-SR04 VCC | 5V |
| HC-SR04 GND | GND |
| OLED SDA | A4 |
| OLED SCL | A5 |
| OLED Address | 0x3C |
| OLED Display | 128×64 SSD1306 |
| Buzzer Positive | D8 |
| Buzzer Negative | GND |
| New Day Button | D2 to GND |
 
### Required Arduino libraries
 
- Adafruit SSD1306
- Adafruit GFX
 
Upload:
 
`arduino/lumi/lumi.ino`
 
**Important:** Close the Arduino Serial Monitor before pressing Connect Lumi in the web application.
 
---
 
# 🔗 11. USB Communication Protocol
 
Lumi communicates with the web application over USB Serial at **115200 baud**.
 
Communication uses newline-separated JSON status messages, events and acknowledgements from the Arduino, and text commands from the application.
 
### Arduino → Web application
 
Status messages include:
 
- Presence and distance.
- Current session state.
- Today's total study time.
- Daily goal and completion percentage.
- Session count.
- Total and best study time.
- Focus and break durations.
- Break status.
- Mute status.
 
Events and acknowledgements are also sent.
 
### Web application → Arduino
 
| Command | Purpose |
|---|---|
| `GOAL <min>` | Set daily study goal |
| `FOCUS <min>` | Set focus duration |
| `BREAKLEN <min>` | Set break duration |
| `TIME HH:MM:SS` | Synchronize clock |
| `NOTE <text>` | Display a note |
| `ANGRY <text>` | Display an angry message |
| `LOCK <seconds> R\|F` | Configure Lock-In |
| `LOCK OFF` | Disable hardware lock state |
| `RESET` | Reset |
| `MUTE` | Mute |
| `UNMUTE` | Unmute |
| `BEEP` | Play sound |
| `BREAK` | Trigger break |
| `STATUS` | Request status |
 
---
 
# 📂 12. Project Structure
 
```text
Lumi-v2/
│
├── arduino/
│   └── lumi/
│       └── lumi.ino
│
├── server/
│   └── server.js
│
├── tools/
│   └── eval-grader.js
│
├── web/
│   └── Application interface and assets
│
├── dataset.csv
├── eval-results.csv
├── env.example
├── package.json
├── package-lock.json
└── README.md
```
 
---
 
# 🚀 The Vision
 
Lumi started with a simple idea:
 
**What if your study buddy could actually notice whether you were studying?**
 
That idea evolved into something bigger.
 
A physical companion that keeps you accountable. An AI tutor that understands your study material. A learning system that remembers your weaknesses. And a tiny robot that isn't afraid to call you a piece of mashed potato when you abandon your goals.
 
Lumi is designed to make studying more focused, more interactive, and a little more fun.
 
**Don't just track your study time. Make it count.**
 
---
 
## Built for LaunchHacks V
 
Designed and developed by **Omaima**.
 
Hardware, interaction design, study experience, AI integration and application development.
 
AI coding assistants were used to help write code during development.
 
## License
 
MIT License — see [LICENSE](LICENSE).
