// The session, as behaviour: sessionlogic.js driven in node through whole
// sequences of what happens to a session (a retirement that fails, a lock
// held by an orphan, HopSense starting, a crash loop, a press), checking
// what it does in return. Session.qml only carries those actions out; the
// end of this file checks that it carries out every one, runs the three
// helpers and the engine as named, and that the bar and the panel never
// choose for themselves.

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const UI = require("./ui");
const read = UI.read;
const load = (f, names) => new Function(read(f) + "\nreturn {" + names.map((n) => n + ": " + n).join(", ") + "};")();
const L = load("sessionlogic.js", ["LOCK_TRIES", "initialState", "onStart", "onRetired", "onProbe", "onExit",
  "onOrphans", "onTimer", "useHopSense", "useEngine", "restartEngine"]);
const A = load("agent.js", ["engineExit", "engineBackoff", "retireFacts", "orphanFacts", "flagRejected"]);

const problems = [];
let checks = 0;
function check(ok, label, detail) { checks++; if (!ok) problems.push(label + (detail ? "\n  " + JSON.stringify(detail) : "")); }
const has = (acts, d, extra) => acts.some((a) => a.do === d && (!extra || Object.keys(extra).every((k) => a[k] === extra[k])));
const starts = (acts) => acts.filter((a) => a.do === "start").length;
const clean = A.retireFacts("old-lock free\n");
// An exit, with what the engine said on stderr in that run, as Session.qml
// hands it over.
const exit = (s, code, ranMs, stderr) => {
  const rejected = String(stderr || "").split("\n").some(A.flagRejected);
  return L.onExit(s, code, ranMs || 1000, 0, (c) => A.engineExit(c, rejected), A.engineBackoff);
};
const orphans = (s, text) => L.onOrphans(s, A.orphanFacts(text), A.engineBackoff);

// A supervising session, started and settled on the engine.
function engineSession() {
  const s = L.initialState(true);
  L.onStart(s);
  L.onRetired(s, 0, clean, 0);
  L.onProbe(s, "free", 0);
  return s;
}

// ---- the start ---------------------------------------------------------------------
{
  const s = L.initialState(true);
  check(JSON.stringify(L.onStart(s)) === '[{"do":"retire"}]', "a session begins by retiring nexthopd");
  const r = L.onRetired(s, 0, clean, 0);
  check(has(r, "probe") && !has(r, "start"), "retired: HopSense's lock is asked before anything starts", r);
  const p = L.onProbe(s, "free", 0);
  check(s.source === "engine" && s.gen === 1 && starts(p) === 1 && s.engine === "running",
    "no HopSense: the engine, started once", p);
}
{
  const s = L.initialState(true);
  L.onStart(s); L.onRetired(s, 0, clean, 0);
  const p = L.onProbe(s, "held", 0);
  check(s.source === "hopsense" && starts(p) === 0, "HopSense holds its lock: read, and nothing started", p);
}
{
  const s = L.initialState(true);
  L.onStart(s); L.onRetired(s, 0, clean, 0);
  const p = L.onProbe(s, "unknown", 0);
  check(s.source === "engine" && starts(p) === 1, "a lock nobody can name: the engine (which gives way itself)", p);
}
{
  const s = L.initialState(false);
  L.onStart(s); L.onRetired(s, 0, clean, 0);
  const p = L.onProbe(s, "free", 0);
  check(s.source === "engine" && starts(p) === 0, "a session that does not supervise never starts the engine", p);
  check(starts(L.useEngine(s, 0)) === 0 && starts(L.restartEngine(s, 0)) === 0 && starts(L.onTimer(s, "start", 0)) === 0,
    "not by a press or a timer either");
}

// ---- retirement fails closed -----------------------------------------------------------
for (const [label, code, text] of [
  ["a nexthopd that would not stop", 1, "still 42\nold-lock free\n"],
  ["a failed helper", 2, ""],
  ["a helper that could not run", 127, ""],
  ["exit 0 yet still named", 0, "still 42\nold-lock free\n"],
  ["0.2's lock held by a nexthopd from another folder", 1, "elsewhere 42\nold-lock held 42\n"],
  ["exit 0 yet 0.2's lock held", 0, "elsewhere 42\nold-lock held 42\n"],
  ["0.2's lock held by nobody it can name", 1, "old-lock unknown\n"],
  ["exit 0 and nothing said of 0.2's lock", 0, "unit-off\n"],
]) {
  const s = L.initialState(true);
  L.onStart(s);
  const r = L.onRetired(s, code, A.retireFacts(text), 0);
  check(s.retire === "blocked" && has(r, "later", { what: "retire" }), label + ": not confirmed, asked again later", r);
  const p = L.onProbe(s, "free", 0);
  check(s.source === "engine" && starts(p) === 0 && s.engine === "old-running", label + ": the engine does not start", p);
  check(starts(L.restartEngine(s, 0)) === 0 && starts(L.onTimer(s, "start", 0)) === 0, label + ": not by a press or a timer");
  if (/ 42/.test(text)) check(JSON.stringify(s.oldPids) === "[42]", label + ": its pid is kept to be named", s.oldPids);
  const again = L.onRetired(s, 0, clean, 0);
  check(s.retire === "ok" && starts(again) === 1 && s.engine === "running", label + ": once gone, the engine starts", again);
}

// ---- after an exit -------------------------------------------------------------------------
{
  const s = engineSession();
  const e = exit(s, 127);
  check(s.engine === "missing" && !has(e, "later"), "no engine installed: not started again", e);
  const r = L.restartEngine(s, 0);
  check(starts(r) === 1, "after an install, started at once", r);
}
{
  const s = engineSession();
  const e = exit(s, 4);
  check(s.engine === "yielded" && !has(e, "later") && starts(e) === 0, "gave way to HopSense: not started again", e);
  check(s.source === "engine", "and the source stays: only a press changes it");
}
{
  const s = engineSession();
  let later = 0;
  for (let i = 0; i < 20; i++) {
    const e = exit(s, 1, 500);
    const l = e.find((a) => a.do === "later");
    check(l && l.what === "start" && l.ms >= later, `crash ${i + 1}: started again, waiting no less`, e);
    later = l ? l.ms : later;
    L.onTimer(s, "start", 0);
  }
  check(later === 60000, "a crash loop is never given up on, at most a minute apart", later);
  exit(s, 1, 61000);
  check(s.failures === 1, "a minute of running begins the count again", s.failures);
}

// ---- the engine's lock held: owned, orphaned, elsewhere ----------------------------------------
{
  const s = engineSession();
  const e = exit(s, 3);
  check(has(e, "orphans") && !has(e, "later"), "exit 3: who holds the lock is asked first", e);
  const o = orphans(s, "owned 500\n");
  check(has(o, "later", { what: "start" }), "this shell's own engine, still closing: tried again", o);
}
{
  const s = engineSession();
  exit(s, 3);
  const o = orphans(s, "stopped 600\n");
  check(has(o, "later", { what: "start", ms: 1000 }), "an orphan of an earlier shell, stopped: started a second later", o);
  check(starts(L.onTimer(s, "start", 0)) === 1 && s.engine === "running", "and it runs");
}
{
  const s = engineSession();
  const tries = [];
  for (let i = 0; i < L.LOCK_TRIES + 3; i++) {
    exit(s, 3);
    const o = orphans(s, "elsewhere 700\n");
    tries.push(has(o, "later") ? "again" : s.engine);
    if (has(o, "later")) L.onTimer(s, "start", 0);
  }
  const named = tries.indexOf("elsewhere");
  check(named === L.LOCK_TRIES - 1 && tries.slice(named).every((t) => t === "elsewhere"),
    "a lock held elsewhere is tried a few times, then named and left alone: never retried for ever", tries);
  check(s.holder === 700, "the holder is named", s.holder);
  const r = L.restartEngine(s, 0);
  check(starts(r) === 1 && s.waits === 0, "Check again tries again, counts begun anew", r);
}
{
  const s = engineSession();
  for (let i = 0; i < L.LOCK_TRIES + 2; i++) { exit(s, 3); orphans(s, ""); L.onTimer(s, "start", 0); }
  check(s.engine === "elsewhere", "a lock held and nobody found: named too, not retried for ever", s.engine);
}
{
  const s = engineSession();
  exit(s, 3);
  const o = orphans(s, "still 800\n");
  check(s.engine === "blocked" && s.holder === 800 && has(o, "later", { what: "start", ms: 60000 }),
    "an orphan that would not stop: said, and asked again each minute", o);
}

// ---- exits that wait for a press ----------------------------------------------------------------------
for (const [label, code, stderr, state] of [
  ["exit 5: the parent it found is not this shell", 5, "the program that started this engine has ended", "parent-gone"],
  ["an engine too old for --parent-pid", 2, "error: unexpected argument '--parent-pid' found\n\nUsage: nexthop-engine run", "incompatible"],
  ["an engine too old for --with-parent", 2, "error: unexpected argument '--with-parent' found", "incompatible"],
  ["bytes that fail their own digest", 65, "nexthop: the engine at x is not the build its folder names; not started", "damaged"],
]) {
  const s = engineSession();
  const tries = [];
  for (let i = 0; i < 5; i++) {
    const e = exit(s, code, 50, stderr);
    tries.push(e);
    for (const what of ["start", "retire"]) L.onTimer(s, what, 0);
  }
  check(s.engine === state && tries.every((e) => !has(e, "later") && starts(e) === 0),
    label + ": " + state + ", never retried on its own", tries);
  check(tries[0].filter((a) => a.do === "log").length === 1, label + ": logged once", tries[0]);
  const r = L.restartEngine(s, 0);
  check(starts(r) === 1 && s.engine === "running", label + ": a press (Update, Install again, Check again) starts it", r);
}
{
  const s = engineSession();
  const e = exit(s, 2, 50, "error: something else entirely\n");
  check(s.engine === "restarting" && has(e, "later", { what: "start" }),
    "a usage error that names no argument of ours: a failure, started again with backoff", e);
}

// ---- HopSense starts, crashes, goes -----------------------------------------------------------------
{
  const s = engineSession();
  for (const answer of ["held", "free", "unknown"]) {
    const p = L.onProbe(s, answer, 0);
    check(p.length === 0 && s.engine === "running" && s.source === "engine",
      `HopSense's lock ${answer} once the source is chosen: the plugin never stops the engine for it`, p);
  }
  check(L.onTimer(s, "probe", 0).length === 0, "no timer asks about HopSense's lock again");
  const e = exit(s, 4);
  check(s.engine === "yielded" && starts(e) === 0 && !has(e, "later"),
    "the engine found HopSense itself and exited 4: not started again, the switch offered", e);
  check(s.source === "engine", "the source stays until a press");
}
{
  const s = engineSession();
  const u = L.useHopSense(s);
  check(has(u, "stop") && s.source === "hopsense" && s.gen === 2, "Use HopSense: the engine stopped, HopSense read", u);
  const e = exit(s, 0);
  check(starts(e) === 0 && s.engine === "stopped", "the engine stays stopped under HopSense", e);
  check(L.onProbe(s, "free", 0).length === 0 && s.source === "hopsense", "HopSense gone: no switch on its own");
  check(starts(L.onTimer(s, "start", 0)) === 0, "and no timer starts the engine");
  const b = L.useEngine(s, 0);
  check(s.source === "engine" && s.gen === 3 && starts(b) === 1, "Use Nexthop's engine: back, started", b);
}
{
  const s = engineSession();
  const r = L.restartEngine(s, 0);
  check(has(r, "stop") && starts(r) === 0, "an update while it runs: stopped first", r);
  const e = exit(s, 0);
  check(starts(e) === 1 && s.engine === "running", "then started on the new version", e);
  check(s.gen === 1, "the source never changed for it");
}

// ---- Session.qml carries out every action, and nothing more -----------------------------------------
const code = (f) => read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const session = code("Session.qml");
for (const d of ["retire", "probe", "start", "stop", "orphans", "cancel", "later", "log"])
  check(new RegExp('a\\.do === "' + d + '"').test(session), `Session.qml carries out "${d}"`);
const commands = (session.match(/command: \[[^\]]*\][^\n]*/g) || []).map((c) => c.replace(/\s+/g, " "));
check(JSON.stringify(commands) === JSON.stringify([
  'command: ["sh", root.pluginDir + "/bin/nexthop-retire", root.pluginDir]',
  'command: ["sh", root.pluginDir + "/bin/hopsense-running"]',
  'command: ["sh", root.pluginDir + "/bin/engine-orphans"]',
  'command: ["sh", root.agentBin, "engine"].concat(root.runArgs)',
]), "Session.qml runs the three helpers and the engine, nothing else", commands);
// The UI lives in a folder of its own (test/ui.js); the plugin's root, where
// bin/ is and where 0.2's nexthopd ran, is one up. Retirement is given the
// root: given the UI's folder, the real old daemon would look like one from
// another checkout and be left running.
for (const f of ["BarWidget.qml", "Panel.qml", "Session.qml"]) {
  const c = code(f);
  check(/readonly property string pluginDir:[\s\S]{0,120}?decodeURIComponent\(Qt\.resolvedUrl\("\.\."\)\.toString\(\)\)/.test(c),
    `${f}: the plugin's root is one up from the UI's folder`);
}
for (const f of UI.files.filter((x) => x.endsWith(".qml")))
  check(!/Qt\.resolvedUrl\("\.\/?"\)/.test(code(f)), `${f}: no path is taken from the UI's own folder`);
check(UI.REL !== "." && /^ui\d+$/.test(UI.REL), "the UI is in a folder of its own, named for its release", UI.REL);
check(/^import Quickshell$/m.test(session)
  && /readonly property var runArgs: Agent\.engineRunArgs\(Quickshell\.processId\)/.test(session),
  "the engine is told this shell's own pid as its parent");
check(/if \(Agent\.flagRejected\(line\)\) root\.engineRejected = true/.test(session)
  && /root\.engineRejected = false; engine\.running = true/.test(session)
  && /function \(c\) \{ return Agent\.engineExit\(c, rejected\) \}/.test(session),
  "an engine's stderr naming its arguments as unknown, per run, decides its exit");
check(!/interval: 60000/.test(session) && !/onTimer\(root\.st, "probe"/.test(session)
  && (session.match(/probe\.running = true/g) || []).length === 1,
  "HopSense's lock is asked once a session, by the logic's own probe action, never on a timer");
check(!/\bkill\b|\.signal\(|pkill/.test(session), "Session.qml signals nothing itself");
check(/^Session \{\s*supervise: true\s*\}$/.test(code("Service.qml").replace(/^import.*$/gm, "").trim()),
  "the Service is the supervising session");
const bar = code("BarWidget.qml");
check(!/Session \{/.test(bar) && /readonly property var session: root\.service\n/.test(bar),
  "the bar keeps no session of its own: the Service is the one owner");
check(/function installEngine\(\) \{\s*if \(root\.session && typeof root\.session\.installEngine === "function"\) root\.session\.installEngine\(\)/.test(bar)
  && !/install-engine"\]/.test(bar) && /function installEngine\(\) \{ root\.act\(Logic\.installEngine\(root\.st\)\) \}/.test(session),
  "a press to install goes to the Service, the one owner; the bar runs no install of its own");
const panel = code("Panel.qml");
// Every call names the source, and every reply carries the reset number.
check(bar.includes('function agentCommand(args) { return ["sh", root.agentBin, root.source].concat(args) }'),
  "the bar's calls name the source");
check(panel.includes('function agentCommand(args) { return ["sh", root.pluginDir + "/bin/agent", root.source].concat(args) }'),
  "the panel's calls name the source");
check(panel.includes("onStreamFinished: if (rd.askedGen === root.readGen) rd.answered(text)"),
  "a read answered under another source is dropped");
check(panel.includes("var q = root.writeQueue.filter(function (w) { return w.gen === root.readGen })")
  && panel.includes('if (same && typeof then === "function") then(code)'),
  "a queued write for another source is dropped, and a late one's follow-up too");
check((bar.match(/if \(root\.streamGen !== root\.readGen\) return/g) || []).length === 2,
  "the stream's lines and exit under another source are dropped");
check(/onSourceGenChanged: root\.sourceReset\(\)/.test(bar) && /onSessionChanged: root\.sourceReset\(\)/.test(bar),
  "a new source or session resets the reading");
// Nexthop 0.2's history: offered for removal only where its own files are,
// once nexthopd is confirmed gone, by its exact path.
check(panel.includes(`'if [ -f "$1/history.db" ] || [ -f "$1/nexthopd.lock" ]; then echo yes; else echo no; fi'`),
  "the old history is recognised by 0.2's own files, not by a folder of that name");
check(/switchNoteDue: agentReady && oldData === "yes"\s*&& !!\(hostWidget && hostWidget\.retired\)/.test(panel),
  "the old history's removal is offered only once nexthopd is confirmed gone");
{
  const sw = code("SwitchCard.qml");
  check(sw.includes('readonly property string removal: "rm -r " + Agent.shellWord(card.panel.stateDir)'),
    "the removal command is the exact path, quoted when it needs to be");
  // Behind its own word, shown only with the note (which waits for
  // retirement), and copy-only: nothing on the card runs it.
  check(/visible: card\.switchNote && !card\.removalShown\s*text: "Remove Nexthop 0\.2's history…"/.test(sw)
    && /visible: card\.switchNote && card\.removalShown/.test(sw)
    && /copyCmd\.text = card\.removal/.test(sw) && /command: \["wl-copy"\]/.test(sw)
    && (sw.match(/command:/g) || []).length === 1,
    "the removal is behind details, copied, never run");
  check(/\(card\.panel\.planCarried !== "" \? " · " \+ card\.panel\.planCarried : ""\)/.test(sw) && !/plan carried over/.test(sw),
    "the plan is said carried only in the panel's words for what its writes carried");
}
// The engine's folders: never a removal offered while it may run. The one
// place they are named is the receipt's (i), which says to remove the
// plugin first.
for (const f of UI.files.filter((x) => x.endsWith(".qml"))) {
  let t = read(f);
  if (f === "SwitchCard.qml") {
    const a = t.indexOf("readonly property string receiptTip:"), b = t.indexOf("\n  Item {", a);
    const tip = t.slice(a, b);
    check(a > 0 && /"Remove it: omarchy plugin remove io\.github\.x3me\.nexthop, then\\n"\s*\+ "rm -r ~\/\.local\/share\/nexthop-engine ~\/\.local\/state\/nexthop-engine"/.test(tip),
      "the receipt names the folders only after removing the plugin");
    t = t.slice(0, a) + t.slice(b);
  }
  check(!/nexthop-engine[^"\n]*rm -r|rm -r[^"\n]*nexthop-engine/.test(t), `${f}: never offers to remove the engine's folders`);
}
check(/reportRead\.command = root\.agentCommand\(\["report", "--text", "--hours", "24"\]\)/.test(panel)
  && /if \(!Agent\.reportCopyable\(code, reportRead\.out, root\.reportGen, root\.readGen\)\)/.test(panel)
  && (panel.match(/copyProc\.running = true/g) || []).length === 1,
  "Copy report: read under one source, copied only if still that source's and whole");
check(!/\| wl-copy/.test(panel), "no report is piped straight to the clipboard");
// The carry is asked by a function on each change it depends on, never by a
// binding (0.3.0's `carryDue` binding looped at every shell start).
check(/function maybeCarry\(\) \{\s*if \(Agent\.carryDue\(root\.agentReady, root\.source, root\.live \? root\.live\.settings : null,\s*root\.settingOf\("settingsCarried", false\) === true\)\)\s*Qt\.callLater\(root\.carryOverSettings\)\s*\}/.test(panel)
  && !/property bool carryDue|onCarryDueChanged/.test(panel),
  "the carry-over is asked by a function, not a binding");
{
  const ready = panel.slice(panel.indexOf("onAgentReadyChanged: {"), panel.indexOf("}", panel.indexOf("onAgentReadyChanged: {")));
  const made = panel.slice(panel.indexOf("Component.onCompleted: {", panel.indexOf("function carryOverSettings")));
  const overlay = panel.slice(panel.indexOf("onSettingsChanged: {"), panel.indexOf("function settingOf"));
  check(/maybeCarry\(\)/.test(ready) && /^Component\.onCompleted: \{[\s\S]{0,200}?maybeCarry\(\)/.test(made)
    && /settingsOverlay = kept \? next : \(\{\}\)\s*maybeCarry\(\)/.test(overlay)
    && /onLiveHasSettingsChanged: maybeCarry\(\)/.test(panel) && /onSourceChanged: maybeCarry\(\)/.test(panel)
    && /readonly property bool liveHasSettings: !!\(live && live\.settings\)/.test(panel),
    "it is asked when the engine is ready, the panel is made, the entry's settings or the source change, and the engine's settings arrive");
}
check((panel.match(/carryOverSettings\b/g) || []).length === 2 && (panel.match(/maybeCarry\(\)/g) || []).length === 6
  && !/switchTold[^\n]*carry|carry[^\n]*switch(Told|NoteDue|Dismissed)/.test(panel),
  "and by nothing about the switch-over note: dismissing it leaves the carry owed");
check(/onRunningChanged: \{\s*if \(!running\) return\s*var text = Agent\.clipboardText\(copyProc\.text, root\.reportGen, root\.readGen\)/.test(panel)
  && /if \(text === null\) \{ copyProc\.running = false; return \}\s*copyProc\.write\(text\)/.test(panel)
  && (panel.match(/copyProc\.write\(/g) || []).length === 1,
  "Copy report: asked again as wl-copy starts, and stopped before it reads a byte if the source changed");
check(/onReadGenChanged: \{[^}]*root\.reportState = ""\s*root\.reportGen = -1/.test(panel),
  "a new source resets the copy's state, so a late answer says nothing");
// A build that failed its digest is never executed by the widget either:
// the stream is withheld while the Service says so, stopped when it comes
// to say so, and never retried after bin/agent's 65.
check(/function streamWithheld\(\) \{\s*return root\.source === "engine"\s*&& \(root\.streamDamaged \|\| \(!!root\.session && root\.session\.engineState === "damaged"\)\)\s*\}/.test(bar)
  && /function startStream\(\) \{\s*if \(root\.source === ""\) return\s*if \(root\.streamWithheld\(\)\) \{ root\.agentStatus = "damaged"; return \}/.test(bar),
  "the stream is not started while the engine's file fails its digest");
check(/onEngineStateChanged: \{\s*if \(!root\.streamWithheld\(\)\) return\s*retryStream\.stop\(\)[\s\S]{0,200}if \(stateStream\.running\) \{ root\.restarting = false; stateStream\.running = false \}/.test(bar),
  "a stream already running is stopped, not restarted, when the engine is found damaged");
// A 65 the stream alone saw (the Service's engine still running) is latched
// for that source until a repair or a new source: the readiness it takes
// away changes the stream's arguments, and that must not start it again.
check(/var why = Agent\.exitStatus\(code, root\.source\)\n(?:\s*\/\/[^\n]*\n)*\s*if \(why === "damaged" && root\.streamGen === root\.readGen\) root\.streamDamaged = true\n\s*if \(root\.restarting\) \{/.test(bar)
  && /if \(why === "damaged" \|\| root\.streamWithheld\(\)\) return/.test(bar)
  && /function sourceReset\(\) \{\s*root\.streamDamaged = false/.test(bar)
  && /if \(root\.autoState === "done" \|\| Agent\.installFound\(root\.installOutcome\)\) \{\s*root\.streamDamaged = false/.test(bar)
  && (bar.match(/root\.streamDamaged = /g) || []).length === 3
  && /onStreamArgsChanged: restartStream\(\)/.test(bar)
  && /function restartStream\(\) \{\s*if \(!stateStream\.running\) \{\s*retryStream\.stop\(\)\s*root\.startStream\(\)/.test(bar),
  "the stream's own 65 is latched before the status or a restart under way can start it again, for this source only, lifted only by a repair or a new source, and every restart goes through the withheld start");
check(/var why = Agent\.exitStatus\(code, root\.source\)[\s\S]{0,900}if \(why === "damaged" \|\| root\.streamWithheld\(\)\) return\s*root\.failures \+= 1/.test(bar),
  "bin/agent's 65 on the stream: said, and not retried");
const card = code("AgentCard.qml");
check(/readonly property bool needsUpdate: source === "engine" && !yielded\s*&& \(engineBehind \|\| status === "update-agent" \|\| incompatible \|\| damaged\)/.test(card)
  && /readonly property bool incompatible: source === "engine" && engineState === "incompatible"/.test(card)
  && /engineState === "damaged" \|\| status === "damaged" \|\| Agent\.engineDamaged\(versions\)/.test(card),
  "an engine too old for its arguments, or not its own build, is offered the press (Update, Install again)");
check(/return Agent\.oldEngineWords\(card\.host \? card\.host\.retireFacts : null\)/.test(card),
  "the card says why the engine waits for 0.2, by the retire helper's facts");
check(/visible: !card\.needsInstall && !card\.needsUpdate && !card\.yielded\s*label: "󰑐 Check again"/.test(card)
  && /onActivated: if \(card\.host\) card\.host\.checkAgain\(\)/.test(card) && !/useEngine\(\)\s*\n\s*card\.host\.checkAgain/.test(card),
  "no Check again on the card of an engine that gave way, and Check again never switches the source");
// The manifest's own memory says what the carry carries, and never the
// hotspot choice (it is not carried: 0.2's "go easy" off is no consent).
{
  const mf = JSON.parse(require("fs").readFileSync(require("path").join(REPO, "manifest.json"), "utf8"));
  const d = (mf.barWidget.schema.find((e) => e.key === "settingsCarried") || {}).description || "";
  check(/plan speeds and the speed check's interval/.test(d) && /never the hotspot choice/.test(d) && !/hotspot choice of/.test(d),
    "the manifest says the carry is the plan and the interval, never the hotspot choice", d);
}
// The bar says a missing step beside its gauge, from the same words as the
// panel's header; the panel's told line is the count; "Setup" still reaches
// the tab now named Settings.
check(/readonly property var stepWords: agentReady \? null : Agent\.waitingWords\(agentStatus, source, engineState, autoState\)/.test(bar)
  && /if \(netState === "no-agent"\)\s*return root\.stepWords && root\.stepWords\.mark \? String\(root\.stepWords\.mark\) : ""/.test(bar)
  && /if \(root\.stepWords\) return root\.stepWords\.tip/.test(bar),
  "with nothing to read, the bar's mark and tooltip name the person's step");
check(/text: Agent\.modulesLine\(card\.panel\.modulesData\)/.test(code("SwitchCard.qml"))
  && /&& Agent\.modulesLine\(modulesData\) !== ""/.test(panel) && !/defaults\.line/.test(panel + code("SwitchCard.qml")),
  "the told line counts the modules, never quotes the agent's sentence");
check(/var i = root\.tabNames\.indexOf\(name === "Setup" \? "Settings" : name\)/.test(panel)
  && /"Apps", "Events", "Settings"\]/.test(panel), "the cog's tab is Settings, and Setup still reaches it");
// The long tooltips 0.3.1 put details behind are capped, so the shell's
// tooltip wraps them (it wraps only once its width is capped; uncapped, the
// note's ran off the panel's left edge on one line).
for (const [f, n] of [["SwitchCard.qml", 2], ["AgentCard.qml", 1]])
  check((code(f).match(/PanelToolTip \{[^}]*width: Math\.min\(implicitWidth, Style\.space\(360\)\)/g) || []).length === n,
    `${f}: its long tooltips wrap`);
// HopSense removed under a running reader: looked for by bin/agent a few
// seconds after its reading turns to not running (an uninstall stops the
// agent before it deletes the program) and when the panel opens on it;
// gone, the stream is started again; the source is never changed here.
{
  const look = bar.slice(bar.indexOf("property bool hsLooked: false"), bar.indexOf("function checkAgain()"));
  check(/command: \["sh", root\.agentBin, "hopsense", "--version"\]/.test(look)
    && /if \(root\.agentStatus === "ok"\) \{ root\.hsLooked = false; hsLookSoon\.stop\(\); return \}/.test(look)
    && /if \(root\.agentStatus !== "not-running" \|\| root\.source !== "hopsense"\) return\s*if \(!root\.hsLooked\) hsLookSoon\.restart\(\)/.test(look)
    && /Timer \{ id: hsLookSoon; interval: 3000; onTriggered: root\.lookForHopSense\(\) \}/.test(look)
    && /onOpenedChanged: if \(root\.opened\) root\.lookForHopSense\(\)/.test(look)
    && /function lookForHopSense\(\) \{\s*if \(root\.agentStatus !== "not-running" \|\| root\.source !== "hopsense" \|\| hsLook\.running\) return/.test(look)
    && /if \(hsLook\.gen !== root\.readGen \|\| root\.source !== "hopsense"\) return\s*if \(code === 127 && root\.agentStatus === "not-running"\) root\.checkAgain\(\)/.test(look)
    && !/useEngine|useHopSense|source =/.test(look) && /root\.hsLooked = false\s*root\.resetScored\(\)\s*root\.restartStream\(\)/.test(bar),
    "HopSense not running: its program looked for after the turn and on opening, a stale answer dropped, the stream restarted only when it is gone, no switch");
}
const carry = panel.slice(panel.indexOf("function carryOverSettings"), panel.indexOf("onAgentReadyChanged: {"));
check(/if \(writes === null\) return/.test(carry) && (carry.match(/writeSetting\("settingsCarried", true\)/g) || []).length === 2
  && /if \(left > 0\) return\s*root\.carrying = false\s*if \(failed\) return\s*root\.writeSetting\("settingsCarried", true\)/.test(carry),
  "the carry-over is marked done only when there was nothing to write, or every write succeeded");
check(/var planWords = Agent\.planCarriedWords\(writes\)/.test(carry)
  && /if \(failed\) return\s*root\.writeSetting\("settingsCarried", true\)\s*root\.planCarried = planWords/.test(carry)
  && (panel.match(/root\.planCarried = /g) || []).length === 2 && /root\.carrying = false\s*root\.planCarried = ""/.test(panel),
  "\"plan carried over\" only after plan writes that all succeeded, under the source they were made to");
check(/Agent\.carryOver\(/.test(carry) && !/metered_checks/.test(carry), "the carry-over's writes are agent.js carryOver's alone");

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  process.exit(1);
}
console.log(`session ok — ${checks} checks: the start, retirement, exits, held locks, HopSense, presses`);
