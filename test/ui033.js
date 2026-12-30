// Nexthop 0.3.3's words and disclosure, beside test/autoinstall.js (the
// session) and test/install_engine.js (the script): the disclosure where a
// person reads it before enabling, the engine's receipt once after, 0.2's
// checks-off carried as a 24-hour regular interval and said (and what an
// update through 0.3.0 to 0.3.2 covers), removal apart from deleting the
// history, and the two items deferred from 0.3.2 in Astra's words.

const fs = require("fs");
const path = require("path");
const UI = require("./ui");
const A = new Function(UI.read("agent.js") + "\nreturn { carryOver, checksOffCarried, CHECKS_OFF_MIN, receiptOrigin };")();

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
  const flatAll = readme.replace(/\n/g, " ");
  check(/0\.2's speed checks were off, the engine's regular speed-check interval is set to 24 hours, its longest; it still checks on its first run, after a move to another network or Wi-Fi band, and again to confirm a low result\./.test(flatAll),
    "the README's 0.2 section says the checks-off carry as a regular interval, not a cap");
  check(/An update that went through 0\.3\.0, 0\.3\.1 or 0\.3\.2 carried your settings then, without it, and the interval stays as it is now/.test(flatAll),
    "and what an update through 0.3.0 to 0.3.2 covers");
  check(!/once a day, as close to off/.test(flatAll), "no daily cap promised");
  check(/No account; readings stay here\.\*\* \(A HopSense you already run is read instead, and keeps its own account and uploads\.\)/.test(flatAll)
    && /A HopSense you already run is read instead, and keeps its own account and uploads\./.test(manifest.description),
    "readings stay here, qualified for a HopSense you already run, in the README and the manifest");
  const remove = readme.slice(readme.indexOf("## Remove"));
  const rm = remove.indexOf("rm -r ~/.local/share/nexthop-engine ~/.local/state/nexthop-engine");
  check(remove.indexOf("omarchy plugin remove io.github.x3me.nexthop") < remove.indexOf("flock ~/.local/share/nexthop-engine/.lock true")
    && remove.indexOf("flock ~/.local/share/nexthop-engine/.lock true") < rm
    && remove.indexOf('while pgrep -u "$USER" -x nexthop-engine >/dev/null; do sleep 1; done') < rm && rm > 0
    && remove.indexOf("```", remove.indexOf("omarchy plugin remove")) < remove.indexOf("flock"),
    "Remove: the plugin, then, apart and optional, the wait for an install and the engine, then the history");
  check(/reload of the shell while it runs[\s\S]{0,200}does not cut it short/.test(flatAll) && /Disabled meanwhile, it finishes and nothing starts the engine until Nexthop is enabled again; removed meanwhile \(and not added back before it ends\), nothing is put in place\. If the engine it replaces still works and the new one cannot be fetched \(no network, a failed download\), the working one goes on measuring\./.test(flatAll),
    "the README says a download outlives a reload, and what a disable or removal during it does");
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
                            ["where from, only for the pinned build", /card\.origin === "pinned"\s*\? ", the one build this Nexthop pins, from hopsense\.net, checked against its SHA-256 before it ran\."/],
                            ["a kept build as kept", /card\.origin === "kept"\s*\? "\. The build installed here \(" \+ card\.versions\.installed \+ "\) was already here and is kept as it is: "\s*\+ "not the one this Nexthop pins \(" \+ card\.versions\.pinned \+ "\)\."\s*: "\."/],
                            ["how to turn it off", /Turn it off: omarchy plugin disable io\.github\.x3me\.nexthop/],
                            ["how to remove it", /"Remove it: omarchy plugin remove io\.github\.x3me\.nexthop\\n"/],
                            ["that deleting its history is apart, after the wait", /"Its history stays until you delete it, once nothing uses it: Remove in Nexthop's README, "\s*\+ "github\.com\/x3me\/omarchy-nexthop#remove"/]])
    check(re.test(tip), `the receipt says ${what}`);
  check(!/rm -r/.test(tip), "the receipt gives no rm of the history (the README's Remove, with its wait)");
  check(/readonly property var versions: card\.panel\.hostWidget \? card\.panel\.hostWidget\.engineVersions : null\s*readonly property string origin: Agent\.receiptOrigin\(card\.versions\)/.test(sw),
    "where it came from is read from what is installed now");
  const v = (pinnedSha, installedSha, installed) => ({ pinned: "0.1.98", installed: installed || "0.1.98", pinnedSha, installedSha });
  check(A.receiptOrigin(v("a", "a")) === "pinned" && A.receiptOrigin(v("a", "b")) === "kept" && A.receiptOrigin(v("a", "b", "0.1.97")) === "kept"
    && A.receiptOrigin(v("", "b")) === "kept" && A.receiptOrigin(v("a", "")) === "" && A.receiptOrigin(null) === "",
    "pinned only by the digest; anything else installed is kept; unknown says nothing");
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
  check(/\+ \(card\.panel\.checksOffCarried \? " · regular speed-check interval: 24 hours" : ""\)/.test(sw)
    && /"Regular speed-check interval: 24 hours, the engine's longest \(Nexthop 0\.2's checks were off\)\. "/.test(sw)
    && !/once a day/.test(sw), "the switch-over note says it as a regular interval, in a line and behind its (i)");
  const panel = code("Panel.qml");
  check(/var offWords = Agent\.checksOffCarried\(writes, old\)/.test(panel)
    && /if \(failed\) return\s*root\.writeSetting\("settingsCarried", true\)\s*root\.planCarried = planWords\s*if \(offWords\) root\.writeSetting\("checksOffNote", true\)/.test(panel),
    "said only after every write of the carry succeeded");
  check(/readonly property bool checksOffCarried: source === "engine" && settingOf\("checksOffNote", false\) === true/.test(panel)
    && !/root\.checksOffCarried = /.test(panel), "remembered on the bar entry, so a restart before the panel opens keeps the note; said for the engine only");
  const nk = manifest.barWidget.schema.find((e) => e.key === "checksOffNote");
  check(nk && nk.type === "boolean" && nk.defaultValue === false && manifest.barWidget.defaults.checksOffNote === false
    && /24 hours/.test(nk.description), "the manifest declares checksOffNote, off");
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
console.log(`0.3.3 ok — ${checks} checks: the disclosure, the receipt, the checks-off carry, removal, the deferred words`);
