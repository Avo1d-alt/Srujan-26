"""Rebuild the database with 30 clean days of history (PRD S7, N4). Usage: python seed.py"""
import time

import db
import network as N
from simulator import Simulator


def seed(conn):
    t0 = time.time()
    db.reset_schema(conn)
    db.insert_sensors(conn, N.SENSORS)
    sim, rows = Simulator(), []
    for _ in range(N.HISTORY_TICKS):
        ts, r = sim.step()
        iso = ts.isoformat()
        rows.extend((iso, k, v) for k, v in r.items())
    db.insert_readings(conn, rows)
    db.insert_faults(conn, sim.log)                  # empty for clean history; kept for the contract
    return len(rows), time.time() - t0


if __name__ == "__main__":
    n, secs = seed(db.connect())
    print(f"seeded {n:,} readings ({N.HISTORY_DAYS} days x {len(N.SENSORS)} sensors) "
          f"into {'NeonDB' if db.is_pg() else 'SQLite'} in {secs:.1f}s")
