struct ProjectedRect: Equatable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double

  var right: Double { x + width }
  var bottom: Double { y + height }

  func union(_ other: ProjectedRect) -> ProjectedRect {
    let left = min(x, other.x)
    let top = min(y, other.y)
    return ProjectedRect(
      x: left, y: top, width: max(right, other.right) - left, height: max(bottom, other.bottom) - top
    )
  }
}

struct ProjectedBoundsSnapshot {
  let viewportWidth: Double
  let viewportHeight: Double
  let robotBounds: ProjectedRect?
  let componentBounds: [String: ProjectedRect]
}

enum ProjectedBoundsCalculator {
  static func boxCorners(min: SIMD3<Float>, max: SIMD3<Float>) -> [SIMD3<Float>] {
    [min.x, max.x].flatMap { x in
      [min.y, max.y].flatMap { y in
        [min.z, max.z].map { z in SIMD3(x, y, z) }
      }
    }
  }

  static func boundingRect(
    for corners: [SIMD2<Double>?], viewportWidth: Double, viewportHeight: Double
  ) -> ProjectedRect? {
    guard viewportWidth.isFinite, viewportHeight.isFinite, viewportWidth > 0, viewportHeight > 0 else {
      return nil
    }
    var left = viewportWidth
    var top = viewportHeight
    var right = 0.0
    var bottom = 0.0
    for case let corner? in corners where corner.x.isFinite && corner.y.isFinite {
      left = min(left, corner.x)
      top = min(top, corner.y)
      right = max(right, corner.x)
      bottom = max(bottom, corner.y)
    }
    left = max(0, left)
    top = max(0, top)
    right = min(viewportWidth, right)
    bottom = min(viewportHeight, bottom)
    guard right > left, bottom > top else { return nil }
    return ProjectedRect(x: left, y: top, width: right - left, height: bottom - top)
  }

  static func assemblyRect(
    projectedBox: ProjectedRect?, components: [String: ProjectedRect]
  ) -> ProjectedRect? {
    guard !components.isEmpty else { return nil }
    return components.values.reduce(projectedBox) { $0?.union($1) ?? $1 }
  }

  static func shouldEmitUpdate(
    previous: ProjectedBoundsSnapshot?, next: ProjectedBoundsSnapshot, tolerancePx: Double
  ) -> Bool {
    guard let previous,
          previous.viewportWidth == next.viewportWidth,
          previous.viewportHeight == next.viewportHeight,
          previous.componentBounds.keys == next.componentBounds.keys else { return true }
    if moved(previous.robotBounds, next.robotBounds, tolerance: tolerancePx) { return true }
    return next.componentBounds.contains { id, bounds in
      moved(previous.componentBounds[id], bounds, tolerance: tolerancePx)
    }
  }

  private static func moved(_ previous: ProjectedRect?, _ next: ProjectedRect?, tolerance: Double) -> Bool {
    guard let previous, let next else { return previous != next }
    let distance = max(
      abs(previous.x - next.x), abs(previous.y - next.y),
      abs(previous.right - next.right), abs(previous.bottom - next.bottom)
    )
    return distance > 0 && distance >= tolerance
  }
}
