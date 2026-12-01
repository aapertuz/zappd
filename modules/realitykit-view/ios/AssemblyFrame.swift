import ExpoModulesCore
import Foundation

struct AssemblyCameraRecord: Record {
  @Field(.required) var azimuthDeg: Float = 0
  @Field(.required) var elevationDeg: Float = 0
  @Field(.required) var distanceMeters: Float = 0
  @Field(.required) var targetMeters: [Float] = []
}

struct AssemblyPartRecord: Record {
  @Field(.required) var componentId: String = ""
  @Field(.required) var localPositionMeters: [Float] = []
  @Field(.required) var scale: Float = 1
  @Field(.required) var visible: Bool = true
}

struct AssemblyFrameRecord: Record {
  @Field(.required) var camera = AssemblyCameraRecord()
  @Field var parts: [AssemblyPartRecord]?
}

struct AssemblyFrame {
  struct Part {
    let componentID: String
    let position: SIMD3<Float>
    let scale: Float
    let visible: Bool
  }

  let eye: SIMD3<Float>
  let target: SIMD3<Float>
  let parts: [Part]?

  init(_ frame: AssemblyFrameRecord) throws {
    let camera = frame.camera
    target = try Self.vector(camera.targetMeters)
    let azimuth = camera.azimuthDeg * .pi / 180
    let elevation = camera.elevationDeg * .pi / 180
    let horizontalDistance = camera.distanceMeters * cos(elevation)
    eye = target + SIMD3(
      horizontalDistance * sin(azimuth),
      camera.distanceMeters * sin(elevation),
      horizontalDistance * cos(azimuth)
    )
    parts = try frame.parts?.map { part in
      Part(
        componentID: part.componentId,
        position: try Self.vector(part.localPositionMeters),
        scale: part.scale,
        visible: part.visible
      )
    }
  }

  private static func vector(_ elements: [Float]) throws -> SIMD3<Float> {
    guard elements.count == 3, elements.allSatisfy(\.isFinite) else {
      throw AssemblyFrameError.invalidPosition
    }
    return SIMD3(elements[0], elements[1], elements[2])
  }
}

enum AssemblyFrameError: LocalizedError {
  case invalidPosition

  var errorDescription: String? { "The CAD scene received an invalid position" }
}
