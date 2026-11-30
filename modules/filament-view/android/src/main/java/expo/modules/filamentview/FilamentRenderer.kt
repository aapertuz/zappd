package expo.modules.filamentview

import android.os.Handler
import android.os.Looper
import android.view.Surface
import com.google.android.filament.Camera
import com.google.android.filament.Engine
import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.Renderer
import com.google.android.filament.SwapChain
import com.google.android.filament.Viewport
import com.google.android.filament.gltfio.AssetLoader
import com.google.android.filament.gltfio.Gltfio
import com.google.android.filament.gltfio.ResourceLoader
import com.google.android.filament.gltfio.UbershaderProvider
import java.nio.ByteBuffer
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.tan

internal class FilamentRenderer {
  private val entities = EntityManager.get()
  private val engine = Engine.create()
  private val renderer = engine.createRenderer()
  private val view = engine.createView()
  private val scene = engine.createScene()
  private val cameraEntity = entities.create()
  private val camera = engine.createCamera(cameraEntity)
  private val materialProvider = UbershaderProvider(engine)
  private val assetLoader = AssetLoader(engine, materialProvider, entities)
  private val resourceLoader = ResourceLoader(engine)
  private val handler = Handler(Looper.getMainLooper())
  private val keyLight = entities.create()
  private val fillLight = entities.create()
  private var swapChain: SwapChain? = null
  private var model: FilamentAssemblyModel? = null
  private var loadingResources = false
  private var dirty = true
  private var pickSequence = 0L
  private var awaitingPick = false

  val needsFrame: Boolean
    get() = swapChain != null && (dirty || loadingResources || awaitingPick)

  init {
    view.scene = scene
    view.camera = camera
    view.isTransparentPickingEnabled = true
    renderer.clearOptions = Renderer.ClearOptions().apply {
      clearColor = doubleArrayOf(0.016, 0.014, 0.012, 1.0)
      clear = true
    }
    camera.setExposure(16f, 1f / 125, 100f)
    LightManager.Builder(LightManager.Type.DIRECTIONAL)
      .color(1f, 0.96f, 0.89f).intensity(110000f).direction(-0.5f, -1f, -0.65f)
      .build(engine, keyLight)
    LightManager.Builder(LightManager.Type.DIRECTIONAL)
      .color(0.82f, 0.89f, 1f).intensity(25000f).direction(0.6f, 0.3f, 1f)
      .build(engine, fillLight)
    scene.addEntity(keyLight)
    scene.addEntity(fillLight)
  }

  fun load(bytes: ByteBuffer, componentIds: Set<String>, frame: AssemblyFrame) {
    val asset = checkNotNull(assetLoader.createAsset(bytes)) { "Unable to read the CAD model" }
    val loaded = FilamentAssemblyModel(engine, asset)
    model = loaded
    loaded.bind(componentIds)
    applyFrame(frame)
    check(resourceLoader.asyncBeginLoad(asset)) { "Unable to load CAD model resources" }
    loadingResources = true
  }

  fun applyFrame(frame: AssemblyFrame) {
    val pose = frame.camera
    val azimuth = Math.toRadians(pose.azimuthDeg)
    val elevation = Math.toRadians(pose.elevationDeg)
    val (x, y, z) = pose.targetMeters
    val horizontalDistance = pose.distanceMeters * cos(elevation)
    camera.lookAt(
      x + horizontalDistance * sin(azimuth),
      y + pose.distanceMeters * sin(elevation),
      z + horizontalDistance * cos(azimuth),
      x, y, z, 0.0, 1.0, 0.0,
    )
    frame.parts?.let { model?.apply(it) }
    dirty = true
  }

  fun connect(surface: Surface, flags: Long) {
    disconnect()
    swapChain = engine.createSwapChain(surface, flags)
    dirty = true
  }

  fun disconnect() {
    cancelPick()
    val current = swapChain ?: return
    swapChain = null
    engine.destroySwapChain(current)
    engine.flushAndWait()
  }

  fun resize(width: Int, height: Int) {
    cancelPick()
    if (width <= 0 || height <= 0) return
    val aspect = width.toDouble() / height
    val verticalFov = Math.toDegrees(2 * atan(tan(Math.toRadians(17.0)) / aspect))
    view.viewport = Viewport(0, 0, width, height)
    camera.setProjection(verticalFov.coerceIn(40.0, 84.0), aspect, 0.001, 100.0, Camera.Fov.VERTICAL)
    dirty = true
  }

  fun render(time: Long): Boolean {
    val chain = swapChain ?: return false
    if (loadingResources) {
      resourceLoader.asyncUpdateLoad()
      if (resourceLoader.asyncGetLoadProgress() < 1f) return false
      loadingResources = false
      model?.let {
        scene.addEntities(it.manifestOwnedRenderables())
        it.asset.releaseSourceData()
      }
    }
    val viewport = view.viewport
    if (viewport.width <= 0 || viewport.height <= 0 || !renderer.beginFrame(chain, time)) return false
    try {
      renderer.render(view)
    } finally {
      renderer.endFrame()
    }
    dirty = false
    return true
  }

  fun computeProjectedBounds(density: Float): ProjectedBoundsSnapshot? {
    val current = model ?: return null
    val viewport = view.viewport
    if (viewport.width <= 0 || viewport.height <= 0 || !density.isFinite() || density <= 0) return null

    val width = viewport.width.toDouble() / density
    val height = viewport.height.toDouble() / density
    val viewMatrix = camera.getViewMatrix(DoubleArray(16))
    val projection = camera.getProjectionMatrix(DoubleArray(16))
    val viewProjection = multiplyMat4ColMajor(projection, viewMatrix)
    fun project(box: Pair<FloatArray, FloatArray>): ProjectedRect? =
      projectWorldBoxToViewport(box.first, box.second, viewProjection, width, height)

    val worldBoxes = current.visibleComponentWorldBoxes()
    val components = buildMap {
      for ((id, box) in worldBoxes) project(box)?.let { put(id, it) }
    }
    val assembly = if (components.isEmpty()) null else {
      val projectedBox = worldBoxes.values.reduceOrNull(::unionWorldBoxes)?.let(::project)
      components.values.fold(projectedBox) { bounds, component -> bounds?.union(component) ?: component }
    }
    return ProjectedBoundsSnapshot(width, height, assembly, components)
  }

  fun pick(x: Int, viewY: Int, onPicked: (String) -> Unit) {
    val viewport = view.viewport
    if (swapChain == null || x !in 0 until viewport.width || viewY !in 0 until viewport.height) return
    val sequence = ++pickSequence
    awaitingPick = true
    view.pick(x, viewport.height - 1 - viewY, handler) { result ->
      if (sequence == pickSequence) {
        awaitingPick = false
        model?.componentAt(result.renderable)?.let(onPicked)
      }
    }
  }

  fun cancelPick() {
    pickSequence++
    awaitingPick = false
  }

  fun destroy() {
    disconnect()
    if (loadingResources) resourceLoader.asyncCancelLoad()
    model?.let {
      scene.removeEntities(it.manifestOwnedRenderables())
      assetLoader.destroyAsset(it.asset)
      it.destroyExtraAnchors()
    }
    model = null
    resourceLoader.destroy()
    assetLoader.destroy()
    materialProvider.destroyMaterials()
    materialProvider.destroy()
    engine.destroyView(view)
    engine.destroyScene(scene)
    engine.destroyRenderer(renderer)
    engine.destroyCameraComponent(cameraEntity)
    engine.destroyEntity(keyLight)
    engine.destroyEntity(fillLight)
    entities.destroy(cameraEntity)
    entities.destroy(keyLight)
    entities.destroy(fillLight)
    engine.destroy()
  }

  companion object {
    init { Gltfio.init() }
  }
}
