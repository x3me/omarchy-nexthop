import QtQuick

// Nexthop's headless half: the session (Session.qml) with its engine.
//
// It retires Nexthop 0.2's nexthopd once, by identity, and waits for it to
// exit; chooses this session's source (HopSense when it is installed and
// running, else Nexthop's own engine); and, when that is the engine, runs
// `nexthop-engine run --headless` as its own child, starting it again
// after every exit with backoff. The bar entry reaches this object through
// the shell (`bar.shell.serviceFor`), so the bar, the panel and the engine
// all go by the one choice.
Session {
  supervise: true
}
