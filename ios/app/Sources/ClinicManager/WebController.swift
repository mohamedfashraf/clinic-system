import UIKit
import UniformTypeIdentifiers
import WebKit

/// Serves the screens (Web/renderer) at app://local/ so the built page loads exactly as in the Windows app.
final class AppScheme: NSObject, WKURLSchemeHandler {
    let root: URL
    init(root: URL) { self.root = root }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        var path = url.path.removingPercentEncoding ?? url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        // Only files inside the screens' folder.
        guard file.path.hasPrefix(root.standardizedFileURL.path + "/"), let data = try? Data(contentsOf: file) else {
            let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
            task.didReceive(r)
            task.didFinish()
            return
        }
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let type = file.pathExtension == "js" ? "text/javascript" : mime
        let r = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                headerFields: ["Content-Type": type, "Content-Length": "\(data.count)", "Cache-Control": "no-cache"])!
        task.didReceive(r)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/**
 The app's one screen: the Windows app's screens in a web view, talking to the engine through `window.api`
 (the same narrow API as the Windows preload: invoke(channel, payload) and on(event, cb)).
 */
final class WebController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, EngineHost {
    private var web: WKWebView!
    private var engine: Engine?
    private let webRoot: URL

    init(webRoot: URL) {
        self.webRoot = webRoot
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    var presenter: UIViewController? { self }

    static let bridge = """
    (() => {
      const CHANNEL = /^[a-z]+:[A-Za-z]+$/;
      const EVENTS = ['updater:status', 'data:changed'];
      const listeners = new Map();
      const post = (m) => window.webkit.messageHandlers.cm.postMessage(m);
      window.api = Object.freeze({
        platform: 'ios',
        invoke(channel, payload) {
          if (!CHANNEL.test(channel)) throw new Error('Invalid channel');
          return post({ channel, payload: payload === undefined ? '' : JSON.stringify(payload) }).then((s) => JSON.parse(s));
        },
        on(event, cb) {
          if (!EVENTS.includes(event)) throw new Error('Invalid event');
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event).add(cb);
          return () => listeners.get(event).delete(cb);
        }
      });
      Object.defineProperty(window, '__cmEmit', { value: (event, data) => {
        for (const cb of [...(listeners.get(event) || [])]) { try { cb(data) } catch (e) { console.error(e) } }
      } });
      // Phone-sized screens: the layout follows the device width. At document start there is no <html> yet.
      const kind = /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) >= 700) ? 'ipad' : 'iphone';
      const dress = () => {
        const root = document.documentElement;
        if (!root) return false;
        if (!document.querySelector('meta[name=viewport]')) {
          const m = document.createElement('meta');
          m.name = 'viewport';
          m.content = 'width=device-width, initial-scale=1';
          (document.head || root).appendChild(m);
        }
        root.classList.add('ios', kind);
        return true;
      };
      if (!dress()) new MutationObserver((_, o) => { if (dress()) o.disconnect(); }).observe(document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', dress, { once: true });
    })();
    """

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.973, green: 0.976, blue: 0.98, alpha: 1)
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(AppScheme(root: webRoot.appendingPathComponent("renderer")), forURLScheme: "app")
        cfg.websiteDataStore = .default()
        let ucc = WKUserContentController()
        ucc.addUserScript(WKUserScript(source: Self.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.addScriptMessageHandler(self, contentWorld: .page, name: "cm")
        cfg.userContentController = ucc
        cfg.dataDetectorTypes = []
        cfg.allowsInlineMediaPlayback = true
        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        view.addSubview(web)
        // The screens stay inside the safe area: never under the Dynamic Island / notch, the status bar or the home bar
        // (nor the island's side in landscape). The strips outside show the view's background colour.
        web.translatesAutoresizingMaskIntoConstraints = false
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])
        start()
    }

    private func start() {
        engine = Engine(web: webRoot, screen: self)
        web.load(URLRequest(url: URL(string: "app://local/index.html")!))
    }

    // ---------- the bridge ----------

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        // Only the app's own page, in its main frame.
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "app",
              let body = message.body as? [String: Any], let channel = body["channel"] as? String, let engine
        else { return replyHandler(nil, "forbidden") }
        engine.invoke(channel: channel, payload: body["payload"] as? String ?? "") { json in replyHandler(json, nil) }
    }

    func engineEmit(event: String, json: String) {
        let e = SQLiteNatives.jsonString(event)
        web.evaluateJavaScript("window.__cmEmit && window.__cmEmit(\(e), \(json))")
    }

    func engineReload() {
        engine?.shutdown()
        engine = nil
        start()
    }

    // ---------- navigation: the app's page only; links open outside ----------

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "app" || url.absoluteString == "about:blank" || url.scheme == "blob" || url.scheme == "data" {
            return decisionHandler(.allow)
        }
        if action.navigationType == .linkActivated, ["https", "http", "mailto", "tel", "whatsapp"].contains(url.scheme ?? "") {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["https", "http"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // confirm() / alert() used by the screens
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel — إلغاء", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK — موافق", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}
