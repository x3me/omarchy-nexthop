pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "readout.js" as Readout
import "agent.js" as Agent

// The local leg in detail: signal on a labelled scale, link facts, and the
// airtime counters that explain "signal looks fine but Wi-Fi feels slow".
Column {
  id: tab

  required property var panel

  Component.onCompleted: panel.requestEvents()

  // How long a link event lasted, as the row's right-hand column says it.
  // Named so test/events_fold.js can run it: an inline binding is reached by
  // nothing but the eye.
  function linkDuration(e) {
    // Closed without its end being seen (the computer slept, the agent
    // stopped): the stored end is no measurement (#9).
    if (e.end_unseen) return "unknown"
    if (!e.ended_ts || e.ended_ts === e.ts) return ""
    // The Events tab's words for a length, so one drop reads the same on
    // both ("for 1 m" rounded 83 s away and read as a metre).
    var s = e.ended_ts - e.ts
    if (s < 60) return "for " + s + "s"
    if (s < 3600) return "for " + Math.floor(s / 60) + "m " + (s % 60) + "s"
    return "for " + Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
  }

  // The driver's count of failed sends since this connection began, as it
  // reports it (agent.js failedSends): a count, never a share of frames
  // sent, which the kernel counts in other units.
  function failedWords(st) { return Agent.failedSends(st) }

  readonly property var linkEvents: {
    var all = panel.eventsData && panel.eventsData.events
      ? panel.eventsData.events : []
    var kinds = {"roam": 1, "kick": 1, "drop": 1, "associate": 1, "disassociate": 1,
                 "rate-drop": 1, "channel-change": 1, "band-change": 1}
    var cut = Date.now() / 1000 - 86400
    var out = []
    // Newest first: the agent lists a window's events oldest first.
    for (var i = all.length - 1; i >= 0 && out.length < 6; i--)
      if (kinds[Agent.linkKind(all[i])] && all[i].ts >= cut) out.push(all[i])
    return out
  }

  // Every change of access point inside the chart window, with who ended
  // the previous association, as the agent's `kicks` module heard it: a
  // roam was this machine's choice, a kick the access point's, a drop a
  // link that fell over (agent.js `linkKind`).
  readonly property var roamMarks: {
    var all = panel.eventsData && panel.eventsData.events
      ? panel.eventsData.events : []
    var kinds = {"roam": 1, "kick": 1, "drop": 1}
    var cut = Date.now() / 1000 - 1800
    var out = []
    for (var i = 0; i < all.length; i++) {
      var k = Agent.linkKind(all[i])
      if (kinds[k] && all[i].ts >= cut) out.push({ts: all[i].ts, kind: k})
    }
    return out
  }

  readonly property var link: panel.live ? panel.live.link : null
  readonly property var route: panel.live ? panel.live.route : null
  readonly property var station: link ? link.station : null
  readonly property bool isWifi: link && link.kind === "wifi"

  spacing: Style.space(12)

  Text {
    textFormat: Text.PlainText
    visible: !tab.isWifi
    text: tab.link && tab.link.kind === "ethernet"
      ? "Wired connection — no radio to report on. The local leg lives on the Latency tab."
      : "Not connected."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
    wrapMode: Text.WordWrap
    width: parent.width
  }

  // ---- signal -------------------------------------------------------------
  Column {
    width: parent.width
    visible: tab.isWifi
    spacing: Style.space(12)

    Text {
      textFormat: Text.PlainText
      text: "THE LOCAL LEG · THIS MACHINE TO THE ROUTER"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }

    Row {
      width: parent.width
      spacing: Style.space(20)

      readonly property var dbm: tab.link ? tab.link.signal_dbm : null
      readonly property color tone: {
        if (dbm === null || dbm === undefined) return tab.panel.dim
        if (dbm >= -60) return tab.panel.okTone
        if (dbm >= -70) return tab.panel.warnTone
        return Commons.Color.urgent
      }

      Column {
        spacing: Style.space(2)
        anchors.bottom: parent.bottom

        Text {
          textFormat: Text.PlainText
          text: parent.parent.dbm !== null && parent.parent.dbm !== undefined
            ? parent.parent.dbm + " dBm" : "--"
          color: parent.parent.tone
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.fontPx(2.0)
          font.weight: Font.Bold
        }
        Text {
          textFormat: Text.PlainText
          text: "SIGNAL"
          color: tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
          font.letterSpacing: 1
        }
      }

      Column {
        width: parent.width - Style.space(130)
        anchors.bottom: parent.bottom
        anchors.bottomMargin: Style.space(4)
        spacing: Style.space(5)

        Rectangle {
          width: parent.width
          height: Style.space(8)
          color: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.10)

          Rectangle {
            readonly property var dbm: tab.link ? tab.link.signal_dbm : null
            height: parent.height
            // -90 dBm is unusable, -30 is rail: map onto 0..1.
            width: parent.width * (dbm === null || dbm === undefined
              ? 0 : Math.max(0, Math.min(1, (dbm + 90) / 60)))
            color: parent.parent.parent.tone
            // No easing: the reading changes every two seconds, and each
            // 300 ms ease had the shell draw the panel's full-screen layer
            // frame by frame, which made this tab the costliest open
            // (1.1 % of a core on a 3840x2160 screen in 0.3.1).
          }
          // The marginal mark at -67 dBm, where video calls start to suffer.
          Rectangle {
            x: parent.width * ((-67 + 90) / 60)
            y: -Style.space(3)
            width: 1
            height: parent.height + Style.space(6)
            color: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.35)
          }
        }

        Item {
          width: parent.width
          height: scaleLeft.implicitHeight

          Text {
            id: scaleLeft
            textFormat: Text.PlainText
            text: "−90 unusable"
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
          Text {
            textFormat: Text.PlainText
            x: parent.width * ((-67 + 90) / 60) - implicitWidth / 2
            text: "−67 marginal"
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
          Text {
            textFormat: Text.PlainText
            anchors.right: parent.right
            text: "−30 max"
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
        }
      }
    }

    // ---- signal & local lag history ---------------------------------------
    Item {
      width: parent.width
      height: sigLabel.implicitHeight

      Text {
        id: sigLabel
        textFormat: Text.PlainText
        text: "SIGNAL & LOCAL LAG · LAST 30 MIN"
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
        font.letterSpacing: 1
      }
      Text {
        textFormat: Text.PlainText
        anchors.right: parent.right
        text: {
          var marks = tab.roamMarks, n = {roam: 0, kick: 0, drop: 0}
          for (var i = 0; i < marks.length; i++) n[marks[i].kind] += 1
          var parts = []
          if (n.roam) parts.push(n.roam === 1 ? "one roam" : n.roam + " roams")
          if (n.kick) parts.push(n.kick === 1 ? "kicked once" : "kicked " + n.kick + "\u00d7")
          if (n.drop) parts.push(n.drop === 1 ? "one drop" : n.drop + " drops")
          return parts.join(" \u00b7 ")
        }
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
      }
    }

    Canvas {
      id: sigChart
      width: parent.width
      height: Style.space(78)

      property real hoverX: -1
      onHoverXChanged: requestPaint()

      HoverHandler {
        onPointChanged: sigChart.hoverX = hovered ? point.position.x : -1
        onHoveredChanged: if (!hovered) sigChart.hoverX = -1
      }

      readonly property var pts: tab.panel.recentPoints
      readonly property var roams: tab.roamMarks
      onPtsChanged: requestPaint()
      onRoamsChanged: requestPaint()
      onWidthChanged: requestPaint()

      onPaint: {
        var ctx = getContext("2d")
        ctx.reset()
        ctx.clearRect(0, 0, width, height)
        var bottom = height - 1
        ctx.strokeStyle = Qt.rgba(tab.panel.fg.r, tab.panel.fg.g,
                                  tab.panel.fg.b, 0.16)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(0, bottom + 0.5)
        ctx.lineTo(width, bottom + 0.5)
        ctx.stroke()

        var p = pts
        if (!p || p.length < 2) return
        var t0 = p[0].t, span = Math.max(1, p[p.length - 1].t - t0)
        function xAt(t) { return (t - t0) * (width - 1) / span }

        // Access-point changes first, dashed, under the series: purple
        // when this machine chose to move, amber when it was kicked or
        // the link dropped.
        ctx.setLineDash([2, 3])
        for (var m = 0; m < roams.length; m++) {
          var rx = xAt(roams[m].ts)
          if (rx < 0 || rx > width) continue
          ctx.strokeStyle = roams[m].kind === "roam"
            ? Qt.rgba(0.73, 0.6, 0.97, 0.55) : Qt.rgba(0.88, 0.69, 0.41, 0.7)
          ctx.beginPath()
          ctx.moveTo(rx, 0)
          ctx.lineTo(rx, height)
          ctx.stroke()
        }
        ctx.setLineDash([])

        function runs(key, yAt) {
          var out = [], cur = []
          for (var i = 0; i < p.length; i++) {
            var v = p[i][key]
            if (v === null || v === undefined) {
              if (cur.length > 1) out.push(cur)
              cur = []
            } else {
              cur.push([xAt(p[i].t), yAt(v)])
            }
          }
          if (cur.length > 1) out.push(cur)
          return out
        }

        // Signal on the fixed -90..-30 dBm scale, as a filled band.
        var ok = tab.panel.okTone
        var sigRuns = runs("signal_dbm", function(v) {
          var f = Math.max(0, Math.min(1, (v + 90) / 60))
          return bottom - (bottom - 3) * f
        })
        for (var r = 0; r < sigRuns.length; r++) {
          var run = sigRuns[r]
          ctx.beginPath()
          ctx.moveTo(run[0][0], bottom)
          for (var j = 0; j < run.length; j++) ctx.lineTo(run[j][0], run[j][1])
          ctx.lineTo(run[run.length - 1][0], bottom)
          ctx.closePath()
          ctx.fillStyle = Qt.rgba(ok.r, ok.g, ok.b, 0.14)
          ctx.fill()
          ctx.beginPath()
          for (j = 0; j < run.length; j++) {
            if (j === 0) ctx.moveTo(run[j][0], run[j][1])
            else ctx.lineTo(run[j][0], run[j][1])
          }
          ctx.strokeStyle = ok
          ctx.lineWidth = 1.4
          ctx.stroke()
        }

        // Local lag on its own scale, a thin dim line.
        var lagPeak = 8
        for (var i = 0; i < p.length; i++) {
          if (typeof p[i].local_ms === "number")
            lagPeak = Math.max(lagPeak, p[i].local_ms)
        }
        lagPeak *= 1.15
        var lagRuns = runs("local_ms", function(v) {
          return bottom - (bottom - 3) * Math.min(1, v / lagPeak)
        })
        ctx.strokeStyle = tab.panel.dim
        ctx.lineWidth = 1
        for (r = 0; r < lagRuns.length; r++) {
          run = lagRuns[r]
          ctx.beginPath()
          for (j = 0; j < run.length; j++) {
            if (j === 0) ctx.moveTo(run[j][0], run[j][1])
            else ctx.lineTo(run[j][0], run[j][1])
          }
          ctx.stroke()
        }

        if (hoverX >= 0) {
          var tAt = t0 + hoverX * span / (width - 1)
          var best = null, bestD = Infinity
          for (i = 0; i < p.length; i++) {
            var d = Math.abs(p[i].t - tAt)
            if (d < bestD) { bestD = d; best = p[i] }
          }
          if (best) {
            var cx = xAt(best.t)
            ctx.strokeStyle = Qt.rgba(tab.panel.fg.r, tab.panel.fg.g,
                                      tab.panel.fg.b, 0.4)
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(cx + 0.5, 0)
            ctx.lineTo(cx + 0.5, height)
            ctx.stroke()
            var parts = [Qt.formatTime(new Date(best.t * 1000), "HH:mm:ss")]
            parts.push(typeof best.signal_dbm === "number"
              ? best.signal_dbm + " dBm" : "no signal data")
            if (typeof best.local_ms === "number")
              parts.push("lag " + best.local_ms.toFixed(1) + " ms")
            var label = parts.join("  ·  ")
            Readout.draw(ctx, tab.panel.fontFamily, label, cx, width,
                         tab.panel.fg, Commons.Color.popups.background)
          }
        }
      }
    }

    Row {
      spacing: Style.space(16)

      component ChartKey: Row {
        property color tint: "white"
        property string label: ""
        property bool dashed: false
        spacing: Style.space(6)
        Rectangle {
          width: parent.dashed ? 1 : Style.space(10)
          height: parent.dashed ? Style.space(9) : 2
          color: parent.tint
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

      ChartKey { tint: tab.panel.okTone; label: "signal" }
      ChartKey { tint: tab.panel.dim; label: "local lag" }
      ChartKey { tint: "#bb9af7"; label: "roam"; dashed: true }
      ChartKey { tint: tab.panel.warnTone; label: "kicked / dropped"; dashed: true }
    }

    PanelSeparator { width: parent.width }

    // ---- link facts -------------------------------------------------------
    Grid {
      width: parent.width
      columns: 2
      columnSpacing: Style.space(24)
      rowSpacing: Style.space(6)

      readonly property real cell: (width - Style.space(24)) / 2

      component KvRow: Item {
        property string k: ""
        property string v: ""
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
          text: parent.v
          color: tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
          elide: Text.ElideLeft
          width: parent.width - kText.implicitWidth - Style.space(8)
          horizontalAlignment: Text.AlignRight
        }
      }

      // The band and channel from the link's centre frequency, as `iw`
      // prints them beside it (agent.js). No BSSID: the agent never hands
      // a reader the access point's address, only the person's name for it.
      KvRow { width: parent.cell; k: "Band"
        v: Agent.bandLabel(tab.link ? tab.link.band_mhz : null) || "--" }
      KvRow { width: parent.cell; k: "Channel"
        v: {
          var ch = Agent.channelOf(tab.link ? tab.link.band_mhz : null)
          if (ch === null) return "--"
          return ch + (tab.link.width_mhz ? " · " + tab.link.width_mhz + " MHz" : "")
        } }
      KvRow { width: parent.cell; k: "Tx rate"
        v: tab.link && tab.link.tx_rate_mbps ? tab.link.tx_rate_mbps + " Mbps" : "--" }
      KvRow { width: parent.cell; k: "Rx rate"
        v: tab.link && tab.link.rx_rate_mbps ? tab.link.rx_rate_mbps + " Mbps" : "--" }
      KvRow { width: parent.cell; k: "Standard"
        v: tab.link && tab.link.standard ? tab.link.standard : "--" }
      KvRow { width: parent.cell; k: "Interface"
        v: tab.route && tab.route.iface ? tab.route.iface : "--" }
      KvRow { width: parent.cell; k: "Access point"
        v: tab.link && tab.link.ap_name ? tab.link.ap_name : "Unknown" }
      KvRow { width: parent.cell; k: "Gateway"
        v: tab.route && tab.route.gateway ? tab.route.gateway : "--" }
    }

    PanelSeparator { width: parent.width }

    // ---- airtime health ---------------------------------------------------
    Text {
      textFormat: Text.PlainText
      text: "AIRTIME · WHY WI-FI FEELS SLOW WHEN SIGNAL LOOKS FINE"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }

    Row {
      width: parent.width
      spacing: Style.space(14)
      readonly property real cell: (width - Style.space(14) * 2) / 3

      component AirStat: Column {
        property string label: ""
        property string display: "--"
        property real frac: 0        // 0..1 meter fill
        property bool bad: false
        // A figure with no measured threshold behind it: the plain text
        // colour, and no meter that would imply a scale.
        property bool judged: true
        spacing: Style.space(4)
        Text {
          textFormat: Text.PlainText
          text: parent.display
          // No figure is no verdict: "--" in the good colour read as fine.
          color: parent.display === "--" ? tab.panel.dim
            : !parent.judged ? tab.panel.fg
            : (parent.bad ? tab.panel.warnTone : tab.panel.okTone)
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.heading
          font.weight: Font.Bold
        }
        Text {
          textFormat: Text.PlainText
          // Wraps within its column: "RETRY ATTEMPTS SINCE CONNECTION".
          width: parent.width
          wrapMode: Text.WordWrap
          text: parent.label
          color: tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
          font.letterSpacing: 1
        }
        Rectangle {
          width: parent.width
          height: Math.max(2, Style.space(3))
          opacity: parent.judged ? 1 : 0
          color: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.12)
          Rectangle {
            height: parent.height
            width: parent.width * Math.max(0, Math.min(1, parent.parent.frac))
            color: parent.parent.bad ? tab.panel.warnTone : tab.panel.okTone
          }
        }
      }

      // The retry share is the agent's, over the window between its last
      // two readings of the station (a minute apart); a driver that keeps
      // no retry count gives none, whose zero is not a count, so then the
      // cumulative retries are not shown either.
      readonly property var retryPct: tab.link ? tab.link.retry_pct : null
      // The share where the platform gives one (judged: 10 % fills the
      // meter, past about 5 % the air is genuinely busy); else the
      // driver's raw count since the connection began, which has no scale
      // to judge it by: plain, with no meter, "--" with none.
      AirStat {
        readonly property bool share: typeof parent.retryPct === "number"
        width: parent.cell
        label: share ? "TX RETRIES" : "RETRY ATTEMPTS SINCE CONNECTION"
        judged: share
        display: share ? parent.retryPct.toFixed(1) + " %"
          : (tab.station && typeof tab.station.tx_retries === "number" && tab.station.tx_retries >= 0
             ? String(tab.station.tx_retries) : "--")
        frac: share ? parent.retryPct / 10 : 0
        bad: share && parent.retryPct > 5
      }
      // The driver's failed sends, plain: no threshold for them has been
      // measured (the amber at more than 10, on a count since association,
      // called 29 of 48 million frames a warning).
      AirStat {
        width: parent.cell
        label: "FAILED SENDS"
        judged: false
        display: tab.failedWords(tab.station)
      }
      AirStat {
        width: parent.cell
        label: "BEACON LOSS"
        display: tab.station && typeof tab.station.beacon_loss === "number"
          ? String(tab.station.beacon_loss) : "--"
        frac: tab.station && typeof tab.station.beacon_loss === "number"
          ? tab.station.beacon_loss / 10 : 0
        bad: !!tab.station && tab.station.beacon_loss > 0
      }
    }

    Text {
      textFormat: Text.PlainText
      width: parent.width
      text: (typeof tab.link === "object" && tab.link && typeof tab.link.retry_pct === "number"
          ? "Retries: retry attempts per 100 sends over the last minute, which can pass 100. "
          : "Retries: the driver's count since this connection began. ")
        + "Failed sends and beacon loss: counts since this connection began. The Wi-Fi "
        + "driver reported these sends failed; this is not internet packet loss."
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      wrapMode: Text.WordWrap
    }

    PanelSeparator { width: parent.width }

    // ---- link events ------------------------------------------------------
    Text {
      textFormat: Text.PlainText
      text: "LINK EVENTS · LAST 24 H"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }

    Text {
      textFormat: Text.PlainText
      visible: tab.linkEvents.length === 0
      text: "None. The link has been steady."
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }

    Column {
      width: parent.width
      spacing: Style.space(8)

      Repeater {
        model: tab.linkEvents

        Row {
          id: linkRow
          required property var modelData
          width: parent.width
          spacing: Style.space(10)

          readonly property color tone: {
            var k = Agent.linkKind(linkRow.modelData)
            if (k === "roam") return "#bb9af7"
            if (k === "kick" || k === "drop" || k === "disassociate") return tab.panel.warnTone
            if (k === "rate-drop") return tab.panel.warnTone
            if (k === "associate") return tab.panel.okTone
            return Commons.Color.accent
          }

          Text {
            textFormat: Text.PlainText
            width: Style.space(42)
            text: {
              var d = new Date(linkRow.modelData.ts * 1000)
              return d.toLocaleString(Qt.locale(), "HH:mm")
            }
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
          Rectangle {
            width: Style.space(5)
            height: Style.space(5)
            color: linkRow.tone
            anchors.verticalCenter: parent.verticalCenter
          }
          Text {
            textFormat: Text.PlainText
            width: parent.width - Style.space(42) - Style.space(5)
              - Style.space(58) - Style.space(10) * 3
            text: linkRow.modelData.detail
            color: tab.panel.fg
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.WordWrap
          }
          Text {
            textFormat: Text.PlainText
            width: Style.space(58)
            horizontalAlignment: Text.AlignRight
            text: tab.linkDuration(linkRow.modelData)
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
        }
      }
    }
  }
}
