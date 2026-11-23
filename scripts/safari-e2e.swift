// Prueba de extremo a extremo de las reglas de iOS en WebKit (el motor de Safari), en macOS:
// carga una página con las listas compiladas y comprueba qué peticiones y elementos se bloquean,
// también con un sitio en la lista de permitidos (la misma regla que añade la extensión).
//   swift scripts/safari-e2e.swift ios/Rules/ads/blockerList.json ios/Rules/privacy/blockerList.json
// Necesita red: la petición de control tiene que llegar a su servidor.

import AppKit
import WebKit

let page = """
<!doctype html><meta charset="utf-8">
<div id="AdTop">anuncio</div><div id="contenido">texto</div>
"""

/// Mismo formato que Allowlist.rule(for:) en ios/Shared/Shared.swift.
func allowRule(_ domain: String) -> String {
    #"{"trigger":{"url-filter":".*","if-domain":["*\#(domain)"]},"action":{"type":"ignore-previous-rules"}}"#
}

struct Case {
    let name: String
    let js: String
    let expected: Bool
}

func fetchBlocked(_ url: String) -> String {
    "try { await fetch('\(url)', {mode: 'no-cors', cache: 'no-store'}); return false } catch { return true }"
}

func hidden(_ id: String) -> String {
    "return getComputedStyle(document.getElementById('\(id)')).display === 'none'"
}

@MainActor
final class Runner: NSObject, WKNavigationDelegate {
    var loaded: CheckedContinuation<Void, Never>?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded?.resume()
        loaded = nil
    }

    func run(lists: [String], allow: String?, cases: [Case]) async throws -> Int {
        let store = WKContentRuleListStore.default()!
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        for (i, path) in lists.enumerated() {
            var json = try String(contentsOfFile: path, encoding: .utf8)
            if let allow { json = String(json.dropLast()) + "," + allowRule(allow) + "]" }
            let list = try await store.compileContentRuleList(forIdentifier: "largo-e2e-\(i)", encodedContentRuleList: json)!
            config.userContentController.add(list)
        }
        let web = WKWebView(frame: .init(x: 0, y: 0, width: 800, height: 600), configuration: config)
        web.navigationDelegate = self
        await withCheckedContinuation { c in
            loaded = c
            web.loadHTMLString(page, baseURL: URL(string: "https://www.example.com/")!)
        }
        var failures = 0
        for c in cases {
            let got = try await web.callAsyncJavaScript(c.js, contentWorld: .page) as? Bool
            let ok = got == c.expected
            if !ok { failures += 1 }
            print("  \(ok ? "✓" : "✗") \(c.name): \(got.map { $0 ? "sí" : "no" } ?? "?")")
        }
        for i in lists.indices { try? await store.removeContentRuleList(forIdentifier: "largo-e2e-\(i)") }
        return failures
    }
}

let ad = "https://securepubads.g.doubleclick.net/tag/js/gpt.js"
let tracker = "https://www.google-analytics.com/analytics.js"
let control = "https://www.apple.com/favicon.ico"

@MainActor
func main() async -> Int32 {
    let lists = Array(CommandLine.arguments.dropFirst())
    let runner = Runner()
    do {
        print("Sin sitios permitidos:")
        var failures = try await runner.run(lists: lists, allow: nil, cases: [
            Case(name: "bloquea anuncio (doubleclick)", js: fetchBlocked(ad), expected: true),
            Case(name: "bloquea rastreador (google-analytics)", js: fetchBlocked(tracker), expected: true),
            Case(name: "deja pasar petición normal", js: fetchBlocked(control), expected: false),
            Case(name: "oculta #AdTop (cosmética genérica)", js: hidden("AdTop"), expected: true),
            Case(name: "no oculta #contenido", js: hidden("contenido"), expected: false),
        ])
        print("Con example.com permitido:")
        failures += try await runner.run(lists: lists, allow: "example.com", cases: [
            Case(name: "deja pasar anuncio", js: fetchBlocked(ad), expected: false),
            Case(name: "deja pasar rastreador", js: fetchBlocked(tracker), expected: false),
            Case(name: "no oculta #AdTop", js: hidden("AdTop"), expected: false),
        ])
        print(failures == 0 ? "OK" : "\(failures) fallos")
        return failures == 0 ? 0 : 1
    } catch {
        print("Error: \(error)")
        return 2
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
Task { @MainActor in exit(await main()) }
app.run()
