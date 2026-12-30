// 0.3.3: the engine installed by itself on enable (Plamen, 2026-12-30:
// enabling the plugin is the consent, as a binary in the clone would be).
// The session's half, driven in node through whole sequences with
// counters: how many automatic installs each start asks for, and how many
// engine launches follow. bin/install-engine's half (one download a pin,
// ever; the decision under its lock) is test/install_engine.js's. Here:
// the Service is the one owner (every press through it), the automatic run
// is asked once a session and only with 0.2 retired and HopSense's lock
// positively free, it looks again only after "offline" and "busy", the
// engine starts after 0.2's retirement is asked again, a stale completion
// starts nothing, and a damaged engine is the press's.

const UI = require("./ui");
const load = (f, names) => new Function(UI.read(f) + "\nreturn {" + names.map((n) => n + ": " + n).join(", ") + "};")();
const L = load("sessionlogic.js", ["initialState", "onStart", "onRetired", "onProbe", "onExit", "onTimer",
  "onInstalled", "installEngine", "useHopSense", "useEngine", "restartEngine"]);
const A = load("agent.js", ["engineExit", "engineBackoff", "retireFacts", "autoNext", "autoWords", "installFound",
  "installOutcome", "installWords", "installStageWords", "waitingWords", "AUTO_OFFLINE_MS", "AUTO_BUSY_MS", "INSTALL_EXITS"]);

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
  check(count(later, "install", { auto: true }) === 1 && count(later, "start") === 1, "once confirmed gone: the install, and the start", later);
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
    const again = L.onRetired(s, 0, clean, 0);
    check(count(again, "install") === 0, `after ${o}, a retirement confirmed again: no second automatic install`, again);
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
  const { s } = start();
  const a = installed(s, o);
  check(count(a, "start") === 0 && count(a, "retire") === 0 && count(a, "installLater") === 0 && s.auto.state === "current",
    `${o}: nothing more (the engine started beside it)`, a);
}
{
  // Offline: looked at again (no download), 1, 5, 30 minutes, then every 30.
  const { s } = start();
  const waits = [];
  for (let i = 0; i < 5; i++) {
    const a = installed(s, "offline");
    const later = a.find((x) => x.do === "installLater");
    waits.push(later ? later.ms : -1);
    check(s.auto.state === "held", "offline: held, the press offered with the reason");
    const t = L.onTimer(s, "install", 0);
    check(count(t, "install", { auto: true }) === 1, "the look goes to the script again (which downloads only once a pin)", t);
  }
  check(JSON.stringify(waits) === JSON.stringify([60000, 300000, 1800000, 1800000, 1800000]), "offline: 1, 5, 30 minutes, then every 30", waits);
  check(/Waiting for a network/.test(A.autoWords({ state: "held", outcome: "offline", again: 300000 })), "said: waiting for a network");
}
{
  // Busy (another shell installing): the winner looked for, three times.
  const { s } = start();
  const waits = [];
  for (let i = 0; i < 4; i++) {
    const a = installed(s, "busy");
    const later = a.find((x) => x.do === "installLater");
    waits.push(later ? later.ms : -1);
    L.onTimer(s, "install", 0);
  }
  check(JSON.stringify(waits) === JSON.stringify([5000, 15000, 45000, -1]) && s.auto.state === "stopped",
    "busy: the winner looked for after 5, 15 and 45 s, then the press", { waits, state: s.auto.state });
  const t = start();
  installed(t.s, "busy");
  L.onTimer(t.s, "install", 0);
  const won = installed(t.s, "up-to-date");
  check(count(won, "start") === 0 && t.s.auto.state === "current", "the winner's engine current: nothing more to fetch", won);
}
// The download tool's name is test/repo.js's to find, so its outcome is
// built from parts here.
for (const o of ["tried", "repair", "checksum-mismatch", "no-network", "not-served", "failed", "disk-full", "no-" + "cu" + "rl", "no-tool",
                 "arch-not-supported", "unpinned"]) {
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
  check(count(done, "start") + count(done, "stop") === 1 && s.lastPress === "done", "the press's install: the engine started (or started again)", done);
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
  for (const [code, word] of [[13, "offline"], [14, "repair"], [15, "kept"], [16, "tried"]])
    check(A.INSTALL_EXITS[code] === word && A.installWords(word) !== A.installWords("failed"), `exit ${code} is ${word}, with words of its own`);
  const w = A.waitingWords("missing", "engine", "missing", "installing");
  check(w && w.head === "INSTALLING THE ENGINE" && !w.mark, "the bar while it installs: no mark, nothing for the person to do", w);
  check(A.waitingWords("missing", "engine", "missing", "stopped").mark === "Set up", "after it stopped: Set up, the press");
}

// ---- Session.qml carries it out -----------------------------------------------------------------------
{
  const code = (f) => UI.read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
  const session = code("Session.qml");
  check(/installer\.command = a\.auto \? \["sh", root\.pluginDir \+ "\/bin\/install-engine", "auto"\]\s*: \["sh", root\.pluginDir \+ "\/bin\/install-engine"\]/.test(session),
    "the automatic run is install-engine auto, a press's install-engine alone");
  check(/root\.act\(Logic\.onInstalled\(root\.st, outcome, Date\.now\(\), Agent\.autoNext, Agent\.installFound\)\)/.test(session)
    && /onRunningChanged: if \(!running && !installer\.exitedSeen\) root\.installEnded\("failed"\)/.test(session),
    "an install's end, or a start that never happened, goes to the logic");
  check(/id: installLater[\s\S]{0,160}?Logic\.onTimer\(root\.st, "install", Date\.now\(\)\)/.test(session)
    && /else if \(a\.do === "installLater"\) \{ installLater\.interval = a\.ms; installLater\.restart\(\) \}/.test(session),
    "the install looks again on a timer of its own, never the engine's or retirement's");
  check(/root\.installSeq \+= 1/.test(session), "each end counted, for the bars to read again");
  const bar = code("BarWidget.qml");
  check(/onInstallSeqChanged: \{[\s\S]{0,120}?statusProc\.running = true/.test(bar) && !/id: installProc/.test(bar),
    "each bar reads its versions again after an install, and runs none itself");
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} auto-install checks failed`);
  process.exit(1);
}
console.log(`auto install ok — ${checks} checks: once a session, only when allowed, the press after it, through the Service`);
