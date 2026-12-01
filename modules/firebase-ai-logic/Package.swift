// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "FirebaseAiLogicCore",
  platforms: [
    .macOS(.v14),
    .iOS(.v16),
  ],
  targets: [
    .target(name: "FirebaseAiLogicCore", path: "ios/Core"),
    .testTarget(
      name: "FirebaseAiLogicCoreTests",
      dependencies: ["FirebaseAiLogicCore"],
      path: "Tests"
    ),
  ]
)
