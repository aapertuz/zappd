import XCTest
@testable import RealityKitComponentMapping

final class ProjectedBoundsTests: XCTestCase {
  func testAllEightCornersDetermineProjectedExtrema() {
    let corners = ProjectedBoundsCalculator.boxCorners(min: [-1, -2, 1], max: [2, 1, 4])
    XCTAssertEqual(Set(corners), [
      [-1, -2, 1], [-1, -2, 4], [-1, 1, 1], [-1, 1, 4],
      [2, -2, 1], [2, -2, 4], [2, 1, 1], [2, 1, 4],
    ])
    let projected: [SIMD2<Double>?] = corners.map {
      let depth = Double($0.z)
      return SIMD2(50 + (Double($0.x) - 3) / depth, 40 - (Double($0.y) + 3) / depth)
    }
    XCTAssertEqual(
      ProjectedBoundsCalculator.boundingRect(for: projected, viewportWidth: 100, viewportHeight: 80),
      ProjectedRect(x: 46, y: 36, width: 3.75, height: 3.75)
    )
  }

  func testViewportClippingKeepsPartialBoxesAndRejectsOffscreenBoxes() {
    XCTAssertEqual(
      ProjectedBoundsCalculator.boundingRect(for: [[-20, 30], [120, 95]], viewportWidth: 100, viewportHeight: 80),
      ProjectedRect(x: 0, y: 30, width: 100, height: 50)
    )
    XCTAssertNil(
      ProjectedBoundsCalculator.boundingRect(for: [[110, 30], [120, 45]], viewportWidth: 100, viewportHeight: 80)
    )
  }

  func testUnprojectableAndNonFiniteCornersDoNotAffectBounds() {
    XCTAssertEqual(
      ProjectedBoundsCalculator.boundingRect(
        for: [nil, [10, 20], [.infinity, 90], [30, .nan], [25, 42]], viewportWidth: 100, viewportHeight: 80
      ),
      ProjectedRect(x: 10, y: 20, width: 15, height: 22)
    )
    XCTAssertNil(
      ProjectedBoundsCalculator.boundingRect(
        for: Array(repeating: nil, count: 8), viewportWidth: 100, viewportHeight: 80
      )
    )
    XCTAssertNil(
      ProjectedBoundsCalculator.boundingRect(for: [[10, 20], [10, 40]], viewportWidth: 100, viewportHeight: 80)
    )
    XCTAssertNil(
      ProjectedBoundsCalculator.boundingRect(for: [[10, 20], [25, 42]], viewportWidth: 0, viewportHeight: 80)
    )
  }

  func testAssemblyBoundsEncloseVisibleComponentsWhenUnionBoxClips() {
    let components = [
      "comp_camera": ProjectedRect(x: 10, y: 20, width: 15, height: 22),
      "comp_motor": ProjectedRect(x: 50, y: 30, width: 20, height: 10),
    ]
    XCTAssertEqual(
      ProjectedBoundsCalculator.assemblyRect(projectedBox: nil, components: components),
      ProjectedRect(x: 10, y: 20, width: 60, height: 22)
    )
    let box = ProjectedRect(x: 7, y: 23, width: 69, height: 35)
    XCTAssertEqual(
      ProjectedBoundsCalculator.assemblyRect(projectedBox: box, components: components),
      ProjectedRect(x: 7, y: 20, width: 69, height: 38)
    )
    XCTAssertNil(ProjectedBoundsCalculator.assemblyRect(projectedBox: box, components: [:]))
  }

  func testEventsTrackEdgeMovementFromLastEmittedSnapshot() {
    let previous = snapshot(part: ProjectedRect(x: 10, y: 20, width: 15, height: 22))
    let smallMove = snapshot(part: ProjectedRect(x: 10.5, y: 20, width: 15.5, height: 22))
    let edgeMove = snapshot(part: ProjectedRect(x: 10.5, y: 20, width: 16, height: 22))
    XCTAssertTrue(shouldEmit(previous: nil, next: previous))
    XCTAssertFalse(shouldEmit(previous: previous, next: previous))
    XCTAssertFalse(shouldEmit(previous: previous, next: smallMove))
    XCTAssertFalse(shouldEmit(previous: smallMove, next: edgeMove))
    XCTAssertTrue(shouldEmit(previous: previous, next: edgeMove))
  }

  func testEventsTrackViewportComponentMembershipAndRobotVisibilityChanges() {
    let part = ProjectedRect(x: 10, y: 20, width: 15, height: 22)
    let previous = snapshot(part: part)
    XCTAssertTrue(shouldEmit(previous: previous, next: snapshot(part: part, height: 80.5)))
    XCTAssertTrue(shouldEmit(previous: previous, next: snapshot(part: part, id: "comp_other")))
    XCTAssertTrue(shouldEmit(previous: previous, next: snapshot(part: nil)))
    XCTAssertTrue(shouldEmit(previous: previous, next: snapshot(part: part, robot: nil)))
    XCTAssertTrue(shouldEmit(previous: snapshot(part: nil, robot: nil), next: previous))
  }

  private func snapshot(
    part: ProjectedRect?,
    id: String = "comp_camera",
    height: Double = 80,
    robot: ProjectedRect? = ProjectedRect(x: 5, y: 15, width: 60, height: 50)
  ) -> ProjectedBoundsSnapshot {
    ProjectedBoundsSnapshot(
      viewportWidth: 100, viewportHeight: height,
      robotBounds: robot, componentBounds: part.map { [id: $0] } ?? [:]
    )
  }

  private func shouldEmit(previous: ProjectedBoundsSnapshot?, next: ProjectedBoundsSnapshot) -> Bool {
    ProjectedBoundsCalculator.shouldEmitUpdate(previous: previous, next: next, tolerancePx: 1.5)
  }
}
