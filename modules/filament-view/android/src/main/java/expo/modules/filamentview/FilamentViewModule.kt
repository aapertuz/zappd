package expo.modules.filamentview

import expo.modules.kotlin.Promise
import expo.modules.kotlin.jni.ArrayBuffer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FilamentViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ZappdFilament")
    View(FilamentAssemblyView::class) {
      Events(
        "onViewReady", "onPartPicked", "onCameraGesture", "onCameraGestureEnd", "onRendererError", "onProjectedBounds",
      )
      Prop("active", true) { view: FilamentAssemblyView, active: Boolean -> view.setActive(active) }
      AsyncFunction("load") {
        view: FilamentAssemblyView, bytes: ArrayBuffer, componentIds: List<String>,
        initialFrame: AssemblyFrame, promise: Promise ->
        view.load(bytes, componentIds, initialFrame, promise)
      }
      AsyncFunction("setFrame") { view: FilamentAssemblyView, frame: AssemblyFrame ->
        view.setFrame(frame)
      }
      OnViewDestroys { view -> view.dispose() }
    }
  }
}
