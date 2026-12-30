// What a session decides, as plain functions: Session.qml runs the
// processes and the timers, and asks this what to do with each thing that
// happens. Kept free of Qt (no `.pragma library`, no Qt calls) so
// test/session.js drives it in node through whole sequences: a start, a
// reload's overlap, an orphan, HopSense starting and going, a press.
//
// Each function takes the session's state, changes it, and returns the
// actions for Session.qml, in order:
//   { do: "retire" }               run bin/nexthop-retire
//   { do: "probe" }                ask whether HopSense's agent holds its lock
//   { do: "start" } / { do: "stop" }   the engine
//   { do: "orphans" }              ask bin/engine-orphans who holds the engine's lock
//   { do: "later", what, ms }      a timer: what is "start" or "retire"
//   { do: "install", auto }        run bin/install-engine (`auto`, or a press's)
//   { do: "installLater", ms }     the install's own timer: look again
//   { do: "installCancel" }        drop it
//   { do: "cancel" }               drop the pending timer
//   { do: "log", text }            one line in the shell's log
//
// The rules (the plugin's notes, the engine's contract):
// - One source a session, chosen once, after Nexthop 0.2's nexthopd is
//   confirmed gone: HopSense when its agent holds its own lock (not a
//   recent reading: a crashed agent leaves one), else the engine. Only a
//   press changes it. HopSense's lock is asked that once: a HopSense that
//   starts later is the engine's to find (it asks each minute and before
//   every heavy run, and exits 4 having written yielded.json), and the
//   plugin never stops the engine for it.
// - Confirmed gone means bin/nexthop-retire exited 0, nothing of this
//   plugin's still runs, and 0.2's own lock is free: a nexthopd from
//   another checkout holding it (left alone) keeps the engine from
//   starting as surely as one of ours that would not stop.
// - The engine starts only in the supervising session, only while the
//   engine is the source, and only once nexthopd is confirmed gone.
// - After an exit: no engine installed, one that gave way to HopSense, one
//   that found another parent than this shell (exit 5), one too old for
//   its arguments, or one whose bytes fail their own digest, is not
//   started again (each waits for a press); another engine holding the lock is asked about
//   (bin/engine-orphans: an orphan of an earlier shell is stopped; one this
//   shell is still closing is waited for); after LOCK_TRIES tries the holder
//   is named and left alone, so no lock is retried for ever; anything else
//   is started again with backoff, for ever.
// - Since 0.3.3 the Service installs the engine by itself (enabling
//   Nexthop is the consent): `install-engine auto`, once a session, only
//   from the supervising session, with the engine the source, nexthopd
//   confirmed gone and HopSense's lock positively free (an unknown answer
//   is no permission). The script decides under its lock and downloads at
//   most once a pin, ever; the Service only looks again after "offline" or
//   "busy" (agent.js autoNext), on a timer of the install's own. When it
//   put the engine in place, nexthopd's retirement is asked again before
//   the engine starts, or starts again on the new build. Every press to
//   install goes through the Service too: one install at a time, bound to
//   the source it was asked under.

var LOCK_TRIES = 6;          // exit 3s in a row before the holder is named
var RETIRE_AGAIN_MS = 60000; // nexthopd not gone yet: look again
var BLOCKED_AGAIN_MS = 60000;

function initialState(supervise) {
    return {
        supervise: supervise === true,
        source: "",         // "" until chosen; engine | hopsense
        gen: 0,             // one more at every change of source
        retire: "pending",  // pending | ok | blocked
        oldPids: [],        // nexthopd processes that would not stop
        engine: "",         // "" | running | waiting | restarting | yielded |
                            // missing | stopped | old-running | elsewhere | blocked |
                            // parent-gone | incompatible | damaged
        holder: 0,          // the pid of whatever holds the engine's lock, once named
        failures: 0,
        waits: 0,
        startedAt: 0,
        stopping: false,
        startAfterStop: false,
        probe: "",          // HopSense's lock as first asked: held | free | unknown
        // The Service's own install: state "" (none yet) | installing |
        // done | current | held | waiting | stopped (agent.js autoNext),
        // its last outcome, the looks after offline and busy, the wait.
        auto: { state: "", outcome: "", offline: 0, busy: 0, again: -1 },
        install: null,      // the install running: { auto, gen }
        lastPress: "",      // the last press's outcome
        afterInstall: false,// an automatic install put the engine in place
    };
}

/** The once-a-session automatic install, when everything allows it. */
function _maybeAuto(s, acts) {
    if (!s.supervise || s.source !== "engine" || s.retire !== "ok" || s.probe !== "free") return acts;
    if (s.auto.state !== "" || s.install) return acts;
    s.auto.state = "installing";
    s.install = { auto: true, gen: s.gen };
    acts.push({ do: "install", auto: true });
    return acts;
}

function _set(s, src, acts) {
    if (src === s.source) return;
    s.source = src;
    s.gen += 1;
    acts.push({ do: "log", text: "reading " + (src === "hopsense" ? "HopSense" : "Nexthop's engine") });
}

function _maybeStart(s, now, acts) {
    if (!s.supervise || s.source !== "engine") return acts;
    if (s.retire !== "ok") { s.engine = "old-running"; return acts; }
    // Only from rest: a held lock named, no engine, or one that gave way
    // wait for a press (which puts the state back to rest first).
    if ((s.engine !== "" && s.engine !== "stopped") || s.stopping) return acts;
    s.engine = "running";
    s.startedAt = now;
    acts.push({ do: "cancel" }, { do: "start" }, { do: "log", text: "engine started" });
    return acts;
}

function _reset(s) { s.failures = 0; s.waits = 0; s.holder = 0; }

/** The session begins: retire first. */
function onStart(s) {
    return [{ do: "retire" }];
}

/** bin/nexthop-retire ended. `facts` is agent.js retireFacts. Confirmed
 *  only by a clean exit with nothing left running and 0.2's own lock free:
 *  a `still`, the lock held (by a nexthopd from another folder, left alone)
 *  or not known, a failed helper or no answer keep the engine from
 *  starting, and are asked again. */
function onRetired(s, code, facts, now) {
    var acts = [];
    var still = facts && facts.stillPids ? facts.stillPids.slice() : [];
    if (facts && facts.oldLock === "held" && facts.oldLockPid > 0 && still.indexOf(facts.oldLockPid) < 0)
        still.push(facts.oldLockPid);
    var confirmed = code === 0 && !!facts && facts.still === 0 && facts.oldLock === "free";
    var first = s.retire === "pending";
    s.retire = confirmed ? "ok" : "blocked";
    s.oldPids = confirmed ? [] : still;
    if (!confirmed) {
        acts.push({ do: "log", text: "nexthopd not confirmed gone (exit " + code + "); the engine waits" });
        acts.push({ do: "later", what: "retire", ms: RETIRE_AGAIN_MS });
    }
    if (first) acts.push({ do: "probe" });
    else if (confirmed && s.source === "engine") {
        if (s.afterInstall) {
            // The engine an automatic install put in place: started, or
            // started again on it, now that nexthopd is still gone.
            s.afterInstall = false;
            if (s.engine === "old-running") s.engine = "";
            return acts.concat(restartEngine(s, now));
        }
        _reset(s);
        if (s.engine === "old-running") s.engine = "";
        _maybeStart(s, now, acts);
        _maybeAuto(s, acts);
    }
    if (!confirmed && s.source === "engine" && s.supervise && s.engine !== "running") s.engine = "old-running";
    return acts;
}

/** HopSense's lock, asked once as the session begins: "held", "free" or
 *  "unknown". Once the source is chosen, an answer changes nothing. */
function onProbe(s, answer, now) {
    var acts = [];
    if (s.source !== "") return acts;
    s.probe = answer === "held" || answer === "free" ? answer : "unknown";
    _set(s, answer === "held" ? "hopsense" : "engine", acts);
    if (s.source === "engine") { _maybeStart(s, now, acts); _maybeAuto(s, acts); }
    return acts;
}

// Exits after which the engine waits for a press.
var AT_REST = ["missing", "yielded", "parent-gone", "incompatible", "damaged"];

/** The engine's process ended with `code` after `ranMs`. */
function onExit(s, code, ranMs, now, engineExit, backoff) {
    var acts = [];
    if (s.stopping) {
        s.stopping = false;
        if (s.engine !== "yielded") s.engine = "stopped";
        acts.push({ do: "log", text: "engine exited " + code + " (stopped)" });
        if (s.startAfterStop) {
            s.startAfterStop = false;
            _reset(s);
            s.engine = "";
            _maybeStart(s, now, acts);
        }
        return acts;
    }
    var why = engineExit(code);
    acts.push({ do: "log", text: "engine exited " + code + " after " + Math.round(ranMs / 1000) + " s (" + why + ")" });
    if (ranMs > 60000) _reset(s);
    if (AT_REST.indexOf(why) >= 0) {
        s.engine = why;
        return acts;
    }
    if (why === "waiting") {
        s.waits += 1;
        s.engine = "waiting";
        acts.push({ do: "orphans" });
        return acts;
    }
    s.failures += 1;
    s.engine = "restarting";
    acts.push({ do: "later", what: "start", ms: backoff("failed", s.failures) });
    return acts;
}

/** bin/engine-orphans answered, after an exit 3 (agent.js orphanFacts). */
function onOrphans(s, facts, backoff) {
    var acts = [];
    if (s.source !== "engine" || s.engine !== "waiting") return acts;
    if (facts.still.length) {
        s.engine = "blocked";
        s.holder = facts.still[0];
        acts.push({ do: "log", text: "an engine left by an earlier session would not stop (pid " + s.holder + ")" });
        acts.push({ do: "later", what: "start", ms: BLOCKED_AGAIN_MS });
        return acts;
    }
    if (facts.stopped.length) {
        acts.push({ do: "log", text: "stopped an engine left by an earlier session (pid " + facts.stopped.join(", ") + ")" });
        acts.push({ do: "later", what: "start", ms: 1000 });
        return acts;
    }
    if (s.waits >= LOCK_TRIES) {
        s.engine = "elsewhere";
        s.holder = facts.elsewhere[0] || facts.owned[0] || 0;
        acts.push({ do: "log", text: "the engine's lock stays held" + (s.holder ? " by pid " + s.holder : "") + "; left alone" });
        return acts;
    }
    acts.push({ do: "later", what: "start", ms: backoff("waiting", s.waits) });
    return acts;
}

/** A press to install (Install, Install again, Update engine): through
 *  the Service, one install at a time. */
function installEngine(s) {
    if (s.install || !s.supervise) return [];
    s.install = { auto: false, gen: s.gen };
    return [{ do: "install", auto: false }];
}

/** An install ended with `outcome` (agent.js installOutcome). `next` is
 *  agent.js autoNext, `found` agent.js installFound. Believed only under
 *  the source it was started under. */
function onInstalled(s, outcome, now, next, found) {
    var acts = [];
    var run = s.install;
    s.install = null;
    if (!run) return acts;
    var same = run.gen === s.gen && s.source === "engine" && s.supervise;
    if (!run.auto) {
        s.lastPress = outcome;
        acts.push({ do: "log", text: "install pressed: " + outcome });
        if (same && found(outcome)) {
            acts.push({ do: "installCancel" });
            if (s.auto.state === "held" || s.auto.state === "waiting") s.auto.state = "current";
            return acts.concat(restartEngine(s, now));
        }
        return acts;
    }
    var tries = outcome === "offline" ? ++s.auto.offline : outcome === "busy" ? ++s.auto.busy : 1;
    var n = next(outcome, tries);
    s.auto.state = same ? n.state : "stopped";
    s.auto.outcome = outcome;
    s.auto.again = same ? n.again : -1;
    acts.push({ do: "log", text: "installing the engine by itself: " + outcome
        + (s.auto.again >= 0 ? "; looks again in " + Math.round(s.auto.again / 1000) + " s" : "") });
    if (!same) return acts;
    if (n.state === "done") {
        s.afterInstall = true;
        acts.push({ do: "retire" });
        return acts;
    }
    if (n.again >= 0) acts.push({ do: "installLater", ms: n.again });
    return acts;
}

/** A timer the session set went off. */
function onTimer(s, what, now) {
    if (what === "retire") return [{ do: "retire" }];
    if (what === "install") {
        if (!s.supervise || s.source !== "engine" || s.install) return [];
        if (s.auto.state !== "held" && s.auto.state !== "waiting") return [];
        s.auto.state = "installing";
        s.install = { auto: true, gen: s.gen };
        return [{ do: "install", auto: true }];
    }
    if (what === "start") {
        if (s.engine !== "blocked" && s.engine !== "waiting" && s.engine !== "restarting") return [];
        s.engine = "";
        return _maybeStart(s, now, []);
    }
    return [];
}

/** Use HopSense: a press. */
function useHopSense(s) {
    var acts = [];
    if (s.source === "hopsense") return acts;
    if (s.auto.state === "held" || s.auto.state === "waiting") { s.auto.state = "stopped"; acts.push({ do: "installCancel" }); }
    if (s.engine === "running") { s.stopping = true; acts.push({ do: "stop" }); }
    acts.push({ do: "cancel" });
    _set(s, "hopsense", acts);
    return acts;
}

/** Use Nexthop's engine: a press. */
function useEngine(s, now) {
    if (s.source === "engine") return restartEngine(s, now);
    var acts = [];
    _set(s, "engine", acts);
    _reset(s);
    if (s.engine !== "running") s.engine = "";
    return _maybeStart(s, now, acts);
}

/** After an install or an update, or Check again: the current version, from
 *  now, and every count of tries begun again. */
function restartEngine(s, now) {
    var acts = [];
    if (!s.supervise || s.source !== "engine") return acts;
    _reset(s);
    if (s.engine === "running") {
        s.startAfterStop = true;
        s.stopping = true;
        acts.push({ do: "cancel" }, { do: "stop" });
        return acts;
    }
    s.engine = "";
    return _maybeStart(s, now, acts);
}
