#if canImport(FirebaseAILogic)
import FirebaseAILogic
import Foundation

enum FirebaseAiResponseSchemaError: Error {
  case unsupported
}

func decodeFirebaseAiResponseSchema(_ json: String) throws -> Schema {
  let value = try JSONSerialization.jsonObject(with: Data(json.utf8))
  return try firebaseAiResponseSchema(value)
}

private func firebaseAiResponseSchema(_ value: Any) throws -> Schema {
  guard let fields = value as? [String: Any] else { throw FirebaseAiResponseSchemaError.unsupported }

  func read<T>(_ key: String, as type: T.Type) throws -> T? {
    guard let value = fields[key] else { return nil }
    guard let typed = value as? T else { throw FirebaseAiResponseSchemaError.unsupported }
    return typed
  }

  func requireKeys(_ keys: Set<String>) throws {
    let common: Set<String> = ["type", "description", "title", "nullable"]
    guard Set(fields.keys).isSubset(of: common.union(keys)) else {
      throw FirebaseAiResponseSchemaError.unsupported
    }
  }

  if let alternatives = try read("anyOf", as: [Any].self) {
    guard fields.count == 1, !alternatives.isEmpty else { throw FirebaseAiResponseSchemaError.unsupported }
    return try .anyOf(schemas: alternatives.map(firebaseAiResponseSchema))
  }

  let description = try read("description", as: String.self)
  let title = try read("title", as: String.self)
  let nullable = try read("nullable", as: Bool.self) ?? false

  switch try read("type", as: String.self) {
  case "object":
    try requireKeys(["properties", "required"])
    let properties = try (read("properties", as: [String: Any].self) ?? [:])
      .mapValues(firebaseAiResponseSchema)
    let required = Set(try read("required", as: [String].self) ?? [])
    guard required.isSubset(of: properties.keys) else { throw FirebaseAiResponseSchemaError.unsupported }
    return .object(
      properties: properties,
      optionalProperties: properties.keys.filter { !required.contains($0) }.sorted(),
      description: description,
      title: title,
      nullable: nullable
    )
  case "array":
    try requireKeys(["items", "minItems", "maxItems"])
    guard let items = fields["items"] else { throw FirebaseAiResponseSchemaError.unsupported }
    return try .array(
      items: firebaseAiResponseSchema(items),
      description: description,
      title: title,
      nullable: nullable,
      minItems: read("minItems", as: Int.self),
      maxItems: read("maxItems", as: Int.self)
    )
  case "string":
    try requireKeys(["enum"])
    if let values = try read("enum", as: [String].self) {
      guard !values.isEmpty else { throw FirebaseAiResponseSchemaError.unsupported }
      return .enumeration(values: values, description: description, title: title, nullable: nullable)
    }
    return .string(description: description, title: title, nullable: nullable)
  case "integer":
    try requireKeys(["minimum", "maximum"])
    return try .integer(
      description: description,
      title: title,
      nullable: nullable,
      minimum: read("minimum", as: Int.self),
      maximum: read("maximum", as: Int.self)
    )
  case "number":
    try requireKeys(["minimum", "maximum"])
    return try .double(
      description: description,
      title: title,
      nullable: nullable,
      minimum: read("minimum", as: Double.self),
      maximum: read("maximum", as: Double.self)
    )
  case "boolean":
    try requireKeys([])
    return .boolean(description: description, title: title, nullable: nullable)
  default:
    throw FirebaseAiResponseSchemaError.unsupported
  }
}
#endif
