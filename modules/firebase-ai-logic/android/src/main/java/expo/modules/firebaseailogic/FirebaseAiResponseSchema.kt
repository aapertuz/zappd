package expo.modules.firebaseailogic

import com.google.firebase.ai.type.Schema
import org.json.JSONArray
import org.json.JSONObject

internal fun decodeFirebaseAiResponseSchema(json: String): Schema = JSONObject(json).toFirebaseSchema()

private fun JSONObject.toFirebaseSchema(): Schema {
  fun requireKeys(vararg specific: String) {
    val common = setOf("type", "description", "title", "nullable")
    require(keys().asSequence().all { it in common || it in specific })
  }

  read<JSONArray>("anyOf")?.let { alternatives ->
    require(length() == 1 && alternatives.length() > 0)
    return Schema.anyOf((0 until alternatives.length()).map { alternatives.getJSONObject(it).toFirebaseSchema() })
  }

  val description = read<String>("description")
  val title = read<String>("title")
  val nullable = read<Boolean>("nullable") ?: false

  return when (read<String>("type")) {
    "object" -> {
      requireKeys("properties", "required")
      val fields = read<JSONObject>("properties") ?: JSONObject()
      val properties = fields.keys().asSequence().associateWith { fields.getJSONObject(it).toFirebaseSchema() }
      val required = read<JSONArray>("required")?.strings().orEmpty().toSet()
      require(properties.keys.containsAll(required))
      Schema.obj(properties, (properties.keys - required).sorted(), description, nullable, title)
    }
    "array" -> {
      requireKeys("items", "minItems", "maxItems")
      Schema.array(
        getJSONObject("items").toFirebaseSchema(), description, nullable, title,
        read<Int>("minItems"), read<Int>("maxItems"),
      )
    }
    "string" -> {
      requireKeys("enum")
      val values = read<JSONArray>("enum")?.strings()
      if (values == null) {
        Schema.string(description = description, nullable = nullable, title = title)
      } else {
        require(values.isNotEmpty())
        Schema.enumeration(values, description, nullable, title)
      }
    }
    "integer" -> {
      requireKeys("minimum", "maximum")
      Schema.long(description, nullable, title, read<Number>("minimum")?.toDouble(), read<Number>("maximum")?.toDouble())
    }
    "number" -> {
      requireKeys("minimum", "maximum")
      Schema.double(description, nullable, title, read<Number>("minimum")?.toDouble(), read<Number>("maximum")?.toDouble())
    }
    "boolean" -> {
      requireKeys()
      Schema.boolean(description, nullable, title)
    }
    else -> throw IllegalArgumentException("Unsupported JSON schema type.")
  }
}

private inline fun <reified T> JSONObject.read(key: String): T? {
  if (!has(key)) return null
  return requireNotNull(get(key) as? T)
}

private fun JSONArray.strings(): List<String> = (0 until length()).map { index ->
  requireNotNull(get(index) as? String)
}
