// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "RealityKitComponentMapping",
  targets: [
    .target(name: "RealityKitComponentMapping", path: "ios/Mapping"),
    .testTarget(
      name: "RealityKitComponentMappingTests",
      dependencies: ["RealityKitComponentMapping"],
      path: "Tests"
    ),
  ]
)
