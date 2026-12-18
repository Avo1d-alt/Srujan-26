"""Rehearse the demo script (DEMO.md) against the RUNNING API, twice in a row, with no manual fixes (PRD M6).
Usage (API running on :8000):  python demo_check.py [rounds]      -> PASS/FAIL per step, exit 1 on any failure.
Start the API with phone alerts off for rehearsals, or every run messages the team:
  $env:WHATSAPP_TO=""; python -m uvicorn app:app --port 8000
"""
import json
import sys
import time
import urllib.request

API = "http://127.0.0.1:8000"
failed = []


def call(path, body=None):
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"}, method="GET" if body is None else "POST")
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)


def wait_for(pred, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        hit = pred()
        if hit:
            return hit, time.time() - t0
        time.sleep(0.2)
    return None, time.time() - t0


def check(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'}  {name}  {detail}")
    if not ok:
        failed.append(name)


def alerts(kind=None, loc=None):
    return [a for a in call("/api/alerts") if (kind is None or a["type"] == kind) and (loc is None or a["location"] == loc)]


def rehearse():
    call("/api/reset", {})
    call("/api/sim", dict(speed=12, paused=False, jump_to="10:00"))
    st = call("/api/state")
    check("0:00 campus running, all normal", not st["open_alerts"] and len(st["readings"]) == 30, st["sim_time"])

    t0 = time.time()
    call("/api/inject", dict(type="burst", target="ZA"))
    hit, _ = wait_for(lambda: alerts("burst", "ZA"), 5)
    secs = time.time() - t0
    check("1:50 burst Zone A -> critical alert in < 5 s", bool(hit), f"{secs:.2f}s")
    st = call("/api/state")
    check("     ...valve V-A closed automatically", st["valves"]["V-A"] == "CLOSED" and hit and hit[0]["status"] == "mitigated")
    det = call(f"/api/alerts/{hit[0]['id']}") if hit else {}
    check("     ...alert detail has trigger history", len(det.get("history", {}).get("Z1", [])) > 10)

    call("/api/reset", {})
    call("/api/inject", dict(type="tap_left_open", target="2", magnitude=6))
    call("/api/sim", dict(jump_to="02:00"))
    hit, secs = wait_for(lambda: alerts("night_flow", "2"), 8)
    check("2:50 toilet leak Hostel B + jump 02:00 -> night-flow alert", bool(hit), f"{secs:.1f}s after the jump")
    recs = call("/api/recommendations")
    check("     ...with a recommendation naming Hostel B", any("Hostel B" in r["text"] for r in recs))

    call("/api/reset", {})
    call("/api/sim", dict(jump_to="10:00"))
    call("/api/inject", dict(type="sensor_fault", target="C3", kind="flatline"))
    hit, secs = wait_for(lambda: alerts("sensor_fault", "C3"), 6)
    time.sleep(1.5)
    water = [a for a in alerts() if a["type"] != "sensor_fault"]
    check("3:30 stuck meter C3 -> sensor fault, NOT a leak", bool(hit) and not water, f"{secs:.1f}s, water alerts: {len(water)}")

    sc = call("/api/score")
    f = call("/api/forecast")
    check("3:50 accuracy + forecast + recommendations ready",
          sc["precision"] > 0.9 and f["mape_daily_pct"] is not None and len(call("/api/recommendations")) >= 2,
          f"precision {sc['precision']}, MAPE {f['mape_daily_pct']}%")
    call("/api/reset", {})
    call("/api/sim", dict(jump_to="10:00"))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 2
    for i in range(rounds):
        print(f"Rehearsal {i + 1}/{rounds}")
        rehearse()
    print(f"\n{'ALL PASS' if not failed else f'{len(failed)} FAILED: {failed}'} ({rounds} rehearsals, no manual fixes)")
    sys.exit(1 if failed else 0)
