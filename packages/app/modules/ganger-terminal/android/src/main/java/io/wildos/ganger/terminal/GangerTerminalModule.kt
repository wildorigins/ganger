package io.wildos.ganger.terminal

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class GangerTerminalModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GangerTerminal")

    View(GangerTerminalView::class) {
      Events("onCellMetrics")

      Prop("frame") { view: GangerTerminalView, frame: TerminalFrameRecord -> view.setFrame(frame) }
      Prop("theme") { view: GangerTerminalView, theme: TerminalThemeRecord -> view.setTheme(theme) }
      Prop("fontFamily") { view: GangerTerminalView, family: String -> view.setFontFamily(family) }
      Prop("fontSize") { view: GangerTerminalView, size: Double -> view.setFontSize(size) }
      Prop("customGlyphs") { view: GangerTerminalView, glyphs: List<TerminalCustomGlyphRecord> ->
        view.setCustomGlyphs(glyphs)
      }

      OnViewDidUpdateProps { view: GangerTerminalView -> view.commit() }
    }
  }
}
