pragma ComponentBehavior: Bound

import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "agent.js" as Agent

// Told once. For someone who ran Nexthop before 0.3.0: what changed when it
// moved onto its new engine, and where the old history is, untouched, with
// the one command that removes it, by its exact path. Shown only where
// Nexthop 0.2's own files are (Panel's oldData), so never on a fresh
// install, and never naming the new engine's folder, which is
// ~/.local/state/nexthop-engine, a sibling. For everyone:
// which measurements the plugin turned on in its name, as HopSense's agent
// asks to be said (`modules --json`, `defaults.line`). Dismissed for good,
// remembered on the bar entry and in the agent.
//
// A Column lays out only its visible children, so the lines that come and go
// here need no `height: visible ? implicitHeight : 0` of their own; with one,
// each wrapped line's height was asked for while it was being laid out (a
// binding loop the headless harness showed).
Column {
  id: card

  required property var panel
  readonly property bool switchNote: panel.switchNoteDue
  readonly property bool toldLine: panel.toldLineDue
  readonly property bool trayLine: panel.trayLineDue
  readonly property bool receipt: panel.receiptDue
  readonly property var facts: panel.retireFacts

  spacing: Style.space(8)

  // What became of nexthopd, from bin/nexthop-retire's facts: what is true
  // now, whoever acted.
  readonly property string engineLine: {
    var f = card.facts
    if (!f) return ""
    var out = []
    if (f.unitOff)
      out.push("Its old engine, nexthopd, is stopped and its systemd unit turned "
        + "off; ~/.config/systemd/user/nexthopd.service can be deleted.")
    else if (f.stopped > 0)
      out.push("Its old engine, nexthopd, was stopped.")
    else
      out.push("Its old engine, nexthopd, no longer runs.")
    if (f.elsewhere > 0)
      out.push("A nexthopd started from another folder still runs; it was left alone.")
    if (f.unitKept)
      out.push("A nexthopd.service that is not this plugin's was left as it is.")
    return out.join(" ")
  }

  // Each module on in Nexthop's name, with what it reads and costs, in the
  // agent's own words: the one text every surface shows for it.
  readonly property string consentTip: {
    var d = card.panel.modulesData
    var list = d && Agent.isList(d.modules) ? d.modules : []
    var out = []
    for (var i = 0; i < list.length; i++) {
      var m = list[i]
      if (m && m.by === "nexthop" && m.title && m.consent)
        out.push(String(m.title).toUpperCase() + "\n" + m.consent)
    }
    return out.join("\n\n")
  }

  Text {
    textFormat: Text.PlainText
    visible: card.switchNote
    text: "NEXTHOP HAS A NEW ENGINE"
    color: card.panel.dim
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  // A word that acts, dim until hovered: Turn off, Show it.
  component Action_: Text {
    id: act
    signal pressed()
    textFormat: Text.PlainText
    color: actHover.hovered ? card.panel.fg : card.panel.dim
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
    HoverHandler { id: actHover; cursorShape: Qt.PointingHandCursor }
    TapHandler { onTapped: act.pressed() }
  }

  component Line: Text {
    textFormat: Text.PlainText
    width: card.width
    wrapMode: Text.WordWrap
    color: card.panel.fg
    font.family: card.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  // The note in one line, the rest behind its (i): the history, and what of
  // the plan this session's carry wrote, when every write succeeded
  // (Panel's planCarried).
  readonly property string switchTip: "Lighter on this computer: 0.60 % of a core where nexthopd "
    + "took 4.36 %, measured side by side on one laptop.\n\n"
    + (card.panel.checksOffCarried
       ? "Regular speed-check interval: 24 hours, the engine's longest (Nexthop 0.2's checks were off). "
         + "It still checks on its first run, after a move to another network or Wi-Fi band, and again "
         + "to confirm a low result.\n\n" : "")
    + "Nexthop 0.2's history stays on disk, untouched and not carried over: "
    + card.panel.tildePath(card.panel.stateDir) + "."
    + (card.engineLine !== "" ? "\n\n" + card.engineLine : "")
  Item {
    width: parent.width
    visible: card.switchNote
    height: visible ? switchText.implicitHeight : 0

    Line {
      id: switchText
      width: parent.width - switchInfo.implicitWidth - Style.space(12)
      text: (card.panel.source === "hopsense" ? "HopSense keeps its own history" : "History starts fresh")
        + (card.panel.planCarried !== "" ? " · " + card.panel.planCarried : "")
        + (card.panel.checksOffCarried ? " · regular speed-check interval: 24 hours" : "")
    }
    Text {
      id: switchInfo
      textFormat: Text.PlainText
      anchors.right: parent.right
      anchors.top: parent.top
      text: "󰋽"   // nf-md-information_outline
      color: switchInfoHover.hovered ? card.panel.fg : card.panel.dim
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
      HoverHandler { id: switchInfoHover }
      PanelToolTip {
        visible: switchInfoHover.hovered
        width: Math.min(implicitWidth, Style.space(360))
        text: card.switchTip
      }
    }
  }

  // Removing 0.2's history: behind its own word, never run from here. The
  // exact command, quoted where it needs to be, to copy and run in a
  // terminal. Shown only with the note, which waits for nexthopd to be
  // confirmed gone (Panel's switchNoteDue).
  property bool removalShown: false
  readonly property string removal: "rm -r " + Agent.shellWord(card.panel.stateDir)
  property string copyState: ""   // "" | copied | failed
  Action_ {
    visible: card.switchNote && !card.removalShown
    text: "Remove Nexthop 0.2's history…"
    onPressed: card.removalShown = true
  }
  Item {
    width: parent.width
    visible: card.switchNote && card.removalShown
    height: visible ? Math.max(removalText.implicitHeight, copyIt.implicitHeight) : 0

    Text {
      id: removalText
      textFormat: Text.PlainText
      width: parent.width - copyIt.implicitWidth - Style.space(12)
      wrapMode: Text.WrapAnywhere
      text: card.removal
      color: card.panel.dim
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    Action_ {
      id: copyIt
      anchors.right: parent.right
      anchors.top: parent.top
      text: card.copyState === "copied" ? "Copied" : card.copyState === "failed" ? "Copy failed" : "󰆏 Copy"   // nf-md-content_copy
      onPressed: {
        if (copyCmd.running) return
        copyCmd.text = card.removal
        copyCmd.stdinEnabled = true
        copyCmd.running = true
      }
    }
  }
  Process {
    id: copyCmd
    property string text: ""
    command: ["wl-copy"]
    stdinEnabled: true
    onRunningChanged: {
      if (!running) return
      copyCmd.write(copyCmd.text)
      copyCmd.stdinEnabled = false
    }
    onExited: function (code, status) { card.copyState = code === 0 ? "copied" : "failed" }
  }

  // The engine's receipt: one line, the rest behind its (i). Where it came
  // from is what is installed now (agent.js receiptOrigin, from the bar's
  // `install-engine status`): the pinned build by its digest, or another
  // one kept as it is, never claimed as the download it was not. Removing
  // the plugin and deleting the engine's history are two steps, the second
  // optional and only once nothing uses its files: the README's Remove.
  readonly property string engineVersion: card.panel.live && card.panel.live.agent_version
    ? String(card.panel.live.agent_version) : ""
  readonly property var versions: card.panel.hostWidget ? card.panel.hostWidget.engineVersions : null
  readonly property string origin: Agent.receiptOrigin(card.versions)
  readonly property string receiptTip: "Nexthop's engine" + (card.engineVersion ? " " + card.engineVersion : "")
    + ": HopSense's open-source agent built under Nexthop's name"
    + (card.origin === "pinned"
       ? ", the one build this Nexthop pins, from hopsense.net, checked against its SHA-256 before it ran."
       : card.origin === "kept"
         ? ". The build installed here (" + card.versions.installed + ") was already here and is kept as it is: "
           + "not the one this Nexthop pins (" + card.versions.pinned + ")."
         : ".")
    + " It runs as your user while the shell runs, measures this computer's connection and checks "
    + "its speed on a schedule; no account, and its readings stay on this computer.\n\n"
    + "Turn it off: omarchy plugin disable io.github.x3me.nexthop\n"
    + "Remove it: omarchy plugin remove io.github.x3me.nexthop\n"
    + "Its history stays until you delete it, once nothing uses it: Remove in Nexthop's README, "
    + "github.com/x3me/omarchy-nexthop#remove"
  Item {
    width: parent.width
    visible: card.receipt
    height: visible ? receiptText.implicitHeight : 0

    Line {
      id: receiptText
      width: parent.width - receiptInfo.implicitWidth - Style.space(12)
      text: "Nexthop's engine" + (card.engineVersion ? " " + card.engineVersion : "") + " runs on this computer"
    }
    InfoMark {
      id: receiptInfo
      objectName: "receipt-info"
      anchors.right: parent.right
      anchors.top: parent.top
      bounds: card.panel.contentArea
      tip: card.receiptTip
      size: Style.font.bodySmall
      dimColor: card.panel.dim
      hotColor: card.panel.fg
    }
  }

  // The modules line, with Turn off (to the switches) and the consent texts
  // behind an (i).
  Item {
    width: parent.width
    visible: card.toldLine
    height: visible ? toldText.implicitHeight : 0

    Text {
      id: toldText
      textFormat: Text.PlainText
      width: parent.width - turnOff.implicitWidth - info.implicitWidth - Style.space(24)
      wrapMode: Text.WordWrap
      text: Agent.modulesLine(card.panel.modulesData)
      color: card.panel.fg
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    Text {
      id: info
      textFormat: Text.PlainText
      anchors.right: turnOff.left
      anchors.rightMargin: Style.space(12)
      anchors.top: parent.top
      text: "󰋽"   // nf-md-information_outline
      color: infoHover.hovered ? card.panel.fg : card.panel.dim
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
      HoverHandler { id: infoHover }
      PanelToolTip {
        visible: infoHover.hovered && card.consentTip !== ""
        // The shell's tooltip wraps only once its width is capped.
        width: Math.min(implicitWidth, Style.space(360))
        text: card.consentTip
      }
    }
    Action_ {
      id: turnOff
      anchors.right: parent.right
      anchors.top: parent.top
      text: "Turn off"
      onPressed: card.panel.showTab("Settings")
    }
  }

  // HopSense's own icon, hidden in Nexthop's name: once, with Show it.
  Item {
    width: parent.width
    visible: card.trayLine
    height: visible ? trayText.implicitHeight : 0

    Line {
      id: trayText
      width: parent.width - showIt.implicitWidth - Style.space(12)
      text: "HopSense's own icon is hidden while this widget is on the bar."
    }
    Action_ {
      id: showIt
      anchors.right: parent.right
      anchors.top: parent.top
      text: "Show it"
      onPressed: card.panel.showTrayIcon()
    }
  }

  Rectangle {
    width: gotIt.implicitWidth + Style.space(24)
    height: Style.space(28)
    color: gotHover.hovered
      ? Style.hoverFillFor(card.panel.fg, Commons.Color.accent)
      : Style.normalFillFor(card.panel.fg, Commons.Color.accent)
    border.width: Style.normalBorderWidth
    border.color: Style.normalBorderFor(card.panel.fg, Commons.Color.accent)

    Text {
      id: gotIt
      textFormat: Text.PlainText
      anchors.centerIn: parent
      text: "󰄬 Got it"   // nf-md-check
      color: card.panel.fg
      font.family: card.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    HoverHandler { id: gotHover }
    TapHandler {
      onTapped: card.panel.dismissCard()
    }
  }

  PanelSeparator { width: parent.width }
}
