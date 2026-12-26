pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "agent.js" as Agent

// What the panel shows instead of its tabs while there is no reading: no
// HopSense on this computer, one too old for this plugin, one whose format
// this plugin does not read, or one installed and not running.
//
// No install command appears anywhere in this plugin, not even as text: the
// marketplace's security baseline refuses a download piped to a shell, and
// the agent's own installer is that. The card links to a page that gives
// the install, and to the agent's source, so a person can read what they
// are about to run before they run it.
Column {
  id: card

  required property var panel
  readonly property string status: panel.agentStatus

  // The agent's source, public since 2026-12-25.
  readonly property string sourceUrl: "https://github.com/x3me/hopsense"
  // PLACEHOLDER: the page that gives the install for Omarchy. It does not
  // exist yet (2026-12-26); it has to before this release goes out.
  readonly property string installUrl: "https://hopsense.net/omarchy"

  readonly property string haveVersion: panel.live && panel.live.agent_version
    ? String(panel.live.agent_version) : ""

  spacing: Style.space(10)

  Text {
    textFormat: Text.PlainText
    text: card.status === "update-agent" ? "UPDATE HOPSENSE"
      : card.status === "update-plugin" ? "UPDATE THE PLUGIN"
      : card.status === "not-running" ? "HOPSENSE IS NOT RUNNING"
      : "NEXTHOP NOW RUNS ON HOPSENSE"
    color: card.panel.dim
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  Text {
    textFormat: Text.PlainText
    width: parent.width
    wrapMode: Text.WordWrap
    text: {
      if (card.status === "update-agent")
        return "This Nexthop reads HopSense " + Agent.MIN_AGENT + " or later"
          + (card.haveVersion ? "; this computer has " + card.haveVersion + "." : ".")
          + " Update it from the page below, then check again."
      if (card.status === "update-plugin")
        return "HopSense on this computer speaks a newer format than this "
          + "Nexthop reads. Update the plugin:\n"
          + "omarchy plugin update io.github.x3me.nexthop"
      if (card.status === "not-running")
        return "It is installed, but nothing is measuring. Open HopSense from "
          + "the app menu to start it, then check again."
      return "HopSense is the open-source agent that does the measuring: the "
        + "same two legs, speed checks and history, kept on this computer. "
        + "It is not installed yet. Install it from the page below, then "
        + "check again."
    }
    color: card.panel.fg
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  component LinkText: Text {
    id: link
    required property string url
    property string label: ""
    textFormat: Text.PlainText
    text: label
    color: linkHover.hovered ? card.panel.fg : card.panel.dim
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.caption
    HoverHandler { id: linkHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: Qt.openUrlExternally(link.url) }
  }

  Column {
    spacing: Style.space(4)
    visible: card.status === "missing" || card.status === "update-agent"
    height: visible ? implicitHeight : 0

    LinkText {
      url: card.installUrl
      label: "󰏌  Install: hopsense.net/omarchy"   // nf-md-open_in_new
    }
    LinkText {
      url: card.sourceUrl
      label: "󰊤  Source: github.com/x3me/hopsense"   // nf-md-github
    }
  }

  Rectangle {
    width: againLabel.implicitWidth + Style.space(24)
    height: Style.space(28)
    color: againHover.hovered
      ? Style.hoverFillFor(card.panel.fg, Commons.Color.accent)
      : Style.normalFillFor(card.panel.fg, Commons.Color.accent)
    border.width: Style.normalBorderWidth
    border.color: Style.normalBorderFor(card.panel.fg, Commons.Color.accent)

    Text {
      id: againLabel
      textFormat: Text.PlainText
      anchors.centerIn: parent
      text: "󰑐 Check again"   // nf-md-refresh
      color: card.panel.fg
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    HoverHandler { id: againHover }
    TapHandler {
      onTapped: if (card.panel.hostWidget) card.panel.hostWidget.checkAgain()
    }
  }
}
