"""Tests for daemon.py — config, the leg watches and arbiters, captive detection, the loop's helpers.

Run: python3 -m unittest discover -s test
"""

import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from nexthopd import daemon as daemon_mod  # noqa: E402
from nexthopd import score  # noqa: E402
from nexthopd.daemon import (  # noqa: E402
    CHECK_DEFER_MAX_S,
    CHECK_SETTLE_S,
    DISRUPTION_AFTER_S,
    LEG_STALE_S,
    MIN_PLAUSIBLE_INFLATION,
    NOTIFY_AFTER_S,
    OUTAGE_AFTER_S,
    PEAK_FRESH_S,
    RESUME_SETTLE_S,
    UNWATCHED_AFTER_S,
    CaptiveWatch,
    Config,
    Daemon,
    LOAD_FLOOR_BPS,
    LegState,
    LegWatch,
    LocalEventArbiter,
    LookupWatch,
    WanEventArbiter,
    check_ready,
    leg_state)
from nexthopd.net import trace_verdict  # noqa: E402
from nexthopd.probes import Series as probes_Series  # noqa: E402
from nexthopd.store import Store  # noqa: E402
from support import REPO, run_now, FakeStore, _FakeDaemonForDisruption  # noqa: E402


class ConfigValidation(unittest.TestCase):
    def make(self, payload):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        cfg = Config(Path(d.name))
        cfg.path.write_text(payload)
        cfg.refresh()
        return cfg

    def test_out_of_range_values_fall_back_to_defaults(self):
        cfg = self.make('{"throughputWindowS": 999999999, "probeIntervalMs": 1,'
                        ' "historyDays": -5}')
        self.assertEqual(cfg["throughputWindowS"], 3)
        self.assertEqual(cfg["probeIntervalMs"], 500)
        self.assertEqual(cfg["historyDays"], 7)

    def test_wrong_types_rejected(self):
        cfg = self.make('{"probeIntervalMs": "500", "contentSpeed": "yes",'
                        ' "peakEngine": "evil"}')
        self.assertEqual(cfg["probeIntervalMs"], 500)
        self.assertEqual(cfg["contentSpeed"], True)
        self.assertEqual(cfg["peakEngine"], "Auto")

    def test_anchor_charset_enforced(self):
        cfg = self.make('{"internetAnchor": "1.1.1.1; rm -rf /"}')
        self.assertEqual(cfg["internetAnchor"], "1.1.1.1")
        cfg2 = self.make('{"internetAnchor": "ping.example-host.net"}')
        self.assertEqual(cfg2["internetAnchor"], "ping.example-host.net")

    def test_oversized_file_ignored(self):
        cfg = self.make('{"historyDays": 30, "pad": "' + 'x' * (70 * 1024) + '"}')
        self.assertEqual(cfg["historyDays"], 7)

    def test_valid_values_accepted(self):
        cfg = self.make('{"throughputWindowS": 10, "planDownMbps": 450}')
        self.assertEqual(cfg["throughputWindowS"], 10)
        self.assertEqual(cfg["planDownMbps"], 450)


class FdSafety(unittest.TestCase):
    def test_config_symlink_refused(self):
        with tempfile.TemporaryDirectory() as d:
            target = Path(d) / "target.json"
            target.write_text('{"historyDays": 30}')
            cfg = Config(Path(d) / "sub")
            cfg.path.parent.mkdir()
            cfg.path.symlink_to(target)
            cfg.refresh()
            # A symlinked config is refused outright (O_NOFOLLOW).
            self.assertEqual(cfg["historyDays"], 7)

    def test_config_bound_is_on_the_read(self):
        with tempfile.TemporaryDirectory() as d:
            cfg = Config(Path(d))
            cfg.path.write_text('{"pad": "' + 'x' * (70 * 1024)
                                + '", "historyDays": 30}')
            cfg.refresh()
            self.assertEqual(cfg["historyDays"], 7)

    def test_lock_symlink_never_truncates_target(self):
        import os as _os
        from nexthopd.daemon import Daemon
        with tempfile.TemporaryDirectory() as d:
            victim = Path(d) / "victim"
            victim.write_text("precious data that must survive")
            _os.environ["XDG_STATE_HOME"] = d
            try:
                state = Path(d) / "nexthop"
                state.mkdir()
                (state / "nexthopd.lock").symlink_to(victim)
                daemon = Daemon()
                try:
                    self.assertFalse(daemon.acquire_lock())
                finally:
                    daemon.store.close()
            finally:
                del _os.environ["XDG_STATE_HOME"]
            self.assertEqual(victim.read_text(),
                             "precious data that must survive")


class WanArbitration(unittest.TestCase):
    """Eight lost pings say the anchor went quiet; only both probes
    failing say the internet did."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.dir.name) / "t.db")
        self.notices = []
        self.arb = WanEventArbiter(
            self.store, lambda *a, **k: self.notices.append(a))

    def tearDown(self):
        self.store.close()
        self.dir.cleanup()

    def test_quiet_when_another_instrument_still_answers(self):
        t = time.time()
        self.arb.down(t, beyond_ok=True)
        self.assertFalse(self.arb.real_outage)
        self.assertEqual(self.notices, [])       # the user's internet works
        self.arb.up(t + 30)
        evs = self.store.events()
        self.assertEqual([e["kind"] for e in evs], ["icmp-quiet"])
        self.assertIsNotNone(evs[0]["ended_ts"])
        self.assertEqual(self.notices, [])

    def test_outage_when_every_instrument_fails(self):
        t = time.time()
        self.arb.down(t, beyond_ok=False)
        self.assertTrue(self.arb.real_outage)
        # Logged at once; alarmed only once it has lasted — an outage the
        # user could do nothing about should not interrupt them.
        self.assertEqual(self.notices, [])
        self.arb.tick(t + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.assertEqual(len(self.notices), 1)
        self.arb.up(t + 30)
        self.assertEqual([e["kind"] for e in self.store.events()], ["outage"])
        self.assertEqual(len(self.notices), 2)   # down + recovered

    def test_a_brief_outage_is_logged_and_never_alarms(self):
        t = time.time()
        self.arb.down(t, beyond_ok=False)
        self.arb.tick(t + 1, beyond_ok=False)
        self.arb.up(t + 2)                       # healed inside the window
        self.assertEqual(self.notices, [])       # neither alarm nor recovery
        self.assertEqual([e["kind"] for e in self.store.events()], ["outage"])

    def test_the_alarm_fires_once_not_every_tick(self):
        t = time.time()
        self.arb.down(t, beyond_ok=False)
        for i in range(10):
            self.arb.tick(t + NOTIFY_AFTER_S + i, beyond_ok=False)
        self.assertEqual(len(self.notices), 1)

    def test_escalates_when_the_rest_stop_too(self):
        t = time.time()
        self.arb.down(t, beyond_ok=True)
        self.arb.tick(t + 2, beyond_ok=True)        # still quiet, still no alarm
        self.assertEqual(self.notices, [])
        self.arb.tick(t + 5, beyond_ok=False)       # now it is an outage
        self.assertTrue(self.arb.real_outage)
        self.assertEqual(self.notices, [])       # still inside the delay
        self.arb.tick(t + 5 + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.assertEqual(len(self.notices), 1)
        self.arb.up(t + 60)
        evs = self.store.events()
        self.assertEqual(sorted(e["kind"] for e in evs),
                         ["icmp-quiet", "outage"])
        for e in evs:
            self.assertIsNotNone(e["ended_ts"])

    def test_quiet_never_charges_reliability(self):
        t = time.time()
        self.arb.down(t, beyond_ok=True)
        self.arb.up(t + 600)
        self.assertEqual(self.store.outage_stats(3600, now=t + 700),
                         (0.0, 0, 0.0))


class LocalArbitration(unittest.TestCase):
    """A gateway that refuses pings is not a gateway that is unreachable.

    This is the hotel case: every local ping lost, ROUTER UNREACHABLE on
    screen, and the machine online the whole time.
    """

    def setUp(self):
        self.store = FakeStore()
        self.notes = []
        self.arb = LocalEventArbiter(
            self.store, lambda *a, **k: self.notes.append(a))

    def test_silent_gateway_with_traffic_crossing_it_is_not_an_outage(self):
        self.arb.down(100.0, beyond_ok=True)
        self.assertEqual(self.arb.kind, "gateway-quiet")
        self.assertFalse(self.arb.real_outage)
        kind, sev, leg, _ = self.store.opened[0]
        self.assertEqual((kind, sev, leg), ("gateway-quiet", "warn", "local"))
        # Warn-toned and unnotified: the user experienced nothing.
        self.assertEqual(self.notes, [])

    def test_nothing_answering_anywhere_is_a_real_outage(self):
        self.arb.down(100.0, beyond_ok=False)
        self.assertEqual(self.arb.kind, "outage")
        self.assertTrue(self.arb.real_outage)
        self.assertEqual(self.store.opened[0][0:3],
                         ("outage", "critical", "local"))
        # Logged at once, alarmed only after NOTIFY_AFTER_S.
        self.assertEqual(self.notes, [])
        self.arb.tick(100.0 + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.assertEqual(len(self.notes), 1)

    def test_the_verdict_follows_the_evidence_both_ways(self):
        self.arb.down(100.0, beyond_ok=True)
        # The far side goes quiet too: an outage starting mid-spell must alarm.
        self.arb.tick(110.0, beyond_ok=False)
        self.assertTrue(self.arb.real_outage)
        self.assertEqual(self.notes, [])         # inside the alarm delay
        self.arb.tick(110.0 + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.assertEqual(len(self.notes), 1)
        # The internet answers through the silent gateway again: not down.
        # Until 0.2.60 nothing walked this back, and a gateway that never
        # answers pings kept ROUTER UNREACHABLE up over a working line.
        self.arb.tick(140.0, beyond_ok=True)
        self.assertFalse(self.arb.real_outage)
        self.assertEqual(self.arb.kind, "gateway-quiet")
        self.assertEqual(len(self.notes), 2)     # the alarm gets its recovery
        # And everything silent again escalates again, alarm and all.
        self.arb.tick(150.0, beyond_ok=False)
        self.assertTrue(self.arb.real_outage)
        self.arb.tick(150.0 + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.assertEqual(len(self.notes), 3)

    def test_a_walk_back_before_the_alarm_sends_nothing(self):
        self.arb.down(100.0, beyond_ok=False)
        self.arb.tick(102.0, beyond_ok=True)     # inside the alarm delay
        self.assertEqual(self.arb.kind, "gateway-quiet")
        self.assertEqual(self.notes, [])         # no alarm, so no recovery

    def test_recovery_only_notifies_for_a_real_outage(self):
        self.arb.down(100.0, beyond_ok=True)
        self.arb.up(130.0)
        self.assertEqual(self.notes, [])
        self.assertIsNone(self.arb.kind)
        self.arb.down(200.0, beyond_ok=False)
        self.arb.tick(200.0 + NOTIFY_AFTER_S + 0.1, beyond_ok=False)
        self.arb.up(230.0)
        self.assertEqual(len(self.notes), 2)   # down + recovered


class CaptiveDetection(unittest.TestCase):
    """Replies prove a packet came back, not what sent it."""

    def test_trace_verdicts(self):
        self.assertEqual(trace_verdict("fl=1\nip=103.87.1.2\nts=2"), "open")
        # A portal answering with its sign-in page.
        self.assertEqual(trace_verdict("<html>Please sign in</html>"),
                         "intercepted")
        self.assertEqual(trace_verdict("ip=not-an-address"), "intercepted")
        # Nothing came back at all, which is a different thing.
        self.assertEqual(trace_verdict(""), "silent")
        self.assertEqual(trace_verdict(None), "silent")

    def test_needs_both_halves_of_the_evidence(self):
        c = CaptiveWatch.captive
        # Replies but no proof of internet, confirmed: that is a portal.
        self.assertTrue(c("intercepted", True, 2))
        self.assertTrue(c("silent", True, 2))
        # Proof of internet: never captive, however many strikes.
        self.assertFalse(c("open", True, 9))
        # Nothing answering at all is an outage, not a sign-in page — a
        # portal prompt in front of a dead line would be worse than silence.
        self.assertFalse(c("intercepted", False, 9))
        # One failed fetch is a failed fetch.
        self.assertFalse(c("intercepted", True, 1))

    def test_confirms_on_the_second_check_and_clears_on_proof(self):
        answers = ["intercepted", "intercepted", "open"]
        calls = []

        def check():
            v = answers[min(len(calls), len(answers) - 1)]
            calls.append(v)
            return {"verdict": v, "proof": None}

        w = CaptiveWatch(check, spawn=run_now)
        w.tick(1000.0, probes_answering=True)
        self.assertFalse(w.confirmed)          # one strike
        w.tick(1000.0 + 31, probes_answering=True)
        self.assertTrue(w.confirmed)
        self.assertTrue(w.snapshot()["captive"])
        # Proof of the real internet retracts it immediately.
        w.tick(1000.0 + 62, probes_answering=True)
        self.assertFalse(w.confirmed)
        self.assertEqual(w.verdict, "open")

    def test_rate_limited_between_checks(self):
        calls = []

        def check():
            calls.append(1)
            return {"verdict": "intercepted", "proof": None}

        w = CaptiveWatch(check, spawn=run_now)
        w.tick(1000.0, True)
        w.tick(1001.0, True)
        w.tick(1029.0, True)
        self.assertEqual(len(calls), 1)        # 30 s floor holds
        w.tick(1031.0, True)
        self.assertEqual(len(calls), 2)

    def test_suspicion_drops_when_nothing_answers(self):
        w = CaptiveWatch(lambda: {"verdict": "intercepted", "proof": None},
                         spawn=run_now)
        w.tick(1000.0, True)
        w.tick(1031.0, True)
        self.assertTrue(w.confirmed)
        # The line goes down for real: hand it to the outage path.
        w.tick(1062.0, probes_answering=False)
        self.assertFalse(w.confirmed)
        self.assertEqual(w.strikes, 0)

    def test_publishes_nothing_before_it_knows_anything(self):
        w = CaptiveWatch(lambda: {"verdict": "open", "proof": None},
                         spawn=run_now)
        self.assertIsNone(w.snapshot())


class _Lookups:
    """Stands in for NameLookup: only the outcomes are read."""

    literal = False

    def __init__(self):
        from collections import deque
        self.outcomes = deque(maxlen=128)

    def add(self, ts, ok):
        self.outcomes.append((ts, ok))


class NamesFailing(unittest.TestCase):
    """Every leg answering while no name resolves (2026-09-14, HopSense's pilot
    house). The rule is HopSense 0.1.18's, kept identical so the two compare."""

    def setUp(self):
        self.store = FakeStore()
        self.w = LookupWatch(self.store)
        self.lk = _Lookups()

    def feed(self, now, answering=True, legs_down=False, lookups=None):
        self.w.feed(now, lookups or [self.lk], answering, legs_down)

    def arm(self, at=100.0):
        self.lk.add(at, True)
        self.feed(at)

    def fail_every(self, start, step, n, **kw):
        t = start
        for _ in range(n):
            self.lk.add(t, False)
            self.feed(t, **kw)
            t += step
        return t - step

    def test_three_failures_across_ten_seconds_open_it_dated_from_the_first(self):
        self.arm()
        self.fail_every(110.0, 5.0, 2)
        self.assertFalse(self.w.failing)
        self.fail_every(120.0, 5.0, 1)
        self.assertTrue(self.w.failing)
        self.assertEqual(self.w.since, 110)
        self.assertEqual(self.store.opened,
                         [("dns-failing", "warn", "", LookupWatch.DETAIL)])

    def test_many_failures_in_a_few_seconds_are_not_yet_enough(self):
        self.arm()
        last = self.fail_every(110.0, 0.5, 19)        # 9 s of failures
        self.assertFalse(self.w.failing)
        self.fail_every(last + 1.0, 1.0, 1)           # now 10 s
        self.assertTrue(self.w.failing)

    def test_the_first_answer_closes_it_there(self):
        self.arm()
        self.fail_every(110.0, 5.0, 3)
        self.lk.add(140.0, True)
        self.feed(140.5)
        self.assertFalse(self.w.failing)
        self.assertEqual(self.store.closed, [1])

    def test_never_armed_on_a_network_where_names_never_resolved(self):
        # A resolver that filters these names from the start is not an alarm,
        # and it is what lets a portal that blocks DNS stay a portal.
        self.fail_every(110.0, 1.0, 60)
        self.assertFalse(self.w.failing)
        self.assertFalse(self.w.answered)

    def test_an_answer_breaks_a_run(self):
        self.arm()
        self.fail_every(110.0, 5.0, 2)
        self.lk.add(119.0, True)
        self.feed(119.0)
        self.fail_every(120.0, 5.0, 2)
        self.assertFalse(self.w.failing)

    def test_not_while_nothing_answers_that_is_an_outage(self):
        self.arm()
        self.fail_every(110.0, 5.0, 5, answering=False)
        self.assertFalse(self.w.failing)

    def test_a_confirmed_outage_drops_the_run_and_closes_an_open_one(self):
        self.arm()
        self.fail_every(110.0, 5.0, 2)
        self.lk.add(120.0, False)
        self.feed(120.0, legs_down=True)
        self.assertFalse(self.w.failing)
        # After the outage, the old failures are not back-dated into a run.
        self.fail_every(130.0, 5.0, 2)
        self.assertFalse(self.w.failing)
        self.fail_every(140.0, 5.0, 1)
        self.assertEqual(self.w.since, 130)
        self.lk.add(150.0, False)
        self.feed(150.0, legs_down=True)
        self.assertFalse(self.w.failing)
        self.assertEqual(self.store.closed, [1])

    def test_refused_while_rejoining_after_a_sleep_and_closed_where_watching_stopped(self):
        self.arm()
        self.fail_every(110.0, 5.0, 3)
        self.assertTrue(self.w.failing)
        self.w.lost_sight(watched_until=121.0, resumed_at=5000.0)
        self.assertFalse(self.w.failing)
        self.assertEqual(len(self.store.closed), 1)
        last = self.fail_every(5001.0, 1.0, int(RESUME_SETTLE_S) - 2)
        self.assertFalse(self.w.failing)
        # Past the settle, a resolver still dead is charged from there.
        self.fail_every(last + 3.0, 5.0, 3)
        self.assertTrue(self.w.failing)
        self.assertGreaterEqual(self.w.since, 5000 + RESUME_SETTLE_S)

    def test_an_answer_ends_the_wake_window_early(self):
        self.arm()
        self.w.lost_sight(watched_until=121.0, resumed_at=5000.0)
        self.lk.add(5002.0, True)
        self.feed(5002.0)
        self.fail_every(5003.0, 5.0, 3)
        self.assertTrue(self.w.failing)

    def test_closed_at_the_last_outcome_when_they_stop_arriving(self):
        closed_at = []
        self.store.close_event = lambda eid, ts: closed_at.append(ts)
        self.arm()
        last = self.fail_every(110.0, 5.0, 3)
        self.feed(last + LookupWatch.STALE_S - 1)
        self.assertTrue(self.w.failing)
        self.feed(last + LookupWatch.STALE_S + 1)
        self.assertFalse(self.w.failing)
        self.assertEqual(closed_at, [int(last)])

    def test_a_new_network_closes_it_and_disarms(self):
        self.arm()
        self.fail_every(110.0, 5.0, 3)
        self.w.reset(130.0)
        self.assertFalse(self.w.failing)
        self.assertFalse(self.w.answered)
        fresh = _Lookups()
        for t in (131.0, 136.0, 141.0, 146.0):
            fresh.add(t, False)
            self.feed(t, lookups=[fresh])
        self.assertFalse(self.w.failing)

    def test_each_outcome_is_read_once_across_two_instruments(self):
        self.arm()
        a, b = _Lookups(), _Lookups()
        a.add(110.0, False)
        b.add(111.0, False)
        for _ in range(5):                   # the same outcomes, read again
            self.feed(112.0, lookups=[a, b])
        self.assertEqual(self.w._run_n, 2)
        self.assertFalse(self.w.failing)
        b.add(121.0, False)
        self.feed(121.0, lookups=[a, b])
        self.assertTrue(self.w.failing)
        self.assertEqual(self.w.since, 110)

    def test_the_snapshot(self):
        self.assertIsNone(self.w.snapshot())
        self.arm(100.4)
        self.assertEqual(self.w.snapshot(), {"failing": False, "since": None,
                                             "answered": True, "last_ok_ts": 100})
        self.fail_every(110.0, 5.0, 3)
        self.assertEqual(self.w.snapshot()["since"], 110)
        self.assertTrue(self.w.snapshot()["failing"])

    def test_the_state_says_so_below_an_outage_and_the_index_stands(self):
        from collections import deque
        d = Daemon.__new__(Daemon)
        d.store = self.store
        d.captive = type("C", (), {"confirmed": False})()
        d.watch_local, d.watch_wan = LegWatch(), LegWatch()
        d.local_events = LocalEventArbiter(self.store, lambda *a, **k: None)
        d.wan_events = WanEventArbiter(self.store, lambda *a, **k: None)
        d.lookup_watch = self.w
        self.arm()
        self.fail_every(110.0, 5.0, 3)
        self.assertEqual(d.connection_state(95), "dns-failing")
        self.assertEqual(d.connection_state(40), "dns-failing")
        self.assertTrue(score.scored_now("dns-failing"))
        d.watch_wan.down_since = 990.0
        d.wan_events.down(1000.0, beyond_ok=False, since=990.0)
        self.assertEqual(d.connection_state(95), "wan-down")

    def test_the_daemon_feeds_it_from_the_named_instruments_only(self):
        from nexthopd.probes import NameLookup, PingProbe, TcpProbe
        d = Daemon.__new__(Daemon)
        d.watch_local, d.watch_wan = LegWatch(), LegWatch()
        d.local_events = LocalEventArbiter(self.store, lambda *a, **k: None)
        d.wan_events = WanEventArbiter(self.store, lambda *a, **k: None)
        d.lookup_watch = self.w
        d._instrument_series = {}
        named = TcpProbe("probe.example", probes_Series(), 1.0, "tcp-cf")
        literal = TcpProbe("192.0.2.1", probes_Series(), 1.0, "tcp-anchor")
        d._instrument_probes = {"tcp-cf": named, "tcp-anchor": literal,
                                "icmp-anchor": PingProbe("192.0.2.1", probes_Series())}
        seen = []
        d.lookup_watch = type("W", (), {"feed": lambda self, now, lookups, a, l:
                                        seen.extend(lookups)})()
        d.follow_lookups(100.0)
        self.assertEqual(seen, [named.lookup])
        self.assertIsInstance(named.lookup, NameLookup)


class CaptiveIsNotANameThatWillNotResolve(unittest.TestCase):
    """The trace fetch failing on a name, with every probe answering by
    address, used to be two strikes and SIGN-IN REQUIRED on a home network."""

    def test_curl_saying_the_name_did_not_resolve(self):
        self.assertEqual(trace_verdict("", 6), "unresolved")
        self.assertEqual(trace_verdict(None, 6), "unresolved")
        # curl's timeout and any other failure stay what they were.
        self.assertEqual(trace_verdict("", 28), "silent")
        self.assertEqual(trace_verdict("", 7), "silent")
        self.assertEqual(trace_verdict("fl=1\nip=103.87.1.2\n", 0), "open")

    def test_what_names_explain_and_what_they_do_not(self):
        e = CaptiveWatch.explained_by_names
        # Names resolved here before, now curl cannot resolve: not a portal.
        self.assertTrue(e("unresolved", True, False))
        # A portal blocking DNS from the moment of joining: still a portal.
        self.assertFalse(e("unresolved", False, False))
        # curl timed out while names are failing: the lookup, not a portal.
        self.assertTrue(e("silent", True, True))
        self.assertFalse(e("silent", True, False))
        # Something answered a name that resolved: never explained by names.
        self.assertFalse(e("intercepted", True, True))
        self.assertFalse(e("open", True, True))

    def replay(self, verdict, **names):
        w = CaptiveWatch(lambda: {"verdict": verdict, "proof": None},
                         spawn=run_now)
        for k in range(10):
            w.tick(1000.0 + 31 * k, True, **names)
        return w

    def test_a_dead_resolver_on_a_working_line_is_never_a_sign_in_page(self):
        w = self.replay("unresolved", names_answered=True)
        self.assertFalse(w.confirmed)
        self.assertEqual(w.strikes, 0)
        self.assertEqual(w.verdict, "unresolved")
        w = self.replay("silent", names_answered=True, names_failing=True)
        self.assertFalse(w.confirmed)
        self.assertEqual(w.strikes, 0)

    def test_a_portal_that_blocks_dns_from_the_start_still_is_one(self):
        self.assertTrue(self.replay("unresolved").confirmed)

    def test_a_portal_without_names_failing_is_unchanged(self):
        self.assertTrue(self.replay("silent", names_answered=True).confirmed)
        self.assertTrue(self.replay("intercepted", names_answered=True,
                                    names_failing=True).confirmed)

    def test_strikes_taken_while_explained_do_not_carry_over(self):
        verdicts = ["silent"] * 4 + ["silent"]
        calls = []

        def check():
            calls.append(1)
            return {"verdict": verdicts[min(len(calls), len(verdicts)) - 1],
                    "proof": None}

        w = CaptiveWatch(check, spawn=run_now)
        for k in range(4):
            w.tick(1000.0 + 31 * k, True, names_answered=True, names_failing=True)
        self.assertEqual(w.strikes, 0)
        # Names recover; one failed fetch is still only one strike.
        w.tick(1000.0 + 31 * 4, True, names_answered=True, names_failing=False)
        self.assertEqual(w.strikes, 1)
        self.assertFalse(w.confirmed)

    def test_the_check_reports_unresolved_from_curls_exit_status(self):
        from nexthopd import net
        original = net._run_status
        try:
            net._run_status = lambda cmd, timeout=2.0: (6, "")
            self.assertEqual(net.reachability(),
                             {"verdict": "unresolved", "proof": None})
            net._run_status = lambda cmd, timeout=2.0: (0, "fl=1\nip=203.0.113.9\n")
            self.assertEqual(net.reachability()["verdict"], "open")
            net._run_status = lambda cmd, timeout=2.0: (None, None)
            self.assertEqual(net.reachability()["verdict"], "silent")
        finally:
            net._run_status = original


class CaptiveCheckOffTheLoop(unittest.TestCase):
    """The reachability curl must never stall the 2 Hz loop, and it runs on
    suspicion rather than on a clock. Until 0.2.13 it did both wrong."""

    OPEN = {"verdict": "open", "proof": {"ip": "203.0.113.9", "family": "v4"}}

    def test_tick_returns_before_a_slow_check_finishes(self):
        import threading
        release, done = threading.Event(), threading.Event()

        def slow_check():
            release.wait(5)
            done.set()
            return dict(self.OPEN)

        w = CaptiveWatch(slow_check)             # the real thread spawn
        t0 = time.monotonic()
        w.tick(1000.0, True)
        self.assertLess(time.monotonic() - t0, 0.5)
        self.assertEqual(w.verdict, "unknown")   # nothing has landed yet
        release.set()
        self.assertTrue(done.wait(5))
        for _ in range(100):                     # a later tick collects it
            w.tick(1000.5, True)
            if w.verdict != "unknown":
                break
            time.sleep(0.01)
        self.assertEqual(w.verdict, "open")
        self.assertEqual(w.proof["ip"], "203.0.113.9")

    def test_proof_of_internet_backs_off_to_hourly(self):
        calls = []

        def check():
            calls.append(1)
            return dict(self.OPEN)

        w = CaptiveWatch(check, spawn=run_now)
        w.tick(1000.0, True)
        for t in (1031.0, 1600.0, 4599.0):
            w.tick(t, True)
        self.assertEqual(len(calls), 1)          # not the old 30 s clock
        w.tick(1000.0 + CaptiveWatch.RECHECK_OPEN_S, True)
        self.assertEqual(len(calls), 2)

    def test_request_starts_over_and_drops_a_stale_answer(self):
        held = []
        w = CaptiveWatch(lambda: dict(self.OPEN), spawn=held.append)
        w.tick(1000.0, True)                     # a check for network A
        self.assertEqual(len(held), 1)
        w.request()                              # the route changed
        self.assertEqual(w.verdict, "unknown")
        held[0]()                                # A's answer arrives late
        w.tick(1001.0, True)
        self.assertIsNone(w.proof)               # dropped, not adopted
        self.assertEqual(len(held), 2)           # and B is being asked
        held[1]()
        w.tick(1002.0, True)
        self.assertEqual(w.verdict, "open")

    def test_daemon_adopts_the_address_from_the_proof_once(self):
        import os as _os
        from nexthopd.daemon import Daemon
        with tempfile.TemporaryDirectory() as d:
            _os.environ["XDG_STATE_HOME"] = d
            try:
                dm = Daemon()
                try:
                    dm.captive.proof = dict(self.OPEN["proof"])
                    dm.captive.checked_ts = 1234
                    dm.adopt_wan_ip()
                    self.assertEqual(dm.wan_ip,
                                     {"ip": "203.0.113.9", "family": "v4",
                                      "checked_ts": 1234})
                    # A later check that could not prove the internet
                    # leaves the last answer standing.
                    dm.captive.proof = None
                    dm.adopt_wan_ip()
                    self.assertEqual(dm.wan_ip["ip"], "203.0.113.9")
                    # Adopting the first address is not a change.
                    self.assertIsNone(getattr(dm, "_content_boost_at", None))
                finally:
                    dm.store.close()
            finally:
                del _os.environ["XDG_STATE_HOME"]


class ANewPublicAddressBooksACheck(unittest.TestCase):
    """The line behind the router can change without the router changing —
    a WAN failover, a re-provisioned link — and the network's speed history
    would go on describing the old one. The public address is the only hint
    this machine has, so it buys a check, never a baseline reset: on CGNAT
    the address rotates while the line stays the same."""

    def setUp(self):
        from nexthopd.daemon import Daemon
        self.dir = tempfile.TemporaryDirectory()
        os.environ["XDG_STATE_HOME"] = self.dir.name
        self.d = Daemon()
        self.d.wan_ip = {"ip": "203.0.113.9", "family": "v4", "checked_ts": 10}
        self.d._wan_ip_at = 10
        self.d._content_boost_at = None

    def tearDown(self):
        self.d.store.close()
        del os.environ["XDG_STATE_HOME"]
        self.dir.cleanup()

    def adopt(self, ip, checked):
        self.d.captive.proof = {"ip": ip, "family": "v4"}
        self.d.captive.checked_ts = checked
        self.d.adopt_wan_ip()

    def test_a_different_address_books_one(self):
        self.adopt("198.51.100.7", 20)
        self.assertIsNotNone(self.d._content_boost_at)
        # After the same settle a network change gets, not at once: a link
        # still coming up is not the line's capability.
        self.assertGreater(self.d._content_boost_at,
                           time.time() + daemon_mod.CONTENT_SETTLE_AFTER_CHANGE_S - 5)

    def test_the_same_address_books_nothing(self):
        self.adopt("203.0.113.9", 20)
        self.assertIsNone(self.d._content_boost_at)

    def test_the_baseline_is_left_alone(self):
        # The whole point: a rotated address must not cost the network its
        # history. Nothing here clears stored tests or the baseline cache.
        now = time.time()
        for h in range(8):
            self.d.store.put_test(int(now - h * 3600), "content", "cloudflare",
                                  down_mbps=300.0, up_mbps=50.0, ok=True,
                                  network="home")
        self.adopt("198.51.100.7", 20)
        self.assertEqual(len(self.d.store.tests(limit=20, kind="content")), 8)
        self.assertIsNotNone(
            self.d.store.baseline_speed(network="home", now=now, min_samples=5))


class RouteChangeKeepsHistoryThroughAnOutage(unittest.TestCase):
    """Losing the route must not discard the window that explains why."""

    def test_no_gateway_is_an_outage_not_a_new_network(self):
        import types
        from nexthopd import daemon as dmod

        calls = {"reset": 0}
        d = types.SimpleNamespace(
            config={"internetAnchor": "1.1.1.1"},
            route={"gateway": "192.168.1.1", "iface": "wlan0"},
            probes=[],
        )

        def fake_route_to(anchor):
            return fake_route_to.answer

        original = dmod.net.route_to
        dmod.net.route_to = fake_route_to
        try:
            # Bind the real method to our stand-in object and count resets
            # by watching for the attribute the reset path writes first.
            def start_probes():
                calls["reset"] += 1
            d.start_probes = start_probes
            d._new_instrument_series = lambda: None
            d.counter_samples = []
            d.wan_ip = "x"
            d._wan_ip_at = 1.0
            d._instrument_probes = {}
            d.local = object()
            d.probes = []
            # The reset path also asks the reachability check to start over.
            d.captive = type("Captive", (), {"request": lambda self: None})()
            d._rebuild_probes = lambda fresh: dmod.Daemon._rebuild_probes(d, fresh)

            # The route vanishes: no reset, history kept, probes untouched.
            fake_route_to.answer = {}
            dmod.Daemon.restart_probes_if_route_changed(d)
            self.assertEqual(calls["reset"], 0)
            self.assertEqual(d.route, {"gateway": "192.168.1.1",
                                       "iface": "wlan0"})
            self.assertEqual(d.wan_ip, "x")

            # It comes back on the same network: still no reset.
            fake_route_to.answer = {"gateway": "192.168.1.1",
                                    "iface": "wlan0"}
            dmod.Daemon.restart_probes_if_route_changed(d)
            self.assertEqual(calls["reset"], 0)

            # A genuinely different network does reset, exactly once.
            fake_route_to.answer = {"gateway": "10.0.0.1", "iface": "wlan0"}
            dmod.Daemon.restart_probes_if_route_changed(d)
            self.assertEqual(calls["reset"], 1)
            self.assertIsNone(d.wan_ip)
        finally:
            dmod.net.route_to = original


class DisruptionProducer(unittest.TestCase):
    """A run of losses that recovers before it becomes an outage.

    Until now nothing opened a `disruption` event, so half the reliability
    formula — a half-weight on duration, a 300 s recovery charge, a 25-point
    cap, all designed against real history in 0.1.10 — could never fire, and
    a blip the user felt cost the score nothing.
    """

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.dir.name) / "t.db")

    def tearDown(self):
        self.store.close()
        self.dir.cleanup()

    def run_losses(self, n, cadence=0.5, t0=None):
        """`n` lost samples at `cadence`, then a reply, with a watch tick at
        each sample — which is how the default 500 ms cadence behaves."""
        t0 = time.time() if t0 is None else t0
        w = LegWatch()
        moves = []
        for i in range(n):
            t = t0 + i * cadence
            moves.append(w.sample(LegState(False, t, t0, i + 1), t))
        t = t0 + n * cadence
        moves.append(w.sample(LegState(True, t, None, 0), t))
        return w, moves

    def test_a_single_loss_is_noise(self):
        w, moves = self.run_losses(1)
        self.assertEqual(moves, [None, None])
        self.assertIsNone(w.blip)

    def test_below_the_threshold_stays_silent(self):
        w, moves = self.run_losses(2)
        self.assertIsNone(moves[-1])
        self.assertIsNone(w.blip)

    def test_three_losses_that_recover_are_a_disruption(self):
        t0 = time.time()
        w, moves = self.run_losses(3, t0=t0)
        self.assertEqual(moves[-1], "disruption")
        began, ended = w.blip
        # Timed from the FIRST loss, not from the threshold being crossed:
        # the interruption started when the packets started going missing.
        self.assertEqual(began, t0)
        # 1.5 s of silence on the stream itself: three lost probes at the
        # default 500 ms, exactly DISRUPTION_AFTER_S. Until 0.2.15 a "loss"
        # was an empty 3 s window, and this same blip could not register.
        self.assertEqual(ended, t0 + DISRUPTION_AFTER_S)

    def test_reaching_the_outage_threshold_is_an_outage_not_a_disruption(self):
        # Nine lost probes at 500 ms: the ninth lands 4.0 s after the first,
        # which is OUTAGE_AFTER_S of unbroken silence.
        w, moves = self.run_losses(9)
        self.assertEqual(moves[8], "down")
        self.assertEqual(moves[-1], "up")
        self.assertIsNone(w.blip)

    def test_a_run_recovering_just_short_of_the_threshold_is_a_disruption(self):
        w, moves = self.run_losses(8)         # 3.5 s of silence, then a reply
        self.assertNotIn("down", moves)
        self.assertEqual(moves[-1], "disruption")

    def test_thresholds_are_seconds_not_ticks(self):
        # The same 1.5 s blip seen by a loop ticking five times as often
        # must read the same: the stream carries the time, not the tick.
        t0 = 1000.0
        w = LegWatch()
        for k in range(15):
            t = t0 + k * 0.1
            w.sample(LegState(False, t, t0, 1 + k // 5), t)
        self.assertEqual(w.sample(LegState(True, t0 + 1.5, None, 0), t0 + 1.5),
                         "disruption")

    def test_the_outage_starts_when_the_packets_stopped(self):
        t0 = 1000.0
        w, _ = self.run_losses(9, t0=t0)
        w2 = LegWatch()
        for i in range(9):
            t = t0 + i * 0.5
            move = w2.sample(LegState(False, t, t0, i + 1), t)
        self.assertEqual(move, "down")
        self.assertEqual(w2.down_since, t0)   # not the tick that noticed

    def test_one_lost_probe_is_never_an_event_at_any_cadence(self):
        # At a 5 s probe interval a single loss is followed by 5 s with no
        # sample at all. Measured in seconds alone that would be an outage;
        # two lost probes are the floor.
        t0 = 1000.0
        w = LegWatch()
        self.assertIsNone(w.sample(LegState(False, t0, t0, 1), t0 + 4.5))
        self.assertIsNone(w.down_since)
        self.assertEqual(w.sample(LegState(False, t0 + 5.0, t0, 2), t0 + 5.0),
                         "down")

    def test_recorded_closed_with_a_duration_and_charged(self):
        w, _ = self.run_losses(4)
        d = _FakeDaemonForDisruption(self.store)
        d.record_disruption("local", w, beyond_ok=False)
        evs = self.store.events()
        self.assertEqual([e["kind"] for e in evs], ["disruption"])
        self.assertIsNotNone(evs[0]["ended_ts"])
        # And it now actually reaches Reliability, which was the point.
        frac, count, disrupted = self.store.outage_stats(
            3600, now=time.time() + 10)
        self.assertEqual(count, 1)
        self.assertGreater(disrupted, 0.0)
        self.assertEqual(frac, 0.0)          # a blip is not downtime
        self.assertLess(score.reliability(frac, count,
                                          disruption_fraction=disrupted),
                        100.0)

    def test_arbitrated_like_an_outage(self):
        w, _ = self.run_losses(4)
        d = _FakeDaemonForDisruption(self.store)
        # Something past this leg kept answering, so the leg interrupted
        # nothing — a gateway dropping pings while traffic crosses it.
        d.record_disruption("local", w, beyond_ok=True)
        self.assertEqual(self.store.events(), [])
        self.assertIsNone(w.blip)            # consumed either way

    def test_never_stored_with_a_zero_span(self):
        # outage_stats drops any row whose end is not after its start, so a
        # blip must never round away to nothing.
        base = time.time()
        w = LegWatch()
        w.blip = (base + 0.4, base + 0.6)
        d = _FakeDaemonForDisruption(self.store)
        d.record_disruption("wan", w, beyond_ok=False)
        e = self.store.events()[0]
        self.assertGreater(e["ended_ts"], e["ts"])
        _, count, disrupted = self.store.outage_stats(3600, now=base + 10)
        self.assertEqual(count, 1)
        self.assertGreater(disrupted, 0.0)


class BufferbloatWithNoReplies(unittest.TestCase):
    """The loaded or idle half of the split can be entirely lost. `lag_ms`
    answers 1500 there so Responsiveness can land on zero; published as a
    latency it became `loaded: 1500.0`, `inflation: 187.5` and, through
    pressure, a congested line with ~1490 ms of queue (open item 20).

    Calls the real Daemon.bufferbloat — the ratio tests below re-derive the
    arithmetic and so could not see what the method fed into it."""

    @staticmethod
    def bloat(lists):
        from nexthopd.daemon import Daemon

        class Total:
            def each(self, seconds=None):
                return [list(lst) for lst in lists]

        class Stub:
            _drain = staticmethod(Daemon._drain)
            total = Total()

            def _active_keys(self):
                return []

        return Daemon.bufferbloat(Stub(), 300.0)

    @staticmethod
    def stream(idle_rtt, loaded_rtt, n=12):
        """n idle samples then n loaded ones, one instrument, 1 s apart."""
        t = 1_000_000.0
        return ([(t + i, idle_rtt, False) for i in range(n)]
                + [(t + n + i, loaded_rtt, True) for i in range(n)])

    def test_a_loaded_half_with_no_replies_has_no_latency(self):
        b = self.bloat([self.stream(8.0, None)])
        self.assertEqual(b["idle"], 8.0)
        self.assertEqual(b["loaded_samples"], 12)     # the probes did go out
        self.assertIsNone(b["loaded"])
        self.assertIsNone(b["inflation"])
        # And nothing downstream can manufacture a queue out of it.
        p = score.pressure(socket_queue_ms=None, loaded_ms=b["loaded"],
                           idle_ms=b["idle"])
        self.assertIsNone(p["state"])

    def test_an_idle_half_with_no_replies_has_no_latency(self):
        b = self.bloat([self.stream(None, 40.0)])
        self.assertIsNone(b["idle"])
        self.assertEqual(b["loaded"], 40.0)
        self.assertIsNone(b["inflation"])

    def test_a_real_split_is_untouched(self):
        b = self.bloat([self.stream(8.0, 40.0)])
        self.assertEqual((b["idle"], b["loaded"], b["inflation"]),
                         (8.0, 40.0, 5.0))


class InflationPlausibility(unittest.TestCase):
    """Queueing can only add delay, so a ratio below 1 is not a reading."""

    @staticmethod
    def ratio(loaded, idle):
        """The published value for a given pair, with the floor applied."""
        r = loaded / idle
        if r < MIN_PLAUSIBLE_INFLATION:
            return None
        return round(max(1.0, r), 2)

    def test_the_case_seen_live_is_withheld(self):
        # 0.87 was published on 716 samples per side: the sample floor
        # cannot catch a wrong-direction result, only a thin one.
        self.assertIsNone(self.ratio(20.3, 23.4))

    def test_indistinguishable_reads_as_no_inflation(self):
        # Within noise of 1, the honest statement is "no inflation", not
        # "faster under load".
        self.assertEqual(self.ratio(9.8, 10.0), 1.0)
        self.assertEqual(self.ratio(10.0, 10.0), 1.0)

    def test_real_inflation_still_reported(self):
        self.assertEqual(self.ratio(13.0, 10.0), 1.3)
        # A badly queued link is not implausible, however large.
        self.assertEqual(self.ratio(250.0, 10.0), 25.0)


class SettingsApplyLive(unittest.TestCase):
    """The anchor and the probe interval used to be read only when probes
    were built, while the Setup tab said settings apply without a restart."""

    def setUp(self):
        from nexthopd.daemon import Daemon
        self.dir = tempfile.TemporaryDirectory()
        os.environ["XDG_STATE_HOME"] = self.dir.name
        self.d = Daemon()
        self.calls = []
        self.d._rebuild_probes = lambda route: self.calls.append(("rebuild", route))
        self.d._apply_seats = lambda changes: self.calls.append(("seats", changes))

    def tearDown(self):
        self.d.store.close()
        del os.environ["XDG_STATE_HOME"]
        self.dir.cleanup()

    def test_nothing_happens_before_probes_exist(self):
        self.d.config.values["probeIntervalMs"] = 1000
        self.d.restart_probes_if_settings_changed()
        self.assertEqual(self.calls, [])

    def test_interval_change_moves_the_cadence_in_place(self):
        class Probe:
            interval = None

            def set_interval(self, v):
                self.interval = v

        anchor = self.d.config["internetAnchor"]
        self.d._probe_settings = (anchor, 500)
        self.d._local_probe = Probe()
        self.d.config.values["probeIntervalMs"] = 1000
        self.d.restart_probes_if_settings_changed()
        self.assertEqual(self.d._local_probe.interval, 1.0)
        self.assertEqual([c[0] for c in self.calls], ["seats"])
        self.assertEqual(self.d._probe_settings, (anchor, 1000))
        # Applied once, not on every tick.
        self.d.restart_probes_if_settings_changed()
        self.assertEqual(len(self.calls), 1)

    def test_anchor_change_rebuilds_the_probes(self):
        import nexthopd.daemon as dmod
        self.d._probe_settings = (self.d.config["internetAnchor"], 500)
        real = dmod.net.route_to
        dmod.net.route_to = lambda a: {"gateway": "192.0.2.1", "iface": "x"}
        try:
            self.d.config.values["internetAnchor"] = "9.9.9.9"
            self.d.restart_probes_if_settings_changed()
        finally:
            dmod.net.route_to = real
        self.assertEqual(self.calls, [("rebuild", {"gateway": "192.0.2.1",
                                                   "iface": "x"})])


class LegStateReading(unittest.TestCase):
    """leg_state() turns a probe stream into what the outage watch consumes:
    is the newest sample a reply, and if not, since when has it been quiet."""

    def test_empty_and_stale_streams_are_unknown_not_outages(self):
        now = 1000.0
        self.assertIsNone(leg_state([], now))
        # The probe stopped talking: ping -O keeps emitting losses through
        # a real outage, so a silent stream is a dead probe, not a dead line.
        self.assertIsNone(leg_state([(now - LEG_STALE_S - 1, None, False)], now))

    def test_a_reply_at_the_head_is_ok(self):
        now = 1000.0
        st = leg_state([(now - 1.0, None, False), (now - 0.5, 8.0, False)], now)
        self.assertTrue(st.ok)
        self.assertEqual(st.lost, 0)
        self.assertIsNone(st.run_since)

    def test_the_trailing_run_is_measured_from_its_first_loss(self):
        now = 1000.0
        samples = [(now - 3.0, 7.0, False), (now - 2.5, None, False),
                   (now - 2.0, None, False), (now - 1.5, None, False),
                   (now - 1.0, None, False)]
        st = leg_state(samples, now)
        self.assertFalse(st.ok)
        self.assertEqual(st.run_since, now - 2.5)
        self.assertEqual(st.lost, 4)
        self.assertEqual(st.ts, now - 1.0)

    def test_a_merged_stream_ends_the_run_on_any_instruments_reply(self):
        # ICMP at 2 Hz losing everything while the TCP instrument answers:
        # the newest sample decides, whichever instrument produced it.
        now = 1000.0
        merged = sorted([(now - 1.5, None, False), (now - 1.0, None, False),
                         (now - 0.5, None, False),      # icmp
                         (now - 0.2, 21.0, False)],     # tcp, replied
                        key=lambda s: s[0])
        self.assertTrue(leg_state(merged, now).ok)

    def test_a_two_second_blip_is_now_seen_end_to_end(self):
        # The case the old any-reply window could not register at all.
        t0 = 1000.0
        w = LegWatch()
        stream = [(t0 - 0.5, 6.0, False)]
        move = None
        for k in range(4):                          # 4 losses over 1.5 s
            stream.append((t0 + k * 0.5, None, False))
            move = w.sample(leg_state(stream, t0 + k * 0.5), t0 + k * 0.5)
        self.assertIsNone(move)
        stream.append((t0 + 2.0, 6.5, False))
        move = w.sample(leg_state(stream, t0 + 2.0), t0 + 2.0)
        self.assertEqual(move, "disruption")
        self.assertEqual(w.blip, (t0, t0 + 2.0))

    def test_outage_rows_start_when_the_silence_began(self):
        # The arbiters take the run's start, so the stored row carries the
        # true onset rather than the tick that crossed the threshold.
        with tempfile.TemporaryDirectory() as d:
            store = Store(Path(d) / "t.db")
            try:
                now = time.time()
                WanEventArbiter(store, lambda *a, **k: None).down(
                    now, False, since=now - OUTAGE_AFTER_S)
                LocalEventArbiter(store, lambda *a, **k: None).down(
                    now, True, since=now - OUTAGE_AFTER_S)
                rows = {e["kind"]: e["ts"] for e in store.events()}
                self.assertEqual(rows["outage"], int(now - OUTAGE_AFTER_S))
                self.assertEqual(rows["gateway-quiet"], int(now - OUTAGE_AFTER_S))
            finally:
                store.close()


class _Stream:
    """A leg's series on a clock the test drives: `since` reads back from
    the test's `now`, not from time.time()."""

    def __init__(self, clock):
        self.clock = clock
        self.samples = []

    def add(self, t, rtt):
        self.samples.append((t, rtt, False))

    def since(self, seconds):
        cutoff = self.clock[0] - seconds
        return [s for s in self.samples if s[0] >= cutoff]


class _WatchReplay:
    """A Daemon with just enough state for watch_outages, on streams and
    a clock the test drives. Subclasses set T, the replay's origin."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "t.db")
        self.addCleanup(self.store.close)
        self.notices = []
        self.clock = [0.0]
        d = Daemon.__new__(Daemon)
        d.store = self.store
        d.local = _Stream(self.clock)
        d.total = _Stream(self.clock)
        d._instrument_series = {"tcp": d.total}
        d.watch_local, d.watch_wan = LegWatch(), LegWatch()
        d._wan_sampled_at, d._wan_unwatched, d._wan_resumed_at = None, False, None
        notify = lambda *a, **k: self.notices.append(a)  # noqa: E731
        d.wan_events = WanEventArbiter(self.store, notify)
        d.local_events = LocalEventArbiter(self.store, notify)
        d._watched = None
        d.vpn = None
        d.vpn_events = daemon_mod.IntervalEvent(self.store, "vpn", "info", "tunnel")
        d.tether_events = daemon_mod.IntervalEvent(self.store, "tether", "info", "local")
        from collections import deque
        d._vpn_spans = deque(maxlen=64)

        class Captive:
            def request(self):
                pass
        d.captive = Captive()
        self.d = d

    def tick(self, now, awake_offset=0.0):
        self.clock[0] = now
        self.d.watch_outages(now, awake=now - self.T + awake_offset)


class UnwatchedTimeIsNotAnOutage(_WatchReplay, unittest.TestCase):
    """#6: a laptop's sleep recorded as a ten-hour outage, blamed on the ISP.

    Five such rows, two from the reporter and three from this laptop, all
    began within a second BEFORE the kernel's "PM: suspend entry" — too soon
    for OUTAGE_AFTER_S to have been crossed while awake. So they were
    declared after waking, from a run whose start the watch had carried
    across the freeze. This replays that sequence through watch_outages.
    """

    T = 1_000_000.0          # the last pass before the lid closed
    SLEEP = 36_000.0         # ten hours

    def awake_before_sleep(self, wan_down_for=0.0):
        """Healthy until the end, optionally with the internet silent for
        the last `wan_down_for` seconds, and one TCP failure as the Wi-Fi
        went down half a second before the freeze."""
        t = self.T - 20.0
        while t <= self.T:
            self.d.local.add(t, 2.0)
            lost = t > self.T - wan_down_for or t >= self.T - 0.5
            self.d.total.add(t, None if lost else 8.0)
            self.tick(t)
            t += 0.5

    # PingProbe charges an unanswered ping only once its grace period has
    # passed (interval x 2.5 + 1 s), stamped when it was first seen; the TCP
    # probe reports a failed connect at once. So for the first seconds after
    # waking the gateway's stream is EMPTY — unknown, not down — while the
    # internet's is already losing. That asymmetry is why #6 blamed the ISP,
    # and a replay without it does not reproduce the report.
    PING_GRACE_S = 0.5 * 2.5 + 1.0

    def resume(self, wifi_back_after, wan_back_after=None, until=60.0,
               awake_offset=0.0):
        """Wake at T+SLEEP. Both legs lose until Wi-Fi is back; the wan leg
        optionally for longer. Wall and awake clocks both jump the sleep,
        unless `awake_offset` says otherwise."""
        wan_back_after = wifi_back_after if wan_back_after is None else wan_back_after
        wake = self.T + self.SLEEP
        k = 1
        while k * 0.5 <= until:
            t = wake + k * 0.5
            since = t - wake
            if since >= wifi_back_after:
                self.d.local.add(t, 2.0)
            lost_at = t - self.PING_GRACE_S
            if wake < lost_at < wake + wifi_back_after:
                self.d.local.add(lost_at, None)
            self.d.total.add(t, 8.0 if since >= wan_back_after else None)
            self.tick(t, awake_offset)
            k += 1
        return wake

    def test_the_reported_sequence_leaves_no_event(self):
        self.awake_before_sleep()
        # Wi-Fi took six seconds to come back, the median seen here.
        self.resume(wifi_back_after=6.0)
        self.assertEqual(self.store.events(10 ** 9, now=self.T + self.SLEEP + 60), [])
        self.assertEqual(self.notices, [])

    def test_the_old_behaviour_is_what_this_replays(self):
        # Guard on the replay itself: with the gap check defeated — the awake
        # clock not moving across the sleep, as though nothing were missed —
        # the same inputs produce the reported row. If this ever stops
        # failing the old way, the test above proves nothing.
        self.awake_before_sleep()
        wake = self.resume(wifi_back_after=6.0, awake_offset=-self.SLEEP)
        rows = {r["leg"]: r for r in self.store.events(10 ** 9, now=wake + 60)}
        self.assertEqual(sorted(rows), ["local", "wan"])
        # Both artefacts, as this laptop stored them on 09-08: the sleep as
        # an ISP outage dated before the lid closed...
        wan = rows["wan"]
        self.assertEqual((wan["kind"], wan["detail"]),
                         ("outage", "router answers, nothing past it does"))
        self.assertLess(wan["ts"], self.T + 1)
        self.assertGreater(wan["ended_ts"] - wan["ts"], self.SLEEP)
        # ...and the Wi-Fi re-joining as the router being unreachable.
        self.assertEqual((rows["local"]["kind"], rows["local"]["ts"]),
                         ("outage", int(wake)))

    def test_a_slow_wifi_rejoin_is_still_not_the_router(self):
        # The slowest rejoin seen on this laptop: 26 s after resume.
        self.awake_before_sleep()
        self.resume(wifi_back_after=26.0)
        self.assertEqual(self.store.events(10 ** 9, now=self.T + self.SLEEP + 60), [])

    def test_an_outage_seen_before_sleeping_ends_where_watching_stopped(self):
        self.awake_before_sleep(wan_down_for=10.0)
        rows = self.store.events(10 ** 9, now=self.T)
        self.assertEqual([r["kind"] for r in rows], ["outage"])
        self.assertIsNone(rows[0]["ended_ts"])
        alarms = len(self.notices)
        self.resume(wifi_back_after=6.0)
        row = self.store.events(10 ** 9, now=self.T + self.SLEEP + 60)[0]
        self.assertEqual(row["ended_ts"], int(self.T))      # not the wake
        # Nothing was seen to recover, so nothing says it did.
        self.assertEqual(len(self.notices), alarms)

    def test_a_line_dead_on_waking_is_charged_from_the_settle(self):
        self.awake_before_sleep()
        wake = self.resume(wifi_back_after=6.0, wan_back_after=10 ** 9,
                           until=RESUME_SETTLE_S + 20)
        rows = self.store.events(10 ** 9, now=wake + 120)
        self.assertEqual([(r["kind"], r["leg"]) for r in rows], [("outage", "wan")])
        self.assertEqual(rows[0]["ts"], int(wake + RESUME_SETTLE_S))

    def test_a_wall_clock_step_alone_is_not_a_gap(self):
        # NTP stepping time.time() forward moves `now` but not the awake
        # clock; that is not time nobody watched.
        w = LegWatch()
        self.d.watch_wan = w
        self.awake_before_sleep()
        self.tick(self.T + 3600.0, awake_offset=-3600.0 + 0.5)
        self.assertIsNone(w.resumed_at)

    def test_samples_from_before_the_gap_cannot_start_the_next_run(self):
        w = LegWatch()
        w.sample(LegState(False, 100.0, 99.5, 2), 100.0)
        w.lost_sight(resumed_at=110.0)
        # A read that still reaches back past the gap (a gap shorter than
        # the stream window) sees only old samples: nothing to judge.
        self.assertIsNone(w.sample(LegState(False, 100.0, 99.5, 2), 110.5))
        self.assertIsNone(w.run_since)

    def test_a_reply_from_before_the_gap_does_not_end_the_settle(self):
        # A TCP connect that straddled the freeze reports after waking,
        # stamped when it was sent. It says nothing about the network now.
        w = LegWatch()
        w.lost_sight(resumed_at=110.0)
        w.sample(LegState(True, 109.9, None, 0), 110.5)
        self.assertEqual(w.resumed_at, 110.0)

    def test_reliability_is_charged_against_what_was_watched(self):
        # Awake the last six hours, half an hour of it down, nothing before.
        now = self.T + 20.0
        base = int(now // 60) * 60
        for ago in range(0, 6 * 3600 + 1, 60):
            self.store.put_minute(base - ago, {})
        eid = self.store.open_event(base - 3600, "outage", "critical", "wan", "t")
        self.store.close_event(eid, base - 1800)
        rel, watched = Daemon.reliability(self.d, now)
        self.assertAlmostEqual(watched, 6 * 3600 + 20, delta=60)
        self.assertEqual(rel, round(100 - 100 * 1800 / watched, 1))
        self.assertLess(rel, score.reliability(1800 / 86400, 0))

    def test_reliability_is_withheld_before_an_hour_has_been_watched(self):
        now = self.T + 20.0
        base = int(now // 60) * 60
        for ago in range(0, 1800, 60):
            self.store.put_minute(base - ago, {})
        rel, watched = Daemon.reliability(self.d, now)
        self.assertIsNone(rel)
        self.assertLess(watched, score.RELIABILITY_MIN_WATCHED_S)

    def test_losing_sight_forgets_a_pending_disruption(self):
        w = LegWatch()
        w.blip = (1.0, 3.0)
        w.lost_sight(resumed_at=50.0)
        self.assertIsNone(w.blip)

    def test_an_arbiter_that_loses_sight_drops_its_pending_alarm(self):
        arb = WanEventArbiter(self.store, lambda *a, **k: self.notices.append(a))
        arb.down(100.0, beyond_ok=False, since=96.0)
        arb.lost_sight(101.0)
        arb.tick(100.0 + NOTIFY_AFTER_S + 60, beyond_ok=False)
        self.assertEqual(self.notices, [])
        self.assertIsNone(arb.event_id)
        self.assertEqual(self.store.events(10 ** 9, now=200)[0]["ended_ts"], 101)


class WanRunAcrossALocalOutage(_WatchReplay, unittest.TestCase):
    """Open item 33: while the router is unreachable the wan watch is not
    sampled — the internet probes' losses say nothing about the ISP then —
    but it kept its run and its open event across the gap. When the router
    came back, a wan outage that began before it was dated back across it,
    and outage_stats, which sums rows, charged the router's outage twice.
    Same class as #6: a run carried across time the watch did not look at.
    """

    T = 2_000_000.0

    def run_legs(self, until, local_ok, wan_ok, t0=None):
        """Feed both streams every 0.5 s from t0 to `until`, ticking."""
        t = self.T - 20.0 if t0 is None else t0
        while t <= until:
            self.d.local.add(t, 2.0 if local_ok(t) else None)
            self.d.total.add(t, 8.0 if (local_ok(t) and wan_ok(t)) else None)
            self.tick(t)
            t += 0.5
        return t

    def rows(self, kind="outage"):
        return sorted((e["leg"], e["ts"], e["ended_ts"])
                      for e in self.store.events(10 ** 7, now=self.T + 1000)
                      if e["kind"] == kind)

    def charged(self):
        down, _, disrupted = self.store.outage_stats(3600, now=self.T + 1000)
        return round(down * 3600), round(disrupted * 3600)

    def test_a_wan_outage_stops_where_the_router_went_dark(self):
        # Internet gone from T; router gone T+10..T+40; both back at T+40.
        T = self.T
        self.run_legs(T + 60, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: t < T or t >= T + 40)
        rows = self.rows()
        wan = [r for r in rows if r[0] == "wan"]
        local = [r for r in rows if r[0] == "local"]
        self.assertEqual(len(wan), 1)
        self.assertEqual(len(local), 1)
        # Seen from T to the last pass before the router went dark, and no
        # further: nothing was known about the ISP after that.
        self.assertEqual(wan[0][1], int(T))
        self.assertLessEqual(wan[0][2], int(T + 10))
        self.assertLessEqual(wan[0][2], local[0][1] + 1)
        # One minute of trouble is charged once: 10 s wan + 30 s router.
        down, _ = self.charged()
        self.assertLessEqual(down, 41)

    def test_a_wan_run_under_way_is_not_carried_into_the_router_outage(self):
        # Internet starts failing at T+8, two seconds before the router
        # goes dark at T+10 — too short to be an outage yet. The router is
        # back at T+40 and the internet stays down until T+60.
        T = self.T
        self.run_legs(T + 80, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: t < T + 8 or t >= T + 60)
        wan = [r for r in self.rows() if r[0] == "wan"]
        self.assertEqual(len(wan), 1)
        # Dated from the moment the wan could be judged again — the router's
        # return, with no settle, since the link never went away — and
        # never from T+8.
        self.assertEqual(wan[0][1], int(T + 40))
        self.assertLessEqual(wan[0][2], int(T + 61))

    def test_no_wan_disruption_is_made_of_the_router_outage(self):
        # As above, but the internet is back with the router: the two
        # seconds before the router went dark are not a 32 s wan blip.
        T = self.T
        self.run_legs(T + 60, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: t < T + 8 or t >= T + 40)
        self.assertEqual([r for r in self.rows("disruption") if r[0] == "wan"], [])
        self.assertEqual([r for r in self.rows() if r[0] == "wan"], [])

    def wan_rows(self):
        return [(e["ts"], e["ended_ts"], e["detail"])
                for e in sorted(self.store.events(10 ** 7, now=self.T + 1000),
                                key=lambda e: e["ts"])
                if e["kind"] == "outage" and e["leg"] == "wan"]

    def test_a_redial_after_the_router_returns_is_not_blamed_on_the_isp(self):
        # Router out T+10..T+40, then its WAN takes 15 s to come back. The
        # user had no internet all along, so it is charged from the router's
        # return — but in words that do not name the ISP (matches HopSense).
        T = self.T
        self.run_legs(T + 70, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: t < T + 10 or t >= T + 55)
        wan = self.wan_rows()
        self.assertEqual(wan, [(int(T + 40), int(T + 55),
                                WanEventArbiter.NOT_BACK_DETAIL)])
        alarms = [n[0] for n in self.notices]
        self.assertIn("No internet yet", alarms)
        self.assertNotIn("No internet", alarms)      # the ISP-blaming one

    def test_a_short_redial_is_a_blip(self):
        T = self.T
        self.run_legs(T + 60, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: t < T + 10 or t >= T + 43)
        self.assertEqual(self.wan_rows(), [])
        blips = [r for r in self.rows("disruption") if r[0] == "wan"]
        self.assertEqual(blips, [("wan", int(T + 40), int(T + 43))])

    def test_an_outage_after_the_internet_came_back_keeps_its_words(self):
        # Something past the router answered after it returned, so a later
        # outage is an ordinary one.
        T = self.T
        self.run_legs(T + 90, local_ok=lambda t: not (T + 10 <= t < T + 40),
                      wan_ok=lambda t: not (T + 10 <= t < T + 40
                                            or T + 60 <= t < T + 75))
        wan = self.wan_rows()
        self.assertEqual(len(wan), 1)
        self.assertEqual(wan[0][0], int(T + 60))
        self.assertEqual(wan[0][2], WanEventArbiter.OUTAGE_DETAIL)

    def test_a_tunnel_keeps_its_own_words_after_the_router_returns(self):
        # Through a VPN the silence is the tunnel's, whichever moment it began.
        arb = WanEventArbiter(self.store, lambda *a, **k: None)
        arb.tunnel = True
        self.assertEqual(arb.words(after_router=True)[:2],
                         (arb.TUNNEL_LEG, arb.TUNNEL_OUTAGE_DETAIL))
        arb.tunnel = False
        self.assertEqual(arb.words(after_router=True)[1], arb.NOT_BACK_DETAIL)

    def test_the_events_tab_matches_the_stored_words(self):
        # describe() keys on the detail string; a rename on either side
        # would silently fall back to "the fault was upstream".
        qml = (REPO / "EventsTab.qml").read_text(encoding="utf-8")
        self.assertIn('"%s"' % WanEventArbiter.NOT_BACK_DETAIL, qml)

    def test_one_lost_gateway_ping_does_not_split_an_isp_outage(self):
        # The wan watch also pauses for a tick whenever the newest gateway
        # ping is lost. Only a CONFIRMED router outage may stop it, or every
        # real ISP outage on a gateway that drops the odd ping is cut in two.
        T = self.T
        self.run_legs(T + 50, local_ok=lambda t: t != T + 15,
                      wan_ok=lambda t: not (T <= t < T + 30))
        wan = [r for r in self.rows() if r[0] == "wan"]
        self.assertEqual(len(wan), 1)
        self.assertEqual(wan[0][1], int(T))
        self.assertEqual(wan[0][2], int(T + 30))

    def test_a_clean_internet_blip_is_stored_and_charged(self):
        # Router fine, internet silent for three seconds. The reply that
        # ended the blip is one of the seated instruments' samples; counted
        # as "something answered during it", it cancelled every wan blip —
        # none was ever stored before 0.2.56.
        T = self.T
        self.run_legs(T + 30, local_ok=lambda t: True,
                      wan_ok=lambda t: not (T + 10 <= t < T + 13))
        blips = [r for r in self.rows("disruption") if r[0] == "wan"]
        self.assertEqual(blips, [("wan", int(T + 10), int(T + 13))])
        _, disrupted = self.charged()
        self.assertGreater(disrupted, 0)



class RouterThatNeverAnswersPings(_WatchReplay, unittest.TestCase):
    """Open item 39 (HopSense, Istanbul airport): a gateway that never
    answers pings, joined during a moment when nothing past it answered
    either. The router outage declared then was right — and then it could
    never end, because an open outage closed only on the router's own reply.
    ROUTER UNREACHABLE, index withheld, over a working line for as long as
    the laptop stayed on that network."""

    T = 3_000_000.0

    def run_legs(self, until, wan_ok, t0):
        """The gateway never answers from T on; the internet as `wan_ok`."""
        t = t0
        while t <= until:
            self.d.local.add(t, 2.0 if t < self.T else None)
            self.d.total.add(t, 8.0 if wan_ok(t) else None)
            self.tick(t)
            t += 0.5

    def local_rows(self):
        return [(e["kind"], e["ts"], e["ended_ts"])
                for e in sorted(self.store.events(10 ** 7, now=self.T + 5000),
                                key=lambda e: e["ts"])
                if e["leg"] == "local"]

    def test_the_airport(self):
        # Nothing answers for the first 40 s after joining; then the
        # internet works, through a router that still refuses every ping.
        T = self.T
        self.run_legs(T + 1200, lambda t: t < T or t >= T + 40, t0=T - 20)
        rows = self.local_rows()
        self.assertEqual(rows[0], ("outage", int(T), int(T + 40)))
        self.assertEqual(rows[1][:2], ("gateway-quiet", int(T + 40)))
        self.assertIsNone(rows[1][2])                 # still quiet, and calm
        self.assertFalse(self.d.local_events.real_outage)
        down, _, _ = self.store.outage_stats(3600, now=T + 1200)
        self.assertEqual(round(down * 3600), 40)      # not 1,200

    def test_silence_after_the_walk_back_is_an_outage_again(self):
        T = self.T
        self.run_legs(T + 200, lambda t: t < T or T + 40 <= t < T + 100
                      or t >= T + 120, t0=T - 20)
        kinds = [r[0] for r in self.local_rows()]
        self.assertEqual(kinds, ["outage", "gateway-quiet", "outage",
                                 "gateway-quiet"])
        quiet, second = self.local_rows()[1:3]
        # Declared once every instrument had been silent OUTAGE_AFTER_S, and
        # dated from where that silence began, like every other row. Until
        # 0.2.67 it was dated at the confirming tick: the outage four seconds
        # short, the quiet row four seconds long.
        self.assertEqual(second[1], int(T + 100))
        self.assertEqual(quiet[2], int(T + 100))
        self.assertEqual(second[2], int(T + 120))

    def test_a_confirmation_that_never_came_leaves_it_quiet(self):
        # Beyond silent for less than OUTAGE_AFTER_S: not an outage at all.
        T = self.T
        self.run_legs(T + 200, lambda t: t < T or T + 40 <= t < T + 100
                      or t >= T + 100 + OUTAGE_AFTER_S - 1, t0=T - 20)
        self.assertEqual([r[0] for r in self.local_rows()],
                         ["outage", "gateway-quiet"])

    def test_silence_onset_is_the_first_unanswered_sample(self):
        self.d.total.add(10.0, 8.0)
        self.d.total.add(10.5, None)
        self.d.total.add(11.0, None)
        self.clock[0] = 16.0
        self.assertEqual(self.d._beyond_silent_since(16.0), 10.5)
        # Nothing answered in the window: no onset to claim.
        self.d.total.samples.clear()
        self.d.total.add(12.0, None)
        self.assertIsNone(self.d._beyond_silent_since(16.0))


class VpnOnThePath(unittest.TestCase):
    """What the daemon does with what the link thread finds about a VPN."""

    VPN = {"iface": "wg0", "type": "wireguard", "scope": "full",
           "via": ["icmp-anchor", "tcp-anchor", "tcp-cf", "tcp-google"], "probed": 4}

    def setUp(self):
        from collections import deque
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "t.db")
        self.addCleanup(self.store.close)
        test = self

        class Link:
            snap = {}

            @property
            def latest(self):
                return dict(self.snap)

        class Captive:
            requests = 0

            def request(self):
                Captive.requests += 1

        d = Daemon.__new__(Daemon)
        d.store = self.store
        d.link = Link()
        d.captive = Captive()
        d.wan_events = WanEventArbiter(self.store, lambda *a, **k: None)
        d.metered = None
        d.vpn = None
        d.vpn_events = daemon_mod.IntervalEvent(self.store, "vpn", "info", "tunnel")
        d.tether_events = daemon_mod.IntervalEvent(self.store, "tether", "info", "local")
        d._vpn_spans = deque(maxlen=64)
        d.wan_ip = {"ip": "198.51.100.7", "country": "BG", "edge": "SOF"}
        d._wan_ip_at = 5
        self.d = d
        self.Captive = Captive
        Captive.requests = 0

    def see(self, now, vpn):
        self.d.link.snap = {"iface": "wlo1", "vpn": vpn}
        self.d.follow_path_states(now)

    def rows(self, kind):
        return sorted((e for e in self.store.events(10 ** 9, now=10 ** 7)
                       if e["kind"] == kind), key=lambda e: e["ts"])

    def test_a_vpn_coming_up_opens_a_span_and_changes_whose_words_are_used(self):
        self.see(100, self.VPN)
        [row] = self.rows("vpn")
        self.assertEqual((row["ts"], row["ended_ts"], row["leg"], row["detail"]),
                         (100, None, "tunnel", "Measured through a VPN (wg0)"))
        self.assertTrue(self.d.wan_events.tunnel)
        self.assertEqual(self.d.vpn["since"], 100)
        # The address from before belonged to the line, not the tunnel exit.
        self.assertIsNone(self.d.wan_ip)
        self.assertEqual(self.Captive.requests, 1)
        self.assertEqual(self.d._content_boost_at, 190)

    def test_a_steady_vpn_is_one_span(self):
        self.see(100, self.VPN)
        self.see(101, dict(self.VPN))
        self.assertEqual(len(self.rows("vpn")), 1)
        self.assertEqual(self.d.vpn["since"], 100)
        self.assertEqual(self.Captive.requests, 1)

    def test_full_becoming_partial_is_a_new_span_not_a_new_address(self):
        self.see(100, self.VPN)
        self.d.wan_ip = {"ip": "203.0.113.9", "edge": "AMS"}
        self.see(200, dict(self.VPN, scope="partial", via=["tcp-cf"]))
        first, second = self.rows("vpn")
        self.assertEqual(first["ended_ts"], 200)
        self.assertEqual(second["detail"], "Partly measured through a VPN (wg0)")
        self.assertIsNotNone(self.d.wan_ip)            # same tunnel, same exit
        self.assertEqual(self.Captive.requests, 1)

    def test_the_vpn_going_away_closes_the_span_and_drops_the_exit_address(self):
        self.see(100, self.VPN)
        self.d.wan_ip = {"ip": "203.0.113.9", "edge": "AMS"}
        self.see(300, None)
        [row] = self.rows("vpn")
        self.assertEqual(row["ended_ts"], 300)
        self.assertFalse(self.d.wan_events.tunnel)
        self.assertIsNone(self.d.wan_ip)
        self.assertEqual(self.Captive.requests, 2)
        self.assertTrue(self.d.vpn_during(150, 155))
        self.assertTrue(self.d.vpn_during(295, 305))
        self.assertFalse(self.d.vpn_during(301, 306))

    def test_a_hotspot_is_a_span_too(self):
        self.d.metered = {"tethered": True, "label": "iPhone"}
        self.see(100, None)
        self.d.metered = None
        self.see(400, None)
        [row] = self.rows("tether")
        self.assertEqual((row["ts"], row["ended_ts"], row["leg"], row["detail"]),
                         (100, 400, "local", "Measured through a hotspot (iPhone)"))

    def test_an_unwatched_gap_ends_the_span_where_watching_stopped(self):
        self.see(100, self.VPN)
        self.d._lose_sight_of_path_states(150)
        self.see(900, self.VPN)                         # still on it after waking
        first, second = self.rows("vpn")
        self.assertEqual((first["ended_ts"], second["ts"]), (150, 900))
        self.assertFalse(self.d.vpn_during(151, 899))

    def test_the_stored_identity_names_the_exit_edge_once_known(self):
        self.see(100, self.VPN)
        self.assertEqual(self.d.vpn_identity(), "wg0")
        self.d.wan_ip = {"ip": "203.0.113.9", "edge": "AMS"}
        self.assertEqual(self.d.vpn_identity(), "wg0@AMS")
        self.see(200, None)
        self.assertIsNone(self.d.vpn_identity())


class TunnelOutageWords(unittest.TestCase):
    """Nothing silent through a VPN may be worded, or stored, as the ISP's."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "t.db")
        self.addCleanup(self.store.close)
        self.notices = []
        self.arb = WanEventArbiter(self.store, lambda *a, **k: self.notices.append(a))

    def test_an_outage_through_a_tunnel_is_the_tunnel_s(self):
        self.arb.tunnel = True
        self.arb.down(1000.0, beyond_ok=False, since=996.0)
        self.arb.tick(1000.0 + NOTIFY_AFTER_S + 1, beyond_ok=False)
        [row] = self.store.events(10 ** 9, now=2000)
        self.assertEqual((row["leg"], row["detail"]),
                         ("tunnel", "VPN tunnel silent; the router answered"))
        self.assertEqual(self.arb.leg, "tunnel")
        self.assertEqual(self.notices[0][0], "No connection through the VPN")
        self.assertNotIn("ISP", " ".join(self.notices[0][:2]))

    def test_the_words_are_fixed_when_the_outage_opens(self):
        self.arb.tunnel = True
        self.arb.down(1000.0, beyond_ok=False)
        self.arb.tick(1000.0 + NOTIFY_AFTER_S + 1, beyond_ok=False)
        self.arb.tunnel = False                         # tunnel gone before recovery
        self.arb.up(1100.0)
        self.assertEqual(self.notices[-1][0], "VPN connection recovered")

    def test_without_a_tunnel_nothing_changes(self):
        self.arb.down(1000.0, beyond_ok=False)
        [row] = self.store.events(10 ** 9, now=2000)
        self.assertEqual((row["leg"], row["detail"]),
                         ("wan", "router answers, nothing past it does"))

    def test_a_disruption_through_a_tunnel_is_the_tunnel_s(self):
        w = LegWatch()
        w.blip = (1000.0, 1002.0)
        d = _FakeDaemonForDisruption(self.store)
        d.vpn = {"iface": "wg0"}
        d.record_disruption("wan", w, beyond_ok=False)
        [row] = self.store.events(10 ** 9, now=2000)
        self.assertEqual((row["leg"], row["detail"]),
                         ("tunnel", "Brief interruption through the VPN, recovered on its own"))


class SpeedThroughATunnel(unittest.TestCase):
    """Checks through a VPN run and are labelled, and are judged only against
    other checks through the same tunnel [D, Plamen, 2026-09-13]."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "t.db")
        self.addCleanup(self.store.close)
        self.now = time.time()
        d = Daemon.__new__(Daemon)
        d.store = self.store
        d.config = {"planDownMbps": 0, "planUpMbps": 0}
        d.vpn = None
        d.wan_ip = None
        self.d = d

    def check(self, ago, mbps, vpn=None):
        self.store.put_test(int(self.now - ago), "content", "cloudflare",
                            down_mbps=mbps, up_mbps=mbps / 3, ok=True,
                            network="home", vpn=vpn)

    def test_the_line_is_scored_on_the_line_s_checks(self):
        for i in range(4):
            self.check(3600 * (i + 1), 400.0)
        self.check(60, 90.0, vpn="wg0")                 # the newest, through a VPN
        _, ctx = self.d.speed_score(self.now, "home")
        self.assertEqual((ctx["last_down"], ctx["vpn"]), (400.0, False))

    def test_a_tunnel_with_no_checks_of_its_own_is_unknown_not_the_line(self):
        for i in range(4):
            self.check(3600 * (i + 1), 400.0)
        self.d.vpn = {"iface": "wg0"}
        spd, ctx = self.d.speed_score(self.now, "home")
        self.assertIsNone(spd)
        self.assertTrue(ctx["pending"])
        self.assertTrue(ctx["vpn"])

    def test_a_tunnel_is_scored_on_its_own_checks(self):
        for i in range(4):
            self.check(3600 * (i + 1), 400.0)
        self.check(60, 90.0, vpn="wg0@AMS")
        self.d.vpn = {"iface": "wg0"}
        self.d.wan_ip = {"edge": "AMS"}
        _, ctx = self.d.speed_score(self.now, "home")
        self.assertEqual((ctx["last_down"], ctx["vpn"]), (90.0, True))
        self.assertEqual(self.d._content_hint("home", "wg0@AMS")[0], 90.0)
        self.assertEqual(self.d._content_hint("home", None)[0], 400.0)


class TunnelCheckCadence(unittest.TestCase):
    """The link thread re-reads every probe's route when the anchor's own
    route changes interface, and otherwise once a minute — not twice a second."""

    def test_checked_on_change_and_on_the_minute_only(self):
        from nexthopd.daemon import LinkCollector
        clock = [0.0]
        snap = {"iface": "wlo1", "tunnel_iface": ""}
        calls = []

        def tunnel(targets, physical):
            calls.append((clock[0], physical))
            return {"iface": "wg0"} if snap["tunnel_iface"] else None

        c = LinkCollector(lambda: "1.1.1.1", snapshot_fn=lambda a: dict(snap),
                          targets_fn=lambda: {"icmp-anchor": "1.1.1.1"},
                          tunnel_fn=tunnel, clock=lambda: clock[0])
        c._take()
        clock[0] = 30.0
        c._take()
        self.assertEqual(len(calls), 1)
        self.assertIsNone(c.latest["vpn"])
        snap["tunnel_iface"] = "wg0"                     # wg-quick up
        clock[0] = 31.0
        c._take()
        self.assertEqual(len(calls), 2)
        self.assertEqual(c.latest["vpn"], {"iface": "wg0"})
        clock[0] = 31.0 + LinkCollector.TUNNEL_CHECK_S
        c._take()
        self.assertEqual(len(calls), 3)

    def test_a_failing_check_keeps_the_last_answer(self):
        from nexthopd.daemon import LinkCollector
        clock = [0.0]
        answers = [{"iface": "wg0"}]

        def tunnel(targets, physical):
            if not answers:
                raise OSError("ip went away")
            return answers.pop()

        c = LinkCollector(lambda: "x", snapshot_fn=lambda a: {"iface": "wlo1"},
                          targets_fn=lambda: {}, tunnel_fn=tunnel,
                          clock=lambda: clock[0])
        c._take()
        clock[0] = 1000.0
        c._take()
        self.assertEqual(c.latest["vpn"], {"iface": "wg0"})


class TheLinkThreadNeverWaitsOnAResolver(unittest.TestCase):
    """The tunnel check looked every probe's name up on the link thread with no
    deadline: a silent resolver held the link snapshot ~20 s a minute, and the
    daemon's start. Found from HopSense's report of the same shape in theirs."""

    def daemon(self, anchor, probes):
        d = Daemon.__new__(Daemon)
        d.config = {"internetAnchor": anchor}
        d._instrument_probes = probes
        return d

    @staticmethod
    def tcp(host, addresses):
        from nexthopd.probes import TcpProbe
        p = TcpProbe(host, probes_Series(), 1.0)
        p.lookup.addresses = list(addresses)
        return p

    def test_targets_are_the_addresses_the_probes_connect_to(self):
        from nexthopd.probes import PingProbe
        d = self.daemon("1.1.1.1", {
            "icmp-anchor": PingProbe("1.1.1.1", probes_Series()),
            "tcp-anchor": self.tcp("1.1.1.1", ["1.1.1.1"]),
            "tcp-cf": self.tcp("1.0.0.1", ["1.0.0.1"]),
            "tcp-google": self.tcp("dns.google", ["198.51.100.10", "198.51.100.11"])})
        self.assertEqual(d._probe_targets(), {"icmp-anchor": "1.1.1.1",
                                              "tcp-anchor": "1.1.1.1",
                                              "tcp-cf": "1.0.0.1",
                                              "tcp-google": "198.51.100.10"})
        # A name its probe has not resolved yet is left out, not looked up.
        d = self.daemon("1.1.1.1", {"tcp-google": self.tcp("dns.google", [])})
        self.assertNotIn("tcp-google", d._probe_targets())

    def test_a_named_anchor_takes_the_address_its_tcp_probe_resolved(self):
        d = self.daemon("one.one.one.one", {
            "tcp-anchor": self.tcp("one.one.one.one", ["198.51.100.1"])})
        self.assertEqual(d._probe_targets(), {"icmp-anchor": "198.51.100.1",
                                              "tcp-anchor": "198.51.100.1",
                                              "tcp-cf": "1.0.0.1"})
        # Before any probe has an address, a name is left out, not looked up;
        # only the literal Cloudflare address is known without one.
        self.assertEqual(self.daemon("one.one.one.one", {})._probe_targets(),
                         {"tcp-cf": "1.0.0.1"})

    def test_the_default_check_never_calls_the_resolver(self):
        import socket
        from nexthopd.daemon import LinkCollector
        calls = []
        original = socket.getaddrinfo
        socket.getaddrinfo = lambda *a, **k: calls.append(a) or original(*a, **k)
        try:
            c = LinkCollector(lambda: "1.1.1.1",
                              snapshot_fn=lambda a: {"iface": "wlo1"},
                              targets_fn=lambda: {"tcp-cf": "speed.cloudflare.com"})
            c._take()
        finally:
            socket.getaddrinfo = original
        self.assertEqual(calls, [])
        self.assertIsNone(c.latest["vpn"])

    def test_rechecked_when_a_probe_gains_an_address_not_when_it_changes(self):
        from nexthopd.daemon import LinkCollector
        targets = {"icmp-anchor": "1.1.1.1"}
        calls = []
        c = LinkCollector(lambda: "1.1.1.1", snapshot_fn=lambda a: {"iface": "wlo1"},
                          targets_fn=lambda: dict(targets),
                          tunnel_fn=lambda t, i: calls.append(dict(t)),
                          clock=lambda: 10.0)
        c._take()                                     # at start: nothing resolved
        targets["tcp-cf"] = "198.51.100.10"           # the first answer lands
        c._take()
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[-1]["tcp-cf"], "198.51.100.10")
        targets["tcp-cf"] = "198.51.100.11"           # an anycast answer rotates
        c._take()
        self.assertEqual(len(calls), 2)


class TunnelStateAndHistory(unittest.TestCase):
    """The verdict word, the per-point flag and the gap, each checked where it
    is produced — three places a mutation survived until these existed."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = Store(Path(self.dir.name) / "t.db")
        self.addCleanup(self.store.close)

    def daemon(self):
        from collections import deque
        d = Daemon.__new__(Daemon)
        d.store = self.store
        d.captive = type("C", (), {"confirmed": False, "request": lambda self: None})()
        d.watch_local, d.watch_wan = LegWatch(), LegWatch()
        d.local_events = LocalEventArbiter(self.store, lambda *a, **k: None)
        d.wan_events = WanEventArbiter(self.store, lambda *a, **k: None)
        d.vpn = None
        d.vpn_events = daemon_mod.IntervalEvent(self.store, "vpn", "info", "tunnel")
        d.tether_events = daemon_mod.IntervalEvent(self.store, "tether", "info", "local")
        d._vpn_spans = deque(maxlen=64)
        return d

    def test_an_outage_opened_through_a_tunnel_is_tunnel_down(self):
        d = self.daemon()
        d.watch_wan.down_since = 990.0
        d.wan_events.tunnel = True
        d.wan_events.down(1000.0, beyond_ok=False, since=990.0)
        self.assertEqual(d.connection_state(90), "tunnel-down")
        d2 = self.daemon()
        d2.watch_wan.down_since = 990.0
        d2.wan_events.down(1000.0, beyond_ok=False, since=990.0)
        self.assertEqual(d2.connection_state(90), "wan-down")

    def test_recent_points_carry_their_own_tunnel_flag(self):
        from collections import deque
        d = self.daemon()
        now = time.time()
        d.local = probes_Series()
        d.total = type("T", (), {"each": lambda self: []})()
        d.aux_ring = deque(maxlen=400)
        d.rates = (None, None)
        d.last_signal = None
        d._vpn_spans.append([now - 600, now - 300])
        written = {}
        real = daemon_mod.write_atomic
        daemon_mod.write_atomic = lambda path, data, **kw: written.update(data=data)
        try:
            Daemon.flush_recent(d, now)
        finally:
            daemon_mod.write_atomic = real
        pts = written["data"]["points"]
        flagged = [p["t"] for p in pts if p.get("vpn")]
        self.assertTrue(flagged)
        self.assertTrue(all(now - 605 <= t < now - 300 for t in flagged))
        self.assertNotIn("vpn", pts[0])          # absent, not false, off the VPN

    def test_each_leg_reports_loss_over_its_own_sends(self):
        # `loss` pools both legs, so a bucket where only the internet probes
        # ran read as the router down on the connector (HopSense). Each leg
        # now says for itself, and null means it sent nothing there.
        from collections import deque
        d = self.daemon()
        now = 2_000_000.0

        class Local:
            def all(self):
                # Router ping in the second bucket only; one of its two lost.
                return [(now - 1800 + 5.5, 2.0, False),
                        (now - 1800 + 6.5, None, False)]

        class Total:
            def each(self, seconds=None):
                # Internet probes in the first two buckets, all answered.
                return [[(now - 1800 + 0.5, 8.0, False),
                         (now - 1800 + 5.2, 8.0, False)]]

        d.local, d.total = Local(), Total()
        d.aux_ring = deque(maxlen=400)
        d.rates = (None, None)
        d.last_signal = None
        written = {}
        real = daemon_mod.write_atomic
        daemon_mod.write_atomic = lambda path, data, **kw: written.update(data=data)
        try:
            Daemon.flush_recent(d, now)
        finally:
            daemon_mod.write_atomic = real
        first, second, third = written["data"]["points"][:3]
        # Only the internet probes ran: the router leg sent nothing, which is
        # a gap for it — the pooled figure alone would have drawn it down.
        self.assertEqual((first["local"], first["loss"]), (None, 0.0))
        self.assertIsNone(first["local_loss"])
        self.assertEqual(first["total_loss"], 0.0)
        # Both ran: each leg's own share.
        self.assertEqual((second["local_loss"], second["total_loss"]), (0.5, 0.0))
        # Nothing ran: both keys present and null, not absent.
        self.assertEqual((third["local_loss"], third["total_loss"], third["loss"]),
                         (None, None, None))

    def test_an_unwatched_gap_closes_the_vpn_span_where_watching_stopped(self):
        d = self.daemon()
        clock = [1000.0]
        d.local = type("S", (), {"since": lambda self, s: []})()
        d.total = d.local
        d._instrument_series = {}
        d._watched = None
        d.link = type("L", (), {"latest": {"vpn": {"iface": "wg0", "scope": "full"}}})()
        d.metered = None
        d.follow_path_states(1000.0)
        d.watch_outages(1000.0, awake=0.0)
        d.watch_outages(40000.0, awake=39000.0)       # a night asleep
        [row] = [e for e in self.store.events(10 ** 9, now=10 ** 6) if e["kind"] == "vpn"]
        self.assertEqual(row["ended_ts"], 1000)


class ContentCheckReadiness(unittest.TestCase):
    """A link that has just associated is not the line yet.

    The case this is built from: a check 55 s after associating read
    63 Mbps on a 380 Mbps line, taken on 2.4 GHz at a 16 Mbps tx rate,
    nine minutes before the link moved itself to 5 GHz.
    """

    def test_a_fresh_association_waits(self):
        now = 1000.0
        self.assertFalse(check_ready(now, now - 5, None, None))
        self.assertFalse(check_ready(now, now - CHECK_SETTLE_S + 1, None, None))

    def test_a_settled_association_is_ready(self):
        now = 1000.0
        self.assertTrue(check_ready(now, now - CHECK_SETTLE_S, None, None))

    def test_a_link_with_its_rate_down_waits(self):
        # The same signal that opens a rate-drop event.
        now = 1000.0
        self.assertFalse(check_ready(now, now - 600, now - 3, None))

    def test_a_wired_link_is_always_ready(self):
        # No association and no rate tracking: nothing to wait for.
        self.assertTrue(check_ready(1000.0, None, None, None))

    def test_the_deferral_is_capped_so_a_slow_link_still_scores(self):
        now = 1000.0
        waiting = now - CHECK_DEFER_MAX_S
        # Still associating, still rate-limited, but we have waited long
        # enough: an honest low number beats no number for ever.
        self.assertTrue(check_ready(now, now - 1, now - 1, waiting))
        self.assertFalse(check_ready(now, now - 1, now - 1, now - 5))


class CheckGate(unittest.TestCase):
    """A scheduled check waits for a quiet line and a machine that has been
    awake a while (HopSense's overnight MacBook, docs 2026-09-23)."""

    NOW = 100_000.0

    def gate(self, busy_ago=None, awake_for=3600.0, waiting_for=None):
        now = self.NOW
        return daemon_mod.check_gate(
            now, None if busy_ago is None else now - busy_ago, now - awake_for,
            None if waiting_for is None else now - waiting_for)

    def test_a_quiet_awake_machine_runs(self):
        self.assertEqual(self.gate(), "run")
        self.assertEqual(self.gate(busy_ago=daemon_mod.CHECK_QUIET_S), "run")

    def test_the_machines_own_traffic_holds_it(self):
        self.assertEqual(self.gate(busy_ago=5), "wait")
        self.assertEqual(self.gate(busy_ago=daemon_mod.CHECK_QUIET_S - 1), "wait")

    def test_a_line_busy_for_half_an_hour_gives_the_slot_up(self):
        cap = daemon_mod.CHECK_QUIET_MAX_WAIT_S
        self.assertEqual(self.gate(busy_ago=1, waiting_for=cap - 1), "wait")
        self.assertEqual(self.gate(busy_ago=1, waiting_for=cap), "skip")
        # A quiet line runs however long it waited.
        self.assertEqual(self.gate(busy_ago=60, waiting_for=cap * 2), "run")

    def test_a_brief_wake_never_measures(self):
        awake = daemon_mod.CHECK_AWAKE_S
        self.assertEqual(self.gate(awake_for=40), "wait")
        self.assertEqual(self.gate(awake_for=awake - 1), "wait")
        self.assertEqual(self.gate(awake_for=awake), "run")
        # Not even one that has waited out the quiet cap.
        self.assertEqual(self.gate(busy_ago=1, awake_for=40,
                                   waiting_for=daemon_mod.CHECK_QUIET_MAX_WAIT_S),
                         "wait")


class CheckGateEndToEnd(unittest.TestCase):
    """The gate through maybe_content_test, with a real store and the
    transfer stubbed."""

    def setUp(self):
        from unittest import mock
        from nexthopd.daemon import Daemon
        self.dir = tempfile.TemporaryDirectory()
        os.environ["XDG_STATE_HOME"] = self.dir.name
        self.d = Daemon()
        self.addCleanup(self.cleanup)
        self.now = time.time()
        self.d.metered = False
        self.d.last_content_test = self.now - 7200
        self.d._watching_since = self.now - 3600
        self.calls = []

        def fake(**kw):
            self.calls.append(kw)
            return {"ok": True, "started": self.now, "engine": "cloudflare",
                    "down_mbps": 300.0, "up_mbps": 100.0, "bytes": 1}
        p = mock.patch.object(daemon_mod.speedtest, "content_test", fake)
        p.start()
        self.addCleanup(p.stop)

    def cleanup(self):
        self.d.store.close()
        del os.environ["XDG_STATE_HOME"]
        self.dir.cleanup()

    def run_check(self):
        import threading
        self.d.maybe_content_test(self.now)
        for t in threading.enumerate():
            if t.name == "content-test":
                t.join(5)
        return self.d.store.tests(limit=5, kind="content")

    def test_a_run_records_what_the_gate_saw(self):
        self.d._busy_at = self.now - 100
        rows = self.run_check()
        self.assertEqual(len(self.calls), 1)
        self.assertEqual((rows[0]["quiet_s"], rows[0]["awake_s"], rows[0]["asked"]),
                         (100.0, 3600.0, 0))

    def test_busy_waits_and_stores_nothing(self):
        self.d._busy_at = self.now - 2
        self.assertEqual(self.run_check(), [])
        self.assertEqual(self.calls, [])
        self.assertEqual(self.d._quiet_waiting_since, self.now)

    def test_busy_for_the_whole_wait_is_stored_as_skipped(self):
        self.d._busy_at = self.now - 2
        self.d._quiet_waiting_since = self.now - daemon_mod.CHECK_QUIET_MAX_WAIT_S
        rows = self.run_check()
        self.assertEqual(self.calls, [])
        self.assertEqual((rows[0]["ok"], rows[0]["detail"]), (0, "skipped-busy"))
        self.assertEqual(self.d.last_content_test, self.now)   # slot consumed
        self.assertIsNone(self.d._quiet_waiting_since)

    def test_a_fresh_wake_waits(self):
        self.d._watching_since = self.now - 30
        self.assertEqual(self.run_check(), [])
        self.assertEqual(self.calls, [])


    def test_a_restart_keeps_the_schedule(self):
        """Item 42: a fresh daemon used to start at 0.0 and spend a check
        two minutes after every handover."""
        self.d.last_content_test = 0.0
        self.d._busy_at = self.now - 100
        self.d._network_name = lambda: "x3me"
        self.d.store.put_test(int(self.now - 600), "content", "cloudflare",
                              ok=True, network="x3me")
        self.assertEqual(self.run_check(), self.d.store.tests(limit=5, kind="content"))
        self.assertEqual(self.calls, [])
        self.assertEqual(self.d.last_content_test, int(self.now - 600))

    def test_a_check_on_another_network_does_not_seed(self):
        self.d.last_content_test = 0.0
        self.d._busy_at = self.now - 100
        self.d._network_name = lambda: "x3me"
        self.d.store.put_test(int(self.now - 600), "content", "cloudflare",
                              ok=True, network="hotel")
        self.run_check()
        self.assertEqual(len(self.calls), 1)

    def test_no_network_yet_waits_to_seed(self):
        self.d._network_name = lambda: ""
        self.d._seed_last_content_test()
        self.assertFalse(self.d._content_seeded)


class SpeedTrustEndToEnd(unittest.TestCase):
    """The same thing through speed_score, where the samples come from the
    store and the peak has to be matched to this network."""

    NET = "x3me"

    def setUp(self):
        from nexthopd.daemon import Daemon
        self.dir = tempfile.TemporaryDirectory()
        os.environ["XDG_STATE_HOME"] = self.dir.name
        self.d = Daemon()
        self.now = time.time()

    def tearDown(self):
        self.d.store.close()
        del os.environ["XDG_STATE_HOME"]
        self.dir.cleanup()

    def content(self, down, ago, network=None):
        self.d.store.put_test(int(self.now - ago), "content", "cloudflare",
                              down_mbps=down, up_mbps=10.0, ok=True,
                              network=self.NET if network is None else network)

    def peak(self, down, ago, network=None):
        self.d.store.put_test(int(self.now - ago), "peak", "cloudflare",
                              down_mbps=down, up_mbps=50.0, ok=True,
                              network=self.NET if network is None else network)

    def test_the_arrival_check_alone_is_reported_but_not_counted(self):
        self.content(63.4, 300)
        spd, ctx = self.d.speed_score(self.now, self.NET)
        self.assertIsNotNone(spd)              # still shown
        self.assertEqual(ctx["samples"], 1)
        self.assertFalse(ctx["scored"])        # but not the headline

    def test_a_second_check_makes_it_count(self):
        self.content(63.4, 300)
        self.content(380.0, 60)
        spd, ctx = self.d.speed_score(self.now, self.NET)
        self.assertTrue(ctx["scored"])
        # Median of two takes the higher, so one clean check recovers it.
        self.assertEqual(ctx["last_down"], 380.0)

    def test_a_fresh_peak_here_withdraws_a_contradicted_figure(self):
        self.content(63.4, 900)
        self.content(70.0, 300)
        self.peak(251.4, 120)
        spd, ctx = self.d.speed_score(self.now, self.NET)
        self.assertEqual(ctx["peak_down"], 251.4)
        self.assertFalse(ctx["scored"])

    def test_the_context_says_what_the_tooltip_needs(self):
        # The pillar's hover text names the checks behind the median and,
        # when a test withdrew the figure, when that ends. Published by the
        # daemon so the QML never copies PEAK_FRESH_S or MIN_SPEED_SAMPLES.
        self.content(165.3, 600)
        self.content(96.3, 1800)
        self.content(113.8, 3600)
        self.peak(365.3, 120)
        _, ctx = self.d.speed_score(self.now, self.NET)
        self.assertEqual(ctx["checks_down"], [165.3, 96.3, 113.8])  # newest first
        self.assertEqual(ctx["last_down"], 113.8)                   # their median
        peak_ts = int(self.now - 120)
        self.assertEqual(ctx["peak_ts"], peak_ts)
        self.assertEqual(ctx["peak_until"], peak_ts + PEAK_FRESH_S)
        self.assertEqual(ctx["min_samples"], score.MIN_SPEED_SAMPLES)
        self.assertFalse(ctx["scored"])

    def test_no_fresh_peak_means_no_peak_times(self):
        self.content(63.4, 900)
        self.content(70.0, 300)
        _, ctx = self.d.speed_score(self.now, self.NET)
        self.assertIsNone(ctx["peak_ts"])
        self.assertIsNone(ctx["peak_until"])

    def test_a_peak_from_another_network_says_nothing_about_this_one(self):
        self.content(63.4, 900)
        self.content(70.0, 300)
        self.peak(251.4, 120, network="SomeHotel")
        _, ctx = self.d.speed_score(self.now, self.NET)
        self.assertIsNone(ctx["peak_down"])
        self.assertTrue(ctx["scored"])

    def test_a_stale_peak_no_longer_speaks_for_the_line(self):
        self.content(63.4, 900)
        self.content(70.0, 300)
        self.peak(251.4, PEAK_FRESH_S + 60)
        _, ctx = self.d.speed_score(self.now, self.NET)
        self.assertIsNone(ctx["peak_down"])
        self.assertTrue(ctx["scored"])


class AnchorSetting(unittest.TestCase):
    def test_a_leading_dash_is_not_an_anchor(self):
        check = Config.SCHEMA["internetAnchor"][1]
        for bad in ("-1.1.1.1", "--help", "-", "-x.example", ".x", ""):
            self.assertIsNone(check(bad), bad)
        for ok in ("1.1.1.1", "::1", "2606:4700:4700::1111", "dns.google", "a"):
            self.assertEqual(check(ok), ok)


class BandwidthTestsTakeTurns(unittest.TestCase):
    def test_one_test_at_a_time(self):
        import types
        from nexthopd.daemon import Daemon

        def idle(peak, content):
            return Daemon.tests_idle(types.SimpleNamespace(
                peak_running=peak, content_running=content))

        self.assertTrue(idle(False, False))
        self.assertFalse(idle(True, False))
        self.assertFalse(idle(False, True))


class LinkOffTheLoop(unittest.TestCase):
    """The local-end snapshot is three subprocesses with 2 s timeouts each;
    the loop reads the collector's latest dict and never waits for them."""

    def test_reading_never_waits_for_a_slow_snapshot(self):
        import threading
        from nexthopd.daemon import LinkCollector
        calls = []
        gate = threading.Event()

        def slow(anchor):
            calls.append(anchor)
            if len(calls) > 1:
                gate.wait(5.0)          # the second read hangs like a wedged iw
            return {"iface": "wlo1", "kind": "wifi", "n": len(calls),
                    "station": {"tx_retries": 1}}

        c = LinkCollector(lambda: "1.1.1.1", snapshot_fn=slow, interval_s=0.01)
        c.start()
        self.addCleanup(c.stop)
        self.addCleanup(gate.set)
        # start() took the first snapshot itself, so there is one to read...
        self.assertEqual(c.latest["n"], 1)
        # ...and reading while the thread is stuck costs nothing.
        deadline = time.monotonic() + 2.0
        while len(calls) < 2 and time.monotonic() < deadline:
            time.sleep(0.005)
        t0 = time.monotonic()
        snap = c.latest
        self.assertLess(time.monotonic() - t0, 0.05)
        self.assertEqual(snap["n"], 1)
        # A copy: annotating it does not reach the collector's own dict.
        snap["station"]["retry_pct"] = 50.0
        self.assertNotIn("retry_pct", c.latest["station"])

    def test_a_failing_snapshot_keeps_the_last_good_one(self):
        from nexthopd.daemon import LinkCollector
        state = {"n": 0}

        def flaky(anchor):
            state["n"] += 1
            if state["n"] > 1:
                raise OSError("iw went away")
            return {"iface": "wlo1", "n": 1}

        c = LinkCollector(lambda: "x", snapshot_fn=flaky, interval_s=0.01)
        c.start()
        self.addCleanup(c.stop)
        deadline = time.monotonic() + 2.0
        while state["n"] < 3 and time.monotonic() < deadline:
            time.sleep(0.005)
        self.assertGreaterEqual(state["n"], 3)
        self.assertEqual(c.latest, {"iface": "wlo1", "n": 1})
        self.assertTrue(c.is_alive())


class SnapshotFreshnessBudget(unittest.TestCase):
    """Nothing on the loop may be budgeted for longer than the snapshot it
    delays is allowed to be old.

    The loop writes live.json and then does work. `AppTraffic.poll()` is
    the only blocking call left in that stretch, so its deadline is how
    stale live.json can get — and past `BarWidget.staleAfterS` the bar
    stops believing the daemon: glyph only, no index, no headline, and
    since 0.2.39 no liveness ring on the path sparklines. Both numbers
    were 5: one file's worst case was exactly the other file's failure
    threshold, so a single slow `ss` could report a perfectly healthy
    daemon as absent.

    Pin the relationship, not either number — they live in different
    files and in different languages, and neither one is wrong alone.
    """

    def stale_after_s(self):
        import re
        src = (REPO / "BarWidget.qml").read_text()
        m = re.search(r"property\s+int\s+staleAfterS\s*:\s*(\d+)", src)
        self.assertIsNotNone(
            m, "staleAfterS is gone from BarWidget — find where the "
               "staleness contract moved and re-point this test")
        return float(m.group(1))

    def test_the_blocking_poll_fits_well_inside_the_staleness_contract(self):
        from nexthopd.apps import AppTraffic
        contract = self.stale_after_s()
        self.assertLess(
            AppTraffic.POLL_DEADLINE_S, contract / 2.0,
            "a full-deadline ss read would age live.json into the "
            "bar's no-data state on a healthy daemon")

    def test_a_slow_pass_is_not_mistaken_for_time_nobody_watched(self):
        """The outage watch treats a long gap between passes as the machine
        having slept (#6). The slowest legitimate pass is a tick plus the
        whole poll budget; if that ever reached the threshold, a busy loop
        would silently forget runs of losses it had in fact been watching."""
        from nexthopd.apps import AppTraffic
        tick = 0.5
        self.assertLess(tick + AppTraffic.POLL_DEADLINE_S,
                        UNWATCHED_AFTER_S / 2.0)

    def test_the_poll_deadline_covers_the_reap_too(self):
        """The budget is the call's, not the read's — see `_reap`."""
        from nexthopd.apps import REAP_RESERVE_S, AppTraffic
        self.assertLess(REAP_RESERVE_S, AppTraffic.POLL_DEADLINE_S)


class LiveJsonContract(unittest.TestCase):
    """Every key the QML reads off live.json must be one compose_live
    publishes. The dict literal is the contract; this pins the two halves
    to each other, so a renamed or dropped key fails here rather than as a
    blank in the panel."""

    @staticmethod
    def published():
        import ast
        src = (REPO / "nexthopd" / "daemon.py").read_text()
        fn = next(n for n in ast.walk(ast.parse(src))
                  if isinstance(n, ast.FunctionDef) and n.name == "compose_live")
        ret = [n for n in ast.walk(fn)
               if isinstance(n, ast.Return) and isinstance(n.value, ast.Dict)][-1]
        keys, nested = set(), {}
        for k, v in zip(ret.value.keys, ret.value.values):
            if isinstance(k, ast.Constant):
                keys.add(k.value)
                if isinstance(v, ast.Dict):
                    nested[k.value] = {kk.value for kk in v.keys
                                       if isinstance(kk, ast.Constant)}
        return keys, nested

    @staticmethod
    def read_by_qml():
        import re
        reads, nested = set(), {}
        for q in REPO.glob("*.qml"):
            for m in re.finditer(r"\blive\.([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?",
                                 q.read_text()):
                if m.group(1) == "json":       # the file's name, in prose
                    continue
                reads.add(m.group(1))
                if m.group(2):
                    nested.setdefault(m.group(1), set()).add(m.group(2))
        return reads, nested

    def test_qml_reads_only_what_the_daemon_publishes(self):
        keys, nested_keys = self.published()
        reads, nested_reads = self.read_by_qml()
        self.assertTrue(reads, "the scan found nothing — the regex is broken")
        self.assertEqual(reads - keys, set())
        for parent, fields in nested_reads.items():
            if parent in nested_keys:
                self.assertEqual(fields - nested_keys[parent], set(), parent)

    def test_the_keys_the_shell_service_relies_on_are_published(self):
        keys, _ = self.published()
        # The version handover and the liveness watch cannot work without these.
        self.assertTrue({"t", "pid", "pid_start", "daemon_version", "state"} <= keys)


class ContentHint(unittest.TestCase):
    """What the daemon hands the check to size itself with."""

    class Store:
        def __init__(self, rows):
            self.rows = rows

        def tests(self, limit=20, kind=None):
            return self.rows[:limit]

    def hint(self, rows, network):
        d = Daemon.__new__(Daemon)
        d.store = self.Store(rows)
        return Daemon._content_hint(d, network)

    def row(self, network, down, up, ok=True):
        return {"ok": ok, "network": network, "down_mbps": down, "up_mbps": up}

    def test_nothing_stored_gives_no_hint(self):
        self.assertEqual(self.hint([], "home"), (None, None))

    def test_only_this_network_counts(self):
        rows = [self.row("cafe", 900.0, 400.0), self.row("home", 90.0, 20.0)]
        self.assertEqual(self.hint(rows, "home"), (90.0, 20.0))

    def test_the_best_recent_reading_wins_not_the_last(self):
        # A check that came in low must not shrink the next transfer, which
        # would read lower again: sizing off the last reading is a ratchet.
        rows = [self.row("home", 40.0, 5.0),
                self.row("home", 380.0, 90.0),
                self.row("home", 350.0, 88.0)]
        self.assertEqual(self.hint(rows, "home"), (380.0, 90.0))

    def test_failed_and_empty_readings_are_skipped(self):
        rows = [self.row("home", 900.0, 400.0, ok=False),
                self.row("home", None, None),
                self.row("home", 120.0, 30.0)]
        self.assertEqual(self.hint(rows, "home"), (120.0, 30.0))

    def test_a_direction_with_no_readings_stays_none(self):
        rows = [self.row("home", 120.0, None)]
        self.assertEqual(self.hint(rows, "home"), (120.0, None))


class LoadFloor(unittest.TestCase):
    """What counts as a busy link, for the loaded/idle latency split.

    The split used to borrow the Wi-Fi power-save floor of 25 kB/s, which on
    this laptop sat inside the idle distribution: median minute 18 kB/s, p75
    42 kB/s, and 36.6% of all minutes tagged loaded. Across 8,971 stored
    minutes the loaded half read FASTER than the idle half 57% of the time —
    a link cannot answer faster while busy, and a coin flip is what two
    buckets holding the same thing look like.
    """

    class Link:
        latest = {"ssid": "home"}

    class Store:
        def __init__(self, mbps):
            self.mbps = mbps
            self.calls = 0

        def baseline_speed(self, **kw):
            self.calls += 1
            return self.mbps

    def daemon(self, mbps):
        d = Daemon.__new__(Daemon)
        d.link = self.Link()
        d.store = self.Store(mbps)
        return d

    def test_the_floor_is_a_tenth_of_what_the_line_carries(self):
        d = self.daemon(400.0)                       # 400 Mbps = 50 MB/s
        self.assertAlmostEqual(d.load_floor_bps(1000.0), 5_000_000.0, delta=1)

    def test_a_slow_line_is_not_held_to_a_fast_line_s_bar(self):
        # The whole reason the number is a fraction: 5 MB/s is a tenth of
        # this laptop's line and more than a 10 Mbps line can ever carry, so
        # a fixed rate would switch the split off entirely down there.
        d = self.daemon(10.0)
        floor = d.load_floor_bps(1000.0)
        self.assertLess(floor, 10.0 * 1e6 / 8)
        self.assertGreaterEqual(floor, LOAD_FLOOR_BPS)

    def test_an_unmeasured_line_falls_back_to_the_floor(self):
        self.assertEqual(self.daemon(None).load_floor_bps(1000.0), LOAD_FLOOR_BPS)

    def test_background_chatter_never_reaches_the_floor(self):
        # The stored median minute and p75 on this machine.
        d = self.daemon(400.0)
        floor = d.load_floor_bps(1000.0)
        for chatter in (18_020, 42_290, 182_094):
            self.assertLess(chatter, floor)

    def test_it_is_read_once_a_minute_not_twice_a_second(self):
        d = self.daemon(400.0)
        for tick in range(0, 120, 1):
            d.load_floor_bps(1000.0 + tick * 0.5)
        self.assertLessEqual(d.store.calls, 2)

    def test_a_store_that_throws_does_not_stop_the_probes(self):
        d = self.daemon(400.0)

        def boom(**kw):
            raise RuntimeError("db is busy")

        d.store.baseline_speed = boom
        self.assertEqual(d.load_floor_bps(1000.0), LOAD_FLOOR_BPS)


class RoamDoesNotResetTheSeries(unittest.TestCase):
    """A roam is the same network, so the history must survive it.

    Raised by the HopSense session 2026-09-12: their sparkline filters rows by
    network fingerprint because their sink keeps every network a device has
    been on. Ours resets upstream instead, on a route change — so the question
    is whether a BSSID change without a gateway change counts as one. It must
    not: this laptop's own network kicked every station once a minute for a
    while, and a series that reset on each roam would be permanently empty.
    """

    def daemon(self, route):
        d = Daemon.__new__(Daemon)
        d.route = route
        d.config = {"internetAnchor": "1.1.1.1"}
        d.rebuilt = []
        d._rebuild_probes = lambda fresh: d.rebuilt.append(fresh)
        return d

    def run_with(self, current, fresh):
        d = self.daemon(current)
        real = daemon_mod.net.route_to
        daemon_mod.net.route_to = lambda anchor: fresh
        try:
            Daemon.restart_probes_if_route_changed(d)
        finally:
            daemon_mod.net.route_to = real
        return d.rebuilt

    def test_a_roam_keeps_the_series(self):
        # Same gateway, same interface: only the access point changed.
        here = {"gateway": "192.168.10.1", "iface": "wlo1"}
        self.assertEqual(self.run_with(here, dict(here)), [])

    def test_a_different_gateway_resets(self):
        rebuilt = self.run_with({"gateway": "192.168.10.1", "iface": "wlo1"},
                                {"gateway": "10.0.0.1", "iface": "wlo1"})
        self.assertEqual(len(rebuilt), 1)

    def test_a_different_interface_resets(self):
        # Docking: the same address on a different link is a different path.
        rebuilt = self.run_with({"gateway": "192.168.10.1", "iface": "wlo1"},
                                {"gateway": "192.168.10.1", "iface": "eth0"})
        self.assertEqual(len(rebuilt), 1)

    def follow(self, current, snap):
        d = self.daemon(current)
        d.link = type("Link", (), {"latest": snap})()
        real = daemon_mod.net.route_to

        def no_subprocess(anchor):
            raise AssertionError("the loop must use the link thread's route")
        daemon_mod.net.route_to = no_subprocess
        try:
            Daemon.follow_route(d)
        finally:
            daemon_mod.net.route_to = real
        return d.rebuilt

    def test_a_new_gateway_is_followed_from_the_link_snapshot(self):
        # #6: waking on another network, the router leg pinged the old
        # gateway until the minute flush noticed — 61 s of "router
        # unreachable" on every such wake.
        rebuilt = self.follow({"gateway": "192.168.10.1", "iface": "wlo1"},
                              {"iface": "wlo1", "gateway": "192.168.1.1",
                               "src": "192.168.1.20", "kind": "wifi",
                               "bssid": "b4:86:18:8c:25:fe"})
        self.assertEqual(rebuilt, [{"iface": "wlo1", "gateway": "192.168.1.1",
                                    "src": "192.168.1.20"}])

    def test_following_the_snapshot_keeps_the_roam_and_outage_rules(self):
        here = {"gateway": "192.168.10.1", "iface": "wlo1"}
        self.assertEqual(self.follow(here, dict(here, bssid="aa:bb")), [])
        self.assertEqual(self.follow(here, {"iface": "", "gateway": "",
                                            "kind": "none"}), [])
        self.assertEqual(self.follow(here, {}), [])     # no snapshot yet

    def test_losing_the_route_is_an_outage_not_a_new_network(self):
        # Resetting here throws away the run-up to the drop, which is the one
        # window a user wants afterwards.
        self.assertEqual(
            self.run_with({"gateway": "192.168.10.1", "iface": "wlo1"},
                          {"gateway": None, "iface": "wlo1"}), [])


if __name__ == "__main__":
    unittest.main()


class InstrumentPool(unittest.TestCase):
    """What the latency pool probes (0.2.71, HopSense probe-pool-v1)."""

    def pool(self, anchor="1.1.1.1"):
        d = Daemon.__new__(Daemon)
        d.config = {"internetAnchor": anchor}
        return d._instrument_pool()

    def test_the_content_checks_host_is_never_a_latency_instrument(self):
        # speed.cloudflare.com rate-limits __down per source address; its
        # handshakes at probe cadence spent a quota the hourly check needs.
        for anchor in ("1.1.1.1", "1.0.0.1", "9.9.9.9"):
            targets = [t for _, _, t in self.pool(anchor)]
            self.assertFalse(any("speed.cloudflare.com" in t for t in targets))

    def test_the_default_pool(self):
        self.assertEqual([(k, t) for k, _, t in self.pool()],
                         [("icmp-anchor", "1.1.1.1"), ("tcp-anchor", "1.1.1.1:443"),
                          ("tcp-cf", "1.0.0.1:443"), ("tcp-google", "dns.google:443")])

    def test_no_instrument_twice_when_the_anchor_is_the_cloudflare_address(self):
        pool = self.pool("1.0.0.1")
        tcp = [t for _, kind, t in pool if kind == "tcp"]
        self.assertEqual(len(tcp), len(set(tcp)))
        self.assertIn(("tcp-cf", "tcp", "1.1.1.1:443"), pool)


class MainLoopWatchdogTests(unittest.TestCase):
    def test_fires_when_beats_stop(self):
        now = [100.0]
        fired = []
        wd = daemon_mod.MainLoopWatchdog(
            timeout_s=10.0, check_interval_s=0.02,
            clock=lambda: now[0], main_alive=lambda: True,
            on_hang=lambda: fired.append(True))
        wd.start()
        self.addCleanup(wd.stop)
        time.sleep(0.06)
        self.assertEqual(fired, [])
        now[0] = 115.0
        time.sleep(0.08)
        self.assertEqual(fired, [True])

    def test_fires_when_main_thread_is_dead(self):
        alive = [True]
        fired = []
        wd = daemon_mod.MainLoopWatchdog(
            timeout_s=60.0, check_interval_s=0.02,
            clock=lambda: 100.0, main_alive=lambda: alive[0],
            on_hang=lambda: fired.append(True))
        wd.start()
        self.addCleanup(wd.stop)
        time.sleep(0.05)
        self.assertEqual(fired, [])
        alive[0] = False
        time.sleep(0.08)
        self.assertEqual(fired, [True])

    def test_beats_keep_watchdog_quiet(self):
        now = [100.0]
        fired = []
        wd = daemon_mod.MainLoopWatchdog(
            timeout_s=10.0, check_interval_s=0.02,
            clock=lambda: now[0], main_alive=lambda: True,
            on_hang=lambda: fired.append(True))
        wd.start()
        for _ in range(4):
            now[0] += 5.0
            wd.beat()
            time.sleep(0.03)
        wd.stop()
        self.assertEqual(fired, [])
