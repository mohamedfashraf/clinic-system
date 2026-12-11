import Foundation
import JavaScriptCore

/// fetch and WebSocket for the engine (the sync service), on URLSession.
final class NetNatives: NSObject, URLSessionWebSocketDelegate {
    private unowned let engine: Engine
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.default
        c.waitsForConnectivity = false
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.urlCache = nil
        c.httpCookieStorage = nil
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()
    private var sockets: [Int: URLSessionWebSocketTask] = [:]
    private let lock = NSLock()

    init(engine: Engine) {
        self.engine = engine
    }

    private func socket(_ id: Int) -> URLSessionWebSocketTask? {
        lock.lock()
        defer { lock.unlock() }
        return sockets[id]
    }

    private func socketId(_ task: URLSessionTask) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        return sockets.first { $0.value === task }?.key
    }

    func install(_ t: NativeTable) {
        t.add("fetch") { [unowned self] a in
            let id = a[0].int
            guard let url = URL(string: a[2].str) else { throw JSFail("ERR_INVALID_URL", "Invalid URL") }
            var req = URLRequest(url: url, timeoutInterval: max(1, a[5].num / 1000))
            req.httpMethod = a[1].str
            if let h = a[3].toDictionary() as? [String: Any] {
                for (k, v) in h { req.setValue("\(v)", forHTTPHeaderField: k) }
            }
            if a[4].isTypedArray { req.httpBody = try a[4].req() }
            let engine = self.engine
            session.dataTask(with: req) { data, resp, err in
                if let err = err as NSError? {
                    let code = err.code == NSURLErrorTimedOut ? "ETIMEDOUT" : err.code == NSURLErrorCannotConnectToHost ? "ECONNREFUSED" : "ENETUNREACH"
                    engine.finish(id, error: JSFail(code, err.localizedDescription))
                    return
                }
                let http = resp as? HTTPURLResponse
                var headers: [String: String] = [:]
                for (k, v) in http?.allHeaderFields ?? [:] { headers["\(k)".lowercased()] = "\(v)" }
                let body = data ?? Data()
                engine.finish(id) { c in
                    let o = JSValue(newObjectIn: c)!
                    o.setValue(http?.statusCode ?? 0, forProperty: "status")
                    o.setValue(headers, forProperty: "headers")
                    o.setValue(c.bytes(body), forProperty: "body")
                    return o
                }
            }.resume()
            return nil
        }

        t.add("wsOpen") { [unowned self] a in
            let id = a[0].int
            guard let url = URL(string: a[1].str) else {
                emit(id, "error")
                emit(id, "close")
                return nil
            }
            let task = session.webSocketTask(with: url)
            lock.lock()
            sockets[id] = task
            lock.unlock()
            task.resume()
            receive(id, task)
            return nil
        }

        t.add("wsSend") { [unowned self] a in
            let id = a[0].int
            socket(id)?.send(.string(a[1].str)) { [weak self] err in
                if err != nil { self?.closed(id) }
            }
            return nil
        }

        t.add("wsClose") { [unowned self] a in
            let id = a[0].int
            socket(id)?.cancel(with: .normalClosure, reason: nil)
            closed(id)
            return nil
        }
    }

    private func emit(_ id: Int, _ type: String, _ data: String? = nil) {
        engine.onQueue { [engine] in
            var args: [Any] = [id, type]
            if let d = data { args.append(d) }
            engine.hostObject.invokeMethod("ws", withArguments: args)
        }
    }

    private func receive(_ id: Int, _ task: URLSessionWebSocketTask) {
        task.receive { [weak self] r in
            guard let self, self.socket(id) === task else { return }
            switch r {
            case .success(let m):
                switch m {
                case .string(let s): self.emit(id, "message", s)
                case .data(let d): self.emit(id, "message", String(decoding: d, as: UTF8.self))
                @unknown default: break
                }
                self.receive(id, task)
            case .failure:
                self.emit(id, "error")
                self.closed(id)
            }
        }
    }

    private func closed(_ id: Int) {
        lock.lock()
        let had = sockets.removeValue(forKey: id) != nil
        lock.unlock()
        if had { emit(id, "close") }
    }

    func closeAll() {
        lock.lock()
        let all = sockets
        sockets.removeAll()
        lock.unlock()
        for t in all.values { t.cancel(with: .goingAway, reason: nil) }
    }

    // URLSessionWebSocketDelegate
    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        if let id = socketId(webSocketTask) { emit(id, "open") }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        if let id = socketId(webSocketTask) { closed(id) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let id = socketId(task) {
            if error != nil { emit(id, "error") }
            closed(id)
        }
    }
}
