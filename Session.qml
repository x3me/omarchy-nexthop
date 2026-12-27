import QtQuick
import Quickshell.Io
import "agent.js" as Agent

// One shell session's choice of what measures, and, in the plugin's
// Service, the engine it runs.
//
// At start: Nexthop 0.2's nexthopd is retired, by identity, and waited for
// (bin/nexthop-retire); then the source is chosen once. HopSense, when its
// agent is installed and running for this user (its first `live` line says
// so); else Nexthop's own engine. The choice holds for the session: nothing
// here moves to the other source on its own, not on a quit, stale data, an
// old version or an uninstall. A press does (useHopSense, useEngine), and
// every call the panel makes names the source (bin/agent's first argument),
// with replies from before a change thrown away (`sourceGen`).
//
// Supervision (`supervise`, the Service's copy only): the engine runs as a
// direct child, `nexthop-engine run --headless`, and is killed with the
// shell, so a reload leaves a gap rather than an orphan. It is started
// again after every exit, with backoff, and never given up on, except:
// exit 3, the lock is another engine's (the old shell's, still closing, or
// one an abruptly dead shell left behind), so try again soon; exit 4,
// HopSense's agent runs and the engine gave way, so not again: the panel
// offers the switch. While the engine runs, HopSense is looked for once a
// minute as well, and the engine stopped if it is there. An external
// HopSense is never signalled.
Item {
  id: root

  // The Service's copy runs the engine; a bar that cannot reach the Service
  // keeps a copy of its own that only chooses.
  property bool supervise: false

  readonly property string pluginDir: {
    // A URL, not a path: percent-encoded, so decode before it is used as
    // a filesystem path or a space in the way becomes %20.
    var url = decodeURIComponent(Qt.resolvedUrl(".").toString())
    return url.replace(/^file:\/\//, "").replace(/\/$/, "")
  }
  readonly property string agentBin: pluginDir + "/bin/agent"

  // ---- the source --------------------------------------------------------------------
  property string source: ""        // "" until chosen; engine | hopsense
  property int sourceGen: 0         // one more at every change
  property var retireFacts: null

  function setSource(s) {
    if (Agent.SOURCES.indexOf(s) < 0 || s === root.source) return
    root.source = s
    root.sourceGen += 1
    if (root.supervise) console.info("nexthop: reading " + Agent.sourceName(s))
  }
  // Use HopSense: a press, once HopSense runs (the engine gave way, or the
  // panel offers it). The engine is stopped first; it would give way anyway.
  function useHopSense() {
    if (root.source === "hopsense") return
    root.stopEngine()
    root.setSource("hopsense")
  }
  // Use Nexthop's engine: a press, when HopSense is gone or stopped.
  function useEngine() {
    if (root.source === "engine") { root.restartEngine(); return }
    root.setSource("engine")
    root.startEngine()
  }

  Process {
    id: retire
    command: ["sh", root.pluginDir + "/bin/nexthop-retire", root.pluginDir]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.retireFacts = Agent.retireFacts(text)
    }
    onExited: root.probeHopSense()
  }

  // HopSense running? Its own stream's first line says: the agent writes
  // `running` while it is. The stream is stopped once that line is read.
  property bool probing: false
  property var probeAnswer: null
  Process {
    id: probe
    command: ["sh", root.agentBin, "hopsense", "stream", "--v", String(Agent.CONTRACT), "live"]
    stdout: SplitParser {
      splitMarker: "\n"
      onRead: function (line) {
        var r = Agent.parseLine(line)
        if (!r || r.key !== "live") return
        root.probeAnswer = r.doc
        probe.running = false
      }
    }
    onExited: root.probeDone()
  }
  Timer {
    id: probeTimeout
    interval: 8000
    onTriggered: if (probe.running) probe.running = false
  }
  function probeHopSense() {
    if (probe.running) return
    root.probeAnswer = null
    root.probing = true
    probeTimeout.restart()
    probe.running = true
  }
  function probeDone() {
    probeTimeout.stop()
    root.probing = false
    var found = Agent.chooseSource(root.probeAnswer) === "hopsense"
    root.probeAnswer = null
    if (root.source === "") {
      root.setSource(found ? "hopsense" : "engine")
      if (root.source === "engine") root.startEngine()
    } else if (found && root.source === "engine" && root.engineState === "running") {
      // HopSense started while the engine ran: one of them measures.
      root.stopEngine()
      root.engineState = "yielded"
    }
  }

  // ---- the engine ----------------------------------------------------------------------
  // "" | running | waiting (exit 3) | restarting | yielded (exit 4) | missing
  // (none installed) | stopped (by a press)
  property string engineState: ""
  property string engineLast: ""     // its last line on stderr, for a person
  property int engineFailures: 0
  property int engineWaits: 0
  property real engineStartedAt: 0
  property bool stopping: false
  property bool startAfterStop: false
  readonly property int engineRetryS: Math.round(restartTimer.interval / 1000)

  Process {
    id: engine
    command: ["sh", root.agentBin, "engine", "run", "--headless"]
    // Read and dropped: a closed pipe would end a program that writes to it.
    stdout: SplitParser { splitMarker: "\n"; onRead: function (line) {} }
    stderr: SplitParser {
      splitMarker: "\n"
      onRead: function (line) { root.engineLast = String(line || "").slice(0, 300) }
    }
    onExited: function (code, status) { root.engineExited(code) }
  }
  Timer {
    id: restartTimer
    repeat: false
    onTriggered: root.startEngine()
  }

  function startEngine() {
    if (!root.supervise || root.source !== "engine") return
    restartTimer.stop()
    if (engine.running) return
    root.engineState = "running"
    root.engineStartedAt = Date.now()
    engine.running = true
    console.info("nexthop: engine started")
  }
  function stopEngine() {
    restartTimer.stop()
    if (!engine.running) return
    root.stopping = true
    engine.running = false
  }
  // After an install or an update: the current version, from now.
  function restartEngine() {
    if (!root.supervise || root.source !== "engine") return
    if (engine.running) {
      root.startAfterStop = true
      root.stopEngine()
    } else {
      root.engineFailures = 0
      root.engineWaits = 0
      root.startEngine()
    }
  }

  function engineExited(code) {
    var ranMs = Date.now() - root.engineStartedAt
    // One line an exit, in the shell's log: rare, and the only record of
    // what the supervisor saw.
    console.info("nexthop: engine exited " + code + " after " + Math.round(ranMs / 1000) + " s ("
      + (root.stopping ? "stopped" : Agent.engineExit(code)) + ")")
    if (root.stopping) {
      root.stopping = false
      root.engineState = root.engineState === "yielded" ? "yielded" : "stopped"
      if (root.startAfterStop) {
        root.startAfterStop = false
        root.engineFailures = 0
        root.engineWaits = 0
        root.startEngine()
      }
      return
    }
    var why = Agent.engineExit(code)
    // A minute of running wipes the slate: the next failure waits 2 s.
    if (ranMs > 60000) { root.engineFailures = 0; root.engineWaits = 0 }
    if (why === "missing" || why === "yielded") {
      root.engineState = why
      return
    }
    if (why === "waiting") root.engineWaits += 1
    else root.engineFailures += 1
    root.engineState = why === "waiting" ? "waiting" : "restarting"
    restartTimer.interval = Agent.engineBackoff(why,
      why === "waiting" ? root.engineWaits : root.engineFailures)
    restartTimer.restart()
  }

  // HopSense looked for once a minute while the engine runs.
  Timer {
    interval: 60000
    repeat: true
    running: root.supervise && root.source === "engine" && root.engineState === "running"
    onTriggered: root.probeHopSense()
  }

  Component.onCompleted: retire.running = true
  Component.onDestruction: {
    restartTimer.stop()
    if (engine.running) engine.running = false
  }
}
