import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// An (i): the details a tab keeps off its face, on hover. The shell's
// tooltip wraps only once its width is capped, so it is capped here once,
// and it is kept inside `bounds` (the panel's content, Panel's
// contentArea): the panel's layer covers the whole screen, so a tooltip
// centred on an (i) near the panel's edge was drawn over the windows
// beside it.
Text {
  id: mark
  property string tip: ""
  property Item bounds: null
  property color dimColor: Commons.Color.muted
  property color hotColor: Commons.Color.foreground
  property real size: Style.font.caption
  textFormat: Text.PlainText
  text: "󰋽"   // nf-md-information_outline
  color: hover.hovered ? mark.hotColor : mark.dimColor
  font.family: Style.font.family
  font.pixelSize: mark.size
  HoverHandler { id: hover }
  PanelToolTip {
    id: tipBox
    visible: hover.hovered && mark.tip !== ""
    // Never wider than its bounds either, on a narrow panel.
    width: Math.min(implicitWidth, Style.space(360), mark.bounds ? mark.bounds.width : Style.space(360))
    x: {
      var want = (mark.width - tipBox.width) / 2
      if (!mark.bounds || !tipBox.visible) return want
      var at = mark.mapToItem(mark.bounds, 0, 0)
      var lo = -at.x
      var hi = mark.bounds.width - at.x - tipBox.width
      return Math.max(lo, Math.min(hi, want))
    }
    text: mark.tip
  }
}
