# Srujan-26

## AquaTwin — Smart Water Digital Twin (PS03)

Team Sticky Notes · Srujan 2026. See [PRD.md](PRD.md) and [CONTRACT.md](CONTRACT.md).

## What it is

A digital twin of a campus water network: a pump, 2 zones, 6 buildings with rooftop tanks, and 30 virtual IoT sensors (flow, pressure, level). The twin finds leaks **down to the pipe**, catches bursts, overflows, night-time leaks and broken sensors, closes valves by itself, forecasts demand, shares water fairly in a shortage, and alerts on WhatsApp. It's shown in 3D (campus, hardware, data journey) plus a dashboard. Demo script: [DEMO.md](DEMO.md). Build notes: [REVIEW.md](REVIEW.md).

## Run it (2 terminals)

```bash
# 1. backend (Python 3.11)
cd backend
pip install -r requirements.txt
python seed.py                          # once: 30 days of history -> NeonDB (.env) or SQLite
python benchmark.py                     # once: accuracy on 100 unseen faults (dashboard card)
python -m uvicorn app:app --port 8000   # live API + WebSocket; docs at http://127.0.0.1:8000/docs

# 2. frontend (Node 22)
cd frontend
npm install
npm run dev                             # http://localhost:5173  (add ?fps for a frame counter)
```

Views: **1 · Campus** (click a grey sensor box to fly into its hardware) · **2 · Hardware** · **3 · Data journey** · **4 · Dashboard** (tabs: Overview with a live 2D network map, Usage patterns, Forecast & actions, Fair supply, Detection accuracy; plus a printable report, a projector theme and English / हिंदी / मराठी labels). The **chaos panel** (bottom-left) breaks things on purpose. Click any alert for its full story.

## Checks

```bash
cd backend
python check_m1.py   # simulator: realistic curves, water balance, every fault moves the right meters
python check_m2.py   # brain: 0 false alarms on 30 clean days, right type + place for every fault
python check_m3.py   # API: every endpoint, WebSocket, < 5 s alert, reset, jump
python check_m4.py   # insights: forecast error <= 15%, recommendations, fair supply, phone alerts (never sent)
python demo_check.py # rehearses DEMO.md twice against the running API (run the API with phone alerts off)
```

## Architecture

```
simulator.py ─tick─► brain.py (7 detectors + auto valves) ─► insights.py (forecast, tips, fair supply)
      ▲                        │                                   │
      └── chaos / valves ── app.py (FastAPI + WebSocket) ──► NeonDB (background writer)   notify.py ─► WhatsApp
                                     │ one message per tick
                          frontend: React Three Fiber 3D views + Recharts dashboard
```

## Phone alerts (optional): WhatsApp and Telegram

High and critical alerts go to every channel set in `.env` (see `.env.example`). The server prints `phone alerts: ...` at startup. Test your settings with `python notify.py`, which sends one test alert and prints each service's reply.

### WhatsApp (Meta Cloud API, free test number)

Steps follow Meta's current pages ("WhatsApp Cloud API Get Started" and "Access tokens").

**A. Create the app**
1. Open **https://developers.facebook.com/apps** and click **Create App**.
2. Enter an app name (e.g. `AquaTwin`) and your email → **Next**.
3. Pick the use case **"Connect with customers through WhatsApp"** → **Next**.
4. Select a business portfolio, or create one (any name).
5. On the "publishing requirements" screen click **Next**, then **Create app**.
6. You land on **Customize use case → Connect on WhatsApp → Quickstart**.

**B. Get the test number and send the first message**
1. On Quickstart click **Start using the API**. This opens **API Setup** (also in the left menu under the WhatsApp use case).
2. If asked, connect a WhatsApp account: pick one from the dropdown or click **Create a WhatsApp Business account**.
3. Click **Generate access token**. This is a temporary token that expires within hours; it's fine for the first test.
4. **From:** pick the test number. Its **Phone number ID** is shown with it on this page → copy it into `WHATSAPP_PHONE_NUMBER_ID`.
5. **To:** open the dropdown and add your own WhatsApp number. WhatsApp sends you a code; enter it to verify. Repeat for each phone that should get alerts.
6. Click **Send message**. You get a "hello world" WhatsApp message. **Reply "hi" to it.** That opens the 24 h window in which our alerts are delivered.

**C. Token that doesn't run out (do this before the demo)**
1. Open **https://business.facebook.com/latest/settings** → **System users** in the sidebar.
2. Click **Add+** → enter a name → role **Admin** → create.
3. Select the new system user → **Assign assets**:
   - your **app** → under *Full control* switch on **Manage app**;
   - your **WhatsApp account** → under *Full control* switch on **Manage WhatsApp Business accounts**;
   - click **Assign assets**.
4. Click **Generate token**, select your app, and choose the **longest expiry offered (never)**.
5. Tick the permissions `business_management`, `whatsapp_business_messaging`, `whatsapp_business_management`. Type "business" in the search box to find them.
6. **Generate token** → copy it into `WHATSAPP_TOKEN`. It's only shown once.

**D. Fill `.env` and test**
```
WHATSAPP_TOKEN=EAAG...
WHATSAPP_PHONE_NUMBER_ID=1234567890
WHATSAPP_TO=919812345678
```
Numbers start with the country code, with no `+` or spaces; separate several numbers with commas. Then run `python notify.py` in `backend/`. You should see `OK graph.facebook.com: {...}` and get a TEST alert on WhatsApp. Restart the server afterwards.

**The alert message: `aquatwin_alert` template, in English, Hindi and Marathi.**

```
🚨 *AquaTwin water alert*

*Problem:* Pipe burst
*Where:* Zone A pipe
*Severity:* CRITICAL
*Water wasted:* 500 litres/min (about ₹18,000 per day)
*Action taken:* Closed valve V-A automatically
*What to do:* Send the repair team. Reopen the valve only after the repair.

Detected at 10:05. Open the AquaTwin dashboard for live details.
```

- **Language per phone:** add `:hi` or `:mr` after a number, e.g. `WHATSAPP_TO=919812345678:mr,919898765432:hi,919811111111` (no suffix = English). Every field is translated: problem, place and building names, severity, action, what to do.
- **Template vs plain text:** plain WhatsApp text only arrives within 24 h of your last message to the test number (Meta accepts it, then drops it silently). An **approved template** arrives any time. With `WHATSAPP_TEMPLATE=aquatwin_alert` and `WHATSAPP_WABA_ID` (the "Messaging account ID") in `.env`, each alert goes as the template first and falls back to the *same layout* as plain text if Meta refuses it (e.g. still pending).
- **Commands** (in `backend/`):
  - `python notify.py`: shows the template approval status per language, then sends a test alert to every number.
  - `python notify.py --all-langs`: sends the test in all 3 languages.
  - `python notify.py --create-templates`: submits the template to Meta again, e.g. after changing the wording in `notify.py`. Meta may need a new template name for changed wording.
- **Until the status says APPROVED, reply "hi" to the test number on demo morning.**

### Telegram

Create a bot with @BotFather and send it one message. Put the token and your chat id (from `https://api.telegram.org/bot<token>/getUpdates`) in `.env`.

## Credits

Building models: **City Kit (Commercial) 2.1 by Kenney** (www.kenney.nl), CC0 public domain, from the OpenGameArt mirror. Licence in `frontend/public/models/kenney/License.txt`. Hardware view models, all licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), from Sketchfab, unmodified apart from scaling:
- "ESP32" by davydtovstyj: https://sketchfab.com/3d-models/esp32-78c2b5a932a1463bbc6e8ada630a0545
- "HC-SR04" by peddintiudaykiran176: https://sketchfab.com/3d-models/hc-sr04-e8a6adcef8fd4f45bf27b8d7718ed489
- "Single Channel Relay Module" by peddintiudaykiran176: https://sketchfab.com/3d-models/single-channel-relay-module-50e119a125544c7aa447ac254015594f
- "SSD1306 OLED Screen 128x32 (i2c Version)" by Jamie Hamel-Smith (jamie3d): https://sketchfab.com/3d-models/ssd1306-oled-screen-128x32-i2c-version-7c6f63e7a62b4b2a895b52778426a7ed

All other 3D parts are drawn in code.
