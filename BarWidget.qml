import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "barstate.js" as BarState

// Nexthop's bar entry: the one always-visible surface. Colour carries the
// state — the number is detail, the colour is the verdict. Clicking opens
// the panel; middle-click asks the daemon for a peak speed test.
BarWidget {
  id: root
  moduleName: "io.github.x3me.nexthop"

  // ---- live state ----------------------------------------------------------
  //
  // The shell never opens a state file itself. `nexthop stream` performs a
  // bounded, non-blocking, no-follow, regular-file-only read and hands us
  // whole lines, so an oversized file, a FIFO or a symlink swapped in at
  // the predictable path is refused in a small short-lived process instead
  // of allocating or stalling inside the long-lived shell.
  // A URL, not a path: percent-encoded, so a space in the way becomes %20
  // and `cd` fails. Decode before it is used as a filesystem path.
  readonly property string pluginDir:
    decodeURIComponent(Qt.resolvedUrl(".").toString())
      .replace(/^file:\/\//, "").replace(/\/$/, "")

  // One reader serves the whole widget: the panel below is created by this
  // component and binds to these properties rather than opening anything
  // itself, so the shell runs a single helper, not one per surface.
  property var live: null
  property var recent: null
  property var appsData: null

  Process {
    id: stateStream
    running: true
    command: ["sh", "-c",
              'cd "$1" && exec python3 -m nexthopd.cli stream live apps recent',
              "sh", root.pluginDir]
    stdout: SplitParser {
      splitMarker: "\n"
      onRead: function (line) { root.applyStream(line) }
    }
    onExited: streamRestart.start()
  }

  // The reader dies with the daemon's package on an update; bring it back.
  Timer {
    id: streamRestart
    interval: 2000
    onTriggered: stateStream.running = true
  }

  // Each file has a known small size; a line past its bound is not ours.
  // live ~3 KB, apps ~8 KB, recent ~30 KB.
  function applyStream(line) {
    var sp = line ? line.indexOf(" ") : -1
    if (sp <= 0) return
    var key = line.slice(0, sp)
    if (line.length - sp - 1 > (key === "live" ? 262144 : 1048576)) return
    var v
    try { v = JSON.parse(line.slice(sp + 1)) } catch (e) { return }
    if (v === null || v === undefined) return
    if (key === "live") root.live = v
    else if (key === "apps") root.appsData = v
    else if (key === "recent") root.recent = v
  }

  // ---- freshness -----------------------------------------------------------
  //
  // The stream emits only when live.json changes, so a daemon that has
  // stopped writing — hung, or its reader gone — leaves the last snapshot
  // on screen looking current, and the bar would hold a number from an
  // hour ago as if it were now. The snapshot carries its own timestamp; a
  // clock of our own tells "current" from "last seen". Five seconds is ten
  // missed writes at 2 Hz. After a suspend the first tick can read stale
  // until the next write lands, which is honest for as long as it lasts.
  property real nowS: Date.now() / 1000
  readonly property int staleAfterS: 5
  readonly property bool stale: live !== null && typeof live.t === "number"
    && (nowS - live.t) > staleAfterS
  readonly property int staleForS: stale ? Math.round(nowS - live.t) : 0

  Timer {
    interval: 1000
    running: true
    repeat: true
    onTriggered: root.nowS = Date.now() / 1000
  }

  // ---- derived -------------------------------------------------------------
  readonly property string displayMode: setting("displayMode", "Index")
  readonly property string netState: !live || stale ? "no-daemon" : (live.state || "online")
  readonly property var index: !stale && live && live.index !== null && live.index !== undefined
    ? live.index : null
  // `typical`, not `now`: the same p75 fold, but withheld when the whole
  // window was lost, where `now` keeps the 1500 anchor Responsiveness scores
  // against. The Overview reads it for the same reason.
  readonly property var lagNow: !stale && live && live.lag
    && live.lag.typical !== undefined ? live.lag.typical : null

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
    // A sign-in page is a gate, not a fault: warn, not urgent. Names not
    // resolving is the same tone — the line works; one service on it does not.
    if (netState === "captive" || netState === "dns-failing") return warnColor
    if (netState === "local-down" || netState === "wan-down"
        || netState === "tunnel-down") return urgentColor
    if (netState === "degraded") return warnColor
    if (index === null) return okColor
    if (index >= 80) return okColor
    if (index >= 50) return warnColor
    return urgentColor
  }

  // The index bands carry their own glyph, shown in every display mode, so
  // the band reads without colour — Icon only included. Shared with the
  // panel header through barstate.js, so the two cannot drift apart again.
  readonly property string glyph: BarState.stateGlyph(netState, index)

  // The figure beside the glyph: score, lag or how long something has been
  // down; "" when the glyph says it all.
  readonly property string barLabel: {
    if (netState === "no-daemon" || netState === "captive") return ""
    if (netState === "local-down" || netState === "wan-down"
        || netState === "tunnel-down") {
      var since = live && live.down_since ? live.down_since : 0
      if (!since) return ""
      var s = Math.max(0, Math.round(Date.now() / 1000 - since))
      var m = Math.floor(s / 60)
      return m > 0 ? m + "m" + (s % 60) + "s" : s + "s"
    }
    if (netState === "dns-failing") {
      var began = live && live.lookups ? live.lookups.since : 0
      if (!began) return ""
      var d = Math.max(0, Math.round(Date.now() / 1000 - began))
      var dm = Math.floor(d / 60)
      return dm > 0 ? dm + "m" + (d % 60) + "s" : d + "s"
    }
    if (displayMode === "Icon only") return ""
    if (displayMode === "Lag")
      return lagNow !== null ? Math.round(lagNow) + "ms" : "--"
    return index !== null ? String(index) : "--"
  }

  readonly property string barText: barLabel === "" ? glyph : glyph + " " + barLabel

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

  // The path travels as a positional argument, never spliced into the
  // script — the same form every other Process here uses.
  Process {
    id: peakRequest
    command: ["sh", "-c", 'cd "$1" && exec python3 -m nexthopd.cli peak',
              "sh", root.pluginDir]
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
    text: root.barLabel
  }

  // Whether this shell's BarIconButton has a label slot (4.5 on). Read once
  // the button exists; a Binding is the only way to write a property the
  // type may not declare without failing to load where it does not.
  property bool hasLabelSlot: false
  Component.onCompleted: hasLabelSlot = ("labelText" in button)
  Binding {
    target: button
    property: "labelText"
    value: button.splitLabel ? root.barLabel : ""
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
      if (root.barLabel === "") return Style.bar.iconSlot
      return Math.max(Style.bar.iconSlot,
                      canvasSize + Style.space(4)
                      + Math.ceil(labelWidth.advanceWidth) + Style.space(10))
    }
    foreground: root.stateColor
    useActiveColor: false
    tooltipText: {
      if (!root.live) return "Nexthop: waiting for the daemon"
      if (root.stale) return "Nexthop: no data for " + root.staleForS + " s"
      var l = root.live
      var name = l.link && (l.link.ssid || l.link.name) || ""
      var parts = [name, (l.index !== null ? l.index + " " + l.band : "")]
      if (l.state === "dns-failing")
        parts.push("Name lookups failing: most websites won't open")
      if (l.local && l.local.p50 !== null && l.wan && l.wan.p50 !== null)
        parts.push("local " + l.local.p50 + " ms · "
                   + (l.vpn ? "tunnel " : "wan ") + l.wan.p50 + " ms")
      if (l.vpn) parts.push("via VPN " + l.vpn.iface)
      return parts.filter(function(p) { return p && p.length }).join("\n")
    }

    onPressed: function(b) {
      if (b === Qt.MiddleButton) {
        // The easiest way to spend a phone's data by accident: a stray
        // middle-click saturating the link. On a metered connection this
        // opens the panel instead, where the button asks twice.
        if (root.live && root.live.metered && root.live.metered.care)
          root.open()
        else
          peakRequest.running = true
      } else {
        root.togglePanel()
      }
    }
  }
}
