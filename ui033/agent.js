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

// The release this folder of QML and JavaScript is from (ui033/). The shell
// reuses a component it has compiled at the same URL, so a release that
// changes the UI moves it to a folder of its own; the session and the panel
// each name this once in the shell's log when they start, so which code runs
// is read there rather than guessed.
var UI_RELEASE = "0.3.3";
function uiTag() { return "ui " + UI_RELEASE; }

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
 * nothing (it was stopped, or the agent was updated under it). "damaged"
 * is bin/agent's 65 for the engine: its file is not the build its folder
 * names, so nothing ran, and nothing is to be tried until it is installed
 * again.
 */
function exitStatus(code, source) {
    if (code === EXIT_NO_AGENT) return "missing";
    if (code === 65 && source === "engine") return "damaged";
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

/** The state the bar and the header show: while the index is still
 *  "measuring…" (BarWidget's measuring), the one state the index alone
 *  makes, "degraded" (an index under 70), is not shown, since that index
 *  rests on a window still filling; every real fault the agent states is. */
function shownState(state, measuring) {
    return measuring === true && state === "degraded" ? "online" : state;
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
 *   old-lock free | old-lock held <pid> | old-lock unknown
 *                    0.2's own lock (nexthopd.lock in its state folder, one
 *                    a user, whichever checkout runs it): free, held by that
 *                    pid, or held by something the kernel's table cannot name
 * Facts about now, not about who acted: the shell's service and the bar
 * both run the script at start, and either may find the work done. With no
 * `old-lock` line (a helper that could not say), the lock is "unknown".
 */
function retireFacts(text) {
    var out = { stopped: 0, still: 0, stillPids: [], elsewhere: 0, elsewherePids: [], unitOff: false, unitKept: false,
                oldLock: "unknown", oldLockPid: 0 };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length && i < 256; i++) {
        var w = lines[i].split(" ")[0];
        if (w === "stopped") out.stopped += 1;
        else if (w === "still") {
            out.still += 1;
            var p = Number(lines[i].split(" ")[1]);
            if (p > 0 && p < 4194304 && out.stillPids.length < 8) out.stillPids.push(Math.floor(p));
        }
        else if (w === "elsewhere") {
            out.elsewhere += 1;
            var q = Number(lines[i].split(" ")[1]);
            if (q > 0 && q < 4194304 && out.elsewherePids.length < 8) out.elsewherePids.push(Math.floor(q));
        }
        else if (w === "old-lock") {
            var m = /^old-lock (free|unknown|held ([0-9]{1,7}))$/.exec(lines[i].trim());
            out.oldLock = m ? (m[2] ? "held" : m[1]) : "unknown";
            out.oldLockPid = m && m[2] ? Number(m[2]) : 0;
        }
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
        "settling": "the Wi-Fi to settle",
        "outage": "the outage to end",
        "sign-in": "this network's sign-in page",
        "paused": "measuring to be resumed",
        "check": "the speed check to finish",
        "no-network": "a network",
    };
    return words[w] || String(w || "");
}

// ---- the speed check, asked for on a press -----------------------------------------
//
// The ordinary check that feeds Speed, asked for through the agent's own
// command: its MCP server on stdin and stdout (`mcp`, the `run_speed_check`
// tool), the one way either source takes a request for a check from another
// program. The agent leaves its own panel's request for itself and runs the
// check when it can; the shell writes no file of the agent's. A client of
// three lines: initialize, the initialized notification, the call; the
// server answers the call once the check has ended or 45 s have passed, and
// ends at the end of its input.
var SPEED_ASK_ID = 2;
function speedAskLines(release) {
    return [
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
                         params: { protocolVersion: "2025-06-18", capabilities: {},
                                   clientInfo: { name: "nexthop", version: String(release || "") } } }),
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        JSON.stringify({ jsonrpc: "2.0", id: SPEED_ASK_ID, method: "tools/call",
                         params: { name: "run_speed_check", arguments: {} } })
    ].join("\n") + "\n";
}

// What the client may read before it is not believed: the answers are a few
// hundred bytes, and the server caps its own at a few thousand characters.
var MAX_SPEED_ANSWER = 65536;
var SPEED_RESULTS = ["measured", "failed", "not-run", "running", "waiting", "not-taken", "recent"];

/** The call's answer from what the client read: { result, said }, result
 *  one of SPEED_RESULTS or "error" (a protocol error or the tool's own
 *  failure), said the agent's sentence or ""; null when nothing answered
 *  the call (the client cut off, a line too long, junk). */
function speedAnswer(text) {
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_SPEED_ANSWER) return null;
    var lines = text.split("\n");
    for (var i = 0; i < lines.length; i++) {
        var m;
        try { m = JSON.parse(lines[i]); } catch (e) { continue; }
        if (!m || typeof m !== "object" || m.id !== SPEED_ASK_ID) continue;
        if (m.error || !m.result || typeof m.result !== "object") return { result: "error", said: "" };
        var c = isList(m.result.content) ? m.result.content[0] : null;
        var t = c && c.type === "text" && typeof c.text === "string" ? c.text : "";
        if (m.result.isError === true) return { result: "error", said: "" };
        var o;
        try { o = JSON.parse(t); } catch (e) { return { result: "error", said: "" }; }
        if (!o || typeof o !== "object") return { result: "error", said: "" };
        var r = SPEED_RESULTS.indexOf(o.result) >= 0 ? o.result : "error";
        var said = typeof o.said === "string" ? o.said : "";
        var ok = o.check && typeof o.check === "object" && typeof o.check.ok === "boolean" ? o.check.ok : null;
        // The request's own time, to the second (RunOut's asked_at, ISO
        // 8601 with this computer's offset): what identifies it later in
        // live.speed's `asked` and `outcome.asked`.
        var at = typeof o.asked_at === "string" ? Date.parse(o.asked_at) : NaN;
        return { result: r, said: said.length > 400 ? "" : said, checkOk: ok,
                 askedAt: isFinite(at) ? Math.floor(at / 1000) : null };
    }
    return null;
}

/** What the panel says after a press, from its answer: the agent's own
 *  sentence where it is written for a person (a check measured, failed, not
 *  run, or one that had just run), the panel's where the agent's points an
 *  assistant at its other tools; "" while the check is still under way,
 *  which live.speed shows by itself. */
function speedWords(a) {
    if (!a) return "The speed check could not be asked for.";
    var own = a.said && a.said.indexOf("`") < 0 ? a.said : "";
    switch (a.result) {
    case "measured": return own || "Checked.";
    // A check from the last two minutes, given instead of a new one: from
    // any network this computer was on, so never its figures under this
    // connection's name, and a failure stays one.
    case "recent":
        return a.checkOk === false || (a.checkOk !== true && /fail/i.test(a.said || ""))
            ? "No new check: a recent check on this computer was reused, and it failed. It may be from another connection."
            : "No new check: a recent check on this computer was reused; it may be from another connection.";
    case "failed": return own || "The speed check failed.";
    case "not-run": return own || "The speed check did not run.";
    case "running":
    case "waiting": return "";
    case "not-taken": return "The request was not taken; it lapses by itself.";
    default: return "The speed check could not be asked for.";
    }
}

/** What a check under way is doing, from live.speed, or "": the button's
 *  words while it runs or waits. */
function speedProgress(sp) {
    if (!sp || typeof sp !== "object") return "";
    if (sp.running === true) {
        var ph = { "starting": "Starting", "download": "Download", "upload": "Upload", "finishing": "Finishing" };
        return ph[sp.phase] ? ph[sp.phase] + "\u2026" : "Checking\u2026";
    }
    if (sp.asked) return "Waiting\u2026";
    return "";
}

/** The check's most, from the agent's own setting: "up to 44 MB", or "". */
function speedCost(live) {
    var n = live && live.settings ? live.settings.check_max_bytes : null;
    if (typeof n !== "number" || !isFinite(n) || n <= 0) return "";
    return "up to " + Math.max(1, Math.round(n / 1e6)) + " MB";
}

// ---- when a press may run at once ------------------------------------------------
//
// A press runs a check at once only when nothing about it is uncertain:
// the reading is fresh, its settings say checks on metered links are off,
// it is not a hotspot, no change of that setting is on its way from this
// panel (a `settings set metered_checks` is queued or written but not yet
// in the reading: the agent takes a press, then reloads its settings, then
// checks, so a press in that gap would spend metered data on one click),
// and the saved choice itself, asked of the agent (`settings get
// metered_checks`), says off: another bar's panel, HopSense's own window or
// a terminal may have changed it. Anything else asks first: the first press
// arms (SPEED_ARM_MS), the second, on the panel, runs it. Whether the press
// may run at once is asked again just before the call is written.
//
// One panel's state, `s`: { phase: "" | "verifying" | "asking", gen (the
// source's reset number the press was made under), confirmed (the press
// was the second, armed one), armedAt (ms, 0 when not armed), fromBar,
// abandoned (the source changed, or the call was stopped: its process still
// holds the slot until it has exited, and nothing it answers is said) }.
var SPEED_ARM_MS = 8000;

function speedState() {
    return { phase: "", gen: -1, confirmed: false, armedAt: 0, fromBar: false, abandoned: false };
}

/** Nothing extra to pay, by this panel's own reading: fresh, off a hotspot,
 *  metered checks off and no change of them on the way. Absent or unknown
 *  is not off. */
function speedFree(live, stale, pending) {
    if (stale === true || pending === true) return false;
    if (!live || !live.settings || typeof live.settings.metered_checks !== "boolean") return false;
    return !tethered(live) && live.settings.metered_checks === false;
}

function speedArmed(s, now) {
    return !!s && s.armedAt > 0 && now - s.armedAt < SPEED_ARM_MS;
}

/** A press: "none", "show" (open the Overview, where the reason is said),
 *  "arm" or "arm-show" (ask first), "verify" (ask the agent for the saved
 *  choice) or "ask" (start the call). `p`: { fromBar, now, ready, care
 *  (a hotspot with checks off: no check at all), busy (a check or a peak
 *  test the agent is running or holding), free, gen }. */
function speedPress(s, p) {
    if (!p.ready || p.care) return p.fromBar ? "show" : "none";
    if (p.busy || s.phase !== "") return "none";
    // The second press, on the panel, of an armed check: the person's.
    if (!p.fromBar && speedArmed(s, p.now)) {
        s.armedAt = 0;
        s.phase = "asking"; s.gen = p.gen; s.confirmed = true; s.abandoned = false; s.fromBar = false;
        return "ask";
    }
    if (!p.free) {
        s.armedAt = p.now;
        return p.fromBar ? "arm-show" : "arm";
    }
    s.armedAt = 0;
    s.phase = "verifying"; s.gen = p.gen; s.confirmed = false; s.abandoned = false; s.fromBar = !!p.fromBar;
    return "verify";
}

/** The saved choice came back (`settings get metered_checks`). `q`: { code,
 *  text, gen (the process's own), nowGen, free, now }. "ask" only on a
 *  plain "metered_checks off" from this source while the reading is still
 *  free; "none" for an answer nobody waits for; else the press asks first. */
function speedVerified(s, q) {
    if (s.phase !== "verifying" || q.gen !== s.gen) return "none";
    s.phase = "";
    if (s.abandoned || q.nowGen !== s.gen) { s.abandoned = false; return "none"; }
    var off = q.code === 0 && /^metered_checks off\n?$/.test(String(q.text || ""));
    if (off && q.free) {
        s.phase = "asking"; s.confirmed = false;
        return "ask";
    }
    s.armedAt = q.now;
    return s.fromBar ? "arm-show" : "arm";
}

/** The client has started, and the call is about to be written. `w`: {
 *  nowGen, free, now }. "write"; "stop" (another source by now); or
 *  "stop-arm" (a one-click press that is no longer free: stopped before a
 *  byte of the call, and asked first instead). */
function speedWrite(s, w) {
    if (s.phase !== "asking" || s.abandoned || w.nowGen !== s.gen) { s.abandoned = true; return "stop"; }
    if (!s.confirmed && !w.free) {
        s.abandoned = true;
        s.armedAt = w.now;
        return "stop-arm";
    }
    return "write";
}

/** The client has ended: exited, or never started. Frees the slot; true
 *  when its answer is this press's to say. */
function speedEnded(s, gen) {
    if (s.phase !== "asking" || gen !== s.gen) return false;
    var said = !s.abandoned;
    s.phase = ""; s.abandoned = false;
    return said;
}

/** Another source: nothing armed or asked survives it. A process still
 *  running keeps the slot until it has exited. */
function speedReset(s) {
    s.armedAt = 0;
    if (s.phase !== "") s.abandoned = true;
}

/** What the switch-over note says came along, from the carry's writes
 *  once all of them succeeded: the halves of the plan actually written
 *  ("plan carried over", "upload plan carried over"), "" when none was. A
 *  half the engine already had, whatever its value, was kept and is not
 *  claimed. */
function planCarriedWords(writes) {
    var w = isList(writes) ? writes : [];
    var down = false, up = false;
    for (var i = 0; i < w.length; i++) {
        if (w[i] && w[i][0] === "plan_down_mbps") down = true;
        if (w[i] && w[i][0] === "plan_up_mbps") up = true;
    }
    if (down && up) return "plan carried over";
    if (up) return "upload plan carried over";
    if (down) return "download plan carried over";
    return "";
}

/** The modules this plugin turned on in its name, said once: "4 extra
 *  measurements on", and that the peak test among them runs only when
 *  pressed (on is not run); "" when none of them is on. Counted from the
 *  document, never a sentence of the agent's ("as in Nexthop" meant nothing
 *  on a first install). Only Nexthop's own: a module the person or a
 *  service turned on is theirs to speak for. */
function modulesLine(d) {
    var list = d && isList(d.modules) ? d.modules : [];
    var n = 0, peak = false;
    for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (!m || m.by !== "nexthop" || m.state !== "on") continue;
        n += 1;
        if (m.name === "peak") peak = true;
    }
    if (n === 0) return "";
    return n + (n === 1 ? " extra measurement on" : " extra measurements on")
        + (peak ? " · the peak test only when you press" : "");
}

// ---- 0.3.2: plain figures and words ------------------------------------------------

/** The Wi-Fi driver's count of failed sends since this connection began
 *  (the station's `tx_failed`): sends the driver gave up on after its
 *  retries, with no acknowledgement. A count, never a share: the kernel
 *  counts failures per MPDU and frames sent per MSDU and MMPDU, so the one
 *  is no part of the other, and a missing acknowledgement does not prove
 *  the data was lost. "--" with no counter, which is not zero. */
function failedSends(st) {
    if (!st || typeof st.tx_failed !== "number" || !isFinite(st.tx_failed) || st.tx_failed < 0) return "--";
    return String(Math.round(st.tx_failed));
}

// The agent's own sentences for a time it was not measuring (an `away`
// event: HopSense's core/src/away.rs). A stop or a restart of the agent
// shorter than a minute, as every shell restart is, is no news: it folds
// into nothing. A longer one, a sleep or a shutdown, is said in a person's
// words.
var AWAY_STOPPED = "the agent was being stopped";
var AWAY_NOT_RUNNING = "the agent was not running";
var AWAY_SLEEP = "the machine was going to sleep";
var AWAY_SHUTDOWN = "the machine was shutting down";
var AWAY_FOLD_S = 60;

/** An event this list leaves out: the agent's own short absence. Only one
 *  whose end is known and under a minute; never one still open or whose
 *  end nobody saw. */
function awayFolds(e) {
    if (!e || e.kind !== "away" || e.open === true || e.end_unseen === true) return false;
    if (e.detail !== AWAY_STOPPED && e.detail !== AWAY_NOT_RUNNING) return false;
    if (typeof e.ts !== "number" || typeof e.ended_ts !== "number") return false;
    return e.ended_ts - e.ts < AWAY_FOLD_S;
}

/** An `away` event's row, in a person's words, naming what measures
 *  (`who`, agent.js sourceName); "" for any other event. */
function awayWords(e, who) {
    if (!e || e.kind !== "away") return "";
    var name = who || "the agent";
    if (e.detail === AWAY_STOPPED) return "Not measuring: " + name + " was stopped";
    if (e.detail === AWAY_NOT_RUNNING) return "Not measuring: " + name + " was not running";
    if (e.detail === AWAY_SLEEP) return "Not measuring: the computer was asleep";
    if (e.detail === AWAY_SHUTDOWN) return "Not measuring: the computer was off";
    return "";
}

/** The agent has scored a minute lately: a row of `query --window 1h
 *  --resolution minute` with `index_minutes` of 1 or more (the index the
 *  agent stored as that minute closed). It is a sign about a first start,
 *  not proof of what the live index rests on: with no scored minute in the
 *  hour (a first install, or the agent back after more than an hour away)
 *  the bar and the header say "measuring…" until one appears, or the looks
 *  give up (SCORED_LOOKS), whichever comes first.
 *  true too for an agent that keeps no index per minute (before 0.1.97:
 *  hasIndex), which cannot say, so nothing is held back there. */
function scoredMinute(doc) {
    if (!doc || !isList(doc.rows) || doc.rows.length === 0) return false;
    if (!hasIndex(doc)) return true;
    for (var j = 0; j < doc.rows.length; j++) {
        var r = doc.rows[j];
        if (r && typeof r.index_minutes === "number" && r.index_minutes >= 1 && typeof r.index === "number") return true;
    }
    return false;
}
var SCORED_LOOK_MS = 15000;
var SCORED_LOOKS = 10;

// The looks at the history, one panel's state: { known (a scored minute
// found, or given up: the index is shown), looks (made under this
// source), running (a look's process is still alive, maybe of an older
// source), runGen, want (an index is waiting to be shown) }.
function scoredState() {
    return { known: false, looks: 0, running: false, runGen: -1, want: false };
}
/** An index is there to show, under source `gen`: "look" (start one),
 *  "none" (shown already, or a look still running: its end looks again
 *  if this source still waits). */
function scoredAsk(s, gen) {
    if (s.known) return "none";
    s.want = true;
    if (s.running) return "none";
    s.looks += 1; s.running = true; s.runGen = gen;
    return "look";
}
/** A look ended. `q`: { gen (the look's), nowGen, code (-1: its process
 *  never started), doc (parsed, or null) }. "show" (the index
 *  is shown from now on), "retry" (again in SCORED_LOOK_MS), "look" (it
 *  was an older source's: look now for this one) or "none". */
function scoredEnded(s, q) {
    s.running = false;
    if (q.gen !== q.nowGen) return s.want && !s.known ? "look" : "none";
    if (s.known) return "none";
    // A process that never started comes here with code -1 and no doc.
    if (q.code !== 0 || !q.doc || scoredMinute(q.doc) || s.looks >= SCORED_LOOKS) {
        s.known = true;
        return "show";
    }
    return "retry";
}
/** A new source: nothing known; a look still running keeps its slot. */
function scoredReset(s) {
    s.known = false; s.looks = 0; s.want = false;
}

/** What live.speed says of the bar's request once the call's answer said
 *  it still waited or ran: by its own time, the answer's `asked_at` to the
 *  second (`askedAt`), never by whatever check comes next. "pending"
 *  (still asked), "ok" or "failed" (its own outcome), "replaced" (another
 *  request in its place: an agent restarted and asked by someone else) or
 *  "missing" (neither: lost, as across a restart). */
function barAskSeen(askedAt, speed) {
    if (typeof askedAt !== "number" || !isFinite(askedAt)) return "missing";
    var same = function (t) { return typeof t === "number" && Math.floor(t) === askedAt; };
    if (speed && same(speed.asked)) return "pending";
    var o = speed ? speed.outcome : null;
    if (o && same(o.asked)) return o.result === "ok" ? "ok" : "failed";
    if (speed && typeof speed.asked === "number") return "replaced";
    return "missing";
}

/** The mark the bar shows for a speed check its middle click started (no
 *  panel opens for it): "running", "done", "reused", "failed" or "". `ask`:
 *  { on (a check of the bar's was asked), answer (the call's result once it
 *  ended, agent.js speedAnswer's, else ""), checkOk (the reused check's
 *  ok), askedAt (the request's time, from the answer) }; `speed`:
 *  live.speed. An answer that came while the check still waited or ran is
 *  settled only by that request's own outcome (barAskSeen); replaced, it is
 *  no longer known and shows nothing (Panel also clears one missing for
 *  BAR_LOST_MS). Never asked again. */
function barMarkOf(ask, speed) {
    if (!ask || !ask.on) return "";
    var a = String(ask.answer || "");
    if (a === "") return "running";
    if (a === "measured") return "done";
    if (a === "recent") return ask.checkOk === false ? "failed" : "reused";
    if (a === "running" || a === "waiting") {
        var seen = barAskSeen(ask.askedAt, speed);
        if (seen === "ok") return "done";
        if (seen === "failed") return "failed";
        if (seen === "replaced") return "";
        return "running";
    }
    return "failed";
}
var BAR_MARK_MS = 10000;
var BAR_LOST_MS = 15000;

/** A check's figure for its bar: Mbps, whole above 10, one decimal below;
 *  "" with none. */
function mbpsFigure(v) {
    if (typeof v !== "number" || !isFinite(v) || v < 0) return "";
    return v >= 10 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toString();
}

/** A unix time as HH:MM on this computer's clock. */
function hhmm(ts) {
    var d = new Date(ts * 1000);
    return (d.getHours() < 10 ? "0" : "") + d.getHours() + ":"
        + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes();
}

// ---- installing Nexthop's engine, on a press -----------------------------------------
//
// The Service runs bin/install-engine as `spawn auto|press`: its exit code
// is the outcome (a run cut off before its end is a failure), and its
// stage is read from `install-engine progress` (progressFacts), since the
// install writes nothing to the shell. test/install_engine.js holds this
// table to the script's own.
var INSTALL_STAGES = ["downloading", "checking", "installing"];
var INSTALL_EXITS = {
    0: "done", 1: "failed", 2: "usage", 3: "up-to-date", 4: "no-curl",
    5: "no-network", 6: "checksum-mismatch", 7: "arch-not-supported",
    8: "disk-full", 9: "not-served", 10: "no-tool", 11: "unpinned", 12: "busy",
    13: "offline", 14: "repair", 15: "kept", 16: "tried", 17: "removed",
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

/** `install-engine progress [<pid>]`: { running: true, false or null when
 *  not said; stage: a stage or ""; last: { code, word } of the last run
 *  that fetched or changed something, or null (a word that is not its
 *  code's own is not believed); current: whether current names an
 *  executable file, true, false or null when not said; engine: "current",
 *  "other", "unknown" or "" when not asked }. */
function progressFacts(text) {
    var out = { running: null, stage: "", last: null, current: null, engine: "" };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
        var w = lines[i].trim().split(/\s+/);
        if (w[0] === "running" && (w[1] === "yes" || w[1] === "no")) out.running = w[1] === "yes";
        else if (w[0] === "stage" && INSTALL_STAGES.indexOf(w[1]) >= 0) out.stage = w[1];
        else if (w[0] === "last" && /^\d+$/.test(w[1] || "") && w[2] && INSTALL_EXITS[Number(w[1])] === w[2])
            out.last = { code: Number(w[1]), word: w[2] };
        else if (w[0] === "current" && (w[1] === "yes" || w[1] === "no")) out.current = w[1] === "yes";
        else if (w[0] === "engine" && ["current", "other", "unknown"].indexOf(w[1]) >= 0) out.engine = w[1];
    }
    return out;
}

/** After these, the pinned engine is current: start it, or start it again. */
function installFound(outcome) {
    return outcome === "done" || outcome === "up-to-date";
}

/** A stage, in the words beside the button. */
function installStageWords(stage) {
    var words = {
        "downloading": "Downloading Nexthop's engine \u00b7 about 10 MB",
        "checking": "Checking the download",
        "installing": "Installing",
    };
    return words[stage] || "";
}

/** An outcome, in one sentence for the card. */
function installWords(outcome) {
    var words = {
        "done": "Waiting for first reading",
        "up-to-date": "The engine is installed and up to date.",
        "no-network": "Could not reach hopsense.net. Check the connection, then try again.",
        "not-served": "hopsense.net did not send the engine. Try again later.",
        "checksum-mismatch": "The download did not match the engine this Nexthop pins, so it was deleted and nothing changed.",
        "arch-not-supported": "The engine is built for x86_64 and 64-bit ARM Linux, and this computer is neither.",
        "no-curl": "This computer has no curl, which the download needs.",
        "no-tool": "This computer lacks sha256sum, mktemp or flock, which the install needs.",
        "disk-full": "Not enough free disk space: the engine needs about 32 MB.",
        "unpinned": "This Nexthop came out before its engine; update the plugin.",
        "busy": "An install is already running.",
        "offline": "Waiting for a network to download the engine.",
        "repair": "The installed engine is not whole. Install it again: the same checked download.",
        "kept": "The installed engine is kept as it is.",
        "tried": "The engine was already tried once by itself. Press to try again.",
        "removed": "Nexthop or its engine folder was removed during the download, so nothing was put in place.",
        "hopsense": "HopSense was running when the download was due, so nothing was downloaded.",
        "unknown": "Could not tell whether HopSense runs, so nothing was downloaded.",
    };
    return words[outcome] || "The install did not finish; nothing changed.";
}

// ---- installing the engine by itself -------------------------------------------------
//
// Since 0.3.3 enabling Nexthop is the consent to its engine, as a binary in
// the clone would be: the Service runs `install-engine auto` once each
// session it reads the engine, with Nexthop 0.2 confirmed retired and
// HopSense's lock found free as the session starts. The script decides
// under its lock (pristine: install; an intact older build: update; the
// pin current: up to date; anything else: the press's), downloads nothing
// with no network, and at most once a pinned build, ever (its claim). The
// Service only waits and looks again: after "offline", AUTO_OFFLINE_MS (a
// look, no download), and after "busy" (another install, perhaps one begun
// before a reload), by watching it to its end (sessionlogic.js), at most
// AUTO_BUSY_ROUNDS times; everything else is said on the card with the
// press.
var AUTO_OFFLINE_MS = [60000, 300000, 1800000];
var AUTO_BUSY_ROUNDS = 3;

/** After an automatic run's `outcome`, the `tries` of that kind so far
 *  (this one counted): { again: ms or -1, state }, state one of "done"
 *  (the pinned build current: started, or started again), "current" (up
 *  to date or kept: started only if nothing runs it), "held" (offline:
 *  looked at again), "waiting" (busy: the other install watched to its
 *  end) or "stopped" (the press's). */
function autoNext(outcome, tries) {
    var n = Math.max(1, tries || 1);
    if (outcome === "done") return { again: -1, state: "done" };
    if (outcome === "up-to-date" || outcome === "kept") return { again: -1, state: "current" };
    if (outcome === "offline") {
        var k = Math.min(n, AUTO_OFFLINE_MS.length) - 1;
        return { again: AUTO_OFFLINE_MS[k], state: "held" };
    }
    if (outcome === "busy" && n <= AUTO_BUSY_ROUNDS) return { again: -1, state: "waiting" };
    return { again: -1, state: "stopped" };
}

/** The card's line about the Service's own install: "" when there is
 *  nothing to say. `a`: { state, outcome, again (ms) }. */
function autoWords(a) {
    if (!a || !a.state) return "";
    if (a.state === "held") {
        var min = typeof a.again === "number" && a.again > 0 ? Math.round(a.again / 60000) : 0;
        return installWords("offline") + (min > 0 ? " Looks again in " + min + (min === 1 ? " minute." : " minutes.") : "");
    }
    if (a.state === "waiting") return "Another Nexthop is installing the engine.";
    if (a.state === "stopped") return a.outcome ? installWords(a.outcome) : "";
    return "";
}

/** What the receipt may say of the engine installed (engineStatus):
 *  "pinned" (the build this Nexthop pins, by its digest), "kept" (another
 *  build, there before, kept as it is), or "" when not known. */
function receiptOrigin(v) {
    if (!v || !v.installed || !v.installedSha) return "";
    return v.pinnedSha && v.installedSha === v.pinnedSha ? "pinned" : "kept";
}

/** `install-engine status`: what is pinned and what is installed, each a
 *  version and its build's digest, "" for none, and whether the installed
 *  file's bytes are the build its folder names (`installedIntact`: "yes",
 *  "no", "" when not said). */
function engineStatus(text) {
    var out = { pinned: "", installed: "", pinnedSha: "", installedSha: "", installedIntact: "" };
    var keys = { "pinned": "pinned", "installed": "installed",
                 "pinned-sha256": "pinnedSha", "installed-sha256": "installedSha",
                 "installed-intact": "installedIntact" };
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length && i < 8; i++) {
        var m = /^(pinned|installed|pinned-sha256|installed-sha256|installed-intact) ([0-9A-Za-z.+-]{1,64})$/.exec(lines[i].trim());
        if (!m || m[2] === "none") continue;
        if (/sha256$/.test(m[1]) && !/^[0-9a-f]{64}$/.test(m[2])) continue;
        if (m[1] === "installed-intact" && m[2] !== "yes" && m[2] !== "no") continue;
        out[keys[m[1]]] = m[2];
    }
    return out;
}

/** The installed engine's bytes are not the build its folder is named by:
 *  it is not run (bin/agent exits 65), and the press installs it again. */
function engineDamaged(status) {
    return !!status && !!status.installed && status.installedIntact === "no";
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

// How the engine is run: `nexthop-engine run --headless --with-parent
// --parent-pid <the shell's pid>`. `--with-parent` binds it to its parent's
// life (a pidfd on the parent, else a check every 2 s): when the shell that
// runs it ends, even killed outright, the engine stops by itself.
// `--parent-pid` names that parent (`Quickshell.processId`) rather than
// leaving the engine to take whoever its parent is when it looks: a shell
// killed before then hands it to a subreaper, which it would watch instead.
// The engine compares, before its lock and before it writes anything, and
// exits 5 on a mismatch. The parent must be the shell itself: bin/agent
// `exec`s the engine, so no wrapper stays in between (test/install_engine.js
// holds it). bin/engine-orphans stays, for an engine from before the flag.
var ENGINE_RUN_ARGS = ["run", "--headless", "--with-parent"];

/** The arguments the engine is run with, under the shell whose pid is
 *  `pid`. Anything but a pid gives 0, which no parent is: the engine then
 *  exits 5 (or, too old to know the flag, names it), and is not retried. */
function engineRunArgs(pid) {
    var p = Number(pid);
    var named = isFinite(p) && Math.floor(p) === p && p > 0 && p < 4194304 ? String(p) : "0";
    return ENGINE_RUN_ARGS.concat(["--parent-pid", named]);
}

// What `nexthop-engine run --headless` exits with, as Session reads it.
var ENGINE_EXIT_LOCKED = 3;   // another engine of this user holds its lock
var ENGINE_EXIT_YIELD = 4;    // HopSense's agent runs: the engine gave way
var ENGINE_EXIT_PARENT = 5;   // its parent is not the pid it was given
var ENGINE_EXIT_USAGE = 2;    // clap's usage error: an argument it does not take
var EXIT_DAMAGED = 65;        // bin/agent: the engine's bytes fail their own digest

/** One line of the engine's stderr names an argument of ENGINE_RUN_ARGS's
 *  as one it does not take (clap: "error: unexpected argument
 *  '--parent-pid' found"): an engine older than this plugin. */
function flagRejected(line) {
    return /^error: .*'--(with-parent|parent-pid|headless)\b/.test(String(line || "").trim());
}

/** Why the engine's process ended, for its supervisor:
 *   "missing"      no engine installed (bin/agent's 127): wait for a press
 *   "waiting"      the lock is another engine's (a shell reload's overlap, or
 *                  one an earlier shell left behind): try again soon
 *   "yielded"      HopSense is running: not again, offer the switch
 *   "parent-gone"  the engine found another parent than this shell: not
 *                  again (this shell, still supervising, cannot be gone)
 *   "incompatible" an engine too old for the arguments it is run with
 *                  (`rejected`: its stderr named one): not again, Update
 *   "damaged"      its bytes fail the digest its folder is named by: not
 *                  run, not again, Install again
 *   "failed"       anything else: again, with backoff, never for good */
function engineExit(code, rejected) {
    if (code === EXIT_NO_AGENT) return "missing";
    if (code === ENGINE_EXIT_LOCKED) return "waiting";
    if (code === ENGINE_EXIT_YIELD) return "yielded";
    if (code === ENGINE_EXIT_PARENT) return "parent-gone";
    if (code === EXIT_DAMAGED) return "damaged";
    if (code === ENGINE_EXIT_USAGE && rejected === true) return "incompatible";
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
 *  reading to show: {head, tip, mark}, or null when there is one. `mark`
 *  is what the bar shows beside its gauge when a step of the person's is
 *  what is missing: "Set up" before the engine is installed, "!" where it
 *  must be installed again or updated, or HopSense is gone; "" while it
 *  only waits. Each such tip names the step. */
function waitingWords(status, source, engineState, autoState) {
    if (source === "") return { head: "STARTING", tip: "Nexthop: starting" };
    if (source === "engine") {
        // The session installing the engine by itself: no step of the
        // person's, so no mark.
        if ((autoState === "installing" || autoState === "waiting") && status !== "ok")
            return { head: "INSTALLING THE ENGINE", tip: "Nexthop: installing its engine (about 10 MB)" };
        if (engineState === "old-running")
            return { head: "WAITING FOR THE OLD ENGINE", tip: "Nexthop: its old engine, nexthopd, has not stopped yet" };
        if (engineState === "elsewhere" && status !== "ok")
            return { head: "ENGINE RUNNING ELSEWHERE", tip: "Nexthop: its engine runs outside this session" };
        if (engineState === "blocked" && status !== "ok")
            return { head: "ENGINE BLOCKED", tip: "Nexthop: an engine left by an earlier session would not stop" };
        if (engineState === "yielded")
            return { head: "HOPSENSE IS MEASURING", tip: "Nexthop: HopSense is measuring; Nexthop's engine stepped aside" };
        if (engineState === "incompatible")
            return { head: "UPDATE THE ENGINE", tip: "Nexthop: its engine is older than this plugin · click to update it", mark: "!" };
        if (engineState === "damaged" || status === "damaged")
            return { head: "INSTALL THE ENGINE AGAIN", tip: "Nexthop: its engine does not match its checksum · click to install it again", mark: "!" };
        if (engineState === "parent-gone")
            return { head: "ENGINE NOT RUNNING", tip: "Nexthop: its engine did not start under this shell" };
        if (status === "missing") return { head: "ENGINE NOT INSTALLED", tip: "Nexthop: nothing measures yet · click to install its engine", mark: "Set up" };
        if (status === "update-agent") return { head: "UPDATE THE ENGINE", tip: "Nexthop: its engine needs an update · click to update it", mark: "!" };
        if (status === "update-plugin") return { head: "UPDATE THE PLUGIN", tip: "Nexthop: this plugin needs an update", mark: "!" };
        if (status === "not-running") {
            if (engineState === "waiting" || engineState === "restarting" || engineState === "running")
                return { head: "ENGINE STARTING", tip: "Nexthop: its engine is starting" };
            return { head: "ENGINE NOT RUNNING", tip: "Nexthop: its engine is not running" };
        }
        if (status === "") return { head: "WAITING FOR THE ENGINE", tip: "Nexthop: waiting for its engine" };
        return null;
    }
    if (status === "missing") return { head: "HOPSENSE NOT INSTALLED", tip: "Nexthop: HopSense is not installed · click for Nexthop's own engine", mark: "!" };
    if (status === "update-agent") return { head: "UPDATE HOPSENSE", tip: "Nexthop: HopSense needs an update", mark: "!" };
    if (status === "update-plugin") return { head: "UPDATE THE PLUGIN", tip: "Nexthop: this plugin needs an update", mark: "!" };
    if (status === "not-running") return { head: "HOPSENSE NOT RUNNING", tip: "Nexthop: HopSense is not running · click for what to do", mark: "!" };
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

/** The text to hand wl-copy as it starts: the report, only while the
 *  source is still the one it was read under, else null (wl-copy is then
 *  stopped before it takes anything). Asked at the write, not only when
 *  the report came back: the source can change in between. */
function clipboardText(text, askedGen, nowGen) {
    return typeof text === "string" && text.length > 0 && askedGen === nowGen ? text : null;
}

/** 0.2's settings are due to be carried into the engine: it is the source,
 *  its reading is in with its settings, and the carry has not been done.
 *  Nothing about the switch-over note: dismissing it, on HopSense or after
 *  a write failed, never stops a carry still owed. */
function carryDue(ready, source, settings, carried) {
    return ready === true && source === "engine" && !!settings && typeof settings === "object" && carried !== true;
}

/** Why the engine waits for Nexthop 0.2's nexthopd, from retireFacts: one
 *  of this plugin's that would not stop, one run from another folder that
 *  holds 0.2's lock (left alone), or a lock nobody can name. */
function oldEngineWords(facts) {
    var f = facts || {};
    var pids = (f.stillPids || []).slice();
    if (f.oldLock === "held" && f.oldLockPid > 0 && pids.indexOf(f.oldLockPid) < 0) pids.push(f.oldLockPid);
    var named = pids.length ? " (pid " + pids.join(", ") + ")" : "";
    if (f.still > 0)
        return "Nexthop 0.2's engine, nexthopd, has not stopped" + named
            + ", so the new engine waits for it, and looks again each minute.";
    if (f.oldLock === "held")
        return "Nexthop 0.2's engine, nexthopd, still runs from another folder" + named
            + ", and was left alone. The new engine starts once it has stopped; this looks again each minute.";
    return "Nexthop 0.2's history folder is locked by a program this plugin cannot name, so the new "
        + "engine waits, and looks again each minute.";
}

/** A report read for Copy report may go to the clipboard: it came back
 *  whole (exit 0, some text) and under the source still read, the reset
 *  number it was asked under. */
function reportCopyable(code, text, askedGen, nowGen) {
    return code === 0 && typeof text === "string" && text.length > 0 && askedGen === nowGen;
}

// The engine's longest interval between speed checks (HopSense's
// settings.rs INTERVAL_MAX_MIN): what 0.2's "speed checks off" becomes, a
// regular interval of 24 hours, never a cap: the engine still checks on its
// first run, after a move to another network or Wi-Fi band, and to confirm
// a low result. Carried on a direct update from 0.2 only: an update through
// 0.3.0 to 0.3.2 carried the settings already (`settingsCarried`) and left
// the interval as it was, and it is never written over now.
var CHECKS_OFF_MIN = 1440;

/** The carry wrote the 24-hour interval for 0.2's speed checks off (`old`,
 *  0.2's own settings, said them off). */
function checksOffCarried(writes, old) {
    if (!old || old.contentSpeed !== false) return false;
    var w = isList(writes) ? writes : [];
    for (var i = 0; i < w.length; i++)
        if (w[i] && w[i][0] === "check_interval_min" && w[i][1] === CHECKS_OFF_MIN) return true;
    return false;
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
    // 0.2's speed checks off: the engine has no off for them, so its
    // longest regular interval, 24 hours (CHECKS_OFF_MIN), said in the note.
    else if (o.contentSpeed === false && agent.check_interval_min === null)
        out.push(["check_interval_min", CHECKS_OFF_MIN]);
    return out;
}
