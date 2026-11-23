// Compila listas de reglas de Content Blocker con WebKit (el mismo compilador que Safari) y
// falla si alguna no compila. Si la lista entera falla, busca por bisección la primera regla
// culpable para dar un error útil.
//   swift scripts/safari-check.swift ios/Rules/ads/blockerList.json …

import Foundation
import WebKit

@MainActor
func compile(_ json: String, id: String) async -> Error? {
    let store = WKContentRuleListStore.default()!
    do {
        _ = try await store.compileContentRuleList(forIdentifier: id, encodedContentRuleList: json)
        try? await store.removeContentRuleList(forIdentifier: id)
        return nil
    } catch {
        return error
    }
}

@MainActor
func firstBadRule(_ rules: [Any]) async -> Int? {
    func json(_ slice: ArraySlice<Any>) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: Array(slice)), encoding: .utf8)!
    }
    var lo = 0, hi = rules.count
    // Invariante: rules[lo..<hi] contiene una regla mala.
    while hi - lo > 1 {
        let mid = (lo + hi) / 2
        if await compile(json(rules[lo..<mid]), id: "largo-bisect") != nil { hi = mid } else { lo = mid }
    }
    return await compile(json(rules[lo..<hi]), id: "largo-bisect") != nil ? lo : nil
}

@MainActor
func main() async -> Int32 {
    var failed = false
    for path in CommandLine.arguments.dropFirst() {
        let data = try! Data(contentsOf: URL(fileURLWithPath: path))
        let json = String(data: data, encoding: .utf8)!
        let start = Date()
        if let error = await compile(json, id: "largo-check") {
            failed = true
            print("✗ \(path): \(error)")
            let rules = try! JSONSerialization.jsonObject(with: data) as! [Any]
            if let i = await firstBadRule(rules) {
                let rule = String(data: try! JSONSerialization.data(withJSONObject: rules[i]), encoding: .utf8)!
                print("  primera regla que falla (#\(i)): \(rule.prefix(400))")
            }
        } else {
            print(String(format: "✓ %@ compila con WebKit (%.1f s)", path, Date().timeIntervalSince(start)))
        }
    }
    return failed ? 1 : 0
}

exit(await main())
