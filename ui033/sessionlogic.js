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
//   { do: "install", auto }        run `bin/install-engine spawn auto|press`: the
//                                  install in a session of its own, which a
//                                  reload does not end; its waiter's exit
//                                  is the outcome while this Service lives
//   { do: "installLater", ms }     the install's own timer: look again
//   { do: "installCancel" }        drop it
//   { do: "look", ms }             after ms, `install-engine progress` (with
//                                  the engine's pid while it runs): the
//                                  stage, whether an install holds the
//                                  lock, and which build the engine runs
//   { do: "lookCancel" }           drop the pending look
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
//   confirmed gone and HopSense's lock found free as the session starts
//   (an observation at that moment, not a promise: an unknown answer is no
//   permission, and a HopSense that starts later is the engine's to give
//   way to). The script decides under its lock and downloads at most once
//   a pin, ever. Any attempt that waited (offline, another install
//   running, nexthopd's retirement) asks both again first: nexthopd's
//   retirement, then HopSense's lock, and a held or unknown answer runs
//   nothing, so it spends no claim.
// - The install outlives the Service (a reload: `spawn`), so a Service
//   that finds another install holding the lock watches it through its
//   whole bound (`progress`, often at first, then rarely), and then asks
//   the script again under the lock. An intact engine in place that this
//   Service did not put there (up to date, kept) is started once, after
//   nexthopd's retirement is asked again, when no engine could be started
//   (missing, damaged, too old) or the one running is not the current
//   build: never over a yield to HopSense, never a bounce of an engine
//   already on the current build, whichever came first, the launch that
//   found nothing or the script's answer. A Service whose source changed
//   since the install began, or that no longer supervises, starts nothing.
//   When the script put nothing new in place (offline, a failure, tried)
//   and the launch found no engine, a usable one may be there all the same
//   (an install begun before a reload, for another pin, that finished):
//   asked of `progress` (`current`), and started once if so; its wait or
//   its failure stand, and the failed build is never run (bin/agent runs
//   only current). Every press to install goes through the Service too:
//   one install at a time, bound to the source it was asked under; its
//   result settles any automatic wait, and what it put in place starts
//   after nexthopd's retirement is asked again, as an automatic one does.
// - The last start of an engine an install put in place asks again: an
//   automatic one never starts over a yield to HopSense that came while it
//   waited (a press does: it is the person's).

var LOCK_TRIES = 6;          // exit 3s in a row before the holder is named
var RETIRE_AGAIN_MS = 60000; // nexthopd not gone yet: look again
var BLOCKED_AGAIN_MS = 60000;
var LOOK_MS = 1500;          // the stage of this Service's own install
// Another install holding the lock is watched through the script's own
// bound (15 minutes' transfer, and a minute), often at first, then rarely.
var WATCH_MAX_MS = 960000;
function watchMs(elapsed) { return elapsed < 20000 ? 2000 : elapsed < 120000 ? 10000 : 30000; }
// Which build the engine runs is asked once bin/agent has had time to
// check its file and run it, and once more if it could not be told.
var COMPARE_AFTER_MS = 2000;
var COMPARE_TRIES = 2;
// Rests from which an engine an install put in place is started.
var ADOPT_FROM = ["missing", "damaged", "incompatible"];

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
        // The Service's own install: state "" (none yet) | checking (the
        // gates asked again) | installing | done | current | held |
        // waiting (another install watched) | stopped (agent.js autoNext),
        // its last outcome, the looks after offline and busy, the wait,
        // and a timer that went off while a press ran (`due`).
        auto: { state: "", outcome: "", offline: 0, busy: 0, again: -1, due: false },
        install: null,      // the install running: { auto, gen }
        watch: null,        // another install holding the lock: { since }
        stage: "",          // the stage the install under way says
        compare: null,      // asking which build the engine runs: { tries }
        adopted: false,     // an engine put in place by another install, started
        verify: false,      // asking progress whether a usable engine is in place
        needLast: false,    // asking progress for the failure a "tried" stands for
        lastPress: "",      // the last press's outcome
        afterInstall: false,// an install put the engine in place: "auto" | "press"
        engineSeq: 0,       // one more each time that engine is started
        fresh: false,       // the next start is of an engine the bars may not have seen
    };
}

function _autoRun(s, acts) {
    s.auto.state = "installing";
    s.install = { auto: true, gen: s.gen };
    s.stage = "";
    acts.push({ do: "install", auto: true }, { do: "look", ms: LOOK_MS });
    return acts;
}

/** The once-a-session automatic install, when everything allows it:
 *  `fresh`, HopSense's lock was asked just now (the session's first
 *  answer); else it is asked again first. */
function _maybeAuto(s, acts, fresh) {
    if (!s.supervise || s.source !== "engine" || s.retire !== "ok") return acts;
    if (s.auto.state !== "" || s.install) return acts;
    if (fresh) return s.probe === "free" ? _autoRun(s, acts) : acts;
    s.auto.state = "checking";
    acts.push({ do: "probe" });
    return acts;
}

/** An attempt that waited: nexthopd's retirement asked again, then
 *  HopSense's lock (onRetired, onProbe), and only then the script. */
function _refresh(s, acts) {
    s.auto.state = "checking";
    s.auto.due = false;
    acts.push({ do: "retire" });
    return acts;
}

/** Start the engine an install put in place, once nexthopd's retirement is
 *  asked again (onRetired): `kind` "auto" or "press". */
function _startPlaced(s, acts, text, kind) {
    s.afterInstall = kind || "auto";
    s.compare = null;
    acts.push({ do: "log", text: text }, { do: "retire" });
    return acts;
}

/** After an automatic run's answer, or a launch that found no engine
 *  after it: `current`, the script said an intact engine is in place (up
 *  to date, kept), else it put nothing new there. Started once if no
 *  engine could be started (when the script did not say so, only once
 *  progress finds a usable one); asked which build it runs if one runs. */
function _adopt(s, now, acts, current) {
    if (s.adopted || !s.supervise || s.source !== "engine") return acts;
    if (ADOPT_FROM.indexOf(s.engine) >= 0) {
        if (!current) {
            if (!s.verify) { s.verify = true; acts.push({ do: "look", ms: 0 }); }
            return acts;
        }
        s.adopted = true;
        s.auto.state = "done";
        return _startPlaced(s, acts, "the engine is in place: starting it", "auto");
    }
    if (current && s.engine === "running" && !s.compare) {
        s.compare = { tries: 0 };
        acts.push({ do: "look", ms: Math.max(0, s.startedAt + COMPARE_AFTER_MS - now) });
    }
    return acts;
}

function _set(s, src, acts) {
    if (src === s.source) return;
    s.source = src;
    s.gen += 1;
    s.afterInstall = false;   // a start asked under the source before is dropped
    s.verify = false;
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
    // An engine an install put in place, or one started after none could
    // be: the bars read their stream again.
    if (s.fresh) { s.fresh = false; s.engineSeq += 1; }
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
            // The engine an install put in place: started, or started
            // again on it, now that nexthopd is still gone; an automatic
            // one not over a yield that came while it waited.
            var kind = s.afterInstall;
            s.afterInstall = false;
            if (s.engine === "old-running") s.engine = "";
            if (kind === "auto" && s.engine === "yielded") {
                acts.push({ do: "log", text: "the engine gave way to HopSense; the one put in place waits for a press" });
            } else {
                s.fresh = true;
                acts = acts.concat(restartEngine(s, now));
                // A stop first (the engine ran): an automatic restart
                // still yields to HopSense if the engine gave way meanwhile.
                if (s.startAfterStop) s.startAfterStop = kind;
            }
            // An automatic attempt whose wait met this one goes on too.
            if (s.auto.state === "checking" && !s.install && s.supervise) acts.push({ do: "probe" });
            return acts;
        }
        _reset(s);
        if (s.engine === "old-running") s.engine = "";
        _maybeStart(s, now, acts);
        // An attempt that waited asks HopSense's lock now; so does the
        // first, when nexthopd's retirement took longer than that answer.
        if (s.auto.state === "checking" && !s.install && s.supervise) acts.push({ do: "probe" });
        else _maybeAuto(s, acts, false);
    }
    // A yield stays a yield through the wait: only a press undoes it.
    if (!confirmed && s.source === "engine" && s.supervise && s.engine !== "running" && s.engine !== "yielded") s.engine = "old-running";
    return acts;
}

/** HopSense's lock, asked once as the session begins: "held", "free" or
 *  "unknown". Once the source is chosen, an answer changes nothing. */
function onProbe(s, answer, now) {
    var acts = [];
    var a = answer === "held" || answer === "free" ? answer : "unknown";
    if (s.source !== "") {
        // The answer an automatic install that waited asked for: free
        // runs it; held or unknown runs nothing, and the press is left.
        if (s.auto.state !== "checking" || s.install) return acts;
        if (!s.supervise || s.source !== "engine" || s.retire !== "ok") return acts;
        if (a === "free") return _autoRun(s, acts);
        s.auto.state = "stopped";
        s.auto.outcome = a === "held" ? "hopsense" : "unknown";
        s.auto.again = -1;
        acts.push({ do: "log", text: "installing the engine by itself: HopSense's lock " + a + "; nothing run" });
        // An engine another install may have put in place is still started
        // once (nexthopd's retirement was just asked): it gives way to
        // HopSense by itself, and says so.
        if (ADOPT_FROM.indexOf(s.engine) >= 0 && !s.adopted) {
            s.adopted = true;
            return acts.concat(restartEngine(s, now));
        }
        return acts;
    }
    s.probe = a;
    _set(s, a === "held" ? "hopsense" : "engine", acts);
    if (s.source === "engine") { _maybeStart(s, now, acts); _maybeAuto(s, acts, true); }
    return acts;
}

/** An automatic run answered this session with something other than
 *  putting the engine in place itself, and nothing more is under way. */
function _answered(s) {
    return ["current", "held", "stopped"].indexOf(s.auto.state) >= 0
        && s.auto.outcome !== "" && s.auto.outcome !== "repair";
}

// Exits after which the engine waits for a press.
var AT_REST = ["missing", "yielded", "parent-gone", "incompatible", "damaged"];

/** The engine's process ended with `code` after `ranMs`. */
function onExit(s, code, ranMs, now, engineExit, backoff) {
    var acts = [];
    if (s.stopping) {
        s.stopping = false;
        // Stopped as asked, unless it gave way to HopSense first (4): then
        // it is a yield, and an automatic restart waits for a press.
        var gaveWay = engineExit(code) === "yielded";
        if (gaveWay) s.engine = "yielded";
        else if (s.engine !== "yielded") s.engine = "stopped";
        acts.push({ do: "log", text: "engine exited " + code + (gaveWay ? " (gave way to HopSense)" : " (stopped)") });
        if (s.startAfterStop) {
            var again = s.startAfterStop;
            s.startAfterStop = false;
            if (gaveWay && again === "auto") {
                acts.push({ do: "log", text: "the one put in place waits for a press" });
                return acts;
            }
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
        if (ADOPT_FROM.indexOf(why) >= 0) s.fresh = true;
        // The script already answered: the launch that found nothing came
        // second.
        if (_answered(s)) _adopt(s, now, acts, s.auto.state === "current");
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
    // Its stage is no longer asked for; a watch or a comparison asks again.
    if (!s.watch) { s.stage = ""; if (!s.compare) acts.push({ do: "lookCancel" }); }
    if (!run) return acts;
    var same = run.gen === s.gen && s.source === "engine" && s.supervise;
    if (!run.auto) {
        s.lastPress = outcome;
        acts.push({ do: "log", text: "install pressed: " + outcome });
        if (!same) return acts;
        var waiting = ["held", "waiting", "checking"].indexOf(s.auto.state) >= 0;
        if (found(outcome)) {
            // The press settles any automatic wait: nothing left to do by
            // itself. What it put in place starts once nexthopd's
            // retirement is asked again, as an automatic placement does.
            acts.push({ do: "installCancel" });
            if (s.watch) { s.watch = null; s.stage = ""; acts.push({ do: "lookCancel" }); }
            if (waiting) s.auto.state = "current";
            s.auto.due = false;
            return _startPlaced(s, acts, "the engine is installed: starting it", "press");
        }
        // A download that did not match is the press's from now on: the
        // automatic one, still unclaimed, would fetch the same again.
        if (outcome === "checksum-mismatch" && waiting) {
            acts.push({ do: "installCancel" });
            if (s.watch) { s.watch = null; s.stage = ""; }
            s.auto.state = "stopped";
            s.auto.outcome = outcome;
            s.auto.again = -1;
            s.auto.due = false;
            return acts;
        }
        // A wait whose timer went off while the press ran, or whose gates
        // were being asked, goes on now, gates first.
        if (s.auto.state === "checking" || (s.auto.due && s.auto.state === "held")) return _refresh(s, acts);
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
    if (n.state === "done") return _startPlaced(s, acts, "the engine is installed: starting it", "auto");
    if (n.state === "waiting") {
        s.watch = { since: now };
        acts.push({ do: "look", ms: watchMs(0) });
        return acts;
    }
    if (n.again >= 0) acts.push({ do: "installLater", ms: n.again });
    // A "tried" may stand for a failure a run before a reload had: asked.
    if (outcome === "tried") { s.needLast = true; acts.push({ do: "look", ms: 0 }); }
    if (outcome !== "repair") _adopt(s, now, acts, n.state === "current");
    return acts;
}

/** `install-engine progress` answered (agent.js progressFacts: running
 *  true, false or null when not said; the stage; which build the engine
 *  runs). */
function onProgress(s, facts, now) {
    var acts = [];
    var f = facts || {};
    var next = -1;
    var soon = function (ms) { next = next < 0 ? ms : Math.min(next, ms); };
    if (s.install) {
        if (f.running === true && f.stage) s.stage = f.stage;
        soon(LOOK_MS);
    }
    if (s.watch && !s.install) {
        var el = now - s.watch.since;
        if (f.running === false) {
            // The other install has ended: what it did is read under the
            // lock, after the gates are asked again.
            s.watch = null;
            s.stage = "";
            if (s.supervise && s.source === "engine") _refresh(s, acts);
            else { s.auto.state = "stopped"; s.auto.outcome = ""; }
        } else if (el > WATCH_MAX_MS) {
            s.watch = null;
            s.stage = "";
            s.auto.state = "stopped";
            s.auto.outcome = "busy";
            s.auto.again = -1;
            acts.push({ do: "log", text: "another install held the engine's lock past its bound; left for a press" });
        } else {
            if (f.running === true && f.stage) s.stage = f.stage;
            soon(watchMs(el));
        }
    }
    if (s.needLast) {
        // The failure behind "tried", when the last run that acted had one.
        s.needLast = false;
        if (f.last && f.last.code !== 0 && s.auto.state === "stopped" && s.auto.outcome === "tried") s.auto.outcome = f.last.word;
    }
    if (s.verify) {
        // A usable engine in place after all (bin/agent still checks it
        // before it runs it): started once, its wait or failure standing.
        s.verify = false;
        if (f.current === true && ADOPT_FROM.indexOf(s.engine) >= 0 && !s.adopted && s.supervise && s.source === "engine") {
            s.adopted = true;
            _startPlaced(s, acts, "a usable engine is in place: starting it", "auto");
        }
    }
    if (s.compare) {
        if (f.engine === "other" && s.engine === "running" && !s.adopted && s.supervise && s.source === "engine") {
            s.adopted = true;
            s.auto.state = "done";
            _startPlaced(s, acts, "the engine runs a build that is no longer current: starting the current one", "auto");
        } else if (f.engine === "current" || f.engine === "other" || s.engine !== "running") {
            s.compare = null;
        } else if (++s.compare.tries < COMPARE_TRIES) {
            soon(COMPARE_AFTER_MS);
        } else {
            s.compare = null;
        }
    }
    if (next >= 0) acts.push({ do: "look", ms: next });
    return acts;
}

/** A timer the session set went off. */
function onTimer(s, what, now) {
    if (what === "retire") return [{ do: "retire" }];
    if (what === "install") {
        if (!s.supervise || s.source !== "engine" || s.auto.state !== "held") return [];
        // A press running settles it (onInstalled).
        if (s.install) { s.auto.due = true; return []; }
        return _refresh(s, []);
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
    if (["held", "waiting", "checking"].indexOf(s.auto.state) >= 0) {
        s.auto.state = "stopped";
        s.auto.outcome = "";
        acts.push({ do: "installCancel" });
    }
    s.watch = null;
    s.compare = null;
    if (!s.install) { s.stage = ""; acts.push({ do: "lookCancel" }); }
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
