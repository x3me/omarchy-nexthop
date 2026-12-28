// The speed check on a press: the ordinary check that feeds Speed, asked for
// through the agent's own MCP server (`mcp`, tools/call run_speed_check) by a
// client of three lines, never the peak test, never a file the shell writes.
// agent.js's half runs here against answers in the server's own form (its
// RunOut, HopSense's probe/agent/src/mcp/tools.rs); Panel.qml, OverviewTab,
// SpeedTab and the bar are held to the wiring: one client per press, not the
// write queue, its answer dropped under another source, never beside a peak
// test, and a press that may spend billed data asked twice.

const UI = require("./ui");

const src = UI.read("agent.js");
const A = new Function(src + "\nreturn { speedAskLines, speedAnswer, speedWords, speedProgress, speedCost,"
  + " speedFree, speedState, speedPress, speedVerified, speedWrite, speedEnded, speedReset, speedArmed, SPEED_ARM_MS,"
  + " planCarriedWords, meteredCare, tethered, waitWords, UI_RELEASE, SPEED_ASK_ID, MAX_SPEED_ANSWER };")();

let checks = 0;
const problems = [];
function check(ok, what, got) {
  checks++;
  if (!ok) problems.push(what + (got !== undefined ? ` (${JSON.stringify(got)})` : ""));
}

// ---- the client's three lines ---------------------------------------------------------
{
  const text = A.speedAskLines("0.3.1");
  const lines = text.split("\n");
  check(text.endsWith("\n") && lines.length === 4 && lines[3] === "", "three whole lines, each ended", lines.length);
  const m = lines.slice(0, 3).map((l) => JSON.parse(l));
  check(m[0].method === "initialize" && m[0].id === 1 && m[0].params.protocolVersion === "2025-06-18"
    && m[0].params.clientInfo.name === "nexthop" && m[0].params.clientInfo.version === "0.3.1",
    "first, initialize, naming the client", m[0]);
  check(m[1].method === "notifications/initialized" && !("id" in m[1]), "then the notification, unanswered");
  check(m[2].method === "tools/call" && m[2].id === A.SPEED_ASK_ID && m[2].params.name === "run_speed_check"
    && JSON.stringify(m[2].params.arguments) === "{}", "then the one call, run_speed_check", m[2]);
  check(m.every((x) => x.jsonrpc === "2.0"), "JSON-RPC 2.0 throughout");
  check(!/peak|settings|modules/.test(text), "it asks for nothing else");
}

// ---- reading the answer ------------------------------------------------------------------
const init = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18", capabilities: {} } });
const call = (out, isError) => JSON.stringify({ jsonrpc: "2.0", id: 2,
  result: { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out) }], isError: !!isError } });
const run = (result, said, extra) => init + "\n" + call(Object.assign({ asked_at: "2026-12-28T15:40:00+02:00", result, said }, extra || {})) + "\n";
{
  const measured = A.speedAnswer(run("measured", "Measured: 312 Mbps down and 48 up; latency 3 ms idle and 9 ms while the check loaded the line.",
    { check: { down_mbps: 312 } }));
  check(measured && measured.result === "measured" && /^Measured: 312/.test(measured.said), "a measured check", measured);
  for (const r of ["failed", "not-run", "running", "waiting", "not-taken", "recent"])
    check(A.speedAnswer(run(r, "x")).result === r, `the result ${r} is read as itself`);
  check(A.speedAnswer(run("exploded", "x")).result === "error", "an unknown result is an error, never a success");
  check(A.speedAnswer(init + "\n" + call("HopSense is not running on this computer, so it cannot run a check now.", true)).result === "error",
    "the tool's own failure (isError) is an error");
  check(A.speedAnswer(init + "\n" + call({ result: "measured", said: "Measured: 1 Mbps down." }, true)).result === "error",
    "a failure is an error even when its text reads like an answer");
  check(A.speedAnswer(init + "\n" + JSON.stringify({ jsonrpc: "2.0", id: 2, error: { code: -32602, message: "x" } })).result === "error",
    "a protocol error is an error");
  check(A.speedAnswer(init + "\n") === null, "no answer to the call is no answer");
  check(A.speedAnswer(init + "\n" + call({ result: "measured", said: "x" }).replace('"id":2', '"id":7')) === null,
    "an answer to another request is not this one's");
  check(A.speedAnswer("") === null && A.speedAnswer(null) === null && A.speedAnswer("junk\n{") === null, "nothing, or junk, is no answer");
  check(A.speedAnswer(run("measured", "x".repeat(A.MAX_SPEED_ANSWER))) === null, "past its bound it is not read at all");
  check(A.speedAnswer(init + "\n" + call("not json")).result === "error", "a call's text that is not its document is an error");
  check(A.speedAnswer(run("measured", "x".repeat(401))).said === "", "an overlong sentence is not shown");
  // The server's first line can be a log line on stderr only; stdout may still
  // carry the notification's nothing and blank lines.
  check(A.speedAnswer("\n\n" + run("recent", "A check finished 1 min ago, so it is given instead of another this soon.")).result === "recent",
    "blank lines around the answers are skipped");
}

// ---- the words ------------------------------------------------------------------------------
{
  const w = (r, said) => A.speedWords({ result: r, said: said || "" });
  check(w("measured", "Measured: 312 Mbps down and 48 up.") === "Measured: 312 Mbps down and 48 up.", "measured: the agent's sentence");
  check(w("measured", "The check ran; its figures will be in `speed_checks` in a moment.") === "Checked.",
    "a sentence pointing an assistant at another tool is not shown to a person");
  const reused = A.speedWords({ result: "recent", said: "A check finished 1 min ago, so it is given instead of another this soon. Measured: 300 Mbps down.", checkOk: true });
  check(/^No new check: a recent check on this computer was reused; it may be from another connection\.$/.test(reused) && !/300/.test(reused),
    "recent: said as reused, maybe from another connection, and never its figures under this connection", reused);
  const reusedFail = A.speedWords({ result: "recent", said: "A check finished 1 min ago, so it is given instead of another this soon. It failed: the speed service refused it.", checkOk: false });
  check(/reused, and it failed/.test(reusedFail), "a reused failure stays a failure", reusedFail);
  check(/reused, and it failed/.test(A.speedWords({ result: "recent", said: "… It failed: x.", checkOk: null })),
    "a reused check of unknown outcome that says it failed is a failure");
  const rec = A.speedAnswer(run("recent", "x", { check: { at: "t", ok: false } }));
  check(rec && rec.checkOk === false, "the reused check's own ok is read", rec);
  check(w("failed", "The check failed: the speed service refused it.") === "The check failed: the speed service refused it.", "failed: why");
  check(w("not-run", "Not run: measuring is paused.") === "Not run: measuring is paused.", "not run: why");
  check(w("running", "The check is still running (download) after 45 s. Its result will be in `status`.") === ""
    && w("waiting", "x") === "", "still under way: nothing said; live.speed shows it");
  check(w("not-taken", "The agent has not taken the request after 45 s.") === "The request was not taken; it lapses by itself.",
    "not taken: the panel's own words");
  check(w("error", "HopSense is not running") === "The speed check could not be asked for." && A.speedWords(null) === "The speed check could not be asked for.",
    "an error or no answer");
}

// ---- progress, cost, and when a press asks twice -----------------------------------------
{
  check(A.speedProgress({ running: true, phase: "download" }) === "Download\u2026"
    && A.speedProgress({ running: true, phase: "upload" }) === "Upload\u2026"
    && A.speedProgress({ running: true, phase: "starting" }) === "Starting\u2026"
    && A.speedProgress({ running: true, phase: "finishing" }) === "Finishing\u2026"
    && A.speedProgress({ running: true }) === "Checking\u2026", "a running check by its phase");
  check(A.speedProgress({ running: false, asked: 1798462820, waiting_for: "settling" }) === "Waiting\u2026", "asked, waiting");
  check(A.speedProgress({ running: false, asked: null }) === "" && A.speedProgress(null) === "", "idle: nothing");
  check(A.waitWords("settling") === "the Wi-Fi to settle", "settling has words");
  check(A.speedCost({ settings: { check_max_bytes: 44000000 } }) === "up to 44 MB", "up to the agent's own figure");
  check(A.speedCost({ settings: { check_max_bytes: 400000 } }) === "up to 1 MB", "never up to 0 MB");
  check(A.speedCost({ settings: { check_max_bytes: null } }) === "" && A.speedCost(null) === "", "no figure, no claim");
  const tether = { route: { network_kind: "tether" }, settings: { metered_checks: true } };
  const tetherOff = { route: { network_kind: "tether" }, settings: { metered_checks: false } };
  const meteredOn = { route: { network_kind: "wifi" }, settings: { metered_checks: true } };
  const plain = { route: { network_kind: "wifi" }, settings: { metered_checks: false } };
  check(!A.speedFree(tether, false, false) && !A.speedFree(meteredOn, false, false) && A.speedFree(plain, false, false),
    "a hotspot, or checks allowed on metered links, may cost; a fresh private reading with them off does not");
  check(!A.speedFree(plain, true, false), "a stale reading is never free");
  check(!A.speedFree(plain, false, true), "a change of metered checks on its way is never free");
  check(!A.speedFree({ route: { network_kind: "wifi" }, settings: { metered_checks: null } }, false, false)
    && !A.speedFree({ route: { network_kind: "wifi" } }, false, false) && !A.speedFree(null, false, false),
    "an absent or unknown choice is not off");
  check(A.meteredCare(tetherOff) && !A.meteredCare(tether) && !A.meteredCare(plain), "a hotspot with checks off runs none");
}

// ---- what the switch-over note claims of the plan ------------------------------------------------
check(A.planCarriedWords([["plan_down_mbps", 300], ["plan_up_mbps", 50]]) === "plan carried over", "both halves written: the plan");
check(A.planCarriedWords([["plan_up_mbps", 50]]) === "upload plan carried over",
  "the engine had its own download figure (kept): only the upload is claimed");
check(A.planCarriedWords([["plan_down_mbps", 300], ["check_interval_min", 120]]) === "download plan carried over", "only the download");
check(A.planCarriedWords([["check_interval_min", 120]]) === "" && A.planCarriedWords([]) === "" && A.planCarriedWords(null) === "",
  "no plan written: no claim");

// ---- the metered handoff, with a recording fake ------------------------------------------------
//
// One fake agent (its saved choice, the reading it publishes, which lags
// the saved choice by up to a refresh) and panels that drive agent.js's
// gate exactly as Panel.qml does: a press, the saved choice asked
// (`settings get metered_checks`), the client started later, the call
// written only on speedWrite's "write". The fake client records every line
// written to the agent's mcp; the invariant is zero `tools/call` before a
// confirmation wherever a press may spend metered data.
function agentFake(saved) {
  return { saved, calls: [] };
}
function panelSim(agent, live) {
  const p = { s: A.speedState(), live, stale: false, wanted: "", gen: 1, now: 1000,
              verify: null, client: null, said: null, shown: 0 };
  p.free = () => A.speedFree(p.live, p.stale, p.wanted !== "");
  p.settle = () => { if (p.wanted !== "" && p.live && p.live.settings && p.live.settings.metered_checks === (p.wanted === "on")) p.wanted = ""; };
  p.act = (a) => {
    if (a === "show" || a === "arm-show") p.shown++;
    if (a === "verify") p.verify = { gen: p.gen };
    if (a === "ask") p.client = { gen: p.gen, started: false, exited: false };
    return a;
  };
  p.press = (fromBar) => p.act(A.speedPress(p.s, { fromBar, now: p.now, ready: true, care: A.meteredCare(p.live),
                                                    busy: false, free: p.free(), gen: p.gen }));
  // The saved choice comes back: what the agent has saved by now.
  p.answerVerify = (code) => {
    const v = p.verify; p.verify = null;
    const text = code === 0 ? `metered_checks ${agent.saved}\n` : "";
    return p.act(A.speedVerified(p.s, { code, text, gen: v.gen, nowGen: p.gen, free: p.free(), now: p.now }));
  };
  // The client is up: the call is written, or not.
  p.startClient = () => {
    const c = p.client; c.started = true;
    const a = A.speedWrite(p.s, { nowGen: p.gen, free: p.free(), now: p.now });
    if (a === "write") for (const l of A.speedAskLines("0.3.1").split("\n").filter(Boolean)) agent.calls.push(l);
    if (a === "stop-arm") p.shown++;
    return a;
  };
  p.exitClient = (failedToStart) => {
    const c = p.client; p.client = null;
    const said = A.speedEnded(p.s, c.gen);
    if (said) p.said = A.speedWords(failedToStart ? null : { result: "measured", said: "Measured: 1 Mbps down." });
    return said;
  };
  // This panel's Settings switch: queued and written at once (the CLI exits).
  p.setMetered = (v) => { p.wanted = v; p.settle(); agent.saved = v; };
  p.reading = (live) => { p.live = live; p.settle(); };
  p.reset = () => { A.speedReset(p.s); p.wanted = ""; p.gen += 1; };
  return p;
}
const calls = (agent) => agent.calls.filter((l) => /"method":"tools\/call"/.test(l)).length;
const privOff = { route: { network_kind: "wifi" }, settings: { metered_checks: false } };
const privOn = { route: { network_kind: "wifi" }, settings: { metered_checks: true } };
{
  // The clean control: private, off in the reading and saved, one press.
  const ag = agentFake("off"), p = panelSim(ag, privOff);
  check(p.press(true) === "verify" && p.answerVerify(0) === "ask" && p.startClient() === "write" && calls(ag) === 1,
    "private, metered checks off and saved off: one press from the bar runs it", ag.calls.length);
  check(p.shown === 0 && p.exitClient(false) === true && p.s.phase === "", "without opening the panel, and the slot is freed by the exit");
}
{
  // Astra's sequence: Settings turns metered checks on; the reading still
  // says off; middle click and IPC before the next reading.
  const ag = agentFake("off"), p = panelSim(ag, privOff);
  p.setMetered("on");
  check(p.press(true) === "arm-show" && p.press(true) === "arm-show" && calls(ag) === 0,
    "an enable on its way: the middle click and speedTest only arm and open the Overview");
  check(p.verify === null && p.client === null, "and nothing is asked of the agent");
  p.reading(privOn);
  check(!p.free() && p.press(true) === "arm-show" && calls(ag) === 0, "the next reading says on: still only armed from the bar");
  check(p.press(false) === "ask" && p.startClient() === "write" && calls(ag) === 1,
    "the person's press on the panel, armed: the call, the first one");
}
{
  // A second panel (another monitor's bar): its reading is the old one,
  // the change was made on the first panel and saved.
  const ag = agentFake("off"), a = panelSim(ag, privOff), b = panelSim(ag, privOff);
  a.setMetered("on");
  check(b.free() && b.press(true) === "verify" && b.answerVerify(0) === "arm-show" && calls(ag) === 0,
    "the second panel, free by its old reading, asks the saved choice, finds on, and arms");
  check(b.press(false) === "ask" && b.startClient() === "write" && calls(ag) === 1, "its confirmation runs it");
  const c = panelSim(agentFake("off"), privOff);
  check(c.press(true) === "verify" && c.answerVerify(1) === "arm-show" && c.client === null,
    "a saved choice that cannot be read is not off: asked first");
  const d = panelSim(agentFake("off"), privOff);
  check(d.press(true) === "verify" && (d.verify = { gen: d.gen }, A.speedVerified(d.s, { code: 0, text: "metered_checks on\nmetered_checks off\n", gen: d.gen, nowGen: d.gen, free: true, now: 1 })) === "arm-show",
    "an answer that is not exactly one 'metered_checks off' is not off");
}
{
  // A delayed client start across the transition: asked while free, the
  // enable queued before the client is up.
  const ag = agentFake("off"), p = panelSim(ag, privOff);
  check(p.press(true) === "verify" && p.answerVerify(0) === "ask", "asked while everything said off");
  p.setMetered("on");
  check(p.startClient() === "stop-arm" && calls(ag) === 0 && p.shown === 1,
    "the client comes up after the enable: stopped before the call, armed, the Overview opened");
  check(p.press(false) === "none" && p.s.phase === "asking", "its slot is held until it has exited");
  check(p.exitClient(false) === false && p.s.phase === "" && p.said === null, "its exit frees it and says nothing");
  check(p.press(false) === "ask" && p.startClient() === "write" && calls(ag) === 1, "then the armed press on the panel runs it");
  // The reading turns while the saved choice is being asked: off from the
  // agent is not enough once the reading itself says it may cost.
  const ag3 = agentFake("off"), v = panelSim(ag3, privOff);
  check(v.press(true) === "verify", "asked the saved choice");
  v.reading(privOn);
  check(v.answerVerify(0) === "arm-show" && v.client === null && calls(ag3) === 0,
    "the reading says on by the time the saved choice says off: asked first");
  // And a reading turning to a hotspot under a started client.
  const ag2 = agentFake("off"), q = panelSim(ag2, privOff);
  q.press(true); q.answerVerify(0);
  q.reading({ route: { network_kind: "tether" }, settings: { metered_checks: true } });
  check(q.startClient() === "stop-arm" && calls(ag2) === 0, "a hotspot by the time the client is up: stopped, armed");
}
{
  // Repeated bar presses, and expiry.
  const ag = agentFake("on"), p = panelSim(ag, privOn);
  for (let i = 0; i < 6; i++) { p.now += 500; p.press(true); }
  check(calls(ag) === 0 && p.client === null && p.verify === null, "six middle clicks with metered checks on: nothing asked");
  p.now += A.SPEED_ARM_MS + 1;
  check(p.press(false) === "arm" && calls(ag) === 0, "armed too long ago: the press on the panel arms again");
  p.now += 1000;
  check(p.press(false) === "ask" && p.startClient() === "write" && calls(ag) === 1, "within the window: it runs");
}
{
  // A stale or absent reading never runs on one press.
  const ag = agentFake("off"), p = panelSim(ag, privOff);
  p.stale = true;
  check(p.press(true) === "arm-show" && calls(ag) === 0, "a stale reading: armed");
  const q = panelSim(agentFake("off"), { route: { network_kind: "wifi" }, settings: {} });
  check(q.press(true) === "arm-show", "a reading without the choice: armed");
}
{
  // The MCP lifetime: a source change while a call is under way; the old
  // process exits late, after a press under the new source.
  const ag = agentFake("off"), p = panelSim(ag, privOff);
  p.press(false); p.answerVerify(0); p.startClient();
  const old = p.client;
  p.reset();
  check(p.press(false) === "none" && p.client === old, "a press under the new source waits for the old process's exit");
  check(p.exitClient(false) === false && p.said === null, "the old process's answer is not said under the new source");
  check(p.press(false) === "verify" && p.answerVerify(0) === "ask" && p.client.gen === p.gen,
    "then the new press asks under its own source");
  // A verify under way when the source changes: its answer is nobody's.
  const q = panelSim(agentFake("off"), privOff);
  q.press(true);
  q.reset();
  check(q.answerVerify(0) === "none" && q.client === null && q.s.phase === "", "a saved choice asked under the old source: dropped, slot freed");
  // An end that is not the current attempt's (another source's number)
  // never frees its slot or says anything.
  const u = panelSim(agentFake("off"), privOff);
  u.press(false); u.answerVerify(0);
  check(A.speedEnded(u.s, u.gen + 7) === false && u.s.phase === "asking", "a stray end leaves the current attempt's slot alone");
  // A saved-choice ask that failed, whatever it printed, is not off.
  const x = panelSim(agentFake("off"), privOff);
  x.press(true);
  check(A.speedVerified(x.s, { code: 1, text: "metered_checks off\n", gen: x.gen, nowGen: x.gen, free: true, now: 1 }) === "arm-show",
    "an ask that exited 1, even printing off, is not off");
  // A client that never starts: no exit comes; the slot is freed and the
  // press said as not asked.
  const r = panelSim(agentFake("off"), privOff);
  r.press(false); r.answerVerify(0);
  check(r.exitClient(true) === true && r.s.phase === "" && r.said === "The speed check could not be asked for.",
    "sh that never started: the slot freed, the press said as not asked");
  // A call stopped at write time because the source changed.
  const t = panelSim(agentFake("off"), privOff);
  t.press(false); t.answerVerify(0); t.gen += 1;
  check(A.speedWrite(t.s, { nowGen: t.gen, free: true, now: 1 }) === "stop", "the source changed before the write: stopped");
}

// ---- the wiring --------------------------------------------------------------------------------
const code = (f) => UI.read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const panel = code("Panel.qml");
const over = code("OverviewTab.qml");
const speedTab = code("SpeedTab.qml");
const bar = code("BarWidget.qml");
{
  check((panel.match(/\["mcp"\]/g) || []).length === 1
    && /speedAsk\.command = root\.agentCommand\(\["mcp"\]\)/.test(panel), "one client, the agent's own mcp, through bin/agent");
  check(/speedVerify\.command = root\.agentCommand\(\["settings", "get", "metered_checks"\]\)/.test(panel),
    "the saved choice asked of the source itself");
  check(!/agentWrite\(\["mcp"/.test(panel), "never through the write queue");
  // The gate decides; the panel carries it out.
  check(/var act = Agent\.speedPress\(root\.speedGate, \{[\s\S]{0,400}?free: root\.speedFree, gen: root\.readGen/.test(panel),
    "a press goes through the gate with the panel's own free and source");
  check(/readonly property bool speedFree: Agent\.speedFree\(live, stale, meteredWanted !== ""\)/.test(panel),
    "free only by a fresh reading with no metered change on its way");
  check(/if \(key === "metered_checks"\) \{ root\.meteredWanted = String\(value\); root\.settleMetered\(\) \}/.test(panel)
    && /root\.liveMetered === \(root\.meteredWanted === "on"\)\) root\.meteredWanted = ""/.test(panel)
    && (panel.match(/meteredWanted = ""/g) || []).length === 2,
    "a metered change is costed from its queueing until the reading says it, or another source");
  check(/var act = Agent\.speedWrite\(root\.speedGate, \{ nowGen: root\.readGen, free: root\.speedFree, now: Date\.now\(\) \}\)\s*if \(act !== "write"\) \{/.test(panel)
    && /\}\s*speedAsk\.write\(Agent\.speedAskLines\(Agent\.UI_RELEASE\)\)/.test(panel)
    && (panel.match(/speedAsk\.write\(/g) || []).length === 1,
    "the call is written only on the gate's word at the moment of writing");
  check(/onExited: function \(code, status\) \{\s*speedAsk\.exitedSeen = true\s*root\.speedAskEnded\(false\)/.test(panel)
    && /if \(!running\) \{[\s\S]{0,120}?if \(!speedAsk\.exitedSeen\) root\.speedAskEnded\(true\)/.test(panel)
    && /var said = Agent\.speedEnded\(root\.speedGate, speedAsk\.gen\)/.test(panel),
    "the slot is freed by the process's exit, or by a start that never happened");
  check(/onRunningChanged: if \(!running && !speedVerify\.exitedSeen\) root\.speedVerifyEnded\(-1\)/.test(panel)
    && /gen: speedVerify\.gen, nowGen: root\.readGen/.test(panel), "the saved choice's answer: its own source, or none");
  check(/Agent\.speedReset\(root\.speedGate\)\s*root\.barAsk = \{ on: false, answer: "", checkOk: null \}\s*if \(speedAsk\.running\) speedAsk\.running = false\s*if \(speedVerify\.running\) speedVerify\.running = false/.test(panel)
    && !/speedAsking = false/.test(panel),
    "a new source stops what runs, keeps its slot until it exits, and forgets what was armed");
  check(/onSpeedFreeChanged: \{ root\.speedGate\.armedAt = 0; root\.speedSync\(\) \}/.test(panel), "an armed press belongs to the cost it was armed under");
  check(/if \(root\.peakBusy \|\| root\.peakPressed \|\| root\.speedBusy\) return/.test(panel), "no peak test beside a check");
  check(/busy: \(!!root\.speed && \(root\.speed\.running === true \|\| !!root\.speed\.asked\)\) \|\| root\.peakBusy \|\| root\.peakPressed,/.test(panel),
    "no check asked beside one the agent holds, or a peak test");
  check(/readonly property bool speedBusy: speedAsking\s*\|\| \(!!speed && \(speed\.running === true \|\| !!speed\.asked\)\)/.test(panel),
    "busy while asking, asked or running, from the agent's own reading");
  check(/function middleClick\(\) \{ root\.speedCheck\(true\) \}/.test(panel)
    && /function speedTest\(\): void \{ root\.speedCheck\(true\) \}/.test(panel), "the middle click and speedTest ask for a speed check");
  check((panel.match(/root\.runPeakTest\(\)/g) || []).length === 0, "nothing in the panel itself starts the peak test");
  check(/panelLoader\.item\.middleClick\(\)/.test(bar) && !/runPeakTest/.test(bar), "the bar's middle click goes to the panel's, never to the peak test");
  check(/onTapped: tab\.panel\.speedCheck\(false\)/.test(over) && !/runPeakTest/.test(over), "the Overview's button is the speed check");
  check(/Agent\.speedCost\(tab\.live\)/.test(over) && /Agent\.speedProgress\(tab\.panel\.speed\)/.test(over), "it says its cost and its progress");
  check(/onTapped: tab\.panel\.runPeakTest\(\)/.test(speedTab) && /enabled: !tab\.panel\.peakBusy && !tab\.panel\.speedBusy/.test(speedTab)
    && /"󰓅 Peak test"/.test(UI.read("SpeedTab.qml")), "the peak test stays on the Speed tab, by name, never beside a check");
  for (const f of UI.files)
    check(!/panel-request|content-check/.test(UI.read(f)), `${f}: writes no request file of the agent's`);
  // The peak test's cost always beside its button while it can be pressed,
  // its last result on a line apart; the checks read again when a check has
  // really finished, however it was asked for.
  check(/readonly property bool peakPressable: tab\.panel\.peakOn && !Agent\.meteredCare\(tab\.panel\.live\)/.test(speedTab)
    && /visible: tab\.peakPressable/.test(speedTab)
    && /return "About ten seconds each way, only when you ask\. " \+ cost/.test(speedTab)
    && /: "Up to 400 MB down and 200 MB up a press\."/.test(speedTab)
    && !/outcome/.test(speedTab.slice(speedTab.indexOf("readonly property string peakLine"), speedTab.indexOf("readonly property string peakStatus"))),
    "the peak test's cost is beside it whenever it can be pressed, never replaced by its last result");
  check(/text: tab\.peakStatus/.test(speedTab) && /if \(p\.outcome && p\.outcome\.message\) return String\(p\.outcome\.message\)/.test(speedTab),
    "its last result is said on a line of its own");
  check(/readonly property var lastCheck: tab\.panel\.speed \? tab\.panel\.speed\.last_ts : null\s*onLastCheckChanged: if \(lastCheck !== null && lastCheck !== undefined\) tab\.panel\.requestTests\(\)/.test(speedTab),
    "the Speed tab reads its checks again when a check has really finished");
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} speed-check checks failed`);
  process.exit(1);
}
console.log(`speed check ok — ${checks} checks: the agent's own mcp, one client, never beside a peak test, costed presses asked twice`);
