// Everything the plugin knows about HopSense's agent, in one place.
//
// Nexthop measures nothing itself any more: `hopsense-agent`, the open-source
// HopSense agent (github.com/x3me/hopsense), does, and this plugin reads its
// local read interface, local-v1 (spec/local-v1.md in that repository). That
// contract is versioned and only grows within version 1, which is what lets a
// plugin released on its own schedule keep reading an agent that updates on
// another.
//
// What lives here: the handshake (is there an agent, is it new enough, is its
// format one this plugin reads), the bounds on every line and document before
// it is parsed, and the few derivations a tab needs that the contract leaves
// to its reader (a state word for the bar, a band from a frequency, who ended
// a Wi-Fi association). No figure is computed here that the agent publishes:
// a second copy of a rule is the copy that forgets to refuse.
//
// Deliberately plain JS with no Qt calls and no `.pragma library` (it would
// drop the QML context), so test/agent.js runs it in node against the
// contract's own fixtures.

// The contract's major version this plugin reads. Within it, keys are only
// added; a reader ignores what it does not know.
var CONTRACT = 1;

// The first agent that has everything the tabs read: `stream apps`, the
// modules and their defaults, the peak test, the person's settings, the
// Wi-Fi's names and a year of hours (HopSense 0.1.96, 2026-12-26).
var MIN_AGENT = "0.1.96";

// What a line may be before it is parsed. The agent's own reads stop at
// 256 KB for live.json and 2 MB for recent.json; nothing longer is one of
// its documents, so nothing longer reaches JSON.parse in the shell.
var MAX_LINE = { live: 262144, apps: 262144, recent: 2097152 };
// A one-shot command's whole output: a day of minutes is about 600 KB.
var MAX_DOC = 4194304;

// A reading older than this is history, not now. The agent writes live.json
// every 2 s while a stream reads it, so this is seven missed writes; and
// every 10 s while nobody does, so the first reading a new stream prints
// (written before its reader mark was seen) is not called stale.
var STALE_AFTER_S = 15;

// Exit codes of the agent's commands (local-v1, *Versions* and *Common
// rules*) and of bin/agent.
var EXIT_NO_AGENT = 127;   // bin/agent found no hopsense-agent
var EXIT_TOO_OLD = 2;      // no `stream` command: 0.1.94 and earlier
var EXIT_NO_CONTRACT = 3;  // the agent no longer serves version 1

/**
 * Is this a list? A JS array, or the sequence QML hands back for one once a
 * document has passed through a property or a signal, for which
 * `Array.isArray` is false. Found by the headless harness: the defaults
 * never ran because the modules list read as "not an array".
 */
function isList(v) {
    return v !== null && v !== undefined && typeof v === "object"
        && typeof v.length === "number";
}

/** One `<key> <json>` line of `hopsense-agent stream`, or null. */
function parseLine(line) {
    if (typeof line !== "string") return null;
    var sp = line.indexOf(" ");
    if (sp <= 0) return null;
    var key = line.slice(0, sp);
    var cap = MAX_LINE[key];
    if (!cap || line.length - sp - 1 > cap) return null;
    var doc;
    try { doc = JSON.parse(line.slice(sp + 1)); } catch (e) { return null; }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
    return { key: key, doc: doc };
}

/** A one-shot command's JSON document, or null. */
function parseDoc(text) {
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_DOC)
        return null;
    var doc;
    try { doc = JSON.parse(text); } catch (e) { return null; }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
    if (doc.v !== CONTRACT) return null;
    return doc;
}

/** "0.1.96" -> [0, 1, 96]; null for anything else. */
function versionParts(v) {
    if (typeof v !== "string") return null;
    var m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Is `have` at least `want`? An unreadable version is not. */
function versionAtLeast(have, want) {
    var a = versionParts(have), b = versionParts(want);
    if (!a || !b) return false;
    for (var i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] > b[i];
    }
    return true;
}

/**
 * What the stream process's exit says about the agent, or "" when it says
 * nothing (it was stopped, or the agent was updated under it).
 */
function exitStatus(code) {
    if (code === EXIT_NO_AGENT) return "missing";
    if (code === EXIT_TOO_OLD) return "update-agent";
    if (code === EXIT_NO_CONTRACT) return "update-plugin";
    return "";
}

/**
 * Where the plugin stands with the agent, from a `live` document:
 *   "ok"            measuring, and new enough
 *   "update-agent"  too old for this plugin: "Update HopSense"
 *   "update-plugin" a contract this plugin does not read: "Update the plugin"
 *   "not-running"   installed, but nothing is measuring now
 * `missing` (no agent at all) comes from the process's exit, not a document.
 */
function handshake(live) {
    if (!live) return "not-running";
    if (live.v !== CONTRACT) return "update-plugin";
    if (live.absent === "missing") return "not-running";
    // A file the agent's reader refused (a link, a FIFO, oversized) is no
    // reading; say so the same way as none.
    if (live.absent) return "not-running";
    if (!versionAtLeast(live.agent_version, MIN_AGENT)) return "update-agent";
    if (live.running !== true) return "not-running";
    return "ok";
}

/** Is this reading older than now allows? A reading with no time is. */
function isStale(live, nowS) {
    if (!live || typeof live.t !== "number") return true;
    return nowS - live.t > STALE_AFTER_S;
}

/**
 * The plugin's state word for a reading: what the bar's glyph and colour,
 * and the panel's header, are chosen from. The agent's `state` is open, so
 * a value this plugin does not know is passed through and shown as the
 * agent's own verdict.
 *
 *   no-agent          no reading to show (see `handshake` for why)
 *   online, degraded  measuring; degraded below 70, as Nexthop always had it
 *   dns-failing       names fail while the legs answer
 *   part-unreachable  part of the internet does not answer
 *   blocked           this computer refuses every probe to the internet
 *   paused, no-route, captive, local-down, wan-down, tunnel-down: the agent's
 */
function netState(live, stale) {
    if (!live || stale || handshake(live) !== "ok") return "no-agent";
    var s = live.state;
    if (s === "ok") {
        var since = live.since || {};
        if (since.lookups_failing) return "dns-failing";
        if (since.part_unreachable) return "part-unreachable";
        if (live.internet_blocked) return "blocked";
        if (typeof live.index === "number" && live.index < 70) return "degraded";
        return "online";
    }
    return typeof s === "string" && s.length ? s : "unknown";
}

/** Down states: the bar turns urgent and counts how long. */
function isDown(state) {
    return state === "local-down" || state === "wan-down"
        || state === "tunnel-down" || state === "no-route";
}

/** When the condition the bar is timing began, or 0. */
function downSince(live, state) {
    if (!live || !live.since) return 0;
    if (isDown(state)) return live.since.outage || 0;
    if (state === "dns-failing") return live.since.lookups_failing || 0;
    if (state === "part-unreachable") return live.since.part_unreachable || 0;
    return 0;
}

/** On a phone's hotspot, which no speed check or peak test runs on unless
 *  the person said so (`metered_checks`). */
function tethered(live) {
    return !!(live && live.route && live.route.network_kind === "tether");
}
function meteredCare(live) {
    return tethered(live) && !(live.settings && live.settings.metered_checks);
}

/** The Wi-Fi band of a centre frequency in MHz, as people say it. */
function bandLabel(mhz) {
    if (typeof mhz !== "number" || !isFinite(mhz)) return null;
    if (mhz >= 2400 && mhz < 2500) return "2.4 GHz";
    if (mhz >= 5150 && mhz < 5925) return "5 GHz";
    if (mhz >= 5925 && mhz < 7125) return "6 GHz";
    return null;
}

/** The 802.11 channel number of a centre frequency, or null. The same
 *  arithmetic `iw` prints beside the frequency. */
function channelOf(mhz) {
    if (typeof mhz !== "number" || !isFinite(mhz)) return null;
    if (mhz === 2484) return 14;
    if (mhz >= 2412 && mhz <= 2472) return (mhz - 2407) / 5;
    if (mhz === 5935) return 2;
    if (mhz >= 5955 && mhz < 7125) return (mhz - 5950) / 5;
    if (mhz >= 5160 && mhz < 5925) return (mhz - 5000) / 5;
    return null;
}

/**
 * The kind a Wi-Fi event is drawn as. The agent records a change of access
 * point as `roam` or `disassociate` and, where its `kicks` module heard who
 * ended the association, says so in `cause`: the access point (a kick, with
 * its 802.11 reason), this computer giving up a lost link (a drop), or this
 * computer moving on (a roam it chose). Nexthop drew those three apart; so
 * does this.
 */
function linkKind(e) {
    if (!e) return "";
    var by = e.cause && e.cause.by;
    if (e.kind === "roam" || e.kind === "disassociate") {
        if (by === "ap") return "kick";
        if (by === "link") return "drop";
        if (e.kind === "roam") return "roam";
    }
    return e.kind || "";
}

/** The person's name for the access point an event left, joined, or both. */
function apNames(e) {
    var ap = e && e.ap;
    return { from: ap && ap.from ? ap.from : null, to: ap && ap.to ? ap.to : null };
}

/** The half hour of `recent`, from its first point with a reading: the
 *  slots before the agent's first probe are not a gap in anything. */
function recentPoints(recent) {
    if (!recent || !isList(recent.points)) return [];
    var pts = recent.points;
    for (var i = 0; i < pts.length; i++) {
        if (pts[i] && pts[i].internet_ms !== null && pts[i].internet_ms !== undefined)
            return pts.slice(i);
    }
    return [];
}

/**
 * `query` rows as chart points shaped like `recent`'s, so one chart draws
 * both. Nothing is filled in: a row is a minute (or an hour) that was
 * measured, and where rows are further apart than a bucket and a half, a
 * break is drawn, never a line across the time nobody watched.
 *
 * Loss: the larger of the two legs' own, since a row keeps each leg's
 * mean loss and not the pooled count `recent` has. It only decides whether
 * a loss tick is drawn and what the hover says.
 */
function historyPoints(doc) {
    if (!doc || !isList(doc.rows)) return [];
    var step = doc.bucket_s || 60;
    var out = [];
    var prev = null;
    for (var i = 0; i < doc.rows.length; i++) {
        var r = doc.rows[i];
        if (!r || typeof r.t !== "number") continue;
        if (prev !== null && r.t - prev > step * 1.5)
            out.push({ t: prev + step, local_ms: null, internet_ms: null, wan_ms: null,
                       loss_pct: null, vpn: false });
        var l = r.local || {}, w = r.wan || {}, n = r.internet || {};
        var losses = [l.loss_pct, n.loss_pct].filter(function (v) {
            return typeof v === "number";
        });
        out.push({
            t: r.t,
            local_ms: l.p50_ms === undefined ? null : l.p50_ms,
            internet_ms: n.p50_ms === undefined ? null : n.p50_ms,
            wan_ms: w.p50_ms === undefined ? null : w.p50_ms,
            loss_pct: losses.length ? Math.max.apply(null, losses) : null,
            vpn: r.vpn === true,
        });
        prev = r.t;
    }
    return out;
}

/** The programs using the network: the `apps` stream's when it is open,
 *  else the copy every `live` carries (read every 30 s). Null while the
 *  module is off. */
function appsOf(live, appsDoc) {
    if (appsDoc && appsDoc.v === CONTRACT && appsDoc.apps) return appsDoc.apps;
    return live && live.modules ? live.modules.apps || null : null;
}
function socketsOf(live, appsDoc) {
    if (appsDoc && appsDoc.v === CONTRACT && appsDoc.sockets) return appsDoc.sockets;
    return live && live.modules ? live.modules.sockets || null : null;
}

// The four modules the Nexthop plugin turns on in its name: the features
// Nexthop's own engine had (decided 2026-12-25, "they are existing features
// that users have and love").
var NEXTHOP_MODULES = ["apps", "sockets", "peak", "kicks"];

/**
 * Should the plugin run `hopsense-agent modules defaults nexthop` now?
 *
 * Once for each agent version (`lastFor` is the version it last ran for),
 * and whenever the agent's own list says one of the four has no choice yet:
 * a module a later release builds arrives that way. Running it is safe in
 * every case, since the agent writes the plugin's `on` only where nobody
 * has chosen, never over a person's `off` (design/modules.md, *Who decides,
 * and who wins*); this only saves running it when nothing could change.
 */
function defaultsDue(modulesDoc, agentVersion, lastFor) {
    if (!modulesDoc || !isList(modulesDoc.modules)) return false;
    if (!modulesDoc.defaults) return true;
    if (agentVersion && agentVersion !== lastFor) return true;
    for (var i = 0; i < modulesDoc.modules.length; i++) {
        var m = modulesDoc.modules[i];
        if (!m || NEXTHOP_MODULES.indexOf(m.name) < 0) continue;
        if (m.state === "unavailable") continue;
        if (m.by === null || m.by === undefined) {
            if (m.state === "off" || m.state === "waiting") return true;
        }
    }
    return false;
}

/** A module from `modules --json` by name, or null. */
function moduleOf(modulesDoc, name) {
    var list = modulesDoc && isList(modulesDoc.modules) ? modulesDoc.modules : [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].name === name) return list[i];
    return null;
}

/**
 * What bin/nexthop-retire found, from its output lines:
 *   stopped <pid>    an old nexthopd from this plugin's folder, sent SIGTERM
 *   elsewhere <pid>  a nexthopd from another folder, left alone
 *   unit-stopped     its systemd user unit, turned off just now
 *   unit-off         that unit, found already off
 *   unit-kept        a nexthopd.service that is not this plugin's, left alone
 * Facts about now, not about who acted: the shell's service and the bar
 * both run the script at start, and either may find the work done.
 */
function retireFacts(text) {
    var out = { stopped: 0, still: 0, stillPids: [], elsewhere: 0, unitOff: false, unitKept: false };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length && i < 256; i++) {
        var w = lines[i].split(" ")[0];
        if (w === "stopped") out.stopped += 1;
        else if (w === "still") {
            out.still += 1;
            var p = Number(lines[i].split(" ")[1]);
            if (p > 0 && p < 4194304 && out.stillPids.length < 8) out.stillPids.push(Math.floor(p));
        }
        else if (w === "elsewhere") out.elsewhere += 1;
        else if (w === "unit-stopped" || w === "unit-off") out.unitOff = true;
        else if (w === "unit-kept") out.unitKept = true;
    }
    return out;
}

// ---- 0.1.97's keys ------------------------------------------------------------
//
// Each is null from an agent that does not say (HopSense 0.1.96 and older
// lack them all), and what reads it is then not shown: a switch with no
// state to show, a strip with nothing to colour.

/** One of `live.settings`' switches: true, false, or null where the agent
 *  does not say (`tray_icon` is null off Linux, and every key is absent
 *  before 0.1.97). */
function settingSwitch(live, key) {
    var s = live && live.settings;
    if (!s || typeof s[key] !== "boolean") return null;
    return s[key];
}

/** The tray icon out of the bar in Nexthop's name (`modules defaults
 *  nexthop` did it, nobody chose): what the switch card says once. */
function trayHiddenByNexthop(live) {
    return settingSwitch(live, "tray_icon") === false
        && !!(live.settings && live.settings.tray_icon_by === "nexthop");
}

// The index's bands, from the top: the same edges as `live.band`.
var BANDS = ["excellent", "good", "okay", "fair", "poor"];

/** A query row's band: the agent's own word where it is one of the five,
 *  else from its index by the same edges (a band is open), else null (no
 *  index: withheld, or a minute from before 0.1.97). Never a zero. */
function rowBand(row) {
    if (!row || typeof row.index !== "number") return null;
    if (BANDS.indexOf(row.band) >= 0) return row.band;
    var i = row.index;
    return i >= 90 ? "excellent" : i >= 80 ? "good" : i >= 70 ? "okay" : i >= 50 ? "fair" : "poor";
}

/** Whether a `query` document carries the index at all: rows from 0.1.97
 *  have the key (null or a number); an older agent's have none, and the
 *  strips are then hidden rather than drawn as gaps. */
function hasIndex(doc) {
    if (!doc || !isList(doc.rows)) return false;
    for (var i = 0; i < doc.rows.length; i++)
        if (doc.rows[i] && Object.prototype.hasOwnProperty.call(doc.rows[i], "index")) return true;
    return false;
}

/** An hour scored on fewer than half of its measured minutes: drawn faint,
 *  since its band speaks for only part of it. */
function thinHour(row) {
    return !!row && typeof row.index_minutes === "number" && typeof row.minutes === "number"
        && row.minutes > 0 && row.index_minutes * 2 < row.minutes;
}

/** A `query` document as cells for a strip: one a row, `x0`/`x1` as
 *  fractions of the window, `band` (null: measured, no index), `thin`.
 *  A minute with no row is no cell: the strip's ground, not measured. */
function bandCells(doc) {
    if (!doc || !isList(doc.rows) || !(doc.to > doc.from)) return [];
    var span = doc.to - doc.from, step = doc.bucket_s || 60, out = [];
    for (var i = 0; i < doc.rows.length; i++) {
        var r = doc.rows[i];
        if (!r || typeof r.t !== "number") continue;
        var a = Math.max(doc.from, r.t), b = Math.min(doc.to, r.t + step);
        if (b <= a) continue;
        out.push({ x0: (a - doc.from) / span, x1: (b - doc.from) / span,
                   band: rowBand(r), thin: thinHour(r) });
    }
    return out;
}

/** What a pressed peak test waits for, in words (`modules.peak.waiting_for`,
 *  open: a value this does not know is shown as the agent wrote it). */
function waitWords(w) {
    var words = {
        "starting": "it is starting",
        "outage": "the outage to end",
        "sign-in": "this network's sign-in page",
        "paused": "measuring to be resumed",
        "check": "the speed check to finish",
        "no-network": "a network",
    };
    return words[w] || String(w || "");
}

/** A unix time as HH:MM on this computer's clock. */
function hhmm(ts) {
    var d = new Date(ts * 1000);
    return (d.getHours() < 10 ? "0" : "") + d.getHours() + ":"
        + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
}

// ---- installing Nexthop's engine, on a press -----------------------------------------
//
// bin/install-engine prints one word a line: the stage it is at, then its
// result, which its exit code repeats. The code is what is believed (a run
// cut off before its last word still ends in words); the stages are only
// progress. test/install_engine.js holds this table to the script's own.
var INSTALL_STAGES = ["downloading", "checking", "installing"];
var INSTALL_EXITS = {
    0: "done", 1: "failed", 2: "usage", 3: "up-to-date", 4: "no-curl",
    5: "no-network", 6: "checksum-mismatch", 7: "arch-not-supported",
    8: "disk-full", 9: "not-served", 10: "no-tool", 11: "unpinned", 12: "busy",
};

/** The stage a line of the script's output names, or "". */
function installStage(line) {
    var w = String(line || "").trim();
    return INSTALL_STAGES.indexOf(w) >= 0 ? w : "";
}

/** The outcome an exit code says; any code the script does not use is a
 *  run that did not finish. */
function installOutcome(code) {
    return Object.prototype.hasOwnProperty.call(INSTALL_EXITS, code)
        ? INSTALL_EXITS[code] : "failed";
}

/** After these, the pinned engine is current: start it, or start it again. */
function installFound(outcome) {
    return outcome === "done" || outcome === "up-to-date";
}

/** A stage, in the words beside the button. */
function installStageWords(stage) {
    var words = {
        "downloading": "Downloading…",
        "checking": "Checking…",
        "installing": "Installing…",
    };
    return words[stage] || "";
}

/** An outcome, in one sentence for the card. */
function installWords(outcome) {
    var words = {
        "done": "Installed. The engine is starting.",
        "up-to-date": "The engine is installed and up to date.",
        "no-network": "Could not reach hopsense.net. Check the connection, then try again.",
        "not-served": "hopsense.net did not send the engine. Try again later.",
        "checksum-mismatch": "The download did not match the engine this Nexthop pins, so it was deleted and nothing changed.",
        "arch-not-supported": "The engine is built for x86_64 and 64-bit ARM Linux, and this computer is neither.",
        "no-curl": "This computer has no curl, which the download needs.",
        "no-tool": "This computer lacks sha256sum or mktemp, which the install needs.",
        "disk-full": "Not enough free disk space: the engine needs about 32 MB.",
        "unpinned": "This Nexthop came out before its engine; update the plugin.",
        "busy": "An install is already running.",
    };
    return words[outcome] || "The install did not finish; nothing changed.";
}

/** `install-engine status`: what is pinned and what is installed, each a
 *  version and its build's digest, "" for none. */
function engineStatus(text) {
    var out = { pinned: "", installed: "", pinnedSha: "", installedSha: "" };
    var keys = { "pinned": "pinned", "installed": "installed",
                 "pinned-sha256": "pinnedSha", "installed-sha256": "installedSha" };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length && i < 8; i++) {
        var m = /^(pinned|installed|pinned-sha256|installed-sha256) ([0-9A-Za-z.+-]{1,64})$/.exec(lines[i].trim());
        if (!m || m[2] === "none") continue;
        if (/sha256$/.test(m[1]) && !/^[0-9a-f]{64}$/.test(m[2])) continue;
        out[keys[m[1]]] = m[2];
    }
    return out;
}

/** The installed engine is not the build this plugin pins, and not a newer
 *  version than it: an older version, or another build of the same one
 *  (the pin changed). Never a downgrade. */
function engineBehind(status) {
    if (!status || !status.pinned || !status.installed) return false;
    if (!versionAtLeast(status.installed, status.pinned)) return true;
    return versionAtLeast(status.pinned, status.installed)
        && !!status.pinnedSha && !!status.installedSha
        && status.pinnedSha !== status.installedSha;
}

// ---- the session's source ------------------------------------------------------------
//
// One source a session (Session.qml, sessionlogic.js): HopSense when its
// agent holds its own lock when the session starts, else Nexthop's own
// engine. Never changed on its own (not on a quit, stale data, an old
// version or an uninstall), only by a press: Use HopSense, Use Nexthop's
// engine. Every call names it (bin/agent's first argument).
var SOURCES = ["engine", "hopsense"];

/** A source by name, for a person. */
function sourceName(source) {
    if (source === "hopsense") return "HopSense";
    if (source === "engine") return "Nexthop's engine";
    return "";
}

/** bin/hopsense-running's answer: "held" (HopSense's agent holds its own
 *  lock), "free", or "unknown" (the lock's holder cannot be told apart). */
function lockAnswer(text) {
    var w = String(text || "").trim().split(/\s+/)[0];
    return w === "held" || w === "free" ? w : "unknown";
}

/** bin/engine-orphans's facts: which engines hold this user's engine lock,
 *  by how they were found: this shell's own (still closing), another
 *  session's, an orphan stopped, or one that would not stop. */
function orphanFacts(text) {
    var out = { owned: [], elsewhere: [], stopped: [], still: [] };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length && i < 64; i++) {
        var m = /^(owned|elsewhere|stopped|still) ([0-9]{1,7})$/.exec(lines[i].trim());
        if (m && out[m[1]].length < 8) out[m[1]].push(Number(m[2]));
    }
    return out;
}

// How the engine is run. `--with-parent` binds it to its parent's life (a
// pidfd on the parent, else a check every 2 s): when the shell that runs it
// ends, even killed outright, the engine stops by itself, and one whose
// parent is already gone exits 2 before taking its lock. The parent must be
// the shell itself: bin/agent `exec`s the engine, so no wrapper stays in
// between to outlive the shell (test/install_engine.js holds it).
// bin/engine-orphans stays, for an engine from before this flag.
var ENGINE_RUN_ARGS = ["run", "--headless", "--with-parent"];

// What `nexthop-engine run --headless` exits with, as Session reads it.
var ENGINE_EXIT_LOCKED = 3;   // another engine of this user holds its lock
var ENGINE_EXIT_YIELD = 4;    // HopSense's agent runs: the engine gave way

/** Why the engine's process ended, for its supervisor:
 *   "missing"  no engine installed (bin/agent's 127): wait for a press
 *   "waiting"  the lock is another engine's (a shell reload's overlap, or
 *              one an earlier shell left behind): try again soon
 *   "yielded"  HopSense is running: not again, offer the switch
 *   "failed"   anything else: again, with backoff, never for good */
function engineExit(code) {
    if (code === EXIT_NO_AGENT) return "missing";
    if (code === ENGINE_EXIT_LOCKED) return "waiting";
    if (code === ENGINE_EXIT_YIELD) return "yielded";
    return "failed";
}

/** How long to wait before starting the engine again, in ms, after the
 *  n-th exit in a row of that kind: a lock held a second is tried again
 *  in one, at most every 30 s; a crash in two, at most every minute. */
function engineBackoff(why, n) {
    var k = Math.max(0, Math.min(5, (n || 1) - 1));
    if (why === "waiting") return Math.min(30000, 1000 * Math.pow(2, k));
    return Math.min(60000, 2000 * Math.pow(2, k));
}

/** The header's state word and the bar's tooltip while there is no
 *  reading to show: {head, tip}, or null when there is one. */
function waitingWords(status, source, engineState) {
    if (source === "") return { head: "STARTING", tip: "Nexthop: starting" };
    if (source === "engine") {
        if (engineState === "old-running")
            return { head: "WAITING FOR THE OLD ENGINE", tip: "Nexthop: its old engine, nexthopd, has not stopped yet" };
        if (engineState === "elsewhere" && status !== "ok")
            return { head: "ENGINE RUNNING ELSEWHERE", tip: "Nexthop: its engine runs outside this session" };
        if (engineState === "blocked" && status !== "ok")
            return { head: "ENGINE BLOCKED", tip: "Nexthop: an engine left by an earlier session would not stop" };
        if (engineState === "yielded")
            return { head: "HOPSENSE IS MEASURING", tip: "Nexthop: HopSense is measuring; Nexthop's engine stepped aside" };
        if (status === "missing") return { head: "ENGINE NOT INSTALLED", tip: "Nexthop: its engine is not installed" };
        if (status === "update-agent") return { head: "UPDATE THE ENGINE", tip: "Nexthop: its engine needs an update" };
        if (status === "update-plugin") return { head: "UPDATE THE PLUGIN", tip: "Nexthop: this plugin needs an update" };
        if (status === "not-running") {
            if (engineState === "waiting" || engineState === "restarting" || engineState === "running")
                return { head: "ENGINE STARTING", tip: "Nexthop: its engine is starting" };
            return { head: "ENGINE NOT RUNNING", tip: "Nexthop: its engine is not running" };
        }
        if (status === "") return { head: "WAITING FOR THE ENGINE", tip: "Nexthop: waiting for its engine" };
        return null;
    }
    if (status === "missing") return { head: "HOPSENSE NOT INSTALLED", tip: "Nexthop: HopSense is not installed" };
    if (status === "update-agent") return { head: "UPDATE HOPSENSE", tip: "Nexthop: HopSense needs an update" };
    if (status === "update-plugin") return { head: "UPDATE THE PLUGIN", tip: "Nexthop: this plugin needs an update" };
    if (status === "not-running") return { head: "HOPSENSE NOT RUNNING", tip: "Nexthop: HopSense is not running" };
    if (status === "") return { head: "WAITING FOR HOPSENSE", tip: "Nexthop: waiting for HopSense" };
    return null;
}

/** A path as one word a shell reads back unchanged: as it is when it holds
 *  nothing a shell treats specially, else in single quotes. */
function shellWord(p) {
    var s = String(p || "");
    if (/^[A-Za-z0-9_\/.,:+@%=-]+$/.test(s)) return s;
    return "'" + s.replace(/'/g, "'\\''") + "'";
}

/** A report read for Copy report may go to the clipboard: it came back
 *  whole (exit 0, some text) and under the source still read, the reset
 *  number it was asked under. */
function reportCopyable(code, text, askedGen, nowGen) {
    return code === 0 && typeof text === "string" && text.length > 0 && askedGen === nowGen;
}

/** Nexthop 0.2's own settings, as writes for the engine: the
 *  `settings set` pairs to make, [] when there is nothing to carry, null
 *  when the source is not the engine (HopSense's settings are its own and
 *  are never written over). Only where the engine has no value of its own
 *  (null), and only what 0.2 asked of a person in so many words: the plan's
 *  speeds, and the check's interval while 0.2's checks were on. Never
 *  `metered_checks`: 0.2's "go easy on hotspots" off, or its speed check
 *  off, is no consent to checks on a metered link. */
function carryOver(old, agent, source) {
    if (source !== "engine" || !agent || typeof agent !== "object") return null;
    var o = old || {};
    var out = [];
    var down = Number(o.planDownMbps || 0), up = Number(o.planUpMbps || 0);
    var every = Number(o.contentSpeedIntervalMin || 60);
    if (isFinite(down) && down > 0 && agent.plan_down_mbps === null) out.push(["plan_down_mbps", down]);
    if (isFinite(up) && up > 0 && agent.plan_up_mbps === null) out.push(["plan_up_mbps", up]);
    if (o.contentSpeed !== false && isFinite(every) && every > 60 && agent.check_interval_min === null)
        out.push(["check_interval_min", every]);
    return out;
}
