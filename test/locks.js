// The two helpers the session asks before it acts on another program:
// bin/hopsense-running (does HopSense's agent hold its lock?) and
// bin/engine-orphans (who holds the engine's lock, and is it an orphan?).
//
// Real processes and real locks, in a throwaway home: flock(1) holds a
// lock as an agent does; impostor engines are a copy of the system's sh
// (an ELF, so /proc/<pid>/exe names the copy) placed where an engine
// version goes and run as `nexthop-engine run`, which makes that shell run
// a file called `run` in its folder. An orphan is made the way a killed
// shell makes one: its parent exits, and it is handed to init or to the
// user's service manager. Only processes this test started are ever
// signalled: the helper is pointed at this test's home.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const REPO = path.join(__dirname, "..");
const RUNNING = path.join(REPO, "bin", "hopsense-running");
const ORPHANS = path.join(REPO, "bin", "engine-orphans");

const which = (t) => (spawnSync("sh", ["-c", 'command -v "$1"', "sh", t], { encoding: "utf8" }).stdout || "").trim();
const SH = fs.realpathSync(which("sh"));
const FLOCK = which("flock");
if (!FLOCK) { console.log("locks skipped (no flock here)"); process.exit(0); }

const base = fs.mkdtempSync(path.join(os.tmpdir(), "nexthop-locks-"));
const children = [];
const problems = [];
let checks = 0;
function check(ok, label, detail) { checks++; if (!ok) problems.push(label + (detail ? "\n  " + detail : "")); }
const sleep = (ms) => spawnSync("sleep", [String(ms / 1000)]);
const alive = (pid) => { try { const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return !/\) [ZX] /.test(st); } catch (e) { return false; } };
function waitFor(fn, ms) { for (let t = 0; t < ms; t += 50) { if (fn()) return true; sleep(50); } return fn(); }

function finish() {
  for (const c of children) { try { process.kill(c, "SIGKILL"); } catch (e) {} }
  fs.rmSync(base, { recursive: true, force: true });
}

try {
  // ---- hopsense-running ------------------------------------------------------------
  const home = path.join(base, "home");
  const state = path.join(home, ".local", "state", "hopsense");
  const lock = path.join(state, "agent.lock");
  const ask = (env) => spawnSync(SH, [RUNNING], { encoding: "utf8",
    env: Object.assign({ PATH: process.env.PATH, HOME: home }, env || {}) }).stdout.trim();

  check(ask() === "free", "no agent.lock: free", ask());
  check(!fs.existsSync(state), "asking creates nothing");
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(base, "elsewhere.lock"), "");
  fs.symlinkSync(path.join(base, "elsewhere.lock"), lock);
  const linkHolder = spawn(FLOCK, ["-o", "-x", path.join(base, "elsewhere.lock"), "sleep", "30"], { stdio: "ignore" });
  children.push(linkHolder.pid);
  sleep(300);
  check(ask() === "free", "a link where the lock goes is not followed", ask());
  fs.unlinkSync(lock);
  fs.writeFileSync(lock, "4242\n");
  check(ask() === "free", "a lock file nobody holds: free (a pid in a file is no evidence)", ask());

  // Held as the agent holds it: its pid written in, a write flock.
  const agent = spawn(SH, ["-c", 'echo $$ > "$1"; exec "$2" -o -x "$1" sleep 30', "sh", lock, FLOCK], { stdio: "ignore" });
  children.push(agent.pid);
  check(waitFor(() => ask().startsWith("held"), 3000), "held by the agent's flock: held", ask());
  check(ask() === "held " + agent.pid, "and by the pid it wrote", ask());
  process.kill(agent.pid, "SIGKILL");
  check(waitFor(() => ask() === "free", 3000), "the agent gone (a crash): free at once, whatever its file says", ask());
  check(fs.readFileSync(lock, "utf8").trim() === String(agent.pid), "its file still names it (what a reading would believe)");

  // A shared lock is no agent; a lock of another kind is not knowably one.
  const reader = spawn(FLOCK, ["-o", "-s", lock, "sleep", "30"], { stdio: "ignore" });
  children.push(reader.pid);
  sleep(300);
  check(ask() === "free", "a shared (read) lock: free", ask());
  process.kill(reader.pid, "SIGKILL");
  const py = which("python3");
  if (py) {
    const posix = spawn(py, ["-c", "import fcntl,sys,time\nf=open(sys.argv[1],'r+')\nfcntl.lockf(f,fcntl.LOCK_EX)\ntime.sleep(30)", lock], { stdio: "ignore" });
    children.push(posix.pid);
    check(waitFor(() => ask() === "unknown", 3000), "a POSIX lock on the file: unknown, never held or free", ask());
    process.kill(posix.pid, "SIGKILL");
  }
  // XDG_STATE_HOME decides where the agent's folder is.
  const xdg = path.join(base, "xdg");
  fs.mkdirSync(path.join(xdg, "hopsense"), { recursive: true });
  const xlock = path.join(xdg, "hopsense", "agent.lock");
  const xagent = spawn(SH, ["-c", 'echo $$ > "$1"; exec "$2" -o -x "$1" sleep 30', "sh", xlock, FLOCK], { stdio: "ignore" });
  children.push(xagent.pid);
  check(waitFor(() => ask({ XDG_STATE_HOME: xdg }).startsWith("held"), 3000), "XDG_STATE_HOME's folder is the one asked");
  check(waitFor(() => ask() === "free", 1000), "and the home's is not that one");

  // ---- engine-orphans ------------------------------------------------------------------
  const ehome = path.join(base, "ehome");
  const versions = path.join(ehome, ".local", "share", "nexthop-engine", "versions");
  function engineAt(ver) {
    const d = path.join(versions, ver);
    fs.mkdirSync(d, { recursive: true });
    const exe = path.join(d, "nexthop-engine");
    fs.copyFileSync(SH, exe);
    fs.chmodSync(exe, 0o755);
    const cwd = path.join(base, "cwd-" + ver);
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, "run"), "while :; do sleep 1; done\n");
    fs.writeFileSync(path.join(cwd, "runx"), "while :; do sleep 1; done\n");
    return { exe, cwd };
  }
  const helper = () => spawnSync(SH, [ORPHANS], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: ehome } });
  const lines = (r) => r.stdout.split("\n").filter(Boolean);

  // Owned: this process started it, and runs the helper too.
  const a = engineAt("0.1.97-aaaa");
  const owned = spawn(a.exe, ["run"], { cwd: a.cwd, stdio: "ignore" });
  children.push(owned.pid);
  // Elsewhere: a living parent that is not the one asking.
  const holderShell = spawn(SH, ["-c", '"$1" run & echo $!; wait', "sh", a.exe], { cwd: a.cwd, stdio: ["ignore", "pipe", "ignore"] });
  children.push(holderShell.pid);
  let elsewherePid = 0;
  holderShell.stdout.on("data", (d) => { elsewherePid = Number(String(d).trim()) || elsewherePid; });
  // An orphan: its parent exits at once.
  const b = engineAt("0.1.96-bbbb");
  const orphanPid = Number(spawnSync(SH, ["-c", '"$1" run >/dev/null 2>&1 & echo $!', "sh", b.exe],
    { cwd: b.cwd, encoding: "utf8" }).stdout.trim());
  children.push(orphanPid);
  // Not engines: another first argument; the system's own sh running a file
  // called nexthop-engine (its executable is not a version's).
  const notRun = spawn(a.exe, ["runx"], { cwd: a.cwd, stdio: "ignore" });
  children.push(notRun.pid);
  fs.writeFileSync(path.join(base, "nexthop-engine"), "while :; do sleep 1; done\n");
  const named = spawn(SH, [path.join(base, "nexthop-engine"), "run"], { cwd: a.cwd, stdio: "ignore" });
  children.push(named.pid);
  // A lookalike: its argv names a version's engine and `run`, but the
  // kernel says its executable is the system's sh.
  const lookalike = spawn(SH, ["run"], { argv0: a.exe, cwd: a.cwd, stdio: "ignore" });
  children.push(lookalike.pid);
  sleep(700);
  // (the event loop has to run once for elsewherePid)
  setTimeout(() => {}, 0);

  Promise.resolve().then(() => new Promise((r) => setTimeout(r, 100))).then(() => {
    try {
      children.push(elsewherePid);
      check(elsewherePid > 0 && alive(elsewherePid), "the elsewhere engine runs");
      check(alive(orphanPid), "the orphan runs");
      const pp = Number(fs.readFileSync(`/proc/${orphanPid}/stat`, "utf8").replace(/.*\) /s, "").split(" ")[1]);
      const pcomm = fs.readFileSync(`/proc/${pp}/comm`, "utf8").trim();
      check(pp === 1 || pcomm === "systemd", "the orphan was handed to init or the service manager", pp + " " + pcomm);
      const r = helper();
      const out = lines(r);
      check(r.status === 0, "exit 0");
      check(out.includes("owned " + owned.pid), "this shell's own engine: owned", JSON.stringify(out));
      check(out.includes("elsewhere " + elsewherePid), "another living parent's: elsewhere", JSON.stringify(out));
      check(out.includes("stopped " + orphanPid), "the orphan: stopped", JSON.stringify(out));
      check(!out.some((l) => l.endsWith(" " + notRun.pid) || l.endsWith(" " + named.pid) || l.endsWith(" " + lookalike.pid)),
        "a first argument other than run, an executable not a version's, an argv that only names one: not engines",
        JSON.stringify(out));
      check(fs.readFileSync(`/proc/${lookalike.pid}/cmdline`, "utf8").split("\0")[0] === a.exe, "the lookalike's argv names the engine");
      check(alive(owned.pid) && alive(elsewherePid) && alive(notRun.pid) && alive(named.pid) && alive(lookalike.pid),
        "nothing but the orphan was signalled");
      check(!alive(orphanPid), "the orphan has exited when the helper says stopped");

      // A version removed while its orphan runs (an update): still found by
      // the kernel's record of its executable, still stopped.
      const c = engineAt("0.1.95-cccc");
      const deletedPid = Number(spawnSync(SH, ["-c", '"$1" run >/dev/null 2>&1 & echo $!', "sh", c.exe],
        { cwd: c.cwd, encoding: "utf8" }).stdout.trim());
      children.push(deletedPid);
      sleep(400);
      fs.rmSync(path.join(versions, "0.1.95-cccc"), { recursive: true, force: true });
      const r2 = lines(helper());
      check(r2.includes("stopped " + deletedPid) && !alive(deletedPid),
        "an orphan of a version since removed: stopped", JSON.stringify(r2));
    } finally {
      finish();
    }
    if (problems.length) {
      for (const p of problems) console.error("FAIL " + p);
      process.exit(1);
    }
    console.log(`locks ok — ${checks} checks: HopSense's lock by the kernel's table, orphans by identity`);
  });
} catch (e) {
  finish();
  console.error(e.stack || e.message);
  process.exit(1);
}
