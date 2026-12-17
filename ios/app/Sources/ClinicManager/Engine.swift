import Foundation
import JavaScriptCore
import UIKit

/// Where the engine keeps its files.
struct AppPaths {
    let userData: URL
    let documents: URL
    let tmp: URL
    let home: URL
    let app: URL
    let exports: URL

    static func make(web: URL) -> AppPaths {
        let fm = FileManager.default
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Clinic Manager")
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let tmp = URL(fileURLWithPath: NSTemporaryDirectory())
        let p = AppPaths(userData: support, documents: docs, tmp: tmp, home: URL(fileURLWithPath: NSHomeDirectory()),
                         app: web.appendingPathComponent("engine"), exports: tmp.appendingPathComponent("exports"))
        for d in [p.userData, p.documents, p.tmp, p.exports] { try? fm.createDirectory(at: d, withIntermediateDirectories: true) }
        // Patient data never goes to iCloud backups of the device (it is encrypted, but stays in the clinic's hands).
        var u = p.userData
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = true
        try? u.setResourceValues(rv)
        return p
    }
}

/// What the engine asks of the screen (pickers, share sheet, printing...). Called on the main queue.
protocol EngineHost: AnyObject {
    func engineEmit(event: String, json: String)
    func engineReload()
    var presenter: UIViewController? { get }
}

/**
 The Windows app's main process (windows/src/main, bundled with iOS stand-ins into Web/engine/engine.js), running in
 JavaScriptCore on its own serial queue. Every native function runs on that queue.
 */
final class Engine {
    let queue = DispatchQueue(label: "clinic.engine", qos: .userInitiated)
    private(set) var ctx: JSContext!
    private var host: JSValue!
    private var cm: JSValue!
    let paths: AppPaths
    weak var screen: EngineHost?
    private var timers: [Int: DispatchWorkItem] = [:]
    private var replies: [Int: (String) -> Void] = [:]
    private var nextReply = 1
    var sqlite: SQLiteNatives!
    var net: NetNatives!
    var ui: UINatives!

    /// Read on the main queue at start: the engine queue never waits for the main one.
    private let deviceInfo: [String: Any] = [
        "name": UIDevice.current.name, "model": UIDevice.current.model, "system": "iOS " + UIDevice.current.systemVersion,
        "memory": Double(ProcessInfo.processInfo.physicalMemory), "cpus": ProcessInfo.processInfo.activeProcessorCount,
    ]

    init(web: URL, screen: EngineHost) {
        paths = AppPaths.make(web: web)
        self.screen = screen
        let source = (try? String(contentsOf: web.appendingPathComponent("engine/engine.js"), encoding: .utf8)) ?? ""
        queue.async { self.boot(source) }
    }

    private func boot(_ source: String) {
        let vm = JSVirtualMachine()!
        let ctx = JSContext(virtualMachine: vm)!
        ctx.name = "Clinic Manager engine"
        ctx.exceptionHandler = { c, e in
            c?.exception = e
            NSLog("[engine exception] %@ %@", e?.toString() ?? "", e?.forProperty("stack")?.toString() ?? "")
        }
        self.ctx = ctx
        let t = NativeTable(ctx)
        installBasics(t)
        FileNatives.install(t)
        CryptoNatives.install(t, engine: self)
        sqlite = SQLiteNatives(engine: self)
        sqlite.install(t)
        net = NetNatives(engine: self)
        net.install(t)
        ui = UINatives(engine: self)
        ui.install(t)
        BioNatives.install(t, engine: self)
        ctx.setObject(t.obj, forKeyedSubscript: "__native" as NSString)

        ctx.evaluateScript(source, withSourceURL: URL(string: "app://local/engine.js"))
        if let e = ctx.exception {
            NSLog("[engine] failed to load: %@", e.toString())
            ctx.exception = nil
        }
        host = ctx.objectForKeyedSubscript("__cmHost")
        cm = ctx.objectForKeyedSubscript("__cm")
        cm.invokeMethod("start", withArguments: [])
    }

    private func installBasics(_ t: NativeTable) {
        t.add("log") { a in
            NSLog("[engine %@] %@", a[0].str, a[1].str)
            return nil
        }
        t.add("paths") { [paths] _ in
            ["userData": paths.userData.path, "documents": paths.documents.path, "tmp": paths.tmp.path,
             "home": paths.home.path, "app": paths.app.path, "exports": paths.exports.path]
        }
        t.add("device") { [deviceInfo] _ in
            deviceInfo.merging(["uptime": ProcessInfo.processInfo.systemUptime]) { a, _ in a }
        }
        t.add("setTimer") { [unowned self] a in
            let id = a[0].int
            let ms = max(0, a[1].num)
            timers[id]?.cancel()
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.timers[id] = nil
                self.host.invokeMethod("fire", withArguments: [id])
            }
            timers[id] = item
            queue.asyncAfter(deadline: .now() + .milliseconds(Int(ms)), execute: item)
            return nil
        }
        t.add("clearTimer") { [unowned self] a in
            let id = a[0].int
            timers[id]?.cancel()
            timers[id] = nil
            return nil
        }
        t.add("emit") { [weak self] a in
            let event = a[0].str, json = a[1].str
            DispatchQueue.main.async { self?.screen?.engineEmit(event: event, json: json) }
            return nil
        }
        t.add("reply") { [unowned self] a in
            let id = a[0].int
            if let r = replies.removeValue(forKey: id) { r(a[1].str) }
            return nil
        }
        t.add("reload") { [weak self] _ in
            DispatchQueue.main.async { self?.screen?.engineReload() }
            return nil
        }
    }

    // ---------- called from other threads ----------

    /// window.api.invoke from the screens. `done` gets the JSON answer on the main queue.
    func invoke(channel: String, payload: String, done: @escaping (String) -> Void) {
        queue.async {
            let id = self.nextReply
            self.nextReply += 1
            self.replies[id] = { json in DispatchQueue.main.async { done(json) } }
            self.cm.invokeMethod("invokeCb", withArguments: [channel, payload, id])
        }
    }

    /// Answer a native call that finished later (on any thread). `make` builds the value on the engine queue.
    func finish(_ id: Int, error: JSFail? = nil, _ make: @escaping (JSContext) -> Any? = { _ in nil }) {
        queue.async {
            if let e = error {
                self.host.invokeMethod("done", withArguments: [id, "\(e.code)|\(e.message)", NSNull()])
            } else {
                let v = make(self.ctx)
                self.host.invokeMethod("done", withArguments: [id, NSNull(), v ?? NSNull()])
            }
        }
    }

    func onQueue(_ fn: @escaping () -> Void) {
        queue.async(execute: fn)
    }

    var hostObject: JSValue { host }

    /// Stop everything this engine started (before a reload).
    func shutdown() {
        queue.sync {
            for t in timers.values { t.cancel() }
            timers.removeAll()
            net?.closeAll()
            sqlite?.closeAll()
        }
    }
}
