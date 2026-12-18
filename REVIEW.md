# Module reviews

## M1 — Core Twin — reviewed at hour ~1

**Done checks: 28/28 passed** (`python backend/check_m1.py`)
- 30 days × 30 sensors = 259,200 readings seeded into SQLite in 2.7 s.
- Curves: hostel morning peak 58.8 vs afternoon 20.8 L/min; night 3.2 L/min (not zero); academic weekends 6.2 vs 25.1 L/min on weekdays.
- Clean data: no tank above 100%, no spill, never level ≥ 98% with the inlet flowing (the old false-overflow bug is gone), taps never run dry.
- Water balance error at every level: ≤ 0.06% (meter noise only).
- Each fault type moves exactly the meters it should (leak on ZA: Z1 +20, buildings +0.0). Burst pressure drop: T1 −0.69 bar, ZA −2.19 bar.
- Same seed → identical data.

**Keep**
- Faults use their own random generator, so a run with a fault differs from the clean run *only* by the fault. This makes the M2 benchmark exact (twin runs).
- The network is a config file (`network.py`), not DB tables. It never changes at runtime, and `/api/network` serves it as-is.

**Improve now (before M2)**
- [x] **NeonDB tested** (Singapore, direct connection): 259,200 rows seeded in **3.7 s**; a 7-day aggregate query takes ~290 ms.
- [ ] For M2: the **night-flow detector (D3) must read the consumption meters `C#`, not `B#`**. `B#` follows the float valve (bursts of tank filling), so night flow on `B#` is noise.
- [ ] For M2: the T1 burst drop at night (−0.69 bar) is close to the 0.5 bar rule. Use a drop *relative to the baseline for that time slot*, or lower the threshold to 0.3 bar.

**Improve later (only if time allows)**
- Leaks are not limited by the supply cap (`ponytail:` note in `simulator.py`). Add a pump curve if supply cut + burst ever shows up in the demo together.
- Demand doesn't drop when pressure drops (no pressure-dependent demand). WNTR (S12, P2) would add this.
- Sensor `drift` fault kind (slow offset) is not built; flatline, spike and dropout are.

**Cut**
- `nodes` / `pipes` DB tables (replaced by `network.py`; CONTRACT.md updated).

## M2 — Brain — reviewed at hour ~3

**Done checks: 14/14 passed** (`python backend/check_m2.py`)
- 30 clean days → **0 alerts** (no false alarms at all).
- Every fault gives the right type **and** place: leak ZA → `leak@ZA`, leak S4 → `leak@S4`, burst → `burst` (critical), overflow, tap left open → `night_flow`, flatline / dropout → `sensor_fault` only (no fake leak).
- Burst on Zone A → **V-A closed in the same tick**; burst on the trunk → pump stopped. Overflow → building valve closed.
- Alerts carry litres + ₹ lost and a plain-English explanation.

**Benchmark (100 random faults + 20 clean runs, 48 h each, saved to NeonDB as run 1):**

| Fault | Recall | Avg. time to detect | Naive recall | Naive time |
|---|---|---|---|---|
| burst | 100% | 0 min | 100% | 10 min |
| leak | 100% | 22 min | 92% | 167 min |
| overflow | 100% | 66 min | 0% | — |
| sensor fault | 88% | 34 min | 0% | — |
| tap left open | 95% | 458 min (waits for night) | 15% | 272 min |

Precision **1.0** (naive 0.57) · false alarms **0 per day** (naive 0.4 per day). The naive detector runs on its own copy of the simulator, so our automatic valve closures don't help it.

**Keep**
- Sensor health runs **first**: a faulty meter is excluded from the water balance, so a stuck meter never raises a fake leak.
- Baselines and night floors **don't learn** during alerts or while a valve is closed.
- The brain only sees meter readings, never the simulator's hidden state, so it would work the same on real meters.

**Fixed during review**
- Tank-pipe balance windows went stale after a skipped tick → false leaks. The brain now resets its short-term windows after any time gap (needed for "jump to 02:00" in M3).
- Burst after a gap had no "previous pressure" → it was classed as a leak. It now falls back to normal pressure for that time slot.
- Low-tank alerts after our own valve closure now say *which valve is closed and to reopen it after the repair*. The benchmark counts them as consequences, not false alarms.
- Pressure sensors repeated values by chance (3-decimal rounding) → fake "stuck" alerts. Stuck now = 6 identical readings, ignoring values below 1 or exactly 100%.

**Improve now (before M3)**
- [ ] M3's "jump to 02:00" should **fast-forward with the brain watching every tick** (≈ 2 s for a day), not skip. Skipping works but wipes short-term windows.

**Improve later (only if time allows)**
- R3 (stop the pump on dry run) is not built: one tank running low shouldn't shut the whole campus. D5 raises a `tank_low` alert instead. Revisit with fair supply in M4.
- "Litres saved" assumes a person would take **4 h** to isolate a fault (`MANUAL_RESPONSE_MIN`). Say this out loud in the pitch.
- Benchmark takes ~100 s; fine to run once before the demo.

**Cut**
- Isolation Forest (D8, P2): rules already give precision 1.0 with explanations judges can follow.

### M2 tuning pass — after the review

| Miss | Cause | Fix |
|---|---|---|
| Spike on `C5` (night flow ~0.6 L/min) | The spike rule ignored readings below 5 | New rule: **2+ short blips** (1–2 ticks above 2.5× the usual level, clearly normal before and after). It works at any level. A real change (tap, float valve, burst) steps up and *stays* up, so it is never a blip |
| Spike on `PR_Z2` | Spikes landed on 2 ticks in a row, so they weren't counted as separate peaks | Blips may be 1–2 ticks long |
| 5.1 L/min tap in the Workshop | Night-leak alarm floor was 5 L/min | Floor lowered to **2 L/min** (night noise is ~0.3 L/min, so it's still far above noise) |

A first version of the blip rule raised 2 false alarms on clean data at Sunday→Monday midnight: academic use steps up 4× and noise flickers around the line. Fixed with a **dead band**: readings between "normal" and "high" break a blip. Back to **0 alerts on 30 clean days**.

**Benchmark after tuning.** The benchmark now also tests taps from **2 L/min**, smaller than before.

| Set | Burst | Leak | Overflow | Sensor fault | Tap left open | Precision | False alarms/day |
|---|---|---|---|---|---|---|---|
| Same 100 scenarios as before (saved as run 2) | 100% | 100% | 100% | **100%** (was 88%) | **100%** (was 95%) | 1.0 | 0 |
| **Fresh 100 scenarios + 20 clean** (overfitting check, seed 7000) | 100% | 100% | 100% | 95% | 100% | 0.995 | 0.004 |

On the fresh set the naive detector got 83% leaks, 6% taps, precision 0.58.

**Still not caught, by design:**
- A spike on a building inlet meter (`B#`) while the float valve is shut. The meter reads 0, and 0 × anything is still 0, so there is nothing to see. It's harmless: the reading is honest.
- Leaks or taps under 2 L/min at night, and pipe leaks under ~3% of the pipe's flow during the day. Day-time pipe leaks are caught at night, when flows are low.

**Pitch numbers** (use the fresh set, it's the honest one): *"Tested on 100 random faults the system had never seen: 99.5% of alerts were real, bursts caught in the same 5-minute tick, leaks in about 20 minutes."*

## M3 — Live API — reviewed at hour ~5

**Done checks: 20/20 passed** (`python backend/check_m3.py`, real app on a throwaway SQLite)
- Every endpoint in CONTRACT.md works; bad input → 400/404, never a crash.
- WebSocket: one message per tick — 11/s at 12×, keeps up at 60×.
- **Inject burst → alert on the WebSocket in 0.01 s** (target < 5 s), with V-A closed and the action in the *same* message.
- `jump_to 02:30` fast-forwards a simulated night in **0.2 s** with the brain watching every tick, and catches the night leak on the way.
- `/api/reset` returns to a clean state without a restart; the 30-day history is kept and live rows/alerts are wiped.

**Live against NeonDB (Singapore)**

| Call | Time |
|---|---|
| `/api/network`, `/api/state` (in memory) | ~10 ms |
| `/api/readings` 2 sensors × 24 h | 2.6 s first call (connection setup), then **0.14–0.33 s** |
| `/api/readings` 30 days hourly | 0.63 s |
| `/api/alerts/{id}` with history | 0.17 s |

The burst on Zone B was mitigated, and its alert, action and ~3,450 live readings were in Neon within ~2 s. No errors in the server log.

**Keep**
- The twin runs in the API process. There is no broker, so there is nothing extra to start or break.
- DB writes go through one background thread in ~1 s batches. Neon's ~150 ms round trips never slow the twin. A failed write is logged and retried with a new connection, and the twin keeps running.
- The WebSocket message has everything the screens need (open alerts with live ₹, active faults, totals), so the frontend needs no polling.

**Improve now (before M5/M6 switch to live data)**
- [ ] Open the dashboard once before the demo: the **first** history call after Neon has been idle takes ~2.6 s (Neon wakes up and the TLS connection is set up).

**Improve later (only if time allows)**
- Not tested: a NeonDB outage mid-run. By design the writer logs the error and reconnects, but rows queued during the outage are dropped for that batch. Test by pulling the network cable during integration (M6).
- `/api/alerts` serves from memory, so alerts from before a server restart are only in the DB. Fine: a restart = a reset.
- The 60× speed send rate is limited by Windows timer resolution (~15 ms). Fine for the demo; WebSocket clients get every tick.

**Added beyond the PRD** (small, needed by the chaos panel): `/api/faults`, `/api/faults/{id}/clear`, `/api/alerts/{id}/resolve`, `/api/pump`, and multi-sensor + `res` support on `/api/readings`. CONTRACT.md updated.

## M4 — Insights — reviewed at hour ~7

**Done checks: 12/12 passed** (`python backend/check_m4.py`). M1–M3 checks still pass after the changes.

| Check | Result |
|---|---|
| Forecast accuracy (daily MAPE, backtest on the last 7 days) | campus **4.2%**, buildings 3.2–10.1% (target ≤ 15%) |
| Recommendations | 5+ kinds in a messy scenario, every one with a number, most naming a building |
| ₹ | litres / 1000 × ₹25 per kL |
| Scores | clean campus 98; building with a leak drops to 70 with the reason "-30 leak" |
| Telegram | 1 message per high/critical alert, none for medium/low ones |
| Fair supply (70% of demand, 4 days) | nearest-first: worst building **42%** served (canteen; Hostel A 98%) → fair: worst **72%** |

**How fair supply works.** Without fair mode, water reaches the buildings nearest the pump first, the "tail-end" problem in real intermittent supply. Fair mode shares the shortage in proportion to each building's recent use. The served index per building = water used ÷ normal use over the last 24 h, from meters only.

**Keep**
- The forecast is a weekday/weekend × hour profile times a trend: explainable in one sentence, and 4% error.
- Recommendations come with ₹ per month, so judges see money, not just litres.
- Telegram runs on a background thread and does nothing without a token, so it can never break the demo.

**Fixed during review**
- Fair mode first shared water by *average* need. On weekends the hostels starved (academic buildings need far less on weekends). It now shares by each building's **recent** use (1-day moving average).
- Low-tank tips said "turn on fair supply" once per building (3 repeated lines). They're now folded into one fair-supply tip that lists the low tanks.
- The forecast's first "day" was a partial 1-hour day; daily totals now include whole days only.

**Improve now**
- [ ] **Create the Telegram bot** (@BotFather), message it once, and put `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` in `.env`. The send code is untested against the real Telegram server.
- [ ] Check the real water tariff (₹25/kL is a placeholder in `brain.py`).

**Improve later (only if time allows)**
- A Telegram message is sent when an alert *starts*, so its leak rate is the first estimate (e.g. 11 L/min while the real leak is 25). Fine for "something's wrong"; the dashboard shows the settled number.
- Fair mode evens things out to 72–98%, not perfectly: Hostel A, nearest and first to refill, stays highest.
- The night-use-per-person tip only compares hostels with each other (academic night use is too small to compare).

**Cut**
- Nothing.

### M4 add-on — WhatsApp alerts (before M5)

- **WhatsApp via Meta's Cloud API** (chosen: free test number, no Twilio subscription). Telegram stays as an optional second channel. Twilio support was built, then **removed** once we chose Meta (less code).
- `notify.py` sends high and critical alerts to every number in `WHATSAPP_TO`, through one background worker (1 s apart). A failed send is logged and never breaks the twin. Messages include severity, place, explanation, automatic action and ₹ lost.
- `python notify.py` sends one test alert and prints Meta's reply, to check the settings before the demo.
- Checks: request format built with fake settings and **never sent**; no settings → nothing sent; `check_m3`/`check_m4` switch phone alerts off *after* `.env` loads, so tests never message a real phone.
- **Remember:**
  - Free text is only delivered within 24 h of the recipient's last message to the test number. Reply to it on demo morning.
  - Recipients must be added in Meta's *To* list (max 5).
  - Use a System User token (no expiry), not the 24 h one.
- [x] **Tested against Meta:** `python notify.py` → Meta accepted the message (`wamid…`) for the team lead's phone. The token is a **System User** token, valid until **16 Feb 2027**. The server prints `phone alerts: whatsapp`.
- **Delivery problem found and handled:** the first real test was accepted by Meta but never arrived, because of WhatsApp's 24-hour rule (plain text only reaches people who messaged the number in the last 24 h). The `hello_world` template *did* arrive, which confirmed the cause.
  - Fix: created the **`water_alert` UTILITY template** on the WhatsApp account (id 1518578020235327).
  - Alerts now go as this template first, with plain text as automatic fallback.
  - Status at creation: **PENDING** Meta approval. Live test: template refused (not approved yet) → plain text accepted.
  - [ ] Re-run `python notify.py` later and check it says `APPROVED` and `OK template`. Until then, reply "hi" to +1 555 630 9610 each demo morning.
- **Clearer, multilingual alerts.** The `water_alert` template is replaced by **`aquatwin_alert`**: one fact per line with bold labels. It has 8 fields: problem, where, severity, water wasted (L/min), ₹ per day, action taken, what to do, time detected.
  - Written in **English, Hindi and Marathi**; the language is chosen per phone in `WHATSAPP_TO` (`:hi` / `:mr`).
  - Fields are built from the alert's structured data and translated, including building and pipe names. The English explanation text is not passed through.
  - All 3 languages were submitted to Meta (ids 1698617321723863 en, 2100327040655097 hi, 1717126849768981 mr): **PENDING**. The test in all 3 languages went as plain text (accepted).
  - The old `water_alert` template is left on the account, unused.
  - [ ] Have a native Hindi and Marathi speaker in the team read the wording once (`python notify.py --all-langs`).

## M5 — 3D Experience — reviewed at hour ~11

**What's built** (`frontend/`, React + Vite + React Three Fiber + drei + postprocessing; every model drawn in code, no model files):
- **View 1 · Campus:**
  - W1 buildings, with windows that glow brighter with water use.
  - W2 rooftop glass tanks whose water height follows `L#`, coloured amber at ≥ 95%, red at ≥ 98%, amber when low.
  - W3 pipes with glowing water dots; dot speed follows the meter flow.
  - W4 valves whose hand-wheel turns and goes red when closed.
  - W5 pump with a spinning rotor.
  - W6 **water spray from the actual fault** (from the injected fault, shown straight away) and spill from an overflowing tank.
  - W7 clickable sensor boxes: the LED blinks on every packet, and a click flies the camera in, then opens View 2.
  - W9 live labels on every building.
  - **A pipe turns red only when the brain has an open alert for it.** So the judge sees the water first, then the system noticing.
- **View 2 · Hardware** (for the clicked node):
  - H1 ESP32 DevKit (LED blinks per packet).
  - H2 YF-S201 with a turbine spinning at the live flow.
  - H4 pressure sensor with a gauge needle on live bar.
  - H3 JSN-SR04T over a glass tank, with sound rings bouncing off the live level.
  - H5 relay (LED red/green) + H6 solenoid valve (plunger moves, coil glows when closed).
  - H8 OLED redrawn every tick.
  - H9 colour-coded wires, with a glowing pulse on each reading.
  - H7 enclosure; a mini pipe with water dots that stop when the valve closes.
  - Callouts on every part.
  - 2D side cards: **H11 live JSON packet + MQTT topic**, **H12 wiring map** (pins from PRD §8.7.3). Both collapsible.
- **View 3 · Data journey:**
  - Sensor box → Raspberry Pi gateway → glass "brain" with 7 detector slots (D1–D7) → NeonDB discs → dashboard monitor, plus phone.
  - A blue packet travels the chain every other tick.
  - A new alert lights its detector slot; slots stay tinted while alerts are open.
  - Automatic actions send a **red command packet back to the valve**, which turns.
  - High/critical alerts send a red packet to the phone, which shows a WhatsApp-style notification.
- **HUD:** view tabs, sim clock, ₹ lost, kL saved, collapsible open-alert list with live ₹, and temporary test buttons (burst, leak, overflow, jump 02:00, speed, reset). The real chaos panel is M6.

**Done checks**
- [x] Every model is bound to live WebSocket data. Built straight at L1 (code-drawn), with no separate placeholder step needed.
- [x] P0 models at L1: H1 H2 H3 H5 H6 H7 H9 H11, W1–W7, W9. Also done: H4, H8, H12, S-M1…S-M7.
- [x] Chaos burst → spray + red pipe + V-A wheel turns red, in sync with the alert (checked in the browser). Burst spray stops as soon as the valve isolates the pipe; a leak's spray keeps going.
- [~] **FPS: 29.5 measured inside the app's preview pane**, which seems capped at 30. Re-measure in Chrome on the demo laptop (target ≥ 30).
- [x] Callouts are plain English, ≤ 2 lines.
- `tsc -b` passes; no runtime errors in the console. The only console errors were WebSocket reconnects while the API restarted.

**Keep**
- The world shows the truth (spray), and the colours show detection (red pipe). This makes "it noticed" visible.
- Reading `live.msg` inside `useFrame` means no React re-render per tick: the HUD re-renders at most 4×/s, and 3D animates every frame.

**Fixed during review**
- Valve labels wrapped ("V- / A").
- 3D labels drew over the 2D panels → panels now sit above them.
- On a narrow window the overlays covered the scene → alert and hardware cards collapse when you click their title.
- Clicking a view tab again re-centres the camera (after people orbit away).

**Improve now (before M6)**
- [ ] **Phone alerts are OFF on the running API** while we test (so test bursts don't message the team). Start it normally (`python -m uvicorn app:app --port 8000`) to turn WhatsApp back on.
- [ ] Re-measure FPS in Chrome full-screen on the demo laptop.

**Improve later (only if time allows)**
- Kenney CC0 buildings instead of rounded boxes (W1 upgrade); Poly Haven ground texture (W8).
- A burst's spray lasts only one tick (the valve closes immediately). For drama, we could keep the spray for ~1 s after isolation.
- H10 power parts (P2) not built.
- The drei `Environment` preset loads an HDR from a CDN (internet needed; fine with ethernet).

### M5 polish pass

- **Day and night follow the sim clock** on the campus: the sky, fog and sun fade to night between 20:00 and 05:00 (warm light at dusk and dawn). "Jump to 02:00" visibly goes dark and the glowing water stands out. Hardware and data-journey views stay in daylight.
- **The campus reads as a place:** ~90 low-poly trees (one instanced draw), a main road with a dashed centre line, and lawns behind the buildings. All are kept clear of pipes, valves and sensor boxes. The ground is larger, so its edge never shows against the night sky.
- **Burst spray stays on screen for ~3 s** after the valve isolates the pipe (before, it lasted one tick).
- **Water dots are bigger** on every pipe (trunk 0.4, zone 0.32, service 0.26) so flow reads from the default camera.
- **FPS counter:** open `http://localhost:5173/?fps` to see drei Stats.
  - My earlier 29.5 fps reading isn't reliable: the app's preview pane throttles animation when hidden (it read 0.3 fps while hidden).
  - [ ] **Measure in Chrome on the demo laptop with `?fps`** (target ≥ 30).
- Still open: Poly Haven ground texture.

### M5 add-on — Kenney buildings

- Downloaded **Kenney City Kit (Commercial) 2.1** (CC0, licence checked inside the zip) from the OpenGameArt mirror; kenney.nl refuses scripted downloads.
- Picked one model per building:
  - Hostel A `building-j` and Hostel B `building-l` (balconied apartments);
  - Canteen `building-e` (low, shop front);
  - Academic 1 `building-k` and Academic 2 `building-i` (wide blocks);
  - Workshop `building-h`.
- 6 GLBs + 1 shared texture ≈ 1.4 MB in `frontend/public/models/kenney/`, loaded with `useGLTF` and auto-scaled to a 9 m footprint. Roof height is measured from each model, so the rooftop tank and overflow spray sit on the real roof.
- The building tint (no longer possible on textured models) is replaced by a **status ring** on the ground, pulsing amber or red when the brain flags that building. Checked live: a Canteen overflow → red ring + valve V-3 closed.
- Code-drawn tanks, labels, pipes and everything else stay as they were.

## M6 — Dashboard & Demo — reviewed at hour ~16

**What's built (frontend):**
- **4 · Dashboard:**
  - KPI strip: saving score, ₹ lost, kL saved, open alerts, next-7-day demand, detector precision.
  - 6 live building cards: use, inlet, pressure, score, tank bar, "served %" under a shortage.
  - 24 h / 30 d water-use + tank chart for the selected building.
  - 7-day forecast with its band, for the campus or one building.
  - "What to do" list with ₹ per month.
  - Accuracy table vs the simple detector.
  - Fair-supply panel: supply limit, fair toggle, served bars.
- **Chaos panel** (every view):
  - 6 presets that follow DEMO.md: burst, toilet leak + jump to 02:00, hidden leak, overflow, stuck meter, supply cut.
  - Custom fault builder; speed 1/12/60×, pause, jump to 02:00 / 08:00, reset.
  - Active faults with ✕ to stop each one.
- **Alert detail (UI3):** click any alert → explanation, facts, automatic action + litres saved, the matching recommendation, a chart of the triggering readings with the alert time marked, and "Mark as fixed".
- **Alarm sound (UI10)** on critical alerts (Web Audio, 🔔/🔕 in the header).

**Done checks**
- [x] **Full demo rehearsed twice in a row with no manual fix:** `python demo_check.py 2` → ALL PASS.
  - Burst alert 0.22 s after injection, V-A closed.
  - Night leak caught 0.6 s after the jump.
  - Stuck meter → sensor fault and 0 water alerts.
  - Accuracy, forecast and tips ready.
- [x] README: 2 terminals to start, architecture, checks, accuracy, credits. [DEMO.md](DEMO.md): click-by-click 5-minute script + "if something goes wrong".
- [x] Dashboard and full flow checked in the browser (campus → dashboard → back, chaos burst, alert detail).
- [ ] **Backup video:** record one full run of DEMO.md (Win + Alt + R). Only a person can do this.
- [ ] **Screenshots** of the normal state and the alert state for the submission.
- [ ] Submit at least 1 h before the deadline.

**Found by the rehearsal and fixed**
- **The stuck-meter step raised fake leaks:** a building inlet meter (B3) frozen at **0** while its valve was shut is physically indistinguishable from a leak upstream.
  - Fixes in `brain.py`:
    - leak calls are now held while any meter on that pipe repeats its exact reading (a stuck meter repeats at once; real readings almost never do to 3 decimals);
    - the demo uses a stuck **consumption** meter (C3), which is reported purely as a sensor fault.
  - All M2 checks still pass; 0 alerts on 30 clean days.
  - Known limit: a meter stuck at exactly 0 still looks like a leak.
- **Alert detail had no history in rehearsal 2:** live rows were still waiting to be written to Neon. The API now serves the **last 24 h from memory**: instant, no DB wait. The DB is only used for older windows.
- **Switching to the dashboard crashed React** (`removeChild`) when the 3D canvas unmounted. The canvas now stays mounted, hidden and paused, behind the dashboard.
- 3D labels drew over the alert modal → every label is capped below the 2D UI. Hover labels no longer remount on every hover.
- **The dashboard accuracy card now shows the fresh, never-tuned set** (seed 7000: precision 99.5%, simple detector 58%), which is the honest number we quote. `python benchmark.py` uses it by default.

**Known, harmless:** React dev mode logs "synchronously unmount a root" warnings from drei's 3D labels (StrictMode double-mount). They're dev-only and don't appear in a production build (`npm run build`).

## PS03 coverage check (after M6) + usage patterns

Every PS03 requirement was mapped to what's built and checked. The only weak one was **"analyse historical consumption patterns"**: history was only shown as a chart. Now fixed:
- `insights.patterns()` + `GET /api/patterns` analyse the last 30 days:
  - campus average per day, weekday vs weekend, busiest day, week-on-week trend;
  - per building: weekday/weekend use, peak hour, litres per person per day vs the norm (working-day use for non-residential buildings), share used 02:00–04:00, and trend;
  - plain-English findings (e.g. "The campus uses 162 kL on a weekday and 106 kL on a weekend day (-34%)").
- Dashboard **Usage patterns** panel: stacked daily-use chart (weekends visible as low bars), the per-building table, and the findings. Checked in the browser; the endpoint answers in ~25 ms.
- Check added to `check_m4.py`; all M4 checks pass.
- **DEMO.md reordered** around the problem statement: the burst now comes at 0:30, historical analysis gets its own step (2:40), hardware and the data journey are cut to 30 s at the end. It also has a PS03-to-timestamp coverage line for judges.
- Framing for extras (hardware view, data journey, WhatsApp, benchmark): each tied back to a PS03 requirement in the script.
