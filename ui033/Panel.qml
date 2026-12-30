pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls as QQC
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "barstate.js" as BarState
import "agent.js" as Agent

// The Nexthop panel: header verdict, seven tabs, one alive at a time.
//
// Every figure comes from this session's one source, Nexthop's own engine
// or HopSense's agent (the same program under two names), through its local
// read interface (local-v1): the bar entry that creates this panel owns the
// one `stream` reader, and short commands (`query`, `events`, `tests`,
// `modules`, `settings`, `peak`, `report`) run when a tab asks for history
// or the person acts, each naming the source. The panel never probes
// anything and never opens a file of theirs itself.
Panel {
  id: root
  moduleName: "io.github.x3me.nexthop"
  ipcTarget: "io.github.x3me.nexthop"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  // ---- palette -------------------------------------------------------------
  readonly property color fg: bar ? bar.foreground : Commons.Color.popups.text
  readonly property color dim: Commons.Color.muted
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property color okTone: "#9ece6a"
  readonly property color warnTone: "#e0af68"
  readonly property color modeTone: "#bb9af7"

  // Right-now congestion, the agent's `lag.pressure`: the fast channel the
  // index cannot be. Empty unless it is worth saying.
  readonly property string pressureSuffix: {
    var p = live && live.lag && live.lag.pressure ? live.lag.pressure : null
    if (!p || !p.state || p.state === "clear") return ""
    return " \u00b7 " + String(p.state).toUpperCase()
  }

  // Disclosure state for the panel's optional detail blocks. Lives here, not
  // on the tab, so moving between tabs does not fold them shut again. Resets
  // with the shell, which is the right lifetime for a view preference.
  property bool instrumentsExpanded: false
  property bool wanDetailOpen: false
  property bool underLoadExpanded: false
  // The Latency tab's window, here so the bar knows whether it draws from
  // the half hour (and the stream must carry it) or from the history.
  property string latencyWindow: "30m"

  // A newer Nexthop is published (the plugin's own daily check, which only
  // ever reports), or a newer HopSense agent is (the agent's own). Updating
  // stays with `omarchy plugin update`, which shows the diff and asks, and
  // with HopSense's own updater.
  readonly property bool pluginUpdateAvailable:
    !!(hostWidget && hostWidget.pluginUpdate === "behind")
  readonly property bool agentUpdateAvailable:
    !!(agentReady && source === "hopsense" && live.update && live.update.available === true)
  readonly property bool updateAvailable: pluginUpdateAvailable || agentUpdateAvailable

  function updateTip() {
    var parts = []
    if (pluginUpdateAvailable)
      parts.push("A newer version of Nexthop is published.\n\n"
        + "omarchy plugin update io.github.x3me.nexthop\n\n"
        + "That shows you what changed before applying it. "
        + "These checks can be turned off in the panel's Settings (the cog).")
    if (agentUpdateAvailable)
      parts.push("HopSense " + (live.update.latest || "") + " is available.\n\n"
        + "hopsense-agent update")
    return parts.join("\n\n")
  }

  function bandColor(idx) {
    if (idx === null || idx === undefined) return dim
    if (idx >= 80) return okTone
    if (idx >= 50) return warnTone
    return Commons.Color.urgent
  }

  // ---- where things are ----------------------------------------------------
  // Nexthop's own history from before 0.3.0. Left where it is; the panel
  // only asks whether the folder is there, for the switch-over note.
  readonly property string stateDir: {
    var base = Quickshell.env("XDG_STATE_HOME")
    if (!base || base.length === 0) base = Quickshell.env("HOME") + "/.local/state"
    return base + "/nexthop"
  }
  readonly property string homeDir: Quickshell.env("HOME") || ""
  function tildePath(p) {
    var h = root.homeDir
    return h && p.indexOf(h + "/") === 0 ? "~" + p.slice(h.length) : p
  }
  // The plugin's root, one up from the UI's folder (BarWidget says why).
  // A URL, not a path: percent-encoded, so decode before it is used as a
  // filesystem path — the same form BarWidget and Service use.
  readonly property string pluginDir:
    decodeURIComponent(Qt.resolvedUrl("..").toString())
      .replace(/^file:\/\//, "").replace(/\/$/, "")
  // Every call names this session's source (bin/agent's first argument),
  // and carries the bar entry's reset number: an answer that comes back
  // under another source, or another session, is thrown away.
  readonly property string source: hostWidget ? String(hostWidget.source || "") : ""
  readonly property int readGen: hostWidget ? hostWidget.readGen : 0
  function agentCommand(args) { return ["sh", root.pluginDir + "/bin/agent", root.source].concat(args) }
  onReadGenChanged: {
    root.writeQueue = []
    root.carrying = false
    root.planCarried = ""
    // A report asked under the source before is not copied, or said.
    root.reportState = ""
    root.reportGen = -1
    root.history = null
    root.historyWindow = ""
    root.testsData = null
    root.eventsData = null
    root.dayIndex = null
    root.weekIndex = null
    root.modulesData = null
    root.defaultsRanFor = ""
    // A speed check asked under the source before: its process stopped and
    // its answer never said (the agent runs a check it took either way), but
    // its slot kept until it has exited; nothing armed survives.
    Agent.speedReset(root.speedGate)
    root.clearBarAsk()
    if (speedAsk.running) speedAsk.running = false
    if (speedVerify.running) speedVerify.running = false
    root.meteredWanted = ""
    root.speedSaid = ""
    root.speedSync()
  }

  // ---- the agent's reading, through the bar entry ------------------------------
  readonly property var live: hostWidget ? hostWidget.live : null
  readonly property var recent: hostWidget ? hostWidget.recent : null
  readonly property var appsData: hostWidget ? hostWidget.appsData : null
  readonly property string agentStatus: hostWidget ? hostWidget.agentStatus : ""
  readonly property bool agentReady: agentStatus === "ok" && live !== null
  readonly property string agentVersion: agentReady ? String(live.agent_version || "") : ""
  // The bar entry keeps the clock; a reading it calls stale is history,
  // not a verdict, and the header must not present it as one. The tabs
  // keep drawing it — history is what they show anyway.
  readonly property bool stale: hostWidget ? hostWidget.stale === true : false
  readonly property int staleForS: hostWidget ? hostWidget.staleForS : 0
  readonly property string netState: hostWidget ? hostWidget.netState : "no-agent"

  readonly property var recentPoints: Agent.recentPoints(recent)
  // The panel's content, where a tab's (i) keeps its tooltip (InfoMark's
  // bounds).
  readonly property Item contentArea: bodyColumn
  // The index as the header shows it: none while stale, or while the agent
  // has not yet scored a minute (BarWidget's measuring).
  readonly property bool measuring: !!(hostWidget && hostWidget.measuring === true)
  readonly property var shownIndex: agentReady && !stale && !measuring && typeof live.index === "number"
    ? live.index : null

  // ---- what the stream should carry ------------------------------------------
  readonly property var tabNames: ["Overview", "Latency", "Speed", "Wi-Fi",
                                   "Apps", "Events", "Settings"]
  property int currentTab: 0
  // Each tab opens at its top.
  onCurrentTabChanged: tabScroll.contentY = 0

  // The height a tab may take below `top` (its place in the card) before it
  // scrolls: the card's cap on this screen, less what sits above. With no
  // screen known yet nothing is capped.
  function tabRoom(top) {
    var big = 100000
    var cap = panelCard.fittedContentHeight(big) - panelCard.verticalContentInset
    if (cap >= big - 1) return big
    return Math.max(Style.space(120), cap - top)
  }
  readonly property string currentTabName: tabNames[currentTab]
  // Every chart that draws the half hour: the Overview's path and its chart,
  // the Latency tab's two short windows, Speed's live throughput, Wi-Fi's
  // signal. Nothing while the panel is closed.
  readonly property bool wantsRecent: opened && agentReady
    && (currentTabName === "Overview" || currentTabName === "Speed"
        || currentTabName === "Wi-Fi"
        || (currentTabName === "Latency"
            && (latencyWindow === "5m" || latencyWindow === "30m")))
  readonly property bool wantsApps: opened && agentReady && currentTabName === "Apps"

  // ---- the plugin's own settings ---------------------------------------------
  // On the bar entry in ~/.config/omarchy/shell.json, written through the
  // host: the shell REPLACES the entry with what it is handed, so every key
  // is copied off `settings` and one replaced. Writes made this session ride
  // on top until the shell hands the entry back, so two in a row do not
  // undo each other.
  readonly property bool canWrite: !!(bar && bar.shell
    && typeof bar.shell.updateEntryInline === "function")
  property var settingsOverlay: ({})
  // An overlaid key the shell has handed back with the same value is done;
  // one it has not (an older shell that cannot write) stays for the session.
  onSettingsChanged: {
    var next = {}, kept = false
    for (var k in settingsOverlay) {
      if (settings && settings[k] === settingsOverlay[k]) continue
      next[k] = settingsOverlay[k]
      kept = true
    }
    settingsOverlay = kept ? next : ({})
    maybeCarry()
  }

  function settingOf(key, fallback) {
    if (Object.prototype.hasOwnProperty.call(root.settingsOverlay, key))
      return root.settingsOverlay[key]
    return root.setting(key, fallback)
  }

  function writeSetting(key, value) {
    var next = {}
    for (var o in root.settingsOverlay) next[o] = root.settingsOverlay[o]
    next[key] = value
    root.settingsOverlay = next
    if (!root.canWrite) return
    var s = root.settings
    // Writing from an absent settings object would hand back {id, key} and
    // drop every other setting the person has. Better nothing than that.
    if (!s || typeof s !== "object") return
    var id = "io.github.x3me.nexthop"
    var entry = { "id": id }
    for (var k in s) if (k !== "id") entry[k] = s[k]
    for (var n in next) entry[n] = next[n]
    root.bar.shell.updateEntryInline(id, entry)
  }

  // ---- what the bar shows ----------------------------------------------------------
  //
  // The widget's displayMode, written by the shell's own IPC: `omarchy-shell
  // shell setBarWidget <id> displayMode <json> {}`, which sets that one key
  // on this widget's entry and answers "ok" (else what went wrong). The
  // value is a JSON string, never a list (the IPC reads a bracketed
  // argument as several). Shown at once through the overlay; a write the
  // shell refused takes the overlay back and says why.
  readonly property var barShowsModes: ["Index", "Lag", "Icon only"]
  property string barShowsState: ""   // "" | saving | failed
  property string barShowsWhy: ""
  function setBarShows(mode) {
    if (root.barShowsModes.indexOf(mode) < 0 || barShowsProc.running) return
    if (mode === String(root.settingOf("displayMode", "Index"))) return
    var next = {}
    for (var o in root.settingsOverlay) next[o] = root.settingsOverlay[o]
    next.displayMode = mode
    root.settingsOverlay = next
    root.barShowsState = "saving"
    root.barShowsWhy = ""
    barShowsProc.out = ""
    barShowsProc.exitedSeen = false
    barShowsProc.command = ["omarchy-shell", "shell", "setBarWidget", "io.github.x3me.nexthop",
                            "displayMode", JSON.stringify(mode), "{}"]
    barShowsProc.running = true
  }
  function barShowsEnded(code) {
    var said = String(barShowsProc.out || "").trim()
    barShowsProc.out = ""
    if (code === 0 && said === "ok") { root.barShowsState = ""; return }
    var next = {}
    for (var o in root.settingsOverlay) if (o !== "displayMode") next[o] = root.settingsOverlay[o]
    root.settingsOverlay = next
    root.barShowsState = "failed"
    root.barShowsWhy = said !== "" && said.length < 120 ? said : "the shell did not take it"
  }
  Process {
    id: barShowsProc
    property string out: ""
    property bool exitedSeen: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: barShowsProc.out = text
    }
    onExited: function (code, status) { barShowsProc.exitedSeen = true; root.barShowsEnded(code) }
    // No omarchy-shell to start: no exit comes.
    onRunningChanged: if (!running && !barShowsProc.exitedSeen) root.barShowsEnded(-1)
  }

  // ---- reading the history ---------------------------------------------------------
  // One process per kind of read, so a slow week does not hold up the
  // checks list; a read asked for while its last is still running is run
  // again once it ends, with the newest arguments.
  // Each hands its output on as text, parsed where it is kept: a parsed
  // document passed through a signal comes out with its lists as QML
  // sequences, not arrays.
  component AgentRead: Process {
    id: rd
    property var pendingArgs: null
    property int askedGen: -1
    signal answered(string text)
    function ask(args) {
      if (root.source === "") return
      if (rd.running) { rd.pendingArgs = args; return }
      rd.askedGen = root.readGen
      rd.command = root.agentCommand(args)
      rd.running = true
    }
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: if (rd.askedGen === root.readGen) rd.answered(text)
    }
    onExited: {
      if (rd.pendingArgs === null) return
      var a = rd.pendingArgs
      rd.pendingArgs = null
      Qt.callLater(function () { rd.ask(a) })
    }
  }

  // Latency: longer windows. The document says the window it answers, so a
  // late answer for a window no longer shown is told apart.
  property var history: null
  property string historyWindow: ""
  property bool historyLoading: false
  readonly property var windowSeconds: ({ "6h": 21600, "24h": 86400, "7d": 604800 })

  function requestHistory(window) {
    if (!root.windowSeconds[window]) return
    root.historyLoading = true
    historyRead.ask(["query", "--v", "1", "--window", window,
                     "--resolution", window === "7d" ? "hour" : "minute"])
  }
  AgentRead {
    id: historyRead
    onAnswered: function (text) {
      var d = Agent.parseDoc(text)
      root.historyLoading = false
      if (!d) return
      var span = (d.to || 0) - (d.from || 0)
      for (var w in root.windowSeconds) {
        if (Math.abs(root.windowSeconds[w] - span) < 120) {
          root.history = d
          root.historyWindow = w
          return
        }
      }
    }
  }

  property var testsData: null
  function requestTests() { testsRead.ask(["tests", "--v", "1", "--limit", "24"]) }
  AgentRead {
    id: testsRead
    onAnswered: function (text) { var d = Agent.parseDoc(text); if (d) root.testsData = d }
  }

  property var eventsData: null
  function requestEvents() { eventsRead.ask(["events", "--v", "1", "--window", "24h"]) }
  AgentRead {
    id: eventsRead
    onAnswered: function (text) { var d = Agent.parseDoc(text); if (d) root.eventsData = d }
  }

  // The index a minute over the last day and an hour over the last week,
  // for the Events tab's two strips (HopSense 0.1.97 and later; an older
  // agent's rows have no index, and agent.js `hasIndex` then hides them).
  property var dayIndex: null
  property var weekIndex: null
  function requestIndexStrips() {
    dayRead.ask(["query", "--v", "1", "--window", "24h", "--resolution", "minute"])
    weekRead.ask(["query", "--v", "1", "--window", "7d", "--resolution", "hour"])
  }
  AgentRead {
    id: dayRead
    onAnswered: function (text) { var d = Agent.parseDoc(text); if (d) root.dayIndex = d }
  }
  AgentRead {
    id: weekRead
    onAnswered: function (text) { var d = Agent.parseDoc(text); if (d) root.weekIndex = d }
  }

  // The measurement modules and the person's choice for each.
  property var modulesData: null
  function requestModules() { modulesRead.ask(["modules", "list", "--json", "--v", "1"]) }
  AgentRead {
    id: modulesRead
    onAnswered: function (text) {
      var d = Agent.parseDoc(text)
      if (!d) return
      root.modulesData = d
      root.maybeDefaults()
    }
  }

  // ---- telling the agent ---------------------------------------------------------
  // Writes (a module switched, a setting, a peak test pressed) go one at a
  // time, in the order they were made.
  // A write made for one source is never run against another: the queue is
  // emptied when the source changes, and a write in flight then has its
  // follow-up dropped.
  property var writeQueue: []
  property var writeThen: null
  property int writeGen: -1
  property bool writing: false
  Process {
    id: writeProc
    onExited: function (code, status) {
      var then = root.writeThen
      var same = root.writeGen === root.readGen
      root.writeThen = null
      root.writing = false
      if (same && typeof then === "function") then(code)
      Qt.callLater(root.nextWrite)
    }
  }
  function agentWrite(args, then) {
    if (root.source === "") return
    root.writeQueue = root.writeQueue.concat([{ args: args, then: then || null, gen: root.readGen }])
    root.nextWrite()
  }
  function nextWrite() {
    if (root.writing || writeProc.running) return
    var q = root.writeQueue.filter(function (w) { return w.gen === root.readGen })
    if (q.length === 0) { root.writeQueue = []; return }
    var w = q[0]
    root.writeQueue = q.slice(1)
    root.writeThen = w.then
    root.writeGen = w.gen
    root.writing = true
    writeProc.command = root.agentCommand(w.args)
    writeProc.running = true
  }

  function setModule(name, on) {
    var args = on ? ["modules", "on", name, "--yes"] : ["modules", "off", name]
    root.agentWrite(args, function () { root.requestModules() })
  }
  function setAgentSetting(key, value) {
    // A change of metered checks is costed from the moment it is queued
    // until the reading says it (speedFree).
    if (key === "metered_checks") { root.meteredWanted = String(value); root.settleMetered() }
    root.agentWrite(["settings", "set", key, String(value)])
  }

  // ---- the plugin's defaults ------------------------------------------------------
  //
  // Under this plugin, the four modules Nexthop's own engine had (apps,
  // socket timing, the peak test, Wi-Fi drop reasons) start on: `modules
  // defaults nexthop` writes an `on` in Nexthop's name for each that nobody
  // has chosen yet. Safe to run at any time: the agent never writes it over
  // a choice, and a person's `off` outranks it everywhere, so a module
  // someone turned off stays off through every update and reinstall
  // (design/modules.md). Run once per agent version, remembered on the bar
  // entry, and whenever the agent says one of the four has no choice yet
  // (agent.js `defaultsDue`).
  property string defaultsRanFor: ""
  function maybeDefaults() {
    if (!root.agentReady || !root.modulesData) return
    var v = root.agentVersion
    if (!v || v === root.defaultsRanFor) return
    if (!Agent.defaultsDue(root.modulesData, v, root.settingOf("defaultsFor", ""))) return
    root.defaultsRanFor = v
    root.agentWrite(["modules", "defaults", "nexthop"], function (code) {
      if (code === 0) root.writeSetting("defaultsFor", v)
      root.requestModules()
    })
  }
  onAgentVersionChanged: if (agentVersion !== "") requestModules()

  // ---- the switch-over note --------------------------------------------------------
  //
  // For someone who ran Nexthop before 0.3.0: once, what changed. Shown
  // while Nexthop's old history folder is there and the note has not been
  // dismissed, remembered on the bar entry (`switchTold`).
  property string oldData: ""   // yes | no, once asked
  Process {
    id: oldDataProc
    // Nexthop 0.2's own files, not merely a folder of that name.
    command: ["sh", "-c", 'if [ -f "$1/history.db" ] || [ -f "$1/nexthopd.lock" ]; then echo yes; else echo no; fi',
              "sh", root.stateDir]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.oldData = String(text || "").trim() === "yes" ? "yes" : "no"
    }
  }
  property bool switchDismissed: false
  // Only once nexthopd is confirmed gone: while it runs, its history is
  // still being written, and no removal may be offered.
  readonly property bool switchNoteDue: agentReady && oldData === "yes"
    && !!(hostWidget && hostWidget.retired)
    && !switchDismissed && settingOf("switchTold", false) !== true
  readonly property var retireFacts: hostWidget ? hostWidget.retireFacts : null

  // The modules the plugin turned on, said once (the agent's own told flag,
  // shared with HopSense's own window: a person sees it on whichever they
  // open first).
  property bool toldDismissed: false
  readonly property bool toldLineDue: agentReady && !toldDismissed
    && !!(modulesData && modulesData.defaults && modulesData.defaults.told === false)
    && Agent.modulesLine(modulesData) !== ""

  // HopSense's own icon out of the bar in Nexthop's name (0.1.97's `modules
  // defaults nexthop` on a Linux desktop where nobody chose): said once,
  // remembered on the bar entry (`trayTold`). Show it is the person's on.
  property bool trayDismissed: false
  readonly property bool trayLineDue: agentReady && source === "hopsense" && Agent.trayHiddenByNexthop(live)
    && !trayDismissed && settingOf("trayTold", false) !== true
  function dismissTray() {
    root.trayDismissed = true
    root.writeSetting("trayTold", true)
  }
  function showTrayIcon() {
    root.setAgentSetting("tray_icon", "on")
    root.dismissTray()
  }
  // Got it: everything the card says, said.
  // The engine's receipt, said once to whoever reads Nexthop's engine
  // (since 0.3.3 it arrives with the plugin): what it is and where from,
  // how to turn it off and how to remove it, behind its (i); remembered on
  // the bar entry (`installTold`).
  property bool receiptDismissed: false
  readonly property bool receiptDue: agentReady && source === "engine" && !receiptDismissed
    && settingOf("installTold", false) !== true
  function dismissCard() {
    var tray = root.trayLineDue
    var receipt = root.receiptDue
    if (root.switchNoteDue) root.dismissSwitch()
    else if (root.toldLineDue) root.markTold()
    if (tray) root.dismissTray()
    if (receipt) { root.receiptDismissed = true; root.writeSetting("installTold", true) }
  }

  function dismissSwitch() {
    root.switchDismissed = true
    root.writeSetting("switchTold", true)
    if (root.toldLineDue) root.markTold()
  }
  function markTold() {
    root.toldDismissed = true
    root.agentWrite(["modules", "told", "nexthop"], function () { root.requestModules() })
  }

  // Nexthop's own settings that the engine now keeps: carried over once,
  // when the engine is first read with its settings, and only where it has
  // no value of its own (no 0.2 setting is written into HopSense). agent.js carryDue
  // says when and carryOver what; it is marked done only once every write
  // has succeeded, so a write that failed is tried again the next time the
  // engine is ready (a restart, a new source, the next shell). Driven by the
  // engine's readiness, never by the switch-over note: dismissing the note,
  // on HopSense or after a failed write, leaves the carry owed.
  // Asked whenever what it depends on changes (the engine ready, the
  // source, the engine's settings arriving, the bar entry's own) and once
  // the panel is made, already ready or not: a function called on those
  // changes, never a binding, which read the entry while the shell was
  // handing it over and looped at every shell start.
  property bool carrying: false
  // What of the plan this session's carry wrote, once every write of it
  // succeeded (agent.js planCarriedWords: "plan carried over", "upload plan
  // carried over"), else "": the switch-over note claims only that. A half
  // the engine already had is kept and not claimed.
  property string planCarried: ""
  // 0.2's speed checks off, carried as a 24-hour interval (agent.js
  // checksOffCarried), once every write of the carry succeeded: remembered
  // on the bar entry (`checksOffNote`), so the note still says it when the
  // carry ran with the panel closed and the shell restarted before it was
  // opened; said for the engine only.
  readonly property bool checksOffCarried: source === "engine" && settingOf("checksOffNote", false) === true
  readonly property bool liveHasSettings: !!(live && live.settings)
  function maybeCarry() {
    if (Agent.carryDue(root.agentReady, root.source, root.live ? root.live.settings : null,
                       root.settingOf("settingsCarried", false) === true))
      Qt.callLater(root.carryOverSettings)
  }
  onLiveHasSettingsChanged: maybeCarry()
  onSourceChanged: maybeCarry()
  function carryOverSettings() {
    if (!root.agentReady || !root.live.settings) return
    if (root.carrying || root.settingOf("settingsCarried", false) === true) return
    var old = {
      planDownMbps: root.setting("planDownMbps", 0),
      planUpMbps: root.setting("planUpMbps", 0),
      contentSpeedIntervalMin: root.setting("contentSpeedIntervalMin", 60),
      contentSpeed: root.setting("contentSpeed", true),
      meteredCare: root.setting("meteredCare", true),
    }
    var writes = Agent.carryOver(old, root.live.settings, root.source)
    if (writes === null) return
    if (writes.length === 0) { root.writeSetting("settingsCarried", true); return }
    root.carrying = true
    var left = writes.length
    var failed = false
    var planWords = Agent.planCarriedWords(writes)
    var offWords = Agent.checksOffCarried(writes, old)
    for (var i = 0; i < writes.length; i++) {
      root.agentWrite(["settings", "set", writes[i][0], String(writes[i][1])], function (code) {
        if (code !== 0) failed = true
        left -= 1
        if (left > 0) return
        root.carrying = false
        if (failed) return
        root.writeSetting("settingsCarried", true)
        root.planCarried = planWords
        if (offWords) root.writeSetting("checksOffNote", true)
      })
    }
  }

  onAgentReadyChanged: {
    if (!agentReady) return
    requestModules()
    if (!oldDataProc.running && oldData === "") oldDataProc.running = true
    maybeCarry()
  }
  Component.onCompleted: {
    console.info("nexthop: " + Agent.uiTag() + ", panel")
    if (agentReady) { requestModules(); oldDataProc.running = true }
    maybeCarry()
  }

  // ---- the peak test ---------------------------------------------------------------
  //
  // The agent runs it, within its own caps (at most 400 MB down and 200 MB
  // up a press, three an hour, 1.5 GB a day), never on a phone's hotspot or
  // a metered link, and answers in `live.modules.peak` with the sentence a
  // person is told. Present only while the module is on.
  readonly property var peak: agentReady && live.modules ? live.modules.peak : null
  readonly property bool peakOn: peak !== null && peak !== undefined
  readonly property bool peakBusy: peakOn && (peak.running === true || !!peak.asked)
  property bool peakPressed: false
  Timer { id: pressedReset; interval: 4000; onTriggered: root.peakPressed = false }

  function runPeakTest() {
    if (!root.agentReady) { root.showTab("Speed"); return }
    if (!root.peakOn || Agent.meteredCare(root.live)) { root.showTab("Speed"); return }
    // Never beside a speed check: two transfers would measure each other.
    if (root.peakBusy || root.peakPressed || root.speedBusy) return
    root.peakPressed = true
    pressedReset.restart()
    root.agentWrite(["peak", "--no-wait"])
  }

  // ---- the speed check, on a press --------------------------------------------------
  //
  // The ordinary check that feeds Speed, at most the agent's own
  // `check_max_bytes` (44 MB on a desktop), asked for through the agent's own
  // command (agent.js speedAskLines: its MCP server's run_speed_check) by a
  // client started on a press and ended by the answer. Not the write queue,
  // which the answer would hold for up to 45 s. One at a time, never beside a
  // peak test; the answer is believed only under the source it was asked of;
  // a check still waiting or running when the answer comes is shown from
  // live.speed, never asked for again.
  //
  // Whether a press runs at once or asks first is agent.js's gate
  // (speedPress, speedVerified, speedWrite, speedEnded): only a fresh
  // reading with metered checks off, off a hotspot, with no change of that
  // setting on its way from this panel, and the saved choice asked of the
  // agent and found off, runs on one press; the rest asks first. It is
  // asked again as the call is written. Each process holds its slot until
  // it has really exited, so a press under a new source waits for the old
  // one's end instead of taking its answer.
  readonly property var speed: agentReady && live.speed ? live.speed : null
  readonly property bool speedBusy: speedAsking
    || (!!speed && (speed.running === true || !!speed.asked))
  property var speedGate: Agent.speedState()
  property bool speedAsking: false     // a process of the gate's holds the slot
  property bool speedArmed: false      // the next press on the panel runs it
  property string speedSaid: ""
  // A `settings set metered_checks` this panel queued, until the reading
  // says the same (never on the command's exit): "on" | "off" | "".
  property string meteredWanted: ""
  readonly property var liveMetered: live && live.settings ? live.settings.metered_checks : undefined
  onLiveMeteredChanged: root.settleMetered()
  function settleMetered() {
    if (root.meteredWanted !== "" && root.liveMetered === (root.meteredWanted === "on")) root.meteredWanted = ""
  }
  readonly property bool speedFree: Agent.speedFree(live, stale, meteredWanted !== "")
  // An armed press belongs to the cost it was armed under.
  onSpeedFreeChanged: { root.speedGate.armedAt = 0; root.speedSync() }
  function speedSync() {
    root.speedAsking = root.speedGate.phase !== ""
    root.speedArmed = Agent.speedArmed(root.speedGate, Date.now())
    if (root.speedArmed) speedDisarm.restart()
    else speedDisarm.stop()
  }
  Timer { id: speedDisarm; interval: Agent.SPEED_ARM_MS; onTriggered: { root.speedGate.armedAt = 0; root.speedSync() } }
  Timer { id: speedSaidReset; interval: 60000; onTriggered: root.speedSaid = "" }
  // The server answers within 45 s of the call; past a minute it is not
  // believed and its client is stopped (its slot freed by its exit).
  Timer {
    id: speedAskCap
    interval: 60000
    onTriggered: if (speedAsk.running) { root.speedGate.abandoned = true; speedAsk.running = false }
  }

  // A press of Speed check, or (`fromBar`) the bar's middle click or the
  // IPC's speedTest. From the bar, a check that cannot run here, or one that
  // must be asked for first, opens the panel's Overview, where the reason or
  // the cost is said; the bar only ever arms, and the second press is the
  // person's, there.
  function speedCheck(fromBar) {
    var act = Agent.speedPress(root.speedGate, {
      fromBar: fromBar, now: Date.now(), ready: root.agentReady, care: Agent.meteredCare(root.live),
      busy: (!!root.speed && (root.speed.running === true || !!root.speed.asked)) || root.peakBusy || root.peakPressed,
      free: root.speedFree, gen: root.readGen
    })
    root.speedAct(act)
  }
  function speedAct(act) {
    if (act === "show" || act === "arm-show") root.showTab("Overview")
    if (act === "verify") {
      speedVerify.out = ""
      speedVerify.gen = root.readGen
      speedVerify.exitedSeen = false
      speedVerify.command = root.agentCommand(["settings", "get", "metered_checks"])
      speedVerify.running = true
    } else if (act === "ask") {
      root.speedSaid = ""
      speedSaidReset.stop()
      speedAsk.out = ""
      speedAsk.gen = root.readGen
      speedAsk.exitedSeen = false
      speedAsk.command = root.agentCommand(["mcp"])
      speedAsk.stdinEnabled = true
      speedAsk.running = true
      speedAskCap.restart()
    }
    root.speedSync()
  }
  function middleClick() { root.speedCheck(true) }

  // The middle click's own check, which opens no panel: the bar shows a
  // small mark while it runs and, for BAR_MARK_MS after, whether it was
  // done or failed (agent.js barMarkOf, from the call's answer and
  // live.speed). Only a check the bar asked for, never one the panel's
  // button or the agent's schedule ran.
  property var barAsk: ({ on: false, answer: "", checkOk: null, askedAt: null })
  readonly property string barMark: Agent.barMarkOf(barAsk, speed)
  function clearBarAsk() { root.barAsk = { on: false, answer: "", checkOk: null, askedAt: null } }
  // Out of the binding's own change: the next event turn, and only while
  // the same request is still the one replaced (a newer press survives).
  function clearReplaced(asked) {
    Qt.callLater(function () {
      if (root.barAsk.on && root.barAsk.askedAt === asked && root.barSeen === "replaced") root.clearBarAsk()
    })
  }
  onBarMarkChanged: {
    if (barMark === "done" || barMark === "failed" || barMark === "reused") barMarkClear.restart()
    else barMarkClear.stop()
  }
  Timer { id: barMarkClear; interval: Agent.BAR_MARK_MS; onTriggered: root.clearBarAsk() }
  // An answer that came while the check still waited or ran: followed by
  // its own request's time in live.speed (agent.js barAskSeen). Another
  // request in its place clears the mark at once, one gone from sight for
  // BAR_LOST_MS clears it too, as not known; nothing is asked again.
  readonly property string barSeen: barAsk.on && (barAsk.answer === "running" || barAsk.answer === "waiting")
    ? Agent.barAskSeen(barAsk.askedAt, speed) : ""
  onBarSeenChanged: {
    if (barSeen === "replaced") { barLost.stop(); root.clearReplaced(barAsk.askedAt) }
    else if (barSeen === "missing") barLost.restart()
    else barLost.stop()
  }
  Timer { id: barLost; interval: Agent.BAR_LOST_MS; onTriggered: if (root.barSeen === "missing") root.clearBarAsk() }

  // The saved choice, from the source itself: `metered_checks off` or not.
  Process {
    id: speedVerify
    property string out: ""
    property int gen: -1
    property bool exitedSeen: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: speedVerify.out = text
    }
    onExited: function (code, status) {
      speedVerify.exitedSeen = true
      root.speedVerifyEnded(code)
    }
    // A process that never started has no exit (Quickshell): it is an
    // answer of nothing, and the press asks first.
    onRunningChanged: if (!running && !speedVerify.exitedSeen) root.speedVerifyEnded(-1)
  }
  function speedVerifyEnded(code) {
    var act = Agent.speedVerified(root.speedGate, {
      code: code, text: speedVerify.out, gen: speedVerify.gen, nowGen: root.readGen,
      free: root.speedFree, now: Date.now()
    })
    speedVerify.out = ""
    root.speedAct(act)
  }

  Process {
    id: speedAsk
    property string out: ""
    property int gen: -1
    property bool exitedSeen: false
    stdinEnabled: true
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: speedAsk.out = text
    }
    onRunningChanged: {
      if (!running) {
        // Never started: no exit will come, so the slot is freed here.
        if (!speedAsk.exitedSeen) root.speedAskEnded(true)
        return
      }
      // Asked again as the call is written: the source the press was made
      // under, and, for a one-click press, that it still costs nothing.
      var act = Agent.speedWrite(root.speedGate, { nowGen: root.readGen, free: root.speedFree, now: Date.now() })
      if (act !== "write") {
        speedAsk.stdinEnabled = false
        speedAsk.running = false
        if (act === "stop-arm") root.showTab("Overview")
        root.speedSync()
        return
      }
      speedAsk.write(Agent.speedAskLines(Agent.UI_RELEASE))
      // The end of its input is what ends the server, once it has answered.
      speedAsk.stdinEnabled = false
      // A check the bar's middle click asked for on one press: marked there.
      if (root.speedGate.fromBar && !root.speedGate.confirmed)
        root.barAsk = { on: true, answer: "", checkOk: null, askedAt: null }
    }
    onExited: function (code, status) {
      speedAsk.exitedSeen = true
      root.speedAskEnded(false)
    }
  }
  function speedAskEnded(failedToStart) {
    speedAskCap.stop()
    var said = Agent.speedEnded(root.speedGate, speedAsk.gen)
    var out = speedAsk.out
    speedAsk.out = ""
    var ans = failedToStart ? null : Agent.speedAnswer(out)
    if (root.barAsk.on && root.barAsk.answer === "") {
      if (said) root.barAsk = { on: true, answer: ans ? ans.result : "error", checkOk: ans ? ans.checkOk : null,
                                askedAt: ans ? ans.askedAt : null }
      else root.clearBarAsk()
    }
    if (said) {
      root.speedSaid = Agent.speedWords(ans)
      if (root.speedSaid !== "") speedSaidReset.restart()
      root.requestTests()
    }
    root.speedSync()
  }

  // A plain-text summary of the last 24 hours on the clipboard, for an ISP
  // ticket: the agent writes it, wl-copy carries it.
  // Read first, under the source it was asked of, and copied only if that
  // is still the source and the report came back whole, asked again as
  // wl-copy starts (the source can change between the request and the
  // start): a report started before a switch never reaches the clipboard,
  // and a switch says nothing about it. The tab says Copied only once
  // wl-copy has taken it.
  property string reportState: ""   // "" | copying | copied | failed
  property int reportGen: -1
  function copyReport() {
    if (root.source === "" || reportRead.running || copyProc.running) return
    root.reportGen = root.readGen
    root.reportState = "copying"
    reportRead.command = root.agentCommand(["report", "--text", "--hours", "24"])
    reportRead.running = true
  }
  Process {
    id: reportRead
    property string out: ""
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: reportRead.out = text
    }
    onExited: function (code, status) {
      if (root.reportGen !== root.readGen) return
      if (!Agent.reportCopyable(code, reportRead.out, root.reportGen, root.readGen)) {
        root.reportState = "failed"
        return
      }
      copyProc.text = reportRead.out
      copyProc.stdinEnabled = true
      copyProc.running = true
    }
  }
  Process {
    id: copyProc
    property string text: ""
    command: ["wl-copy"]
    stdinEnabled: true
    onRunningChanged: {
      if (!running) return
      var text = Agent.clipboardText(copyProc.text, root.reportGen, root.readGen)
      copyProc.text = ""
      // Another source by now: stopped before it has read a byte, so the
      // clipboard keeps what it had.
      if (text === null) { copyProc.running = false; return }
      copyProc.write(text)
      copyProc.stdinEnabled = false
    }
    onExited: function (code, status) {
      copyProc.text = ""
      if (root.reportGen !== root.readGen) return
      root.reportState = code === 0 ? "copied" : "failed"
    }
  }

  // ---- open / close --------------------------------------------------------
  function open() {
    root.controller.show()
    setCenterHoverRevealSuppressed(false)
  }

  function openFromHotkey() {
    root.controller.show()
    Qt.callLater(function() {
      if (root.opened) setCenterHoverRevealSuppressed(true)
    })
  }

  function close() {
    // Hide first, and never the other way round. This used to call the bar
    // before hiding, so when 4.0.3 made that call throw, the exception took
    // the hide with it: the panel could not be closed by click, hotkey, IPC
    // or a popout switch, and a KeyboardPanel's dismissal layer covers the
    // whole screen. What the user can see must not depend on a host call we
    // do not own.
    root.controller.hide()
    setCenterHoverRevealSuppressed(false)
  }

  function toggle() { root.opened ? root.close() : root.openFromHotkey() }

  function showTab(name) {
    // "Setup" was the tab's name until 0.3.1; a keybinding that names it
    // still reaches it.
    var i = root.tabNames.indexOf(name === "Setup" ? "Settings" : name)
    if (i >= 0) root.currentTab = i
    root.openFromHotkey()
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  // 4.0.3 hands third-party widgets a PluginBarApi facade where this is a
  // readonly property fed by a setter; the property still answers `in`, so
  // asking whether it exists says nothing about whether it can be written.
  function setCenterHoverRevealSuppressed(value) {
    if (root.bar && typeof root.bar.setCenterHoverRevealSuppressed === "function")
      root.bar.setCenterHoverRevealSuppressed(value)
    else if (root.bar && "centerHoverRevealSuppressed" in root.bar)
      root.bar.centerHoverRevealSuppressed = value
  }

  onOpenedChanged: {
    if (opened) Qt.callLater(function() {
      if (keyCatcher) keyCatcher.forceActiveFocus()
    })
  }

  // ---- tabs ----------------------------------------------------------------
  // Setup carries a glyph rather than a word: it is a destination you visit
  // rarely, and giving it an equal seventh of the strip would cost the six
  // tabs that are read constantly. Its name stays in tabNames so the IPC
  // route (`showTab Setup`) and the arrow keys treat it like any other.
  readonly property int setupTab: tabNames.length - 1

  IpcHandler {
    target: root.ipcTarget
    function open(): void { root.openFromHotkey() }
    function close(): void { root.close() }
    function show(): void { root.openFromHotkey() }
    function hide(): void { root.close() }
    function toggle(): void { root.toggle() }
    function speedTest(): void { root.speedCheck(true) }
    function showTab(name: string): void { root.showTab(name) }
  }

  // ---- surface -------------------------------------------------------------
  KeyboardPanel {
    id: panelCard
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panelCard.fittedContentWidth(Style.space(524))
    contentHeight: panelCard.fittedContentHeight(bodyColumn.implicitHeight)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }

      Keys.onPressed: function(event) {
        // Left/right walk the tab strip; 1-6 jump straight to a tab (Setup,
        // the seventh, has no digit — it is reached by arrow, click or IPC).
        if (event.key === Qt.Key_Left) {
          root.currentTab = (root.currentTab + root.tabNames.length - 1) % root.tabNames.length
          event.accepted = true
        } else if (event.key === Qt.Key_Right) {
          root.currentTab = (root.currentTab + 1) % root.tabNames.length
          event.accepted = true
        } else if (event.key >= Qt.Key_1 && event.key <= Qt.Key_6) {
          root.currentTab = event.key - Qt.Key_1
          event.accepted = true
        }
      }

      Column {
        id: bodyColumn
        width: parent.width
        spacing: Style.space(12)

        // ---- header: identity + verdict ---------------------------------
        Item {
          width: parent.width
          height: Math.max(headerLeft.implicitHeight, headerRight.implicitHeight)

          Row {
            id: headerLeft
            spacing: Style.space(10)

            Text {
              textFormat: Text.PlainText
              // The bar entry's glyph, from the same function (barstate.js).
              text: BarState.stateGlyph(root.netState, root.shownIndex)
              color: root.bandColor(root.shownIndex)
              font.family: root.fontFamily
              font.pixelSize: Style.fontPx(1.6)
              anchors.verticalCenter: parent.verticalCenter
            }

            Column {
              spacing: Style.space(2)
              anchors.verticalCenter: parent.verticalCenter

              Text {
                textFormat: Text.PlainText
                text: {
                  if (!root.agentReady) return "Nexthop"
                  var l = root.live
                  // The network's name is the agent's, cleaned to one line;
                  // plain text all the same, since a neighbour chooses it.
                  var name = (l.link && l.link.ssid) || (l.route && l.route.iface) || ""
                  if (name) return name
                  // The link is gone, so there is no network to name. The
                  // app's own name sat here reading like a network called
                  // Nexthop; say what is true instead.
                  return Agent.isDown(root.netState) ? "No network" : "Nexthop"
                }
                color: root.fg
                font.family: root.fontFamily
                font.pixelSize: Style.font.heading
                font.weight: Font.Bold
              }
              Row {
                spacing: Style.space(6)

                Text {
                  textFormat: Text.PlainText
                  text: {
                    if (root.hostWidget && root.hostWidget.noService) return "NO SERVICE"
                    var waiting = Agent.waitingWords(root.agentStatus, root.source,
                      root.hostWidget ? root.hostWidget.engineState : "",
                      root.hostWidget ? root.hostWidget.autoState : "")
                    if (waiting && !root.agentReady) return waiting.head
                    if (!root.agentReady) return "WAITING"
                    if (root.stale) return "NO DATA FOR " + root.staleForS + " S"
                    var s = root.netState
                    var l = root.live
                    if (s === "captive") return "SIGN-IN REQUIRED"
                    if (s === "dns-failing") return "NAME LOOKUPS FAILING"
                    if (s === "local-down") return "ROUTER UNREACHABLE"
                    if (s === "wan-down") return "NO INTERNET · ROUTER OK"
                    // Through a VPN it is the tunnel that went silent; nothing
                    // here may say the internet, or the ISP, did.
                    if (s === "tunnel-down") return "VPN DOWN · ROUTER OK"
                    if (s === "no-route") return "NO NETWORK"
                    if (s === "paused") return "PAUSED"
                    // States this plugin has no words of its own for: the
                    // agent's own verdict, as local-v1 asks of a reader.
                    if (s === "part-unreachable" || s === "blocked"
                        || !BarState.knownState(s))
                      return String(l.verdict || s).toUpperCase()
                    // The index is a weakest-link score whose slowest
                    // component can pin it, so it answers "how has this
                    // connection been" and not "is it bad right now".
                    // Queueing answers the second, and only earns a word
                    // here when it has one to say — clear adds nothing, so
                    // the common case costs no space at all.
                    // Until the agent has scored a minute (BarWidget's
                    // measuring), the index rests on a window still filling.
                    if (root.measuring) return "MEASURING\u2026"
                    var band = String(l.band || "").toUpperCase()
                    return band + root.pressureSuffix
                  }
                  color: root.stale || (!root.agentReady && root.agentStatus !== "")
                    ? root.warnTone
                    : (root.agentReady && root.netState !== "online"
                       ? Commons.Color.urgent : root.dim)
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.letterSpacing: 1
                }

                // The internet probes go through a VPN. In the mode colour
                // rather than the verdict's, and only while the verdict is
                // an ordinary band — a down state already says VPN itself.
                // Beside it, whose reading this is when it is not Nexthop's
                // own engine.
                Text {
                  readonly property bool vpn: !!(root.agentReady && root.live && root.live.vpn && !root.stale
                              && root.netState !== "tunnel-down"
                              && root.netState !== "local-down")
                  readonly property bool hopsense: root.agentReady && root.source === "hopsense"
                  visible: vpn || hopsense
                  textFormat: Text.PlainText
                  text: (vpn ? "· VIA VPN" : "") + (vpn && hopsense ? " " : "")
                    + (hopsense ? "· FROM HOPSENSE" : "")
                  color: root.modeTone
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.letterSpacing: 1
                }

                // A newer version exists. Deliberately the quietest thing
                // that can still be found: one dim glyph beside the verdict,
                // the command on hover, and nothing that acts on its own.
                // Same grammar as the bench glyph on the Overview.
                Text {
                  visible: root.updateAvailable
                  textFormat: Text.PlainText
                  text: "󰚰"   // nf-md-update
                  color: root.dim
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  anchors.verticalCenter: parent.verticalCenter

                  HoverHandler { id: updateHover }
                  PanelToolTip {
                    visible: updateHover.hovered && root.updateAvailable
                    text: root.updateTip()
                  }
                }
              }
            }
          }

          Item {
            id: headerRight
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: indexText.implicitWidth + experienceLabel.implicitWidth
              + Style.space(8)
            height: indexText.implicitHeight

            Text {
              id: indexText
              textFormat: Text.PlainText
              anchors.right: parent.right
              text: root.shownIndex !== null ? String(root.shownIndex) : "--"
              color: root.bandColor(root.shownIndex)
              font.family: root.fontFamily
              font.pixelSize: Style.fontPx(2.4)
              font.weight: Font.Bold
            }
            // On the number's baseline rather than under it — the label is
            // one word, and a whole row of header for it was dead space.
            Text {
              id: experienceLabel
              textFormat: Text.PlainText
              anchors.right: indexText.left
              anchors.rightMargin: Style.space(8)
              anchors.baseline: indexText.baseline
              text: "EXPERIENCE"
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              font.letterSpacing: 1
            }
          }
        }

        // ---- no agent, or one that does not fit -------------------------
        AgentCard {
          id: agentCard
          width: parent.width
          panel: root
          visible: agentCard.shown
          height: visible ? implicitHeight : 0
        }

        // ---- told once ----------------------------------------------------
        SwitchCard {
          width: parent.width
          panel: root
          visible: root.switchNoteDue || root.toldLineDue || root.trayLineDue || root.receiptDue
          height: visible ? implicitHeight : 0
        }

        // ---- tab strip ---------------------------------------------------
        Row {
          width: parent.width
          spacing: Style.space(6)
          visible: root.agentReady
          height: visible ? implicitHeight : 0

          Repeater {
            model: root.tabNames

            Rectangle {
              id: tabButton
              required property string modelData
              required property int index
              readonly property bool selected: root.currentTab === index

              readonly property bool isSetup: index === root.setupTab
              readonly property real setupWidth: Style.space(34)

              width: isSetup ? setupWidth
                : (parent.width - Style.space(6) * (root.tabNames.length - 1)
                   - setupWidth) / (root.tabNames.length - 1)
              height: Style.space(26)
              color: selected
                ? Style.selectedFillFor(root.fg, Commons.Color.accent)
                : (tabHover.hovered
                   ? Style.hoverFillFor(root.fg, Commons.Color.accent)
                   : Style.normalFillFor(root.fg, Commons.Color.accent))
              border.width: selected ? 0 : Style.normalBorderWidth
              border.color: Style.normalBorderFor(root.fg, Commons.Color.accent)

              Text {
                textFormat: Text.PlainText
                anchors.centerIn: parent
                text: tabButton.isSetup ? "󰒓" : tabButton.modelData  // nf-md-cog
                color: tabButton.selected ? root.fg : root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
              }

              HoverHandler { id: tabHover }
              TapHandler { onTapped: root.currentTab = tabButton.index }
              // A glyph does not name itself.
              PanelToolTip {
                visible: tabButton.isSetup && tabHover.hovered
                text: "Settings"
              }
            }
          }
        }

        PanelSeparator { width: parent.width; visible: root.agentReady }

        // ---- the selected tab -------------------------------------------
        // A tab taller than the room the screen leaves the card scrolls,
        // under a header and tab strip that stay put; the shell caps the
        // card at its screen and would crop the rest (the expanded Latency
        // tab is 914 px, and a 1920x1200 screen at 1.25 leaves about 880).
        // The shell's own pattern, as its weather and clock panels: a
        // Flickable, StopAtBounds, interactive only while it has to be.
        Flickable {
          id: tabScroll
          objectName: "tabScroll"
          width: parent.width
          height: Math.min(contentHeight, root.tabRoom(y))
          contentWidth: width
          contentHeight: tabLoader.height
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height
          visible: tabLoader.active
          onContentHeightChanged: returnToBounds()

          QQC.ScrollBar.vertical: QQC.ScrollBar { policy: QQC.ScrollBar.AsNeeded }

          Loader {
            id: tabLoader
            width: tabScroll.width
            active: root.opened && root.agentReady
            sourceComponent: [overviewTab, latencyTab, speedTab, wifiTab,
                              appsTab, eventsTab, settingsTab][root.currentTab]
          }
        }
      }
    }
  }

  Component { id: overviewTab; OverviewTab { panel: root } }
  Component { id: latencyTab; LatencyTab { panel: root } }
  Component { id: speedTab; SpeedTab { panel: root } }
  Component { id: wifiTab; WifiTab { panel: root } }
  Component { id: appsTab; AppsTab { panel: root } }
  Component { id: eventsTab; EventsTab { panel: root } }
  Component { id: settingsTab; SettingsTab { panel: root } }
}
