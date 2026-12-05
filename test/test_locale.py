"""#20: tools whose output we parse run under a pinned locale.

Under zh_CN ping prints `时间=21.5 毫秒` and the ICMP instrument read as
100 % loss on a working line. No translated locale is installed on CI, so
this pins the argument handed to the spawn, not the translation itself.
"""

import os
import subprocess
import unittest
from unittest import mock

from nexthopd import apps, linkevents, net, probes
from nexthopd.paths import tool_env


class Spawned(Exception):
    pass


def capture(store):
    def fake(*args, **kwargs):
        store.append(kwargs.get("env"))
        raise Spawned
    return fake


class ToolEnv(unittest.TestCase):
    def test_pins_messages_and_keeps_utf8(self):
        with mock.patch.dict(os.environ, {"LANG": "zh_CN.UTF-8",
                                          "LC_ALL": "zh_CN.UTF-8",
                                          "LANGUAGE": "zh_CN"}):
            env = tool_env()
            self.assertEqual(env["LC_ALL"], "C.UTF-8")
            self.assertEqual(env["LANG"], "C.UTF-8")
            self.assertNotIn("LANGUAGE", env)
            self.assertEqual(env["PATH"], os.environ["PATH"])
            # The daemon's own environment is untouched.
            self.assertEqual(os.environ["LC_ALL"], "zh_CN.UTF-8")


class EverySpawnCarriesIt(unittest.TestCase):
    def check(self, call, target):
        seen = []
        with mock.patch.object(subprocess, "Popen", side_effect=capture(seen)), \
             mock.patch.object(subprocess, "run", side_effect=capture(seen)), \
             mock.patch("shutil.which", return_value="/usr/bin/" + target):
            try:
                call()
            except Spawned:
                pass
        self.assertTrue(seen, f"{target} was not spawned")
        for env in seen:
            self.assertIsNotNone(env, f"{target} inherits the user's locale")
            self.assertEqual(env.get("LC_ALL"), "C.UTF-8")

    def test_ping(self):
        p = probes.PingProbe("192.0.2.1", probes.Series())
        self.check(p._run_once, "ping")

    def test_iw_event(self):
        self.check(linkevents.NlEvents()._run_once, "iw")

    def test_ss(self):
        self.check(lambda: apps.AppTraffic().poll(), "ss")

    def test_net_run(self):
        self.check(lambda: net._run_status(["iw", "dev"]), "iw")

    def test_ip_route(self):
        self.check(net._main_table, "ip")


if __name__ == "__main__":
    unittest.main()
