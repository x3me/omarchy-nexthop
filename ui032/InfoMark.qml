import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// An (i): the details a tab keeps off its face, on hover. The shell's
// tooltip wraps only once its width is capped, so it is capped here once.
Text {
  id: mark
  property string tip: ""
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
    visible: hover.hovered && mark.tip !== ""
    width: Math.min(implicitWidth, Style.space(360))
    text: mark.tip
  }
}
