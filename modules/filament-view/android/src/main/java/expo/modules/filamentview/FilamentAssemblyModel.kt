package expo.modules.filamentview

import com.google.android.filament.Box
import com.google.android.filament.Engine
import com.google.android.filament.EntityManager
import com.google.android.filament.gltfio.FilamentAsset
import org.json.JSONObject

internal class FilamentAssemblyModel(
  private val engine: Engine,
  val asset: FilamentAsset,
) {
  private val transforms = engine.transformManager
  private val renderables = engine.renderableManager
  private val entities = EntityManager.get()
  private val extraAnchors = mutableListOf<Int>()
  private val anchors = mutableMapOf<String, FloatArrayTransform>()
  private var meshes = emptyMap<String, List<Mesh>>()
  private var componentIdsByRenderable = emptyMap<Int, String>()

  private class FloatArrayTransform(
    val instance: Int,
    val rest: FloatArray,
    val current: FloatArray = rest.copyOf(),
  )

  private class Mesh(
    val instance: Int,
    val transform: FloatArrayTransform,
    var visible: Boolean = true,
  )

  fun bind(manifestComponentIds: Set<String>) {
    val metadata = asset.entities.asSequence().mapNotNull { entity ->
      val extras = asset.getExtras(entity) ?: return@mapNotNull null
      val componentId = JSONObject(extras).opt("componentId")
      (componentId as? String)?.let { entity to it }
    }.toMap()

    val owners = resolveRenderableOwners(
      asset.renderableEntities,
      metadata,
      manifestComponentIds,
    ) { entity ->
      val instance = transforms.getInstance(entity)
      if (instance == 0) 0 else transforms.getParent(instance)
    }
    check(owners.isNotEmpty()) { "The CAD model has no components from its manifest" }

    val componentAnchors = metadata.filterValues { it in manifestComponentIds }.toMutableMap()
    check(componentAnchors.size == componentAnchors.values.toSet().size) {
      "The CAD model has duplicate component IDs"
    }

    for (entity in owners.keys) {
      val anchor = separateMeshFromChildren(entity)
      if (anchor != entity) {
        componentAnchors.remove(entity)?.let { componentAnchors[anchor] = it }
      }
    }
    meshes = owners.entries.groupBy({ it.value }) { (entity, _) ->
      Mesh(renderables.getInstance(entity), readTransform(entity))
    }
    componentAnchors.forEach { (entity, id) -> anchors[id] = readTransform(entity) }
    componentIdsByRenderable = owners
  }

  fun apply(poses: List<AssemblyPartPose>) {
    transforms.openLocalTransformTransaction()
    try {
      for (pose in poses) {
        val (x, y, z) = pose.localPositionMeters
        anchors[pose.componentId]?.let { anchor ->
          anchor.current[12] = x.toFloat()
          anchor.current[13] = y.toFloat()
          anchor.current[14] = z.toFloat()
          transforms.setTransform(anchor.instance, anchor.current)
        }
        for (mesh in meshes[pose.componentId].orEmpty()) {
          val transform = mesh.transform
          for (axis in SCALE_INDICES) {
            transform.current[axis] = transform.rest[axis] * pose.scale
          }
          val anchor = anchors[pose.componentId]
          if (anchor?.instance == transform.instance) {
            transform.current[12] = x.toFloat()
            transform.current[13] = y.toFloat()
            transform.current[14] = z.toFloat()
          }
          transforms.setTransform(transform.instance, transform.current)
          if (mesh.visible != pose.visible) {
            mesh.visible = pose.visible
            renderables.setLayerMask(mesh.instance, 0xff, if (pose.visible) 0x01 else 0x00)
          }
        }
      }
    } finally {
      transforms.commitLocalTransformTransaction()
    }
  }

  fun componentAt(renderable: Int): String? = componentIdsByRenderable[renderable]

  fun manifestOwnedRenderables(): IntArray = componentIdsByRenderable.keys.toIntArray()

  fun visibleComponentWorldBoxes(): Map<String, Pair<FloatArray, FloatArray>> = buildMap {
    val box = Box()
    val worldMatrix = FloatArray(16)
    for ((componentId, componentMeshes) in meshes) {
      var componentBounds: Pair<FloatArray, FloatArray>? = null
      for (mesh in componentMeshes) {
        if (!mesh.visible) continue
        renderables.getAxisAlignedBoundingBox(mesh.instance, box)
        transforms.getWorldTransform(mesh.transform.instance, worldMatrix)
        val center = box.center
        val halfExtent = box.halfExtent
        val min = FloatArray(3) { center[it] - halfExtent[it] }
        val max = FloatArray(3) { center[it] + halfExtent[it] }
        val worldBox = transformBoxToWorld(min, max, worldMatrix)
        componentBounds = componentBounds?.let { unionWorldBoxes(it, worldBox) } ?: worldBox
      }
      if (componentBounds != null) put(componentId, componentBounds)
    }
  }

  fun destroyExtraAnchors() {
    for (anchor in extraAnchors) {
      transforms.destroy(anchor)
      entities.destroy(anchor)
    }
  }

  private fun separateMeshFromChildren(entity: Int): Int {
    val transform = transforms.getInstance(entity)
    val children = transforms.getChildren(transform, null)
    if (children.isEmpty()) return entity

    val anchor = entities.create()
    extraAnchors.add(anchor)
    val anchorInstance = transforms.create(
      anchor,
      transforms.getInstance(transforms.getParent(transform)),
      transforms.getTransform(transform, FloatArray(16)),
    )
    for (child in children) transforms.setParent(transforms.getInstance(child), anchorInstance)
    transforms.setParent(transform, anchorInstance)
    transforms.setTransform(transform, IDENTITY)
    return anchor
  }

  private fun readTransform(entity: Int): FloatArrayTransform {
    val instance = transforms.getInstance(entity)
    return FloatArrayTransform(instance, transforms.getTransform(instance, FloatArray(16)))
  }

  companion object {
    private val IDENTITY = floatArrayOf(
      1f, 0f, 0f, 0f,
      0f, 1f, 0f, 0f,
      0f, 0f, 1f, 0f,
      0f, 0f, 0f, 1f,
    )
    private val SCALE_INDICES = intArrayOf(0, 1, 2, 4, 5, 6, 8, 9, 10)
  }
}
