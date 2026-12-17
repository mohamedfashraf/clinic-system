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
    private var offsetWatch: NSKeyValueObservation?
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
          // maximum-scale=1: iOS would otherwise zoom the whole page in whenever a small text box is tapped.
          // iPad: the page also reaches under the home bar (it pads itself with env(safe-area-inset-bottom)).
          m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no' + (kind === 'ipad' ? ', viewport-fit=cover' : '');
          (document.head || root).appendChild(m);
        }
        root.classList.add('ios', kind);
        // iOS 26 and later: Apple's own Liquid Glass for the tab bar and menus (styles.css, html.glass).
        if (window.CSS && CSS.supports('-apple-visual-effect', '-apple-system-glass-material')) root.classList.add('glass');
        // The saved dark/light choice from the very first frame (the app sets it too, but only once it has started):
        // no white page or white bars while it starts.
        if (!root.hasAttribute('data-mantine-color-scheme')) {
          let saved = null;
          try { saved = localStorage.getItem('cm.color-scheme'); } catch {}
          root.setAttribute('data-mantine-color-scheme', saved === 'dark' ? 'dark' : 'light');
        }
        // The strips around the Dynamic Island and the home bar (drawn by Swift) take the colour of the page's own top and
        // bottom edge, on every screen (setup, login, the app, dark mode). See-through layers (the frosted header, the dimming
        // behind a pop-up) are mixed with what is under them, as the screen shows it, so the strip has exactly that colour.
        // A side panel is skipped unless it is as wide as the screen: the strip belongs to the page behind it, and dims with it.
        const gone = (el) => el.style.opacity === '0'; // an overlay on its way out (or not in yet)
        const dimmed = () => [...document.querySelectorAll('.mantine-Drawer-overlay, .mantine-Modal-overlay')].some((o) => !gone(o));
        const rgba = (c) => { const n = (c || '').match(/[0-9.]+/g); return n && n.length >= 3 ? [+n[0], +n[1], +n[2], n.length > 3 ? +n[3] : 1] : null; };
        const edge = (y) => {
          const layers = [];
          for (const el of document.elementsFromPoint(innerWidth / 2, y)) {
            const panel = el.closest('.mantine-Drawer-content');
            if (panel && panel.offsetWidth < innerWidth - 1) continue;
            if (/mantine-(Drawer|Modal)-overlay/.test(el.className) && gone(el)) continue;
            const p = rgba(getComputedStyle(el).backgroundColor);
            if (p && p[3] >= 0.5) { layers.push(p); if (p[3] >= 1) break; }
          }
          if (!layers.length) return '';
          const dark = root.getAttribute('data-mantine-color-scheme') === 'dark';
          let c = layers[layers.length - 1][3] >= 1 ? layers.pop().slice(0, 3) : (dark ? [0, 0, 0] : [255, 255, 255]);
          while (layers.length) { const l = layers.pop(); c = c.map((v, i) => l[i] * l[3] + v * (1 - l[3])); }
          return 'rgb(' + c.map(Math.round).join(', ') + ')';
        };
        let pending = 0, last = '', lastDark = null, lastDim = false;
        const send = () => {
          const m = { dark: root.getAttribute('data-mantine-color-scheme') === 'dark', top: edge(1), bottom: edge(innerHeight - 1), dim: dimmed() };
          // Nothing drawn yet (styles still loading): keep the bars as they are rather than guess.
          if (!m.top) return;
          lastDark = m.dark;
          lastDim = m.dim;
          const k = JSON.stringify(m);
          if (k === last) return;
          last = k;
          try { Promise.resolve(post({ look: m })).catch(() => {}) } catch {}
        };
        const look = () => {
          // Dark/light switched, or a pop-up or panel opens or closes: the strips change at once, with the page (no waiting).
          if ((root.getAttribute('data-mantine-color-scheme') === 'dark') !== lastDark || dimmed() !== lastDim) {
            if (pending) { clearTimeout(pending); pending = 0; }
            return send();
          }
          if (pending) return;
          pending = setTimeout(() => { pending = 0; send(); }, 150);
        };
        new MutationObserver(look).observe(root, { attributes: true, childList: true, subtree: true });
        addEventListener('hashchange', look);
        addEventListener('resize', look);
        addEventListener('transitionend', look, true);
        look();
        return true;
      };
      if (!dress()) new MutationObserver((_, o) => { if (dress()) o.disconnect(); }).observe(document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', dress, { once: true });
    })();
    """

    override func viewDidLoad() {
        super.viewDidLoad()
        // The colours of the last time (saved below): the app opens in them, not in white, while the page starts.
        let saved = UserDefaults.standard.dictionary(forKey: "look")
        let savedDark = saved?["dark"] as? Bool ?? (traitCollection.userInterfaceStyle == .dark)
        let savedTop = Self.cssColor(saved?["top"] as? String) ?? (savedDark ? .black : .white)
        let savedBottom = Self.cssColor(saved?["bottom"] as? String) ?? savedTop
        view.backgroundColor = savedBottom
        overrideUserInterfaceStyle = savedDark ? .dark : .light
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(AppScheme(root: webRoot.appendingPathComponent("renderer")), forURLScheme: "app")
        cfg.websiteDataStore = .default()
        let ucc = WKUserContentController()
        ucc.addUserScript(WKUserScript(source: Self.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.addScriptMessageHandler(self, contentWorld: .page, name: "cm")
        cfg.userContentController = ucc
        cfg.dataDetectorTypes = []
        cfg.allowsInlineMediaPlayback = true
        // Lets the page use the system's real glass (CSS -apple-visual-effect). Not public API, so it is asked for first;
        // without it the page simply has solid bars.
        if #available(iOS 26.0, *), cfg.preferences.responds(to: NSSelectorFromString("_setUseSystemAppearance:")) {
            cfg.preferences.setValue(true, forKey: "useSystemAppearance")
        }
        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        // The page scrolls inside its own box; the window itself stays put (no rubber-band of the whole app, no pinch zoom).
        web.scrollView.bounces = false
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        // When a text box gets focus iOS shifts the whole page to show it, sometimes sideways too, and does not always
        // shift it back: then buttons are not where they look. The page never moves sideways, and settles back to its
        // place when the keyboard closes.
        offsetWatch = web.scrollView.observe(\.contentOffset, options: [.new]) { sv, _ in
            if sv.contentOffset.x != 0 { sv.contentOffset.x = 0 }
        }
        NotificationCenter.default.addObserver(forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main) { [weak self] _ in
            guard let sv = self?.web.scrollView, sv.contentOffset != .zero else { return }
            sv.setContentOffset(.zero, animated: true)
        }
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
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        for strip in [topStrip, bottomStrip] {
            strip.translatesAutoresizingMaskIntoConstraints = false
            strip.backgroundColor = strip === topStrip ? savedTop : savedBottom
            view.addSubview(strip)
        }
        bottomStrip.isHidden = pad
        NSLayoutConstraint.activate([
            topStrip.topAnchor.constraint(equalTo: view.topAnchor),
            topStrip.bottomAnchor.constraint(equalTo: safe.topAnchor),
            topStrip.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            topStrip.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottomStrip.topAnchor.constraint(equalTo: safe.bottomAnchor),
            bottomStrip.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            bottomStrip.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bottomStrip.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            // iPad: the app uses the screen down to its edge, like the iPad's own apps (nothing important sits under the thin
            // home bar: the page keeps a margin there). iPhone: the home bar keeps its own strip.
            web.bottomAnchor.constraint(equalTo: pad ? view.bottomAnchor : safe.bottomAnchor),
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
              let body = message.body as? [String: Any] else { return replyHandler(nil, "forbidden") }
        if let look = body["look"] as? [String: Any] {
            let dim = look["dim"] as? Bool ?? false
            setLook(dark: look["dark"] as? Bool ?? false, dim: dim, top: Self.cssColor(look["top"] as? String), bottom: Self.cssColor(look["bottom"] as? String))
            // Not the dimmed colours: the app would open in them next time.
            if !dim { UserDefaults.standard.set(look, forKey: "look") }
            return replyHandler("ok", nil)
        }
        guard let channel = body["channel"] as? String, let engine
        else { return replyHandler(nil, "forbidden") }
        engine.invoke(channel: channel, payload: body["payload"] as? String ?? "") { json in replyHandler(json, nil) }
    }

    /// The iPhone strips outside the page (status bar / Dynamic Island, home bar, landscape sides) take the colour of the
    /// page's top and bottom edge; the status bar text follows light/dark.
    private let topStrip = UIView(), bottomStrip = UIView()

    private var dimmed = false

    private func setLook(dark: Bool, dim: Bool, top: UIColor?, bottom: UIColor?) {
        let fallback: UIColor = dark ? .black : .white
        let paint = { [self] in
            topStrip.backgroundColor = top ?? fallback
            bottomStrip.backgroundColor = bottom ?? top ?? fallback
            view.backgroundColor = bottom ?? top ?? fallback
            web.backgroundColor = view.backgroundColor
        }
        // A pop-up or side panel opens or closes: the strips dim and clear as smoothly as the page (same time as in App.tsx).
        if dim != dimmed { UIView.animate(withDuration: 0.26, delay: 0, options: [.curveEaseOut, .allowUserInteraction], animations: paint) } else { paint() }
        dimmed = dim
        overrideUserInterfaceStyle = dark ? .dark : .light
        view.window?.overrideUserInterfaceStyle = dark ? .dark : .light
    }

    /// "rgb(r, g, b)" / "rgba(r, g, b, a)" from getComputedStyle; the alpha is ignored (the strips are solid).
    static func cssColor(_ s: String?) -> UIColor? {
        guard let s, let open = s.firstIndex(of: "("), let close = s.lastIndex(of: ")") else { return nil }
        let n = s[s.index(after: open)..<close].split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard n.count >= 3 else { return nil }
        return UIColor(red: n[0] / 255, green: n[1] / 255, blue: n[2] / 255, alpha: 1)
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
