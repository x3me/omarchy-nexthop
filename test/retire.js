// bin/nexthop-retire stops the old engine by identity and nothing else.
//
// Real processes, not mocks: impostors of `python3 -m nexthopd` are started
// from throwaway folders, with a module of that name that only sleeps, and
// the script is pointed at one of those folders as if it were the plugin's.
// A fake `systemctl` first on PATH answers `show` with a canned unit and
// records what it was asked to do. The authorisation logic is the part that
// must be known to run: "if authorization logic cannot be unit-tested, it
// is not known to run" (the plugin's security doctrine).
//
// Only processes this harness started are ever pointed at; a nexthopd
// anyone else runs on the machine (a developer's own, from another folder)
// is reported `elsewhere` and left alone, which this test also checks.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const REPO = path.join(__dirname, "..");
const SCRIPT = path.join(REPO, "bin", "nexthop-retire");

const py = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
if (!py) {
  console.log("retire skipped (no python3 to play the old engine)");
  process.exit(0);
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), "nexthop-retire-"));
function pluginLike(name, modules) {
  const dir = path.join(base, name);
  for (const mod of modules) {
    fs.mkdirSync(path.join(dir, mod), { recursive: true });
    fs.writeFileSync(path.join(dir, mod, "__main__.py"), "import time\ntime.sleep(120)\n");
  }
  return fs.realpathSync(dir);
}
const ours = pluginLike("io.github.x3me.nexthop", ["nexthopd", "nexthopdx"]);
const other = pluginLike("a-checkout-of-their-own", ["nexthopd"]);

const children = [];
function start(argv0, args, cwd) {
  const c = spawn(argv0, args, { cwd, stdio: "ignore" });
  children.push(c);
  return c;
}
const target = start(py, ["-m", "nexthopd"], ours);          // the old engine, ours
const bare = start("python3", ["-m", "nexthopd"], ours);      // started as the service did
const elsewhere = start(py, ["-m", "nexthopd"], other);       // someone's own copy
const extraArg = start(py, ["-m", "nexthopd", "--x"], ours);  // not the exact argv
const otherModule = start(py, ["-m", "nexthopdx"], ours);     // a module that only starts alike
const plainSleep = start("sleep", ["120"], ours);             // same folder, not python

// Another user's daemon, the exact argv in our folder. Only a test run as
// root can own a second user's process, so this one is started only then
// (the container the deliberate breaks run in: ops note in the log); the
// user check must leave it alone even where the kill would succeed.
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;
let otherUser = null;
if (asRoot) {
  const uid = Number(process.env.RETIRE_OTHER_UID || 65534);
  for (const d of [path.dirname(ours), ours, path.join(ours, "nexthopd")]) fs.chmodSync(d, 0o755);
  otherUser = spawn(py, ["-m", "nexthopd"], { cwd: ours, stdio: "ignore", uid, gid: uid });
  children.push(otherUser);
}

// A fake systemctl: `show` prints the unit in UNIT_SHOW, every call is logged.
const fakeBin = path.join(base, "bin");
fs.mkdirSync(fakeBin);
const log = path.join(base, "systemctl.log");
fs.writeFileSync(path.join(fakeBin, "systemctl"),
  "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$SYSTEMCTL_LOG\"\n"
  + "case \"$*\" in *show*) printf '%s' \"$UNIT_SHOW\" ;; esac\nexit 0\n", { mode: 0o755 });

function unitShow({ load = "loaded", active = "active", enabled = "enabled",
                    wd = ours, argv = "/usr/bin/python3 -m nexthopd" } = {}) {
  return `LoadState=${load}\nActiveState=${active}\nUnitFileState=${enabled}\n`
    + `WorkingDirectory=${wd}\n`
    + `ExecStart={ path=/usr/bin/python3 ; argv[]=${argv} ; ignore_errors=no ; `
    + `start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }\n`;
}

function run(show) {
  fs.writeFileSync(log, "");
  const r = spawnSync("sh", [SCRIPT, ours], {
    encoding: "utf8",
    env: Object.assign({}, process.env, {
      PATH: fakeBin + ":" + process.env.PATH,
      SYSTEMCTL_LOG: log,
      UNIT_SHOW: show,
    }),
  });
  return { code: r.status, out: r.stdout.split("\n").filter(Boolean),
           calls: fs.readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

function equal(actual, expected, label) {
  const got = JSON.stringify(actual), want = JSON.stringify(expected);
  if (got !== want) throw new Error(label + ":\n  got  " + got + "\n  want " + want);
}
const alive = (c) => c.exitCode === null && c.signalCode === null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  try {
    await sleep(600);   // every impostor has started and imported its module
    for (const c of children) if (!alive(c)) throw new Error("an impostor did not start");

    // Usage.
    equal(spawnSync("sh", [SCRIPT]).status, 2, "no folder");
    equal(spawnSync("sh", [SCRIPT, path.join(base, "no-such")]).status, 2, "a missing folder");

    // 1. The unit is ours and running: turned off first, then the processes.
    let r = run(unitShow());
    equal(r.code, 0, "exit 0");
    equal(r.calls.includes("--user disable --now nexthopd.service"), true,
          "our unit is disabled and stopped");
    equal(r.out[0], "unit-stopped", "and said first");
    const stopped = r.out.filter((l) => l.startsWith("stopped ")).map((l) => Number(l.split(" ")[1]));
    equal(stopped.sort(), [target.pid, bare.pid].sort(),
          "exactly the two exact-argv daemons in this folder are signalled");
    const named = r.out.filter((l) => l.startsWith("elsewhere ")).map((l) => Number(l.split(" ")[1]));
    equal(named.includes(elsewhere.pid), true, "the copy in another folder is named");
    for (const c of [extraArg, otherModule, plainSleep])
      equal(named.includes(c.pid) || stopped.includes(c.pid), false,
            "pid " + c.pid + " is neither stopped nor named");
    await sleep(400);
    equal([alive(target), alive(bare)], [false, false], "both are gone");
    equal(target.signalCode, "SIGTERM", "by SIGTERM, not SIGKILL");
    equal([alive(elsewhere), alive(extraArg), alive(otherModule), alive(plainSleep)],
          [true, true, true, true], "nothing else was touched");
    if (otherUser) {
      equal(named.includes(otherUser.pid) || stopped.includes(otherUser.pid), false,
            "another user's daemon in this folder is neither stopped nor named");
      equal(alive(otherUser), true, "and it still runs");
    }

    // 2. Run again, as the service and the bar both do at every start: the
    //    daemons are gone, and a unit of ours already off is only said.
    r = run(unitShow({ active: "inactive", enabled: "disabled" }));
    equal(r.out.filter((l) => l.startsWith("stopped ")), [], "nothing stopped twice");
    equal(r.out[0], "unit-off", "an ours unit already off is said, not touched");
    equal(r.calls.some((c) => c.includes("disable")), false, "and not disabled again");

    // 3. A nexthopd.service that is not this plugin's is left as it is.
    for (const [show, what] of [
      [unitShow({ wd: other }), "another folder"],
      [unitShow({ argv: "/usr/bin/python3 -m nexthopd --verbose" }), "another argv"],
      [unitShow({ argv: "/usr/bin/node -m nexthopd" }), "not python"],
      [unitShow({ wd: path.join(base, "no-such") }), "a folder that is gone"],
    ]) {
      r = run(show);
      equal(r.out[0], "unit-kept", "unit kept: " + what);
      equal(r.calls.some((c) => c.includes("disable")), false, "never disabled: " + what);
    }

    // 4. No unit at all: no unit line.
    r = run(unitShow({ load: "not-found" }));
    equal(r.out.some((l) => l.startsWith("unit")), false, "no unit, nothing said");

    // 5. Stopped means exited. One that takes 1.5 s to close on SIGTERM is
    //    waited for; one that ignores it is killed after ten seconds, still
    //    the same process. Either way it is gone when the script returns
    //    (a zombie until this test reaps it: spawnSync holds the loop).
    const stateOf = (pid) => {
      try { return fs.readFileSync(`/proc/${pid}/stat`, "utf8").replace(/.*\) /s, "").split(" ")[0]; }
      catch (e) { return "gone"; }
    };
    for (const [name, body, atLeast, sig] of [
      ["slow", "import signal, sys, time\n"
        + "signal.signal(signal.SIGTERM, lambda *a: (time.sleep(1.5), sys.exit(0)))\ntime.sleep(120)\n", 1400, null],
      ["stubborn", "import signal, time\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\ntime.sleep(120)\n", 9500, "SIGKILL"],
    ]) {
      const dir = path.join(base, name, "io.github.x3me.nexthop");
      fs.mkdirSync(path.join(dir, "nexthopd"), { recursive: true });
      fs.writeFileSync(path.join(dir, "nexthopd", "__main__.py"), body);
      const real = fs.realpathSync(dir);
      const c = start(py, ["-m", "nexthopd"], real);
      await sleep(500);
      const t0 = Date.now();
      const rr = spawnSync("sh", [SCRIPT, real], { encoding: "utf8",
        env: Object.assign({}, process.env, { PATH: fakeBin + ":" + process.env.PATH,
                                              SYSTEMCTL_LOG: log, UNIT_SHOW: "" }) });
      const took = Date.now() - t0;
      const st = stateOf(c.pid);
      equal(rr.stdout.includes("stopped " + c.pid), true, name + ": said stopped");
      equal(took >= atLeast, true, name + ": waited for it (" + took + " ms)");
      equal(st === "Z" || st === "gone", true, name + ": exited before the script returned (" + st + ")");
      await sleep(200);
      equal(alive(c), false, name + ": gone");
      if (sig) equal(c.signalCode, sig, name + ": by " + sig);
    }

    console.log("retire ok — by owner, exact argv, folder and start time; unit by folder and argv;"
      + " waits for the exit"
      + (otherUser ? "; another user's daemon left alone" : " (the other-user case runs as root only)"));
  } finally {
    for (const c of children) if (alive(c)) c.kill("SIGKILL");
    fs.rmSync(base, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
