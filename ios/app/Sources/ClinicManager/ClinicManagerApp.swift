import SwiftUI

@main
struct ClinicManagerApp: App {
    var body: some Scene {
        WindowGroup {
            ClinicScreen()
                .ignoresSafeArea() // full screen; WebController keeps the page itself inside the safe area
        }
    }
}

/// The whole app is one web view (WebController) with the Windows app's screens and engine.
struct ClinicScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebController {
        // The .ipa keeps Web directly in the app (build.sh moves it there: sideloading tools such as SideStore stumble on
        // the nested resource bundle and its foreign bundle ID). Debug builds still have it in that bundle.
        let web = Bundle.main.url(forResource: "Web", withExtension: nil) ?? Bundle.module.url(forResource: "Web", withExtension: nil)!
        return WebController(webRoot: web)
    }

    func updateUIViewController(_ vc: WebController, context: Context) {}
}
