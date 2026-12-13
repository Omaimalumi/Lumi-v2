// Lumi V2 firmware - Arduino Uno R3
// HC-SR04: TRIG D9, ECHO D10 | OLED SSD1306 128x64 (0x3C): SDA A4, SCL A5
// Buzzer D8 | Button D2 -> GND
// Libraries: Adafruit SSD1306, Adafruit GFX

#include <Wire.h>
#include <EEPROM.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// ===================== Pins =====================
const uint8_t TRIG_PIN   = 9;
const uint8_t ECHO_PIN   = 10;   // PB2 / PCINT2
const uint8_t BUZZER_PIN = 8;
const uint8_t BUTTON_PIN = 2;

// ===================== Presence =====================
const unsigned long PING_INTERVAL_MS = 60;
const unsigned long ECHO_TIMEOUT_US  = 30000;
const unsigned long ECHO_WAIT_MS     = 35;
const int  MIN_VALID_CM   = 2;
const int  NO_ECHO_CM     = 999;
const int  NEAR_CM        = 40;
const int  AWAY_CM        = 45;
const int  WATCH_CM       = 150;
const int  WAVE_CM        = 6;
const unsigned long WAVE_MAX_MS      = 1200;
const unsigned long SIT_CONFIRM_MS   = 5000;
const unsigned long LEAVE_CONFIRM_MS = 1000;

// ===================== Timing =====================
const unsigned long SESSION_END_MS   = 5UL * 60UL * 1000UL;
const unsigned long NUDGE_EVERY_MS   = 30UL * 1000UL;
const unsigned long SAVE_INTERVAL_MS = 60000;
const unsigned long STATUS_INTERVAL_MS = 1000;
const unsigned long DRAW_INTERVAL_MS = 40;
const unsigned long STATS_SHOW_MS    = 4000;
const unsigned long MSG_SHOW_MS      = 2500;
const unsigned long HEART_SHOW_MS    = 6000;
const unsigned long HELLO_MS         = 2000;
const unsigned long TOTAL_CARD_MS    = 3000;
const unsigned long DAY_SUMMARY_MS   = 10000;
const unsigned long NOTE_CARD_MS     = 4000;
const unsigned long ANGRY_MS         = 4000;
const unsigned long BLINK_MS         = 180;
const unsigned long DEBOUNCE_MS      = 30;
const uint16_t DEFAULT_GOAL_MIN      = 120;
const uint16_t DEFAULT_FOCUS_MIN     = 50;
const uint8_t  DEFAULT_BREAK_MIN     = 1;

// ===================== Display =====================
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int EYE_W   = 26;
const int EYE_H   = 26;
const int EYE_GAP = 36;
const int PUPIL_R = 5;
const int CENTER_X = 64;
const int CENTER_Y = 24;
const int8_t BOUNCE[8] = {0, -1, -2, -3, -3, -2, -1, 0};

// ===================== Saved data =====================
struct Saved {
  uint8_t  magic;
  uint32_t todaySec;
  uint16_t goalMin;
  uint16_t sessionsToday;
  uint32_t totalSessions;
  uint32_t bestSec;
  uint8_t  muted;
  uint8_t  goalHit;
  uint16_t focusMin;   // study block before a stretch break
  uint8_t  breakMin;   // how long you must be away for it to count as a break
};
const uint8_t EE_MAGIC = 0x4E;
Saved data;

// ===================== Sounds =====================
struct Note { uint16_t freq; uint16_t dur; };
const Note SND_HELLO[]  PROGMEM = { {392, 90}, {523, 90}, {659, 140}, {0, 0} };
const Note SND_START[]  PROGMEM = { {440, 70}, {0, 30}, {660, 100}, {0, 0} };
const Note SND_PAUSE[]  PROGMEM = { {660, 70}, {0, 30}, {440, 100}, {0, 0} };
const Note SND_BREAK[]  PROGMEM = { {523, 110}, {0, 60}, {523, 110}, {0, 60}, {659, 110}, {784, 220}, {0, 0} };
const Note SND_NUDGE[]  PROGMEM = { {784, 50}, {0, 60}, {784, 50}, {0, 0} };
const Note SND_GOAL[]   PROGMEM = { {523, 100}, {659, 100}, {784, 100}, {1047, 260}, {0, 0} };
const Note SND_NEWDAY[] PROGMEM = { {262, 90}, {330, 90}, {392, 90}, {523, 160}, {0, 0} };
const Note SND_BACK[]   PROGMEM = { {659, 70}, {784, 100}, {0, 0} };
const Note SND_BEEP[]   PROGMEM = { {500, 90}, {0, 0} };
const Note SND_NOTE[]   PROGMEM = { {587, 60}, {0, 40}, {784, 90}, {0, 0} };
const Note SND_ANGRY[]  PROGMEM = { {196, 120}, {0, 40}, {185, 120}, {0, 40}, {165, 280}, {0, 0} };

const Note* soundPtr = nullptr;
unsigned long noteEndsAt = 0;

// ===================== Echo (interrupt) =====================
volatile unsigned long echoRise = 0;
volatile unsigned long echoWidth = 0;
volatile bool echoReady = false;

ISR(PCINT0_vect) {
  unsigned long t = micros();
  if (PINB & _BV(PB2)) {
    echoRise = t;
  } else if (echoRise != 0) {
    echoWidth = t - echoRise;
    echoReady = true;
    echoRise = 0;
  }
}

// ===================== State =====================
const uint8_t MEDIAN_N = 5;
int readings[MEDIAN_N];
uint8_t readIndex = 0;
uint8_t readCount = 0;

bool pingWaiting = false;
unsigned long pingSentAt = 0;

bool zoneNear = false;
unsigned long zoneSince = 0;
bool present = false;
int lastMedian = NO_ECHO_CM;

unsigned long sessionMs = 0;
unsigned long todayMs = 0;
unsigned long workMs = 0;
unsigned long lastTick = 0;
unsigned long leftAt = 0;
bool sessionOpen = false;
unsigned long lastSave = 0;

bool breakDue = false;
unsigned long lastNudge = 0;

bool waveIn = false;
unsigned long waveStart = 0;
uint8_t statsPage = 0;
unsigned long statsUntil = 0;

const __FlashStringHelper* msgText = nullptr;
unsigned long msgUntil = 0;
unsigned long excitedUntil = 0;
unsigned long heartUntil = 0;
unsigned long totalCardUntil = 0;

// Note from the web page (e.g. "REVIEW: MITOSIS")
char noteText[22] = "";
unsigned long noteCardUntil = 0;

// Lock-in scolding (ANGRY <text>)
char angryText[22] = "";
unsigned long angryUntil = 0;

// Clock (set with TIME HH:MM or TIME HH:MM:SS)
bool clockSet = false;
unsigned long clockBaseSec = 0;
unsigned long clockBaseMs = 0;
unsigned long lastDayIndex = 0;
unsigned long daySummaryMs = 0;
unsigned long daySummaryUntil = 0;

// Eye pair position + pupils (eased)
int16_t pairX = CENTER_X, pairY = CENTER_Y;
int16_t roamX = CENTER_X, roamY = 32;
unsigned long roamWaitUntil = 0;
int8_t ePX = 0, ePY = 0;
unsigned long nextBlinkAt = 0;
unsigned long blinkStart = 0;
bool blinking = false;

bool btnStable = HIGH;
bool btnLastRead = HIGH;
unsigned long btnChangedAt = 0;

char cmdBuf[32];
uint8_t cmdLen = 0;

unsigned long lastDraw = 0;
unsigned long lastStatus = 0;
uint8_t statusField = 255;

struct OutMsg { const __FlashStringHelper* s; uint8_t kind; };
const uint8_t OUTQ_N = 8;
OutMsg outQ[OUTQ_N];
uint8_t outHead = 0;
uint8_t outCount = 0;

// ===================== Helpers =====================
int freeRam() {
  extern int __heap_start, *__brkval;
  int v;
  return (int)&v - (__brkval == 0 ? (int)&__heap_start : (int)__brkval);
}

unsigned long goalMs()  { return (unsigned long)data.goalMin * 60000UL; }
unsigned long focusMs() { return (unsigned long)data.focusMin * 60000UL; }
unsigned long breakMs() { return (unsigned long)data.breakMin * 60000UL; }

uint8_t goalPct() {
  unsigned long goalSec = (unsigned long)data.goalMin * 60UL;
  if (goalSec == 0) return 0;
  unsigned long pct = (todayMs / 1000UL) * 100UL / goalSec;
  return pct > 100 ? 100 : (uint8_t)pct;
}

void queueOut(const __FlashStringHelper* s, uint8_t kind) {
  if (outCount >= OUTQ_N) return;
  uint8_t i = (outHead + outCount) % OUTQ_N;
  outQ[i].s = s;
  outQ[i].kind = kind;
  outCount++;
}

void sendEvent(const __FlashStringHelper* e) { queueOut(e, 0); }
void sendAck(const __FlashStringHelper* c)   { queueOut(c, 1); }

void flushOut() {
  while (statusField == 255 && outCount > 0 && Serial.availableForWrite() >= 40) {
    OutMsg m = outQ[outHead];
    outHead = (outHead + 1) % OUTQ_N;
    outCount--;
    if (m.kind == 1) Serial.print(F("{\"t\":\"ack\",\"cmd\":\""));
    else Serial.print(F("{\"t\":\"event\",\"e\":\""));
    Serial.print(m.s);
    Serial.println(F("\"}"));
  }
}

void showMessage(const __FlashStringHelper* m, unsigned long now) {
  msgText = m;
  msgUntil = now + MSG_SHOW_MS;
}

// ===================== Clock =====================
unsigned long clockSecs(unsigned long now) {
  return clockBaseSec + (now - clockBaseMs) / 1000UL;
}

unsigned long secOfDay(unsigned long now) {
  return clockSecs(now) % 86400UL;
}

void setClock(unsigned long sec, unsigned long now) {
  clockBaseSec = sec;
  clockBaseMs = now;
  lastDayIndex = 0;
  clockSet = true;
}

// ===================== Sound =====================
void playSound(const Note* seq, bool force = false) {
  if (data.muted && !force) return;
  soundPtr = seq;
  noteEndsAt = 0;
}

void updateBuzzer(unsigned long now) {
  if (soundPtr == nullptr || now < noteEndsAt) return;
  Note n;
  memcpy_P(&n, soundPtr, sizeof(Note));
  if (n.dur == 0) {
    noTone(BUZZER_PIN);
    soundPtr = nullptr;
    return;
  }
  if (n.freq > 0) tone(BUZZER_PIN, n.freq, n.dur);
  else noTone(BUZZER_PIN);
  noteEndsAt = now + n.dur;
  soundPtr++;
}

// ===================== EEPROM =====================
void saveData() {
  data.magic = EE_MAGIC;
  data.todaySec = todayMs / 1000UL;
  EEPROM.put(0, data);
}

void loadData() {
  EEPROM.get(0, data);
  if (data.magic != EE_MAGIC) {
    data.magic = EE_MAGIC;
    data.todaySec = 0;
    data.goalMin = DEFAULT_GOAL_MIN;
    data.sessionsToday = 0;
    data.totalSessions = 0;
    data.bestSec = 0;
    data.muted = 0;
    data.goalHit = 0;
    data.focusMin = DEFAULT_FOCUS_MIN;
    data.breakMin = DEFAULT_BREAK_MIN;
    todayMs = 0;
    saveData();
    return;
  }
  if (data.focusMin < 1 || data.focusMin > 180) data.focusMin = DEFAULT_FOCUS_MIN;
  if (data.breakMin < 1 || data.breakMin > 30) data.breakMin = DEFAULT_BREAK_MIN;
  todayMs = (unsigned long)data.todaySec * 1000UL;
}

// ===================== Events =====================
void triggerBreak(unsigned long now) {
  breakDue = true;
  lastNudge = now;
  excitedUntil = now + 3000;
  playSound(SND_BREAK);
  sendEvent(F("break"));
}

void goalReached(unsigned long now) {
  data.goalHit = 1;
  heartUntil = now + HEART_SHOW_MS;
  playSound(SND_GOAL);
  sendEvent(F("goal"));
  saveData();
}

void addStudy(unsigned long dt, unsigned long now) {
  sessionMs += dt;
  todayMs += dt;
  workMs += dt;
  if (sessionMs / 1000UL > data.bestSec) data.bestSec = sessionMs / 1000UL;
  if (!data.goalHit && todayMs >= goalMs()) goalReached(now);
  if (!breakDue && workMs >= focusMs()) triggerBreak(now);
}

void onSitDown(unsigned long now) {
  if (!sessionOpen) {
    sessionMs = 0;
    workMs = 0;
    sessionOpen = true;
    data.sessionsToday++;
    data.totalSessions++;
    if (breakDue) { breakDue = false; sendEvent(F("break_done")); }
    showMessage(F("Hi! Let's study"), now);
    sendEvent(F("session_start"));
    playSound(SND_START);
  } else {
    unsigned long away = now - leftAt;
    if (away >= breakMs()) {
      workMs = 0;
      if (breakDue) {
        breakDue = false;
        showMessage(F("Nice break!"), now);
        sendEvent(F("break_done"));
        playSound(SND_BACK);
      } else {
        showMessage(F("Welcome back!"), now);
        playSound(SND_START);
      }
    } else {
      showMessage(F("Welcome back!"), now);
      playSound(SND_START);
    }
    sendEvent(F("resume"));
  }
  excitedUntil = now + HELLO_MS;
  totalCardUntil = now + HELLO_MS + TOTAL_CARD_MS;
  lastTick = now;
  lastSave = now;
  addStudy(SIT_CONFIRM_MS, now);
}

void onLeave(unsigned long now) {
  leftAt = now;
  if (sessionMs >= LEAVE_CONFIRM_MS) sessionMs -= LEAVE_CONFIRM_MS;
  if (todayMs >= LEAVE_CONFIRM_MS) todayMs -= LEAVE_CONFIRM_MS;
  if (workMs >= LEAVE_CONFIRM_MS) workMs -= LEAVE_CONFIRM_MS;
  totalCardUntil = 0;
  saveData();
  playSound(SND_PAUSE);
  sendEvent(F("pause"));
}

void newDay(unsigned long now) {
  todayMs = 0;
  sessionMs = 0;
  workMs = 0;
  breakDue = false;
  data.goalHit = 0;
  data.sessionsToday = present ? 1 : 0;
  if (present) data.totalSessions++;
  sessionOpen = present;
  lastTick = now;
  saveData();
  playSound(SND_NEWDAY);
  showMessage(F("New day!"), now);
  sendEvent(F("new_day"));
}

void checkMidnight(unsigned long now) {
  if (!clockSet) return;
  unsigned long dayIndex = clockSecs(now) / 86400UL;
  if (dayIndex > lastDayIndex) {
    lastDayIndex = dayIndex;
    daySummaryMs = todayMs;
    daySummaryUntil = now + DAY_SUMMARY_MS;
    sendEvent(F("day_end"));
    newDay(now);
    playSound(SND_GOAL);
  }
}

// ===================== Presence =====================
void startPing(unsigned long now) {
  noInterrupts();
  echoReady = false;
  echoRise = 0;
  interrupts();
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  pingSentAt = now;
  pingWaiting = true;
}

int medianOfReadings() {
  int tmp[MEDIAN_N];
  for (uint8_t i = 0; i < readCount; i++) tmp[i] = readings[i];
  for (uint8_t i = 1; i < readCount; i++) {
    int key = tmp[i];
    int8_t j = i - 1;
    while (j >= 0 && tmp[j] > key) { tmp[j + 1] = tmp[j]; j--; }
    tmp[j + 1] = key;
  }
  return tmp[readCount / 2];
}

void checkWave(unsigned long now) {
  if (!waveIn && lastMedian <= WAVE_CM) {
    waveIn = true;
    waveStart = now;
  } else if (waveIn && lastMedian > WAVE_CM + 8) {
    waveIn = false;
    if (now - waveStart <= WAVE_MAX_MS) {
      if (now < statsUntil) statsPage = (statsPage + 1) % 4;
      else statsPage = 0;
      statsUntil = now + STATS_SHOW_MS;
      sendEvent(F("wave"));
    }
  }
}

void processReading(int cm, unsigned long now) {
  readings[readIndex] = cm;
  readIndex = (readIndex + 1) % MEDIAN_N;
  if (readCount < MEDIAN_N) readCount++;
  lastMedian = medianOfReadings();

  checkWave(now);

  bool newZone = zoneNear;
  if (lastMedian <= NEAR_CM) newZone = true;
  else if (lastMedian > AWAY_CM) newZone = false;
  if (newZone != zoneNear) { zoneNear = newZone; zoneSince = now; }

  if (!present && zoneNear && now - zoneSince >= SIT_CONFIRM_MS) {
    present = true;
    onSitDown(now);
  } else if (present && !zoneNear && now - zoneSince >= LEAVE_CONFIRM_MS) {
    present = false;
    onLeave(now);
  }
}

void updatePresence(unsigned long now) {
  if (!pingWaiting) {
    if (now - pingSentAt >= PING_INTERVAL_MS) startPing(now);
    return;
  }

  noInterrupts();
  bool ready = echoReady;
  unsigned long w = echoWidth;
  interrupts();

  int cm;
  if (ready) {
    pingWaiting = false;
    if (w > ECHO_TIMEOUT_US) {
      cm = NO_ECHO_CM;
    } else {
      cm = (int)(w / 58UL);
      if (cm < MIN_VALID_CM) return;
    }
  } else if (now - pingSentAt > ECHO_WAIT_MS) {
    pingWaiting = false;
    cm = NO_ECHO_CM;
  } else {
    return;
  }
  processReading(cm, now);
}

// ===================== Timer =====================
void updateTimer(unsigned long now) {
  if (present) {
    unsigned long dt = now - lastTick;
    lastTick = now;
    addStudy(dt, now);
    if (now - lastSave >= SAVE_INTERVAL_MS) {
      lastSave = now;
      saveData();
    }
    if (breakDue && now - lastNudge >= NUDGE_EVERY_MS) {
      lastNudge = now;
      excitedUntil = now + 1500;
      playSound(SND_NUDGE);
      sendEvent(F("nudge"));
    }
  } else if (sessionOpen && now - leftAt >= SESSION_END_MS) {
    sessionOpen = false;
    sendEvent(F("session_end"));
  }
}

// ===================== Button =====================
void updateButton(unsigned long now) {
  bool r = digitalRead(BUTTON_PIN);
  if (r != btnLastRead) {
    btnLastRead = r;
    btnChangedAt = now;
  }
  if (now - btnChangedAt >= DEBOUNCE_MS && r != btnStable) {
    btnStable = r;
    if (btnStable == LOW) newDay(now);
  }
}

// ===================== USB commands =====================
// GOAL <min> | FOCUS <min> | BREAKLEN <min> | TIME HH:MM[:SS] | NOTE <text> (NOTE alone clears)
// ANGRY [text] (lock-in scolding)
// RESET | MUTE | UNMUTE | BEEP | BREAK | STATUS
void handleCommand(unsigned long now) {
  if (strncmp_P(cmdBuf, PSTR("GOAL "), 5) == 0) {
    long m = atol(cmdBuf + 5);
    if (m < 1) m = 1;
    if (m > 1440) m = 1440;
    data.goalMin = (uint16_t)m;
    data.goalHit = (todayMs >= goalMs()) ? 1 : 0;
    saveData();
    sendAck(F("GOAL"));
  } else if (strncmp_P(cmdBuf, PSTR("FOCUS "), 6) == 0) {
    long m = atol(cmdBuf + 6);
    if (m < 1) m = 1;
    if (m > 180) m = 180;
    data.focusMin = (uint16_t)m;
    if (breakDue && workMs < focusMs()) breakDue = false;
    saveData();
    sendAck(F("FOCUS"));
  } else if (strncmp_P(cmdBuf, PSTR("BREAKLEN "), 9) == 0) {
    long m = atol(cmdBuf + 9);
    if (m < 1) m = 1;
    if (m > 30) m = 30;
    data.breakMin = (uint8_t)m;
    saveData();
    sendAck(F("BREAKLEN"));
  } else if (strncmp_P(cmdBuf, PSTR("NOTE"), 4) == 0 && (cmdBuf[4] == ' ' || cmdBuf[4] == '\0')) {
    const char* t = (cmdBuf[4] == ' ') ? cmdBuf + 5 : "";
    strncpy(noteText, t, sizeof(noteText) - 1);
    noteText[sizeof(noteText) - 1] = '\0';
    if (noteText[0]) {
      noteCardUntil = now + NOTE_CARD_MS;
      playSound(SND_NOTE);
    } else {
      noteCardUntil = 0;
    }
    sendAck(F("NOTE"));
  } else if (strncmp_P(cmdBuf, PSTR("ANGRY"), 5) == 0 && (cmdBuf[5] == ' ' || cmdBuf[5] == '\0')) {
    const char* t = (cmdBuf[5] == ' ' && cmdBuf[6]) ? cmdBuf + 6 : "BACK TO WORK!";
    strncpy(angryText, t, sizeof(angryText) - 1);
    angryText[sizeof(angryText) - 1] = '\0';
    angryUntil = now + ANGRY_MS;
    playSound(SND_ANGRY, true);
    sendAck(F("ANGRY"));
  } else if (strncmp_P(cmdBuf, PSTR("TIME "), 5) == 0) {
    char* p = cmdBuf + 5;
    long h = atol(p);
    long m = 0, s = 0;
    char* c1 = strchr(p, ':');
    if (c1) {
      m = atol(c1 + 1);
      char* c2 = strchr(c1 + 1, ':');
      if (c2) s = atol(c2 + 1);
    }
    if (h >= 0 && h < 24 && m >= 0 && m < 60 && s >= 0 && s < 60) {
      setClock((unsigned long)h * 3600UL + (unsigned long)m * 60UL + (unsigned long)s, now);
      sendAck(F("TIME"));
    } else {
      sendEvent(F("bad_time"));
    }
  } else if (strcmp_P(cmdBuf, PSTR("RESET")) == 0) {
    newDay(now);
    sendAck(F("RESET"));
  } else if (strcmp_P(cmdBuf, PSTR("MUTE")) == 0) {
    data.muted = 1;
    soundPtr = nullptr;
    noTone(BUZZER_PIN);
    saveData();
    sendAck(F("MUTE"));
  } else if (strcmp_P(cmdBuf, PSTR("UNMUTE")) == 0) {
    data.muted = 0;
    saveData();
    sendAck(F("UNMUTE"));
  } else if (strcmp_P(cmdBuf, PSTR("BEEP")) == 0) {
    playSound(SND_BEEP, true);
    sendAck(F("BEEP"));
  } else if (strcmp_P(cmdBuf, PSTR("BREAK")) == 0) {
    if (present) triggerBreak(now);
    sendAck(F("BREAK"));
  } else if (strcmp_P(cmdBuf, PSTR("STATUS")) == 0) {
    lastStatus = now - STATUS_INTERVAL_MS;
  } else {
    sendEvent(F("bad_cmd"));
  }
}

void readCommands(unsigned long now) {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      cmdBuf[cmdLen] = '\0';
      if (cmdLen > 0) handleCommand(now);
      cmdLen = 0;
    } else if (cmdLen < sizeof(cmdBuf) - 1) {
      cmdBuf[cmdLen++] = toupper(c);
    }
  }
}

// ===================== USB status =====================
const __FlashStringHelper* stateName() {
  if (present && breakDue) return F("break");
  if (present) return F("studying");
  if (sessionOpen) return F("paused");
  return F("waiting");
}

const uint8_t STATUS_LAST = 16;

void sendStatus(unsigned long now) {
  if (statusField == 255) {
    if (now - lastStatus < STATUS_INTERVAL_MS) return;
    lastStatus = now;
    statusField = 0;
  }
  while (statusField != 255 && Serial.availableForWrite() >= 40) {
    switch (statusField) {
      case 0:
        Serial.print(F("{\"t\":\"status\",\"state\":\""));
        Serial.print(stateName());
        Serial.print('"');
        break;
      case 1:  Serial.print(F(",\"present\":"));  Serial.print(present ? 1 : 0); break;
      case 2:  Serial.print(F(",\"dist\":"));     Serial.print(lastMedian); break;
      case 3:  Serial.print(F(",\"session\":"));  Serial.print(sessionMs / 1000UL); break;
      case 4:  Serial.print(F(",\"today\":"));    Serial.print(todayMs / 1000UL); break;
      case 5:  Serial.print(F(",\"goal\":"));     Serial.print((unsigned long)data.goalMin * 60UL); break;
      case 6:  Serial.print(F(",\"goalPct\":"));  Serial.print(goalPct()); break;
      case 7:  Serial.print(F(",\"sessions\":")); Serial.print(data.sessionsToday); break;
      case 8:  Serial.print(F(",\"total\":"));    Serial.print(data.totalSessions); break;
      case 9:  Serial.print(F(",\"best\":"));     Serial.print(data.bestSec); break;
      case 10: Serial.print(F(",\"work\":"));     Serial.print(workMs / 1000UL); break;
      case 11: Serial.print(F(",\"breakDue\":")); Serial.print(breakDue ? 1 : 0); break;
      case 12: Serial.print(F(",\"muted\":"));    Serial.print(data.muted); break;
      case 13:
        Serial.print(F(",\"clock\":"));
        if (clockSet) Serial.print(secOfDay(now));
        else Serial.print(-1);
        break;
      case 14: Serial.print(F(",\"focusMin\":")); Serial.print(data.focusMin); break;
      case 15: Serial.print(F(",\"breakMin\":")); Serial.print(data.breakMin); break;
      default:
        Serial.print(F(",\"ram\":"));
        Serial.print(freeRam());
        Serial.println('}');
        break;
    }
    statusField = (statusField >= STATUS_LAST) ? 255 : statusField + 1;
  }
}

// ===================== Drawing helpers =====================
void formatTime(char* buf, unsigned long ms) {
  unsigned long s = ms / 1000UL;
  unsigned int h = s / 3600UL;
  unsigned int m = (s / 60UL) % 60;
  unsigned int sec = s % 60;
  if (h > 0) snprintf_P(buf, 10, PSTR("%u:%02u:%02u"), h, m, sec);
  else snprintf_P(buf, 10, PSTR("%02u:%02u"), m, sec);
}

void formatClock(char* buf, unsigned long now) {
  unsigned long s = secOfDay(now);
  unsigned int h = s / 3600UL;
  unsigned int m = (s / 60UL) % 60;
  snprintf_P(buf, 6, PSTR("%02u:%02u"), h, m);
}

void printTime(unsigned long ms) {
  char buf[10];
  formatTime(buf, ms);
  display.print(buf);
}

void printCentered(const __FlashStringHelper* s, int y) {
  int len = strlen_P((PGM_P)s);
  int x = (128 - len * 6) / 2;
  if (x < 0) x = 0;
  display.setCursor(x, y);
  display.print(s);
}

void printCenteredBuf(const char* s, uint8_t size, int y) {
  int w = strlen(s) * 6 * size;
  int x = (128 - w) / 2;
  if (x < 0) x = 0;
  display.setTextSize(size);
  display.setCursor(x, y);
  display.print(s);
}

int16_t ease16(int16_t v, int16_t t, int16_t step) {
  if (v < t) { v += step; if (v > t) v = t; }
  else if (v > t) { v -= step; if (v < t) v = t; }
  return v;
}

int8_t ease8(int8_t v, int8_t t, int8_t step) {
  if (v < t) { v += step; if (v > t) v = t; }
  else if (v > t) { v -= step; if (v < t) v = t; }
  return v;
}

void drawBoxEye(int cx, int cy, int h, int px, int py, bool glare) {
  if (h < 3) h = 3;
  int r = (h < 12) ? h / 2 : 6;
  display.fillRoundRect(cx - EYE_W / 2, cy - h / 2, EYE_W, h, r, SSD1306_WHITE);
  if (h >= 14) display.fillCircle(cx + px, cy + py, PUPIL_R, SSD1306_BLACK);
  if (glare) display.fillRect(cx - EYE_W / 2, cy - h / 2, EYE_W, 10, SSD1306_BLACK);
}

void drawHeart(int cx, int cy) {
  display.fillCircle(cx - 6, cy - 4, 7, SSD1306_WHITE);
  display.fillCircle(cx + 6, cy - 4, 7, SSD1306_WHITE);
  display.fillTriangle(cx - 13, cy - 1, cx + 13, cy - 1, cx, cy + 13, SSD1306_WHITE);
}

void drawSadFace(unsigned long now) {
  int lx = pairX - EYE_GAP / 2;
  int rx = pairX + EYE_GAP / 2;
  int cy = pairY;
  int top = cy - EYE_H / 2 - 1;

  drawBoxEye(lx, cy, EYE_H, 0, 5, false);
  drawBoxEye(rx, cy, EYE_H, 0, 5, false);

  display.fillTriangle(lx - EYE_W / 2 - 1, top, lx + EYE_W / 2 + 1, top,
                       lx - EYE_W / 2 - 1, top + 13, SSD1306_BLACK);
  display.fillTriangle(rx - EYE_W / 2 - 1, top, rx + EYE_W / 2 + 1, top,
                       rx + EYE_W / 2 + 1, top + 13, SSD1306_BLACK);

  display.drawCircleHelper(pairX, cy + 32, 9, 3, SSD1306_WHITE);
  display.drawCircleHelper(pairX, cy + 33, 9, 3, SSD1306_WHITE);

  unsigned int t = (now / 50) % 26;
  if (t < 18) {
    int ty = cy + EYE_H / 2 + 2 + t;
    display.fillCircle(lx - 7, ty, 2, SSD1306_WHITE);
    display.drawPixel(lx - 7, ty - 3, SSD1306_WHITE);
  }
}

// Studying screen: big session timer, today total, goal bar, note or clock
void drawTimerLayer(int oy, unsigned long now) {
  char buf[10];

  display.setTextSize(1);
  display.setCursor(0, 0 + oy);
  if (noteText[0]) {
    display.print(noteText);
  } else {
    display.print(F("Studying"));
    if (clockSet) {
      formatClock(buf, now);
      display.setCursor(98, 0 + oy);
      display.print(buf);
    }
  }

  formatTime(buf, sessionMs);
  printCenteredBuf(buf, 3, 11 + oy);

  formatTime(buf, todayMs);
  display.setTextSize(1);
  int w2 = (6 + strlen(buf)) * 6;
  display.setCursor((128 - w2) / 2, 39 + oy);
  display.print(F("Today "));
  display.print(buf);

  uint8_t pct = goalPct();
  display.drawRect(0, 51 + oy, 100, 10, SSD1306_WHITE);
  display.fillRect(2, 53 + oy, (96 * pct) / 100, 6, SSD1306_WHITE);
  display.setCursor(104, 52 + oy);
  display.print(pct);
  display.print('%');
}

void drawTotalCard() {
  char buf[10];
  display.setTextSize(1);
  if (msgText != nullptr) printCentered(msgText, 0);
  printCentered(F("Today so far"), 14);
  formatTime(buf, todayMs);
  printCenteredBuf(buf, 2, 26);
  display.setTextSize(1);
  formatTime(buf, sessionMs);
  int w = (8 + strlen(buf)) * 6;
  display.setCursor((128 - w) / 2, 50);
  display.print(F("Session "));
  display.print(buf);
}

// Angry face: lids slanting down toward the middle, shaking, with a scolding line
void drawAngryFace(unsigned long now) {
  int shake = ((now / 60) % 2) ? 2 : -2;
  int cx = CENTER_X + shake;
  int cy = 22;
  int lx = cx - EYE_GAP / 2;
  int rx = cx + EYE_GAP / 2;
  int top = cy - EYE_H / 2 - 1;

  drawBoxEye(lx, cy, EYE_H, 3, 4, false);
  drawBoxEye(rx, cy, EYE_H, -3, 4, false);

  // Inner corners pushed down = angry
  display.fillTriangle(lx - EYE_W / 2 - 1, top, lx + EYE_W / 2 + 1, top,
                       lx + EYE_W / 2 + 1, top + 14, SSD1306_BLACK);
  display.fillTriangle(rx - EYE_W / 2 - 1, top, rx + EYE_W / 2 + 1, top,
                       rx - EYE_W / 2 - 1, top + 14, SSD1306_BLACK);

  display.setTextSize(1);
  printCenteredBuf(angryText, 1, 50);
}

void drawNoteCard() {
  display.drawRoundRect(0, 0, 128, 64, 8, SSD1306_WHITE);
  display.setTextSize(1);
  printCentered(F("Lumi says"), 6);
  uint8_t len = strlen(noteText);
  if (len <= 10) {
    printCenteredBuf(noteText, 2, 26);
  } else {
    printCenteredBuf(noteText, 1, 30);
  }
}

void drawDaySummary() {
  char buf[10];
  display.setTextSize(1);
  printCentered(F("Day done!"), 0);
  printCentered(F("You studied"), 14);
  formatTime(buf, daySummaryMs);
  printCenteredBuf(buf, 2, 27);
  display.setTextSize(1);
  printCentered(F("Great job! Sleep well"), 52);
}

// ===================== Scene =====================
void drawScene(unsigned long now) {
  if (now < heartUntil) {
    drawHeart(CENTER_X - EYE_GAP / 2, CENTER_Y);
    drawHeart(CENTER_X + EYE_GAP / 2, CENTER_Y);
    display.setTextSize(1);
    printCentered(F("Goal reached!"), 50);
    return;
  }

  if (now < angryUntil) {
    drawAngryFace(now);
    return;
  }

  if (now < noteCardUntil) {
    drawNoteCard();
    return;
  }

  if (present && now >= excitedUntil && now < totalCardUntil) {
    pairY = -30;
    drawTotalCard();
    return;
  }

  int16_t tX = CENTER_X, tY = CENTER_Y;
  int8_t tPX = 0, tPY = 0;
  int yOff = 0;
  bool glare = false;
  bool sad = false;
  bool allowBlink = true;
  int16_t moveStep = 2;
  const __FlashStringHelper* bottomText = nullptr;

  if (now < excitedUntil) {
    tPY = -5;
    yOff = BOUNCE[(now / 45) % 8];
    allowBlink = false;
    moveStep = 4;
    if (present && breakDue) bottomText = F("Time to stretch!");
    else if (msgText != nullptr && now < msgUntil) bottomText = msgText;
  } else if (present && breakDue) {
    glare = true;
    tPY = 4;
    tPX = ((now / 900) % 2) ? -4 : 4;
    moveStep = 3;
    bottomText = F("Time to stretch!");
  } else if (present) {
    tY = -30;
    allowBlink = false;
    moveStep = 3;
  } else if (zoneNear || lastMedian < WATCH_CM) {
    moveStep = 3;
  } else if (sessionOpen) {
    sad = true;
    tY = 22;
    moveStep = 3;
  } else {
    if (abs(pairX - roamX) <= 2 && abs(pairY - roamY) <= 2) {
      if (roamWaitUntil == 0) {
        roamWaitUntil = now + random(500, 1500);
      } else if (now >= roamWaitUntil) {
        roamX = random(32, 97);
        roamY = random(14, 51);
        roamWaitUntil = 0;
      }
    }
    tX = roamX;
    tY = roamY;
    tPX = constrain((roamX - pairX) / 4, -6, 6);
    tPY = constrain((roamY - pairY) / 4, -6, 6);
  }

  pairX = ease16(pairX, tX, moveStep);
  pairY = ease16(pairY, tY, moveStep);
  ePX = ease8(ePX, tPX, 1);
  ePY = ease8(ePY, tPY, 1);

  if (sad) {
    drawSadFace(now);
    return;
  }

  int h = EYE_H;
  if (allowBlink) {
    if (!blinking && now >= nextBlinkAt) {
      blinking = true;
      blinkStart = now;
    }
    if (blinking) {
      unsigned long t = now - blinkStart;
      if (t >= BLINK_MS) {
        blinking = false;
        nextBlinkAt = now + random(2500, 5500);
      } else {
        unsigned long half = BLINK_MS / 2;
        int b = (t < half) ? (int)(t * (EYE_H - 3) / half)
                           : (int)((BLINK_MS - t) * (EYE_H - 3) / half);
        h = EYE_H - b;
      }
    }
  } else {
    blinking = false;
  }

  if (pairY > -EYE_H) {
    int cy = pairY + yOff;
    drawBoxEye(pairX - EYE_GAP / 2, cy, h, ePX, ePY, glare);
    drawBoxEye(pairX + EYE_GAP / 2, cy, h, ePX, ePY, glare);
  }

  if (present) {
    int oy = map(pairY, CENTER_Y, -30, 64, 0);
    oy = constrain(oy, 0, 64);
    if (oy < 64) drawTimerLayer(oy, now);
  }

  if (bottomText != nullptr) {
    display.setTextSize(1);
    printCentered(bottomText, 50);
  }
}

void drawStats() {
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print(F("STATS "));
  display.print(statsPage + 1);
  display.print(F("/4  wave=next"));

  display.setCursor(0, 16);
  switch (statsPage) {
    case 0:
      display.print(F("Today"));
      display.setTextSize(2);
      display.setCursor(0, 30);
      printTime(todayMs);
      break;
    case 1:
      display.print(F("Sessions today"));
      display.setTextSize(2);
      display.setCursor(0, 30);
      display.print(data.sessionsToday);
      display.setTextSize(1);
      display.setCursor(0, 54);
      display.print(F("All time: "));
      display.print(data.totalSessions);
      break;
    case 2:
      display.print(F("Best session ever"));
      display.setTextSize(2);
      display.setCursor(0, 30);
      printTime(data.bestSec * 1000UL);
      break;
    default:
      display.print(F("Daily goal"));
      display.setTextSize(2);
      display.setCursor(0, 30);
      display.print(data.goalMin);
      display.print(F(" min"));
      display.setTextSize(1);
      display.setCursor(0, 54);
      display.print(goalPct());
      display.print(F("% done"));
      break;
  }
}

void drawScreen(unsigned long now) {
  if (now - lastDraw < DRAW_INTERVAL_MS) return;
  lastDraw = now;

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  if (now < daySummaryUntil) drawDaySummary();
  else if (now < statsUntil) drawStats();
  else drawScene(now);

  display.display();
}

// ===================== Setup / loop =====================
void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  digitalWrite(TRIG_PIN, LOW);
  randomSeed(analogRead(A0));

  PCICR  |= _BV(PCIE0);
  PCMSK0 |= _BV(PCINT2);

  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println(F("{\"t\":\"error\",\"e\":\"oled\"}"));
    while (true) {}
  }
  Wire.setClock(400000);
  display.clearDisplay();
  display.display();

  loadData();
  unsigned long now = millis();
  showMessage(F("Hi, I'm Lumi!"), now);
  excitedUntil = now + HELLO_MS;
  nextBlinkAt = now + 3000;
  playSound(SND_HELLO);
  sendEvent(F("boot"));
}

void loop() {
  unsigned long now = millis();
  readCommands(now);
  updatePresence(now);
  updateTimer(now);
  checkMidnight(now);
  updateButton(now);
  updateBuzzer(now);
  drawScreen(now);
  sendStatus(now);
  flushOut();
}
