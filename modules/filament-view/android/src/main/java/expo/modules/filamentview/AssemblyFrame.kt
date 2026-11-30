package expo.modules.filamentview

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.records.Required

internal class AssemblyFrame : Record {
  @Field @Required var camera: AssemblyCamera = AssemblyCamera()
  @Field @Required var parts: List<AssemblyPartPose>? = null
}

internal class AssemblyCamera : Record {
  @Field @Required var azimuthDeg: Double = 0.0
  @Field @Required var elevationDeg: Double = 0.0
  @Field @Required var distanceMeters: Double = 0.0
  @Field @Required var targetMeters: List<Double> = emptyList()
}

internal class AssemblyPartPose : Record {
  @Field @Required var componentId: String = ""
  @Field @Required var localPositionMeters: List<Double> = emptyList()
  @Field @Required var scale: Float = 1f
  @Field @Required var visible: Boolean = false
}
