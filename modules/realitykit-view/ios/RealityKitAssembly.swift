import RealityKit

@available(iOS 18.0, *)
@MainActor
final class RealityKitAssembly {
  private struct Mesh {
    let entity: Entity
    let restScale: SIMD3<Float>
  }

  let root: Entity
  private let anchors: [String: Entity]
  private let meshes: [String: [Mesh]]
  private let owners: [ObjectIdentifier: String]

  init(root: Entity, components: [ManifestComponent]) async throws {
    self.root = root

    var entities: [ObjectIdentifier: Entity] = [:]
    var nodes: [ImportedNode<ObjectIdentifier>] = []
    func walk(_ entity: Entity, parentPath: String) {
      let id = ObjectIdentifier(entity)
      let isNamed = !entity.name.isEmpty
      let path = isNamed ? parentPath + "/" + entity.name : parentPath
      entities[id] = entity
      nodes.append(ImportedNode(
        id: id,
        path: path,
        isNamed: isNamed,
        hasMesh: entity.components[ModelComponent.self] != nil
      ))
      for child in entity.children { walk(child, parentPath: path) }
    }
    walk(root, parentPath: "")

    let mapping = try ComponentMapping(components: components, nodes: nodes)
    let anchorIDs = Set(mapping.anchors.values)
    var meshes: [String: [Mesh]] = [:]
    var owners: [ObjectIdentifier: String] = [:]
    for (id, componentID) in mapping.meshOwners {
      try Task.checkCancellation()
      guard let entity = entities[id], let model = entity.components[ModelComponent.self] else {
        throw MappingError.noMeshes
      }
      let shape = try await ShapeResource.generateStaticMesh(from: model.mesh)
      let body: Entity
      if anchorIDs.contains(id) || !entity.children.isEmpty {
        body = Entity()
        body.components.set(model)
        entity.components.remove(ModelComponent.self)
        entity.addChild(body)
      } else {
        body = entity
      }
      body.components.set(CollisionComponent(shapes: [shape]))
      meshes[componentID, default: []].append(Mesh(entity: body, restScale: body.scale))
      owners[ObjectIdentifier(body)] = componentID
    }

    self.anchors = mapping.anchors.compactMapValues { entities[$0] }
    self.meshes = meshes
    self.owners = owners
  }

  func apply(_ parts: [AssemblyFrame.Part]) {
    for part in parts {
      anchors[part.componentID]?.position = part.position
      for mesh in meshes[part.componentID] ?? [] {
        mesh.entity.scale = mesh.restScale * part.scale
        mesh.entity.isEnabled = part.visible
      }
    }
  }

  func componentID(for entity: Entity) -> String? {
    guard entity.isEnabledInHierarchy else { return nil }
    return owners[ObjectIdentifier(entity)]
  }

  func visibleComponentWorldBounds() -> (assembly: BoundingBox?, components: [String: BoundingBox]) {
    let components = meshes.compactMapValues { componentMeshes in
      componentMeshes.reduce(nil as BoundingBox?) { bounds, mesh in
        guard mesh.entity.isEnabledInHierarchy else { return bounds }
        let meshBounds = mesh.entity.visualBounds(recursive: false, relativeTo: nil)
        return bounds?.union(meshBounds) ?? meshBounds
      }
    }
    let assembly = components.values.reduce(nil as BoundingBox?) { $0?.union($1) ?? $1 }
    return (assembly, components)
  }
}
