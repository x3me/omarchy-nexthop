pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "agent.js" as Agent

// What happened: outages and disruptions with durations and the leg named,
// plus the copy-report affordance — the ISP-ticket artifact.
Column {
  id: tab

  required property var panel

  spacing: Style.space(12)

  Component.onCompleted: { panel.requestEvents(); panel.requestIndexStrips() }

  // ---- the index over the day and the week ----------------------------------
  // HopSense 0.1.97 keeps the index each minute was scored at, and an hour's
  // median of them (local-v1 `query`'s `index`, `band`, `index_minutes`).
  // An older agent's rows have no index: both strips are then not shown.
  readonly property bool dayShown: Agent.hasIndex(panel.dayIndex)
  readonly property bool weekShown: Agent.hasIndex(panel.weekIndex)
  readonly property var bandFills: ({
    "excellent": "#9ece6a", "good": "#b9f27c", "okay": "#e0af68",
    "fair": "#eb927b", "poor": "#f7768e"
  })
  readonly property color stripGround: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.06)
  readonly property color stripGap: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g, tab.panel.fg.b, 0.24)

  // Local midnights inside the week's window, as fractions of it, and each
  // day's name at the middle of its part.
  readonly property var weekDays: {
    var d = panel.weekIndex
    if (!d || !(d.to > d.from)) return []
    var names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    var out = [], span = d.to - d.from
    var day = new Date(d.from * 1000)
    day.setHours(0, 0, 0, 0)
    while (day.getTime() / 1000 < d.to) {
      var a = Math.max(d.from, day.getTime() / 1000)
      var next = new Date(day.getTime())
      next.setDate(next.getDate() + 1)
      var b = Math.min(d.to, next.getTime() / 1000)
      out.push({ at: (a - d.from) / span, mid: ((a + b) / 2 - d.from) / span,
                 part: (b - a) / span, name: names[day.getDay()] })
      day = next
    }
    return out
  }

  // Newest first. The agent lists a window's events oldest first, at most
  // the newest 1,000, and counts the older ones it left out.
  // The agent's own short absences (a stop or a gap of its program under a
  // minute, as every shell restart's is) are not listed (agent.js
  // awayFolds), but counted quietly beside the heading, and an episode
  // never folds across one: nothing was watched in it.
  readonly property var allEvents: panel.eventsData && Agent.isList(panel.eventsData.events)
    ? Array.prototype.slice.call(panel.eventsData.events).reverse() : []
  readonly property var events: allEvents.filter(function (e) { return !Agent.awayFolds(e) })
  readonly property int foldedGaps: allEvents.length - events.length
  readonly property int leftOut: panel.eventsData && typeof panel.eventsData.left_out === "number"
    ? panel.eventsData.left_out : 0

  // Consecutive events of the same kind, this close together, are one
  // episode rather than several: a laptop bouncing between two access
  // points is a single story, and listing each hop separately buries the
  // outages that actually matter under a wall of roams.
  readonly property int episodeGapS: 600
  // Beyond this the list stops being readable and the report is the right
  // tool. Nothing is discarded — the count of what is not shown is stated.
  readonly property int maxRows: 12

  readonly property var episodes: foldEvents(allEvents)
  readonly property var shownEpisodes: episodes.slice(0, maxRows)
  readonly property int hiddenEvents: {
    var n = tab.leftOut
    for (var i = maxRows; i < episodes.length; i++) n += episodes[i].count
    return n
  }

  // Outages and associations are never folded: each one is its own fact.
  // Kinds are agent.js `linkKind`'s, so a roam the access point forced
  // folds as a kick.
  function groupable(kind) {
    return kind === "roam" || kind === "kick" || kind === "drop"
      || kind === "disassociate" || kind === "rate-drop" || kind === "disruption"
      || kind === "band-change" || kind === "channel-change"
  }

  function foldEvents(list) {
    var out = []
    var cut = false
    for (var i = 0; i < list.length; i++) {
      var e = list[i]
      // A short absence is not listed, and ends the episode before it.
      if (Agent.awayFolds(e)) { cut = true; continue }
      var k = Agent.linkKind(e)
      var g = out.length && !cut ? out[out.length - 1] : null
      cut = false
      if (g && g.kind === k && groupable(k)
          && (g.oldestTs - e.ts) <= episodeGapS) {
        g.count += 1
        g.oldestTs = e.ts
        g.members.push(e)
      } else {
        out.push({kind: k, ts: e.ts, oldestTs: e.ts,
                  count: 1, members: [e], first: e})
      }
    }
    return out
  }

  // The access points moved to, by the person's own names for them (the
  // agent's `ap`, from HopSense's access-points.csv). Never an address:
  // the agent hands a reader none.
  function roamTargets(members) {
    var seen = []
    for (var i = 0; i < members.length; i++) {
      var to = members[i].ap ? members[i].ap.to : null
      if (to && seen.indexOf(to) < 0) seen.push(to)
    }
    return seen
  }

  // Which access points did the kicking, and every distinct reason given
  // (the 802.11 reason code and its words, the agent's `cause`).
  function kickSources(members) {
    var aps = [], whys = []
    for (var i = 0; i < members.length; i++) {
      var m = members[i]
      var from = m.ap ? m.ap.from : null
      if (from && aps.indexOf(from) < 0) aps.push(from)
      var c = m.cause
      if (c && typeof c.reason === "number") {
        var why = "reason " + c.reason + (c.reason_text ? ": " + c.reason_text : "")
        if (whys.indexOf(why) < 0) whys.push(why)
      }
    }
    return {aps: aps, why: whys.length ? whys.join("; ") : null}
  }

  function lowestRate(members) {
    var low = null
    for (var i = 0; i < members.length; i++) {
      var m = /dropped to (\d+)/.exec(members[i].detail || "")
      if (m && (low === null || Number(m[1]) < low)) low = Number(m[1])
    }
    return low
  }

  function describeEpisode(g) {
    if (g.count === 1) return describe(g.first)
    if (g.kind === "roam") {
      var aps = roamTargets(g.members)
      return "Roamed " + g.count + "×"
        + (aps.length > 1 ? " between " + aps.join(" ↔ ")
           : aps.length === 1 ? " to " + aps[0] : "")
    }
    if (g.kind === "kick") {
      var k = kickSources(g.members)
      return "Kicked by the access point " + g.count + "\u00d7"
        + (k.aps.length ? " \u2014 " + k.aps.join(", ") : "")
        + (k.why ? " (" + k.why + ")" : "")
    }
    if (g.kind === "drop")
      return "Dropped by this machine " + g.count + "\u00d7"
    if (g.kind === "rate-drop") {
      var low = lowestRate(g.members)
      return "Tx rate dropped " + g.count + "×"
        + (low !== null ? ", lowest " + low + " Mbps" : "")
    }
    return describe(g.first) + " · " + g.count + "×"
  }

  // A folded episode reports how long it went on; a single event reports
  // its own duration, which for an instant event is nothing.
  function episodeDuration(g) {
    if (g.count === 1) return duration(g.first)
    var s = g.ts - g.oldestTs
    if (s < 60) return s + "s"
    if (s < 3600) return Math.floor(s / 60) + "m"
    return Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
  }


  // The list with nothing in it: quiet only when nothing at all was left
  // out; a gap, however short, was a time nothing was watched.
  function emptyWords(folded) {
    if (folded > 0)
      return "Nothing listed. " + folded + (folded === 1 ? " short gap" : " short gaps")
        + " of under a minute, when nothing was measured, left out."
    return "Nothing to report. A quiet log is the good outcome."
  }

  function describe(e) {
    // The leg an outage is charged to, said the way this panel always said
    // it. Anything else is the agent's own sentence (`detail`).
    if (e.kind === "outage" && e.leg === "wan")
      return "No internet. The router still answered, so the fault was upstream."
    if (e.kind === "outage" && e.leg === "local")
      return "Router unreachable — nothing on the local network answered."
    // Its own leg, because the `wan` sentence above blames upstream.
    if (e.kind === "outage" && e.leg === "tunnel")
      return "No connection through the VPN. The router still answered, so "
        + "the tunnel or its server was silent — not evidence about your ISP."
    // A time nothing was measured, in a person's words, naming what
    // measures (agent.js awayWords).
    var away = Agent.awayWords(e, Agent.sourceName(tab.panel.source))
    if (away !== "") return away
    // The agent's lifecycle sentences start in lower case ("installed
    // 0.1.96 unattended"); a row of this list starts as a sentence.
    var t = String(e.detail || e.kind || "")
    return t.charAt(0).toUpperCase() + t.slice(1)
  }

  function duration(e) {
    // Closed without its end being seen (the computer slept, the agent
    // stopped): the stored end is no measurement, so it is said in words.
    if (e.end_unseen) return "unknown"
    if (e.ended_ts === e.ts) return "\u2014"
    if (e.ended_ts === null || e.ended_ts === undefined)
      return e.open ? "ongoing" : "unknown"
    var s = e.ended_ts - e.ts
    if (s < 60) return s + "s"
    if (s < 3600) return Math.floor(s / 60) + "m " + (s % 60) + "s"
    return Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
  }

  component Caption: Text {
    textFormat: Text.PlainText
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  Item {
    width: parent.width
    height: dayLabel.implicitHeight
    visible: tab.dayShown
    Caption { id: dayLabel; text: "EXPERIENCE · LAST 24 H"; font.letterSpacing: 1 }
    Caption { anchors.right: parent.right; text: "by the minute" }
  }
  BandStrip {
    width: parent.width
    height: Style.space(22)
    visible: tab.dayShown
    cells: tab.dayShown ? Agent.bandCells(tab.panel.dayIndex) : []
    fills: tab.bandFills
    ground: tab.stripGround
    gap: tab.stripGap
  }
  Item {
    width: parent.width
    height: dayFrom.implicitHeight
    visible: tab.dayShown
    Caption {
      id: dayFrom
      text: tab.panel.dayIndex ? Agent.hhmm(tab.panel.dayIndex.from) + " yesterday" : ""
      font.pixelSize: Style.fontPx(0.75)
    }
    Caption { anchors.right: parent.right; text: "now"; font.pixelSize: Style.fontPx(0.75) }
  }

  Item {
    width: parent.width
    height: weekLabel.implicitHeight
    visible: tab.weekShown
    Row {
      spacing: Style.space(6)
      Caption { id: weekLabel; text: "LAST 7 DAYS"; font.letterSpacing: 1 }
      // What a faint hour means, behind an (i).
      Caption {
        text: "󰋽"   // nf-md-information_outline
        color: weekTip.hovered ? tab.panel.fg : tab.panel.dim
        HoverHandler { id: weekTip }
        PanelToolTip {
          visible: weekTip.hovered
          text: "Each hour is the median of its minutes' index. A faint hour had "
            + "an index for fewer than half of the minutes measured in it; the "
            + "rest were withheld (an outage, a sign-in page, paused) or are "
            + "from before HopSense 0.1.97."
        }
      }
    }
    Caption { anchors.right: parent.right; text: "by the hour" }
  }
  BandStrip {
    width: parent.width
    height: Style.space(22)
    visible: tab.weekShown
    cells: tab.weekShown ? Agent.bandCells(tab.panel.weekIndex) : []
    marks: tab.weekDays.map(function (d) { return d.at }).filter(function (x) { return x > 0 })
    fills: tab.bandFills
    ground: tab.stripGround
    gap: tab.stripGap
    rule: tab.panel.dim
  }
  Item {
    id: weekLabels
    width: parent.width
    height: Style.space(12)
    visible: tab.weekShown
    Repeater {
      model: tab.weekDays
      Caption {
        required property var modelData
        // A day's name where its part of the week has room for it. The
        // row's width by its id: a delegate's parent is null while the
        // Repeater makes it, which threw a TypeError for every day.
        visible: modelData.part * weekLabels.width > implicitWidth + Style.space(6)
        x: modelData.mid * weekLabels.width - implicitWidth / 2
        text: modelData.name
        font.pixelSize: Style.fontPx(0.75)
      }
    }
  }

  // The key: the five bands, a withheld index, and nothing measured.
  Flow {
    width: parent.width
    spacing: Style.space(10)
    visible: tab.dayShown || tab.weekShown
    Repeater {
      model: [["excellent", "excellent"], ["good", "good"], ["okay", "okay"],
              ["fair", "fair"], ["poor", "poor"], ["gap", "no index"], ["ground", "not measured"]]
      Row {
        required property var modelData
        spacing: Style.space(5)
        Rectangle {
          width: Style.space(8); height: Style.space(8)
          anchors.verticalCenter: parent.verticalCenter
          color: parent.modelData[0] === "gap" ? tab.stripGap
            : parent.modelData[0] === "ground" ? tab.stripGround
            : tab.bandFills[parent.modelData[0]]
        }
        Caption { text: parent.modelData[1]; anchors.verticalCenter: parent.verticalCenter }
      }
    }
  }

  PanelSeparator { width: parent.width; visible: tab.dayShown || tab.weekShown }

  Item {
    width: parent.width
    height: eventsLabel.implicitHeight

    Caption {
      id: eventsLabel
      text: "WHAT HAPPENED · LAST 24 H"
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: {
        var n = tab.events.length + tab.leftOut
        var out = n === 0 ? "" : n + (n === 1 ? " event" : " events")
        if (tab.foldedGaps > 0)
          out += (out ? " \u00b7 " : "") + tab.foldedGaps
            + (tab.foldedGaps === 1 ? " short gap not listed" : " short gaps not listed")
        return out
      }
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Text {
    textFormat: Text.PlainText
    width: parent.width
    wrapMode: Text.WordWrap
    visible: tab.events.length === 0
    text: tab.emptyWords(tab.foldedGaps)
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Column {
    width: parent.width
    spacing: Style.space(9)

    Repeater {
      model: tab.shownEpisodes

      Row {
        id: eventRow
        required property var modelData
        width: parent.width
        spacing: Style.space(10)

        readonly property color tone: {
          var k = eventRow.modelData.kind
          // Two link events keep colours of their own: a roam is purple
          // because it is neither good nor bad, an association is the link
          // coming up. Everything else takes the severity the agent stored
          // WITH the event, so a kind added on the agent's side arrives
          // coloured. This used to be a second table keyed by kind, and
          // 0.2.4's gateway-quiet shipped warn-toned in the database and
          // accent-toned here because that table never learned of it.
          // A VPN span shares it: a mode the connection was in, not a fault.
          if (k === "roam" || k === "vpn") return "#bb9af7"
          if (k === "associate") return tab.panel.okTone
          var s = eventRow.modelData.first ? eventRow.modelData.first.severity : undefined
          if (s === "error" || s === "critical") return Commons.Color.urgent
          if (s === "warn") return tab.panel.warnTone
          if (k === "kick" || k === "drop" || k === "disassociate" || k === "rate-drop")
            return tab.panel.warnTone
          return Commons.Color.accent
        }

        Text {
          textFormat: Text.PlainText
          width: Style.space(64)
          text: {
            var d = new Date(eventRow.modelData.ts * 1000)
            return d.toLocaleString(Qt.locale(), "ddd HH:mm")
          }
          color: tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
        }

        Rectangle {
          width: Style.space(5)
          height: Style.space(5)
          color: eventRow.tone
          anchors.verticalCenter: parent.verticalCenter
        }

        Text {
          textFormat: Text.PlainText
          width: parent.width - Style.space(64) - Style.space(5)
            - Style.space(54) - Style.space(10) * 3
          text: tab.describeEpisode(eventRow.modelData)
          color: tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
          wrapMode: Text.WordWrap
        }

        Text {
          textFormat: Text.PlainText
          width: Style.space(54)
          horizontalAlignment: Text.AlignRight
          text: tab.episodeDuration(eventRow.modelData)
          color: eventRow.modelData.count === 1 && eventRow.modelData.first.open === true
            && !eventRow.modelData.first.end_unseen
            ? Commons.Color.urgent : tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.caption
        }
      }
    }
  }

  Text {
    width: parent.width
    visible: tab.hiddenEvents > 0
    textFormat: Text.PlainText
    text: "+ " + tab.hiddenEvents + " earlier "
      + (tab.hiddenEvents === 1 ? "event" : "events")
      + " — the copied report has the full list."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    wrapMode: Text.WordWrap
  }

  PanelSeparator { width: parent.width }

  Item {
    width: parent.width
    height: Math.max(copyHint.implicitHeight, copyButton.height)

    Text {
      id: copyHint
      textFormat: Text.PlainText
      width: parent.width - copyButton.width - Style.space(12)
      anchors.verticalCenter: parent.verticalCenter
      text: "Copies a plain-text summary of the last 24 hours — timestamps, "
        + "both legs, loss and events. The thing an ISP asks for."
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      wrapMode: Text.WordWrap
    }

    Rectangle {
      id: copyButton
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      width: copyText.implicitWidth + Style.space(24)
      height: Style.space(28)
      color: copyHover.hovered
        ? Style.hoverFillFor(tab.panel.fg, Commons.Color.accent)
        : Style.normalFillFor(tab.panel.fg, Commons.Color.accent)
      border.width: Style.normalBorderWidth
      border.color: Style.normalBorderFor(tab.panel.fg, Commons.Color.accent)

      Text {
        id: copyText
        textFormat: Text.PlainText
        anchors.centerIn: parent
        text: tab.panel.reportState === "copied" ? "󰄬 Copied"   // nf-md-check
          : tab.panel.reportState === "copying" ? "󰆏 Copying…"   // nf-md-content_copy
          : tab.panel.reportState === "failed" ? "󰆏 Not copied"   // nf-md-content_copy
          : "󰆏 Copy report"   // nf-md-content_copy
        color: tab.panel.fg
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.bodySmall
      }
      HoverHandler { id: copyHover }
      TapHandler {
        onTapped: tab.panel.copyReport()
      }
      // Copied or not, said for two seconds, then the button again.
      Timer {
        interval: 2000
        running: tab.panel.reportState === "copied" || tab.panel.reportState === "failed"
        onTriggered: tab.panel.reportState = ""
      }
    }
  }
}
