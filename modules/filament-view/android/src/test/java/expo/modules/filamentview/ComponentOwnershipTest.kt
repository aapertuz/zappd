package expo.modules.filamentview

import org.junit.Assert.assertEquals
import org.junit.Test

class ComponentOwnershipTest {
  @Test
  fun pickedMeshesResolveToTheNearestManifestComponent() {
    val parents = mapOf(10 to 0, 20 to 10, 30 to 20, 40 to 30, 50 to 10)
    val owners = resolveRenderableOwners(
      renderables = intArrayOf(30, 40, 50),
      anchors = mapOf(10 to "comp_camera_bracket", 20 to "comp_zed2i_stereo_camera"),
      manifestComponentIds = setOf("comp_camera_bracket", "comp_zed2i_stereo_camera"),
      parentOf = parents::getValue,
    )

    assertEquals(
      mapOf(30 to "comp_zed2i_stereo_camera", 40 to "comp_zed2i_stereo_camera", 50 to "comp_camera_bracket"),
      owners,
    )
  }

  @Test
  fun pickedMeshWithAnUnknownComponentCannotSelectItsManifestAncestor() {
    val parents = mapOf(10 to 0, 20 to 10, 30 to 20, 40 to 0)
    val owners = resolveRenderableOwners(
      renderables = intArrayOf(10, 30, 40),
      anchors = mapOf(10 to "comp_camera_bracket", 20 to "comp_unknown_camera"),
      manifestComponentIds = setOf("comp_camera_bracket"),
      parentOf = parents::getValue,
    )

    assertEquals(mapOf(10 to "comp_camera_bracket"), owners)
  }
}
