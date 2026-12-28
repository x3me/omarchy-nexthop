pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "agent.js" as Agent

// Latency in detail: window picker, the two-leg chart at full height, and
// the per-leg statistics table.
Column {
  id: tab

  required property var panel

  spacing: Style.space(12)

  // The stats-table vocabulary, declared once for every table in this tab.
  // There were three identical copies of these three components, scoped
  // inside their own Grid, plus three formatters differing only in which
  // dash they printed for a missing value — the "fix it everywhere" trap
  // readout.js already sprang once. A missing figure is the em dash
  // throughout now, which is the panel's own grammar for "no value".
  component StatHead: Text {
    textFormat: Text.PlainText
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
    horizontalAlignment: Text.AlignRight
  }
  component StatName: Text {
    textFormat: Text.PlainText
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }
  component StatVal: Text {
    textFormat: Text.PlainText
    color: tab.panel.fg
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
    horizontalAlignment: Text.AlignRight
  }

  function ms(v) {
    return v === null || v === undefined ? "\u2014" : v.toFixed(1) + " ms"
  }
  // local-v1 gives loss in percent of what was sent, 0 to 100.
  function pct(v) {
    return v === null || v === undefined ? "\u2014" : v.toFixed(2) + " %"
  }

  // Not ported: Nexthop graded latency under load (bufferbloat, A+ to F)
  // from its peak test's idle and loaded pings. HopSense's peak test keeps
  // no round trips, so there is nothing to grade, and the block is gone
  // rather than asking for a test that would never fill it. "While you
  // were using it", below, is the agent's own load window.

  // The kernel's timing for the machine's own TCP connections, the agent's
  // `sockets` module: null while the module is off, and its figures null
  // while fewer than three connections qualify — the agent publishes no
  // distribution drawn from a handful of sockets.
  readonly property var sockets: Agent.socketsOf(panel.live, panel.appsData)
  readonly property bool socketsMeasured: !!(sockets && typeof sockets.rtt_p50_ms === "number")

  readonly property string socketsNote: {
    if (!socketsMeasured) return ""
    var q = sockets.queue_p50_ms
    var head = "Measured from your own traffic, no probe. "
    if (q === null || q === undefined) return head
    // Deliberately a claim about the ABSOLUTE delay, not its share of the
    // round trip: a socket to another continent is mostly distance, and
    // saying "almost none of it is queueing" there would be false.
    if (q < 10) return head + "Queueing is a few milliseconds at most, so "
      + "nothing on the path is holding your traffic up. The rest of each "
      + "round trip is distance to the servers themselves."
    if (q < 30) return head + "There is real queueing on the path now \u2014 "
      + "enough for a video call to start feeling it while something else "
      + "is downloading."
    return head + "Queueing dominates what your apps feel. Something on the "
      + "path is holding packets \u2014 the legs above say which side of the "
      + "router it is on."
  }

  // The bench's counts, behind the heading's (i): how many feed the score,
  // wait in reserve, or are set aside for losing probes. The face says only
  // what a person reads, "Internet probes".
  readonly property string instrumentTip: {
    var ins = panel.live && panel.live.instruments ? panel.live.instruments : []
    var why = "Two probes feed the score at a time, re-ranked every five minutes on loss "
      + "and tail stability: one bad target cannot poison the number."
    if (!ins.length) return "Not measured yet.\n\n" + why
    var scored = 0, quarantined = 0
    for (var i = 0; i < ins.length; i++) {
      if (ins[i].active) scored++
      else if (ins[i].quarantined) quarantined++
    }
    var parts = [scored + " scored"]
    var standby = ins.length - scored - quarantined
    if (standby > 0) parts.push(standby + " on standby")
    if (quarantined > 0) parts.push(quarantined + " set aside for losses")
    return parts.join(" \u00b7 ") + "\n\n" + why
  }

  // The idle/loaded split over the agent's load window (`lag.load`). Its
  // loaded figures are null until ten probes have landed while busy.
  readonly property var underLoad: {
    var l = panel.live && panel.live.lag ? panel.live.lag.load : null
    if (!l || typeof l.loaded_p50_ms !== "number") return null
    return l
  }

  // Collapsed, this line is the block: typical and worst while the link was
  // actually carrying traffic, which is the pair the headline 30 s window
  // averages away.
  readonly property string underLoadSummary: {
    var u = underLoad
    if (!u) return "NOT YET MEASURED"
    var p50 = typeof u.loaded_p50_ms === "number" ? Math.round(u.loaded_p50_ms) : null
    var p95 = typeof u.loaded_p95_ms === "number" ? Math.round(u.loaded_p95_ms) : null
    if (p50 === null) return "NOT YET MEASURED"
    var out = p50 + " MS TYPICAL"
    if (p95 !== null) out += " \u00b7 " + p95 + " WORST"
    return out
  }

  readonly property string underLoadNote: {
    var u = underLoad
    if (!u) return ""
    var parts = []
    if (typeof u.loaded_samples === "number")
      parts.push(u.loaded_samples + " of "
        + (u.loaded_samples + (u.idle_samples || 0)) + " probes landed while "
        + "the link was carrying traffic")
    // Depth is what everyone reports. Duration is what you feel after the
    // download has finished, and it is the half nobody shows.
    if (typeof u.drain_ms === "number") {
      var secs = (u.drain_ms / 1000).toFixed(1)
      parts.push(u.drain_settled
        ? "The queue drained " + secs + "\u00a0s after traffic stopped"
        : "Still above its quiet level " + secs + "\u00a0s after traffic stopped")
    }
    return parts.join(". ") + "."
  }

  // 7d is a week of the hours the agent folds and keeps for a year; 6h and
  // 24h are its minutes.
  readonly property var windows: ["5m", "30m", "6h", "24h", "7d"]
  readonly property string window: panel.latencyWindow

  // 5m/30m paint straight from the stream's half hour; longer windows ask
  // the history.
  function isRecent(w) { return w === "5m" || w === "30m" }
  readonly property bool fromRecent: isRecent(window)

  // Asked of `window` itself, never of `fromRecent`: the handler can run
  // before that binding has caught up, and 30M to 6H then asked nothing
  // and drew an empty chart.
  onWindowChanged: if (!isRecent(window)) panel.requestHistory(window)
  Component.onCompleted: if (!isRecent(window)) panel.requestHistory(window)

  readonly property var chartPoints: {
    if (fromRecent) {
      var pts = panel.recentPoints
      if (window === "5m") {
        var cut = Date.now() / 1000 - 300
        pts = pts.filter(function(p) { return p.t >= cut })
      }
      return pts
    }
    if (panel.historyWindow !== window) return []
    // Rows as `recent`-shaped points (agent.js), a break where none was
    // measured. `vpn` is per row: most of its minutes went through a
    // tunnel, and none of that is the ISP line's.
    return Agent.historyPoints(panel.history)
  }

  Row {
    spacing: Style.space(5)

    Repeater {
      model: tab.windows

      Rectangle {
        id: pill
        required property string modelData
        readonly property bool selected: tab.window === modelData

        width: pillLabel.implicitWidth + Style.space(22)
        height: Style.space(22)
        color: selected
          ? Style.selectedFillFor(tab.panel.fg, Commons.Color.accent)
          : (pillHover.hovered
             ? Style.hoverFillFor(tab.panel.fg, Commons.Color.accent)
             : Style.normalFillFor(tab.panel.fg, Commons.Color.accent))
        border.width: selected ? 0 : Style.normalBorderWidth
        border.color: Style.normalBorderFor(tab.panel.fg, Commons.Color.accent)

        Text {
          id: pillLabel
          textFormat: Text.PlainText
          anchors.centerIn: parent
          text: pill.modelData.toUpperCase()
          color: pill.selected ? tab.panel.fg : tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
        }
        HoverHandler { id: pillHover }
        TapHandler { onTapped: tab.panel.latencyWindow = pill.modelData }
      }
    }
  }

  Text {
    textFormat: Text.PlainText
    visible: !tab.fromRecent && tab.panel.historyLoading
    text: "loading…"
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  LegChart {
    id: latencyChart
    width: parent.width
    height: Style.space(140)
    points: tab.chartPoints
    wanColor: Commons.Color.accent
    localColor: tab.panel.dim
    minScaleMs: 10
    showScale: true
    fontFamily: tab.panel.fontFamily
  }

  // A Flow, not a Row: with the tunnel's entry the three ran past the
  // card's edge (a 24 h window that saw the VPN once).
  Flow {
    width: parent.width
    spacing: Style.space(12)

    component LegendEntry: Row {
      property color tint: "white"
      property string label: ""
      // `steps`: the loss ticks' four steps (LossSwatch), not one swatch.
      property bool steps: false
      property var fills: null
      spacing: Style.space(6)
      Rectangle {
        visible: !parent.steps
        width: Style.space(10); height: 2
        color: parent.tint
        anchors.verticalCenter: parent.verticalCenter
      }
      LossSwatch {
        visible: parent.steps
        fills: parent.fills
        anchors.verticalCenter: parent.verticalCenter
      }
      Text {
        textFormat: Text.PlainText
        text: parent.label
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
        anchors.verticalCenter: parent.verticalCenter
      }
    }

    LegendEntry { tint: Commons.Color.accent; label: "wan leg (router → internet)" }
    LegendEntry {
      tint: "#bb9af7"; label: "tunnel (router → VPN → internet)"
      visible: {
        var pts = tab.chartPoints || []
        for (var i = 0; i < pts.length; i++) if (pts[i] && pts[i].vpn) return true
        return false
      }
    }
    LegendEntry { tint: tab.panel.dim; label: "local leg (you → router)" }
    LegendEntry { label: "packet loss"; steps: true; fills: latencyChart.lossFills }
  }

  PanelSeparator { width: parent.width }

  // Stats table: rows of metric, local, wan — the agent's live window, 30 s.
  Grid {
    width: parent.width
    columns: 3
    columnSpacing: Style.space(14)
    rowSpacing: Style.space(6)

    readonly property real cell: (width - Style.space(14) * 2) / 3
    readonly property var legs: tab.panel.live && tab.panel.live.legs ? tab.panel.live.legs : null
    readonly property var local: legs ? legs.local : null
    readonly property var wan: legs ? legs.wan : null


    StatHead { width: parent.cell; text: "LAST 30 S" ; horizontalAlignment: Text.AlignLeft }
    StatHead { width: parent.cell; text: "LOCAL LEG" }
    StatHead { width: parent.cell; text: "WAN LEG" }

    StatName { width: parent.cell; text: "median" }
    StatVal { width: parent.cell; text: tab.ms(parent.local ? parent.local.p50_ms : null) }
    StatVal { width: parent.cell; text: tab.ms(parent.wan ? parent.wan.p50_ms : null) }

    StatName { width: parent.cell; text: "p95" }
    StatVal { width: parent.cell; text: tab.ms(parent.local ? parent.local.p95_ms : null) }
    StatVal { width: parent.cell; text: tab.ms(parent.wan ? parent.wan.p95_ms : null) }

    StatName { width: parent.cell; text: "worst" }
    StatVal { width: parent.cell; text: tab.ms(parent.local ? parent.local.max_ms : null) }
    StatVal { width: parent.cell; text: tab.ms(parent.wan ? parent.wan.max_ms : null) }

    StatName { width: parent.cell; text: "jitter" }
    StatVal { width: parent.cell; text: tab.ms(parent.local ? parent.local.jitter_ms : null) }
    StatVal { width: parent.cell; text: tab.ms(parent.wan ? parent.wan.jitter_ms : null) }

    StatName { width: parent.cell; text: "loss" }
    StatVal {
      width: parent.cell
      text: tab.pct(parent.local ? parent.local.loss_pct : null)
      color: parent.local && parent.local.loss_pct > 0 ? tab.panel.warnTone : tab.panel.fg
    }
    StatVal {
      width: parent.cell
      text: tab.pct(parent.wan ? parent.wan.loss_pct : null)
      color: parent.wan && parent.wan.loss_pct > 0 ? tab.panel.warnTone : tab.panel.fg
    }
  }

  PanelSeparator { width: parent.width }

  // ---- what the machine's own connections are experiencing ----------------
  // The table above is our probe. This is the kernel's own timing for the
  // user's real TCP traffic to their real destinations: no probe, no
  // privilege. `floor` is the lowest round trip each path has ever shown, so
  // "queueing" is the delay left once distance is divided out — which is the
  // only figure that compares a socket next door with one on another
  // continent.
  Text {
    textFormat: Text.PlainText
    text: "AS YOUR APPS SEE IT"
      + (tab.socketsMeasured ? " \u00b7 " + tab.sockets.sockets + " CONNECTIONS" : "")
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  Text {
    textFormat: Text.PlainText
    visible: !tab.socketsMeasured
    width: parent.width
    wrapMode: Text.WordWrap
    text: tab.sockets
      ? "Not enough measured connections yet. This fills in once a few "
        + "apps are talking over TCP."
      : "Off. Settings turns on Timing as your apps see it."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  Grid {
    width: parent.width
    visible: tab.socketsMeasured
    columns: 3
    columnSpacing: Style.space(14)
    rowSpacing: Style.space(6)

    readonly property real cell: (width - Style.space(14) * 2) / 3
    readonly property var s: tab.sockets


    StatHead { width: parent.cell; text: "TCP, LIVE"; horizontalAlignment: Text.AlignLeft }
    StatHead { width: parent.cell; text: "TYPICAL" }
    StatHead { width: parent.cell; text: "WORST" }

    StatName { width: parent.cell; text: "round trip" }
    StatVal { width: parent.cell; text: tab.ms(parent.s ? parent.s.rtt_p50_ms : null) }
    StatVal { width: parent.cell; text: tab.ms(parent.s ? parent.s.rtt_p95_ms : null) }

    // Queueing is the round trip less the path's floor (the lowest round
    // trip each path has shown), the floor itself behind the (i).
    Row {
      width: parent.cell
      spacing: Style.space(6)
      StatName { text: "queueing" }
      InfoMark {
        objectName: "queue-info"
        bounds: tab.panel.contentArea
        anchors.verticalCenter: parent.verticalCenter
        dimColor: tab.panel.dim
        hotColor: tab.panel.fg
        tip: "The round trip less the path's floor, the lowest round trip each path has "
          + "shown (" + tab.ms(tab.sockets ? tab.sockets.floor_p50_ms : null) + " typical): "
          + "the delay left once distance is taken out."
      }
    }
    StatVal {
      width: parent.cell
      text: tab.ms(parent.s ? parent.s.queue_p50_ms : null)
      color: parent.s && parent.s.queue_p50_ms > 30 ? tab.panel.warnTone : tab.panel.fg
    }
    StatVal {
      width: parent.cell
      text: tab.ms(parent.s ? parent.s.queue_p95_ms : null)
      color: parent.s && parent.s.queue_p95_ms > 60 ? tab.panel.warnTone : tab.panel.fg
    }
  }

  Text {
    textFormat: Text.PlainText
    visible: tab.socketsMeasured
    width: parent.width
    wrapMode: Text.WordWrap
    text: tab.socketsNote
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  PanelSeparator { width: parent.width }

  // Folded shut by default: four rows and a paragraph is a lot of the tab's
  // height for something that only matters when you are asking which probe
  // produced the number. The header still reports the count, and the whole
  // row is the control — no separate button, no extra line.
  Item {
    width: parent.width
    height: instHeader.implicitHeight

    Text {
      id: instHeader
      textFormat: Text.PlainText
      text: "INTERNET PROBES"
      color: instHover.hovered ? tab.panel.fg : tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    InfoMark {
      objectName: "probes-info"
      bounds: tab.panel.contentArea
      x: instHeader.implicitWidth + Style.space(8)
      anchors.verticalCenter: instHeader.verticalCenter
      tip: tab.instrumentTip
      dimColor: tab.panel.dim
      hotColor: tab.panel.fg
    }

    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      anchors.verticalCenter: instHeader.verticalCenter
      // nf-md-chevron_down / nf-md-chevron_right
      text: tab.panel.instrumentsExpanded ? "\u{f0140}" : "\u{f0142}"
      color: instHover.hovered ? tab.panel.fg : tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }

    HoverHandler { id: instHover }
    TapHandler {
      onTapped: tab.panel.instrumentsExpanded = !tab.panel.instrumentsExpanded
    }
  }

  // The bench: the two with the fewest losses and steadiest tails hold
  // the seats and feed the score; the rest idle at a tenth of the rate.
  Column {
    width: parent.width
    visible: tab.panel.instrumentsExpanded
    height: visible ? implicitHeight : 0
    spacing: Style.space(6)

    Repeater {
      model: tab.panel.live && tab.panel.live.instruments
        ? tab.panel.live.instruments : []

      Row {
        id: instRow
        required property var modelData
        width: parent.width
        spacing: Style.space(8)

        Rectangle {
          width: Style.space(5)
          height: Style.space(5)
          color: instRow.modelData.active ? tab.panel.okTone : tab.panel.dim
          anchors.verticalCenter: parent.verticalCenter
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width - Style.space(5) - Style.space(60)
            - Style.space(56) - Style.space(74) - Style.space(8) * 4
          text: instRow.modelData.kind + " \u00b7 " + instRow.modelData.target
          color: tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
          elide: Text.ElideMiddle
        }
        Text {
          textFormat: Text.PlainText
          width: Style.space(60)
          horizontalAlignment: Text.AlignRight
          text: typeof instRow.modelData.p50_ms === "number"
            ? instRow.modelData.p50_ms.toFixed(1) + " ms" : "--"
          color: tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
        }
        Text {
          textFormat: Text.PlainText
          width: Style.space(56)
          horizontalAlignment: Text.AlignRight
          text: {
            var l = instRow.modelData.loss_pct
            return typeof l === "number" ? l.toFixed(1) + "%" : "--"
          }
          color: instRow.modelData.loss_pct ? tab.panel.warnTone : tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
        }
        Text {
          textFormat: Text.PlainText
          width: Style.space(74)
          horizontalAlignment: Text.AlignRight
          text: instRow.modelData.active ? "scored"
            : instRow.modelData.quarantined ? "quarantined" : "standby"
          color: instRow.modelData.active ? tab.panel.okTone : tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
        }
      }
    }
  }


  // ---- under load, from the traffic you were already sending -------------
  // This needs no test: every probe carries whether the link was busy when
  // it landed, so the same samples answer both "how bad does it get while
  // in use" and "how fast does it recover" without generating a byte.
  PanelSeparator { width: parent.width; visible: !!tab.underLoad }

  // Folded shut like the bench above it: adding a table and a note pushed
  // the tab past the panel's height again, and the collapsed line already
  // carries the two numbers worth reading.
  Item {
    width: parent.width
    visible: !!tab.underLoad
    height: visible ? ulHeader.implicitHeight : 0

    Text {
      id: ulHeader
      textFormat: Text.PlainText
      text: "WHILE YOU WERE USING IT \u00b7 " + (tab.panel.underLoadExpanded
        ? "LAST 5 MIN" : tab.underLoadSummary)
      color: ulHover.hovered ? tab.panel.fg : tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      anchors.verticalCenter: ulHeader.verticalCenter
      text: tab.panel.underLoadExpanded ? "\u{f0140}" : "\u{f0142}"
      color: ulHover.hovered ? tab.panel.fg : tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
    HoverHandler { id: ulHover }
    TapHandler {
      onTapped: tab.panel.underLoadExpanded = !tab.panel.underLoadExpanded
    }
  }

  Grid {
    width: parent.width
    visible: !!tab.underLoad && tab.panel.underLoadExpanded
    height: visible ? implicitHeight : 0
    columns: 3
    columnSpacing: Style.space(14)
    rowSpacing: Style.space(6)

    readonly property real cell: (width - Style.space(14) * 2) / 3
    readonly property var u: tab.underLoad


    StatHead { width: parent.cell; text: "PROBES"; horizontalAlignment: Text.AlignLeft }
    StatHead { width: parent.cell; text: "TYPICAL" }
    StatHead { width: parent.cell; text: "WORST" }

    StatName { width: parent.cell; text: "while busy" }
    StatVal {
      width: parent.cell
      text: tab.ms(parent.u ? parent.u.loaded_p50_ms : null)
    }
    // Scoped to the samples taken under load, so a short burst is not
    // averaged away by the quiet either side of it — which is what the
    // headline 30 s window does to it.
    StatVal {
      width: parent.cell
      text: tab.ms(parent.u ? parent.u.loaded_p95_ms : null)
      color: parent.u && parent.u.loaded_p95_ms > 100
        ? tab.panel.warnTone : tab.panel.fg
    }

    StatName { width: parent.cell; text: "while quiet" }
    StatVal {
      width: parent.cell
      text: tab.ms(parent.u ? parent.u.idle_p50_ms : null)
    }
    StatVal { width: parent.cell; text: "\u2014" }
  }

  Text {
    textFormat: Text.PlainText
    visible: !!tab.underLoad && tab.panel.underLoadExpanded
    width: parent.width
    wrapMode: Text.WordWrap
    text: tab.underLoadNote
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }
}
