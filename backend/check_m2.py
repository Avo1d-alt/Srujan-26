"""M2 done checks (PRD §18). Usage: python check_m2.py -> PASS/FAIL per check, exit 1 on any failure."""
import os
import sys
import tempfile
from datetime import timedelta

os.environ["DATABASE_URL"] = ""
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "check.db")

import benchmark  # noqa: E402
import db  # noqa: E402
import network as N  # noqa: E402
from brain import Brain, public  # noqa: E402
from simulator import Simulator  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")
failed = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    if not ok:
        failed.append(name)


# 1. clean history -> no alerts at all
sim = Simulator()
brain = Brain(sim)
while sim.t < N.LIVE_START:
    brain.observe(*sim.step())
check("30 clean days -> 0 alerts", not brain.alerts, f"{len(brain.alerts)} alerts")
WARM = (sim, brain)


def scenario(at_hour, ticks, **fault):
    import copy
    s, b = copy.deepcopy(WARM)
    s.run_until(N.LIVE_START + timedelta(hours=at_hour))   # a time gap for the brain: it must cope (jump_to in M3)
    s.inject(**fault)
    for _ in range(ticks):
        b.observe(*s.step())
    return s, b


def kinds(b):
    return [(a["type"], a["location"]) for a in b.alerts]


# 2. each fault -> right type AND right place
s, b = scenario(0, 24, type="leak", target="ZA", magnitude=20)
check("leak on ZA -> leak alert at ZA, nothing else", kinds(b) == [("leak", "ZA")], kinds(b))
s, b = scenario(0, 24, type="leak", target="S4", magnitude=15)
check("leak on S4 (service pipe) -> leak alert at S4", kinds(b) == [("leak", "S4")], kinds(b))
s, b = scenario(10, 3, type="burst", target="ZA")
a = b.alerts[0] if b.alerts else {}
act = b.actions[0] if b.actions else {}
check("burst on ZA -> critical burst alert at ZA", kinds(b)[:1] == [("burst", "ZA")] and a.get("severity") == "critical", kinds(b))
check("burst -> V-A closed automatically in the same tick", act.get("target") == "V-A" and act.get("ts") == a.get("start")
      and s.valves["V-A"] == "CLOSED" and a.get("status") == "mitigated", act)
s, b = scenario(2, 3, type="burst", target="T1")
check("burst on trunk at night -> burst at T1 + pump stopped", kinds(b)[:1] == [("burst", "T1")] and not s.pump_on, kinds(b))
s, b = scenario(8, 96, type="overflow", target="3")
check("overflow on 3 -> overflow alert + V-3 closed", ("overflow", "3") in kinds(b) and s.valves["V-3"] == "CLOSED", kinds(b))
s, b = scenario(0, 60, type="tap_left_open", target="1", magnitude=8)
check("tap left open in Hostel A -> night_flow at 1 by 02:30", ("night_flow", "1") in kinds(b), kinds(b))
s, b = scenario(8, 24, type="sensor_fault", target="C2", kind="flatline")
check("flatlined C2 -> sensor fault, NOT a leak", kinds(b) == [("sensor_fault", "C2")], kinds(b))
s, b = scenario(8, 12, type="sensor_fault", target="Z1", kind="dropout")
check("Z1 dropout -> sensor fault on Z1 only", kinds(b) == [("sensor_fault", "Z1")], kinds(b))
s, b = scenario(0, 24, type="leak", target="ZA", magnitude=20)
a = b.alerts[0]
check("alert carries litres + ₹ lost and an explanation",
      a["litres_lost"] > 0 and a["rupees_lost"] > 0 and "leak" in a["explanation"].lower(),
      f"{a['litres_lost']:.0f} L, ₹{a['rupees_lost']} - {a['explanation']}")

# 3. benchmark beats the naive detector
res = benchmark.run(40, 8, seed=5000, verbose=False)
ttd = lambda m: float("inf") if m is None else m  # noqa: E731
beats = all(x["recall"] >= x["naive_recall"] and (x["recall"] > x["naive_recall"]
            or ttd(x["mean_ttd_min"]) < ttd(x["naive_mean_ttd_min"])) for x in res["per_type"].values())
check("benchmark: better than naive on every fault type", beats,
      {t: (x["recall"], x["naive_recall"], x["mean_ttd_min"], x["naive_mean_ttd_min"]) for t, x in res["per_type"].items()})
check("benchmark: precision above naive, < 0.1 false alarms/day",
      res["precision"] > res["naive_precision"] and res["false_alarms_per_day"] < 0.1,
      f"precision {res['precision']} vs {res['naive_precision']}, FA/day {res['false_alarms_per_day']}")

# 4. alerts, actions and benchmark results land in the DB
conn = db.connect()
db.reset_schema(conn)
s, b = scenario(10, 6, type="burst", target="ZA")
db.upsert_alerts(conn, [public(a) for a in b.alerts])
db.upsert_alerts(conn, [public(a) for a in b.alerts])      # re-saving an open alert must not duplicate it
db.insert_actions(conn, b.actions)
db.insert_benchmark(conn, "2026-12-18T00:00:00", res)
n = [conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("alerts", "actions", "benchmark_runs")]
check("alerts / actions / benchmark rows written", n == [len(b.alerts), len(b.actions), 1], n)

print(f"\n{'ALL PASS' if not failed else f'{len(failed)} FAILED: {failed}'}")
sys.exit(1 if failed else 0)
