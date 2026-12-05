import ExpoModulesCore
import os
import RealityKit
import simd
import UIKit

@available(iOS 18.0, *)
final class RealityKitAssemblyView: ExpoView, UIGestureRecognizerDelegate {
  let onViewReady = EventDispatcher()
  let onPartPicked = EventDispatcher()
  let onCameraGesture = EventDispatcher()
  let onCameraGestureEnd = EventDispatcher()
  let onProjectedBounds = EventDispatcher()

  private let viewport = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
  private let anchor = AnchorEntity(world: .zero)
  private let camera = PerspectiveCamera()
  private var assembly: RealityKitAssembly?
  private var loadTask: Task<Void, Never>?
  private var didReportReady = false
  private var lastProjectedBounds: ProjectedBoundsSnapshot?

  private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(orbit))
  private lazy var pinch = UIPinchGestureRecognizer(target: self, action: #selector(zoom))
  private static let logger = Logger(subsystem: "com.zappd.app", category: "assembly-picking")
  private static let nearPlane: Float = 0.001
  private static let farPlane: Float = 100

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
    let sizeChanged = lastProjectedBounds?.viewportWidth != Double(bounds.width)
      || lastProjectedBounds?.viewportHeight != Double(bounds.height)
    viewport.frame = bounds
    guard bounds.width > 0 && bounds.height > 0 else { return }
    let aspect = Float(bounds.width / bounds.height)
    let verticalFov = 2 * atan(tan(17 * Float.pi / 180) / aspect) * 180 / .pi
    camera.camera = PerspectiveCameraComponent(
      near: Self.nearPlane,
      far: Self.farPlane,
      fieldOfViewInDegrees: min(84, max(40, verticalFov))
    )
    reportReady()
    if sizeChanged { publishProjectedBounds() }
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
        self.anchor.addChild(candidate.root)
        self.lastProjectedBounds = nil
        self.apply(initialFrame)
        promise.resolve()
      } catch {
        promise.reject(error)
      }
    }
  }

  func apply(_ frame: AssemblyFrame) {
    camera.look(at: frame.target, from: frame.eye, relativeTo: anchor)
    if let parts = frame.parts { assembly?.apply(parts) }
    publishProjectedBounds()
  }

  private func publishProjectedBounds() {
    guard let assembly, viewport.bounds.width > 0, viewport.bounds.height > 0 else { return }
    let width = Double(viewport.bounds.width)
    let height = Double(viewport.bounds.height)
    let worldToCamera = camera.transformMatrix(relativeTo: nil).inverse
    func project(_ box: BoundingBox) -> ProjectedRect? {
      let corners = ProjectedBoundsCalculator.boxCorners(min: box.min, max: box.max).map { corner -> SIMD2<Double>? in
        let depth = -(worldToCamera * SIMD4(corner.x, corner.y, corner.z, 1)).z
        guard depth >= Self.nearPlane, depth <= Self.farPlane, let point = viewport.project(corner) else {
          return nil
        }
        return SIMD2(Double(point.x), Double(point.y))
      }
      return ProjectedBoundsCalculator.boundingRect(for: corners, viewportWidth: width, viewportHeight: height)
    }

    let worldBounds = assembly.visibleComponentWorldBounds()
    let componentBounds = worldBounds.components.compactMapValues(project)
    let snapshot = ProjectedBoundsSnapshot(
      viewportWidth: width,
      viewportHeight: height,
      robotBounds: ProjectedBoundsCalculator.assemblyRect(
        projectedBox: worldBounds.assembly.flatMap(project), components: componentBounds
      ),
      componentBounds: componentBounds
    )
    guard ProjectedBoundsCalculator.shouldEmitUpdate(
      previous: lastProjectedBounds, next: snapshot, tolerancePx: 1.5
    ) else { return }
    lastProjectedBounds = snapshot
    onProjectedBounds([
      "viewportWidth": snapshot.viewportWidth,
      "viewportHeight": snapshot.viewportHeight,
      "robotBounds": snapshot.robotBounds.map { $0.eventPayload as Any } ?? NSNull(),
      "componentBounds": snapshot.componentBounds.mapValues(\.eventPayload),
    ])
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

private extension ProjectedRect {
  var eventPayload: [String: Double] {
    ["x": x, "y": y, "width": width, "height": height]
  }
}
