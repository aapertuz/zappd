import ExpoModulesCore
import Foundation

extension ManifestComponentKind: Enumerable {}

struct UsdzComponentRecord: Record {
  @Field(.required) var id: String = ""
  @Field(.required) var path: String = ""
  @Field(.required) var kind: ManifestComponentKind = .group
}

struct UsdzSourceRecord: Record {
  @Field(.required) var urls: [String] = []
  @Field(.required) var sha256: String = ""
  @Field(.required) var sizeBytes: Int = 0
  @Field(.required) var components: [UsdzComponentRecord] = []
}

public final class RealityKitViewModule: Module {
  public func definition() -> ModuleDefinition {
    let name = Name("ZappdRealityKit")
    if #available(iOS 18.0, *) {
      return ModuleDefinitionBuilder.buildBlock(name, viewportDefinition())
    }
    return ModuleDefinitionBuilder.buildBlock(name)
  }

  @available(iOS 18.0, *)
  private func viewportDefinition() -> ViewDefinition<RealityKitAssemblyView> {
    View(RealityKitAssemblyView.self) {
      Events("onViewReady", "onPartPicked", "onCameraGesture", "onCameraGestureEnd", "onProjectedBounds")

      Prop("active", true) { (view: RealityKitAssemblyView, active: Bool) in
        view.isUserInteractionEnabled = active
      }

      AsyncFunction("load") {
        (view: RealityKitAssemblyView, source: UsdzSourceRecord, frame: AssemblyFrameRecord, promise: Promise) in
        do {
          view.load(source, initialFrame: try AssemblyFrame(frame), promise: promise)
        } catch {
          promise.reject(error)
        }
      }.runOnQueue(.main)

      AsyncFunction("setFrame") { (view: RealityKitAssemblyView, frame: AssemblyFrameRecord) in
        view.apply(try AssemblyFrame(frame))
      }.runOnQueue(.main)
    }
  }
}
