import QtQuick
import Quickshell
import Quickshell.Io
import "agent.js" as Agent
import "sessionlogic.js" as Logic

// One shell session's choice of what measures, and the engine it runs.
//
// What to do is sessionlogic.js's (driven whole in node by
// test/session.js); this file only runs what it asks for and tells it
// what happened:
// - retire Nexthop 0.2's nexthopd and confirm it gone (bin/nexthop-retire,
//   exit 0, nothing `still` and 0.2's own lock free), else no engine starts
//   and it is asked again each minute;
// - ask whether HopSense's agent holds its own lock (bin/hopsense-running:
//   the kernel's table of locks, never a reading a crashed agent leaves),
//   once: the source is chosen from that, and changed only by a press;
// - run the engine as this shell's direct child, `nexthop-engine run
//   --headless --with-parent --parent-pid <this shell's pid>` through
//   bin/agent (which execs it), ended with the shell; after an exit 3 ask
//   who holds its lock (bin/engine-orphans: an orphan of an earlier shell
//   is stopped by identity, one this shell is still closing is waited for,
//   anything else is named after a few tries and left alone); after an
//   exit 4 (it gave way to HopSense: the engine watches for HopSense
//   itself, and this file never stops it for that), an exit 5, an engine
//   that names one of its arguments as unknown, one whose bytes fail their
//   digest, or none installed, not again until a press.
// - install the engine (bin/install-engine `spawn auto|press`): the install
//   runs in a session of its own, holding its lock to the end, so a reload
//   that ends this Service, and the waiter it tracks, never ends it; its
//   stage, whether another holds the lock, and which build the engine runs
//   are read from `install-engine progress`. Only this Service starts the
//   engine, never the install.
// An external HopSense is never signalled.
//
// The Service's copy (`supervise`) is the one owner of the source: the bar
// and the panel read it through the shell and never choose for themselves.
Item {
  id: root

  property bool supervise: false

  readonly property string pluginDir: {
    // The plugin's root, one up from the UI's folder (BarWidget says why):
    // bin/nexthop-retire is given this folder, the one 0.2's nexthopd ran
    // from, never the UI's. A URL, not a path: percent-encoded, so decode
    // before it is used as a filesystem path or a space in the way becomes
    // %20.
    var url = decodeURIComponent(Qt.resolvedUrl("..").toString())
    return url.replace(/^file:\/\//, "").replace(/\/$/, "")
  }
  readonly property string agentBin: pluginDir + "/bin/agent"

  // ---- the state the logic keeps, and what the panel reads ------------------
  property var st: Logic.initialState(false)
  property string source: ""
  property int sourceGen: 0
  property string engineState: ""
  property int engineHolder: 0
  property var oldPids: []
  property bool retired: false        // nexthopd confirmed gone
  property var retireFacts: null
  property string engineLast: ""      // its last line on stderr
  property bool engineRejected: false // this run's stderr named one of its arguments as unknown
  // This shell's own pid, the parent the engine is told to expect.
  readonly property var runArgs: Agent.engineRunArgs(Quickshell.processId)
  property real startedAt: 0
  // Installing the engine, this Service's alone (every bar only watches):
  // the automatic run's state, outcome and next look (sessionlogic's auto,
  // agent.js autoNext); whether an install runs (this Service's, or one it
  // watches) and which kind; its stage; the last press's outcome; a count
  // of finished installs, for the bars to read the versions again; and a
  // count of engines an install put in place and this Service started,
  // for the bars to read their stream again.
  property string autoState: ""
  property string autoOutcome: ""
  property real autoAgain: -1
  property bool installRunning: false
  property bool installAuto: false
  property string installStage: ""
  property string pressOutcome: ""
  property int installSeq: 0
  property int engineSeq: 0
  // Gone with the shell's reload or the plugin's disable: nothing it was
  // waiting on starts anything once it is being destroyed.
  property bool alive: true

  function publish() {
    root.source = root.st.source
    root.sourceGen = root.st.gen
    root.engineState = root.st.engine
    root.engineHolder = root.st.holder
    root.oldPids = root.st.oldPids
    root.retired = root.st.retire === "ok"
    root.autoState = root.st.auto.state
    root.autoOutcome = root.st.auto.outcome
    root.autoAgain = root.st.auto.again
    root.installRunning = !!root.st.install || !!root.st.watch
    root.installAuto = !!(root.st.install && root.st.install.auto) || !!root.st.watch
    root.installStage = root.st.stage
    root.pressOutcome = root.st.lastPress
    root.engineSeq = root.st.engineSeq
  }

  function act(actions) {
    if (!root.alive) return
    for (var i = 0; i < actions.length; i++) {
      var a = actions[i]
      if (a.do === "retire") { if (!retire.running) retire.running = true }
      else if (a.do === "probe") { if (!probe.running) probe.running = true }
      else if (a.do === "start") {
        if (!engine.running) { root.startedAt = Date.now(); root.engineRejected = false; engine.running = true }
      }
      else if (a.do === "stop") { if (engine.running) engine.running = false }
      else if (a.do === "orphans") { if (!orphans.running) orphans.running = true }
      else if (a.do === "install") {
        if (!installer.running) {
          installer.exitedSeen = false
          installer.command = ["sh", root.pluginDir + "/bin/install-engine", "spawn", a.auto ? "auto" : "press"]
          installer.running = true
        }
      }
      else if (a.do === "installLater") { installLater.interval = a.ms; installLater.restart() }
      else if (a.do === "installCancel") installLater.stop()
      else if (a.do === "look") { lookLater.interval = Math.max(1, a.ms); lookLater.restart() }
      else if (a.do === "lookCancel") lookLater.stop()
      else if (a.do === "cancel") later.stop()
      else if (a.do === "later") { later.what = a.what; later.interval = a.ms; later.restart() }
      else if (a.do === "log") { if (root.supervise) console.info("nexthop: " + a.text) }
    }
    root.publish()
  }

  // ---- presses --------------------------------------------------------------
  function useHopSense() { root.act(Logic.useHopSense(root.st)) }
  function useEngine() { root.act(Logic.useEngine(root.st, Date.now())) }
  // After an install or an update, and Check again: the current version.
  function restartEngine() { root.act(Logic.restartEngine(root.st, Date.now())) }
  // Install, Install again, Update engine: a press, through this Service.
  function installEngine() { root.act(Logic.installEngine(root.st)) }

  // ---- the processes ----------------------------------------------------------
  Process {
    id: retire
    property string out: ""
    command: ["sh", root.pluginDir + "/bin/nexthop-retire", root.pluginDir]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: retire.out = text
    }
    onExited: function (code, status) {
      root.retireFacts = Agent.retireFacts(retire.out)
      root.act(Logic.onRetired(root.st, code, root.retireFacts, Date.now()))
    }
  }

  Process {
    id: probe
    property string out: ""
    command: ["sh", root.pluginDir + "/bin/hopsense-running"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: probe.out = text
    }
    onExited: function (code, status) {
      root.act(Logic.onProbe(root.st, code === 0 ? Agent.lockAnswer(probe.out) : "unknown", Date.now()))
    }
  }

  Process {
    id: orphans
    property string out: ""
    command: ["sh", root.pluginDir + "/bin/engine-orphans"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: orphans.out = text
    }
    onExited: function (code, status) {
      root.act(Logic.onOrphans(root.st, Agent.orphanFacts(orphans.out), Agent.engineBackoff))
    }
  }

  // bin/install-engine `spawn auto|press`, one at a time: the waiter, whose
  // exit is the install's. It prints nothing (the install's output is its
  // own), and ending it ends no install.
  Process {
    id: installer
    property bool exitedSeen: false
    onExited: function (code, status) { installer.exitedSeen = true; root.installEnded(Agent.installOutcome(code)) }
    // A script that never started has no exit (Quickshell): a failure.
    onRunningChanged: if (!running && !installer.exitedSeen) root.installEnded("failed")
  }
  function installEnded(outcome) {
    if (!root.alive) return
    root.act(Logic.onInstalled(root.st, outcome, Date.now(), Agent.autoNext, Agent.installFound))
    root.installSeq += 1
  }
  // `install-engine progress`, with the engine's pid while it runs: reads
  // three small files and tries the lock shared; changes nothing.
  Process {
    id: looker
    property string out: ""
    property bool exitedSeen: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: looker.out = text
    }
    onExited: function (code, status) {
      looker.exitedSeen = true
      root.act(Logic.onProgress(root.st, Agent.progressFacts(code === 0 ? looker.out : ""), Date.now()))
    }
    // One that never started still answers (nothing said), so a watch
    // goes on to its bound rather than stopping here.
    onRunningChanged: if (!running && !looker.exitedSeen) root.act(Logic.onProgress(root.st, Agent.progressFacts(""), Date.now()))
  }
  Timer {
    id: lookLater
    repeat: false
    onTriggered: {
      if (looker.running) return
      looker.out = ""
      looker.exitedSeen = false
      var pid = engine.running ? engine.processId : null
      looker.command = ["sh", root.pluginDir + "/bin/install-engine", "progress"]
        .concat(typeof pid === "number" && pid > 0 ? [String(pid)] : [])
      looker.running = true
    }
  }
  Timer {
    id: installLater
    repeat: false
    onTriggered: root.act(Logic.onTimer(root.st, "install", Date.now()))
  }

  Process {
    id: engine
    command: ["sh", root.agentBin, "engine"].concat(root.runArgs)
    // Read and dropped: a closed pipe would end a program that writes to it.
    stdout: SplitParser { splitMarker: "\n"; onRead: function (line) {} }
    stderr: SplitParser {
      splitMarker: "\n"
      onRead: function (line) {
        root.engineLast = String(line || "").slice(0, 300)
        if (Agent.flagRejected(line)) root.engineRejected = true
      }
    }
    onExited: function (code, status) {
      var rejected = root.engineRejected
      root.act(Logic.onExit(root.st, code, Date.now() - root.startedAt, Date.now(),
                            function (c) { return Agent.engineExit(c, rejected) }, Agent.engineBackoff))
    }
  }

  Timer {
    id: later
    property string what: ""
    repeat: false
    onTriggered: root.act(Logic.onTimer(root.st, later.what, Date.now()))
  }

  Component.onCompleted: {
    if (root.supervise) console.info("nexthop: " + Agent.uiTag() + ", session")
    root.st = Logic.initialState(root.supervise)
    root.act(Logic.onStart(root.st))
  }
  onSuperviseChanged: root.st.supervise = root.supervise
  // The engine ends with this Service; an install does not (its waiter
  // goes, the install it waits on finishes on its own, and the next
  // Service watches it).
  Component.onDestruction: {
    root.alive = false
    later.stop()
    installLater.stop()
    lookLater.stop()
    if (engine.running) engine.running = false
  }
}
