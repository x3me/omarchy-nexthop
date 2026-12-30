import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "barstate.js" as BarState
import "agent.js" as Agent

// Nexthop's bar entry: the one always-visible surface. Colour carries the
// state — the number is detail, the colour is the verdict. Clicking opens
// the panel; middle-click asks for a speed check.
BarWidget {
  id: root
  moduleName: "io.github.x3me.nexthop"

  // The plugin's own folder, one up from this one: the QML and JavaScript
  // live in a folder named for the release that last changed them (ui033/ since 0.3.3),
  // because the shell reuses a component it has already compiled at the
  // same URL, so an update that kept the names went on running the old code
  // until the shell restarted. bin/, the manifest and every path a script
  // is given stay at the plugin's root.
  // A URL, not a path: percent-encoded, so a space in the way becomes %20.
  // Decode before it is used as a filesystem path.
  readonly property string pluginDir:
    decodeURIComponent(Qt.resolvedUrl("..").toString())
      .replace(/^file:\/\//, "").replace(/\/$/, "")
  // Every call goes through bin/agent, naming this session's source: Nexthop's
  // engine or HopSense, fixed arguments, 127 when that one is not there.
  readonly property string agentBin: pluginDir + "/bin/agent"
  function agentCommand(args) { return ["sh", root.agentBin, root.source].concat(args) }

  // ---- the session -----------------------------------------------------------
  //
  // The plugin's Service is the one owner of this session's source and runs
  // the engine (Session.qml); the built-in bar hands this widget the
  // plugin's shell, through which it is reached. This widget never chooses
  // for itself: until it finds the Service it reads nothing, and a bar that
  // hands no shell is told so (`noService`). Looked for every half second
  // at first (the Service may be made after this widget), then every five,
  // and again whenever it goes (a plugin reload). A look is one call, no
  // process.
  property var service: null
  property int serviceTries: 0
  readonly property bool noService: service === null && serviceTries >= 10
  function lookForService() {
    // The shell's PluginBarApi carries `shell`; a bar of another kind may not.
    var shell = root.bar ? root.bar["shell"] : null
    var s = shell && typeof shell.serviceFor === "function"
      ? shell.serviceFor("io.github.x3me.nexthop") : null
    if (s) root.service = s
  }
  onServiceChanged: if (!service) serviceTries = 0
  Timer {
    interval: root.serviceTries < 10 ? 500 : 5000
    repeat: true
    running: root.service === null
    onTriggered: {
      root.lookForService()
      root.serviceTries += 1
    }
  }
  readonly property var session: root.service
  readonly property string source: session ? String(session.source || "") : ""
  readonly property int sourceGen: session ? session.sourceGen : 0
  readonly property string engineState: session ? String(session.engineState || "") : ""
  readonly property int engineHolder: session ? session.engineHolder : 0
  readonly property var oldPids: session ? session.oldPids : []
  readonly property bool retired: session ? session.retired === true : false
  readonly property var retireFacts: session ? session.retireFacts : null
  // A new source, or a new session: nothing of the old one's is shown or
  // believed again.
  onSourceGenChanged: root.sourceReset()
  onSessionChanged: root.sourceReset()
  // One more at every reset: the stream and the panel's reads and writes
  // carry the number they were started under, and an answer under another
  // is thrown away.
  property int readGen: 0
  function sourceReset() {
    root.streamDamaged = false
    root.readGen += 1
    root.streamGen = -1
    root.live = null
    root.recent = null
    root.appsData = null
    root.agentStatus = ""
    root.failures = 0
    root.hsLooked = false
    root.resetScored()
    root.restartStream()
  }

  // ---- the agent's reading ---------------------------------------------------
  //
  // The shell never opens a state file. `hopsense-agent stream` does the
  // bounded, no-follow, regular-file-only read of the agent's own files and
  // prints versioned documents (local-v1), one line each, as they change;
  // agent.js bounds and parses each line before anything here reads it.
  //
  // One reader serves the whole widget: the panel this component creates
  // binds to these properties rather than starting its own.
  property var live: null
  property var recent: null
  property var appsData: null

  // ok | missing | update-agent | update-plugin | not-running; "" before the
  // first answer. See agent.js `handshake`.
  property string agentStatus: ""
  readonly property bool agentReady: agentStatus === "ok"

  // What the stream carries. `live` always: the bar needs it, and the agent
  // writes it every 2 s while it is read. The half hour (`recent`, a 46 KB
  // rewrite every 5 s) only while the open panel shows a chart that draws
  // it, and the programs (`apps`, a read of the system's table every 3 s)
  // only while the Apps tab is open. The panel says which.
  readonly property bool wantRecent: panelLoader.item
    ? panelLoader.item.wantsRecent === true : false
  readonly property bool wantApps: panelLoader.item
    ? panelLoader.item.wantsApps === true : false
  readonly property var streamArgs: {
    var a = ["stream", "--v", String(Agent.CONTRACT), "live"]
    if (wantRecent) a.push("recent")
    if (wantApps) a.push("apps")
    return a
  }
  onStreamArgsChanged: restartStream()
  // The apps document is the Apps tab's: once the stream stops carrying it,
  // the last one is stale, and its socket timing would stand in for live's
  // on the Latency tab (agent.js socketsOf prefers it).
  onWantAppsChanged: if (!wantApps) appsData = null

  property bool restarting: false
  property int failures: 0
  // The source the running stream reads; lines from another are dropped.
  property int streamGen: -1

  Process {
    id: stateStream
    command: root.agentCommand(root.streamArgs)
    stdout: SplitParser {
      splitMarker: "\n"
      onRead: function (line) { root.applyStream(line) }
    }
    onExited: function (code, status) { root.streamExited(code) }
  }

  // The engine's file failed its digest (the Service's run had 65, or the
  // stream did): no call executes it, so the stream is not started, or
  // started again, until an install puts it right (the press restarts the
  // engine, then the stream). bin/agent refuses it too (65), whoever asks.
  // A 65 seen by the stream alone, while the Service's engine still runs
  // from the file it checked, is latched (`streamDamaged`) until that
  // repair or a new source: the readiness it takes away changes what the
  // stream carries, and that change must not start it again.
  property bool streamDamaged: false
  function streamWithheld() {
    return root.source === "engine"
      && (root.streamDamaged || (!!root.session && root.session.engineState === "damaged"))
  }
  onEngineStateChanged: {
    if (!root.streamWithheld()) return
    retryStream.stop()
    root.agentStatus = "damaged"
    root.live = null
    root.recent = null
    root.appsData = null
    if (stateStream.running) { root.restarting = false; stateStream.running = false }
  }
  function startStream() {
    if (root.source === "") return
    if (root.streamWithheld()) { root.agentStatus = "damaged"; return }
    root.streamGen = root.readGen
    stateStream.running = true
  }
  function restartStream() {
    if (!stateStream.running) {
      retryStream.stop()
      root.startStream()
      return
    }
    // SIGTERM: the stream takes its reader marks away and exits; onExited
    // starts the new one at once.
    root.restarting = true
    stateStream.running = false
  }

  // HopSense taken off this computer under a running reader: the reader
  // runs on from its deleted program and keeps saying "not running", so the
  // panel offered to start a HopSense that was no longer there. When
  // HopSense's reading turns to not running, bin/agent is asked whether its
  // program is still there (`--version`): gone (127), and the stream is
  // started again, whose own 127 says "no longer installed"; there, and
  // nothing changes. Asked once a few seconds after the turn, not at it
  // (an uninstall stops the agent before it deletes the program: a look at
  // the turn found it still there, on the Minisforum), and again whenever
  // the panel opens on that card. An answer under another source is
  // dropped, and nothing here ever changes the source.
  property bool hsLooked: false
  onAgentStatusChanged: {
    if (root.agentStatus === "ok") { root.hsLooked = false; hsLookSoon.stop(); return }
    if (root.agentStatus !== "not-running" || root.source !== "hopsense") return
    if (!root.hsLooked) hsLookSoon.restart()
  }
  Timer { id: hsLookSoon; interval: 3000; onTriggered: root.lookForHopSense() }
  onOpenedChanged: if (root.opened) root.lookForHopSense()
  function lookForHopSense() {
    if (root.agentStatus !== "not-running" || root.source !== "hopsense" || hsLook.running) return
    root.hsLooked = true
    hsLook.gen = root.readGen
    hsLook.running = true
  }
  Process {
    id: hsLook
    property int gen: -1
    command: ["sh", root.agentBin, "hopsense", "--version"]
    onExited: function (code, status) {
      if (hsLook.gen !== root.readGen || root.source !== "hopsense") return
      if (code === 127 && root.agentStatus === "not-running") root.checkAgain()
    }
  }

  // "Check again" on the panel's cards: look for the agent now.
  function checkAgain() {
    root.failures = 0
    root.restartStream()
  }

  function streamExited(code) {
    // No agent, one too old for `stream`, or one that no longer serves
    // this plugin's contract: the exit says which. Anything else (an agent
    // updated under the stream, a crash) is a reader to bring back.
    var why = Agent.exitStatus(code, root.source)
    // Not its own build: not tried again until it is installed again.
    // Latched first, for this source's stream only: the status set below
    // takes readiness away, which restarts the stream at once, and a
    // restart under way would start it again.
    if (why === "damaged" && root.streamGen === root.readGen) root.streamDamaged = true
    if (root.restarting) {
      root.restarting = false
      root.startStream()
      return
    }
    if (root.streamGen !== root.readGen) return
    if (why !== "") {
      root.agentStatus = why
      root.live = null
      root.recent = null
      root.appsData = null
    }
    if (why === "damaged" || root.streamWithheld()) return
    root.failures += 1
    retryStream.interval = Math.min(60000, 2000 * Math.pow(2, Math.min(5, root.failures - 1)))
    retryStream.restart()
  }

  Timer {
    id: retryStream
    repeat: false
    onTriggered: root.startStream()
  }

  function applyStream(line) {
    if (root.streamGen !== root.readGen) return
    var r = Agent.parseLine(line)
    if (!r) return
    if (r.key === "live") {
      root.live = r.doc
      root.agentStatus = Agent.handshake(r.doc)
      root.failures = 0
    } else if (r.key === "recent") {
      root.recent = r.doc
    } else if (r.key === "apps") {
      root.appsData = r.doc
    }
  }

  // Nexthop 0.2's nexthopd is retired by the session (bin/nexthop-retire),
  // which waits for it to exit before the engine starts; what it found is
  // for the panel's switch-over note (`retireFacts`, above).

  // ---- the plugin's own update notice --------------------------------------------
  //
  // Is a newer Nexthop published? bin/nexthop-update-check asks the
  // repository this was installed from, once a day and not at start, and
  // changes nothing; the panel shows a quiet mark. Off with `updateCheck`.
  readonly property bool updateCheckOn: setting("updateCheck", true) === true
  property string pluginUpdate: ""   // current | behind | ahead | diverged | unknown
  Process {
    id: updateProc
    command: ["sh", root.pluginDir + "/bin/nexthop-update-check", root.pluginDir]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var w = String(text || "").trim()
        if (/^(current|behind|ahead|diverged|unknown)$/.test(w))
          root.pluginUpdate = root.updateCheckOn ? w : ""
      }
    }
  }
  Timer {
    id: updateTimer
    // Not at start: the shell restarts on every theme change, and a check
    // each time would be noise. Five minutes in, then daily.
    interval: 300000
    running: root.updateCheckOn
    repeat: true
    onTriggered: {
      interval = 86400000
      if (!updateProc.running) updateProc.running = true
    }
  }
  onUpdateCheckOnChanged: if (!updateCheckOn) pluginUpdate = ""

  // ---- installing Nexthop's engine, on a press -----------------------------------------
  //
  // The card's Install and Update engine buttons, and nothing else, run
  // bin/install-engine: the one engine this plugin pins, from hopsense.net,
  // checked against its SHA-256 before it is used, made current by one
  // rename with the version before kept. Kept here rather than in the
  // panel, so closing the panel does not cut an install off. The script
  // prints its stage a line at a time and says its result in its exit code
  // (agent.js `installOutcome`); once the pinned engine is current, the
  // session starts it, or starts it again on the new version.
  property string installStage: ""     // downloading | checking | installing
  property string installOutcome: ""   // the last run's, "" before one
  // The session's own install (0.3.3: the engine installed by itself when
  // there is none it can run), which the card shows as an install under
  // way, with no second press.
  readonly property bool autoInstalling: !!(session && session.autoState === "installing")
  readonly property bool installing: installProc.running || autoInstalling
  readonly property string shownStage: installProc.running ? installStage
    : (session ? String(session.autoStage || "") : "")
  // Once it has put the engine in place, the session starts it; the
  // reading starts again and the versions are read again, as after a press.
  readonly property string autoState: session ? String(session.autoState || "") : ""
  onAutoStateChanged: {
    if (root.autoState !== "done") return
    statusProc.running = true
    root.streamDamaged = false
    root.checkAgain()
  }
  Process {
    id: installProc
    command: ["sh", root.pluginDir + "/bin/install-engine"]
    stdout: SplitParser {
      splitMarker: "\n"
      onRead: function (line) {
        var s = Agent.installStage(line)
        if (s !== "") root.installStage = s
      }
    }
    onExited: function (code, status) {
      root.installStage = ""
      root.installOutcome = Agent.installOutcome(code)
      statusProc.running = true
      // The Service starts it, or starts it again on the new version: the
      // one owner of the engine, reached here through the shell.
      if (Agent.installFound(root.installOutcome) && root.session) {
        root.streamDamaged = false   // repaired: the latch lifts
        root.session.restartEngine()
        root.checkAgain()
      }
    }
  }
  function installEngine() {
    if (installProc.running) return
    root.installStage = ""
    root.installOutcome = ""
    installProc.running = true
  }

  // What is pinned and what is installed (`install-engine status`, which
  // reads two names and changes nothing): at start and after each install.
  property var engineVersions: ({ pinned: "", installed: "" })
  readonly property bool engineBehind: Agent.engineBehind(engineVersions)
  Process {
    id: statusProc
    command: ["sh", root.pluginDir + "/bin/install-engine", "status"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.engineVersions = Agent.engineStatus(text)
    }
  }

  Component.onCompleted: {
    hasLabelSlot = ("labelText" in button)
    root.lookForService()
    root.startStream()
    statusProc.running = true
  }

  // ---- freshness -----------------------------------------------------------
  //
  // The stream prints only when the reading changes, so an agent that has
  // stopped writing would leave its last reading on screen looking current.
  // The reading carries its own time; a clock of our own tells "now" from
  // "last seen" (agent.js `STALE_AFTER_S`, seven missed writes).
  property real nowS: Date.now() / 1000
  readonly property bool stale: live !== null && agentReady && Agent.isStale(live, nowS)
  readonly property int staleForS: stale && typeof live.t === "number"
    ? Math.round(nowS - live.t) : 0

  Timer {
    interval: 1000
    running: true
    repeat: true
    onTriggered: root.nowS = Date.now() / 1000
  }

  // ---- derived -------------------------------------------------------------
  readonly property string displayMode: setting("displayMode", "Index")
  // The agent's state, then the one the bar and the panel show: while the
  // index is "measuring…" its own "degraded" (an index under 70 on a window
  // still filling) is not shown; every real fault is (agent.js shownState).
  readonly property string liveState: Agent.netState(live, stale)
  readonly property var rawIndex: liveState !== "no-agent" && typeof live.index === "number"
    ? live.index : null
  readonly property string netState: Agent.shownState(liveState, measuring)
  // The index is shown once the agent has scored a minute lately (agent.js
  // scoredMinute), or the looks gave up; until then "measuring…", and the
  // gauge's colour and glyph stay neutral rather than jump with a window
  // still filling (100, 86, 100 in a first install's first minute).
  readonly property bool measuring: rawIndex !== null && !scoredKnown
  readonly property var index: measuring ? null : rawIndex

  // ---- has the agent scored a minute? ----------------------------------------------
  // Asked of the agent's history (`query --window 1h --resolution minute`)
  // once a source's index appears, and again every SCORED_LOOK_MS while it
  // has not, at most SCORED_LOOKS times; an answer that cannot be read, a
  // look whose process never started, or the last look, shows the index,
  // as before 0.3.2. Per source: a new source asks again, and a look of the
  // source before, still exiting, looks again for this one as it ends
  // (agent.js scoredAsk, scoredEnded, scoredReset).
  property var scoredGate: Agent.scoredState()
  property bool scoredKnown: false
  function resetScored() {
    Agent.scoredReset(root.scoredGate)
    root.scoredKnown = false
    scoredRetry.stop()
    if (scoredLook.running) scoredLook.running = false
  }
  function lookForScored() {
    if (root.rawIndex === null || root.source === "") return
    if (Agent.scoredAsk(root.scoredGate, root.readGen) !== "look") return
    scoredLook.gen = root.readGen
    scoredLook.out = ""
    scoredLook.exitedSeen = false
    scoredLook.command = root.agentCommand(["query", "--v", "1", "--window", "1h", "--resolution", "minute"])
    scoredLook.running = true
  }
  onRawIndexChanged: if (root.rawIndex !== null && !root.scoredKnown && !scoredRetry.running) root.lookForScored()
  Timer { id: scoredRetry; interval: Agent.SCORED_LOOK_MS; onTriggered: root.lookForScored() }
  function scoredLookEnded(code, started) {
    var doc = started && code === 0 ? Agent.parseDoc(scoredLook.out) : null
    scoredLook.out = ""
    var act = Agent.scoredEnded(root.scoredGate, { gen: scoredLook.gen, nowGen: root.readGen,
                                                   code: code, doc: doc })
    if (act === "show") root.scoredKnown = true
    else if (act === "retry") scoredRetry.restart()
    else if (act === "look") root.lookForScored()
  }
  Process {
    id: scoredLook
    property int gen: -1
    property string out: ""
    property bool exitedSeen: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: scoredLook.out = text
    }
    onExited: function (code, status) { scoredLook.exitedSeen = true; root.scoredLookEnded(code, true) }
    // A process that never started has no exit (Quickshell).
    onRunningChanged: if (!running && !scoredLook.exitedSeen) root.scoredLookEnded(-1, false)
  }
  // `typical_ms`, not `now_ms`: the same p75 fold, but withheld when the
  // whole window was lost, where `now_ms` keeps the anchor Responsiveness
  // scores against. The Overview reads it for the same reason.
  readonly property var lagNow: netState !== "no-agent" && live.lag
    && typeof live.lag.typical_ms === "number" ? live.lag.typical_ms : null

  // barForeground, not foreground: the bar keeps `foreground` pinned to the
  // theme's bar text for every transparency state, while `barForeground` is
  // the colour the bar itself paints with — theme text on the default bar,
  // the wallpaper-sampled contrast colour (omarchy-bar-text-color) once the
  // bar goes transparent. Reading `foreground` here pinned this widget to
  // the theme text over a light background, where nothing was visible.
  readonly property color okColor: bar ? bar.barForeground : Commons.Color.foreground
  // Warn is Tokyo Night's yellow, hardcoded: the shell's Color singleton has
  // no yellow, and a theme's own `yellow` is not a warning colour to borrow
  // (a monochrome theme maps it to a blue). On a transparent bar the shell has
  // already answered "what reads on this wallpaper" once and exposes the
  // answer as barForeground — the colour it paints the bar's text and icons
  // with — so the warn states read it, like the OK state.
  readonly property color amber: "#e0af68"
  readonly property color warnColor: {
    if (bar && bar.transparent) return bar.barForeground
    // On an opaque bar the background is known exactly: the theme's own. The
    // amber was picked for a dark bar and reads about 2:1 on a light theme's
    // (#12), so there the warn states take the bar's text colour too, and the
    // band's glyph carries the state.
    if (bar && !BarState.readable(amber, bar.background)) return bar.barForeground
    return amber
  }
  // Urgent is the bar's own alert colour — the same bar.urgent that
  // WidgetButton.activeColor reads, tuned through bar.active. The shell does
  // not adapt it on a transparent bar either: the down states carry their
  // own glyph and the outage timer.
  readonly property color urgentColor: bar ? bar.urgent : Commons.Color.urgent
  readonly property color stateColor: {
    if (netState === "no-agent" || netState === "paused") return okColor
    // A sign-in page is a gate, not a fault: warn, not urgent. Names not
    // resolving is the same tone — the line works; one service on it does not.
    if (netState === "captive" || netState === "dns-failing"
        || netState === "part-unreachable" || netState === "blocked") return warnColor
    if (Agent.isDown(netState)) return urgentColor
    if (netState === "degraded") return warnColor
    if (BarState.knownState(netState) === false) return warnColor
    if (index === null) return okColor
    if (index >= 80) return okColor
    if (index >= 50) return warnColor
    return urgentColor
  }

  // The index bands carry their own glyph, shown in every display mode, so
  // the band reads without colour — Icon only included. Shared with the
  // panel header through barstate.js, so the two cannot drift apart again.
  readonly property string glyph: BarState.stateGlyph(netState, index)

  function elapsed(since) {
    var s = Math.max(0, Math.round(root.nowS - since))
    var m = Math.floor(s / 60)
    return m > 0 ? m + "m" + (s % 60) + "s" : s + "s"
  }

  // The figure beside the glyph: score, lag or how long something has been
  // down; "" when the glyph says it all.
  // With nothing to read because a step of the person's is missing, the
  // bar says so beside its gauge ("Set up", "!") and its tooltip names the
  // step (agent.js waitingWords); while it only waits, nothing.
  readonly property var stepWords: agentReady ? null : Agent.waitingWords(agentStatus, source, engineState, autoState)
  readonly property string barLabel: {
    if (netState === "no-agent")
      return root.stepWords && root.stepWords.mark ? String(root.stepWords.mark) : ""
    if (netState === "captive" || netState === "paused")
      return ""
    var since = Agent.downSince(live, netState)
    if (Agent.isDown(netState) || netState === "dns-failing"
        || netState === "part-unreachable")
      return since ? elapsed(since) : ""
    if (displayMode === "Icon only") return ""
    if (displayMode === "Lag")
      return lagNow !== null ? Math.round(lagNow) + "ms" : "--"
    if (measuring) return "measuring\u2026"
    return index !== null ? String(index) : "--"
  }

  // The middle click's check, marked beside the figure while it runs and
  // for a few seconds after (Panel's barMark): no panel opens for it.
  readonly property string checkMark: panelLoader.item ? String(panelLoader.item.barMark || "") : ""
  readonly property string checkGlyph: {
    if (checkMark === "running") return "󰔟"   // nf-md-timer_sand
    if (checkMark === "done" || checkMark === "reused") return "󰄬"   // nf-md-check
    if (checkMark === "failed") return "󰀦"   // nf-md-alert
    return ""
  }
  readonly property string shownLabel: checkGlyph === "" ? barLabel
    : (barLabel === "" ? checkGlyph : barLabel + " " + checkGlyph)
  readonly property string barText: shownLabel === "" ? glyph : glyph + " " + shownLabel

  // ---- panel wiring (same shape contract as weather / vitals) --------------
  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
  }

  function togglePanel() {
    if (panelLoader.item && panelLoader.item.toggle) panelLoader.item.toggle()
  }

  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false

  function open() {
    if (panelLoader.item && panelLoader.item.openFromHotkey) panelLoader.item.openFromHotkey()
  }

  function close() {
    if (panelLoader.item && panelLoader.item.close) panelLoader.item.close()
  }

  readonly property bool popoutSwitchClosing: panelLoader.item
    ? panelLoader.item.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panelLoader.item) panelLoader.item.closeForPopoutSwitch()
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  // Why the width is measured here rather than left to the control:
  // BarIconButton is an *icon* button — it pins `fixedWidth` to a
  // single-glyph slot (27 px by default), so its implicitWidth is that slot
  // no matter what text it holds. Our text is variable ("󰓅 92", "󰓅 1024ms",
  // "󱚵 1m3s"), so the bar reserved one icon's worth of space and the text
  // painted straight over the neighbouring widget. Longest during an
  // outage, which is when it was noticed.
  //
  // TextMetrics measures the string against the same font without
  // rendering it, so the width can drive the slot with no binding loop
  // back through the glyph that is being laid out.
  TextMetrics {
    id: textWidth
    font.family: button.fontFamily
    font.pixelSize: button.fontSize
    text: root.barText
  }

  TextMetrics {
    id: labelWidth
    font.family: button.fontFamily
    font.pixelSize: button.fontSize
    text: root.shownLabel
  }

  // Whether this shell's BarIconButton has a label slot (4.5 on). Read once
  // the button exists; a Binding is the only way to write a property the
  // type may not declare without failing to load where it does not.
  property bool hasLabelSlot: false
  Binding {
    target: button
    property: "labelText"
    value: button.splitLabel ? root.shownLabel : ""
    when: root.hasLabelSlot
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    // #17: since the shell's 2026-10 icon normalisation (4.5), `text` is
    // drawn by OpticalGlyph, which scales its whole ink to one icon box, so
    // "󰓅 92" came out at half size. The same release added `labelText`, a
    // plain Text at the bar's font beside the glyph: the figure rides there
    // and only the glyph is scaled. Older shells have no such slot (assigning
    // it would stop the plugin loading), and draw `text` unscaled, so they
    // keep the combined string. A vertical bar keeps it too: its slot is the
    // bar's width, and a label beside the glyph would not fit.
    readonly property bool splitLabel: root.hasLabelSlot && !vertical
    text: splitLabel ? root.glyph : root.barText
    // Never narrower than a normal icon slot, so an icon-only display mode
    // still lines up with its neighbours.
    slotSize: {
      if (!splitLabel)
        return Math.max(Style.bar.iconSlot,
                        Math.ceil(textWidth.advanceWidth) + Style.space(10))
      if (root.shownLabel === "") return Style.bar.iconSlot
      return Math.max(Style.bar.iconSlot,
                      canvasSize + Style.space(4)
                      + Math.ceil(labelWidth.advanceWidth) + Style.space(10))
    }
    foreground: root.stateColor
    useActiveColor: false
    tooltipText: {
      if (root.noService) return "Nexthop: this bar does not reach Nexthop's service"
      if (root.stepWords) return root.stepWords.tip
      if (!root.live) return "Nexthop: waiting"
      if (root.stale) return "Nexthop: no data for " + root.staleForS + " s"
      var l = root.live
      var name = (l.link && l.link.ssid) || (l.route && l.route.iface) || ""
      var parts = [name, root.measuring ? "measuring\u2026"
        : (typeof l.index === "number" ? l.index + " " + (l.band || "") : "")]
      if (root.netState === "dns-failing")
        parts.push("Name lookups failing: most websites won't open")
      else if (BarState.knownState(root.netState) === false || root.netState === "blocked"
               || root.netState === "part-unreachable" || root.netState === "paused")
        parts.push(l.verdict || "")
      var legs = l.legs || {}
      if (legs.local && typeof legs.local.p50_ms === "number"
          && legs.wan && typeof legs.wan.p50_ms === "number")
        parts.push("local " + legs.local.p50_ms + " ms · "
                   + (l.vpn ? "tunnel " : "wan ") + legs.wan.p50_ms + " ms")
      if (l.vpn) parts.push("via VPN " + l.vpn.iface)
      if (root.checkMark === "running") parts.push("Speed check running")
      else if (root.checkMark === "done") parts.push("Speed check done")
      else if (root.checkMark === "reused")
        parts.push("No new check: a recent one was reused; it may be from another connection")
      else if (root.checkMark === "failed") parts.push("Speed check failed: the panel says why")
      return parts.filter(function(p) { return p && p.length }).join("\n")
    }

    onPressed: function(b) {
      if (b === Qt.MiddleButton) {
        // A speed check, the ordinary one that feeds Speed (Panel's
        // speedCheck), never the peak test. A stray middle click is the
        // easiest way to spend a phone's data by accident, so where a check
        // may cost (a hotspot, or checks allowed on metered links) the panel
        // opens on the Overview with the cost and asks for the press there;
        // where none can run, it opens and says why.
        if (panelLoader.item && panelLoader.item.middleClick)
          panelLoader.item.middleClick()
      } else {
        root.togglePanel()
      }
    }
  }
}
