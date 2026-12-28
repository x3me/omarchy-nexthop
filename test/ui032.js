// Nexthop 0.3.2's eight: what the 0.3.0 test left for a first-time user,
// each as recommended (Plamen, 2026-12-29: "go ahead"). agent.js's half
// runs here on made-up readings; the QML is held to its wiring.
//   1. Latency: the probe counts and the path floor behind (i) marks.
//   2. Speed: "Speed checks", each check's bars carrying their figures.
//   3. Wi-Fi: frames lost as a plain share, named for what it counts.
//   4. Events: the agent's own short absences fold (test/events_fold.js).
//   5. Overview: the public address behind the Internet node's (i).
//   6. The index: "measuring…" until the agent has scored a minute.
//   7. Settings: Bar shows, written by the shell's own setBarWidget IPC.
//   8. The middle click's check: a mark on the bar while it runs, then done
//      or failed.

const UI = require("./ui");
const A = new Function(UI.read("agent.js") + "\nreturn { lostWords, scoredMinute, barMarkOf, mbpsFigure,"
  + " SCORED_LOOK_MS, SCORED_LOOKS, BAR_MARK_MS };")();

let checks = 0;
const problems = [];
function check(ok, what, got) {
  checks++;
  if (!ok) problems.push(what + (got !== undefined ? ` (${JSON.stringify(got)})` : ""));
}
const code = (f) => UI.read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");

// ---- 1. Latency -----------------------------------------------------------------------------
{
  const lat = code("LatencyTab.qml");
  check(/text: "INTERNET PROBES"\n/.test(lat) && !/SCORED|STANDBY|QUARANTINED/.test(lat),
    "the probes' heading is plain; no SCORED, STANDBY or QUARANTINED on the face");
  check(/InfoMark \{\s*objectName: "probes-info"[\s\S]{0,200}?tip: tab\.instrumentTip/.test(lat)
    && /parts\.push\(quarantined \+ " set aside for losses"\)/.test(lat),
    "the counts are behind the heading's (i), in words");
  check(!/"path floor"/.test(lat) && /InfoMark \{\s*objectName: "queue-info"[\s\S]{0,400}?tab\.sockets\.floor_p50_ms/.test(lat),
    "the path floor is behind queueing's (i), not a row of its own");
  check(!/Two instruments feed the score at a time/.test(lat), "the bench's paragraph moved into the (i)");
}

// An (i)'s tooltip stays inside the panel's content: the panel's layer
// covers the whole screen, and one centred on an (i) near the panel's edge
// was drawn over the windows beside it (seen on the Minisforum).
{
  const im = code("InfoMark.qml");
  check(/property Item bounds: null/.test(im)
    && /var at = mark\.mapToItem\(mark\.bounds, 0, 0\)[\s\S]{0,160}?return Math\.max\(lo, Math\.min\(hi, want\)\)/.test(im)
    && /var hi = mark\.bounds\.width - at\.x - tipBox\.width/.test(im) && /var lo = -at\.x/.test(im),
    "InfoMark keeps its tooltip within its bounds");
  check(/readonly property Item contentArea: bodyColumn/.test(code("Panel.qml")), "the panel names its content");
  for (const f of UI.files.filter((x) => x.endsWith(".qml") && x !== "InfoMark.qml")) {
    const c = code(f);
    const marks = c.match(/InfoMark \{[^}]*\}/g) || [];
    for (const m of marks) check(/bounds: tab\.panel\.contentArea/.test(m), `${f}: an (i) without its bounds`, m.slice(0, 60));
  }
  check(/return Math\.max\(-at\.x, Math\.min\(b\.width - at\.x - inetTip\.width, want\)\)/.test(code("PathChain.qml")),
    "the Internet node's tooltip too");
}

// ---- 2. Speed -------------------------------------------------------------------------------
{
  const sp = code("SpeedTab.qml");
  check(/text: "SPEED CHECKS"\n/.test(sp) && !/FEED YOUR SCORE/.test(sp), "the heading is Speed checks");
  check(/readonly property string downFig: Agent\.mbpsFigure\(modelData\.down_mbps\)/.test(sp)
    && /readonly property string upFig: Agent\.mbpsFigure\(modelData\.up_mbps\)/.test(sp)
    && /objectName: "check-down-figure"[\s\S]{0,200}?text: barSlot\.downFig/.test(sp)
    && /objectName: "check-up-figure"[\s\S]{0,200}?text: barSlot\.upFig/.test(sp),
    "each check's bars carry their figures");
  check(/y: barSlot\.height - downBar\.height - implicitHeight/.test(sp) && /readonly property real plot: height - figureMetrics\.height/.test(sp),
    "each figure sits on its bar, with room kept above the tallest");
  check(/visible: barSlot\.downFig !== "" && barSlot\.downFits/.test(sp) && /visible: barSlot\.upFig !== "" && barSlot\.bothFit/.test(sp),
    "a figure that does not fit its slot is not drawn over its neighbour");
  check(/PanelToolTip \{\s*visible: barHover\.hovered/.test(sp), "and the pair's hover says both, with its time");
  check(A.mbpsFigure(195.24) === "195" && A.mbpsFigure(9.94) === "9.9" && A.mbpsFigure(0) === "0"
    && A.mbpsFigure(null) === "" && A.mbpsFigure(-1) === "" && A.mbpsFigure(NaN) === "", "figures: whole above 10, one decimal below, none for nothing");
}

// ---- 3. Wi-Fi -------------------------------------------------------------------------------
{
  const L = A.lostWords;
  check(L({ tx_failed: 0, tx_packets: 547000 }).display === "0 %", "none lost: 0 %");
  check(L({ tx_failed: 29, tx_packets: 48e6 }).display === "< 0.01 %", "29 of 48 million: under a hundredth of a percent");
  check(L({ tx_failed: 2, tx_packets: 500 }).display === "0.40 %", "2 of 500: 0.40 %", L({ tx_failed: 2, tx_packets: 500 }));
  check(L({ tx_failed: 25, tx_packets: 500 }).display === "5.0 %" && L({ tx_failed: 300, tx_packets: 1000 }).display === "30 %",
    "larger shares, fewer decimals");
  check(L({ tx_failed: 29 }).display === "29" && L({ tx_failed: 29, tx_packets: 0 }).share === null,
    "no frames-sent figure: the bare count, no share");
  check(L(null).display === "--" && L({ tx_failed: null }).display === "--" && L({ tx_failed: -1, tx_packets: 5 }).display === "--",
    "no counter: --");
  const wifi = code("WifiTab.qml");
  check(/label: "FRAMES LOST"/.test(wifi) && !/TX FAILED/.test(wifi) && !/ of " \+ compactCount/.test(wifi)
    && /function failedWords\(st\) \{ return Agent\.lostWords\(st\)\.display \}/.test(wifi),
    "the tile is Frames lost, a share, never \"0 of 547 K\"");
  check(/frames lost "\s*\+ "were sent, retried and never acknowledged/.test(wifi), "the note says what it counts");
  check(!/Behavior on|NumberAnimation|SequentialAnimation/.test(wifi),
    "nothing on the Wi-Fi tab animates: an ease every two seconds made it the costliest tab open");
}

// ---- 5. Overview ----------------------------------------------------------------------------
{
  const pc = code("PathChain.qml");
  check(/detail: hasTip \? "󰋽" : ""/.test(pc) && !/detail: \(root\.wanIp \? root\.maskedIp/.test(pc),
    "the Internet node's face shows only its (i)");
  check(/if \(wanIp && wanIp\.address\) lines\.push\("Your address: " \+ maskedIp\(wanIp\)\)/.test(pc),
    "the address, masked, is in the (i)'s tooltip");
  check(/DetailRow \{ label: "ADDRESS"; value: root\.ipLine\(\) \}/.test(pc) && /readonly property bool revealIp: detailOpen/.test(pc),
    "the whole address still only in the detail a tap opens");
}

// ---- 6. measuring… --------------------------------------------------------------------------
{
  const S = A.scoredMinute;
  const row = (index, im) => ({ t: 1, index, index_minutes: im, network: 1 });
  check(S({ rows: [row(null, 0), row(92, 1)] }) === true, "a scored minute: the index rests on one");
  check(S({ rows: [row(null, 0), row(null, 0)] }) === false, "no scored minute yet: measuring");
  check(S({ rows: [] }) === false, "an empty hour: measuring");
  check(S({ rows: [{ t: 1, minutes: 1, network: 1 }] }) === true, "an agent with no index per minute (before 0.1.97): never held back");
  check(S({ rows: [row(92, 0)] }) === false && S({ rows: [row(null, 1)] }) === false,
    "an index without its minute count, or a count without an index, is not a scored minute");
  check(S(null) === false && S({}) === false, "no document: not known");
  const bar = code("BarWidget.qml");
  check(/readonly property bool measuring: rawIndex !== null && !scoredKnown/.test(bar)
    && /readonly property var index: measuring \? null : rawIndex/.test(bar),
    "while measuring the gauge carries no index: neutral glyph and colour");
  check(/if \(measuring\) return "measuring\\u2026"/.test(bar) && /root\.measuring \? "measuring\\u2026"/.test(bar),
    "the bar's figure and tooltip say measuring…");
  check(/scoredLook\.command = root\.agentCommand\(\["query", "--v", "1", "--window", "1h", "--resolution", "minute"\]\)/.test(bar)
    && /if \(scoredLook\.gen !== root\.readGen\) return/.test(bar)
    && /if \(!doc \|\| Agent\.scoredMinute\(doc\) \|\| root\.scoredLooks >= Agent\.SCORED_LOOKS\) \{\s*root\.scoredKnown = true/.test(bar)
    && /scoredRetry\.restart\(\)/.test(bar) && /root\.resetScored\(\)/.test(bar),
    "the agent's history is asked, under its source, again while not yet scored, and an unreadable answer shows the index");
  check(A.SCORED_LOOK_MS >= 10000 && A.SCORED_LOOKS >= 1 && A.SCORED_LOOKS * A.SCORED_LOOK_MS <= 300000,
    "the looks are few and spaced, and end within five minutes");
  const panel = code("Panel.qml");
  check(/if \(root\.measuring\) return "MEASURING\\u2026"/.test(panel)
    && /readonly property var shownIndex: agentReady && !stale && !measuring && typeof live\.index === "number"/.test(panel)
    && /text: root\.shownIndex !== null \? String\(root\.shownIndex\) : "--"/.test(panel),
    "the header says MEASURING… and shows no number meanwhile");
}

// ---- 7. Bar shows ---------------------------------------------------------------------------
{
  const set = code("SettingsTab.qml");
  const panel = code("Panel.qml");
  check(/Row_ \{\s*label: "Bar shows"[\s\S]{0,400}?ButtonGroup \{\s*objectName: "bar-shows"/.test(set)
    && /options: \[\{ value: "Index", label: "Score" \}, \{ value: "Lag", label: "Lag" \},\s*\{ value: "Icon only", label: "Icon" \}\]/.test(set)
    && /onChanged: function \(v\) \{ tab\.panel\.setBarShows\(v\) \}/.test(set),
    "a three-way Bar shows switch, the shell's own ButtonGroup, over the widget's three modes");
  check(!/lives on "\s*\+ "this widget's entry/.test(set) && /visible: tab\.panel\.barShowsState === "failed"/.test(set),
    "the shell.json sentence is gone, said again only when the shell did not take the change");
  check(/barShowsProc\.command = \["omarchy-shell", "shell", "setBarWidget", "io\.github\.x3me\.nexthop",\s*"displayMode", JSON\.stringify\(mode\), "\{\}"\]/.test(panel),
    "written by the shell's own IPC, one key, the value a JSON string");
  check(/if \(root\.barShowsModes\.indexOf\(mode\) < 0 \|\| barShowsProc\.running\) return/.test(panel)
    && /readonly property var barShowsModes: \["Index", "Lag", "Icon only"\]/.test(panel),
    "only the widget's own three values, one write at a time");
  check(/if \(code === 0 && said === "ok"\) \{ root\.barShowsState = ""; return \}/.test(panel)
    && /root\.barShowsState = "failed"/.test(panel) && /if \(o !== "displayMode"\) next\[o\] = root\.settingsOverlay\[o\]/.test(panel),
    "believed only on the shell's ok; a refusal takes the shown choice back and says why");
  check(/onRunningChanged: if \(!running && !barShowsProc\.exitedSeen\) root\.barShowsEnded\(-1\)/.test(panel),
    "no omarchy-shell to start is a failure, not a write that hangs");
  check(!/omarchy bar set|"bar", "set"/.test(UI.files.map((f) => UI.read(f)).join("\n")), "never `omarchy bar set`");
  const mf = JSON.parse(require("fs").readFileSync(require("path").join(UI.REPO, "manifest.json"), "utf8"));
  const dm = mf.barWidget.schema.find((e) => e.key === "displayMode");
  check(dm && JSON.stringify(dm.options) === JSON.stringify(["Index", "Lag", "Icon only"]), "the manifest's three values are the switch's");
}

// ---- 8. the middle click's mark -------------------------------------------------------------
{
  const M = A.barMarkOf;
  check(M({ on: false }, null) === "" && M(null, null) === "", "no check of the bar's: no mark");
  check(M({ on: true, answer: "" }, null) === "running", "asked, not answered: running");
  check(M({ on: true, answer: "measured" }, null) === "done", "measured: done");
  check(M({ on: true, answer: "recent", checkOk: true }, null) === "done" && M({ on: true, answer: "recent", checkOk: false }, null) === "failed",
    "a reused check: done, or failed when it had failed");
  for (const r of ["failed", "not-run", "not-taken", "error"])
    check(M({ on: true, answer: r }, null) === "failed", `${r}: failed`);
  check(M({ on: true, answer: "running" }, { running: true }) === "running"
    && M({ on: true, answer: "waiting" }, { running: false, asked: 1 }) === "running", "answered while it still runs: running");
  check(M({ on: true, answer: "running" }, { running: false, asked: null, outcome: { result: "ok" } }) === "done"
    && M({ on: true, answer: "running" }, { running: false, asked: null, outcome: { result: "failed" } }) === "failed",
    "then the agent's own outcome settles it");
  check(M({ on: true, answer: "waiting" }, { running: false, asked: null, outcome: null }) === "running", "no outcome yet: still running");
  check(M({ on: true, answer: "running" }, { running: true, asked: null, outcome: { result: "ok" } }) === "running"
    && M({ on: true, answer: "waiting" }, { running: false, asked: 5, outcome: { result: "failed" } }) === "running",
    "running or asked again beats the outcome of the check before");
  check(A.BAR_MARK_MS >= 3000 && A.BAR_MARK_MS <= 30000, "done or failed shows for a few seconds");
  const panel = code("Panel.qml");
  const bar = code("BarWidget.qml");
  check(/if \(root\.speedGate\.fromBar && !root\.speedGate\.confirmed\)\s*root\.barAsk = \{ on: true, answer: "", checkOk: null \}/.test(panel),
    "marked only for the bar's one-press check, once its call is written");
  check(/if \(root\.barAsk\.on && root\.barAsk\.answer === ""\)\s*root\.barAsk = said \? \{ on: true, answer: ans \? ans\.result : "error", checkOk: ans \? ans\.checkOk : null \}\s*: \{ on: false, answer: "", checkOk: null \}/.test(panel),
    "its answer settles it; an abandoned call clears it");
  check(/if \(barMark === "done" \|\| barMark === "failed"\) barMarkClear\.restart\(\)/.test(panel)
    && /Timer \{ id: barMarkClear; interval: Agent\.BAR_MARK_MS;/.test(panel), "done or failed clears after a few seconds");
  check(/readonly property string checkMark: panelLoader\.item \? String\(panelLoader\.item\.barMark \|\| ""\) : ""/.test(bar)
    && /value: button\.splitLabel \? root\.shownLabel : ""/.test(bar) && /text: root\.shownLabel/.test(bar),
    "the bar draws the mark in its label slot, sized with it");
  check(!/showTab|openFromHotkey|open\(\)/.test(panel.slice(panel.indexOf("property var barAsk"), panel.indexOf("Timer { id: barMarkClear"))),
    "no panel opens for it");
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} 0.3.2 checks failed`);
  process.exit(1);
}
console.log(`0.3.2 ok — ${checks} checks over the eight`);
