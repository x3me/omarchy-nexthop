pragma ComponentBehavior: Bound

import QtQuick
import qs.Commons
import qs.Commons as Commons
import "readout.js" as Readout
import "loss.js" as Loss

// The two-leg latency chart: local leg as a dim band from the baseline, wan
// leg stacked on top in the accent colour, loss as ticks along the floor in
// HopSense's four steps of one red (loss.js).
// Stacking is the point — the top line is the latency you feel, and the
// split says which side of the router owns it.
//
// `points` is an array shaped like local-v1's `recent` points (and
// agent.js `historyPoints` makes the history's rows the same shape):
// {t, local_ms, internet_ms, wan_ms, loss_pct, vpn} — round trips in ms or
// null, loss in percent or null, vpn true when a tunnel carried that point.
// X is time, so a suspend shows as a gap.
//
// A point measured through a VPN is drawn in the tunnel colour and read out
// as the tunnel, by its own flag — never by whether a VPN is up now, which
// would relabel a whole past hour the moment one came up.
Canvas {
  id: chart

  property var points: []
  property color wanColor: Commons.Color.accent
  property color tunnelColor: "#bb9af7"
  property color localColor: Commons.Color.muted
  // The loss ticks' one hue, and the surface the steps are lit against.
  property color lossColor: Commons.Color.urgent
  property color surfaceColor: readoutBg
  readonly property var lossFills: Loss.lossFills(lossColor, surfaceColor)
  property color axisColor: Qt.rgba(Commons.Color.popups.text.r, Commons.Color.popups.text.g,
                                    Commons.Color.popups.text.b, 0.15)
  property real minScaleMs: 20
  // Larger charts label their scale; the compact overview chart stays clean.
  property bool showScale: false
  property string fontFamily: Style.font.family
  // Hover crosshair with the values under the cursor. -1 = no hover.
  property real hoverX: -1
  property color readoutBg: Commons.Color.popups.background
  property color readoutFg: Commons.Color.popups.text

  readonly property real peakMs: {
    var peak = 0
    for (var i = 0; i < points.length; i++) {
      var p = points[i]
      if (typeof p.internet_ms === "number") peak = Math.max(peak, p.internet_ms)
    }
    return Math.max(minScaleMs, peak) * 1.08
  }

  onPointsChanged: requestPaint()
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()
  onWanColorChanged: requestPaint()
  onLossFillsChanged: requestPaint()
  onHoverXChanged: requestPaint()

  HoverHandler {
    onPointChanged: chart.hoverX = hovered ? point.position.x : -1
    onHoveredChanged: if (!hovered) chart.hoverX = -1
  }

  onPaint: {
    var ctx = getContext("2d")
    ctx.reset()
    ctx.clearRect(0, 0, width, height)

    var top = 2, bottom = height - 1

    ctx.strokeStyle = axisColor
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, bottom + 0.5)
    ctx.lineTo(width, bottom + 0.5)
    ctx.stroke()

    if (showScale) {
      // Quarter gridlines plus the top-of-scale label, so a quiet line
      // reads as "3 ms on a 10 ms scale" rather than as an empty box.
      // Barely-there on purpose: they are reference, not content — and
      // Qt.rgba here sets an absolute alpha, so this must be far below
      // the baseline's 0.15, not a multiplier of it.
      ctx.strokeStyle = Qt.rgba(axisColor.r, axisColor.g, axisColor.b, 0.05)
      for (var g = 1; g <= 3; g++) {
        var gy = Math.round(bottom - (bottom - top) * g / 4) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, gy)
        ctx.lineTo(width, gy)
        ctx.stroke()
      }
      ctx.fillStyle = Qt.rgba(localColor.r, localColor.g, localColor.b, 0.9)
      ctx.font = "10px " + fontFamily
      ctx.textBaseline = "top"
      ctx.fillText(Math.round(peakMs) + " ms", 4, 3)
    }

    var pts = points
    if (!pts || pts.length < 2) return

    var t0 = pts[0].t, t1 = pts[pts.length - 1].t
    var span = Math.max(1, t1 - t0)
    var peak = peakMs

    function xAt(t) { return (t - t0) * (width - 1) / span }
    function yAt(ms) { return bottom - (bottom - top) * Math.max(0, ms) / peak }

    // Runs of consecutive non-null samples paint as separate segments so a
    // gap in the data is a gap on screen, not a line drawn through it.
    function runs(key, tunnel) {
      var out = [], current = []
      for (var i = 0; i < pts.length; i++) {
        var v = pts[i][key]
        // `tunnel` given: only the points on that side of the VPN, the rest
        // break the run, so a line and a tunnel never join into one stroke.
        if (tunnel !== undefined && !!pts[i].vpn !== tunnel) v = null
        if (v === null || v === undefined) {
          if (current.length > 1) out.push(current)
          current = []
        } else {
          current.push([xAt(pts[i].t), yAt(v)])
        }
      }
      if (current.length > 1) out.push(current)
      return out
    }

    function area(run, tint, alpha) {
      ctx.beginPath()
      ctx.moveTo(run[0][0], bottom)
      for (var i = 0; i < run.length; i++) ctx.lineTo(run[i][0], run[i][1])
      ctx.lineTo(run[run.length - 1][0], bottom)
      ctx.closePath()
      ctx.fillStyle = Qt.rgba(tint.r, tint.g, tint.b, alpha)
      ctx.fill()
    }

    function line(run, tint, w) {
      ctx.beginPath()
      for (var i = 0; i < run.length; i++) {
        if (i === 0) ctx.moveTo(run[i][0], run[i][1])
        else ctx.lineTo(run[i][0], run[i][1])
      }
      ctx.strokeStyle = tint
      ctx.lineWidth = w
      ctx.stroke()
    }

    var i, r
    var totalRuns = runs("internet_ms", false)
    for (i = 0; i < totalRuns.length; i++) {
      r = totalRuns[i]
      area(r, wanColor, 0.20)
      line(r, wanColor, 1.5)
    }
    var tunnelRuns = runs("internet_ms", true)
    for (i = 0; i < tunnelRuns.length; i++) {
      r = tunnelRuns[i]
      area(r, tunnelColor, 0.20)
      line(r, tunnelColor, 1.5)
    }
    var localRuns = runs("local_ms")
    for (i = 0; i < localRuns.length; i++) {
      r = localRuns[i]
      area(r, localColor, 0.5)
      line(r, localColor, 1)
    }

    // Every point with a loss keeps its tick; the step says how much.
    for (i = 0; i < pts.length; i++) {
      var step = Loss.lossStep(pts[i].loss_pct)
      if (step === null || step === "none") continue
      ctx.fillStyle = lossFills[step]
      ctx.fillRect(xAt(pts[i].t) - 1, bottom - 8, 2, 8)
    }

    // Hover crosshair: nearest sample by time, values in a readout box.
    if (hoverX >= 0) {
      var tAt = t0 + hoverX * span / (width - 1)
      var best = null, bestD = Infinity
      for (i = 0; i < pts.length; i++) {
        var d = Math.abs(pts[i].t - tAt)
        if (d < bestD) { bestD = d; best = pts[i] }
      }
      if (best) {
        var cx = xAt(best.t)
        ctx.strokeStyle = Qt.rgba(readoutFg.r, readoutFg.g, readoutFg.b, 0.4)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(cx + 0.5, 0)
        ctx.lineTo(cx + 0.5, bottom)
        ctx.stroke()

        var parts = [Qt.formatTime(new Date(best.t * 1000), "HH:mm:ss")]
        if (typeof best.internet_ms === "number") {
          // The leg past the router is the agent's own figure, withheld
          // (null) when the router answered slower than the internet behind
          // it: the subtraction then says nothing, and clamping it to zero
          // printed "wan 0.0 ms", a perfect ISP leg from an invalid
          // measurement. No second copy of that refusal lives here.
          var legName = best.vpn ? "tunnel " : "wan "
          parts.push(typeof best.wan_ms === "number"
            ? legName + best.wan_ms.toFixed(1) + " ms" : legName + "\u2014")
          parts.push(typeof best.local_ms === "number"
            ? "local " + best.local_ms.toFixed(1) + " ms" : "local \u2014")
        } else {
          parts.push("no data")
        }
        if (typeof best.loss_pct === "number" && best.loss_pct > 0)
          parts.push(Loss.lossWords(best.loss_pct))
        var label = parts.join("  ·  ")

        Readout.draw(ctx, fontFamily, label, cx, width,
                     readoutFg, readoutBg)
      }
    }
  }
}
