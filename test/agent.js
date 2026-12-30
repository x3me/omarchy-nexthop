// agent.js, the plugin's whole knowledge of HopSense's agent, run in node
// against local-v1's own fixtures (test/fixtures/local-v1, copied from
// HopSense main at 724573c5 (0.1.97's keys; first from x3me/hopsense at
// a00c19a), spec/conformance/local-v1: the documents the
// agent's own tests hold its code to).

const fs = require("fs");
const path = require("path");

const src = require("./ui").read("agent.js");
const names = [
  "CONTRACT", "MIN_AGENT", "MAX_LINE", "STALE_AFTER_S", "parseLine", "parseDoc",
  "versionAtLeast", "exitStatus", "handshake", "isStale", "netState", "isDown",
  "downSince", "tethered", "meteredCare", "bandLabel", "channelOf", "linkKind",
  "apNames", "recentPoints", "historyPoints", "appsOf", "socketsOf",
  "NEXTHOP_MODULES", "defaultsDue", "moduleOf", "retireFacts", "waitWords",
  "settingSwitch", "trayHiddenByNexthop", "BANDS", "rowBand", "hasIndex", "thinHour",
  "bandCells", "SOURCES", "sourceName", "ENGINE_RUN_ARGS", "engineExit", "engineBackoff",
  "ENGINE_EXIT_LOCKED", "ENGINE_EXIT_YIELD", "waitingWords", "shellWord", "lockAnswer", "orphanFacts", "carryOver", "reportCopyable",
  "engineRunArgs", "flagRejected", "ENGINE_EXIT_PARENT", "EXIT_DAMAGED", "clipboardText", "carryDue", "oldEngineWords",
  "engineStatus", "engineDamaged", "modulesLine", "checksOffCarried",
];
const A = new Function(src + "\nreturn {" + names.map((n) => n + ": " + n).join(", ") + "};")();

const FIX = path.join(__dirname, "fixtures", "local-v1");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));

function equal(actual, expected, label) {
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(label + ":\n  got  " + got + "\n  want " + want);
}

// The fixtures' documents carry agent_version "0.1.95", a constant of the
// agent's own test that built them, while every field the plugin reads
// arrived in 0.1.96. They are read here as 0.1.96's.
const live = Object.assign(fixture("live.json"), { agent_version: "0.1.96" });
const liveVpn = Object.assign(fixture("live-vpn.json"), { agent_version: "0.1.96" });
const now = live.t + 1;

// ---- lines and documents ------------------------------------------------------
const line = "live " + JSON.stringify(live);
equal(A.parseLine(line).key, "live", "a live line parses");
equal(A.parseLine(line).doc.agent_version, live.agent_version, "its document whole");
equal(A.parseLine("recent " + JSON.stringify(fixture("recent.json"))).key, "recent", "recent");
equal(A.parseLine("apps " + JSON.stringify(fixture("apps.json"))).key, "apps", "apps");
equal(A.parseLine("manifest {}"), null, "a key the stream never prints");
equal(A.parseLine("live"), null, "no document");
equal(A.parseLine(" live {}"), null, "no key");
equal(A.parseLine("live {not json"), null, "not JSON");
equal(A.parseLine("live []"), null, "not an object");
equal(A.parseLine("live null"), null, "null");
equal(A.parseLine("live " + "x".repeat(A.MAX_LINE.live + 1)), null,
      "longer than the agent's own read of live.json is refused unparsed");
equal(A.parseLine("recent " + JSON.stringify({ v: 1, pad: "x".repeat(300000) })).key,
      "recent", "recent may be longer than live");
equal(A.parseDoc(JSON.stringify(fixture("events.json"))).events.length, 4, "events doc");
equal(A.parseDoc(JSON.stringify({ v: 2, events: [] })), null, "a version-2 document is not read");
equal(A.parseDoc(""), null, "empty output");
equal(A.parseDoc("x".repeat(4194305)), null, "oversized output refused unparsed");

// ---- the handshake --------------------------------------------------------------
equal(A.versionAtLeast("0.1.96", A.MIN_AGENT), true, "the first agent that fits");
equal(A.versionAtLeast("0.1.97", A.MIN_AGENT), true, "a later one");
equal(A.versionAtLeast("0.2.0", A.MIN_AGENT), true, "a later minor");
equal(A.versionAtLeast("1.0.0", A.MIN_AGENT), true, "a later major");
equal(A.versionAtLeast("0.1.95", A.MIN_AGENT), false, "0.1.95 has no modules or peak");
equal(A.versionAtLeast("0.1.100", "0.1.96"), true, "numbers, not strings");
equal(A.versionAtLeast(null, A.MIN_AGENT), false, "no version is not new enough");
equal(A.versionAtLeast("dev", A.MIN_AGENT), false, "an unreadable one neither");

equal(A.handshake(live), "ok", "the fixture's agent is measuring");
equal(A.handshake(liveVpn), "ok", "through a VPN too");
equal(A.handshake(fixture("live.json")), "update-agent",
      "the fixture as written names 0.1.95, which the plugin is too new for");
equal(A.handshake(fixture("live-absent.json")), "not-running", "absent: missing");
equal(A.handshake(Object.assign(clone(fixture("live-absent.json")), { absent: "refused" })),
      "not-running", "absent: refused is no reading either");
equal(A.handshake(Object.assign(clone(live), { agent_version: "0.1.95" })),
      "update-agent", "too old: Update HopSense");
equal(A.handshake(Object.assign(clone(live), { v: 2 })), "update-plugin",
      "a major the plugin does not know: Update the plugin");
equal(A.handshake(Object.assign(clone(live), { running: false })), "not-running",
      "a stopped agent's last reading");
equal(A.handshake(null), "not-running", "nothing yet");

equal(A.exitStatus(127), "missing", "bin/agent found no agent");
equal(A.exitStatus(2), "update-agent", "no `stream`: 0.1.94 and earlier");
equal(A.exitStatus(3), "update-plugin", "the agent no longer serves version 1");
equal(A.exitStatus(0), "", "a stream that ended");
equal([A.exitStatus(65, "engine"), A.exitStatus(65, "hopsense"), A.exitStatus(65)], ["damaged", "", ""],
      "bin/agent's 65: the engine's file is not its own build (HopSense's codes are its own)");
equal(A.waitingWords("damaged", "engine", "").head, "INSTALL THE ENGINE AGAIN", "a stream refused as damaged, before the run says so");
equal(A.exitStatus(143), "", "one stopped by its reader");

equal(A.isStale(live, now), false, "a second old");
equal(A.isStale(live, live.t + A.STALE_AFTER_S + 1), true, "past the bound");
equal(A.isStale(fixture("live-absent.json"), now), true, "no time is stale");

// ---- the state word ------------------------------------------------------------------
// The fixture has every `since` set at once; each is taken in turn.
const quiet = clone(live);
quiet.since = { outage: null, lookups_failing: null, part_unreachable: null, captive: null };
quiet.internet_blocked = null;
equal(A.netState(quiet, false), "online", "ok and 91: online");
equal(A.netState(Object.assign(clone(quiet), { index: 69 }), false), "degraded",
      "under 70: degraded, as Nexthop always had it");
equal(A.netState(Object.assign(clone(quiet), { index: null }), false), "online",
      "a withheld index is not degraded");
equal(A.netState(quiet, true), "no-agent", "a stale reading is no state");
equal(A.netState(fixture("live-absent.json"), false), "no-agent", "absent");
const dns = clone(quiet); dns.since.lookups_failing = live.since.lookups_failing;
equal(A.netState(dns, false), "dns-failing", "names fail while the legs answer");
const part = clone(quiet); part.since.part_unreachable = live.since.part_unreachable;
equal(A.netState(part, false), "part-unreachable", "part of the internet");
equal(A.netState(Object.assign(clone(quiet), { internet_blocked: "refused" }), false),
      "blocked", "this computer refuses every internet probe");
for (const s of ["paused", "no-route", "captive", "local-down", "wan-down", "tunnel-down"])
  equal(A.netState(Object.assign(clone(quiet), { state: s }), false), s, "the agent's " + s);
equal(A.netState(Object.assign(clone(quiet), { state: "on-the-moon" }), false),
      "on-the-moon", "an open state value passes through");

equal(A.isDown("no-route"), true, "no route is down");
equal(A.isDown("captive"), false, "a sign-in page is not");
const down = Object.assign(clone(live), { state: "wan-down" });
equal(A.downSince(down, "wan-down"), live.since.outage, "an outage times from its start");
equal(A.downSince(dns, "dns-failing"), live.since.lookups_failing, "lookups from theirs");
equal(A.downSince(quiet, "online"), 0, "nothing to time");

// ---- hotspots ---------------------------------------------------------------------
const tether = clone(live);
tether.route.network_kind = "tether";
tether.settings.metered_checks = false;
equal(A.tethered(tether), true, "the route says tether");
equal(A.meteredCare(tether), true, "no checks on it by default");
tether.settings.metered_checks = true;
equal(A.meteredCare(tether), false, "unless the person said so");
equal(A.tethered(live), false, "a home network");

// ---- the Wi-Fi ---------------------------------------------------------------------
equal([A.bandLabel(live.link.band_mhz), A.channelOf(live.link.band_mhz)],
      ["5 GHz", 36], "the fixture's 5180 MHz");
equal([A.bandLabel(2412), A.channelOf(2412)], ["2.4 GHz", 1], "2.4 GHz, channel 1");
equal([A.bandLabel(2484), A.channelOf(2484)], ["2.4 GHz", 14], "channel 14");
equal([A.bandLabel(5745), A.channelOf(5745)], ["5 GHz", 149], "this laptop's 5745");
equal([A.bandLabel(5955), A.channelOf(5955)], ["6 GHz", 1], "6 GHz, channel 1");
equal([A.bandLabel(5935), A.channelOf(5935)], ["6 GHz", 2], "6 GHz, channel 2");
equal([A.bandLabel(null), A.channelOf(null)], [null, null], "off Wi-Fi");

const events = fixture("events.json").events;
const kicked = events.find((e) => e.cause);
equal(A.linkKind(kicked), "kick", "a roam the access point forced is a kick");
equal(A.apNames(kicked), { from: "Upstairs hallway", to: null }, "the names it was about");
equal(A.linkKind(Object.assign(clone(kicked), { cause: { by: "link" } })), "drop",
      "a lost link this computer gave up is a drop");
equal(A.linkKind(Object.assign(clone(kicked), { cause: { by: "this-computer" } })), "roam",
      "moving on by choice is a roam");
equal(A.linkKind(Object.assign(clone(kicked), { cause: null })), "roam",
      "a roam with no cause heard stays a roam");
equal(A.linkKind({ kind: "disassociate", cause: { by: "ap", reason: 8 } }), "kick",
      "a disassociation the AP sent");
equal(A.linkKind({ kind: "disassociate", cause: null }), "disassociate", "one nobody explained");
equal(A.linkKind(events[0]), "outage", "anything else is its own kind");

// ---- the half hour and the history -----------------------------------------------
const recent = fixture("recent.json");
equal(A.recentPoints(recent).length, recent.points.length,
      "the fixture starts with a measured point");
const lead = clone(recent);
lead.points.unshift(Object.assign(clone(recent.points[2]), { t: recent.points[0].t - 5 }));
equal(A.recentPoints(lead).length, recent.points.length,
      "slots before the first reading are not a gap in anything");
equal(A.recentPoints(fixture("recent-absent.json")), [], "a refused file");

const hour = fixture("query-hour.json");
const pts = A.historyPoints(hour);
equal(Object.keys(pts[0]).sort(),
      ["internet_ms", "local_ms", "loss_pct", "t", "vpn", "wan_ms"],
      "rows come out shaped like recent's points");
equal([pts[0].local_ms, pts[0].internet_ms, pts[0].wan_ms],
      [hour.rows[0].local.p50_ms, hour.rows[0].internet.p50_ms, hour.rows[0].wan.p50_ms],
      "each leg's median, unchanged");
const gappy = clone(fixture("query-minute.json"));
gappy.rows = [gappy.rows[0], Object.assign(clone(gappy.rows[0]), { t: gappy.rows[0].t + 600 })];
const broken = A.historyPoints(gappy);
equal(broken.length, 3, "ten minutes nobody measured is a break");
equal(broken[1].internet_ms, null, "drawn as one, never as a line across");
const lossy = clone(gappy);
lossy.rows[0].local.loss_pct = 0.5;
lossy.rows[0].internet.loss_pct = 2.0;
equal(A.historyPoints(lossy)[0].loss_pct, 2.0, "the larger leg's loss");
lossy.rows[0].local.loss_pct = null;
lossy.rows[0].internet.loss_pct = null;
equal(A.historyPoints(lossy)[0].loss_pct, null, "no loss figure is no loss");

// ---- the programs ---------------------------------------------------------------------
const appsDoc = fixture("apps.json");
equal(A.appsOf(live, appsDoc), appsDoc.apps, "the apps stream when it is open");
equal(A.appsOf(live, null), live.modules.apps, "else the copy live carries");
equal(A.appsOf(fixture("live-absent.json"), null), null, "off");
equal(A.socketsOf(live, appsDoc).queue_p50_ms, appsDoc.sockets.queue_p50_ms, "sockets");
equal(A.appsOf(live, Object.assign(clone(appsDoc), { v: 2 })), live.modules.apps,
      "a document of another version is not read");

// ---- the defaults ------------------------------------------------------------------
const modules = fixture("modules.json");
equal(A.NEXTHOP_MODULES, ["apps", "sockets", "peak", "kicks"], "Nexthop's four");
equal(A.defaultsDue(modules, "0.1.96", "0.1.96"), false,
      "every one chosen and the version seen: nothing to do");
equal(A.defaultsDue(modules, "0.1.97", "0.1.96"), true, "a new agent version: once");
equal(A.defaultsDue(Object.assign(clone(modules), { defaults: null }), "0.1.96", "0.1.96"),
      true, "never run on this agent");
const unchosen = clone(modules);
unchosen.modules[0].state = "off";
unchosen.modules[0].by = null;
equal(A.defaultsDue(unchosen, "0.1.96", "0.1.96"), true, "one with no choice yet");
const theirOff = clone(modules);
theirOff.modules[0].state = "off";
theirOff.modules[0].by = "you";
equal(A.defaultsDue(theirOff, "0.1.96", "0.1.96"), false,
      "a person's off is a choice: nothing is due");
const notHere = clone(modules);
notHere.modules[0].state = "unavailable";
notHere.modules[0].by = null;
equal(A.defaultsDue(notHere, "0.1.96", "0.1.96"), false, "one this computer cannot run");
const serverOff = clone(modules);
const trace = serverOff.modules.find((m) => m.name === "trace");
trace.by = null;
equal(A.defaultsDue(serverOff, "0.1.96", "0.1.96"), false, "a module that is not Nexthop's");
equal(A.moduleOf(modules, "peak").cost.indexOf("400 MB") >= 0, true, "a module by name");
equal(A.moduleOf(modules, "nope"), null, "an unknown one");

// ---- the session's source and the engine's exits ---------------------------------------
equal(A.ENGINE_RUN_ARGS, ["run", "--headless", "--with-parent"],
      "the engine is run headless, bound to the life of the shell that runs it");
equal(A.engineRunArgs(4242), ["run", "--headless", "--with-parent", "--parent-pid", "4242"],
      "the shell names itself as the parent the engine must find");
equal([A.engineRunArgs(undefined), A.engineRunArgs(0), A.engineRunArgs(-3), A.engineRunArgs(1.5), A.engineRunArgs("x")]
        .map((a) => a[a.length - 1]), ["0", "0", "0", "0", "0"],
      "no pid known: 0, which no parent is (the engine exits 5, or names the flag; never a guess)");
equal([A.engineExit(127), A.engineExit(3), A.engineExit(4), A.engineExit(0), A.engineExit(1), A.engineExit(101)],
      ["missing", "waiting", "yielded", "failed", "failed", "failed"], "engine exits");
equal([A.engineExit(5), A.engineExit(65), A.engineExit(2, true), A.engineExit(2, false), A.engineExit(2)],
      ["parent-gone", "damaged", "incompatible", "failed", "failed"],
      "exit 5, bytes that fail their digest, and a usage error naming our flag");
equal([A.ENGINE_EXIT_LOCKED, A.ENGINE_EXIT_YIELD, A.ENGINE_EXIT_PARENT], [3, 4, 5], "the engine's own codes (yielding.rs, parent.rs)");
equal(A.EXIT_DAMAGED, 65, "bin/agent's refusal");
equal(["error: unexpected argument '--parent-pid' found", "error: unexpected argument '--with-parent' found",
       "  error: invalid value 'x' for '--parent-pid <PID>': invalid digit", "For more information, try '--help'.",
       "error: unexpected argument '--server' found", "the engine says '--parent-pid'", ""].map(A.flagRejected),
      [true, true, true, false, false, false, false], "an engine too old for its arguments, by clap's own line");
equal([1, 2, 3, 6, 9].map((n) => A.engineBackoff("waiting", n)), [1000, 2000, 4000, 30000, 30000],
      "a held lock: tried again soon, at most every 30 s");
equal([1, 2, 6, 9].map((n) => A.engineBackoff("failed", n)), [2000, 4000, 60000, 60000],
      "a crash: again with backoff, at most every minute, never given up");
equal(A.waitingWords("missing", "engine", "missing").head, "ENGINE NOT INSTALLED", "engine missing");
equal(A.waitingWords("not-running", "engine", "yielded").head, "HOPSENSE IS MEASURING", "the engine gave way");
equal(A.waitingWords("not-running", "engine", "waiting").head, "ENGINE STARTING", "the lock still the old one's");
equal(A.waitingWords("not-running", "hopsense", "").head, "HOPSENSE NOT RUNNING", "HopSense quit");
equal(A.waitingWords("missing", "hopsense", "").head, "HOPSENSE NOT INSTALLED", "HopSense gone");
equal(A.waitingWords("ok", "engine", "running"), null, "a reading: nothing to say");
equal(A.waitingWords("", "", "").head, "STARTING", "before the choice");
// The modules this plugin turned on in its name, counted, never the agent's
// sentence ("as in Nexthop"); the peak test said to run only on a press;
// a module the person or a service turned on is not this line's to count.
{
  const mods = fixture("modules.json");
  equal(A.modulesLine(mods), "4 extra measurements on · the peak test only when you press", "the fixture's four");
  const one = { modules: [{ name: "apps", by: "nexthop", state: "on" }, { name: "peak", by: "you", state: "on" },
                          { name: "kicks", by: "nexthop", state: "off" }] };
  equal(A.modulesLine(one), "1 extra measurement on", "one, and the person's peak not counted");
  equal(A.modulesLine({ modules: [{ name: "peak", by: "server", state: "on" }] }), "", "none of Nexthop's: nothing to say");
  equal(A.modulesLine(null), "", "no document");
}
// The bar's mark beside its gauge: a step of the person's, named in the tip.
equal(A.waitingWords("missing", "engine", "missing").mark, "Set up", "not installed: Set up");
equal(/click to install its engine/.test(A.waitingWords("missing", "engine", "missing").tip), true, "and the tip names the step");
equal(A.waitingWords("damaged", "engine", "damaged").mark, "!", "damaged: !");
equal(A.waitingWords("update-agent", "engine", "").mark, "!", "too old: !");
equal(A.waitingWords("missing", "hopsense", "").mark, "!", "HopSense gone: !");
equal(A.waitingWords("not-running", "engine", "waiting").mark || "", "", "only waiting: no mark");
equal(A.waitingWords("not-running", "engine", "yielded").mark || "", "", "gave way to HopSense: no mark");
equal(A.waitingWords("", "", "").mark || "", "", "starting: no mark");
equal(A.sourceName("engine") + " / " + A.sourceName("hopsense"), "Nexthop's engine / HopSense", "names");
equal(A.shellWord("/home/ana/.local/state/nexthop"), "/home/ana/.local/state/nexthop", "a plain path as it is");
equal(A.shellWord("/home/an a/.local/state/nexthop"), "'/home/an a/.local/state/nexthop'", "a space: quoted");
equal(A.shellWord("/h/o'b/x"), "'/h/o'\\''b/x'", "a quote inside: closed and reopened");

equal([A.lockAnswer("held 4242\n"), A.lockAnswer("free"), A.lockAnswer("unknown"), A.lockAnswer(""), A.lockAnswer("HELD")],
      ["held", "free", "unknown", "unknown", "unknown"], "HopSense's lock, by its helper's first word");
equal(A.orphanFacts("owned 12\nelsewhere 34\nstopped 56\nstill 78\nstill x\nnoise 9\n"),
      { owned: [12], elsewhere: [34], stopped: [56], still: [78] }, "who holds the engine's lock");
equal(A.waitingWords("not-running", "engine", "old-running").head, "WAITING FOR THE OLD ENGINE", "nexthopd not gone");
equal(A.waitingWords("not-running", "engine", "elsewhere").head, "ENGINE RUNNING ELSEWHERE", "held elsewhere, no reading");
equal(["incompatible", "damaged", "parent-gone"].map((e) => A.waitingWords("not-running", "engine", e).head),
      ["UPDATE THE ENGINE", "INSTALL THE ENGINE AGAIN", "ENGINE NOT RUNNING"], "the exits that wait for a press");
{
  const a64 = "a".repeat(64);
  const st = (intact) => A.engineStatus(`pinned 0.1.98\npinned-sha256 ${a64}\ninstalled 0.1.98\ninstalled-sha256 ${a64}\n` + intact);
  equal([st("installed-intact no").installedIntact, st("installed-intact yes").installedIntact, st("").installedIntact,
         st("installed-intact maybe").installedIntact], ["no", "yes", "", ""], "status: intact by the bytes");
  equal([A.engineDamaged(st("installed-intact no")), A.engineDamaged(st("installed-intact yes")), A.engineDamaged(st("")),
         A.engineDamaged(A.engineStatus("installed none\ninstalled-intact no"))], [true, false, false, false],
        "damaged: only a file that is there and not its own build");
}

// ---- Nexthop 0.2's settings, carried once ------------------------------------------------
{
  const none = { plan_down_mbps: null, plan_up_mbps: null, check_interval_min: null, metered_checks: false };
  const legacy = { planDownMbps: 300, planUpMbps: 50, contentSpeedIntervalMin: 120, contentSpeed: false, meteredCare: false };
  equal(A.carryOver(legacy, none, "hopsense"), null, "HopSense: nothing written, whatever 0.2 had");
  equal(A.carryOver(legacy, Object.assign({}, none, { metered_checks: false }), "hopsense"), null,
        "HopSense set to off stays off: never written over");
  const w = A.carryOver(legacy, none, "engine");
  equal(w, [["plan_down_mbps", 300], ["plan_up_mbps", 50], ["check_interval_min", 1440]],
        "engine: the plan, and 0.2's checks off carried as once a day, the engine's longest interval");
  equal(A.checksOffCarried(w, legacy), true, "and the note says so");
  equal(A.checksOffCarried([["check_interval_min", 1440]], { contentSpeed: true }), false,
        "an interval of a day chosen with checks on is not called off");
  equal(w.some((x) => x[0] === "metered_checks"), false, "contentSpeed=false, meteredCare=false: no metered consent");
  equal(A.carryOver(Object.assign({}, legacy, { contentSpeed: true }), none, "engine").map((x) => x[0]),
        ["plan_down_mbps", "plan_up_mbps", "check_interval_min"], "checks on: the interval too");
  equal(A.carryOver({ meteredCare: false, contentSpeed: true }, none, "engine"), [],
        "meteredCare=false alone: nothing, metered_checks never");
  equal(A.carryOver(legacy, { plan_down_mbps: 100, plan_up_mbps: 20, check_interval_min: 90, metered_checks: false }, "engine"), [],
        "the engine's own values are never written over");
  equal(A.carryOver({ planDownMbps: "x", planUpMbps: -5 }, none, "engine"), [], "junk carries nothing");
  equal(A.carryOver(legacy, null, "engine"), null, "no settings read yet: nothing yet");
}
equal([A.reportCopyable(0, "report", 3, 3), A.reportCopyable(0, "report", 3, 4), A.reportCopyable(1, "report", 3, 3),
       A.reportCopyable(0, "", 3, 3)], [true, false, false, false],
      "Copy report: only a whole report, still under the source it was asked of");
// A clipboard that starts late: the report came back under source 3, the
// source became 4 before wl-copy started. At the write, nothing.
{
  const asked = 3;
  const read = A.reportCopyable(0, "report A", asked, 3);
  const atStart = A.clipboardText("report A", asked, 4);
  equal([read, atStart, A.clipboardText("report A", asked, 3), A.clipboardText("", 3, 3), A.clipboardText(null, 3, 3)],
        [true, null, "report A", null, null], "Copy report: asked again as wl-copy starts; a switch in between copies nothing");
}
equal([A.carryDue(true, "engine", {}, false), A.carryDue(true, "engine", {}, true), A.carryDue(true, "hopsense", {}, false),
       A.carryDue(false, "engine", {}, false), A.carryDue(true, "engine", null, false), A.carryDue(true, "", {}, false)],
      [true, false, false, false, false, false],
      "the carry is owed while the engine is read with its settings and it is not done: nothing about the note");

// ---- the old engine ---------------------------------------------------------------------
equal(A.retireFacts(""), { stopped: 0, still: 0, stillPids: [], elsewhere: 0, elsewherePids: [], unitOff: false, unitKept: false,
                           oldLock: "unknown", oldLockPid: 0 },
      "nothing found, and nothing said of 0.2's lock: unknown");
equal(A.retireFacts("unit-stopped\nstopped 4242\nold-lock free\n"),
      { stopped: 1, still: 0, stillPids: [], elsewhere: 0, elsewherePids: [], unitOff: true, unitKept: false,
        oldLock: "free", oldLockPid: 0 }, "the unit and its daemon, and the lock free");
equal(A.retireFacts("unit-off\nelsewhere 7\nunit-kept\nold-lock held 7\n"),
      { stopped: 0, still: 0, stillPids: [], elsewhere: 1, elsewherePids: [7], unitOff: true, unitKept: true,
        oldLock: "held", oldLockPid: 7 }, "what was left alone, holding 0.2's lock");
equal(["old-lock unknown", "old-lock held x", "old-lock held", "old-lock maybe", "old-lock held 7 8"].map((l) => A.retireFacts(l).oldLock),
      ["unknown", "unknown", "unknown", "unknown", "unknown"], "a lock line it cannot read: unknown, never free");
equal(A.oldEngineWords(A.retireFacts("elsewhere 7\nold-lock held 7\n")).indexOf("another folder (pid 7)") > 0, true,
      "words: a nexthopd from another folder, named and left alone");
equal(A.oldEngineWords(A.retireFacts("still 9\nold-lock held 9\n")).indexOf("has not stopped (pid 9)") > 0, true,
      "words: one of ours that would not stop");
equal(/cannot name/.test(A.oldEngineWords(A.retireFacts("old-lock unknown\n"))), true, "words: a lock nobody can name");
equal(A.retireFacts("still 4242\n").still, 1, "one that would not stop");
equal(A.retireFacts("still 4242\nstill x\n").stillPids, [4242], "and its pid, a number only");
equal(A.retireFacts(null).stopped, 0, "no output");

equal(A.waitWords("outage"), "the outage to end", "a wait in words");
equal(A.waitWords("later-reason"), "later-reason", "an open value as the agent wrote it");

// ---- 0.1.97's keys -------------------------------------------------------------
const live97 = fixture("live.json");
equal(A.settingSwitch(live97, "tray_icon"), false, "the icon's switch");
equal(A.settingSwitch(live97, "notify_wifi"), false, "an alert's switch");
equal(A.settingSwitch(live97, "notify_outages"), true, "another");
equal(A.trayHiddenByNexthop(live97), true, "hidden in Nexthop's name");
const mine = clone(live97);
mine.settings.tray_icon_by = "you";
equal(A.trayHiddenByNexthop(mine), false, "hidden by the person: nothing to say");
// An agent from before 0.1.97: the keys are absent, read as null.
const live96 = clone(live97);
for (const k of ["tray_icon", "tray_icon_by", "notify_outages", "notify_wifi", "notify_quality"])
  delete live96.settings[k];
for (const k of ["tray_icon", "notify_outages", "notify_wifi", "notify_quality"])
  equal(A.settingSwitch(live96, k), null, "0.1.96 says nothing of " + k);
equal(A.trayHiddenByNexthop(live96), false, "and nothing is said of the icon");
const mac = clone(live97);
mac.settings.tray_icon = null;
mac.settings.tray_icon_by = null;
equal(A.settingSwitch(mac, "tray_icon"), null, "off Linux the icon has no switch");
equal(A.settingSwitch(null, "tray_icon"), null, "no reading");

const qmin = fixture("query-minute.json");
const qhour = fixture("query-hour.json");
equal(A.hasIndex(qmin), true, "0.1.97 rows carry the index");
const old96 = clone(qmin);
for (const r of old96.rows) { delete r.index; delete r.band; delete r.index_minutes; }
equal(A.hasIndex(old96), false, "an older agent's do not: the strips are hidden");
equal(A.hasIndex({ v: 1, rows: [] }), false, "no rows, nothing to tell");
equal(A.rowBand({ index: 92, band: "excellent" }), "excellent", "the agent's band");
equal(A.rowBand({ index: 73, band: "later-word" }), "okay", "an unknown band from the index");
equal(A.rowBand({ index: null, band: null }), null, "withheld: a gap, never a zero");
equal(A.rowBand({ index: 0, band: "poor" }), "poor", "a scored zero is a band");
equal(A.thinHour({ minutes: 60, index_minutes: 29 }), true, "under half scored: faint");
equal(A.thinHour({ minutes: 60, index_minutes: 30 }), false, "half is not faint");
equal(A.thinHour({ minutes: 1, index_minutes: 1 }), false, "a minute");
const cells = A.bandCells(qmin);
equal(cells.length, qmin.rows.length, "one cell a row");
equal(cells.filter((c) => c.band === null).length,
      qmin.rows.filter((r) => r.index === null).length, "each withheld minute a gap");
equal(cells.every((c) => c.x0 >= 0 && c.x1 <= 1 && c.x1 > c.x0), true, "inside the window");
const hcells = A.bandCells(qhour);
equal(hcells.length, qhour.rows.length, "one cell an hour");
equal(hcells.map((c) => c.band), qhour.rows.map((r) => r.band), "hours by band");

console.log("agent mapping ok");
