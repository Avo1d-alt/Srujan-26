# AquaTwin — 5-minute demo script

Rehearse with a timer. Each step says **what to click** and **what to say**. The chaos panel is bottom-left; view tabs are top.

## Before the judges arrive (10 min)

1. Start the API (WhatsApp **on**) and the 3D app:
   ```powershell
   cd C:\srujan\aquatwin\backend; python -m uvicorn app:app --port 8000
   ```
   ```powershell
   cd C:\srujan\aquatwin\frontend; npm run dev
   ```
2. Open **http://localhost:5173** in Chrome, full screen (F11). Check `?fps` once: it should show 30+ fps.
3. **WhatsApp:** everyone whose phone should buzz sends "hi" to **+1 555 630 9610** (until Meta approves the `aquatwin_alert` template).
4. Chaos panel → **↺ Reset**, then **☀ 08:00**. Speed **12×**. Click **1 · Campus** to centre the camera.
5. Optional sanity run (API must be running **with phone alerts off**, or every check messages the team): `python demo_check.py 1`.

## The script

| Time | Click | Say |
|---|---|---|
| **0:00** | **1 · Campus** (slowly orbit) | "This is a digital twin of a campus water network: 6 buildings, a pump, 2 zones, 30 sensors, 30 days of history, running live. The blue dots are the water, and they speed up with the flow. The tanks on the roofs fill and drain as people use water." |
| **0:40** | Click a **grey sensor box** on a pipe (e.g. at the Canteen) → camera flies in → **2 · Hardware** | "Each box is real, buildable hardware: an ESP32, a flow sensor whose turbine spins with the water, a pressure sensor, an ultrasonic level sensor, and a valve the system can close itself. Left: the exact JSON it sends, and which pin each wire goes to." |
| **1:20** | **3 · Data journey** | "Every reading goes sensor → gateway → our brain with 7 detectors → NeonDB → dashboard and phone." |
| **1:50** | **1 · Campus**, then chaos **💥 Burst Zone A** | "Let's break a pipe." *(Water sprays; the Zone A pipe turns red; valve V-A turns red and closes; alarm sounds; WhatsApp buzzes.)* "Detected in the same 5-minute reading. It found **which pipe**, not just which building, and closed valve V-A by itself. The ₹ counter stopped." |
| **2:30** | Click the **Burst** alert (right) | "Every alert explains itself: the readings that triggered it, what it did, and what a person should do next." *Close.* |
| **2:50** | **↺ Reset**, then **🚽 Toilet leak Hostel B** (jumps to 02:00; the sky goes dark) | "Small leaks hide in the daytime noise. At 2 a.m. nobody should be using water, so the night-flow check catches a running toilet." *(Night-flow alert on Hostel B, with litres and ₹ per day.)* |
| **3:30** | **📟 Stuck meter Canteen** | "Sensors fail too. A stuck meter is reported as a **sensor fault**, not a fake leak, because the brain checks sensor health first." |
| **3:50** | **4 · Dashboard** | "Measured, not claimed: 100 random faults the system had never seen, 99.5% of alerts real, bursts caught the same tick. A simple threshold detector: only 58% of its alerts were real." Point at **7-day forecast** ("4% error") and **What to do**. |
| **4:20** | Dashboard → **Fair supply**: *Supply 60%*, then tick **Share fairly** | "When there isn't enough water, the tail-end buildings run dry first. Fair mode shares the shortage evenly." |
| **4:40** | Hold up a phone with the WhatsApp alert | "And the facility manager gets this on WhatsApp: in English, Hindi or Marathi. The detectors use water balance and night flow, the methods real utilities use, so this works on real meters too." |

## If something goes wrong

- **Nothing moves:** check the clock in the header is ticking. If not, press ▶ Play in the chaos panel. If it says "connecting…", restart the API.
- **Camera lost:** click the current view tab again.
- **Too many old alerts:** ↺ Reset.
- **No WhatsApp:** the recipient hasn't messaged the test number in the last 24 h. Show the in-app alert instead.
- **Total failure:** play the backup video (record one full run of this script with Win + Alt + R / Xbox Game Bar).
