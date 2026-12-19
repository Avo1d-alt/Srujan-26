"""Focused reliability regressions. Run: python -m unittest test_regressions.py"""
import asyncio
import os
os.environ.setdefault("PUMP_SCHEDULE", "0")   # these tests assume the pump runs round the clock
import tempfile
import unittest
from datetime import timedelta
from unittest.mock import patch

import db
import network as N
from insights import Insights
from simulator import Simulator


class PhysicsTests(unittest.TestCase):
    def test_tanks_only_gain_from_delivered_water(self):
        sim = Simulator()
        for mode in ('pump', 'zone', 'building', 'quality'):
            sim = Simulator()
            if mode == 'pump': sim.pump_on = False
            if mode == 'zone': sim.valves['V-A'] = 'CLOSED'
            if mode == 'building': sim.valves['V-1'] = 'CLOSED'
            if mode == 'quality': sim.quality_open = False
            before = dict(sim.level)
            sim.step()
            self.assertEqual(sim.truth['inflow']['1'], 0)
            self.assertLessEqual(sim.level['1'], before['1'])
            for b in N.BUILDINGS:
                i = b['id']
                expected = before[i] + (sim.truth['inflow'][i] - sim.truth['true']['C' + i] - sim.truth['spill'][i]) * N.DT_MIN
                self.assertAlmostEqual(sim.level[i], expected)

    def test_default_supply_reaches_both_zones_under_shortage(self):
        sim = Simulator()
        self.assertTrue(sim.fair)
        sim.supply_limit = .6
        sim.step()
        self.assertTrue(all(v > 0 for v in sim.truth['inflow'].values()))
        shares = [sim.truth['inflow'][b['id']] / sim.recent_use[b['id']] for b in N.BUILDINGS]
        self.assertAlmostEqual(min(shares), max(shares))

    def test_invalid_faults_are_rejected(self):
        for args in [dict(type='leak', target='ZA', magnitude=-1),
                     dict(type='leak', target='ZA', magnitude=float('nan')),
                     dict(type='supply_cut', magnitude=1.1),
                     dict(type='overflow', target='1', duration_min=-5)]:
            with self.assertRaises(ValueError):
                Simulator().inject(**args)

    def test_zero_use_patterns(self):
        ins = Insights()
        for b in N.BUILDINGS:
            ins.hourly[b['id']] = [(N.START + timedelta(hours=i), 0.0) for i in range(24 * 30)]
        out = ins.patterns()
        self.assertEqual(out['campus']['avg_litres_day'], 0)
        self.assertTrue(all(b['night_share_pct'] == 0 for b in out['buildings']))

    def test_sqlite_url(self):
        with tempfile.TemporaryDirectory() as path:
            with patch.dict(os.environ, DATABASE_URL=f'sqlite:///{path}/local.db'):
                self.assertFalse(db.is_pg())
                with db.connect() as conn:
                    self.assertEqual(conn.execute('SELECT 1').fetchone()[0], 1)


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_events_are_delivered_once_while_paused(self):
        from app import Twin
        twin = Twin.__new__(Twin)
        twin.last = {'sim_time': N.START.isoformat(), 'readings': {}}
        twin.speed, twin.paused = 60, True
        twin.pending_alerts, twin.pending_actions = [{'id': 42}], [{'id': 7}]
        twin.message = lambda *args: dict(paused=True, speed=60)
        frames = []
        async def capture(msg):
            frames.append(msg)
        twin.broadcast = capture
        task = asyncio.create_task(twin.broadcaster())
        await asyncio.sleep(0.36)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        self.assertGreaterEqual(len(frames), 2)
        self.assertLessEqual(len(frames), 3)
        self.assertEqual(sum(len(m['new_alerts']) for m in frames), 1)
        self.assertEqual(sum(len(m['new_actions']) for m in frames), 1)
        self.assertTrue(all(m['paused'] for m in frames))


if __name__ == '__main__':
    unittest.main()
