Pod::Spec.new do |s|
  s.name           = 'GangerScroll'
  s.version        = '0.1.0'
  s.summary        = 'Scroll view corrections for Ganger'
  s.description    = 'Scroll view corrections for Ganger'
  s.license        = 'Apache-2.0'
  s.author         = 'Ganger'
  s.homepage       = 'https://github.com/wildorigins/ganger'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.source_files = "**/*.{h,mm}"

  install_modules_dependencies(s)
end
