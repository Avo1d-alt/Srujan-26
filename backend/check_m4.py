"""M4 done checks (PRD §18). Usage: python check_m4.py -> PASS/FAIL per check, exit 1 on any failure.
Runs the real app in-process against a throwaway SQLite file."""
import json
import os
os.environ.setdefault("PUMP_SCHEDULE", "0")   # these tests assume the pump runs round the clock
import re
import sys
import tempfile

os.environ["DATABASE_URL"] = ""
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "check.db")
sys.stdout.reconfigure(encoding="utf-8")

from fastapi.testclient import TestClient  # noqa: E402

import db  # noqa: E402
import network as N  # noqa: E402
import notify  # noqa: E402
from app import app  # noqa: E402
from brain import TARIFF_PER_KL  # noqa: E402
from seed import seed  # noqa: E402

notify.disable()                                   # never message a real phone from the checks (after .env loads)

failed = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    if not ok:
        failed.append(name)


def days(c, n):
    for _ in range(n):
        c.post("/api/sim", json=dict(jump_to="00:00"))


seed(db.connect())
with TestClient(app) as c:
    c.post("/api/sim", json=dict(paused=True))          # the checks drive the clock themselves

    # A1/A2 forecast
    f = c.get("/api/forecast").json()
    mapes = {"campus": f["mape_daily_pct"], **{b["id"]: c.get("/api/forecast", params=dict(building=b["id"])).json()["mape_daily_pct"]
                                               for b in N.BUILDINGS}}
    check("forecast: 7 days hourly with a band", len(f["hourly"]) == 168 and len(f["daily"]) >= 6
          and all(p["lo"] <= p["value"] <= p["hi"] for p in f["hourly"]))
    check("forecast accuracy: daily MAPE <= 15% for campus and every building", all(m <= 15 for m in mapes.values()), mapes)

    # PS03 "analyse historical consumption patterns"
    p = c.get("/api/patterns").json()
    b = {r["name"]: r for r in p["buildings"]}
    check("usage patterns: ~30 days, weekday/weekend, peaks, per-person vs norm, findings",
          p["campus"]["days"] >= 28 and len(p["daily"]) == p["campus"]["days"] and len(p["findings"]) >= 4
          and p["campus"]["weekend_litres"] < p["campus"]["weekday_litres"]
          and b["Academic 1"]["weekend_litres"] < 0.5 * b["Academic 1"]["weekday_litres"]
          and 6 <= b["Hostel A"]["peak_hour"] <= 9 and all(abs(r["vs_norm_pct"]) <= 10 for r in p["buildings"]),
          p["findings"][:2])

    # A6 scores, clean
    sc = c.get("/api/scores").json()
    check("water saving score: clean campus >= 90", sc["campus"] >= 90, f"campus {sc['campus']}")

    # A3 recommendations, A4 ₹, UI9 Telegram, in one messy scenario
    n0 = len(notify.sent)
    c.post("/api/inject", json=dict(type="leak", target="S2", magnitude=25))
    c.post("/api/inject", json=dict(type="tap_left_open", target="4", magnitude=6))
    c.post("/api/supply", json=dict(limit=0.6, fair=False))
    days(c, 1)
    c.post("/api/sim", json=dict(jump_to="03:00"))
    recs = c.get("/api/recommendations").json()
    kinds = {r["kind"] for r in recs}
    numbered = all(re.search(r"\d", r["text"]) for r in recs)
    named = sum(1 for r in recs if r["building"] or any(b["name"] in r["text"] for b in N.BUILDINGS))
    check("recommendations: >= 5 kinds, every one has a number, most name a building",
          len(kinds) >= 5 and numbered and named >= 4, sorted(kinds))
    for r in recs[:6]:
        print("      ", r["kind"], "|", r["text"], f"(₹{r['rupees_per_month']}/month)" if r["rupees_per_month"] else "")
    alerts = c.get("/api/alerts").json()
    leak = next((a for a in alerts if a["type"] == "leak" and a["location"] == "S2"), None)
    check("₹ = litres / 1000 x tariff", leak and abs(leak["rupees_lost"] - leak["litres_lost"] / 1000 * TARIFF_PER_KL) < 1,
          leak and f"{leak['litres_lost']} L -> ₹{leak['rupees_lost']}")
    sc = c.get("/api/scores").json()
    check("score drops for the leaking building", sc["buildings"]["2"]["score"] <= 70, sc["buildings"]["2"])
    sent = notify.sent[n0:]
    high = [a for a in alerts if a["severity"] in ("critical", "high")]
    check("Telegram: one message per high/critical alert, none for lower ones",
          len(sent) == len(high) and len(high) < len(alerts), f"{len(sent)} sent, {len(alerts)} alerts")
    if sent:
        print("       telegram text:", sent[0].replace("\n", " / "))

    # A5 fair supply: same shortage, nearest-first vs fair
    res = {}
    for fair in (False, True):
        c.post("/api/reset")
        c.post("/api/sim", json=dict(paused=True))
        c.post("/api/supply", json=dict(limit=0.7, fair=fair))
        days(c, 4)
        idx = c.get("/api/supply").json()["index"]
        res[fair] = {N.BUILDINGS[int(i) - 1]["name"]: v for i, v in idx.items()}
    unfair_min, fair_min = min(res[False].values()), min(res[True].values())
    spread = lambda d: max(d.values()) - min(d.values())  # noqa: E731
    check("supply 70%, nearest-first: tail-end buildings starve", unfair_min < 0.6, res[False])
    check("fair mode shares the shortage evenly", fair_min > unfair_min + 0.2 and spread(res[True]) < spread(res[False]),
          res[True])
    c.post("/api/supply", json=dict(limit=None, fair=False))
    check("supply limit can be removed", c.get("/api/supply").json()["limit"] is None)
    check("bad supply limit -> 400", c.post("/api/supply", json=dict(limit=5)).status_code == 400)

# phone alert requests: build them with fake settings, never send
alert = dict(type="burst", severity="critical", location="ZA", location_name="Zone A pipe", rate=500.0,
             action="Closed valve V-A automatically", start="2026-12-18T10:00:00",
             explanation="Zone A pipe: sudden loss\tof 500 L/min.     Pipe burst.")
os.environ.update(WHATSAPP_TO="+919800000000:mr, 919800000001", WHATSAPP_TOKEN="t", WHATSAPP_PHONE_NUMBER_ID="123",
                  WHATSAPP_TEMPLATE="aquatwin_alert", TELEGRAM_BOT_TOKEN="b", TELEGRAM_CHAT_ID="9")
plan = notify.requests(alert)
wa = [[json.loads(r.data) for r in tries] for tries in plan if "facebook" in tries[0].full_url]
tg = [tries for tries in plan if "telegram" in tries[0].full_url]
check("phone alerts: per number in its language, template first then the same text; Telegram once",
      notify.recipients() == [("919800000000", "mr"), ("919800000001", "en")] and len(tg) == 1
      and [m[0]["to"] for m in wa] == ["919800000000", "919800000001"]
      and [m["type"] for m in wa[0]] == ["template", "text"]
      and [m[0]["template"]["language"]["code"] for m in wa] == ["mr", "en"]
      and wa[0][1]["text"]["body"] == notify.render(alert, "mr")
      and plan[0][0].full_url == "https://graph.facebook.com/v26.0/123/messages", notify.recipients())
ok = True
for lang in notify.LANGS:
    for t in ("burst", "leak", "overflow", "tank_low"):
        for loc in ("T1", "ZA", "S3", "3"):
            f = notify.fields(dict(alert, type=t, location=loc, action=None if t == "leak" else alert["action"]), lang)
            txt = notify.render(dict(alert, type=t, location=loc), lang)
            ok &= len(f) == 8 and all(v and not re.search(r"[\t\n]| {4,}", v) for v in f) and "{{" not in txt
check("8 template fields in en/hi/mr for every alert kind and place: never empty, no tabs/new lines",
      ok, notify.fields(alert, "hi")[:3])
check("same layout in the template body and the plain-text fallback",
      all(notify.BODY[l].count("{{") == 8 for l in notify.LANGS) and "₹18,000" in notify.render(alert, "en"))
notify.disable()
check("phone alerts off when nothing is configured", notify.channels() == [] and notify.requests("x") == [])

print(f"\n{'ALL PASS' if not failed else f'{len(failed)} FAILED: {failed}'}")
sys.exit(1 if failed else 0)
