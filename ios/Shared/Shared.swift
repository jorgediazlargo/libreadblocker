// Código compartido por la app y los Content Blockers.

import Foundation

enum Largo {
    /// Debe coincidir con los .entitlements de la app y de las extensiones.
    static let appGroup = "group.com.jorgediazlargo.largo"
}

/// Sitios donde el usuario no quiere bloquear nada. Se guardan en el App Group para que los
/// Content Blockers los lean al recargarse.
enum Allowlist {
    private static let key = "allowlist"

    private static var defaults: UserDefaults { UserDefaults(suiteName: Largo.appGroup) ?? .standard }

    static func load() -> [String] { defaults.stringArray(forKey: key) ?? [] }

    static func save(_ domains: [String]) { defaults.set(domains, forKey: key) }

    /// "https://www.Example.com/path" → "example.com"; nil si no parece un dominio.
    static func normalize(_ input: String) -> String? {
        var s = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let r = s.range(of: "://") { s = String(s[r.upperBound...]) }
        if let i = s.firstIndex(where: { "/?#:".contains($0) }) { s = String(s[..<i]) }
        if s.hasSuffix(".") { s.removeLast() }
        if s.hasPrefix("www.") { s.removeFirst(4) }
        let label = "[a-z0-9]([a-z0-9-]*[a-z0-9])?"
        guard s.range(of: "^\(label)(\\.\(label))+$", options: .regularExpression) != nil else { return nil }
        return s
    }

    /// Regla de Safari que anula todas las anteriores en las páginas de esos sitios (y subdominios).
    static func rule(for domains: [String]) -> Data? {
        guard !domains.isEmpty else { return nil }
        let rule: [String: Any] = [
            "trigger": ["url-filter": ".*", "if-domain": domains.map { "*\($0)" }],
            "action": ["type": "ignore-previous-rules"],
        ]
        return try? JSONSerialization.data(withJSONObject: rule)
    }
}
