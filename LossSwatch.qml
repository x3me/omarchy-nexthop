pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import "loss.js" as Loss

// The legend's mark for lost replies: the four steps of loss.js side by
// side, in the order and the colours the chart beside it draws them (its
// `lossFills`).
Row {
  id: swatch
  property var fills: null
  spacing: 1

  Repeater {
    model: Loss.LOSS_STEPS
    Rectangle {
      required property string modelData
      width: 2
      height: Style.space(8)
      color: swatch.fills ? swatch.fills[modelData] : "transparent"
    }
  }
}
