import SwiftUI

struct ContentView: View {
    @Environment(Model.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var newSite = ""
    @State private var invalidSite = false

    var body: some View {
        NavigationStack {
            List {
                safari
                sites
                filterLists
                about
            }
            .navigationTitle("Largo")
            .refreshable { await model.refreshState() }
        }
        .task(id: scenePhase) {
            // Al volver de Ajustes, para ver si ya están activados.
            if scenePhase == .active { await model.refreshState() }
        }
    }

    // MARK: - Secciones

    private var safari: some View {
        Section {
            ForEach(model.blockers) { b in
                HStack {
                    VStack(alignment: .leading) {
                        Text(b.name)
                        Text("\(b.rules.formatted()) rules").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    switch b.enabled {
                    case true?: Label("On", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                    case false?: Label("Off", systemImage: "xmark.circle").foregroundStyle(.orange)
                    case nil where b.unknown: Image(systemName: "questionmark.circle").foregroundStyle(.secondary)
                    case nil: ProgressView()
                    }
                }
                .labelStyle(.titleAndIcon)
            }
        } header: {
            Text("Safari")
        } footer: {
            if !model.allEnabled {
                Text(settingsPath)
            } else {
                Text("Ads and trackers are blocked in Safari and in apps that open web pages with Safari.")
            }
        }
    }

    private var settingsPath: LocalizedStringKey {
        if #available(iOS 18, *) {
            "To turn them on, open **Settings → Apps → Safari → Extensions** and turn on both Largo extensions."
        } else {
            "To turn them on, open **Settings → Safari → Extensions** and turn on both Largo extensions."
        }
    }

    private var sites: some View {
        Section {
            HStack {
                TextField("example.com", text: $newSite)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .submitLabel(.done)
                    .onSubmit(add)
                Button("Add", action: add).disabled(newSite.isEmpty || model.reloading)
            }
            ForEach(model.allowlist, id: \.self) { Text($0) }
                .onDelete { offsets in Task { await model.remove(at: offsets) } }
        } header: {
            HStack {
                Text("Allowed sites")
                if model.reloading { ProgressView().controlSize(.mini) }
            }
        } footer: {
            if invalidSite {
                Text("That doesn't look like a website address.").foregroundStyle(.red)
            } else if let error = model.error {
                Text(error).foregroundStyle(.red)
            } else {
                Text("Nothing is blocked on these sites or their subdomains.")
            }
        }
    }

    private var filterLists: some View {
        Section("Filter lists") {
            ForEach(model.lists) { list in
                LabeledContent(list.name) {
                    if let date = list.date { Text(date, format: .dateTime.day().month().year()) }
                }
            }
        }
    }

    private var about: some View {
        Section {
            Text("No accounts, no telemetry and no network requests of its own. No \u{201C}acceptable ads\u{201D}.")
            Link("Source code (GPLv3)", destination: URL(string: "https://github.com/jorgediazlargo/libreadblocker")!)
        } footer: {
            Text("Lists are updated with each new version of the app.")
        }
    }

    private func add() {
        let input = newSite
        Task {
            if await model.allow(input) {
                newSite = ""
                invalidSite = false
            } else {
                invalidSite = true
            }
        }
    }
}

#Preview {
    ContentView().environment(Model())
}
