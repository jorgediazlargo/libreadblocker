// Safari llama a esto al activar el Content Blocker o cuando la app pide recargarlo.
// Devuelve las reglas del bundle (ios/Rules/<id>/blockerList.json) con la lista de sitios
// permitidos añadida al final.

import Foundation

final class ContentBlockerRequestHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let bundled = Bundle.main.url(forResource: "blockerList", withExtension: "json")!
        let url = (try? withAllowlist(bundled)) ?? bundled
        let item = NSExtensionItem()
        item.attachments = [NSItemProvider(contentsOf: url)!]
        context.completeRequest(returningItems: [item], completionHandler: nil)
    }

    /// Copia la lista (clonada, sin leerla en memoria: son varios MB y la extensión tiene poca)
    /// y sustituye el ']' final por ',<regla>]'.
    private func withAllowlist(_ bundled: URL) throws -> URL {
        guard let rule = Allowlist.rule(for: Allowlist.load()) else { return bundled }
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent("blockerList.json")
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.copyItem(at: bundled, to: dest)
        let handle = try FileHandle(forUpdating: dest)
        defer { try? handle.close() }
        let end = try handle.seekToEnd()
        try handle.seek(toOffset: end - 1)
        guard try handle.read(upToCount: 1) == Data("]".utf8) else { return bundled }
        try handle.seek(toOffset: end - 1)
        try handle.write(contentsOf: Data(",".utf8) + rule + Data("]".utf8))
        return dest
    }
}
