// The wiring of the session and its engine, read from the QML.
//
// Quickshell does not run here, so what the QML does with the rules
// agent.js holds (and test/agent.js tests) is checked by reading it: the
// commands it runs, the calls that may change the source, the reset number
// every reply must carry, and the old history's check. The headless
// harness and the runs on a test machine are where the behaviour itself was
// watched (the running log).

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(REPO, f), "utf8");
// Comments set aside: a rule is in the code, not in what the code says.
const code = (f) => read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const problems = [];
function check(ok, label) { if (!ok) problems.push(label); }

const session = code("Session.qml");
const service = code("Service.qml");
const bar = code("BarWidget.qml");
const panel = code("Panel.qml");
const card = code("SwitchCard.qml");

// The Service is the session that supervises; the bar's own copy does not.
check(/^Session \{\s*supervise: true\s*\}$/.test(service.replace(/^import.*$/gm, "").trim()),
  "Service.qml is Session { supervise: true } and nothing else");
check(/Session \{ supervise: false \}/.test(bar), "the bar's own session never supervises");
check(/function startEngine\(\) \{\s*if \(!root\.supervise \|\| root\.source !== "engine"\) return/.test(session),
  "the engine starts only in a supervising session reading the engine");

// The commands: the engine as a direct child, HopSense only looked at.
check(session.includes('command: ["sh", root.agentBin, "engine", "run", "--headless"]'),
  "the engine runs as `bin/agent engine run --headless`");
check(session.includes('command: ["sh", root.agentBin, "hopsense", "stream", "--v", String(Agent.CONTRACT), "live"]'),
  "HopSense is only read, by its own stream");
check(!/\bkill\b|\.signal\(|SIGTERM|SIGKILL|pkill/.test(session),
  "the session signals nothing (stopping the engine is its Process's running = false)");
const commands = (session.match(/command: \[[^\]]*\]/g) || []).map((c) => c.replace(/\s+/g, " "));
check(JSON.stringify(commands) === JSON.stringify([
  'command: ["sh", root.pluginDir + "/bin/nexthop-retire", root.pluginDir]',
  'command: ["sh", root.agentBin, "hopsense", "stream", "--v", String(Agent.CONTRACT), "live"]',
  'command: ["sh", root.agentBin, "engine", "run", "--headless"]',
]), "the session runs three commands and no other (never HopSense itself): " + JSON.stringify(commands));

// The source changes in three places only: the first choice and two presses.
const setters = session.match(/root\.setSource\(/g) || [];
check(setters.length === 3, `setSource is called from three places (found ${setters.length})`);
check(/if \(root\.source === ""\) \{\s*root\.setSource\(found \? "hopsense" : "engine"\)/.test(session),
  "the probe chooses only while nothing is chosen");
check(/\} else if \(found && root\.source === "engine" && root\.engineState === "running"\) \{\s*root\.stopEngine\(\)\s*root\.engineState = "yielded"\s*\}/.test(session),
  "HopSense found while the engine runs stops the engine and changes no source");
const exited = session.slice(session.indexOf("function engineExited"), session.indexOf("// HopSense looked for once a minute"));
check(exited.length > 100 && !/setSource|useEngine|useHopSense/.test(exited),
  "an engine exit never changes the source");
check(/if \(why === "missing" \|\| why === "yielded"\) \{\s*root\.engineState = why\s*return\s*\}/.test(exited),
  "no engine, or one that gave way, is not started again");

// Every call names the source; every reply carries the reset number.
check(bar.includes('function agentCommand(args) { return ["sh", root.agentBin, root.source].concat(args) }'),
  "the bar's calls name the source");
check(panel.includes('function agentCommand(args) { return ["sh", root.pluginDir + "/bin/agent", root.source].concat(args) }'),
  "the panel's calls name the source");
check(/'sh "\$1" "\$2" report --text --hours 24 \| wl-copy',\s*"sh", root\.pluginDir \+ "\/bin\/agent", root\.source\]/.test(panel),
  "Copy report names the source");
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
// by its exact path, never the engine's folder.
check(panel.includes(`'if [ -f "$1/history.db" ] || [ -f "$1/nexthopd.lock" ]; then echo yes; else echo no; fi'`),
  "the old history is recognised by 0.2's own files, not by a folder of that name");
check(/return base \+ "\/nexthop"\s*\n/.test(panel), "the old history's folder is 0.2's own, …/nexthop");
check(card.includes('text: "rm -r " + Agent.shellWord(card.panel.stateDir)'),
  "the removal line is the exact path, quoted when it needs to be");
for (const f of fs.readdirSync(REPO).filter((x) => x.endsWith(".qml")))
  check(!/nexthop-engine[^"\n]*rm -r|rm -r[^"\n]*nexthop-engine/.test(read(f)), `${f}: never offers to remove the engine's folders`);

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  process.exit(1);
}
console.log("session ok — the engine's command, one source a call, replies kept to their source, the old history by its files");
