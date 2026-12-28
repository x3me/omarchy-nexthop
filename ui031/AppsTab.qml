pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "format.js" as Fmt
import "agent.js" as Agent

// Who is using the connection: top applications by TCP traffic, with an
// honest bucket for what no unprivileged tool can attribute (QUIC/UDP,
// protocol overhead). The agent's `apps` module, read every 3 s while this
// tab is open (the bar streams `apps` only then). Rates are over the
// agent's last interval; totals are since the module turned on or the
// agent started. Nothing of it leaves the computer.
//
// A program's name is what the program calls itself: any program of this
// user's can call itself `firefox`. It is shown as plain text, never as
// markup, like every Text here.
Column {
  id: tab

  required property var panel

  spacing: Style.space(12)

  readonly property var module: Agent.appsOf(panel.live, panel.appsData)
  readonly property var apps: module && Agent.isList(module.top) ? module.top : []
  readonly property var other: module ? module.other : null
  readonly property string sinceText: module && typeof module.since === "number"
    ? "totals since " + Agent.hhmm(module.since) : ""

  // The system's and other users' programs are one row with no name (the
  // agent's `other_user`: owned by another account, root's services among
  // them); the agent never looks into them.
  function nameOf(a) {
    if (a.other_user) return "System & other users"
    return a.name ? String(a.name) : "unnamed"
  }


  Item {
    width: parent.width
    height: appsLabel.implicitHeight

    Text {
      id: appsLabel
      textFormat: Text.PlainText
      text: "TOP APPLICATIONS · TCP"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
      font.letterSpacing: 1
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: tab.sinceText
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Text {
    textFormat: Text.PlainText
    visible: tab.apps.length === 0
    width: parent.width
    wrapMode: Text.WordWrap
    text: tab.module ? "Collecting — the first reading lands within a few seconds."
      : "Off. Settings turns on Apps using the network."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Column {
    width: parent.width
    spacing: Style.space(10)

    Repeater {
      model: tab.apps

      Column {
        id: appRow
        required property var modelData
        width: parent.width
        spacing: Style.space(4)

        Item {
          width: parent.width
          height: nameText.implicitHeight

          Text {
            id: nameText
            textFormat: Text.PlainText
            text: tab.nameOf(appRow.modelData)
              + (appRow.modelData.conns > 0
                 ? "  ·  " + appRow.modelData.conns
                   + (appRow.modelData.conns === 1 ? " conn" : " conns")
                 : "")
              // The kernel's round trip for this app's own sockets. Absent
              // for an app the kernel has not timed — QUIC-only traffic
              // shows no figure rather than a misleading zero.
              + (typeof appRow.modelData.rtt_ms === "number"
                 ? "  ·  " + appRow.modelData.rtt_ms.toFixed(0) + " ms"
                 : "")
            color: tab.panel.fg
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.bodySmall
          }
          Text {
            textFormat: Text.PlainText
            anchors.right: parent.right
            text: "󰇚 " + Fmt.rate(appRow.modelData.down_bytes_per_s)
              + "   󰕒 " + Fmt.rate(appRow.modelData.up_bytes_per_s)
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
        }

        // Second row: the last minute as a half-width strip of stacked
        // mini-bars (download in accent, upload above in amber, newest on
        // the right, scaled to this app's own busiest moment) with the
        // session totals beside it.
        Item {
          width: parent.width
          height: Math.max(strip.height, sessionText.implicitHeight)

          Row {
            id: strip
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            width: Math.round(parent.width * 0.5)
            height: Style.space(9)
            spacing: Math.max(1, Style.spaceReal(1.5))

            // The last minute, oldest first: [t, down, up] a point.
            readonly property var hist: Agent.isList(appRow.modelData.hist)
              ? appRow.modelData.hist : []
            readonly property int slots: 20
            readonly property real slotW:
              (width - spacing * (slots - 1)) / slots
            readonly property real peak: {
              var p = 1024
              for (var i = 0; i < hist.length; i++)
                p = Math.max(p, (hist[i][1] || 0) + (hist[i][2] || 0))
              return p
            }

            Repeater {
              model: strip.slots

              Item {
                id: histSlot
                required property int index
                readonly property var sample: {
                  var h = strip.hist
                  var i = h.length - strip.slots + index
                  return i >= 0 && i < h.length ? h[i] : null
                }
                width: strip.slotW
                height: strip.height

                Rectangle {
                  anchors.bottom: parent.bottom
                  width: parent.width
                  height: 1
                  color: Qt.rgba(tab.panel.fg.r, tab.panel.fg.g,
                                 tab.panel.fg.b, 0.12)
                }
                Rectangle {
                  id: rxSeg
                  anchors.bottom: parent.bottom
                  width: parent.width
                  height: histSlot.sample
                    ? Math.min(parent.height,
                        parent.height * (histSlot.sample[1] || 0) / strip.peak)
                    : 0
                  color: Commons.Color.accent
                }
                Rectangle {
                  anchors.bottom: rxSeg.top
                  width: parent.width
                  height: histSlot.sample
                    ? Math.min(parent.height - rxSeg.height,
                        parent.height * (histSlot.sample[2] || 0) / strip.peak)
                    : 0
                  color: tab.panel.warnTone
                }
              }
            }
          }

          Text {
            id: sessionText
            textFormat: Text.PlainText
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            text: Fmt.bytes(appRow.modelData.down_total_bytes)
              + " down · " + Fmt.bytes(appRow.modelData.up_total_bytes) + " up"
            color: tab.panel.dim
            font.family: tab.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
        }
      }
    }
  }

  PanelSeparator {
    width: parent.width
    visible: !!tab.other
  }

  Item {
    width: parent.width
    visible: !!tab.other
    height: otherText.implicitHeight

    Text {
      id: otherText
      textFormat: Text.PlainText
      text: "Unattributed (QUIC, UDP, overhead)"
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    Text {
      textFormat: Text.PlainText
      anchors.right: parent.right
      text: tab.other
        ? "󰇚 " + Fmt.rate(tab.other.down_bytes_per_s) + "   󰕒 " + Fmt.rate(tab.other.up_bytes_per_s)
        : ""
      color: tab.panel.dim
      font.family: tab.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Text {
    textFormat: Text.PlainText
    width: parent.width
    visible: !!tab.module
    text: "Per-app numbers come from each TCP connection's own counters — no "
      + "packet capture, no root. QUIC (much of Chrome and YouTube) is UDP, "
      + "which Linux only attributes to privileged tools; it shows above as "
      + "unattributed instead of pretending the TCP list is everything."
      + (tab.module && tab.module.truncated
         ? " More connections were open than are read, so some are not counted." : "")
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    wrapMode: Text.WordWrap
  }
}
