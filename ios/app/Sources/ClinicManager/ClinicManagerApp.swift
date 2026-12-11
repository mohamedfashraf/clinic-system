import SwiftUI

@main
struct ClinicManagerApp: App {
    var body: some Scene {
        WindowGroup {
            ClinicScreen()
                .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}

/// The whole app is one web view (WebController) with the Windows app's screens and engine.
struct ClinicScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebController {
        let web = Bundle.module.url(forResource: "Web", withExtension: nil)!
        return WebController(webRoot: web)
    }

    func updateUIViewController(_ vc: WebController, context: Context) {}
}
