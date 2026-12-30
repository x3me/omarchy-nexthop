pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "format.js" as Fmt
import "agent.js" as Agent

// The default tab: is it me or is it them, in one glance.
Column {
  id: tab

  required property var panel
  readonly property var live: panel.live

  spacing: Style.space(12)

  readonly property bool outage: Agent.isDown(panel.netState)

  // Whether any point of the recent history went through a VPN — each point
  // carries its own flag, so the legend names the tunnel only when the chart
  // actually draws some.
  readonly property bool tunnelInView: {
    var pts = panel.recentPoints || []
    for (var i = 0; i < pts.length; i++) if (pts[i] && pts[i].vpn) return true
    return false
  }

  // The Speed pillar's hover text: what its number is made of and, when the
  // pillar is dim, why the index is leaving it out. The caption under the
  // pillar has room for about 21 characters ("114 Mbps · usually 365"); this
  // is the sentence it abbreviates. Pure — takes live's `speed`, `settings`
  // and whether this is a phone's hotspot, reads nothing else — so
  // test/overview_tip.js can run it.
  //
  // HopSense keeps Speed to the checks of the last three hours on this
  // network and Wi-Fi band, and scores it against the line's own normal;
  // the plan a person types is shown beside it, never scored.
  function speedTip(sp, settings, careOnHotspot) {
    function hhmm(ts) {
      var d = new Date(ts * 1000)
      return (d.getHours() < 10 ? "0" : "") + d.getHours() + ":"
        + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes()
    }
    if (!sp) return ""
    if (careOnHotspot)
      return "Speed checks are paused on this phone's hotspot,\n"
        + "which is sharing its mobile data. Settings turns this off."
    var lines = []
    if (sp.last_down_mbps === null || sp.last_down_mbps === undefined) {
      if (sp.last_failure)
        return "The last speed check got no figure (" + sp.last_failure + ")."
      // Scored, with no latest rate: the engine started again since its
      // last check (it keeps the checks, not the last one's figures).
      if (typeof sp.score === "number")
        return "From recent checks" + (sp.samples > 0 ? ": " + sp.samples + " here" : "")
          + (sp.score_at ? ", the newest at " + hhmm(sp.score_at) : "") + "."
      return "No speed check on this network yet."
    }
    if (sp.scored && sp.samples > 1)
      lines.push("Speed from the last " + sp.samples + " checks here"
        + (sp.score_at ? ", the newest at " + hhmm(sp.score_at) : "") + ".")
    else if (sp.scored)
      lines.push("Speed from one check here"
        + (sp.score_at ? ", at " + hhmm(sp.score_at) : "") + ".")
    else
      lines.push("Not counted in the score: no check here in the last 3 h\n"
        + "on this Wi-Fi band.")
    lines.push("Latest check: " + Math.round(sp.last_down_mbps) + " Mbps down"
      + (typeof sp.last_up_mbps === "number"
         ? ", " + Math.round(sp.last_up_mbps) + " up." : "."))
    if (typeof sp.baseline_down_mbps === "number")
      lines.push("Usually " + Math.round(sp.baseline_down_mbps) + " Mbps on this line.")
    if (settings && typeof settings.plan_down_mbps === "number" && settings.plan_down_mbps > 0)
      lines.push(Math.round(100 * sp.last_down_mbps / settings.plan_down_mbps)
        + " % of your plan's " + Math.round(settings.plan_down_mbps) + " Mbps.")
    return lines.join("\n")
  }

  // Same shape the bar shows, so the two agree at a glance.
  function elapsed(since) {
    if (!since) return ""
    var s = Math.max(0, Math.round(Date.now() / 1000 - since))
    var m = Math.floor(s / 60)
    return m > 0 ? m + "m" + (s % 60) + "s" : s + "s"
  }

  // Only on a captive network, so it costs no height the rest of the time.
  // It goes first because it is the one thing worth reading here: without
  // it, every number below is the portal answering rather than the
  // connection, and the panel would be blaming the router for a sign-in
  // page.
  Text {
    textFormat: Text.PlainText
    visible: tab.panel.netState === "captive"
    width: parent.width
    wrapMode: Text.WordWrap
    text: "This network wants you to sign in. Something here is answering "
      + "for the internet, so treat the numbers below as the sign-in page, "
      + "not your connection."
    color: tab.panel.warnTone
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  // Only while names fail to resolve, so it costs no height otherwise. Leads
  // with how long, then says what still works: every leg below reads healthy
  // and is right to, so without this line the panel contradicts the user,
  // whose websites will not open.
  Text {
    textFormat: Text.PlainText
    visible: tab.panel.netState === "dns-failing"
    width: parent.width
    wrapMode: Text.WordWrap
    text: {
      var d = tab.live && tab.live.since ? tab.elapsed(tab.live.since.lookups_failing) : ""
      return (d ? "Failing for " + d + ". " : "")
        + "Names are not resolving, so most websites won't open. The router "
        + "and the internet still answer by address: this is DNS, not your line."
    }
    color: tab.panel.warnTone
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  // Only while the tunnel is down, so it costs no height otherwise. Says
  // what failed and, just as plainly, whose fault it is not: a VPN outage is
  // charged to this connection's Reliability but never to the ISP.
  Text {
    textFormat: Text.PlainText
    visible: tab.panel.netState === "tunnel-down"
    width: parent.width
    wrapMode: Text.WordWrap
    text: {
      var d = tab.live && tab.live.since ? tab.elapsed(tab.live.since.outage) : ""
      return (d ? "Down " + d + ". " : "")
        + "The router answers; the VPN tunnel does not. "
        + "Charged to this connection, not to your ISP."
    }
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  Text {
    textFormat: Text.PlainText
    text: "PATH"
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  PathChain {
    width: parent.width
    live: tab.live
    panel: tab.panel
    textColor: tab.panel.fg
    dimColor: tab.panel.dim
  }

  // Lag summary line, Orb vocabulary: best / typical / worst.
  Item {
    width: parent.width
    height: lagLabel.implicitHeight

    Text {
      id: lagLabel
      textFormat: Text.PlainText
      // Lag, not the round trip: the felt figure, folding jitter and loss
      // into the round trip (the chart's heading below is the raw median).
      // Never called the scored figure: Responsiveness is scored from
      // `now_ms`, which this is not.
      text: "LAG · TYPICAL"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: {
        var l = tab.live
        if (!l || !l.lag) return "--"
        // The band is null when the whole window was lost. `now_ms` is
        // still the anchor there because Responsiveness needs one to land
        // on, but that is not a round trip and printing it three times
        // said the link was replying slowly when it was not replying.
        if (typeof l.lag.typical_ms !== "number")
          return tab.outage ? "no reply" : "--"
        var best = typeof l.lag.best_ms === "number" ? Math.round(l.lag.best_ms) : "--"
        var worst = typeof l.lag.worst_ms === "number" ? Math.round(l.lag.worst_ms) : "--"
        return Math.round(l.lag.typical_ms) + " ms · best " + best + " · worst " + worst
      }
      color: tab.panel.fg
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
  }

  PanelSeparator { width: parent.width }

  // The three pillars.
  Row {
    width: parent.width
    spacing: Style.space(14)

    readonly property real cell: (width - Style.space(14) * 2) / 3
    readonly property var pillars: tab.live && tab.live.pillars ? tab.live.pillars : {}

    ScorePillar {
      width: parent.cell
      label: "RESPONSIVENESS"
      value: typeof parent.pillars.responsiveness === "number" ? parent.pillars.responsiveness : null
      note: {
        var l = tab.live
        if (!l || !l.lag) return "no data yet"
        if (typeof l.lag.typical_ms !== "number")
          return tab.outage ? "nothing is answering" : "no data yet"
        return "lag " + Math.round(l.lag.typical_ms) + " ms typical"
      }
      textColor: tab.panel.fg
      dimColor: tab.panel.dim
    }
    ScorePillar {
      width: parent.cell
      label: "RELIABILITY"
      value: typeof parent.pillars.reliability === "number" ? parent.pillars.reliability : null
      // A day's score barely moves in the first minute of an outage, so
      // the number stays 100 and is honest. Green is not: it reads as
      // reassurance next to a dead link. The caption carries the live fact
      // instead of restating the window, and it is short enough to fit —
      // the previous wording truncated mid-word in this column.
      toneOverride: tab.outage ? tab.panel.warnTone : null
      note: {
        var l = tab.live
        if (!l) return ""
        if (tab.panel.netState === "captive") return "not signed in yet"
        if (tab.outage) {
          var d = l.since ? tab.elapsed(l.since.outage) : ""
          return d ? "down " + d : "outage now"
        }
        // HopSense charges a day watched on the network the computer is on
        // now, and withholds the figure below an hour of it.
        if (typeof parent.pillars.reliability !== "number") return "under an hour here"
        return "a day on this network"
      }
      textColor: tab.panel.fg
      dimColor: tab.panel.dim
    }
    ScorePillar {
      width: parent.cell
      label: "SPEED"
      tip: tab.speedTip(tab.live ? tab.live.speed : null,
                        tab.live ? tab.live.settings : null,
                        Agent.meteredCare(tab.live))
      value: typeof parent.pillars.speed === "number" ? parent.pillars.speed : null
      // A figure the index is leaving out must not shout in red as though it
      // were the verdict — it is being reported, not counted.
      toneOverride: {
        var sp = tab.live ? tab.live.speed : null
        return sp && sp.scored === false ? tab.panel.dim : null
      }
      note: {
        // Say why it is blank, or the pause reads as a fault: on a phone's
        // hotspot no check runs unless the person said so.
        var sp = tab.live ? tab.live.speed : null
        var held = Agent.meteredCare(tab.live)
        if (!sp || typeof sp.last_down_mbps !== "number")
          return held ? "checks paused on phone"
            : (sp && sp.last_failure ? "last check failed"
               // Scored with no latest rate: the engine started again
               // since its last check.
               : sp && typeof sp.score === "number" ? "From recent checks"
               : (tab.live && tab.live.vpn ? "no check via VPN yet" : "no speed check yet"))
        var mbps = Math.round(sp.last_down_mbps) + " Mbps"
        // No check runs while the line is down, so this figure is from
        // before it. Saying "measured" would imply it is current.
        if (tab.outage) return mbps + " before the drop"
        if (held) return mbps + " · checks paused"
        // Checks through a tunnel measure the tunnel.
        if (tab.live.vpn) return mbps + " · via VPN"
        // Kept inside the column: "63 Mbps · usually 384" is the widest
        // caption that fits here, so anything longer elides mid-word. The
        // dim number already says it is not counted; this says why.
        if (sp.scored === false) return mbps + " · not counted"
        if (typeof sp.baseline_down_mbps === "number"
            && sp.last_down_mbps < sp.baseline_down_mbps * 0.6)
          return mbps + " · usually " + Math.round(sp.baseline_down_mbps)
        var plan = tab.live.settings ? tab.live.settings.plan_down_mbps : null
        if (typeof plan === "number" && plan > 0)
          return mbps + " vs " + Math.round(plan) + " plan"
        return mbps + " measured"
      }
      textColor: tab.panel.fg
      dimColor: tab.panel.dim
    }
  }

  PanelSeparator { width: parent.width }

  // 30-minute latency chart from recent.json.
  Item {
    width: parent.width
    height: chartLabel.implicitHeight

    Text {
      id: chartLabel
      textFormat: Text.PlainText
      text: "LATENCY · LAST 30 MIN"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: {
        var n = tab.live && tab.live.legs ? tab.live.legs.internet : null
        if (!n || typeof n.p50_ms !== "number") return ""
        return "round trip · median " + Math.round(n.p50_ms) + " ms · p95 "
          + (typeof n.p95_ms === "number" ? Math.round(n.p95_ms) : "--") + " ms · jitter "
          + (typeof n.jitter_ms === "number" ? n.jitter_ms.toFixed(1) : "--") + " ms"
      }
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  LegChart {
    id: overviewChart
    width: parent.width
    height: Style.space(96)
    points: tab.panel.recentPoints
    wanColor: Commons.Color.accent
    localColor: tab.panel.dim
    showScale: true
    fontFamily: tab.panel.fontFamily
  }

  Row {
    spacing: Style.space(16)

    component LegendEntry: Row {
      property color tint: "white"
      property string label: ""
      // `steps`: the loss ticks' four steps (LossSwatch), not one swatch.
      property bool steps: false
      property var fills: null
      spacing: Style.space(6)
      Rectangle {
        visible: !parent.steps
        width: Style.space(10)
        height: 2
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

    LegendEntry { tint: Commons.Color.accent; label: "wan leg" }
    LegendEntry { tint: "#bb9af7"; label: "tunnel"; visible: tab.tunnelInView }
    LegendEntry { tint: tab.panel.dim; label: "local leg" }
    LegendEntry { label: "packet loss"; steps: true; fills: overviewChart.lossFills }
  }

  PanelSeparator { width: parent.width }

  // Speed strip + the run button.
  Item {
    width: parent.width
    height: speedCol.implicitHeight

    Column {
      id: speedCol
      spacing: Style.space(4)

      Text {
        textFormat: Text.PlainText
        text: "THROUGHPUT NOW"
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
        font.letterSpacing: 1
      }
      Row {
        spacing: Style.space(14)

        Text {
          textFormat: Text.PlainText
          text: {
            var r = tab.live && tab.live.rates ? tab.live.rates.down_bytes_per_s : null
            return "󰇚 " + Fmt.rate(r)
          }
          color: Commons.Color.accent
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.subtitle
        }
        Text {
          textFormat: Text.PlainText
          text: {
            var r = tab.live && tab.live.rates ? tab.live.rates.up_bytes_per_s : null
            return "󰕒 " + Fmt.rate(r)
          }
          color: tab.panel.warnTone
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.subtitle
        }
      }
    }

    // Speed check: the ordinary check that feeds Speed, at most the agent's
    // own figure beside it (Panel's speedCheck). Its progress is the agent's
    // (live.speed); a press that may spend billed data asks again first; on
    // a phone's hotspot with checks off it says so instead. The peak test is
    // on the Speed tab, with its own cost.
    Row {
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(10)
      visible: tab.panel.agentReady

      Text {
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: Agent.meteredCare(tab.live) ? "not on a phone's hotspot"
          : tab.panel.speedArmed ? Agent.speedCost(tab.live) + (Agent.tethered(tab.live) ? " of mobile data" : " if this link is metered")
          : Agent.speedCost(tab.live)
        color: tab.panel.speedArmed ? tab.panel.warnTone : tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
      }

      Rectangle {
        id: checkButton
        visible: !Agent.meteredCare(tab.live)
        readonly property string progress: Agent.speedProgress(tab.panel.speed)
        readonly property bool busy: tab.panel.speedBusy || tab.panel.peakBusy
        width: checkLabel.implicitWidth + Style.space(24)
        height: Style.space(28)
        color: checkHover.hovered && !busy
          ? Style.hoverFillFor(tab.panel.fg, Commons.Color.accent)
          : Style.normalFillFor(tab.panel.fg, Commons.Color.accent)
        border.width: Style.normalBorderWidth
        border.color: tab.panel.speedArmed ? tab.panel.warnTone
          : Style.normalBorderFor(tab.panel.fg, Commons.Color.accent)

        Text {
          id: checkLabel
          textFormat: Text.PlainText
          anchors.centerIn: parent
          text: "󰓅 " + (checkButton.progress !== "" ? checkButton.progress   // nf-md-speedometer
            : tab.panel.speedAsking ? "Asking\u2026"
            : tab.panel.speedArmed ? "Run it"
            : "Speed check")
          color: checkButton.busy ? tab.panel.dim : tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
        }
        HoverHandler { id: checkHover }
        TapHandler {
          enabled: !checkButton.busy
          onTapped: tab.panel.speedCheck(false)
        }
      }
    }
  }

  // What became of the last press, in a line, for a minute: the agent's own
  // sentence where it wrote one for a person.
  Text {
    width: parent.width
    visible: text !== ""
    textFormat: Text.PlainText
    wrapMode: Text.WordWrap
    text: tab.panel.speedSaid
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

}
