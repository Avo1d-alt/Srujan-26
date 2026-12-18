"""Accuracy proof (PRD E1–E3). Usage: python benchmark.py [n_scenarios]

Warm up once on the 30-day history, then for each scenario: copy that state, reseed the noise,
inject one random fault, run 48 h, and score every alert against the fault's ground-truth label.
Clean scenarios (no fault) measure false alarms per day. A naive "flow above its usual maximum"
detector sees the same readings, for comparison (E2).
"""
import copy
import random
import sys
import time
from collections import defaultdict, deque
from datetime import timedelta
from statistics import mean

import network as N
from brain import SEGMENTS, Brain
from simulator import Simulator

RUN_H = 48
FAULT_TYPES = ["leak", "burst", "overflow", "tap_left_open", "sensor_fault"]
DURATION_H = {"leak": 24, "burst": 2, "overflow": 6, "tap_left_open": 24, "sensor_fault": 3}
MATCH = {"leak": {"leak"}, "burst": {"burst", "leak"}, "overflow": {"overflow"},
         "tap_left_open": {"night_flow", "waste"}, "sensor_fault": {"sensor_fault"}}


def random_fault(rng):
    typ = rng.choice(FAULT_TYPES)
    if typ in ("leak", "burst"):
        return dict(type=typ, target=rng.choice(list(N.PIPES)),
                    magnitude=rng.uniform(5, 40) if typ == "leak" else rng.uniform(300, 600))
    if typ in ("overflow", "tap_left_open"):
        return dict(type=typ, target=rng.choice(N.BUILDINGS)["id"],
                    magnitude=rng.uniform(2, 15) if typ == "tap_left_open" else None)
    return dict(type=typ, target=rng.choice(N.SENSORS)["id"], kind=rng.choice(["flatline", "spike", "dropout"]))


def fault_places(f):
    """Locations and sensors that an alert about this fault may name."""
    t = f["target"]
    if f["type"] in ("leak", "burst"):
        return {t}, set(SEGMENTS[t]["sensors"])
    if f["type"] in ("overflow", "tap_left_open"):
        return {t, "S" + t}, {"B" + t, "C" + t, "L" + t}
    return {t}, {t}


class Naive:
    """Baseline for comparison: a meter above its 30-day maximum for 3 ticks = alert at that meter's place."""
    PLACE = {"M0": "T1", "Z1": "ZA", "Z2": "ZB", **{f"B{b['id']}": "S" + b["id"] for b in N.BUILDINGS},
             **{f"C{b['id']}": b["id"] for b in N.BUILDINGS}}

    def __init__(self, history):
        self.max = {s: max(v for r in history if (v := r[s]) is not None) for s in self.PLACE}
        self.run, self.alerts, self.open = defaultdict(int), [], set()

    def observe(self, ts, r):
        for s, place in self.PLACE.items():
            hit = r[s] is not None and r[s] > self.max[s]
            self.run[s] = self.run[s] + 1 if hit else 0
            if self.run[s] >= 3 and s not in self.open:
                self.open.add(s)
                self.alerts.append(dict(type="any", location=place, sensors=[s], start=ts))
            elif not hit:
                self.open.discard(s)


def score(alerts, fault, naive=False, isolated=False):
    """-> (detected, minutes to detect, n alerts related to the fault, n false alarms).
    A low tank after our own auto-isolation is a consequence of the fault, not a false alarm."""
    if fault is None:
        return None, None, 0, len(alerts)
    locs, sens = fault_places(fault)
    end = (fault["end"] or fault["start"]) + timedelta(hours=6)
    related = [a for a in alerts if (isolated and a["type"] == "tank_low") or (fault["start"] <= a["start"] <= end
               and (a["location"] in locs or sens & set(a["sensors"])))]
    hits = [a for a in related if naive or a["type"] in MATCH[fault["type"]]]
    ttd = (min(a["start"] for a in hits) - fault["start"]).total_seconds() / 60 if hits else None
    return bool(hits), ttd, len(related), len(alerts) - len(related)


def run(n=100, n_clean=20, seed=1000, verbose=True):
    t0 = time.time()
    sim = Simulator()
    brain, hist = Brain(sim), deque(maxlen=N.HISTORY_TICKS)
    while sim.t < N.LIVE_START:
        ts, r = sim.step()
        brain.observe(ts, r)
        hist.append(r)
    warm = (sim, brain)
    per = defaultdict(lambda: dict(n=0, hit=0, ttd=[], naive_hit=0, naive_ttd=[]))
    tot = dict(rel=0, fp=0, naive_rel=0, naive_fp=0, clean_fp=0, naive_clean_fp=0, clean_days=0)
    for i in range(n + n_clean):
        rng = random.Random(seed + i)
        s, b = copy.deepcopy(warm)
        s2 = copy.deepcopy(sim)                    # naive gets its own twin: no auto-response helping it
        for x in (s, s2):
            x.rng, x.frng = random.Random(seed + i), random.Random(seed + i + 1)
        nv = Naive(hist)
        stop = s.t + timedelta(hours=RUN_H)
        inject_at = s.t + timedelta(minutes=N.DT_MIN * rng.randrange(24, 288))
        spec = random_fault(rng) if i < n else None
        fault = None
        while s.t < stop:
            if spec and fault is None and s.t >= inject_at:
                fault = s.inject(**spec, duration_min=DURATION_H[spec["type"]] * 60)
                s2.inject(**spec, duration_min=DURATION_H[spec["type"]] * 60)
            b.observe(*s.step())
            nv.observe(*s2.step())
        new_alerts = [a for a in b.alerts if a["start"] >= N.LIVE_START]
        hit, ttd, rel, fp = score(new_alerts, fault, isolated=bool(b.actions))
        if fault and not hit and verbose:
            print("  missed:", spec)
        if fp and verbose:
            print("  false alarm:", spec, [(a["type"], a["location"], str(a["start"])) for a in new_alerts])
        nhit, nttd, nrel, nfp = score(nv.alerts, fault, naive=True)
        if fault:
            p = per[fault["type"]]
            p["n"] += 1
            p["hit"] += hit
            p["naive_hit"] += nhit
            ttd is not None and p["ttd"].append(ttd)
            nttd is not None and p["naive_ttd"].append(nttd)
            tot["rel"] += rel
            tot["fp"] += fp
            tot["naive_rel"] += nrel
            tot["naive_fp"] += nfp
        else:
            tot["clean_fp"] += fp
            tot["naive_clean_fp"] += nfp
            tot["clean_days"] += RUN_H / 24
    rows = {t: dict(n=p["n"], recall=round(p["hit"] / p["n"], 3),
                    mean_ttd_min=round(mean(p["ttd"])) if p["ttd"] else None,
                    naive_recall=round(p["naive_hit"] / p["n"], 3),
                    naive_mean_ttd_min=round(mean(p["naive_ttd"])) if p["naive_ttd"] else None)
            for t, p in sorted(per.items())}
    prec = lambda rel, fp: round(rel / (rel + fp), 3) if rel + fp else None  # noqa: E731
    res = dict(scenarios=n, clean_scenarios=n_clean, per_type=rows,
               precision=prec(tot["rel"], tot["fp"] + tot["clean_fp"]),
               naive_precision=prec(tot["naive_rel"], tot["naive_fp"] + tot["naive_clean_fp"]),
               false_alarms_per_day=round((tot["fp"] + tot["clean_fp"]) / ((n * RUN_H / 24) + tot["clean_days"]), 3),
               naive_false_alarms_per_day=round((tot["naive_fp"] + tot["naive_clean_fp"]) / ((n * RUN_H / 24) + tot["clean_days"]), 3),
               seconds=round(time.time() - t0, 1))
    if verbose:
        print(f"{'fault':<15}{'n':>4}{'recall':>9}{'detect (min)':>14}   |  {'naive recall':>12}{'naive detect':>14}")
        for t, x in rows.items():
            print(f"{t:<15}{x['n']:>4}{x['recall']:>9.0%}{str(x['mean_ttd_min']):>14}   |  "
                  f"{x['naive_recall']:>12.0%}{str(x['naive_mean_ttd_min']):>14}")
        print(f"\nprecision {res['precision']}  (naive {res['naive_precision']})   "
              f"false alarms/day {res['false_alarms_per_day']}  (naive {res['naive_false_alarms_per_day']})   "
              f"{res['seconds']}s")
    return res


if __name__ == "__main__":
    import db
    # python benchmark.py [n_scenarios] [seed]   (seed 7000 = the fresh set we quote: never used for tuning)
    res = run(int(sys.argv[1]) if len(sys.argv) > 1 else 100, seed=int(sys.argv[2]) if len(sys.argv) > 2 else 7000)
    rid = db.insert_benchmark(db.connect(), time.strftime("%Y-%m-%dT%H:%M:%S"), res)
    print(f"saved as benchmark run {rid} ({'NeonDB' if db.is_pg() else 'SQLite'})")
