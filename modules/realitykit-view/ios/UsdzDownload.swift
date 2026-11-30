import CryptoKit
import Foundation

actor UsdzAssetCache {
  static let shared = UsdzAssetCache()

  func file(for source: UsdzDownload) async throws -> URL {
    try Task.checkCancellation()
    let checksum = source.sha256.lowercased()
    guard checksum.utf8.count == 64, checksum.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else {
      throw UsdzDownloadError.invalidFile
    }

    let manager = FileManager.default
    let directory = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("ZappdAssemblies", isDirectory: true)
    try manager.createDirectory(at: directory, withIntermediateDirectories: true)
    let cached = directory.appendingPathComponent(checksum).appendingPathExtension("usdz")

    if manager.fileExists(atPath: cached.path) {
      do {
        try source.verify(cached)
        return cached
      } catch {
        try Task.checkCancellation()
        try manager.removeItem(at: cached)
      }
    }

    let staged = try await source.stage()
    defer { try? manager.removeItem(at: staged) }
    try Task.checkCancellation()
    if !manager.fileExists(atPath: cached.path) {
      try manager.moveItem(at: staged, to: cached)
    }
    return cached
  }
}

struct UsdzDownload {
  let urls: [String]
  let sha256: String
  let sizeBytes: Int

  fileprivate func stage() async throws -> URL {
    var failure = "No asset URL"
    for candidate in urls {
      try Task.checkCancellation()
      guard let url = URL(string: candidate), url.scheme == "https" || url.scheme == "http" else {
        continue
      }
      do {
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        let (downloaded, response) = try await URLSession.shared.download(for: request)
        defer { try? FileManager.default.removeItem(at: downloaded) }
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse else {
          failure = "Invalid HTTP response"
          continue
        }
        guard (200..<300).contains(http.statusCode) else {
          failure = "HTTP \(http.statusCode)"
          continue
        }

        try verify(downloaded)
        let staged = FileManager.default.temporaryDirectory
          .appendingPathComponent(UUID().uuidString, isDirectory: false)
          .appendingPathExtension("usdz")
        try FileManager.default.moveItem(at: downloaded, to: staged)
        return staged
      } catch {
        try Task.checkCancellation()
        failure = error.localizedDescription
      }
    }
    throw UsdzDownloadError.failed(failure)
  }

  fileprivate func verify(_ file: URL) throws {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    var hasher = SHA256()
    var count = 0
    while let bytes = try handle.read(upToCount: 1024 * 1024), !bytes.isEmpty {
      try Task.checkCancellation()
      hasher.update(data: bytes)
      count += bytes.count
      guard count <= sizeBytes else { throw UsdzDownloadError.invalidFile }
    }
    guard count == sizeBytes,
          hasher.finalize().map({ String(format: "%02x", $0) }).joined() == sha256.lowercased() else {
      throw UsdzDownloadError.invalidFile
    }
  }
}

enum UsdzDownloadError: LocalizedError {
  case failed(String)
  case invalidFile

  var errorDescription: String? {
    switch self {
    case .failed(let reason): return "Failed to load USDZ geometry: \(reason)"
    case .invalidFile: return "The USDZ file does not match its manifest"
    }
  }
}
