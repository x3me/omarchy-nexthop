pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "agent.js" as Agent

// What the panel shows instead of its tabs while there is no reading: no
// HopSense on this computer, one too old for this plugin, one whose format
// this plugin does not read, or one installed and not running.
//
// With no HopSense at all, one press installs it: bin/install-hopsense
// fetches the one release this plugin pins, from hopsense.net, checks it
// against its SHA-256 before anything in it is opened, and installs it for
// this user with no root, no account and no connection to any service. It
// runs on that press only. The page that gives the install by hand stays
// linked beside it, with the agent's source, so a person can read what
// they are about to run.
Column {
  id: card

  required property var panel
  readonly property string status: panel.agentStatus
  readonly property var host: panel.hostWidget

  // The agent's source, public since 2026-12-25.
  readonly property string sourceUrl: "https://github.com/x3me/hopsense"
  // PLACEHOLDER: the page that gives the install for Omarchy. It does not
  // exist yet (2026-12-26); it has to before this release goes out.
  readonly property string installUrl: "https://hopsense.net/omarchy"

  readonly property string haveVersion: panel.live && panel.live.agent_version
    ? String(panel.live.agent_version) : ""

  // The install button's run, as the bar entry keeps it.
  readonly property bool installing: host ? host.installing === true : false
  readonly property string installStage: host ? String(host.installStage || "") : ""
  readonly property string installOutcome: host ? String(host.installOutcome || "") : ""
  readonly property bool installFailed: installOutcome !== "" && !Agent.installFound(installOutcome)
  // Just installed, and the agent not reading yet: it is starting, not
  // stopped (the stream finds it within seconds).
  readonly property bool justInstalled: installOutcome === "done" && status === "not-running"

  spacing: Style.space(10)

  // Every text on the card: two sizes, one place.
  component Words: Text {
    property bool small: false
    textFormat: Text.PlainText
    color: card.panel.fg
    font.family: card.panel.fontFamily
    font.pixelSize: small ? Style.font.caption : Style.font.bodySmall
  }

  component LinkText: Words {
    id: link
    required property string url
    property string label: ""
    small: true
    text: label
    color: linkHover.hovered ? card.panel.fg : card.panel.dim
    HoverHandler { id: linkHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: Qt.openUrlExternally(link.url) }
  }

  component CardButton: Rectangle {
    id: button
    required property string label
    property bool active: true
    signal activated()
    width: buttonLabel.implicitWidth + Style.space(24)
    height: Style.space(28)
    opacity: active ? 1 : 0.5
    color: buttonHover.hovered && active
      ? Style.hoverFillFor(card.panel.fg, Commons.Color.accent)
      : Style.normalFillFor(card.panel.fg, Commons.Color.accent)
    border.width: Style.normalBorderWidth
    border.color: Style.normalBorderFor(card.panel.fg, Commons.Color.accent)

    Words {
      id: buttonLabel
      anchors.centerIn: parent
      text: button.label
    }
    HoverHandler { id: buttonHover; cursorShape: button.active ? Qt.PointingHandCursor : Qt.ArrowCursor }
    TapHandler {
      enabled: button.active
      onTapped: button.activated()
    }
  }

  // One heading for every state: the header's own line already says which
  // ("UPDATE HOPSENSE" twice, one under the other, was the first render).
  Words {
    small: true
    text: "NEXTHOP NOW RUNS ON HOPSENSE"
    color: card.panel.dim
    font.letterSpacing: 1
  }

  Words {
    width: parent.width
    wrapMode: Text.WordWrap
    text: {
      if (card.justInstalled)
        return Agent.installWords("done")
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
        + "It is not installed yet."
    }
  }

  // ---- one press: Install HopSense ------------------------------------------------
  Item {
    width: parent.width
    visible: card.status === "missing"
    height: visible ? Math.max(installButton.height, installAside.implicitHeight) : 0

    CardButton {
      id: installButton
      objectName: "install-hopsense"
      label: "󰇚 Install HopSense"   // nf-md-download
      active: !card.installing
      onActivated: if (card.host) card.host.installHopSense()
    }
    // Beside the action: what it costs, how far it has got, or why it
    // stopped.
    Words {
      id: installAside
      objectName: "install-aside"
      small: true
      x: installButton.width + Style.space(12)
      y: lineCount > 1 ? 0 : (installButton.height - implicitHeight) / 2
      width: parent.width - x
      wrapMode: Text.WordWrap
      text: card.installing
        ? (Agent.installStageWords(card.installStage) || "Starting…")
        : (card.installOutcome !== "" ? Agent.installWords(card.installOutcome)
           : "About 9 MB from hopsense.net · no account, no root")
      color: card.installFailed ? card.panel.warnTone
        : (card.installing ? card.panel.fg : card.panel.dim)
    }
  }

  Column {
    spacing: Style.space(4)
    visible: card.status === "missing" || card.status === "update-agent"
    height: visible ? implicitHeight : 0

    LinkText {
      url: card.installUrl
      label: card.status === "missing"
        ? "󰏌  Or by hand: hopsense.net/omarchy"   // nf-md-open_in_new
        : "󰏌  Install: hopsense.net/omarchy"   // nf-md-open_in_new
    }
    LinkText {
      url: card.sourceUrl
      label: "󰊤  Source: github.com/x3me/hopsense"   // nf-md-github
    }
  }

  CardButton {
    label: "󰑐 Check again"   // nf-md-refresh
    onActivated: if (card.host) card.host.checkAgain()
  }
}
