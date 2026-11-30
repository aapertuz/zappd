import XCTest
@testable import RealityKitComponentMapping

final class ComponentMappingTests: XCTestCase {
  private let parent = ManifestComponent(id: "assembly", path: "/World/Assembly", kind: .group)
  private let camera = ManifestComponent(
    id: "comp_zed2i_stereo_camera",
    path: "/World/Assembly/Camera",
    kind: .part
  )
  private let controller = ManifestComponent(
    id: "controller",
    path: "/World/Assembly/Controller",
    kind: .unavailable
  )

  func testBindsMeshesByFullPrimPathAndMostSpecificAncestor() throws {
    let mapping = try ComponentMapping(components: [parent, camera, controller], nodes: [
      ImportedNode(id: 0, path: "/World/Assembly", isNamed: true, hasMesh: true),
      ImportedNode(id: 1, path: "/World/Assembly/Camera", isNamed: true, hasMesh: false),
      ImportedNode(id: 2, path: "/World/Assembly/Camera/Surface", isNamed: true, hasMesh: true),
      ImportedNode(id: 3, path: "/World/Assembly/Camera", isNamed: false, hasMesh: true),
      ImportedNode(id: 4, path: "/World/Assembly/Surface", isNamed: true, hasMesh: true),
      ImportedNode(id: 5, path: "/World/Other/Camera", isNamed: true, hasMesh: false),
    ])

    XCTAssertEqual(mapping.anchors, [parent.id: 0, camera.id: 1])
    XCTAssertEqual(mapping.meshOwners, [0: parent.id, 2: camera.id, 3: camera.id, 4: parent.id])
  }

  func testRejectsAmbiguousNativePath() {
    XCTAssertThrowsError(try ComponentMapping(components: [camera], nodes: [
      ImportedNode(id: 0, path: camera.path, isNamed: true, hasMesh: true),
      ImportedNode(id: 1, path: camera.path, isNamed: true, hasMesh: true),
    ])) { error in
      XCTAssertEqual(error as? MappingError, .ambiguousPath(self.camera.path))
    }
  }

  func testRejectsAComponentWithConflictingManifestPaths() {
    let conflicting = ManifestComponent(id: camera.id, path: controller.path, kind: .part)
    XCTAssertThrowsError(try ComponentMapping<Int>(components: [camera, conflicting], nodes: [])) {
      XCTAssertEqual($0 as? MappingError, .duplicateComponent(conflicting.path))
    }
  }

  func testDoesNotUseLeafNamesToReplaceAMissingManifestPath() {
    XCTAssertThrowsError(try ComponentMapping(components: [camera], nodes: [
      ImportedNode(id: 0, path: "/World/Other/Camera", isNamed: true, hasMesh: true),
    ])) {
      XCTAssertEqual($0 as? MappingError, .missingPath(self.camera.path))
    }
  }

  func testRejectsAPartWithAnAnchorAndNoOwnedMesh() {
    XCTAssertThrowsError(try ComponentMapping(components: [parent, camera], nodes: [
      ImportedNode(id: 0, path: parent.path, isNamed: true, hasMesh: true),
      ImportedNode(id: 1, path: camera.path, isNamed: true, hasMesh: false),
    ])) {
      XCTAssertEqual($0 as? MappingError, .missingMesh(self.camera.path))
    }
  }

  func testRejectsAnUnmappedRenderable() {
    let unmapped = "/World/Other/Camera"
    XCTAssertThrowsError(try ComponentMapping(components: [camera], nodes: [
      ImportedNode(id: 0, path: camera.path, isNamed: true, hasMesh: true),
      ImportedNode(id: 1, path: unmapped, isNamed: true, hasMesh: true),
    ])) {
      XCTAssertEqual($0 as? MappingError, .unmappedMesh(unmapped))
    }
  }
}
