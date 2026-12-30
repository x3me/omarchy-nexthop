// 0.3.3: the engine installed by itself on enable (Plamen, 2026-12-30:
// enabling the plugin is the consent, as a binary in the clone would be).
// The session's half, driven in node through whole sequences with
// counters: how many automatic installs each start asks for, and how many
// engine launches follow. bin/install-engine's half (one download a pin,
// ever; the decision under its lock) is test/install_engine.js's. Here:
// the Service is the one owner (every press through it), the automatic run
// is asked once a session and only with 0.2 retired and HopSense's lock
// positively free, it looks again only after "offline" and "busy", every
// attempt that waited asks both gates again, the engine starts after 0.2's
// retirement is asked again, a stale completion starts nothing, and a
// damaged engine is the press's.
//
// Then a world (the disk, the lock, the claim, the transfers, a gate on
// the download, Services that come and go): an install begun by one
// Service and outliving it (a reload) is adopted by the next, whichever
// comes first of its launch that finds nothing and the install's end, once
// the install ended before the next Service's look, after its busy, or
// minutes later; and the same with a mismatch, a disable or removal, a
// changed pin, a late 0.2 lock and HopSense.

const UI = require("./ui");
const load = (f, names) => new Function(UI.read(f) + "\nreturn {" + names.map((n) => n + ": " + n).join(", ") + "};")();
const L = load("sessionlogic.js", ["initialState", "onStart", "onRetired", "onProbe", "onExit", "onTimer",
  "onInstalled", "onProgress", "installEngine", "useHopSense", "useEngine", "restartEngine", "WATCH_MAX_MS", "watchMs"]);
const A = load("agent.js", ["engineExit", "engineBackoff", "retireFacts", "autoNext", "autoWords", "installFound",
  "installOutcome", "installWords", "installStageWords", "waitingWords", "progressFacts", "AUTO_OFFLINE_MS",
  "AUTO_BUSY_ROUNDS", "INSTALL_EXITS"]);

let checks = 0;
const problems = [];
function check(ok, label, detail) { checks++; if (!ok) problems.push(label + (detail !== undefined ? "\n  " + JSON.stringify(detail) : "")); }
const count = (acts, d, extra) => acts.filter((a) => a.do === d && (!extra || Object.keys(extra).every((k) => a[k] === extra[k]))).length;
const clean = A.retireFacts("old-lock free\n");
const held = A.retireFacts("old-lock held 4242\n");
const installed = (s, outcome) => L.onInstalled(s, outcome, 0, A.autoNext, A.installFound);
const exit = (s, code) => L.onExit(s, code, 50, 0, (c) => A.engineExit(c, false), A.engineBackoff);

// A start: retirement, then HopSense's lock.
function start(retire, probe) {
  const s = L.initialState(true);
  const acts = [].concat(L.onStart(s), L.onRetired(s, retire === undefined ? 0 : retire, retire === 1 ? held : clean, 0));
  return { s, acts: acts.concat(probe === undefined ? L.onProbe(s, "free", 0) : L.onProbe(s, probe, 0)) };
}

// ---- when it is asked -----------------------------------------------------------------------
{
  const { s, acts } = start();
  check(count(acts, "install", { auto: true }) === 1 && count(acts, "start") === 1 && s.auto.state === "installing",
    "enabled, 0.2 retired, HopSense's lock free: one automatic install, beside the start", acts);
  check(L.onTimer(s, "install", 0).length === 0, "no second one while it runs");
}
{
  const { s, acts } = start(0, "held");
  check(count(acts, "install") === 0 && s.source === "hopsense", "HopSense running: no install", acts);
}
{
  const { acts } = start(0, "unknown");
  check(count(acts, "install") === 0, "HopSense's lock not known: no install (an unknown answer is no permission)", acts);
}
{
  const s = L.initialState(true);
  const acts = [].concat(L.onStart(s), L.onRetired(s, 1, held, 0), L.onProbe(s, "free", 0));
  check(count(acts, "install") === 0 && count(acts, "start") === 0, "0.2 not confirmed gone (its lock held): no install, no start", acts);
  const later = L.onRetired(s, 0, clean, 0);
  check(count(later, "install") === 0 && count(later, "probe") === 1 && count(later, "start") === 1,
    "once confirmed gone: the start, and HopSense's lock asked again (its first answer is old now)", later);
  const p = L.onProbe(s, "free", 0);
  check(count(p, "install", { auto: true }) === 1, "free now: the install", p);
  const s2 = L.initialState(true);
  [].concat(L.onStart(s2), L.onRetired(s2, 1, held, 0), L.onProbe(s2, "free", 0), L.onRetired(s2, 0, clean, 0));
  const h = L.onProbe(s2, "held", 0);
  check(count(h, "install") === 0 && s2.auto.state === "stopped" && s2.auto.outcome === "hopsense",
    "HopSense started while 0.2's lock held it back: nothing run", { h, auto: s2.auto });
}
{
  const s = L.initialState(false);
  const acts = [].concat(L.onStart(s), L.onRetired(s, 0, clean, 0), L.onProbe(s, "free", 0));
  check(count(acts, "install") === 0, "a bar's own session (not supervising) never installs", acts);
}
{
  // Once a session: 0.2's lock held and let go again later does not ask
  // for a second automatic install, whatever the first one ended with.
  for (const o of ["tried", "up-to-date", "failed"]) {
    const { s } = start();
    installed(s, o);
    L.onRetired(s, 1, held, 0);
    const again = L.onRetired(s, 0, clean, 0).concat(L.onProbe(s, "free", 0));
    check(count(again, "install") === 0 && count(again, "probe") === 0,
      `after ${o}, a retirement confirmed again: no second automatic install, nor HopSense asked for one`, again);
  }
}

// ---- what it ends with ----------------------------------------------------------------------------
{
  // A pristine computer: the start finds no engine (127), the install puts
  // it in place, 0.2's retirement is asked again, then it starts. Once.
  const { s } = start();
  exit(s, 127);
  check(s.engine === "missing", "the start found no engine");
  let a = installed(s, "done");
  check(count(a, "retire") === 1 && count(a, "start") === 0 && s.auto.state === "done", "installed: 0.2's retirement asked again before the start", a);
  a = L.onRetired(s, 0, clean, 0);
  check(count(a, "start") === 1 && s.engine === "running", "still gone: started, once", a);
  check(L.onTimer(s, "install", 0).length === 0, "and never installed again this session");
}
{
  // An update (an intact older build running): put in place, then the
  // engine started again on it, once.
  const { s } = start();
  installed(s, "done");
  const a = L.onRetired(s, 0, clean, 0);
  check(count(a, "stop") === 1 && count(a, "start") === 0 && s.stopping === true, "an update while the engine runs: it is stopped first", a);
  const b = exit(s, 0);
  check(count(b, "start") === 1, "then started on the new build, once", b);
}
{
  // A legacy holder appears during the download: no start until it is gone.
  const { s } = start();
  exit(s, 127);
  installed(s, "done");
  const a = L.onRetired(s, 1, held, 0);
  check(count(a, "start") === 0 && s.engine === "old-running", "0.2's lock held again after the download: no start", a);
  const b = L.onRetired(s, 0, clean, 0);
  check(count(b, "start") === 1, "started once it is gone", b);
}
for (const o of ["up-to-date", "kept"]) {
  // The engine started beside it: which build it runs is asked, and only
  // a build no longer current is started again.
  for (const [said, restarts] of [["current", false], ["other", true], ["unknown", false]]) {
    const { s } = start();
    const a = installed(s, o);
    check(count(a, "start") === 0 && count(a, "retire") === 0 && count(a, "installLater") === 0 && count(a, "look") === 1
      && s.auto.state === "current", `${o}: the engine running is asked which build it runs`, a);
    let b = L.onProgress(s, { running: false, stage: "", last: null, engine: said }, 2000);
    if (said === "unknown") {
      check(count(b, "look") === 1, `${o}, cannot be told: asked once more`, b);
      b = L.onProgress(s, { running: false, stage: "", last: null, engine: said }, 4000);
      check(count(b, "look") === 0 && s.compare === null, `${o}, still cannot be told: left as it is`, b);
    }
    check((count(b, "retire") === 1) === restarts, `${o}, ${said}: ` + (restarts ? "started again on the current build, after 0.2's retirement" : "no bounce"), b);
    if (restarts) {
      const c = L.onRetired(s, 0, clean, 0);
      check(count(c, "stop") === 1 && s.startAfterStop, `${o}, other: stopped, to start on the current one`, c);
      const e = exit(s, 0);
      check(count(e, "start") === 1 && s.engineSeq === 1, `${o}, other: started on it; the bars read again`, e);
      const d = L.onProgress(s, { running: false, stage: "", last: null, engine: "other" }, 9000);
      check(count(d, "retire") === 0, `${o}: never twice a session`, d);
    }
  }
}
{
  // Offline: looked at again (no download), 1, 5, 30 minutes, then every
  // 30; each look asks 0.2's retirement and HopSense's lock again first.
  const { s } = start();
  const waits = [];
  for (let i = 0; i < 5; i++) {
    const a = installed(s, "offline");
    const later = a.find((x) => x.do === "installLater");
    waits.push(later ? later.ms : -1);
    check(s.auto.state === "held", "offline: held, the press offered with the reason");
    const t = L.onTimer(s, "install", 0);
    check(count(t, "install") === 0 && count(t, "retire") === 1 && s.auto.state === "checking", "the look asks 0.2's retirement again first", t);
    const r = L.onRetired(s, 0, clean, 0);
    check(count(r, "install") === 0 && count(r, "probe") === 1, "then HopSense's lock", r);
    const p = L.onProbe(s, "free", 0);
    check(count(p, "install", { auto: true }) === 1, "then the script again (which downloads only once a pin)", p);
  }
  check(JSON.stringify(waits) === JSON.stringify([60000, 300000, 1800000, 1800000, 1800000]), "offline: 1, 5, 30 minutes, then every 30", waits);
  check(/Waiting for a network/.test(A.autoWords({ state: "held", outcome: "offline", again: 300000 })), "said: waiting for a network");
}
for (const [what, setup, outcome] of [
  ["HopSense started", (s) => L.onProbe(s, "held", 0), "hopsense"],
  ["HopSense's lock not known", (s) => L.onProbe(s, "unknown", 0), "unknown"]]) {
  // Offline at the start, then HopSense starts before the network comes
  // back: the deferred attempt runs nothing, so it spends no claim.
  const { s } = start();
  installed(s, "offline");
  L.onTimer(s, "install", 0);
  L.onRetired(s, 0, clean, 0);
  const a = setup(s);
  check(count(a, "install") === 0 && s.auto.state === "stopped" && s.auto.outcome === outcome && A.autoWords(s.auto) !== "",
    `${what} during the wait: nothing run, said, the press left`, { a, auto: s.auto });
}
{
  // A foreign 0.2 lock appears during the wait: nothing until it is gone.
  const { s } = start();
  installed(s, "offline");
  L.onTimer(s, "install", 0);
  const blocked = L.onRetired(s, 1, held, 0);
  check(count(blocked, "probe") === 0 && count(blocked, "install") === 0 && s.auto.state === "checking", "0.2's lock held at the look: nothing", blocked);
  const gone = L.onRetired(s, 0, clean, 0);
  check(count(gone, "probe") === 1, "gone again: HopSense's lock asked, then the script", gone);
}
{
  // A press settles a wait: found, the wait ends; not found, a timer that
  // went off while it ran goes on.
  const { s } = start();
  installed(s, "offline");
  L.installEngine(s);
  check(L.onTimer(s, "install", 0).length === 0 && s.auto.due === true, "the wait's timer during a press: held for the press's end");
  const f = installed(s, "no-network");
  check(count(f, "retire") === 1 && s.auto.state === "checking", "the press failed: the wait goes on, gates first", f);
  const t = start();
  installed(t.s, "offline");
  L.installEngine(t.s);
  L.onTimer(t.s, "install", 0);
  const g = installed(t.s, "done");
  check(count(g, "installCancel") === 1 && t.s.auto.state === "current" && !t.s.auto.due && count(g, "install") === 0
    && count(g, "start") === 0 && count(g, "retire") === 1,
    "the press installed it: the wait ends, nothing more by itself; 0.2's retirement asked before the start", g);
  // Offline, its timer, a press, the gates' clean answer while it runs,
  // then the press fails: the deferred attempt goes on (never left in
  // "checking" with nothing asked).
  const u = start();
  installed(u.s, "offline");
  L.onTimer(u.s, "install", 0);
  L.installEngine(u.s);
  const r = L.onRetired(u.s, 0, clean, 0);
  check(count(r, "probe") === 0 && u.s.auto.state === "checking", "the gates answered while a press runs: held for its end", r);
  const e = installed(u.s, "no-network");
  check(count(e, "retire") === 1 && u.s.auto.state === "checking", "the press failed: the attempt goes on, gates first", e);
  check(count(L.onRetired(u.s, 0, clean, 0), "probe") === 1 && count(L.onProbe(u.s, "free", 0), "install", { auto: true }) === 1,
    "then HopSense's lock, then the script");
  // A pressed mismatch during an offline wait: the wait is settled, the
  // press's from now on (the automatic attempt would fetch the same).
  for (const timerFirst of [false, true]) {
    const v = start();
    installed(v.s, "offline");
    L.installEngine(v.s);
    if (timerFirst) L.onTimer(v.s, "install", 0);
    const m = installed(v.s, "checksum-mismatch");
    check(count(m, "installCancel") === 1 && count(m, "retire") + count(m, "install") === 0 && v.s.auto.state === "stopped"
      && v.s.auto.outcome === "checksum-mismatch" && L.onTimer(v.s, "install", 0).length === 0,
      "a pressed mismatch settles the wait" + (timerFirst ? ", its timer fired during the press" : ""), { m, auto: v.s.auto });
  }
}
{
  // Busy (another install, perhaps one begun before a reload): watched to
  // its end through the script's whole bound, often at first, then rarely;
  // then asked again under the lock, gates first.
  const { s } = start();
  const a = installed(s, "busy");
  check(s.auto.state === "waiting" && s.watch && count(a, "look") === 1 && count(a, "installLater") === 0, "busy: the other install watched", a);
  let now = 0, looks = 0, last = null;
  while (s.watch && now < 2 * L.WATCH_MAX_MS) {
    const l = (last || a).find((x) => x.do === "look");
    now += l.ms;
    looks++;
    last = L.onProgress(s, { running: true, stage: "downloading", last: null, engine: "" }, now);
  }
  check(s.auto.state === "stopped" && s.auto.outcome === "busy" && now > L.WATCH_MAX_MS && now < L.WATCH_MAX_MS + 60000 && looks < 60,
    "held past the bound (15 minutes and one): the press, after a few dozen looks", { now, looks, state: s.auto.state });
  check(L.watchMs(0) === 2000 && L.watchMs(60000) === 10000 && L.watchMs(300000) === 30000, "looks every 2 s, then 10, then 30");
  const t = start();
  installed(t.s, "busy");
  L.onProgress(t.s, { running: true, stage: "checking", last: null, engine: "" }, 2000);
  check(t.s.stage === "checking", "the stage the other install is at is shown");
  const free = L.onProgress(t.s, { running: false, stage: "", last: { code: 0, word: "done" }, engine: "" }, 4000);
  check(count(free, "retire") === 1 && t.s.auto.state === "checking" && !t.s.watch, "the lock free: gates asked again, then the script", free);
  const u = start();
  for (let i = 0; i < A.AUTO_BUSY_ROUNDS; i++) {
    installed(u.s, "busy");
    L.onProgress(u.s, { running: false }, 1);
    L.onRetired(u.s, 0, clean, 0);
    L.onProbe(u.s, "free", 0);
  }
  installed(u.s, "busy");
  check(u.s.auto.state === "stopped", "busy again and again: the press, after " + A.AUTO_BUSY_ROUNDS + " rounds", u.s.auto);
}
for (const o of ["tried", "repair", "checksum-mismatch", "no-network", "not-served", "failed", "disk-full", A.INSTALL_EXITS[4], "no-tool",
                 "arch-not-supported", "unpinned", "removed"]) {
  const { s } = start();
  const a = installed(s, o);
  check(count(a, "installLater") === 0 && count(a, "install") === 0 && s.auto.state === "stopped", `${o}: the press's, never tried again by itself`, a);
  check(L.onTimer(s, "install", 0).length === 0, `${o}: no timer reopens it`);
  check(A.autoWords(s.auto) !== "", `${o}: the reason said on the card`);
}
{
  // A stale completion: the source changed while it ran.
  const { s } = start();
  L.useHopSense(s);
  const a = installed(s, "done");
  check(count(a, "start") === 0 && count(a, "retire") === 0 && s.auto.state === "stopped", "a completion under another source starts nothing", a);
}
{
  // A yield is never undone by an install's answer, in either order.
  const { s } = start();
  exit(s, 4);
  const a = installed(s, "up-to-date");
  check(s.engine === "yielded" && count(a, "start") + count(a, "retire") + count(a, "look") === 0, "yielded, then up to date: left yielded", a);
  const t = start();
  installed(t.s, "up-to-date");
  const b = exit(t.s, 4);
  check(t.s.engine === "yielded" && count(b, "start") + count(b, "retire") === 0, "up to date, then the yield: left yielded", b);
  // The yield checked again at the last automatic start: 4, then done,
  // then 0.2's clean answer; and up to date, another build running, 4,
  // then the clean answer.
  const u = start();
  exit(u.s, 4);
  installed(u.s, "done");
  const c = L.onRetired(u.s, 0, clean, 0);
  check(count(c, "start") === 0 && u.s.engine === "yielded", "yielded, then installed by itself: the new build waits for a press", c);
  const w = start();
  installed(w.s, "up-to-date");
  L.onProgress(w.s, { running: false, engine: "other" }, 2000);
  exit(w.s, 4);
  const d = L.onRetired(w.s, 0, clean, 0);
  check(count(d, "start") === 0 && w.s.engine === "yielded", "another build running, then the yield: left yielded", d);
  // 4, then done, then 0.2's lock held or not known, then clean: still
  // yielded, no start.
  for (const [label, code, facts] of [["held", 1, held], ["not known", 0, A.retireFacts("")]]) {
    const y = start();
    exit(y.s, 4);
    installed(y.s, "done");
    const r1 = L.onRetired(y.s, code, facts, 0);
    check(y.s.engine === "yielded" && count(r1, "start") === 0, `yielded, installed, 0.2's lock ${label}: still yielded`, y.s.engine);
    const r2 = L.onRetired(y.s, 0, clean, 0);
    check(count(r2, "start") === 0 && y.s.engine === "yielded", `then clean: no start over the yield`, r2);
  }
  // The engine gives way (4) as it is stopped to start the new build: an
  // automatic restart waits for a press; a press's starts.
  const z = start();
  installed(z.s, "done");
  check(count(L.onRetired(z.s, 0, clean, 0), "stop") === 1, "an update while it runs: stopped first");
  const zz = exit(z.s, 4);
  check(count(zz, "start") === 0 && z.s.engine === "yielded", "it gave way to HopSense as it stopped: left yielded", zz);
  const q = start();
  installed(q.s, "tried");
  L.installEngine(q.s);
  installed(q.s, "done");
  L.onRetired(q.s, 0, clean, 0);
  const qq = exit(q.s, 4);
  check(count(qq, "start") === 1, "a press's update, the engine giving way as it stopped: started (the person's)", qq);
  const st = start();
  L.useHopSense(st.s);
  exit(st.s, 4);
  check(st.s.engine === "yielded", "stopped for HopSense and exiting 4: a yield");
  // A press is the person's: it starts over a yield.
  const x = start();
  installed(x.s, "tried");
  exit(x.s, 4);
  check(count(L.installEngine(x.s), "install", { auto: false }) === 1, "a press after a yield: its install");
  installed(x.s, "done");
  check(count(L.onRetired(x.s, 0, clean, 0), "start") === 1, "a press's install after a yield: started");
}
{
  // A damaged engine (65): the press's; the automatic run would say repair.
  const { s } = start();
  installed(s, "up-to-date");
  exit(s, 65);
  check(s.engine === "damaged" && L.onTimer(s, "install", 0).length === 0, "damaged: no automatic install");
}

// ---- presses, through the Service ------------------------------------------------------------------
{
  const { s } = start();
  check(L.installEngine(s).length === 0, "a press while the automatic install runs: nothing (the card shows it under way)");
  installed(s, "tried");
  const p = L.installEngine(s);
  check(count(p, "install", { auto: false }) === 1, "a press after it: one install, a press's", p);
  check(L.installEngine(s).length === 0, "a second press while it runs: nothing");
  const done = installed(s, "done");
  check(count(done, "start") + count(done, "stop") === 0 && count(done, "retire") === 1 && s.lastPress === "done",
    "the press's install: 0.2's retirement asked first", done);
  const after = L.onRetired(s, 0, clean, 0);
  check(count(after, "start") + count(after, "stop") === 1, "then the engine started (or started again)", after);
}
for (const o of ["done", "up-to-date"]) {
  // A press's install, a 0.2 holder that came after the first answer:
  // no start while it holds the lock or its answer is not known, then one
  // start, and the bars read again, on a clean answer.
  const unknown = A.retireFacts("");
  const { s } = start();
  exit(s, 127);
  installed(s, "offline");
  L.installEngine(s);
  const a = installed(s, o);
  check(count(a, "retire") === 1 && count(a, "start") === 0 && s.afterInstall === "press", `pressed ${o}: 0.2's retirement asked again first`, a);
  const b = L.onRetired(s, 1, held, 0);
  const c = L.onRetired(s, 0, unknown, 0);
  const d = L.onRetired(s, 2, clean, 0);
  check(count(b, "start") + count(c, "start") + count(d, "start") === 0, `pressed ${o}: no start while 0.2's lock is held or not known`, [b, c, d]);
  const seq = s.engineSeq;
  const e = L.onRetired(s, 0, clean, 0);
  check(count(e, "start") === 1 && s.engineSeq === seq + 1 && s.engine === "running", `pressed ${o}: one start on a clean answer, the bars told`, e);
  check(count(L.onRetired(s, 0, clean, 0), "start") === 0, `pressed ${o}: never twice`);
  // The source changed before the clean answer: nothing starts.
  const t = start();
  exit(t.s, 127);
  installed(t.s, "offline");
  check(count(L.installEngine(t.s), "install", { auto: false }) === 1, `pressed ${o}, then HopSense: the press's install`);
  installed(t.s, o);
  check(t.s.afterInstall === "press", `pressed ${o}, then HopSense: its start waits on 0.2's answer`, t.s.afterInstall);
  L.onRetired(t.s, 1, held, 0);
  L.useHopSense(t.s);
  check(count(L.onRetired(t.s, 0, clean, 0), "start") === 0 && t.s.source === "hopsense", `pressed ${o}, then HopSense chosen: nothing starts`);
}
{
  const { s } = start();
  installed(s, "offline");
  const p = L.installEngine(s);
  installed(s, "done");
  check(count(p, "install", { auto: false }) === 1 && s.auto.state === "current", "a press during an offline wait: installed, the wait ended");
}

// ---- the words -------------------------------------------------------------------------------------
{
  check(A.installStageWords("downloading") === "Downloading Nexthop's engine \u00b7 about 10 MB"
    && A.installStageWords("checking") === "Checking the download" && A.installStageWords("installing") === "Installing",
    "the stages, as the card says them, no percentage");
  check(A.installWords("done") === "Waiting for first reading", "then waiting for the first reading");
  for (const [code, word] of [[13, "offline"], [14, "repair"], [15, "kept"], [16, "tried"], [17, "removed"]])
    check(A.INSTALL_EXITS[code] === word && A.installWords(word) !== A.installWords("failed"), `exit ${code} is ${word}, with words of its own`);
  const w = A.waitingWords("missing", "engine", "missing", "installing");
  check(w && w.head === "INSTALLING THE ENGINE" && !w.mark, "the bar while it installs: no mark, nothing for the person to do", w);
  const v = A.waitingWords("missing", "engine", "missing", "waiting");
  check(v && v.head === "INSTALLING THE ENGINE" && !v.mark, "and while it watches an install begun before a reload", v);
  check(!/downloaded/.test(A.installWords("tried")), "tried: said as tried, never as downloaded", A.installWords("tried"));
  const f = A.progressFacts("running yes\nstage downloading\nlast 0 done\nengine other\n");
  check(f.running === true && f.stage === "downloading" && f.last.code === 0 && f.engine === "other", "progress read", f);
  const g = A.progressFacts("running maybe\nstage sleeping\nengine x\n");
  check(g.running === null && g.stage === "" && g.engine === "", "progress: nothing believed that is not one of its words", g);
  const h = A.progressFacts("last 6 done\ncurrent maybe\n");
  check(h.last === null && h.current === null && A.progressFacts("last 6 checksum-mismatch\ncurrent yes\n").current === true,
    "progress: a result whose word is not its code's, or a current that is neither yes nor no, is not believed", h);
  check(A.waitingWords("missing", "engine", "missing", "stopped").mark === "Set up", "after it stopped: Set up, the press");
}

// ---- a world: installs that outlive their Service ---------------------------------------------------
// The disk (current, the claims, the lock and its stage), the transfers
// counted, a gate on the download, and Services run as Session.qml runs
// them: each action carried out with the delays of the real helpers, a
// destroyed Service's timers and callbacks dropped, its engine ended with
// it and its install left running (spawned). bin/agent's launch execs
// current, or exits 127 with none; an engine started while HopSense
// holds its lock gives way (exit 4).
const older = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] < y[i]; } return false; };
function makeWorld(o) {
  const w = Object.assign({ now: 0, q: [], seq: 0, current: null, claims: new Set(), lock: null, transfers: 0,
    hopsense: false, foreign: false, online: true, mismatch: false, removed: false, gate: null, launchMs: 30 }, o || {});
  w.at = (t, fn) => w.q.push({ t, n: w.seq++, fn });
  w.run = (until) => {
    for (;;) {
      w.q.sort((a, b) => a.t - b.t || a.n - b.n);
      if (!w.q.length || w.q[0].t > until) break;
      const e = w.q.shift();
      w.now = e.t;
      e.fn();
    }
    w.now = Math.max(w.now, until);
  };
  w.release = () => { const g = w.gate; w.gate = null; if (g) g(); };
  w.runUntil = (pred, max) => {
    const end = w.now + max;
    while (!pred() && w.q.length) {
      w.q.sort((a, b) => a.t - b.t || a.n - b.n);
      if (w.q[0].t > end) break;
      const e = w.q.shift();
      w.now = e.t;
      e.fn();
    }
    return pred();
  };
  // bin/install-engine, as the logic sees it: decided under the lock 40 ms
  // after it is asked; a download held on the gate; the waiter told at the
  // end, if its Service is still there.
  w.script = (auto, pin, done) => w.at(w.now + 40, () => {
    if (w.lock) return done(12);
    if (w.current === pin) return done(3);
    if (auto) {
      if (w.current && !older(w.current, pin)) return done(15);
      if (!w.online) return done(13);
      if (w.claims.has(pin)) return done(16);
      w.claims.add(pin);
    }
    w.lock = { stage: "downloading" };
    w.transfers += 1;
    w.gate = () => {
      const code = w.removed ? 17 : w.mismatch ? 6 : 0;
      if (code === 0) w.current = pin;
      w.result = { code, word: A.INSTALL_EXITS[code] };   // only a run that acted leaves one
      w.lock = null;
      done(code);
    };
  });
  w.service = (pin) => {
    const v = { s: L.initialState(true), alive: true, timers: {}, engine: null, launches: 0, ran: [], busy: {}, pin: pin || "0.1.98" };
    const act = (acts) => { if (v.alive) for (const a of acts) one(a); };
    const later = (key, ms, fn) => {
      const id = ++w.seq;
      v.timers[key] = id;
      w.at(w.now + ms, () => { if (v.alive && v.timers[key] === id) { delete v.timers[key]; fn(); } });
    };
    const ended = (code, startedAt) => act(L.onExit(v.s, code, w.now - startedAt, w.now, (c) => A.engineExit(c, false), A.engineBackoff));
    function one(a) {
      if (a.do === "retire" && !v.busy.retire) {
        v.busy.retire = true;
        w.at(w.now + 50, () => { v.busy.retire = false; if (v.alive) act(L.onRetired(v.s, w.foreign ? 1 : 0, w.foreign ? held : clean, w.now)); });
      } else if (a.do === "probe" && !v.busy.probe) {
        v.busy.probe = true;
        w.at(w.now + 20, () => { v.busy.probe = false; if (v.alive) act(L.onProbe(v.s, w.hopsense ? "held" : "free", w.now)); });
      } else if (a.do === "start" && !v.engine) {
        const e = { build: null, startedAt: w.now };
        v.engine = e;
        v.launches += 1;
        // bin/agent looks for current first, and is seen to end later.
        let found = null;
        w.at(w.now + Math.min(5, w.launchMs), () => { found = w.current; });
        w.at(w.now + w.launchMs, () => {
          if (v.engine !== e) return;
          if (!found) { v.engine = null; ended(127, e.startedAt); return; }
          if (w.hopsense) { v.engine = null; ended(4, e.startedAt); return; }
          e.build = found;
          v.ran.push(found);
        });
      } else if (a.do === "stop" && v.engine) {
        const e = v.engine;
        v.engine = null;
        w.at(w.now + 10, () => ended(0, e.startedAt));
      } else if (a.do === "install" && !v.busy.install) {
        v.busy.install = true;
        w.script(a.auto, v.pin, (code) => { v.busy.install = false; if (v.alive) act(L.onInstalled(v.s, A.installOutcome(code), w.now, A.autoNext, A.installFound)); });
      } else if (a.do === "installLater") later("install", a.ms, () => act(L.onTimer(v.s, "install", w.now)));
      else if (a.do === "installCancel") delete v.timers.install;
      else if (a.do === "look") later("look", Math.max(1, a.ms), () => w.at(w.now + 10, () => {
        if (!v.alive) return;
        const e = v.engine;
        act(L.onProgress(v.s, { running: !!w.lock, stage: w.lock ? w.lock.stage : "", last: w.result || null, current: !!w.current,
          engine: e ? (e.build === null ? "unknown" : e.build === w.current ? "current" : "other") : "" }, w.now));
      }));
      else if (a.do === "lookCancel") delete v.timers.look;
      else if (a.do === "later") later("later", a.ms, () => act(L.onTimer(v.s, a.what, w.now)));
      else if (a.do === "cancel") delete v.timers.later;
    }
    v.begin = () => act(L.onStart(v.s));
    // A reload or a disable: the engine ends with it, the install does not.
    v.destroy = () => { v.alive = false; v.timers = {}; v.engine = null; };
    v.measuring = () => !!(v.engine && v.engine.build && v.engine.build === w.current && v.s.engine === "running");
    return v;
  };
  return w;
}
// A Service that claimed the download and is held in it, then destroyed.
function reloadMidDownload(o) {
  const w = makeWorld(o);
  const a = w.service();
  a.begin();
  w.run(1000);
  check(w.lock && w.transfers === 1 && a.s.auto.state === "installing", "the first Service is in its download", { lock: w.lock, auto: a.s.auto });
  a.destroy();
  return w;
}
const measuredOnce = (b, w, label, extra) => check(w.transfers === 1 && b.measuring() && b.ran.length === 1 && b.s.engineSeq >= 1
  && b.ran[0] === w.current, label, Object.assign({ transfers: w.transfers, launches: b.launches, ran: b.ran, engine: b.s.engine,
  auto: b.s.auto, seq: b.s.engineSeq }, extra || {}));

// A fresh computer: the install ends before the new Service's own look
// (no busy), after its busy, and minutes later; and the order of the
// launch that finds nothing against the install's end, both ways.
{
  const w = reloadMidDownload();
  const b = w.service();
  b.begin();
  w.run(w.now + 135);   // B's launch has found nothing; its script not yet asked under the lock
  check(b.s.engine === "missing", "B's launch found no engine (127)", b.s.engine);
  w.release();
  w.run(w.now + 5000);
  measuredOnce(b, w, "the install ended before B's lock: up to date, and B starts it, once");
}
for (const [label, after] of [["seconds", 30000], ["minutes (past 65 s)", 300000], ["near the bound", 840000]]) {
  const w = reloadMidDownload();
  const b = w.service();
  b.begin();
  w.run(w.now + 2000);
  check(b.s.engine === "missing" && b.s.auto.state === "waiting" && b.s.watch, "B: no engine, and the lock busy: watched", b.s.auto);
  const looksBefore = w.seq;
  w.run(w.now + after);
  check(b.launches === 1, "nothing started while it downloads");
  w.release();
  w.run(w.now + 40000);
  measuredOnce(b, w, `the install ended ${label} after B's busy: B starts it, once, with no press`);
}
{
  // The other order: the install's end is read before B's launch finds
  // nothing (a slow launch).
  const w = reloadMidDownload({ launchMs: 400 });
  const b = w.service();
  b.begin();
  w.run(w.now + 75);   // B's probe answered: its launch and its script both asked
  w.release();         // the install ends before B's lock is tried
  w.run(w.now + 100);
  check(b.s.auto.state === "current" && b.s.engine === "running", "B's script said up to date while its launch was still under way", b.s);
  w.run(w.now + 5000);
  check(b.launches === 2, "the launch found nothing (127), then one start", b.launches);
  measuredOnce(b, w, "the 127 after the up to date: B starts it, once");
}
{
  // An update: the old build runs in B (started from current before the
  // switch); the install ends after B's busy, or before B's lock.
  for (const [label, release] of [["after B's busy", 2000], ["between B's launch and its lock", 20]]) {
    const w = reloadMidDownload({ current: "0.1.97" });
    const b = w.service();
    b.begin();
    if (release === 20) {
      w.run(w.now + 75 + w.launchMs);   // B's engine runs the old build; B's script not yet decided
      check(b.engine && b.engine.build === "0.1.97", "B runs the old build", b.engine);
      w.release();
    } else {
      w.run(w.now + release);
      check(b.s.auto.state === "waiting" && b.engine && b.engine.build === "0.1.97", "B runs the old build, and watches the install", b.s.auto);
      w.release();
    }
    w.run(w.now + 60000);
    check(w.transfers === 1 && b.measuring() && b.engine.build === "0.1.98" && JSON.stringify(b.ran) === JSON.stringify(["0.1.97", "0.1.98"]),
      `an update ending ${label}: B's old build is started again on the new one, once`, { ran: b.ran, auto: b.s.auto });
  }
  // The engine already current: an up to date at every start bounces nothing.
  const w = makeWorld({ current: "0.1.98" });
  const b = w.service();
  b.begin();
  w.run(60000);
  check(b.measuring() && b.launches === 1 && w.transfers === 0 && b.s.engineSeq === 0, "an ordinary start: one launch, no install, no bounce",
    { launches: b.launches, seq: b.s.engineSeq });
}
{
  // A mismatch: the one download failed; the next Service starts nothing
  // and offers the press; no second transfer.
  const w = reloadMidDownload({ mismatch: true });
  const b = w.service();
  b.begin();
  w.run(w.now + 2000);
  w.release();
  w.run(w.now + 60000);
  check(w.transfers === 1 && !w.current && b.s.auto.state === "stopped" && b.s.auto.outcome === "checksum-mismatch" && b.launches === 1
    && b.s.engine === "missing", "a mismatch: B starts nothing, says the mismatch the run before the reload had (not only tried), and the press is left", b.s.auto);
}
{
  // Disabled during the download: it finishes, and nothing starts it
  // until a Service does; then it is not bounced.
  const w = reloadMidDownload();
  w.release();
  w.run(w.now + 60000);
  check(w.current === "0.1.98" && w.transfers === 1, "disabled: the download finished on its own, and nothing ran it");
  const b = w.service();
  b.begin();
  w.run(w.now + 60000);
  check(b.measuring() && b.launches === 1 && b.s.engineSeq === 0, "enabled again: started once, as at any start", { launches: b.launches });
  // Removed during it: nothing put in place, and no Service left.
  const r = reloadMidDownload({ removed: true });
  r.release();
  r.run(r.now + 60000);
  check(!r.current && r.transfers === 1, "removed: nothing put in place");
}
{
  // The plugin updated during the download to a newer pin: B fetches its
  // own pin once (one transfer a pin), and starts it.
  const w = reloadMidDownload();
  const b = w.service("0.1.99");
  b.begin();
  w.run(w.now + 2000);
  w.release();
  w.run(w.now + 20000);
  check(w.transfers === 2 && w.current === "0.1.98" && w.lock, "a changed pin: B's own download, after the first one's end", { t: w.transfers, current: w.current });
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && b.engine.build === "0.1.99" && JSON.stringify(b.ran) === JSON.stringify(["0.1.99"]), "and B starts its own pin, once", b.ran);
}
{
  // The pin moved during the download (the plugin updated to one pinning
  // 0.1.99), and B's own install of it cannot finish: the 0.1.98 A put in
  // place is still started, once; B's wait or failure stands, its claim
  // too, and the failed build never runs.
  const w = reloadMidDownload();
  const b = w.service("0.1.99");
  b.begin();
  w.run(w.now + 2000);
  w.online = false;
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && JSON.stringify(b.ran) === JSON.stringify(["0.1.98"]) && b.s.auto.state === "held" && b.s.auto.outcome === "offline"
    && w.transfers === 1 && !w.claims.has("0.1.99") && b.s.engineSeq >= 1,
    "changed pin, offline after A wins: B starts 0.1.98, and waits for a network for its own", { ran: b.ran, auto: b.s.auto, claims: [...w.claims] });
  w.online = true;
  w.run(w.now + 120000);
  check(w.transfers === 2 && w.lock, "the network back: B's own download, once");
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && JSON.stringify(b.ran) === JSON.stringify(["0.1.98", "0.1.99"]), "and B moves onto its own pin", b.ran);
}
{
  // The rescue's last check (0.2's lock held) and the offline wait meet:
  // the engine starts once the lock is gone, and the update still happens
  // once online.
  const w = reloadMidDownload();
  const b = w.service("0.1.99");
  b.begin();
  w.run(w.now + 2000);
  w.online = false;
  w.release();
  check(w.runUntil(() => b.s.auto.state === "held", 20000), "offline answer for B's own pin");
  w.foreign = true;
  w.run(w.now + 20000);
  check(b.ran.length === 0 && b.s.afterInstall === "auto", "0.2's lock held at the rescue's last check: nothing started yet", { ran: b.ran });
  w.online = true;
  w.run(w.now + 90000);
  check(b.ran.length === 0 && b.s.auto.state === "checking", "the offline timer meets it: the attempt waits on the same lock");
  w.foreign = false;
  w.run(w.now + 90000);
  check(JSON.stringify(b.ran) === JSON.stringify(["0.1.98"]) && w.lock && w.transfers === 2,
    "the lock gone: 0.1.98 started, and B's own download goes on", { ran: b.ran, auto: b.s.auto, t: w.transfers });
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && JSON.stringify(b.ran) === JSON.stringify(["0.1.98", "0.1.99"]), "then B moves onto its own pin", b.ran);
}
{
  const w = reloadMidDownload();
  const b = w.service("0.1.99");
  b.begin();
  w.run(w.now + 2000);
  w.release();
  w.mismatch = true;
  w.run(w.now + 20000);
  check(w.lock && w.transfers === 2, "changed pin: B's own download under way");
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && JSON.stringify(b.ran) === JSON.stringify(["0.1.98"]) && w.current === "0.1.98" && b.s.auto.state === "stopped"
    && b.s.auto.outcome === "checksum-mismatch" && w.transfers === 2,
    "changed pin, B's download mismatches: B starts 0.1.98, never the failed build, and the press is left", { ran: b.ran, auto: b.s.auto });
}
{
  // The late 127: B's script answers (offline) while its launch, which
  // found nothing, is still being seen to end.
  const w = reloadMidDownload({ launchMs: 400 });
  const b = w.service("0.1.99");
  b.begin();
  w.online = false;
  w.run(w.now + 90);   // B's launch has looked and found nothing; its script has not decided
  w.release();
  w.run(w.now + 100);
  check(b.s.auto.state === "held" && b.s.engine === "running", "B's script said offline while its launch was still under way", b.s.auto);
  w.run(w.now + 20000);
  check(b.measuring() && JSON.stringify(b.ran) === JSON.stringify(["0.1.98"]) && b.launches === 2 && b.s.auto.state === "held",
    "the 127 after the offline answer: the usable engine started once, the wait standing", { ran: b.ran, launches: b.launches });
}
{
  // Pristine and offline: nothing usable is there, so nothing is launched
  // again for it.
  const w = makeWorld({ online: false });
  const b = w.service();
  b.begin();
  w.run(10000);
  check(b.launches === 1 && b.s.auto.state === "held" && !b.s.adopted, "pristine and offline: one launch, the wait, no second launch for nothing");
  w.online = true;
  w.run(w.now + 120000);
  w.release();
  w.run(w.now + 20000);
  check(b.measuring() && w.transfers === 1, "the network back: installed by itself and started");
}
{
  // A 0.2 lock that appears during the download: nothing starts until it
  // is gone, then once.
  const w = reloadMidDownload();
  const b = w.service();
  b.begin();
  w.run(w.now + 2000);
  w.foreign = true;
  w.release();
  w.run(w.now + 30000);
  check(b.ran.length === 0 && b.launches === 1, "0.2's lock held at the install's end: nothing started", { launches: b.launches, engine: b.s.engine });
  w.foreign = false;
  w.run(w.now + 120000);
  measuredOnce(b, w, "0.2's lock gone: started, once");
}
{
  // HopSense starts during the download: nothing more is run by itself;
  // the engine in place is started once, and gives way to HopSense.
  const w = reloadMidDownload();
  const b = w.service();
  b.begin();
  w.run(w.now + 2000);
  w.hopsense = true;
  w.release();
  w.run(w.now + 60000);
  check(w.transfers === 1 && b.s.auto.outcome === "hopsense" && b.s.engine === "yielded" && b.launches === 2 && b.ran.length === 0,
    "HopSense at the install's end: nothing run, the engine in place started once and gave way", { auto: b.s.auto, engine: b.s.engine, launches: b.launches });
}
{
  // Offline at the start, HopSense started before the network came back:
  // the claim is not spent.
  const w = makeWorld({ online: false });
  const b = w.service();
  b.begin();
  w.run(5000);
  check(b.s.auto.state === "held" && w.claims.size === 0, "offline: held, nothing claimed");
  w.hopsense = true;
  w.online = true;
  w.run(w.now + 120000);
  check(w.claims.size === 0 && w.transfers === 0 && b.s.auto.outcome === "hopsense", "HopSense at the look: nothing claimed, nothing fetched", b.s.auto);
}

// ---- Session.qml carries it out -----------------------------------------------------------------------
{
  const code = (f) => UI.read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
  const session = code("Session.qml");
  check(/installer\.command = \["sh", root\.pluginDir \+ "\/bin\/install-engine", "spawn", a\.auto \? "auto" : "press"\]/.test(session),
    "every install is spawned: in a session of its own, which a reload does not end");
  check(!/installer\.running = false/.test(session) && /Component\.onDestruction: \{\s*root\.alive = false/.test(session)
    && /function act\(actions\) \{\s*if \(!root\.alive\) return/.test(session)
    && /function installEnded\(outcome\) \{\s*if \(!root\.alive\) return/.test(session),
    "a Service going away stops no install, and starts nothing from what it was waiting on");
  check(/looker\.command = \["sh", root\.pluginDir \+ "\/bin\/install-engine", "progress"\]\s*\.concat\(typeof pid === "number" && pid > 0 \? \[String\(pid\)\] : \[\]\)/.test(session)
    && /var pid = engine\.running \? engine\.processId : null/.test(session)
    && /Logic\.onProgress\(root\.st, Agent\.progressFacts\(code === 0 \? looker\.out : ""\), Date\.now\(\)\)/.test(session)
    && /onRunningChanged: if \(!running && !looker\.exitedSeen\) root\.act\(Logic\.onProgress/.test(session),
    "progress is read with the engine's own pid, and a look that never ran still answers");
  check(/root\.installRunning = !!root\.st\.install \|\| !!root\.st\.watch/.test(session) && /root\.installStage = root\.st\.stage/.test(session)
    && /root\.engineSeq = root\.st\.engineSeq/.test(session), "the bars see a watched install as one under way, and each engine an install put in place");
  check(/root\.act\(Logic\.onInstalled\(root\.st, outcome, Date\.now\(\), Agent\.autoNext, Agent\.installFound\)\)/.test(session)
    && /onRunningChanged: if \(!running && !installer\.exitedSeen\) root\.installEnded\("failed"\)/.test(session),
    "an install's end, or a start that never happened, goes to the logic");
  check(/id: installLater[\s\S]{0,160}?Logic\.onTimer\(root\.st, "install", Date\.now\(\)\)/.test(session)
    && /else if \(a\.do === "installLater"\) \{ installLater\.interval = a\.ms; installLater\.restart\(\) \}/.test(session),
    "the install looks again on a timer of its own, never the engine's or retirement's");
  check(/root\.installSeq \+= 1/.test(session), "each end counted, for the bars to read again");
  const bar = code("BarWidget.qml");
  check(/onInstallSeqChanged: if \(root\.installSeq !== 0\) statusProc\.running = true/.test(bar) && !/id: installProc/.test(bar),
    "each bar reads its versions again after an install, and runs none itself");
  check(/onEngineSeqChanged: \{\s*if \(root\.engineSeq === 0\) return\s*statusProc\.running = true\s*root\.streamDamaged = false[^\n]*\n\s*root\.checkAgain\(\)/.test(bar),
    "and its stream again when the Service starts an engine an install put in place");
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} auto-install checks failed`);
  process.exit(1);
}
console.log(`auto install ok — ${checks} checks: once a session, only when allowed, the press after it, through the Service`);
