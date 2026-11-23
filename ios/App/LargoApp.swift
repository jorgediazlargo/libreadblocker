import SwiftUI

@main
struct LargoApp: App {
    @State private var model = Model()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environment(model)
        }
    }
}
