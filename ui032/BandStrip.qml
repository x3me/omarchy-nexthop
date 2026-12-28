pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons

// A strip of the index's bands over a window: one cell a `query` row
// (agent.js `bandCells`), coloured by its band. A row with no index (the
// agent withheld it, or it is from before HopSense 0.1.97) is a gap of its
// own; a minute with no row is the strip's ground, not measured. Nothing
// is ever drawn as a zero. A thin hour (scored on under half its minutes)
// is its band, faint. `marks` are fractions of the window to rule a faint
// line at (the week strip's midnights).
Canvas {
  id: strip

  property var cells: []
  property var marks: []
  property var fills: ({})
  property color ground: "transparent"
  property color gap: "transparent"
  property color rule: "transparent"
  property real thinAlpha: 0.35

  onCellsChanged: requestPaint()
  onMarksChanged: requestPaint()
  onWidthChanged: requestPaint()
  onFillsChanged: requestPaint()

  onPaint: {
    var ctx = getContext("2d")
    ctx.reset()
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = ground
    ctx.fillRect(0, 0, width, height)
    var cs = cells || []
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i]
      var x0 = c.x0 * width, w = Math.max(1, (c.x1 - c.x0) * width)
      if (c.band === null) {
        ctx.globalAlpha = 1
        ctx.fillStyle = gap
      } else {
        ctx.globalAlpha = c.thin ? thinAlpha : 1
        ctx.fillStyle = fills[c.band] || gap
      }
      ctx.fillRect(x0, 0, w, height)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = rule
    var ms = marks || []
    for (var m = 0; m < ms.length; m++)
      ctx.fillRect(Math.round(ms[m] * width), 0, 1, height)
  }
}
