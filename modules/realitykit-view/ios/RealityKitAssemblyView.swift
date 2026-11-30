import ExpoModulesCore
import os
import RealityKit
import UIKit

@available(iOS 18.0, *)
final class RealityKitAssemblyView: ExpoView, UIGestureRecognizerDelegate {
  let onViewReady = EventDispatcher()
  let onPartPicked = EventDispatcher()
  let onCameraGesture = EventDispatcher()
  let onCameraGestureEnd = EventDispatcher()

  private let viewport = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
  private let anchor = AnchorEntity(world: .zero)
  private let camera = PerspectiveCamera()
  private var assembly: RealityKitAssembly?
  private var loadTask: Task<Void, Never>?
  private var didReportReady = false

  private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(orbit))
  private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(zoom))
  private static let logger = Logger(subsystem: "com.zappd.app", category: "assembly-picking")

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    viewport.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    viewport.environment.background = .color(UIColor(red: 17 / 255, green: 16 / 255, blue: 15 / 255, alpha: 1))
    addSubview(viewport)
    viewport.scene.addAnchor(anchor)
    anchor.addChild(camera)
    addLight(intensity: 3300, from: [0.8, 1, 0.5])
    addLight(intensity: 1300, from: [-0.6, 0.35, -1])

    pan.maximumNumberOfTouches = 1
    pan.delegate = self
    pinch.delegate = self
    let tap = UITapGestureRecognizer(target: self, action: #selector(pick))
    tap.require(toFail: pan)
    tap.require(toFail: pinch)
    viewport.addGestureRecognizer(pan)
    viewport.addGestureRecognizer(pinch)
    viewport.addGestureRecognizer(tap)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    viewport.frame = bounds
    guard bounds.width > 0 && bounds.height > 0 else { return }
    let aspect = Float(bounds.width / bounds.height)
    let verticalFov = 2 * atan(tan(17 * Float.pi / 180) / aspect) * 180 / .pi
    camera.camera = PerspectiveCameraComponent(
      near: 0.001,
      far: 100,
      fieldOfViewInDegrees: min(84, max(40, verticalFov))
    )
    reportReady()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      loadTask?.cancel()
    } else {
      reportReady()
    }
  }

  func load(_ source: UsdzSourceRecord, initialFrame: AssemblyFrame, promise: Promise) {
    loadTask?.cancel()
    let download = UsdzDownload(urls: source.urls, sha256: source.sha256, sizeBytes: source.sizeBytes)
    let components = source.components.map {
      ManifestComponent(id: $0.id, path: $0.path, kind: $0.kind)
    }
    loadTask = Task { [weak self] in
      do {
        let localFile = try await UsdzAssetCache.shared.file(for: download)
        try Task.checkCancellation()
        let root = try await Entity(contentsOf: localFile)
        try Task.checkCancellation()
        let candidate = try await RealityKitAssembly(root: root, components: components)
        try Task.checkCancellation()
        guard let self, self.window != nil else { throw CancellationError() }
        self.assembly?.root.removeFromParent()
        self.assembly = candidate
        self.apply(initialFrame)
        self.anchor.addChild(candidate.root)
        promise.resolve()
      } catch {
        promise.reject(error)
      }
    }
  }

  func apply(_ frame: AssemblyFrame) {
    camera.look(at: frame.target, from: frame.eye, relativeTo: anchor)
    if let parts = frame.parts { assembly?.apply(parts) }
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    (gestureRecognizer === pan && other === pinch) || (gestureRecognizer === pinch && other === pan)
  }

  private func reportReady() {
    guard window != nil, bounds.width > 0, bounds.height > 0, !didReportReady else { return }
    didReportReady = true
    onViewReady()
  }

  private func addLight(intensity: Float, from position: SIMD3<Float>) {
    let light = DirectionalLight()
    light.light.intensity = intensity
    light.look(at: .zero, from: position, relativeTo: nil)
    anchor.addChild(light)
  }

  @objc private func orbit(_ recognizer: UIPanGestureRecognizer) {
    guard assembly != nil, pinch.state != .began, pinch.state != .changed else { return }
    switch recognizer.state {
    case .began, .changed:
      let delta = recognizer.translation(in: viewport)
      recognizer.setTranslation(.zero, in: viewport)
      onCameraGesture(["azimuthDeg": -delta.x * 0.55, "elevationDeg": delta.y * 0.55, "zoomRatio": 1])
    case .ended, .cancelled:
      onCameraGestureEnd()
    default:
      break
    }
  }

  @objc private func zoom(_ recognizer: UIPinchGestureRecognizer) {
    guard assembly != nil else { return }
    switch recognizer.state {
    case .began, .changed:
      onCameraGesture(["azimuthDeg": 0, "elevationDeg": 0, "zoomRatio": 1 / recognizer.scale])
      recognizer.scale = 1
    case .ended, .cancelled:
      onCameraGestureEnd()
    default:
      break
    }
  }

  @objc private func pick(_ recognizer: UITapGestureRecognizer) {
    guard let assembly else { return }
    let point = recognizer.location(in: viewport)
    let hits = viewport.hitTest(point, query: .all)
    guard let id = hits.lazy.compactMap({ assembly.componentID(for: $0.entity) }).first else { return }
    Self.logger.debug("Picked component \(id, privacy: .public)")
    onPartPicked(["componentId": id])
  }
}
