import QtQuick
import Quickshell.Io

// Nexthop's headless half. Until 0.2.74 it spawned and supervised the
// plugin's own Python daemon, nexthopd. HopSense's agent measures now, and
// runs as its own systemd user service, so there is nothing here to start
// or keep alive.
//
// What is left is retiring the old engine once: at shell start, stop a
// nexthopd still running from this plugin's folder and turn off its
// optional systemd unit, by identity (bin/nexthop-retire). The bar entry
// runs the same script for the panel's switch-over note; this copy is for
// a plugin enabled without a bar entry. It is safe to run any number of
// times: what is already stopped is not found again.
Item {
  id: root

  readonly property string pluginDir: {
    // A URL, not a path: percent-encoded, so decode before it is used as
    // a filesystem path or a space in the way becomes %20.
    var url = decodeURIComponent(Qt.resolvedUrl(".").toString())
    return url.replace(/^file:\/\//, "").replace(/\/$/, "")
  }

  Process {
    id: retire
    command: ["sh", root.pluginDir + "/bin/nexthop-retire", root.pluginDir]
    running: true
  }
}
