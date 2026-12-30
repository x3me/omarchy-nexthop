pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "agent.js" as Agent

// What the panel shows instead of its tabs while there is no reading, and
// above them while the engine is behind its pin.
//
// Nexthop's engine (the session's usual source):
// - not installed: one press installs it, bin/install-engine, the engine
//   this plugin pins, from hopsense.net, checked against its SHA-256 before
//   it is used, for this user, with no root, no account and no service;
// - behind the pin, or too old for the arguments it is run with: Update
//   engine, the same press, the version before kept;
// - its bytes not the build its folder names: not run, Install again;
// - starting, or started again after an exit: said, nothing to press;
// - stepped aside because HopSense runs: Use HopSense, a press.
// HopSense (when it ran as the session began): not running, not there any
// more, too old, too new; never left for the engine without a press (Use
// Nexthop's engine).
Column {
  id: card

  required property var panel
  readonly property string status: panel.agentStatus
  readonly property var host: panel.hostWidget
  readonly property string source: host ? String(host.source || "") : ""
  readonly property string engineState: host ? String(host.engineState || "") : ""
  readonly property bool engineBehind: !!(host && host.engineBehind)
  readonly property var versions: host ? host.engineVersions : null
  // Its bytes fail the digest its folder is named by: bin/agent will not
  // run it (exit 65), and `install-engine status` says so before a start.
  readonly property bool damaged: source === "engine"
    && (engineState === "damaged" || status === "damaged" || Agent.engineDamaged(versions))
  readonly property bool incompatible: source === "engine" && engineState === "incompatible"

  // The engine's source, public: the agent HopSense publishes, built under
  // Nexthop's name.
  readonly property string sourceUrl: "https://github.com/x3me/hopsense"
  readonly property string readmeUrl: "https://github.com/x3me/omarchy-nexthop#its-engine"

  readonly property string haveVersion: panel.live && panel.live.agent_version
    ? String(panel.live.agent_version) : ""

  // The install button's run, or the session's own (host.autoInstalling),
  // as the bar entry keeps them.
  readonly property bool installing: host ? host.installing === true : false
  readonly property string installStage: host ? String(host.shownStage || "") : ""
  readonly property bool autoInstalling: !!(host && host.autoInstalling)
  // Why the session's own install is holding back or stopped, with when it
  // tries again (agent.js autoWords); "" when there is nothing to say.
  readonly property string autoLine: host && !installing && host.session
    ? Agent.autoWords({ state: String(host.session.autoState || ""), outcome: String(host.session.autoOutcome || ""),
                        again: host.session.autoAgain })
    : ""
  readonly property string installOutcome: host ? String(host.installOutcome || "") : ""
  readonly property bool installFailed: installOutcome !== "" && !Agent.installFound(installOutcome)

  readonly property bool yielded: source === "engine" && engineState === "yielded"
  readonly property bool noService: !!(host && host.noService)
  readonly property int holder: host ? host.engineHolder : 0
  // Said over the tabs as well: what keeps the engine from running.
  readonly property bool engineHeld: source === "engine"
    && (engineState === "old-running" || engineState === "elsewhere" || engineState === "blocked")
  readonly property bool needsInstall: source === "engine" && status === "missing" && !yielded
  readonly property bool needsUpdate: source === "engine" && !yielded
    && (engineBehind || status === "update-agent" || incompatible || damaged)
  readonly property bool showInstall: needsInstall || needsUpdate
  readonly property bool hopsenseLost: source === "hopsense"
    && (status === "missing" || status === "not-running")

  // Shown while there is nothing to read, and as one line over the tabs
  // while the engine is behind.
  readonly property bool shown: (!panel.agentReady && status !== "" && source !== "")
    || needsUpdate || yielded || engineHeld || noService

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

  Words {
    small: true
    text: card.noService ? "NEXTHOP" : (card.source === "hopsense" ? "HOPSENSE" : "NEXTHOP'S ENGINE")
    color: card.panel.dim
    font.letterSpacing: 1
  }

  Words {
    width: parent.width
    wrapMode: Text.WordWrap
    text: {
      if (card.noService)
        return "This bar does not hand Nexthop's widget its service, so nothing is "
          + "read. Nexthop needs Omarchy's own bar."
      if (card.yielded)
        return "HopSense is running on this computer, so Nexthop's engine stepped "
          + "aside. HopSense keeps its own history and settings."
      if (card.source === "engine" && card.engineState === "old-running")
        return Agent.oldEngineWords(card.host ? card.host.retireFacts : null)
      if (card.source === "engine" && card.engineState === "elsewhere")
        return "Another Nexthop engine already runs for this account"
          + (card.holder ? " (pid " + card.holder + ")" : "")
          + ", outside this desktop session. It was left alone; this panel shows what "
          + "it measures."
      if (card.source === "engine" && card.engineState === "blocked")
        return "An engine left by an earlier session"
          + (card.holder ? " (pid " + card.holder + ")" : "")
          + " would not stop, so this one cannot start. It is asked again each minute."
      if (card.source === "engine") {
        if (card.installOutcome === "done" && card.status === "not-running")
          return Agent.installWords("done")
        if (card.autoInstalling)
          return Agent.autoWords({ state: "installing" })
        if (card.needsInstall)
          return "Measures this computer's connection."
        if (card.damaged)
          return "The engine's file does not match its checksum, so it is not run. "
            + "Install it again: the same checked download."
        if (card.incompatible && !card.engineBehind)
          return "This engine is older than this Nexthop and does not take the "
            + "options it is started with."
        if (card.needsUpdate && card.versions && card.versions.pinned)
          return card.versions.installed === card.versions.pinned
            ? "This Nexthop pins a newer build of its engine " + card.versions.pinned + "."
            : "Nexthop's engine " + card.versions.pinned + " is out"
              + (card.versions.installed ? "; this computer has " + card.versions.installed + "." : ".")
        if (card.status === "update-plugin")
          return "This engine speaks a newer format than this Nexthop reads. Update the "
            + "plugin:\nomarchy plugin update io.github.x3me.nexthop"
        if (card.engineState === "waiting")
          return "The engine of the shell before is still closing; this one starts as "
            + "soon as it has."
        if (card.engineState === "restarting")
          return "The engine stopped, and starts again on its own."
        if (card.engineState === "stopped")
          return "The engine is stopped."
        return "The engine is starting."
      }
      if (card.status === "update-agent")
        return "This Nexthop reads HopSense " + Agent.MIN_AGENT + " or later"
          + (card.haveVersion ? "; this computer has " + card.haveVersion + "." : ".")
          + " HopSense updates itself; check again once it has."
      if (card.status === "update-plugin")
        return "HopSense on this computer speaks a newer format than this "
          + "Nexthop reads. Update the plugin:\n"
          + "omarchy plugin update io.github.x3me.nexthop"
      if (card.status === "not-running")
        return "HopSense is installed, but nothing is measuring. Start it from the "
          + "app menu, or use Nexthop's own engine."
      return "HopSense is no longer installed on this computer."
    }
  }

  // ---- one press: install or update the engine -------------------------------------
  Item {
    width: parent.width
    visible: card.showInstall
    height: visible ? Math.max(installButton.height, installAside.implicitHeight) : 0

    CardButton {
      id: installButton
      objectName: "install-engine"
      label: card.needsInstall
        ? "󰇚 Install Nexthop's engine"   // nf-md-download
        : card.damaged && !card.engineBehind
          ? "󰇚 Install engine again"   // nf-md-download
          : "󰇚 Update engine"   // nf-md-download
      // While the session installs it, no second press.
      visible: !card.autoInstalling
      active: !card.installing
      onActivated: if (card.host) card.host.installEngine()
    }
    // Beside the action: what it costs, how far it has got, or why it
    // stopped.
    Words {
      id: installAside
      objectName: "install-aside"
      small: true
      x: installButton.visible ? installButton.width + Style.space(12) : 0
      y: lineCount > 1 ? 0 : (installButton.height - implicitHeight) / 2
      width: parent.width - x
      wrapMode: Text.WordWrap
      text: card.installing
        ? (Agent.installStageWords(card.installStage) || "Starting…")
        : (card.installOutcome !== "" ? Agent.installWords(card.installOutcome)
           : card.autoLine !== "" ? card.autoLine
           : "About 10 MB")
      color: card.installFailed || (card.autoLine !== "" && card.installOutcome === "") ? card.panel.warnTone
        : (card.installing ? card.panel.fg : card.panel.dim)
    }
    // Where it comes from and what it is, behind an (i) beside the size.
    Text {
      id: installInfo
      readonly property bool idle: !card.installing && card.installOutcome === "" && card.autoLine === ""
      visible: idle
      textFormat: Text.PlainText
      x: installAside.x + installAside.contentWidth + Style.space(8)
      y: installAside.y
      text: "󰋽"   // nf-md-information_outline
      color: installInfoHover.hovered ? card.panel.fg : card.panel.dim
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.caption
      HoverHandler { id: installInfoHover }
      PanelToolTip {
        visible: installInfoHover.hovered && installInfo.idle
        // The shell's tooltip wraps only once its width is capped.
        width: Math.min(implicitWidth, Style.space(360))
        text: "Nexthop's engine: HopSense's open-source agent, built under Nexthop's name. "
          + "From hopsense.net, the one build this Nexthop pins, checked against its SHA-256 "
          + "before it is used. Installed for your user: no account, no root. Nexthop "
          + "installs it by itself when enabled, except on a phone's hotspot, a metered "
          + "connection or offline, where it waits for this press."
      }
    }
  }

  // ---- one press: the other source ----------------------------------------------------
  CardButton {
    objectName: "use-hopsense"
    visible: card.yielded
    label: "Use HopSense"
    onActivated: if (card.host && card.host.session) card.host.session.useHopSense()
  }
  CardButton {
    objectName: "use-engine"
    visible: card.hopsenseLost
    label: "Use Nexthop's engine"
    onActivated: if (card.host && card.host.session) card.host.session.useEngine()
  }

  Column {
    spacing: Style.space(4)
    visible: card.needsInstall
    height: visible ? implicitHeight : 0

    LinkText {
      url: card.readmeUrl
      label: "󰋽  What it installs, and how to remove it"   // nf-md-information_outline
    }
    LinkText {
      url: card.sourceUrl
      label: "󰊤  Source: github.com/x3me/hopsense"   // nf-md-github
    }
  }

  // Look again: after HopSense was started or stopped by hand. Not on the
  // card of an engine that gave way: there it restarted the engine, which
  // gave way again, beside Use HopSense. A HopSense that has since gone is
  // reached through Use HopSense, whose card then offers Nexthop's engine.
  CardButton {
    visible: !card.needsInstall && !card.needsUpdate && !card.yielded
    label: "󰑐 Check again"   // nf-md-refresh
    onActivated: if (card.host) card.host.checkAgain()
  }
}
