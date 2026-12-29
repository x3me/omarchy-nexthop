// Exercise the event functions directly from EventsTab.qml and WifiTab.qml,
// on local-v1 `events` documents: the agent's own words in `detail`, the
// person's names for access points in `ap`, who ended an association in
// `cause` (the kicks module), and never an address.

const fs = require("fs");
const path = require("path");
const src = require("./ui").read("EventsTab.qml");
const wifiSrc = require("./ui").read("WifiTab.qml");
const agentSrc = require("./ui").read("agent.js");

function extract(name, text = src) {
  const start = text.indexOf("function " + name + "(");
  if (start < 0) throw new Error("missing function " + name);
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error("unterminated function " + name);
}

// The QML reaches agent.js as `Agent.`; here it is an object of the same name.
const Agent = new Function(agentSrc + "\nreturn {linkKind: linkKind, awayWords: awayWords, awayFolds: awayFolds, sourceName: sourceName};")();

function equal(actual, expected, label) {
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(label + ": " + got + " != " + want);
}

const tab = { panel: { source: "engine" } };
const Fold = new Function("Agent", "episodeGapS", "tab",
  extract("groupable") + "\n" + extract("foldEvents") + "\n"
  + extract("roamTargets") + "\n" + extract("kickSources") + "\n"
  + extract("lowestRate") + "\n" + extract("describe") + "\n"
  + extract("describeEpisode")
  + "\nreturn {foldEvents: foldEvents, roamTargets: roamTargets, kickSources: kickSources,"
  + " describeEpisode: describeEpisode, describe: describe};")(Agent, 600, tab);

const roams = [
  { kind: "roam", ts: 300, ap: { from: "Kitchen", to: "Hallway AP" }, cause: null,
    detail: "Roamed: Kitchen → Hallway AP" },
  { kind: "roam", ts: 200, ap: { from: "Hallway AP", to: "Kitchen" }, cause: null,
    detail: "Roamed: Hallway AP → Kitchen" },
  { kind: "roam", ts: 100, ap: null, cause: null, detail: "Roamed" },
];
equal(Fold.roamTargets(roams), ["Hallway AP", "Kitchen"], "named roam targets, each once");
equal(Fold.roamTargets([{ ap: null }]), [], "no names, none claimed");
equal(Fold.describeEpisode(Fold.foldEvents(roams)[0]),
      "Roamed 3× between Hallway AP ↔ Kitchen", "a roaming episode");

// A roam the access point forced is a kick (agent.js linkKind), with the
// reason code and its words from the agent's `cause`.
const fixture = JSON.parse(fs.readFileSync(
  path.join(__dirname, "fixtures", "local-v1", "events.json"), "utf8"));
const kick = fixture.events.find((e) => e.cause && e.cause.by === "ap");
const kicks = [kick, Object.assign({}, kick, { ts: kick.ts - 60,
  cause: { by: "ap", reason: 8, reason_text: "the access point is leaving the network" } })];
equal(Fold.kickSources(kicks), {
  aps: ["Upstairs hallway"],
  why: "reason 4: inactivity; reason 8: the access point is leaving the network",
}, "kick sources and every reason");
const g = Fold.foldEvents(kicks);
equal(g.length, 1, "two kicks a minute apart are one episode");
equal(g[0].kind, "kick", "folded as kicks, not roams");
equal(Fold.describeEpisode(g[0]),
      "Kicked by the access point 2× — Upstairs hallway "
      + "(reason 4: inactivity; reason 8: the access point is leaving the network)",
      "a kicking episode");
equal(Fold.describeEpisode(Fold.foldEvents([kick])[0]), kick.detail,
      "one kick is the agent's own sentence");

// Outages and associations are never folded; a gap of more than ten minutes
// ends an episode.
const outages = [
  { kind: "outage", leg: "wan", ts: 1000, detail: "No internet for 1 min" },
  { kind: "outage", leg: "wan", ts: 990, detail: "No internet for 1 min" },
];
equal(Fold.foldEvents(outages).length, 2, "each outage its own fact");
equal(Fold.foldEvents([roams[0], Object.assign({}, roams[1], { ts: roams[0].ts - 601 })]).length,
      2, "an episode ends at the gap");
equal(Fold.describeEpisode(Fold.foldEvents(outages)[0]),
      "No internet. The router still answered, so the fault was upstream.",
      "an ordinary wan outage");
const rates = [
  { kind: "rate-drop", ts: 50, detail: "Tx rate dropped to 272 Mbps" },
  { kind: "rate-drop", ts: 40, detail: "Tx rate dropped to 130 Mbps" },
];
equal(Fold.describeEpisode(Fold.foldEvents(rates)[0]),
      "Tx rate dropped 2×, lowest 130 Mbps", "rate drops");

console.log("named event folding ok");

// An end nobody saw is said in words, never as the placeholder second the
// agent stored for it (#9).
const Dur = new Function(extract("duration") + "\nreturn duration;")();
equal(Dur(fixture.events[1]), "unknown", "the fixture's unseen end");
equal(Dur({ ts: 100, ended_ts: 101, end_unseen: false }), "1s", "seen second");
equal(Dur({ ts: 100, ended_ts: 100, end_unseen: false }), "\u2014", "instant");
equal(Dur({ ts: 100, ended_ts: null, open: true, end_unseen: false }), "ongoing", "open");
equal(Dur({ ts: 100, ended_ts: null, open: false, end_unseen: false }), "unknown",
      "closed with no end the agent knows");
equal(Dur({ ts: 100, ended_ts: 3825, end_unseen: false }), "1h 2m", "long");
equal(Dur(fixture.events[0]), "1m 0s", "the fixture's outage");

const Link = new Function(
  extract("linkDuration", wifiSrc) + "\nreturn linkDuration;")();
equal(Link({ ts: 100, ended_ts: 101, end_unseen: true }), "unknown", "link unseen");
equal(Link({ ts: 100, ended_ts: 112, end_unseen: false }), "for 12s", "link seen");
equal(Link({ ts: 100, ended_ts: 183, end_unseen: false }), "for 1m 23s",
      "link minutes, as the Events tab says them");
equal(Link({ ts: 100, ended_ts: 3825, end_unseen: false }), "for 1h 2m", "link long");
equal(Link({ ts: 100, ended_ts: 100 }), "", "link instant");

// The agent's own short absences fold into nothing; longer ones, and a
// sleep, are said in a person's words naming what measures (0.3.2).
{
  const away = (detail, ts, ended, extra) => Object.assign({ kind: "away", detail, ts, ended_ts: ended, open: false, end_unseen: false, severity: "ok", leg: "" }, extra || {});
  equal(Agent.awayFolds(away("the agent was being stopped", 100, 101)), true, "a shell restart's stop, 1 s: folded");
  equal(Agent.awayFolds(away("the agent was not running", 100, 159)), true, "not running for 59 s: folded");
  equal(Agent.awayFolds(away("the agent was not running", 100, 160)), false, "60 s: kept");
  equal(Agent.awayFolds(away("the agent was not running", 100, 5265)), false, "an hour and a half: kept");
  equal(Agent.awayFolds(away("the agent was being stopped", 100, null, { open: true })), false, "still open: kept");
  equal(Agent.awayFolds(away("the agent was being stopped", 100, 101, { end_unseen: true })), false, "an end nobody saw: kept");
  equal(Agent.awayFolds(away("the machine was going to sleep", 100, 110)), false, "a short sleep: kept");
  equal(Agent.awayFolds({ kind: "outage", detail: "the agent was being stopped", ts: 1, ended_ts: 2 }), false, "only away events fold");
  equal(Fold.describe(away("the agent was not running", 100, 5265)), "Not measuring: Nexthop's engine was not running", "kept, in words, naming the engine");
  equal(Fold.describe(away("the agent was being stopped", 100, 400)), "Not measuring: Nexthop's engine was stopped", "a long stop");
  equal(Fold.describe(away("the machine was going to sleep", 100, 400)), "Not measuring: the computer was asleep", "a sleep");
  equal(Fold.describe(away("the machine was shutting down", 100, 400)), "Not measuring: the computer was off", "a shutdown");
  tab.panel.source = "hopsense";
  equal(Fold.describe(away("the agent was being stopped", 100, 400)), "Not measuring: HopSense was stopped", "naming HopSense when it measures");
  tab.panel.source = "engine";
  equal(Fold.describe(away("the agent announced a stop and did not stop", 100, 100)), "The agent announced a stop and did not stop",
    "any other away sentence is the agent's own, as before");
  const evSrc = src.replace(/^\s*\/\/.*$/gm, "");
  if (!/readonly property var events: allEvents\.filter\(function \(e\) \{ return !Agent\.awayFolds\(e\) \}\)/.test(evSrc)
      || !/readonly property int foldedGaps: allEvents\.length - events\.length/.test(evSrc)
      || !/readonly property var episodes: foldEvents\(allEvents\)/.test(evSrc))
    throw new Error("the list does not leave the short absences out, count them, and fold over the whole list");
  // Disruption, a 45 s gap nothing watched, disruption (newest first, as
  // the tab lists them): two episodes, never one across the gap.
  const dis = (ts) => ({ kind: "disruption", leg: "local", ts, ended_ts: ts + 5, detail: "The router stopped answering", severity: "warn" });
  const across = Fold.foldEvents([dis(400), away("the agent was not running", 250, 295), dis(100)]);
  equal(across.length, 2, "disruption, gap, disruption: two episodes");
  equal(across.map((g) => g.count), [1, 1], "each its own");
  equal(Fold.foldEvents([dis(400), dis(100)]).length, 1, "without the gap they fold as before");
  equal(Fold.foldEvents([away("the agent was not running", 100, 145)]).length, 0, "a sole short gap: nothing listed");
  const Empty = new Function(extract("emptyWords") + "\nreturn emptyWords;")();
  equal(/quiet log is the good outcome/.test(Empty(1)), false, "a sole 45 s gap: never a quiet log");
  equal(Empty(1), "Nothing listed. 1 short gap of under a minute, when nothing was measured, left out.", "said, quietly");
  equal(Empty(0), "Nothing to report. A quiet log is the good outcome.", "nothing at all left out: quiet");
  if (!/if \(tab\.foldedGaps > 0\)\s*out \+= \(out \? " \\u00b7 " : ""\) \+ tab\.foldedGaps/.test(evSrc) || !/text: tab\.emptyWords\(tab\.foldedGaps\)/.test(evSrc))
    throw new Error("the folded gaps are not counted beside the heading, or the empty list ignores them");
}

// The week's day names: a Repeater's delegate has no parent while it is
// made, so the row's width is read by its id (0.3.0 read `parent.width`
// there and threw a TypeError for every day, each time the tab opened).
{
  const labels = src.slice(src.indexOf("id: weekLabels"), src.indexOf("text: modelData.name"));
  if (!/visible: modelData\.part \* weekLabels\.width > /.test(labels) || !/x: modelData\.mid \* weekLabels\.width - /.test(labels)
      || /parent\.width/.test(labels.replace(/^\s*\/\/.*$/gm, "").replace(/^\s*width: parent\.width$/m, "")))
    throw new Error("the week's day names read their row's width through a parent that is null while they are made");
}

console.log("event durations ok");
