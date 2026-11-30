package expo.modules.filamentview

internal fun resolveRenderableOwners(
  renderables: IntArray,
  anchors: Map<Int, String>,
  manifestComponentIds: Set<String>,
  parentOf: (Int) -> Int,
): Map<Int, String> = buildMap {
  for (renderable in renderables) {
    var current = renderable
    while (current != 0) {
      val componentId = anchors[current]
      if (componentId != null) {
        if (componentId in manifestComponentIds) put(renderable, componentId)
        break
      }
      current = parentOf(current)
    }
  }
}
