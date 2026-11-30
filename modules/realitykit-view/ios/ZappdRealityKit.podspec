Pod::Spec.new do |s|
  s.name = 'ZappdRealityKit'
  s.version = '1.0.0'
  s.summary = 'RealityKit assembly renderer for Zappd'
  s.homepage = 'https://github.com/aapertuz/zappd'
  s.license = { :type => 'MIT' }
  s.author = 'Zappd'
  s.source = { :git => 'https://github.com/aapertuz/zappd.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'RealityKit', 'CryptoKit'
  s.source_files = '**/*.swift'
end
