// Nexthop 0.3.2's eight: what the 0.3.0 test left for a first-time user,
// each as recommended (Plamen, 2026-12-29: "go ahead"). agent.js's half
// runs here on made-up readings; the QML is held to its wiring.
//   1. Latency: the probe counts and the path floor behind (i) marks.
//   2. Speed: "Speed checks", each check's bars carrying their figures.
//   3. Wi-Fi: the driver's failed sends, a count, named for what it is.
//   4. Events: the agent's own short absences fold (test/events_fold.js).
//   5. Overview: the public address behind the Internet node's (i).
//   6. The index: "measuring…" until the agent has scored a minute.
//   7. Settings: Bar shows, written by the shell's own setBarWidget IPC.
//   8. The middle click's check: a mark on the bar while it runs, then done
//      or failed.

const UI = require("./ui");
const A = new Function(UI.read("agent.js") + "\nreturn { failedSends, scoredMinute, barMarkOf, barAskSeen, mbpsFigure,"
  + " shownState, netState, scoredState, scoredAsk, scoredEnded, scoredReset, speedAnswer,"
  + " SCORED_LOOK_MS, SCORED_LOOKS, BAR_MARK_MS, BAR_LOST_MS };")();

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
    && /parts\.push\(quarantined \+ " set aside for changing places too often"\)/.test(lat),
    "the counts are behind the heading's (i), in words: quarantine is for changing seats too often, not loss");
  check(!/poison|set aside for losses/.test(lat), "no claim the merge does not make: two seated probes' losses are averaged");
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
    for (const m of marks) check(/bounds: (tab|card)\.panel\.contentArea/.test(m), `${f}: an (i) without its bounds`, m.slice(0, 60));
  }
  check(/return Math\.max\(-at\.x, Math\.min\(b\.width - at\.x - inetTip\.width, want\)\)/.test(code("PathChain.qml")),
    "the Internet node's tooltip too");
  check(/width: Math\.min\(implicitWidth, Style\.space\(360\), mark\.bounds \? mark\.bounds\.width : Style\.space\(360\)\)/.test(im)
    && /root\.panel && root\.panel\.contentArea \? root\.panel\.contentArea\.width : Style\.space\(360\)/.test(code("PathChain.qml")),
    "and never wider than the panel, on a narrow one");
  const sp = code("SpeedTab.qml");
  check(/id: barTip[\s\S]{0,400}?tab\.panel\.contentArea \? tab\.panel\.contentArea\.width : Style\.space\(360\)/.test(sp)
    && /return Math\.max\(-at\.x, Math\.min\(b\.width - at\.x - barTip\.width, want\)\)/.test(sp),
    "the Speed pair's hover is kept inside the panel too");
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
  check(/PanelToolTip \{\s*id: barTip\s*visible: barHover\.hovered/.test(sp), "and the pair's hover says both, with its time");
  check(A.mbpsFigure(195.24) === "195" && A.mbpsFigure(9.94) === "9.9" && A.mbpsFigure(0) === "0"
    && A.mbpsFigure(null) === "" && A.mbpsFigure(-1) === "" && A.mbpsFigure(NaN) === "", "figures: whole above 10, one decimal below, none for nothing");
}

// ---- 3. Wi-Fi -------------------------------------------------------------------------------
{
  const F = A.failedSends;
  check(F({ tx_failed: 0, tx_packets: 547000 }) === "0", "none failed: 0, a count");
  check(F({ tx_failed: 29, tx_packets: 48e6 }) === "29", "29 failed: 29, never a share of frames sent");
  check(F({ tx_failed: 900, tx_packets: 500 }) === "900", "more failures than frames counted sent (other units): still the count, never above 100 %");
  check(F({ tx_failed: 29 }) === "29", "no frames-sent figure: the same count");
  check(F(null) === "--" && F({}) === "--" && F({ tx_failed: null }) === "--" && F({ tx_failed: -1 }) === "--"
    && F({ tx_failed: NaN }) === "--", "no counter is --, never 0");
  const wifi = code("WifiTab.qml");
  check(/label: "FAILED SENDS"/.test(wifi) && !/FRAMES LOST|TX FAILED/.test(wifi)
    && /function failedWords\(st\) \{ return Agent\.failedSends\(st\) \}/.test(wifi) && !/lostWords|%"\s*\}/.test(wifi.slice(wifi.indexOf("function failedWords"), wifi.indexOf("function failedWords") + 80)),
    "the tile is Failed sends, the driver's count, never \"0 of 547 K\" nor a percentage");
  check(/The Wi-Fi "\s*\+ "driver reported these sends failed; this is not internet packet loss\."/.test(wifi),
    "the note says what the count is, and what it is not");
  check(/"Retries: retry attempts per 100 sends over the last minute, which can pass 100\. "/.test(wifi)
    && /"Retries: the driver's count since this connection began\. "/.test(wifi)
    && !/share of sends retried|until a minute's share/.test(wifi)
    && /typeof tab\.link\.retry_pct === "number"/.test(wifi),
    "retries named as what the driver gives: attempts per 100 sends over a minute (can pass 100), else its count since the connection began");
  check(!/Since this connection began\. Retries/.test(wifi), "no claim that the retry share is since the connection began");
  check(!/Behavior on|NumberAnimation|SequentialAnimation/.test(wifi),
    "nothing on the Wi-Fi tab animates: an ease every two seconds made it the costliest tab open");
}

// ---- 5. Overview ----------------------------------------------------------------------------
{
  const pc = code("PathChain.qml");
  check(/detail: hasTip \? "󰋽" : ""/.test(pc) && !/detail: \(root\.wanIp \? root\.maskedIp/.test(pc),
    "the Internet node's face shows only its (i)");
  check(/if \(wanIp && wanIp\.address\) lines\.push\("Your address: " \+ maskIp\(wanIp\)\)/.test(pc)
    && !/function maskIp\(w\) \{[^}]*revealIp/.test(pc) && !/maskedIp/.test(pc),
    "the address in the (i)'s tooltip is masked always, even with the detail open");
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
    && /if \(Agent\.scoredAsk\(root\.scoredGate, root\.readGen\) !== "look"\) return/.test(bar)
    && /var act = Agent\.scoredEnded\(root\.scoredGate, \{ gen: scoredLook\.gen, nowGen: root\.readGen,/.test(bar)
    && /if \(act === "show"\) root\.scoredKnown = true\s*else if \(act === "retry"\) scoredRetry\.restart\(\)\s*else if \(act === "look"\) root\.lookForScored\(\)/.test(bar)
    && /Agent\.scoredReset\(root\.scoredGate\)/.test(bar),
    "the looks run through the gate: asked under the source, again while unscored, again for a new source when an old look ends");
  check(/onRunningChanged: if \(!running && !scoredLook\.exitedSeen\) root\.scoredLookEnded\(-1, false\)/.test(bar)
    && /onExited: function \(code, status\) \{ scoredLook\.exitedSeen = true; root\.scoredLookEnded\(code, true\) \}/.test(bar),
    "a look whose process never started ends too (Quickshell gives it no exit)");
  // The gate, driven: a constant index across a source change, with the
  // old look still exiting when the new reading arrives.
  {
    const g = A.scoredState();
    const empty = { rows: [{ t: 1, index: null, index_minutes: 0 }] };
    const scored = { rows: [{ t: 1, index: 100, index_minutes: 1 }] };
    check(A.scoredAsk(g, 1) === "look" && A.scoredEnded(g, { gen: 1, nowGen: 1, code: 0, doc: empty }) === "retry",
      "an unscored hour: looked again later");
    check(A.scoredAsk(g, 1) === "look", "the retry looks");
    A.scoredReset(g);                       // a new source while that look still runs
    check(A.scoredAsk(g, 2) === "none" && g.want === true, "the new source's index (the same 100) waits for the old look's end");
    check(A.scoredEnded(g, { gen: 1, nowGen: 2, code: 0, doc: scored }) === "look",
      "the old look ends: its answer is the old source's, and a look for the new one starts");
    check(A.scoredAsk(g, 2) === "look" && A.scoredEnded(g, { gen: 2, nowGen: 2, code: 0, doc: scored }) === "show",
      "the new source's look finds a scored minute: the index shows, with no change of index needed");
    const f = A.scoredState();
    A.scoredAsk(f, 1);
    check(A.scoredEnded(f, { gen: 1, nowGen: 1, code: -1, doc: null }) === "show" && f.running === false,
      "a look that never started shows the index, and frees the slot");
    const m = A.scoredState();
    let act = "";
    for (let i = 0; i < A.SCORED_LOOKS + 3 && act !== "show"; i++) {
      if (A.scoredAsk(m, 1) !== "look") break;
      act = A.scoredEnded(m, { gen: 1, nowGen: 1, code: 0, doc: empty });
    }
    check(act === "show" && m.looks === A.SCORED_LOOKS, "the looks give up after SCORED_LOOKS and show the index", m.looks);
    const n = A.scoredState();
    check(A.scoredReset(n) === undefined && A.scoredEnded(n, { gen: 1, nowGen: 2, code: 0, doc: scored }) === "none",
      "an old look ending with nothing waiting starts nothing");
  }
  // A provisional low index is not a fault: its degraded is masked while
  // measuring; every fault the agent states is not.
  {
    const live = (index, state, extra) => Object.assign({ v: 1, agent_version: "0.1.98", running: true, t: 1, state, index }, extra || {});
    check(A.netState(live(65, "ok"), false) === "degraded" && A.shownState("degraded", true) === "online"
      && A.shownState("degraded", false) === "degraded", "a provisional 65: not degraded while measuring, degraded after");
    for (const st of ["local-down", "wan-down", "tunnel-down", "no-route", "captive", "dns-failing", "part-unreachable", "blocked", "paused"])
      check(A.shownState(st, true) === st, `${st} while measuring: still said`);
    check(/readonly property string netState: Agent\.shownState\(liveState, measuring\)/.test(bar)
      && /readonly property var rawIndex: liveState !== "no-agent"/.test(bar), "the bar's state is the shown one; the index is the live one");
  }
  check(!/until the agent has scored its first\s+minute/.test(require("fs").readFileSync(require("path").join(UI.REPO, "README.md"), "utf8")),
    "no promise of the first whole minute on every return");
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
  check(M({ on: true, answer: "recent", checkOk: true }, null) === "reused" && M({ on: true, answer: "recent", checkOk: false }, null) === "failed",
    "a reused check: reused, never done, or failed when it had failed");
  for (const r of ["failed", "not-run", "not-taken", "error"])
    check(M({ on: true, answer: r }, null) === "failed", `${r}: failed`);
  // An answer that came while the check still waited or ran: only its own
  // request, by its time, settles it.
  const T = 1798493791;
  const mine = { on: true, answer: "waiting", checkOk: null, askedAt: T };
  check(M(mine, { running: false, asked: T + 0.83, outcome: null }) === "running", "its request still asked: running");
  check(M(mine, { running: true, asked: T + 0.83, outcome: { asked: T - 3600, result: "ok" } }) === "running",
    "running, whatever the outcome of the check before");
  check(M(mine, { running: false, asked: null, outcome: { asked: T + 0.83, result: "ok" } }) === "done", "its own outcome ok: done");
  check(M(mine, { running: false, asked: null, outcome: { asked: T + 0.83, result: "failed" } }) === "failed", "its own outcome failed: failed");
  // The outage, the restart and the other client: waited through an
  // outage, the agent restarted and lost the request, someone else asked.
  const seq = [
    [{ running: false, asked: T + 0.83, waiting_for: "outage", outcome: null }, "pending", "running"],
    [{ running: false, asked: null, outcome: null }, "missing", "running"],
    [{ running: false, asked: T + 120.4, outcome: null }, "replaced", ""],
    [{ running: false, asked: null, outcome: { asked: T + 120.4, result: "ok" } }, "missing", "running"],
  ];
  for (const [speed, seen, mark] of seq) {
    check(A.barAskSeen(T, speed) === seen, `seen ${seen}`, A.barAskSeen(T, speed));
    check(M(mine, speed) === mark, `mark ${JSON.stringify(mark)} when ${seen}`, M(mine, speed));
  }
  check(M(mine, { running: false, asked: null, outcome: { asked: T + 120.4, result: "ok" } }) !== "done",
    "another client's success never turns the hourglass into a tick");
  check(A.barAskSeen(null, { asked: T }) === "missing" && M({ on: true, answer: "running", askedAt: null }, { asked: T }) === "running",
    "no request time known: never settled by someone else's check, only cleared");
  const at = A.speedAnswer('{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"asked_at\\":\\"2026-12-29T00:36:31+02:00\\",\\"result\\":\\"waiting\\",\\"said\\":\\"x\\"}"}],"isError":false}}\n');
  check(at && at.askedAt === Date.parse("2026-12-29T00:36:31+02:00") / 1000, "the answer's asked_at is read to the second", at);
  check(A.BAR_LOST_MS >= 5000 && A.BAR_LOST_MS <= 60000, "gone from sight for a while before it is cleared");
  check(A.BAR_MARK_MS >= 3000 && A.BAR_MARK_MS <= 30000, "done or failed shows for a few seconds");
  const panel = code("Panel.qml");
  const bar = code("BarWidget.qml");
  check(/if \(root\.speedGate\.fromBar && !root\.speedGate\.confirmed\)\s*root\.barAsk = \{ on: true, answer: "", checkOk: null, askedAt: null \}/.test(panel),
    "marked only for the bar's one-press check, once its call is written");
  check(/if \(root\.barAsk\.on && root\.barAsk\.answer === ""\) \{\s*if \(said\) root\.barAsk = \{ on: true, answer: ans \? ans\.result : "error", checkOk: ans \? ans\.checkOk : null,\s*askedAt: ans \? ans\.askedAt : null \}\s*else root\.clearBarAsk\(\)/.test(panel),
    "its answer settles it; an abandoned call clears it");
  check(/if \(barMark === "done" \|\| barMark === "failed" \|\| barMark === "reused"\) barMarkClear\.restart\(\)/.test(panel)
    && /Timer \{ id: barMarkClear; interval: Agent\.BAR_MARK_MS; onTriggered: root\.clearBarAsk\(\) \}/.test(panel),
    "done, reused or failed clears after a few seconds");
  // A replaced request is cleared a turn later, and only while it is still
  // the same one: not from inside the binding it feeds, never a newer press.
  check(/function clearReplaced\(asked\) \{\s*Qt\.callLater\(function \(\) \{\s*if \(root\.barAsk\.on && root\.barAsk\.askedAt === asked && root\.barSeen === "replaced"\) root\.clearBarAsk\(\)/.test(panel),
    "a replaced request is cleared the next event turn, only if it is still the same request");
  check(/Text \{\s*textFormat: Text\.PlainText\s*width: parent\.width\s*wrapMode: Text\.WordWrap\s*visible: tab\.events\.length === 0/.test(code("EventsTab.qml")),
    "the Events tab's empty message wraps inside the tab");
  check(/if \(barSeen === "replaced"\) \{ barLost\.stop\(\); root\.clearReplaced\(barAsk\.askedAt\) \}\s*else if \(barSeen === "missing"\) barLost\.restart\(\)\s*else barLost\.stop\(\)/.test(panel)
    && /Timer \{ id: barLost; interval: Agent\.BAR_LOST_MS; onTriggered: if \(root\.barSeen === "missing"\) root\.clearBarAsk\(\) \}/.test(panel)
    && /Agent\.barAskSeen\(barAsk\.askedAt, speed\)/.test(panel),
    "replaced clears at once, missing after BAR_LOST_MS, never a retry");
  check(/askedAt: ans \? ans\.askedAt : null/.test(panel), "the request's time is kept from the answer");
  check(/checkMark === "done" \|\| checkMark === "reused"/.test(bar)
    && /parts\.push\("No new check: a recent one was reused; it may be from another connection"\)/.test(bar),
    "the tooltip says reused apart from done");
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
