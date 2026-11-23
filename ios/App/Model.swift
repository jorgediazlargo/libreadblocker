import Foundation
import SafariServices

struct Blocker: Identifiable {
    /// Sufijo del bundle id de la extensión y carpeta en ios/Rules.
    let id: String
    let name: LocalizedStringResource
    var rules = 0
    /// nil mientras no se sabe.
    var enabled: Bool?
    /// Safari no ha respondido (pasa en el Simulador, que no trae el servicio de Content Blockers).
    var unknown = false

    var identifier: String { "\(Bundle.main.bundleIdentifier!).\(id)" }
}

struct FilterList: Decodable, Identifiable {
    let id: String
    let name: String
    let version: String?

    /// "202611111006" → fecha.
    var date: Date? {
        guard let version, version.count >= 8 else { return nil }
        let f = DateFormatter()
        f.dateFormat = "yyyyMMdd"
        f.timeZone = TimeZone(identifier: "UTC")
        return f.date(from: String(version.prefix(8)))
    }
}

private struct RulesMeta: Decodable {
    struct Entry: Decodable { let id: String; let rules: Int }
    let blockers: [Entry]
    let lists: [FilterList]
}

@MainActor
@Observable
final class Model {
    var blockers: [Blocker] = [
        Blocker(id: "ads", name: "Ads"),
        Blocker(id: "privacy", name: "Privacy"),
    ]
    var lists: [FilterList] = []
    var allowlist: [String] = Allowlist.load()
    var reloading = false
    var error: String?

    var allEnabled: Bool { blockers.allSatisfy { $0.enabled == true } }

    init() {
        if let url = Bundle.main.url(forResource: "meta", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let meta = try? JSONDecoder().decode(RulesMeta.self, from: data) {
            lists = meta.lists
            for e in meta.blockers {
                if let i = blockers.firstIndex(where: { $0.id == e.id }) { blockers[i].rules = e.rules }
            }
        }
    }

    func refreshState() async {
        for i in blockers.indices {
            do {
                let state = try await SFContentBlockerManager.stateOfContentBlocker(withIdentifier: blockers[i].identifier)
                blockers[i].enabled = state.isEnabled
                blockers[i].unknown = false
            } catch {
                print("stateOfContentBlocker \(blockers[i].identifier): \(error)")
                blockers[i].unknown = true
            }
        }
    }

    /// Devuelve false si el texto no es un dominio.
    func allow(_ input: String) async -> Bool {
        guard let domain = Allowlist.normalize(input) else { return false }
        if !allowlist.contains(domain) {
            allowlist.append(domain)
            allowlist.sort()
            await apply()
        }
        return true
    }

    func remove(at offsets: IndexSet) async {
        allowlist.remove(atOffsets: offsets)
        await apply()
    }

    private func apply() async {
        Allowlist.save(allowlist)
        reloading = true
        defer { reloading = false }
        error = nil
        for b in blockers where b.enabled != false {
            do {
                try await SFContentBlockerManager.reloadContentBlocker(withIdentifier: b.identifier)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
