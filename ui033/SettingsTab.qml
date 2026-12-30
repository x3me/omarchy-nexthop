pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Ui
import "agent.js" as Agent

// The settings worth reaching without leaving the panel.
//
// Two owners. What is measured, and how the speed check behaves, belong to
// this session's source, Nexthop's engine or HopSense: they live in its own
// store and are changed through its commands (`modules on|off`, `settings
// set`), and the tab's first line says whose they are. What the bar shows and
// whether this plugin looks for its own updates are the plugin's: they
// live on the bar entry in ~/.config/omarchy/shell.json.
//
// Why this tab exists: Omarchy has no settings editor. Setup > Plugins
// enables, disables, adds, clones and removes — nothing anywhere edits a
// widget's own settings, and the shell keeps them inline on the bar entry.
Column {
  id: tab

  required property var panel

  spacing: Style.space(12)

  Component.onCompleted: panel.requestModules()

  readonly property var agentSettings: panel.live && panel.live.settings
    ? panel.live.settings : null

  // HopSense 0.1.97's switches; null (and their row not shown) from an
  // agent that does not say, and `tray_icon` off Linux.
  readonly property var trayIcon: Agent.settingSwitch(panel.live, "tray_icon")
  readonly property var notifyOutages: Agent.settingSwitch(panel.live, "notify_outages")
  readonly property var notifyWifi: Agent.settingSwitch(panel.live, "notify_wifi")
  readonly property var notifyQuality: Agent.settingSwitch(panel.live, "notify_quality")
  readonly property bool alertsShown: notifyOutages !== null || notifyWifi !== null
    || notifyQuality !== null

  // One of the agent's on/off settings: its switch, sent as a word.
  component AgentSwitch: ToggleSwitch {
    id: sw
    required property string settingKey
    required property var state_
    objectName: "agent-switch-" + settingKey
    visible: state_ !== null
    checked: state_ === true
    interactive: state_ !== null
    busy: tab.panel.writing
    foreground: tab.panel.fg
    onToggled: tab.panel.setAgentSetting(sw.settingKey, sw.state_ === true ? "off" : "on")
  }

  component Label_: Text {
    textFormat: Text.PlainText
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
    font.letterSpacing: 1
  }

  // One row per setting: name and one line of consequence on the left, the
  // control on the right. The consequence line is the point — a toggle whose
  // effect you have to guess is not a setting, it is a dare.
  component Row_: Item {
    id: row
    required property string label
    required property string detail
    property string tip: ""
    default property alias control: slot.data

    width: parent.width
    height: Math.max(texts.implicitHeight, slot.childrenRect.height)

    Column {
      id: texts
      width: parent.width - slot.width - Style.space(14)
      spacing: Style.space(2)
      anchors.verticalCenter: parent.verticalCenter

      Row {
        spacing: Style.space(6)
        Text {
          textFormat: Text.PlainText
          text: row.label
          color: tab.panel.fg
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
        }
        // What it reads and keeps, what it costs, where its results go: the
        // agent's one consent text for the module, behind an (i).
        Text {
          visible: row.tip !== ""
          textFormat: Text.PlainText
          text: "󰋽"   // nf-md-information_outline
          color: tipHover.hovered ? tab.panel.fg : tab.panel.dim
          font.family: tab.panel.fontFamily
          font.pixelSize: Style.font.bodySmall
          HoverHandler { id: tipHover }
          PanelToolTip {
            visible: tipHover.hovered && row.tip !== ""
            text: row.tip
          }
        }
      }
      Text {
        textFormat: Text.PlainText
        width: parent.width
        wrapMode: Text.WordWrap
        text: row.detail
        color: tab.panel.dim
        font.family: tab.panel.fontFamily
        font.pixelSize: Style.font.caption
      }
    }

    Item {
      id: slot
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      width: childrenRect.width
      height: childrenRect.height
    }
  }

  // Whose history and settings these are: the session's one source.
  Label_ {
    objectName: "settings-source"
    width: parent.width
    wrapMode: Text.WordWrap
    text: tab.panel.source === "hopsense"
      ? "KEPT BY HOPSENSE, IN ITS OWN APP"
      : "KEPT BY NEXTHOP'S ENGINE"
  }

  // ---- what is measured ------------------------------------------------------
  Label_ { text: "MEASUREMENTS" }

  Repeater {
    // The four Nexthop always had, in the agent's order; a module this
    // computer cannot run (another platform, a later version) is not offered.
    model: {
      var d = tab.panel.modulesData
      var list = d && Agent.isList(d.modules) ? Array.prototype.slice.call(d.modules) : []
      return list.filter(function (m) {
        return m && Agent.NEXTHOP_MODULES.indexOf(m.name) >= 0 && m.state !== "unavailable"
      })
    }

    Row_ {
      id: moduleRow
      required property var modelData
      readonly property bool on: modelData.state === "on"
      label: String(modelData.title || modelData.name)
      tip: String(modelData.consent || "")
      detail: (modelData.state === "waiting" ? "Your provider asks for this. "
               : modelData.state === "on" && modelData.by === "nexthop" ? "On with Nexthop. " : "")
        + String(modelData.cost || "")

      ToggleSwitch {
        checked: moduleRow.on
        busy: tab.panel.writing
        foreground: tab.panel.fg
        onToggled: tab.panel.setModule(String(moduleRow.modelData.name), !moduleRow.on)
      }
    }
  }

  Text {
    textFormat: Text.PlainText
    visible: !tab.panel.modulesData
    text: "Reading the measurements…"
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }

  PanelSeparator { width: parent.width }

  // ---- the speed check ------------------------------------------------------
  Label_ { text: "SPEED CHECK" }

  Row_ {
    label: "Go easy on phone hotspots"
    detail: "On a phone sharing its data, no speed check runs. Off, they run "
      + "there too: up to "
      + (tab.agentSettings && typeof tab.agentSettings.check_max_bytes === "number"
         ? Math.round(tab.agentSettings.check_max_bytes / 1e6) + " MB" : "the check's size")
      + " of someone's data plan a check."

    ToggleSwitch {
      checked: !(tab.agentSettings && tab.agentSettings.metered_checks === true)
      interactive: tab.agentSettings !== null
      foreground: tab.panel.fg
      onToggled: tab.panel.setAgentSetting("metered_checks",
        tab.agentSettings && tab.agentSettings.metered_checks === true ? "off" : "on")
    }
  }

  // Numbers wait until typing stops, so a field being edited sends one
  // change rather than one per keystroke.
  component AgentNumber: NumberField {
    id: num
    required property string settingKey
    // What 0 means to the agent: its schedule, or no plan.
    required property string clearWord
    property int pending: -1
    fieldWidth: Style.space(92)
    foreground: tab.panel.fg
    fontFamily: tab.panel.fontFamily
    fontSize: Style.font.bodySmall
    onModified: function (v) { num.pending = v; debounce.restart() }
    Timer {
      id: debounce
      interval: 900
      onTriggered: {
        var v = num.pending
        num.pending = -1
        tab.panel.setAgentSetting(num.settingKey, v > 0 ? v : num.clearWord)
      }
    }
  }

  Row_ {
    label: "How often (minutes)"
    detail: {
      var s = tab.agentSettings
      var every = s && typeof s.check_every_min === "number"
        ? "Every " + s.check_every_min + " min now. " : ""
      return every + "0 follows the schedule; a person's interval can only make "
        + "checks rarer, never more often."
    }

    AgentNumber {
      settingKey: "check_interval_min"
      clearWord: "default"
      from: 0
      to: 1440
      stepSize: 15
      value: tab.agentSettings && typeof tab.agentSettings.check_interval_min === "number"
        ? tab.agentSettings.check_interval_min : 0
    }
  }

  Row_ {
    label: "Your plan, download (Mbps)"
    detail: "Shown beside the speed, as a share of what you pay for. Never "
      + "scored: Speed is judged against this line's own normal. 0 for none."

    AgentNumber {
      settingKey: "plan_down_mbps"
      clearWord: "none"
      from: 0
      to: 100000
      stepSize: 10
      value: tab.agentSettings && typeof tab.agentSettings.plan_down_mbps === "number"
        ? Math.round(tab.agentSettings.plan_down_mbps) : 0
    }
  }

  Row_ {
    label: "Your plan, upload (Mbps)"
    detail: "Beside the upload, the same way. 0 for none."

    AgentNumber {
      settingKey: "plan_up_mbps"
      clearWord: "none"
      from: 0
      to: 100000
      stepSize: 10
      value: tab.agentSettings && typeof tab.agentSettings.plan_up_mbps === "number"
        ? Math.round(tab.agentSettings.plan_up_mbps) : 0
    }
  }

  PanelSeparator { width: parent.width }

  // ---- HopSense's desktop alerts ------------------------------------------------
  Label_ { text: "ALERTS"; visible: tab.alertsShown }

  Row_ {
    visible: tab.notifyOutages !== null
    label: "Outages"
    detail: "A desktop notice when the connection drops, and when it is back."
    AgentSwitch { settingKey: "notify_outages"; state_: tab.notifyOutages }
  }
  Row_ {
    visible: tab.notifyWifi !== null
    label: "Slow Wi-Fi"
    detail: "When the Wi-Fi has been the slow part for ten minutes."
    AgentSwitch { settingKey: "notify_wifi"; state_: tab.notifyWifi }
  }
  Row_ {
    visible: tab.notifyQuality !== null
    label: "Slow internet or websites"
    detail: "When the internet has been slow for fifteen minutes, or websites failing for five."
    AgentSwitch { settingKey: "notify_quality"; state_: tab.notifyQuality }
  }

  PanelSeparator { width: parent.width; visible: tab.alertsShown }

  // ---- the plugin's own ---------------------------------------------------------
  Label_ { text: "NEXTHOP" }

  Row_ {
    visible: tab.trayIcon !== null && tab.panel.source === "hopsense"
    label: "HopSense's icon too"
    detail: tab.agentSettings && tab.agentSettings.tray_icon_by === "nexthop"
      ? "Hidden in Nexthop's name while this widget is on the bar."
      : "Its own icon beside this widget."
    AgentSwitch { settingKey: "tray_icon"; state_: tab.trayIcon }
  }

  Row_ {
    label: "Tell me about updates"
    detail: "Once a day, asks the repository you installed from whether a "
      + "newer Nexthop exists. Sends nothing about you, and installs nothing."

    ToggleSwitch {
      checked: tab.panel.settingOf("updateCheck", true) === true
      interactive: tab.panel.canWrite
      foreground: tab.panel.fg
      onToggled: tab.panel.writeSetting("updateCheck",
        !(tab.panel.settingOf("updateCheck", true) === true))
    }
  }

  // What the bar shows, the widget's own setting (displayMode), written to
  // its entry by the shell's own IPC (Panel's setBarShows: setBarWidget,
  // one key, checked for the shell's "ok"). Where the shell cannot take it,
  // the sentence says where it lives instead.
  Row_ {
    label: "Bar shows"
    detail: tab.panel.barShowsState === "failed"
      ? "Not saved: " + tab.panel.barShowsWhy
      : "Score, lag or just the icon. Applies at once."
    ButtonGroup {
      objectName: "bar-shows"
      options: [{ value: "Index", label: "Score" }, { value: "Lag", label: "Lag" },
                { value: "Icon only", label: "Icon" }]
      value: String(tab.panel.settingOf("displayMode", "Index"))
      foreground: tab.panel.fg
      fontSize: Style.font.bodySmall
      focusable: false
      onChanged: function (v) { tab.panel.setBarShows(v) }
    }
  }
  Text {
    textFormat: Text.PlainText
    visible: tab.panel.barShowsState === "failed"
    width: parent.width
    wrapMode: Text.WordWrap
    text: "It is the displayMode key (Index, Lag or Icon only) on this widget's entry "
      + "in ~/.config/omarchy/shell.json, and applies without a restart."
    color: tab.panel.dim
    font.family: tab.panel.fontFamily
    font.pixelSize: Style.font.caption
  }
}
