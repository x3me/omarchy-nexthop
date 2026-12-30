pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "readout.js" as Readout
import "format.js" as Fmt
import "agent.js" as Agent

// Speed: live throughput, the speed checks as paired bars, and the last
// peak test in full. The checks and the peak test are HopSense's agent's:
// the checks feed Speed, the peak test never does.
Column {
  id: tab

  required property var panel

  spacing: Style.space(12)

  Component.onCompleted: { panel.requestTests(); panel.requestModules() }

  readonly property var tests: panel.testsData && panel.testsData.tests
    ? panel.testsData.tests : []
  readonly property var contentTests: {
    var out = tests.filter(function(t) { return t.kind === "content" && t.ok })
    out.reverse()  // oldest first for the bars
    return out.slice(-12)
  }
  readonly property var lastPeak: {
    for (var i = 0; i < tests.length; i++)
      if (tests[i].kind === "peak" && tests[i].ok) return tests[i]
    return null
  }
  readonly property real bestRate: {
    var best = 0
    for (var i = 0; i < contentTests.length; i++) {
      best = Math.max(best, contentTests[i].down_mbps || 0)
      best = Math.max(best, contentTests[i].up_mbps || 0)
    }
    return Math.max(1, best)
  }


  // ---- live throughput ----------------------------------------------------
  Text {
    textFormat: Text.PlainText
    text: "LIVE THROUGHPUT · LAST 3 MIN"
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  // Download above the axis, upload mirrored below — the mockup's cluster
  // shape. Both directions share one scale so the asymmetry is honest.
  Canvas {
    id: flowChart
    width: parent.width
    height: Style.space(84)

    property real hoverX: -1
    onHoverXChanged: requestPaint()

    HoverHandler {
      onPointChanged: flowChart.hoverX = hovered ? point.position.x : -1
      onHoveredChanged: if (!hovered) flowChart.hoverX = -1
    }

    readonly property var pts: {
      var cut = Date.now() / 1000 - 180
      return tab.panel.recentPoints.filter(function(p) { return p.t >= cut })
    }
    onPtsChanged: requestPaint()
    onWidthChanged: requestPaint()

    onPaint: {
      var ctx = getContext("2d")
      ctx.reset()
      ctx.clearRect(0, 0, width, height)
      var mid = Math.round(height / 2)
      ctx.strokeStyle = Qt.rgba(tab.panel.fg.r, tab.panel.fg.g,
                                tab.panel.fg.b, 0.22)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, mid + 0.5)
      ctx.lineTo(width, mid + 0.5)
      ctx.stroke()

      var p = pts
      if (!p || p.length < 2) return
      var peak = 10 * 1024
      for (var i = 0; i < p.length; i++) {
        if (typeof p[i].down_bytes_per_s === "number") peak = Math.max(peak, p[i].down_bytes_per_s)
        if (typeof p[i].up_bytes_per_s === "number") peak = Math.max(peak, p[i].up_bytes_per_s)
      }
      peak *= 1.1
      var t0 = p[0].t, span = Math.max(1, p[p.length - 1].t - t0)
      var half = mid - 2

      function draw(key, up, tint) {
        var runs = [], cur = []
        for (var i = 0; i < p.length; i++) {
          var v = p[i][key]
          if (v === null || v === undefined) {
            if (cur.length > 1) runs.push(cur)
            cur = []
          } else {
            cur.push([(p[i].t - t0) * (width - 1) / span,
                      mid + (up ? -1 : 1) * half * Math.min(1, v / peak)])
          }
        }
        if (cur.length > 1) runs.push(cur)
        for (var r = 0; r < runs.length; r++) {
          var run = runs[r]
          ctx.beginPath()
          ctx.moveTo(run[0][0], mid)
          for (var j = 0; j < run.length; j++) ctx.lineTo(run[j][0], run[j][1])
          ctx.lineTo(run[run.length - 1][0], mid)
          ctx.closePath()
          ctx.fillStyle = Qt.rgba(tint.r, tint.g, tint.b, 0.2)
          ctx.fill()
          ctx.beginPath()
          for (j = 0; j < run.length; j++) {
            if (j === 0) ctx.moveTo(run[j][0], run[j][1])
            else ctx.lineTo(run[j][0], run[j][1])
          }
          ctx.strokeStyle = tint
          ctx.lineWidth = 1.4
          ctx.stroke()
        }
      }
      draw("down_bytes_per_s", true, Commons.Color.accent)
      draw("up_bytes_per_s", false, tab.panel.warnTone)

      // Top-of-scale label so the silhouette has magnitude.
      ctx.font = "10px " + tab.panel.fontFamily
      ctx.textBaseline = "top"
      ctx.fillStyle = tab.panel.dim
      ctx.fillText("\u2264 " + Fmt.rate(peak), 4, 3)

      if (hoverX >= 0) {
        var tAt = t0 + hoverX * span / (width - 1)
        var best = null, bestD = Infinity
        for (var h = 0; h < p.length; h++) {
          var d = Math.abs(p[h].t - tAt)
          if (d < bestD) { bestD = d; best = p[h] }
        }
        if (best) {
          var cx = (best.t - t0) * (width - 1) / span
          ctx.strokeStyle = Qt.rgba(tab.panel.fg.r, tab.panel.fg.g,
                                    tab.panel.fg.b, 0.4)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(cx + 0.5, 0)
          ctx.lineTo(cx + 0.5, height)
          ctx.stroke()
          var label = Qt.formatTime(new Date(best.t * 1000), "HH:mm:ss")
            + "  ·  \u2193 " + Fmt.rate(best.down_bytes_per_s)
            + "  ·  \u2191 " + Fmt.rate(best.up_bytes_per_s)
          Readout.draw(ctx, tab.panel.fontFamily, label, cx, width,
                       tab.panel.fg, Commons.Color.popups.background)
        }
      }
    }
  }

  Row {
    width: parent.width
    spacing: Style.space(14)
    readonly property real cell: (width - Style.space(14) * 3) / 4

    component BigStat: Column {
      property string label: ""
      property string value: ""
      property color tint: tab.panel.fg
      spacing: Style.space(3)
      Text {
        textFormat: Text.PlainText
        text: parent.label
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
        font.letterSpacing: 1
      }
      Text {
        textFormat: Text.PlainText
        text: parent.value
        color: parent.tint
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.title
        font.weight: Font.Medium
      }
    }

    BigStat {
      width: parent.cell
      label: "RECEIVING"
      tint: Commons.Color.accent
      value: Fmt.rate(tab.panel.live && tab.panel.live.rates
        ? tab.panel.live.rates.down_bytes_per_s : null)
    }
    BigStat {
      width: parent.cell
      label: "SENDING"
      tint: tab.panel.warnTone
      value: Fmt.rate(tab.panel.live && tab.panel.live.rates
        ? tab.panel.live.rates.up_bytes_per_s : null)
    }
    // Not ported: DOWNLOADED and UPLOADED, the totals since the daemon
    // started. The agent publishes rates, not totals.
  }

  PanelSeparator { width: parent.width }

  // ---- the speed checks' history ---------------------------------------------
  Item {
    width: parent.width
    height: historyLabel.implicitHeight

    Text {
      id: historyLabel
      textFormat: Text.PlainText
      text: "SPEED CHECKS"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: tab.contentTests.length + (tab.contentTests.length === 1 ? " check kept" : " checks kept")
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  // Each check's pair of bars, each carrying its figure in Mbps above it:
  // both where the slot has room, the download's alone where it has room
  // for one, and none where the checks are too many to label (then the
  // pair's hover says both, with its time).
  Item {
    width: parent.width
    height: Style.space(80) + figureMetrics.height
    visible: tab.contentTests.length > 0

    TextMetrics {
      id: figureMetrics
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.fontPx(0.75)
      text: "888"
    }

    Rectangle {
      anchors.bottom: parent.bottom
      width: parent.width
      height: 1
      color: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.15)
    }

    Row {
      anchors.fill: parent

      readonly property real slot: width / Math.max(1, tab.contentTests.length)

      Repeater {
        model: tab.contentTests

        Item {
          id: barSlot
          required property var modelData
          width: parent.slot
          height: parent.height
          // The bars' own height: the slot less a line for the figures.
          readonly property real plot: height - figureMetrics.height
          readonly property string downFig: Agent.mbpsFigure(modelData.down_mbps)
          readonly property string upFig: Agent.mbpsFigure(modelData.up_mbps)
          readonly property real downW: Math.min(Style.space(22), barSlot.width * 0.4)
          readonly property real upW: Math.min(Style.space(12), barSlot.width * 0.25)
          // Room for each figure: its own width, within the slot.
          readonly property bool bothFit: downLabel.implicitWidth + upLabel.implicitWidth + Style.space(4) <= barSlot.width
          readonly property bool downFits: downLabel.implicitWidth <= barSlot.width

          HoverHandler { id: barHover }
          PanelToolTip {
            id: barTip
            visible: barHover.hovered
            // Inside the panel's content, never past its edge (InfoMark
            // says why).
            width: Math.min(implicitWidth, Style.space(360),
                            tab.panel.contentArea ? tab.panel.contentArea.width : Style.space(360))
            x: {
              var want = (barSlot.width - barTip.width) / 2
              var b = tab.panel.contentArea
              if (!b || !barTip.visible) return want
              var at = barSlot.mapToItem(b, 0, 0)
              return Math.max(-at.x, Math.min(b.width - at.x - barTip.width, want))
            }
            text: (barSlot.downFig !== "" ? barSlot.downFig : "--") + " down \u00b7 "
              + (barSlot.upFig !== "" ? barSlot.upFig : "--") + " up Mbps \u00b7 "
              + Agent.hhmm(barSlot.modelData.ts)
          }

          // The pair sits centered in its slot with capped widths, so a
          // panel with two checks still reads as two paired results, not
          // four unrelated bars.
          Row {
            id: pair
            anchors.bottom: parent.bottom
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: Style.space(3)

            Rectangle {
              id: downBar
              anchors.bottom: parent.bottom
              width: barSlot.downW
              height: Math.max(2, barSlot.plot *
                (barSlot.modelData.down_mbps || 0) / tab.bestRate)
              color: Commons.Color.accent
            }
            Rectangle {
              id: upBar
              anchors.bottom: parent.bottom
              width: barSlot.upW
              height: Math.max(2, barSlot.plot *
                (barSlot.modelData.up_mbps || 0) / tab.bestRate)
              color: tab.panel.warnTone
            }
          }
          Text {
            id: downLabel
            objectName: "check-down-figure"
            visible: barSlot.downFig !== "" && barSlot.downFits
            textFormat: Text.PlainText
            text: barSlot.downFig
            color: Commons.Color.accent
            font: figureMetrics.font
            y: barSlot.height - downBar.height - implicitHeight
            x: barSlot.bothFit
              ? pair.x + downBar.width / 2 - implicitWidth / 2
              : (barSlot.width - implicitWidth) / 2
          }
          Text {
            id: upLabel
            objectName: "check-up-figure"
            visible: barSlot.upFig !== "" && barSlot.bothFit
            textFormat: Text.PlainText
            text: barSlot.upFig
            color: tab.panel.warnTone
            font: figureMetrics.font
            y: barSlot.height - upBar.height - implicitHeight
            x: Math.min(barSlot.width - implicitWidth,
              Math.max(downLabel.x + downLabel.implicitWidth + Style.space(4),
                       pair.x + downBar.width + pair.spacing + upBar.width / 2 - implicitWidth / 2))
          }
        }
      }
    }
  }

  Text {
    textFormat: Text.PlainText
    visible: tab.contentTests.length === 0
    text: "No speed checks yet — the first runs once the line has been quiet a while."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  PanelSeparator { width: parent.width }

  // ---- last peak ----------------------------------------------------------
  Item {
    width: parent.width
    height: peakLabel.implicitHeight

    Text {
      id: peakLabel
      textFormat: Text.PlainText
      text: tab.lastPeak
        ? "PEAK · " + new Date(tab.lastPeak.ts * 1000).toLocaleString(Qt.locale(), "d MMM HH:mm").toUpperCase()
        : "PEAK SPEED"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: "informational, not scored"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Grid {
    width: parent.width
    columns: 2
    columnSpacing: Style.space(24)
    rowSpacing: Style.space(6)
    visible: tab.lastPeak !== null

    readonly property real cell: (width - Style.space(24)) / 2
    readonly property var p: tab.lastPeak

    component KvRow: Item {
      property string k: ""
      property string v: ""
      property color vColor: tab.panel.fg
      height: kText.implicitHeight
      Text {
        id: kText
        textFormat: Text.PlainText
        text: parent.k
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
      Text {
        textFormat: Text.PlainText
        anchors.right: parent.right
        width: parent.width - kText.implicitWidth - Style.space(10)
        horizontalAlignment: Text.AlignRight
        elide: Text.ElideLeft
        text: parent.v
        color: parent.vColor
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
    }

    KvRow { width: parent.cell; k: "Download"
      v: parent.p ? (parent.p.down_mbps || 0).toFixed(1) + " Mbps" : "" }
    KvRow { width: parent.cell; k: "Upload"
      v: parent.p && parent.p.up_mbps ? parent.p.up_mbps.toFixed(1) + " Mbps" : "--" }
    // Not ported: the idle and loaded pings. HopSense's peak test keeps
    // no round trips.
    KvRow { width: parent.cell; k: "Data used"
      v: parent.p && parent.p.bytes ? (parent.p.bytes / 1e6).toFixed(0) + " MB" : "--" }
    KvRow { width: parent.cell; k: "Engine"
      v: parent.p && parent.p.engine ? parent.p.engine : "--" }
    KvRow { width: parent.cell; k: "Through"
      v: parent.p && parent.p.vpn ? "VPN " + parent.p.vpn : "the line" }
  }

  // Not ported: the peak test's server. The agent's runs to the speed
  // check's own host, and names no server.

  Text {
    textFormat: Text.PlainText
    visible: tab.lastPeak === null
    text: "No peak test yet."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  PanelSeparator { width: parent.width }

  // The peak test: its cost in the agent's own words (`modules --json`),
  // the button while the module is on, and what became of the last press
  // in the sentence the agent wrote for a person ("Three peak tests an hour
  // at most: the next can run at 14:05.").
  readonly property var peakModule: Agent.moduleOf(panel.modulesData, "peak")
  readonly property var peak: panel.peak
  // Beside the button whenever it can be pressed: what a press costs, the
  // agent's own sentence, or the caps every agent this plugin reads keeps
  // to while that has not been read. Never replaced by the last result,
  // which has a line of its own below.
  readonly property bool peakPressable: tab.panel.peakOn && !Agent.meteredCare(tab.panel.live)
  readonly property string peakLine: {
    if (!tab.panel.peakOn) {
      if (tab.peakModule && tab.peakModule.state === "unavailable")
        return "The peak test is not available on this computer."
      return "The peak test is off. Settings turns it on."
    }
    if (Agent.meteredCare(tab.panel.live))
      return "No peak test on a phone's hotspot: it would spend its mobile data."
    var cost = tab.peakModule && tab.peakModule.cost ? String(tab.peakModule.cost)
      : "Up to 400 MB down and 200 MB up a press."
    return "About ten seconds each way, only when you ask. " + cost
  }
  // What the last press is doing, or became: the agent's sentence for a
  // person ("Three peak tests an hour at most: the next can run at 14:05.").
  // The panel's own copy, not this tab's: bindings settle in their own
  // order, and this one can run before `tab.peak` has caught up.
  readonly property string peakStatus: {
    var p = tab.peakPressable ? tab.panel.peak : null
    if (!p) return ""
    if (p.running)
      return "Measuring the " + (p.phase === "upload" ? "upload" : "download") + "…"
    if (p.asked && p.waiting_for)
      return "Waiting for " + Agent.waitWords(p.waiting_for) + "."
    if (p.outcome && p.outcome.message) return String(p.outcome.message)
    return ""
  }

  Item {
    width: parent.width
    height: Math.max(peakText.implicitHeight, runButton.height)

    Text {
      id: peakText
      textFormat: Text.PlainText
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width - (runButton.visible ? runButton.width : 0) - Style.space(12)
      text: tab.peakLine
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      wrapMode: Text.WordWrap
    }

    Rectangle {
      id: runButton
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      visible: tab.peakPressable
      width: runText.implicitWidth + Style.space(24)
      height: Style.space(28)
      color: runHover.hovered
        ? Style.hoverFillFor(tab.panel.fg, Commons.Color.accent)
        : Style.normalFillFor(tab.panel.fg, Commons.Color.accent)
      border.width: Style.normalBorderWidth
      border.color: Style.normalBorderFor(tab.panel.fg, Commons.Color.accent)

      Text {
        id: runText
        textFormat: Text.PlainText
        anchors.centerIn: parent
        text: tab.peak && tab.peak.running ? "󰓅 Testing…"
          : tab.panel.peakBusy || tab.panel.peakPressed ? "󰓅 Waiting…"
          : "󰓅 Peak test"
        color: tab.panel.speedBusy ? tab.panel.dim : tab.panel.fg
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
      HoverHandler { id: runHover }
      TapHandler {
        // Never beside a speed check (Panel's runPeakTest refuses it too).
        enabled: !tab.panel.peakBusy && !tab.panel.speedBusy
        onTapped: tab.panel.runPeakTest()
      }
    }
  }

  Text {
    width: parent.width
    visible: text !== ""
    textFormat: Text.PlainText
    wrapMode: Text.WordWrap
    text: tab.peakStatus
    color: tab.panel.fg
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  // When a press ends, read the checks again so its row appears; and when a
  // speed check has really finished (the agent's newest check moved),
  // however it was asked for: a press's answer can come before its check
  // ends, when it waited or ran past the 45 s the server waits.
  readonly property bool peakBusy: tab.panel.peakBusy
  onPeakBusyChanged: if (!peakBusy) tab.panel.requestTests()
  readonly property var lastCheck: tab.panel.speed ? tab.panel.speed.last_ts : null
  onLastCheckChanged: if (lastCheck !== null && lastCheck !== undefined) tab.panel.requestTests()
}
