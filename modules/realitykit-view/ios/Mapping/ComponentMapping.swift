import Foundation

enum ManifestComponentKind: String, CaseIterable {
  case group
  case part
  case unavailable
}

struct ManifestComponent {
  let id: String
  let path: String
  let kind: ManifestComponentKind
}

struct ImportedNode<NodeID: Hashable> {
  let id: NodeID
  let path: String
  let isNamed: Bool
  let hasMesh: Bool
}

struct ComponentMapping<NodeID: Hashable> {
  let anchors: [String: NodeID]
  let meshOwners: [NodeID: String]

  init(components: [ManifestComponent], nodes: [ImportedNode<NodeID>]) throws {
    var componentIDs = Set<String>()
    var componentsByPath: [String: ManifestComponent] = [:]
    for component in components {
      guard componentIDs.insert(component.id).inserted,
            componentsByPath.updateValue(component, forKey: component.path) == nil else {
        throw MappingError.duplicateComponent(component.path)
      }
    }

    var anchors: [String: NodeID] = [:]
    for node in nodes where node.isNamed {
      guard let component = componentsByPath[node.path] else { continue }
      guard anchors.updateValue(node.id, forKey: component.id) == nil else {
        throw MappingError.ambiguousPath(node.path)
      }
    }
    for component in components where component.kind != .unavailable && anchors[component.id] == nil {
      throw MappingError.missingPath(component.path)
    }

    var meshOwners: [NodeID: String] = [:]
    for node in nodes where node.hasMesh {
      var path = node.path[...]
      var component: ManifestComponent?
      while let separator = path.lastIndex(of: "/") {
        if let candidate = componentsByPath[String(path)], anchors[candidate.id] != nil {
          component = candidate
          break
        }
        path = path[..<separator]
      }
      guard let component else { throw MappingError.unmappedMesh(node.path) }
      meshOwners[node.id] = component.id
    }
    let renderedComponents = Set(meshOwners.values)
    for component in components where component.kind == .part && !renderedComponents.contains(component.id) {
      throw MappingError.missingMesh(component.path)
    }
    guard !meshOwners.isEmpty else { throw MappingError.noMeshes }

    self.anchors = anchors
    self.meshOwners = meshOwners
  }
}

enum MappingError: LocalizedError, Equatable {
  case duplicateComponent(String)
  case ambiguousPath(String)
  case missingPath(String)
  case missingMesh(String)
  case unmappedMesh(String)
  case noMeshes

  var errorDescription: String? {
    switch self {
    case .duplicateComponent(let path): return "The manifest repeats a USDZ component at \(path)"
    case .ambiguousPath(let path): return "The USDZ has multiple entities at \(path)"
    case .missingPath(let path): return "The USDZ is missing the manifest component at \(path)"
    case .missingMesh(let path): return "The USDZ component at \(path) has no mesh"
    case .unmappedMesh(let path): return "The USDZ mesh at \(path) has no manifest component"
    case .noMeshes: return "The USDZ has no renderable manifest components"
    }
  }
}
