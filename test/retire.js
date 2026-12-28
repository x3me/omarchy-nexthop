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
// 0.2's own lock is looked for under a state folder of this test's
// (XDG_STATE_HOME), never the machine's: an impostor from another folder
// takes it with flock as nexthopd does, then lets it go.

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
const stateHome = path.join(base, "state");
const oldLock = path.join(stateHome, "nexthop", "nexthopd.lock");
fs.mkdirSync(path.dirname(oldLock), { recursive: true });
// A checkout of someone's own whose nexthopd holds 0.2's lock as 0.2 did
// (flock, its pid written in), until SIGUSR1 lets it go; it runs on.
const holderDir = path.join(base, "their-other-checkout");
fs.mkdirSync(path.join(holderDir, "nexthopd"), { recursive: true });
fs.writeFileSync(path.join(holderDir, "nexthopd", "__main__.py"),
  "import fcntl, os, signal, time\n"
  + "fd = os.open(os.environ['OLD_LOCK'], os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)\n"
  + "fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
  + "os.ftruncate(fd, 0); os.write(fd, str(os.getpid()).encode())\n"
  + "signal.signal(signal.SIGUSR1, lambda *a: fcntl.flock(fd, fcntl.LOCK_UN))\n"
  + "while True: time.sleep(1)\n");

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

// A stand-in `head` for one run: the kernel's table read as empty, or as a
// read that fails, while every other read is the real one. The lock itself
// is untouched: what a listing that misses a row looks like.
const headBin = path.join(base, "head-bin");
fs.mkdirSync(headBin);
const realHead = spawnSync("sh", ["-c", "command -v head"], { encoding: "utf8" }).stdout.trim();
fs.writeFileSync(path.join(headBin, "head"), "#!/bin/sh\nlast=\"\"; for a in \"$@\"; do last=$a; done\n"
  + "if [ \"$last\" = /proc/locks ]; then case ${LOCKS_LISTING:-} in empty) exit 0 ;; fail) exit 1 ;; esac; fi\n"
  + "exec " + realHead + " \"$@\"\n", { mode: 0o755 });

function run(show, state, home, listing) {
  fs.writeFileSync(log, "");
  const r = spawnSync("sh", [SCRIPT, ours], {
    encoding: "utf8",
    timeout: 30000,
    env: Object.assign({}, process.env, {
      PATH: (listing ? headBin + ":" : "") + fakeBin + ":" + process.env.PATH,
      LOCKS_LISTING: listing || "",
      SYSTEMCTL_LOG: log,
      UNIT_SHOW: show,
      XDG_STATE_HOME: state === undefined ? stateHome : state,
      HOME: home || process.env.HOME,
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

// What the session makes of a run: sessionlogic.js fed the script's exit
// and facts, as Session.qml does. Confirmed (retire "ok") is what lets the
// engine start and the panel offer 0.2's removal (Panel.qml's
// switchNoteDue reads it; test/session.js holds that wiring).
const load = (f, names) => new Function(fs.readFileSync(path.join(REPO, f), "utf8")
  + "\nreturn {" + names.map((n) => n + ": " + n).join(", ") + "};")();
const L = load("sessionlogic.js", ["initialState", "onStart", "onRetired", "onProbe"]);
const A = load("agent.js", ["retireFacts"]);
function sessionAfter(r) {
  const s = L.initialState(true);
  L.onStart(s);
  L.onRetired(s, r.code, A.retireFacts(r.out.join("\n")), 0);
  const p = L.onProbe(s, "free", 0);
  return { retired: s.retire === "ok", started: p.some((a) => a.do === "start") };
}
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
    equal(r.out[r.out.length - 1], "old-lock free", "0.2's lock free, said last");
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
                                              SYSTEMCTL_LOG: log, UNIT_SHOW: "", XDG_STATE_HOME: stateHome }) });
      const took = Date.now() - t0;
      const st = stateOf(c.pid);
      equal(rr.stdout.includes("stopped " + c.pid), true, name + ": said stopped");
      equal(took >= atLeast, true, name + ": waited for it (" + took + " ms)");
      equal(st === "Z" || st === "gone", true, name + ": exited before the script returned (" + st + ")");
      await sleep(200);
      equal(alive(c), false, name + ": gone");
      if (sig) equal(c.signalCode, sig, name + ": by " + sig);
    }

    // 6. 0.2's lock, held by a nexthopd from another checkout (the lock is
    //    one a user, not one a folder): left alone, and not confirmed; once
    //    it lets the lock go, confirmed, while it runs on, still named.
    const holder = spawn(py, ["-m", "nexthopd"], { cwd: fs.realpathSync(holderDir), stdio: "ignore",
      env: Object.assign({}, process.env, { OLD_LOCK: oldLock }) });
    children.push(holder);
    await sleep(600);
    r = run("");
    equal(r.code, 1, "0.2's lock held elsewhere: exit 1");
    equal(r.out.includes("elsewhere " + holder.pid) && r.out.includes("old-lock held " + holder.pid), true,
          "named elsewhere, and as the lock's holder: " + JSON.stringify(r.out));
    equal(alive(holder), true, "the holder is left alone");
    equal(sessionAfter(r), { retired: false, started: false }, "held, named: no start, no removal offered");
    // The table misses the row (as a listing read while other locks are
    // let go does), or cannot be read: the lock itself still refuses a
    // try, so it is never free; the holder cannot be named.
    for (const listing of ["empty", "fail"]) {
      r = run("", undefined, undefined, listing);
      equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"],
            `held, the table ${listing === "empty" ? "listing nothing" : "failing"}: unknown, never free`);
      equal(sessionAfter(r), { retired: false, started: false },
            `held, the table ${listing}: no start, no removal offered`);
    }
    // A folder above the lock that may not be searched (after the holder
    // took it): a test of the file then says "not there" as if it were
    // missing, which is no proof. Unknown, for the lock's own folder and
    // for the state folder above it; search given back, still held.
    if (!asRoot) {
      for (const dir of [path.dirname(oldLock), stateHome]) {
        fs.chmodSync(dir, 0o600);
        try {
          r = run("");
          equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"],
                `held, ${path.basename(dir)} not searchable: unknown, never free`);
          equal(sessionAfter(r), { retired: false, started: false },
                `held, ${path.basename(dir)} not searchable: no start, no removal offered`);
        } finally { fs.chmodSync(dir, 0o700); }
        r = run("");
        equal([r.code, r.out[r.out.length - 1], sessionAfter(r).started], [1, "old-lock held " + holder.pid, false],
              `${path.basename(dir)} searchable again: still held, still no start`);
      }
    }
    holder.kill("SIGUSR1");
    await sleep(400);
    r = run("");
    equal([r.code, r.out[r.out.length - 1]], [0, "old-lock free"], "the lock let go: confirmed");
    equal(r.out.includes("elsewhere " + holder.pid) && alive(holder), true, "the holder still named, still running");
    equal(sessionAfter(r), { retired: true, started: true }, "let go: the engine starts");
    for (const listing of ["empty", "fail"]) {
      r = run("", undefined, undefined, listing);
      equal([r.code, r.out[r.out.length - 1]], [0, "old-lock free"], `let go, the table ${listing}: the try says free`);
      equal(sessionAfter(r), { retired: true, started: true }, `let go, the table ${listing}: the engine starts`);
    }
    equal(fs.existsSync(oldLock), true, "the lock file is left where it was");
    const noLockState = path.join(base, "no-lock-state");
    fs.mkdirSync(path.join(noLockState, "nexthop"), { recursive: true });
    fs.writeFileSync(path.join(noLockState, "nexthop", "history.db"), "");
    r = run("", noLockState);
    equal([r.code, r.out[r.out.length - 1], fs.readdirSync(path.join(noLockState, "nexthop"))], [0, "old-lock free", ["history.db"]],
          "0.2's folder with no lock file: free, and nothing created");
    // No `timeout` to bound the try: no try, unknown (a free lock is not
    // taken as free unproven); no lock file needs no try.
    {
      const noTimeout = path.join(base, "bin-no-timeout");
      fs.mkdirSync(noTimeout);
      for (const d of String(process.env.PATH).split(":")) {
        let names = [];
        try { names = fs.readdirSync(d); } catch (e) { continue; }
        for (const nm of names) {
          if (nm === "timeout" || fs.existsSync(path.join(noTimeout, nm))) continue;
          try { fs.symlinkSync(path.join(d, nm), path.join(noTimeout, nm)); } catch (e) {}
        }
      }
      const bare = (state) => spawnSync("sh", [SCRIPT, ours], { encoding: "utf8", timeout: 30000,
        env: Object.assign({}, process.env, { PATH: fakeBin + ":" + noTimeout, SYSTEMCTL_LOG: log, UNIT_SHOW: "",
                                              XDG_STATE_HOME: state }) });
      let rr = bare(stateHome);
      equal([rr.status, rr.stdout.trim().split("\n").pop()], [1, "old-lock unknown"], "no timeout: the try is not made, unknown");
      rr = bare(noLockState);
      equal([rr.status, rr.stdout.trim().split("\n").pop()], [0, "old-lock free"], "no timeout, no lock file: free");
    }
    // A fresh home: no ~/.local at all, XDG_STATE_HOME unset.
    const freshHome = path.join(base, "fresh-home");
    fs.mkdirSync(freshHome);
    r = run("", "", freshHome);
    equal([r.code, r.out[r.out.length - 1], fs.readdirSync(freshHome)], [0, "old-lock free", []],
          "a fresh home with no state folder: free, and nothing created");
    equal(sessionAfter(r), { retired: true, started: true }, "a fresh home: the engine starts");
    // A lock of another kind on it, a link where it goes, and a state
    // folder that cannot be told from here.
    const posix = spawn(py, ["-c", "import fcntl, os, time\n"
      + "fd = os.open(os.environ['OLD_LOCK'], os.O_RDWR)\nfcntl.lockf(fd, fcntl.LOCK_EX)\ntime.sleep(60)\n"],
      { stdio: "ignore", env: Object.assign({}, process.env, { OLD_LOCK: oldLock }) });
    children.push(posix);
    await sleep(500);
    r = run("");
    equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"], "a POSIX lock on it: unknown, not free");
    posix.kill("SIGKILL");
    await sleep(200);
    const linked = path.join(base, "linked-state");
    fs.mkdirSync(path.join(linked, "nexthop"), { recursive: true });
    fs.symlinkSync(oldLock, path.join(linked, "nexthop", "nexthopd.lock"));
    r = run("", linked);
    equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"], "a link where the lock goes: not tried through, unknown");
    const closed = path.join(base, "closed-state");
    fs.mkdirSync(path.join(closed, "nexthop"), { recursive: true });
    fs.writeFileSync(path.join(closed, "nexthop", "nexthopd.lock"), "");
    fs.chmodSync(path.join(closed, "nexthop", "nexthopd.lock"), 0);
    if (!asRoot) {
      r = run("", closed);
      equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"], "a lock file it cannot open: the try fails, unknown");
    }
    const fifoState = path.join(base, "fifo-state");
    fs.mkdirSync(path.join(fifoState, "nexthop"), { recursive: true });
    spawnSync("mkfifo", [path.join(fifoState, "nexthop", "nexthopd.lock")]);
    const t0 = Date.now();
    r = run("", fifoState);
    equal([r.code, r.out[r.out.length - 1], Date.now() - t0 < 4000], [1, "old-lock unknown", true],
          "a FIFO where the lock goes: never opened, unknown");
    r = run("", "relative/state");
    equal([r.code, r.out[r.out.length - 1]], [1, "old-lock unknown"], "a relative XDG_STATE_HOME: unknown");
    const home = path.join(base, "home");
    fs.mkdirSync(path.join(home, ".local", "state", "nexthop"), { recursive: true });
    fs.writeFileSync(path.join(home, ".local", "state", "nexthop", "nexthopd.lock"), "");
    const homeHolder = spawn("flock", ["-o", "-x", path.join(home, ".local", "state", "nexthop", "nexthopd.lock"),
      "sleep", "30"], { stdio: "ignore" });
    children.push(homeHolder);
    await sleep(400);
    r = run("", "", home);
    equal([r.code, r.out[r.out.length - 1]], [1, "old-lock held " + homeHolder.pid],
          "no XDG_STATE_HOME: ~/.local/state/nexthop's lock, read as such");

    // 6b. Ours holds 0.2's lock, as every real nexthopd does: stopped first,
    //     so the lock is free by the time it is read, and confirmed at once.
    {
      const dir = path.join(base, "locked", "io.github.x3me.nexthop");
      fs.mkdirSync(path.join(dir, "nexthopd"), { recursive: true });
      fs.copyFileSync(path.join(holderDir, "nexthopd", "__main__.py"), path.join(dir, "nexthopd", "__main__.py"));
      const real = fs.realpathSync(dir);
      const c = spawn(py, ["-m", "nexthopd"], { cwd: real, stdio: "ignore",
        env: Object.assign({}, process.env, { OLD_LOCK: oldLock }) });
      children.push(c);
      await sleep(600);
      const rr = spawnSync("sh", [SCRIPT, real], { encoding: "utf8",
        env: Object.assign({}, process.env, { PATH: fakeBin + ":" + process.env.PATH,
                                              SYSTEMCTL_LOG: log, UNIT_SHOW: "", XDG_STATE_HOME: stateHome }) });
      const lines = rr.stdout.split("\n").filter(Boolean);
      equal([rr.status, lines.includes("stopped " + c.pid), lines[lines.length - 1]], [0, true, "old-lock free"],
            "ours holding 0.2's lock: stopped, then the lock read free: " + JSON.stringify(lines));
    }

    // 7. A TERM refused is not a process gone: still, exit 1, left running.
    //    `kill` is a regular builtin, so a function of that name outranks it.
    {
      const dir = path.join(base, "refused", "io.github.x3me.nexthop");
      fs.mkdirSync(path.join(dir, "nexthopd"), { recursive: true });
      fs.writeFileSync(path.join(dir, "nexthopd", "__main__.py"), "import time\ntime.sleep(120)\n");
      const real = fs.realpathSync(dir);
      const c = start(py, ["-m", "nexthopd"], real);
      await sleep(500);
      const rr = spawnSync("sh", ["-c", 'kill() { return 1; }; . "$0"', SCRIPT, real], { encoding: "utf8",
        env: Object.assign({}, process.env, { PATH: fakeBin + ":" + process.env.PATH,
                                              SYSTEMCTL_LOG: log, UNIT_SHOW: "", XDG_STATE_HOME: stateHome }) });
      equal(rr.status, 1, "a refused TERM: exit 1");
      equal(rr.stdout.split("\n").includes("still " + c.pid), true, "a refused TERM: still " + JSON.stringify(rr.stdout));
      equal(alive(c), true, "a refused TERM: it runs on, never taken for gone");
    }

    console.log("retire ok — by owner, exact argv, folder and start time; unit by folder and argv;"
      + " waits for the exit; 0.2's lock held elsewhere, then let go; a refused TERM"
      + (otherUser ? "; another user's daemon left alone" : " (the other-user case runs as root only)"));
  } finally {
    for (const c of children) if (alive(c)) c.kill("SIGKILL");
    fs.rmSync(base, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
