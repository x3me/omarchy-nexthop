pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "pathspark.js" as Spark
import "agent.js" as Agent

// laptop — router — internet, with per-leg latency on the connecting lines.
// The answer to "is it me or is it them", drawn rather than written.
Item {
  id: root

  property var live: null
  property color textColor: Commons.Color.popups.text
  property color dimColor: Commons.Color.muted

  // A phone sharing its data: the agent's route says so (`network_kind`).
  readonly property bool tethered: Agent.tethered(live)

  readonly property string middleTitle: tethered ? "Phone" : "Router"
  // The person's name for the access point (HopSense's access-points.csv),
  // else the interface. Not both: this column is Style.space(84) wide, about
  // thirteen characters of caption text and eleven in the four-node VPN
  // layout, so `wlo1 · Upstairs Hallway` elided to `wlo1 · …allway` — the
  // half that identifies the radio, thrown away to keep the half that does
  // not. The interface is on the Wi-Fi tab, beside the name.
  readonly property string machineDetail: {
    if (!live) return ""
    return (live.link && live.link.ap_name) || (live.route && live.route.iface) || ""
  }

  // The internet probes' routes leave through a VPN (the agent's `vpn`).
  // Then the path is four stops, not three — laptop, router, VPN, internet —
  // because that is where the traffic goes, and the leg past the router is the
  // tunnel's, never the ISP's [D, Plamen, 2026-09-13, drawing B].
  readonly property var vpn: live && live.vpn ? live.vpn : null
  readonly property bool tunnelled: vpn !== null
  readonly property color modeColor: "#bb9af7"   // roam purple: a mode, not a verdict
  readonly property real nodeW: tunnelled ? Style.space(72) : Style.space(84)
  readonly property int legCount: tunnelled ? 3 : 2

  readonly property string vpnDetail: {
    if (!vpn) return ""
    if (vpn.scope === "partial")
      return "partly \u00b7 " + (vpn.via ? vpn.via.length : 0) + " of "
        + (vpn.probed || 0) + " probes"
    var country = vpn.country || (wanIp && wanIp.country) || ""
    return vpn.iface + (country ? " \u00b7 " + country : "")
  }

  readonly property string middleDetail: {
    if (!live) return ""
    var gw = live.route && live.route.gateway ? live.route.gateway : ""
    // On a hotspot the gateway is always the same fixed address for the
    // platform, so it carries no information; the phone's own name does.
    // iOS names the hotspot after the device, so the network name IS the
    // handset's name.
    if (tethered) return (live.link && live.link.ssid) || gw
    return gw
  }

  // Three minutes of each leg for the connectors. The ISP leg arrives already
  // subtracted per point by the agent (`wan_ms`), so nothing here re-derives
  // it and the inversion guard keeps one implementation.
  readonly property var points: panel ? panel.recentPoints : []
  readonly property var localSeries: Spark.slots(points, "local", Spark.SLOTS)
  // Only the points measured on the path this connector stands for: under a
  // VPN the tunnel's, otherwise the line's. See Spark.slots.
  readonly property var wanSeries: Spark.slots(points, "wan", Spark.SLOTS, tunnelled)
  // One zero-based scale for both, so a 2 ms wobble cannot outdraw the WAN.
  readonly property real sparkMax: Spark.sharedMax([localSeries, wanSeries],
                                                   Spark.SCALE_FLOOR_MS)
  // The panel already knows whether readings are arriving: the agent writes
  // its reading every 2 s while it is read, and the bar widget calls it stale
  // after fifteen.
  // The ring is that fact drawn, not a second rule with a second clock.
  readonly property bool sparkLive: !!(panel && !panel.stale)

  readonly property var legs: live && live.legs ? live.legs : null
  readonly property var localMs: legs && legs.local ? legs.local.p50_ms : null
  readonly property var wanMs: legs && legs.wan ? legs.wan.p50_ms : null
  readonly property string netState: panel ? panel.netState : ""
  readonly property bool localDown: netState === "local-down"
  readonly property bool wanDown: netState === "wan-down" || netState === "tunnel-down"

  // The address this connection appears from, from the agent's last check
  // on this network (`public`). Shown masked: Overview screenshots end up on
  // forums, and a screenshot must not carry the poster's IP. Tapping the
  // node reveals it; the reveal is never persisted anywhere.
  readonly property var wanIp: live && live.public ? live.public : null
  readonly property var seated: {
    if (!live || !live.instruments) return []
    return live.instruments.filter(function(i) { return i.active })
  }

  // What the info glyph on the Internet node explains on hover: which
  // instruments hold the scored seats right now. A caption line said
  // "2 probes live" here once — permanent height for a once-read fact.
  function benchTip() {
    var lines = []
    // Your address out there, masked, behind the (i): never on the face,
    // where a screenshot of the Overview would carry it, and masked here
    // even while the detail is open (which says it whole, once).
    if (wanIp && wanIp.address) lines.push("Your address: " + maskIp(wanIp))
    for (var i = 0; i < seated.length; i++) {
      var ins = seated[i]
      lines.push(ins.kind + " \u00b7 " + ins.target
        + (typeof ins.p50_ms === "number"
           ? "  \u2014  " + ins.p50_ms.toFixed(1) + " ms" : ""))
    }
    var standby = live && live.instruments
      ? live.instruments.length - seated.length : 0
    if (standby > 0)
      lines.push(standby + " on standby \u2014 full bench on the Latency tab")
    lines.push(detailOpen ? "tap to close" : "tap for detail")
    return lines.join("\n")
  }

  // Opening the detail is the deliberate act that reveals the address, so
  // the two are one gesture. Held by the Panel so switching tabs does not
  // close it; it resets with the shell, which is the right lifetime for a
  // view preference. Never persisted — an Overview screenshot taken
  // without opening this carries a masked address.
  // Held by the Panel, like the other disclosure toggles, so switching
  // tabs does not close it. Null-guarded: without a panel the detail
  // simply never opens rather than throwing on every tap.
  property var panel: null
  readonly property bool detailOpen: !!(panel && panel.wanDetailOpen)
  readonly property bool revealIp: detailOpen

  function ipLine() {
    if (!wanIp || !wanIp.address) return ""
    var parts = [String(wanIp.address)]
    // The country rides along in the answer the agent's check already
    // fetched, as the answering service placed it.
    if (wanIp.country) parts.push(wanIp.country)
    // Through a VPN this is the tunnel exit's address, not the line's.
    if (tunnelled) parts.push("VPN exit")
    return parts.join(" \u00b7 ")
  }

  function legLine() {
    var l = localMs, w = wanMs
    if ((l === null || l === undefined) && (w === null || w === undefined))
      return ""
    var f = function(v) {
      return v === null || v === undefined ? "\u2014" : v.toFixed(2) + " ms"
    }
    return "local " + f(l) + "  \u00b7  " + (tunnelled ? "tunnel " : "wan ") + f(w)
  }

  function probeLine() {
    if (seated.length === 0) return ""
    var parts = []
    for (var i = 0; i < seated.length; i++) {
      var ins = seated[i]
      parts.push(ins.kind + " " + ins.target
        + (typeof ins.p50_ms === "number" ? " " + ins.p50_ms.toFixed(1) : ""))
    }
    var standby = live && live.instruments
      ? live.instruments.length - seated.length : 0
    var out = parts.join("  \u00b7  ")
    if (standby > 0) out += "   (+" + standby + " standby)"
    return out
  }

  function loadLine() {
    var lag = live && live.lag ? live.lag : null
    var load = lag ? lag.load : null
    if (!load || typeof load.idle_p50_ms !== "number"
        || typeof load.loaded_p50_ms !== "number") return ""
    // The agent withholds `inflation` when the two populations are too
    // close to separate or the ratio came out backwards. Absent inflation
    // means the pair is not trustworthy either, so the whole row goes —
    // printing "idle 13.0 -> loaded 10.9" states that the link answers
    // FASTER while busy, which queueing cannot do. A result that is wrong
    // in direction is not a result, and it is not made safe by dropping
    // only the ratio computed from it.
    if (typeof lag.inflation !== "number") return ""
    return "idle " + load.idle_p50_ms.toFixed(1)
      + " \u2192 loaded " + load.loaded_p50_ms.toFixed(1) + " ms"
      + "  (" + lag.inflation.toFixed(2) + "\u00d7)"
  }

  function appsLine() {
    var s = Agent.socketsOf(live, null)
    if (!s || typeof s.queue_p50_ms !== "number") return ""
    var out = "queue " + s.queue_p50_ms.toFixed(1) + " ms typical"
    if (typeof s.queue_p95_ms === "number")
      out += ", " + s.queue_p95_ms.toFixed(1) + " worst"
    if (s.sockets) out += " over " + s.sockets + " connections"
    return out
  }

  function maskIp(w) {
    if (!w || !w.address) return ""
    var full = String(w.address)
    if (w.family === "ipv6")
      return full.split(":").slice(0, 2).join(":") + ":\u2026"
    return full.split(".").slice(0, 2).join(".") + ".\u2026"
  }

  function legColor(ms, down) {
    if (down) return Commons.Color.urgent
    if (ms === null || ms === undefined) return dimColor
    if (ms <= 15) return "#9ece6a"
    if (ms <= 50) return "#e0af68"
    return Commons.Color.urgent
  }

  // A tunnel judged against its own usual level, not the 15 / 50 ms bands a
  // VPN adding 100-200 ms would sit red in for good. HopSense does not
  // publish a tunnel's own bands to a reader (local-v1 has none), and until
  // there is a usual level there is nothing to be worse than, so the leg
  // stays in the mode colour: a mode, not a verdict.
  function tunnelColor(ms, down) {
    if (down) return Commons.Color.urgent
    if (ms === null || ms === undefined) return dimColor
    return modeColor
  }

  // Omarchy's own animation preference; a user who turns the bar's motion off
  // gets a static second circle rather than nothing, so the claim still reads.
  readonly property bool motionOk: {
    var b = panel ? panel.bar : null
    if (!b || !("foregroundAnimationEnabled" in b)) return true
    return b.foregroundAnimationEnabled === true
  }

  implicitHeight: stack.implicitHeight

  Column {
    id: stack
    width: parent.width
    spacing: Style.space(10)

  Row {
    id: row
    width: parent.width

    component Node: Column {
      property string icon: ""
      property string title: ""
      property string detail: ""
      property color tint: root.textColor
      width: root.nodeW
      spacing: Style.space(4)

      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.icon
        color: parent.tint
        font.family: Style.font.family
        font.pixelSize: Style.font.iconLarge
      }
      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.title
        color: parent.tint
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
      }
      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.detail
        color: root.dimColor
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        elide: Text.ElideMiddle
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
      }
    }

    component Leg: Column {
      id: leg
      property var ms: null
      property bool down: false
      property string label: ""
      property var series: []
      property var colorFn: root.legColor
      property color labelColor: root.dimColor
      // A hop the probes cannot separate from the one before it: drawn
      // dotted and given no figure, rather than implying a measurement.
      property bool unmeasured: false
      width: (row.width - root.nodeW * (root.legCount + 1)) / root.legCount
      spacing: Style.space(4)
      // Sits a little above the node centres so the line meets the icons.
      topPadding: Style.space(8)

      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.unmeasured ? " "
          : parent.down ? "down"
          : (parent.ms === null || parent.ms === undefined
             ? "--" : parent.ms.toFixed(1) + " ms")
        color: leg.colorFn(leg.ms, leg.down)
        font.family: Style.font.family
        font.pixelSize: Style.font.bodySmall
      }
      Item {
        visible: leg.unmeasured
        width: leg.width - Style.space(12)
        height: visible ? Style.space(22) : 0
        anchors.horizontalCenter: parent.horizontalCenter
        Row {
          anchors.verticalCenter: parent.verticalCenter
          anchors.horizontalCenter: parent.horizontalCenter
          spacing: Style.space(4)
          Repeater {
            model: Math.max(0, Math.floor(leg.width / Style.space(8)) - 1)
            Rectangle {
              width: Math.max(1, Style.space(2))
              height: width
              color: root.dimColor
            }
          }
        }
      }
      Canvas {
        id: spark
        visible: !leg.unmeasured
        height: visible ? Style.space(22) : 0
        width: parent.width - Style.space(12)
        anchors.horizontalCenter: parent.horizontalCenter
        // 16 left the plot 9 px tall with nothing spare, so the ring was
        // cut on every side it could reach. The margin the ring needs is
        // fixed; buying it out of the plot would have left a 3 px band.
        // This keeps the same 9 px of plot and costs six pixels once —
        // the connectors are side by side, so it is six for the panel,
        // not six per leg.
        antialiasing: true
        // Painted only when what it draws changes: the series (every five
        // seconds), the shared scale, its size, or a colour (a theme
        // change). The ring that pulses is the item below, never a repaint:
        // repainting both canvases on every frame of the pulse was 13.5 % of
        // a core on a 3840x2160 screen while the Overview was open.
        property var series: parent.series
        property real sparkScale: root.sparkMax
        property color downTone: Commons.Color.urgent
        // Colours come from leg.colorFn, whose thresholds read the theme
        // through these; a change of any of them is a change of the paint.
        readonly property string tones: String(root.dimColor) + String(root.modeColor) + String(downTone)
        onSeriesChanged: requestPaint()
        onSparkScaleChanged: requestPaint()
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        onTonesChanged: requestPaint()
        onPaint: {
          var ctx = getContext("2d")
          Spark.draw(ctx, width, height, series, {
            max: sparkScale,
            downColor: downTone,
            colorFor: leg.colorFn
          })
        }

        // The ring on the newest mark: it says the reading is live, so it
        // is gone the moment the panel calls the data stale, and on a gap.
        // Its own small item, over the canvas in the canvas's coordinates
        // (Spark.ringAt). It pulses three times when it appears (the
        // Overview opened, or the reading live again), then stays as the
        // still ring the desktop's motion-off setting always had: any
        // animation, however small, has the shell draw every frame, and a
        // pulse for as long as the Overview was open cost 7.4 % of a core on
        // a 3840x2160 screen even with the canvases left alone.
        readonly property var ringPos: Spark.ringAt(width, height, series, {
          max: sparkScale, live: root.sparkLive, downColor: downTone, colorFor: leg.colorFn
        })
        Rectangle {
          id: ring
          visible: spark.visible && spark.ringPos !== null
          property real phase: 0
          property bool pulsing: false
          readonly property bool motion: root.motionOk
          readonly property var shape: Spark.ringShape(phase, motion && pulsing)
          // A Rectangle's border is drawn inside its edge; the canvas's arc
          // was stroked across its radius, so the edge is the radius plus
          // half the stroke.
          width: 2 * (shape.r + Spark.RING_STROKE / 2)
          height: width
          radius: width / 2
          x: (spark.ringPos ? spark.ringPos.x : 0) - width / 2
          y: (spark.ringPos ? spark.ringPos.y : 0) - height / 2
          color: "transparent"
          border.width: Spark.RING_STROKE
          border.color: spark.ringPos ? spark.ringPos.color : "transparent"
          opacity: shape.alpha
          antialiasing: true

          function pulseAgain() {
            pulse.stop()
            ring.pulsing = ring.visible && ring.motion
            if (ring.pulsing) pulse.start()
          }
          onVisibleChanged: pulseAgain()
          onMotionChanged: pulseAgain()
          Component.onCompleted: pulseAgain()
          NumberAnimation {
            id: pulse
            target: ring
            property: "phase"
            from: 0; to: 1; duration: 1400
            loops: 3
            onFinished: ring.pulsing = false
          }
        }
      }
      Text {
        textFormat: Text.PlainText
        anchors.horizontalCenter: parent.horizontalCenter
        text: parent.label
        color: leg.labelColor
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        font.letterSpacing: 1
      }
    }

    Node {
      icon: "󰌢"   // nf-md-laptop
      title: "This machine"
      detail: root.machineDetail
    }
    Leg {
      ms: root.localMs
      down: root.localDown
      label: "LOCAL"
      series: root.localSeries
    }
    // When the connection comes from a phone, this node is the phone. Drawing
    // a router here mislabelled both legs at once: the local leg is the hop
    // to the handset, and everything past it is cellular, not an ISP line.
    Node {
      icon: root.tethered ? "󰄜" : "󰑩"   // nf-md-cellphone / nf-md-router_wireless
      title: root.middleTitle
      detail: root.middleDetail
    }
    Leg {
      ms: root.wanMs
      down: root.wanDown
      label: root.tunnelled ? "TUNNEL" : "WAN"
      labelColor: root.tunnelled ? root.modeColor : root.dimColor
      colorFn: root.tunnelled ? root.tunnelColor : root.legColor
      series: root.wanSeries
    }
    Node {
      visible: root.tunnelled
      icon: "󰖂"   // nf-md-vpn
      title: "VPN"
      detail: root.vpnDetail
      tint: root.modeColor
    }
    Leg {
      visible: root.tunnelled
      unmeasured: true
      label: "EXIT"
    }
    Node {
      id: inetNode
      icon: "󰖟"   // nf-md-web
      title: "Internet"
      // Only the (i) on the face: your address out there (masked) and the
      // probes that measured the leg are in its tooltip, and a tap opens
      // the detail, which is the one place the whole address shows; never
      // persisted. Not the probe target: with a bench of instruments there
      // is no single anchor to name, and naming one read as "this
      // monitors Cloudflare".
      readonly property bool hasTip: !!(root.wanIp && root.wanIp.address) || root.seated.length > 0
      detail: hasTip ? "󰋽" : ""   // nf-md-information_outline

      TapHandler {
        onTapped: if (root.panel) root.panel.wanDetailOpen = !root.panel.wanDetailOpen
      }
      HoverHandler { id: inetHover }
      PanelToolTip {
        id: inetTip
        visible: inetHover.hovered && inetNode.hasTip
        width: Math.min(implicitWidth, Style.space(360),
                        root.panel && root.panel.contentArea ? root.panel.contentArea.width : Style.space(360))
        // Inside the panel's content (InfoMark says why).
        x: {
          var want = (inetNode.width - inetTip.width) / 2
          var b = root.panel ? root.panel.contentArea : null
          if (!b || !inetTip.visible) return want
          var at = inetNode.mapToItem(b, 0, 0)
          return Math.max(-at.x, Math.min(b.width - at.x - inetTip.width, want))
        }
        text: root.benchTip()
      }
    }
  }

  // What the far node knows, shown only when asked for. Everything here
  // is already measured — no extra request, no new destination — and it
  // is deliberately what a single-number internet score cannot show: two
  // legs, which instruments produced them, and what the machine's own
  // connections are experiencing.
  Column {
    id: detail
    width: parent.width
    spacing: Style.space(4)
    visible: root.detailOpen
    // A visible:false child still takes its share of a Column's spacing.
    height: visible ? implicitHeight : 0

    component DetailRow: Row {
      property string label: ""
      property string value: ""
      visible: value !== ""
      height: visible ? implicitHeight : 0
      spacing: Style.space(8)

      Text {
        textFormat: Text.PlainText
        text: parent.label
        color: root.dimColor
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        font.letterSpacing: 1
        width: Style.space(72)
      }
      Text {
        textFormat: Text.PlainText
        text: parent.value
        color: root.textColor
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        elide: Text.ElideRight
        width: detail.width - Style.space(80)
      }
    }

    DetailRow { label: "ADDRESS"; value: root.ipLine() }
    DetailRow { label: "LEGS"; value: root.legLine() }
    DetailRow { label: "PROBES"; value: root.probeLine() }
    DetailRow { label: "UNDER LOAD"; value: root.loadLine() }
    DetailRow { label: "APPS SEE"; value: root.appsLine() }
  }

  }
}
