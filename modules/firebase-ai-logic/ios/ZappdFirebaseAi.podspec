Pod::Spec.new do |s|
  s.name = 'ZappdFirebaseAi'
  s.version = '1.0.0'
  s.summary = 'Firebase AI Logic and Apple Foundation Models bridge for Zappd'
  s.homepage = 'https://github.com/aapertuz/zappd'
  s.license = { :type => 'MIT' }
  s.author = 'Zappd'
  s.source = { :git => 'https://github.com/aapertuz/zappd.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '6.0'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'FirebaseAILogic', '~> 12.19.0'
  s.dependency 'FirebaseAppCheck'
  s.dependency 'FirebaseAppCheckInterop'
  s.dependency 'FirebaseAuthInterop'
  s.dependency 'FirebaseCore', '~> 12.19.0'
  s.dependency 'GoogleUtilities/Environment'
  s.dependency 'RecaptchaInterop'
  s.weak_frameworks = 'FoundationModels'
  s.source_files = '**/*.swift'
end
