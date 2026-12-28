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
  + " speedCosts, meteredCare, tethered, waitWords, UI_RELEASE, SPEED_ASK_ID, MAX_SPEED_ANSWER };")();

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
  check(w("recent", "A check finished 1 min ago, so it is given instead of another this soon. Measured: 300 Mbps down.")
    .startsWith("A check finished 1 min ago"), "recent: said as a check that had just run, not a new one");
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
  check(A.speedCosts(tether) && A.speedCosts(meteredOn) && !A.speedCosts(plain), "a hotspot, or checks allowed on metered links, may cost");
  check(A.meteredCare(tetherOff) && !A.meteredCare(tether) && !A.meteredCare(plain), "a hotspot with checks off runs none");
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
  check(!/agentWrite\(\["mcp"/.test(panel), "never through the write queue");
  check(/speedAsk\.write\(Agent\.speedAskLines\(Agent\.UI_RELEASE\)\)\s*\n\s*\/?\/?[^\n]*\n?\s*speedAsk\.stdinEnabled = false/.test(panel),
    "its three lines written, then its input closed");
  check(/onExited: function \(code, status\) \{\s*speedAskCap\.stop\(\)\s*if \(root\.speedGen !== root\.readGen\) return/.test(panel),
    "an answer under another source is dropped");
  check(/if \(speedAsk\.running\) speedAsk\.running = false\s*root\.speedAsking = false\s*root\.speedArmed = false\s*root\.speedSaid = ""/.test(panel),
    "a new source stops a client under way and forgets the press");
  check(/if \(root\.speedBusy \|\| root\.peakBusy \|\| root\.peakPressed\) return/.test(panel),
    "no check asked while one is, or beside a peak test");
  check(/if \(root\.peakBusy \|\| root\.peakPressed \|\| root\.speedBusy\) return/.test(panel), "no peak test beside a check");
  check(/readonly property bool speedBusy: speedAsking\s*\|\| \(!!speed && \(speed\.running === true \|\| !!speed\.asked\)\)/.test(panel),
    "busy while asking, asked or running, from the agent's own reading");
  check(/if \(costs && \(fromBar \|\| !root\.speedArmed\)\) \{\s*root\.speedArmed = true/.test(panel),
    "a costed press arms first, and the bar only ever arms");
  check(/if \(!root\.agentReady \|\| Agent\.meteredCare\(root\.live\)\) \{ if \(fromBar\) root\.showTab\("Overview"\); return \}/.test(panel),
    "no agent reading, or a hotspot with checks off: no check; from the bar the panel says why");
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
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} speed-check checks failed`);
  process.exit(1);
}
console.log(`speed check ok — ${checks} checks: the agent's own mcp, one client, never beside a peak test, costed presses asked twice`);
