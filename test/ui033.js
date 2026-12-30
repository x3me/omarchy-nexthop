// Nexthop 0.3.3's words and disclosure, beside test/autoinstall.js (the
// session) and test/install_engine.js (the script): the disclosure where a
// person reads it before enabling, the engine's receipt once after, 0.2's
// checks-off carried as once a day and said, and the two items deferred
// from 0.3.2 in Astra's words.

const fs = require("fs");
const path = require("path");
const UI = require("./ui");
const A = new Function(UI.read("agent.js") + "\nreturn { carryOver, checksOffCarried, CHECKS_OFF_MIN };")();

let checks = 0;
const problems = [];
function check(ok, what, got) { checks++; if (!ok) problems.push(what + (got !== undefined ? ` (${JSON.stringify(got)})` : "")); }
const code = (f) => UI.read(f).split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const readme = fs.readFileSync(path.join(UI.REPO, "README.md"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(UI.REPO, "manifest.json"), "utf8"));
const DISCLOSE = "Enabling Nexthop downloads its engine (about 10 MB) from hopsense.net and runs it as your user. No account; readings stay here.";

// ---- the disclosure -------------------------------------------------------------------------
{
  const install = readme.slice(readme.indexOf("## Install"), readme.indexOf("## Its engine"));
  const flat = install.replace(/\*\*/g, "").replace(/\n/g, " ");
  check(flat.indexOf(DISCLOSE) >= 0 && flat.indexOf(DISCLOSE) < flat.indexOf("omarchy plugin add"),
    "the README says it above the install line", flat.slice(0, 200));
  check(manifest.description.indexOf(DISCLOSE) >= 0, "the manifest's description says it");
  check(!/Nothing is downloaded or run until you press it|Only on your press|The plugin installs it when you press a button/.test(readme),
    "no press promised for the engine's first install any more");
  check(/downloads once: a failed download, or one that did not match its digest,\nis not tried again by itself/.test(readme)
    && /A\ndamaged engine is never replaced by itself either/.test(readme), "the README says once, and that damage is the press's");
  check(/Remove the plugin first: while Nexthop is enabled, an engine folder\nremoved under it is installed again at the next desktop start\./.test(readme),
    "the README's Remove says why the plugin goes first");
  check(/0\.2's speed checks\nwere off, the engine's are set to once a day, as close to off as it allows\./.test(readme),
    "the README's 0.2 section says the checks-off carry");
}

// ---- the receipt ----------------------------------------------------------------------------
{
  const sw = code("SwitchCard.qml");
  const panel = code("Panel.qml");
  check(/readonly property bool receiptDue: agentReady && source === "engine" && !receiptDismissed\s*&& settingOf\("installTold", false\) !== true/.test(panel),
    "the receipt is due once, to whoever reads Nexthop's engine");
  check(/if \(receipt\) \{ root\.receiptDismissed = true; root\.writeSetting\("installTold", true\) \}/.test(panel)
    && /visible: root\.switchNoteDue \|\| root\.toldLineDue \|\| root\.trayLineDue \|\| root\.receiptDue/.test(panel),
    "Got it remembers it on the bar entry; the card shows for it");
  check(/text: "Nexthop's engine" \+ \(card\.engineVersion \? " " \+ card\.engineVersion : ""\) \+ " runs on this computer"/.test(sw)
    && /objectName: "receipt-info"[\s\S]{0,120}?tip: card\.receiptTip/.test(sw), "one line, the rest behind its (i)");
  const tip = sw.slice(sw.indexOf("readonly property string receiptTip:"), sw.indexOf("\n  Item {", sw.indexOf("readonly property string receiptTip:")));
  for (const [what, re] of [["what it is", /HopSense's open-source agent built under Nexthop's name/],
                            ["where from", /from hopsense\.net, the one "\s*\+ "build this Nexthop pins, checked against its SHA-256/],
                            ["how to turn it off", /Turn it off: omarchy plugin disable io\.github\.x3me\.nexthop/],
                            ["how to remove it", /Remove it: omarchy plugin remove io\.github\.x3me\.nexthop, then/]])
    check(re.test(tip), `the receipt says ${what}`);
  const ik = manifest.barWidget.schema.find((e) => e.key === "installTold");
  check(ik && ik.type === "boolean" && ik.defaultValue === false && manifest.barWidget.defaults.installTold === false,
    "the manifest declares installTold, off");
}

// ---- 0.2's checks off -----------------------------------------------------------------------
{
  const none = { plan_down_mbps: null, plan_up_mbps: null, check_interval_min: null };
  const off = { contentSpeed: false, planDownMbps: 0, planUpMbps: 0, contentSpeedIntervalMin: 60 };
  const w = A.carryOver(off, none, "engine");
  check(JSON.stringify(w) === JSON.stringify([["check_interval_min", 1440]]) && A.CHECKS_OFF_MIN === 1440,
    "0.2's checks off: once a day, the engine's longest interval", w);
  check(JSON.stringify(A.carryOver(off, Object.assign({}, none, { check_interval_min: 60 }), "engine")) === "[]",
    "never over the engine's own choice");
  check(A.carryOver(off, none, "hopsense") === null, "never into HopSense");
  check(A.checksOffCarried(w, off) === true && A.checksOffCarried(w, { contentSpeed: true }) === false, "said only for 0.2's off");
  const sw = code("SwitchCard.qml");
  check(/\+ \(card\.panel\.checksOffCarried \? " · speed checks once a day" : ""\)/.test(sw)
    && /"Speed checks: once a day, as close to off as the engine allows \(Nexthop 0\.2's were off\)\.\\n\\n"/.test(sw),
    "the switch-over note says it, in a line and behind its (i)");
  const panel = code("Panel.qml");
  check(/var offWords = Agent\.checksOffCarried\(writes, old\)/.test(panel) && /root\.checksOffCarried = offWords/.test(panel)
    && /if \(failed\) return\s*root\.writeSetting\("settingsCarried", true\)\s*root\.planCarried = planWords\s*root\.checksOffCarried = offWords/.test(panel),
    "said only after every write of the carry succeeded");
}

// ---- the two deferred items, in Astra's words ----------------------------------------------------
{
  const ov = code("OverviewTab.qml");
  check(/: sp && typeof sp\.score === "number" \? "From recent checks"/.test(ov), "the Speed pillar's note: From recent checks, when scored with no latest rate");
  check(/if \(typeof sp\.score === "number"\)\s*return "From recent checks"/.test(ov), "and its tip");
  const wifi = code("WifiTab.qml");
  check(/label: share \? "TX RETRIES" : "RETRY ATTEMPTS SINCE CONNECTION"/.test(wifi) && /judged: share/.test(wifi)
    && /tab\.station\.tx_retries >= 0\s*\? String\(tab\.station\.tx_retries\) : "--"/.test(wifi) && /frac: share \? parent\.retryPct \/ 10 : 0/.test(wifi),
    "the raw retry count: Retry attempts since connection, unjudged, -- if absent");
  check(/width: parent\.width\s*wrapMode: Text\.WordWrap\s*text: parent\.label/.test(wifi), "the tile's label wraps within its column");
}

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  console.error(`${problems.length} of ${checks} 0.3.3 checks failed`);
  process.exit(1);
}
console.log(`0.3.3 ok — ${checks} checks: the disclosure, the receipt, the checks-off carry, the deferred words`);
