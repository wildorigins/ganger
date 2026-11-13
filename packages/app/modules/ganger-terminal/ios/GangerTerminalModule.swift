import ExpoModulesCore

public class GangerTerminalModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GangerTerminal")

    View(GangerTerminalView.self) {
      Events("onCellMetrics")

      Prop("frame") { (view: GangerTerminalView, frame: TerminalFrameRecord) in view.setFrame(frame) }
      Prop("theme") { (view: GangerTerminalView, theme: TerminalThemeRecord) in view.setTheme(theme) }
      Prop("fontFamily") { (view: GangerTerminalView, family: String) in view.setFontFamily(family) }
      Prop("fontSize") { (view: GangerTerminalView, size: Double) in view.setFontSize(size) }
      Prop("customGlyphs") { (view: GangerTerminalView, glyphs: [TerminalCustomGlyphRecord]) in
        view.setCustomGlyphs(glyphs)
      }

      OnViewDidUpdateProps { (view: GangerTerminalView) in view.commit() }
    }
  }
}
