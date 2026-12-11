import CNative
import Foundation
import JavaScriptCore

/**
 SQLite3 Multiple Ciphers for the engine's better-sqlite3 stand-in (ios/engine/shims/sqlite.ts).
 Rows go back as JSON text ("J" + json, or "B" + json when blobs are inside, marked "\u{0}b64:<base64>"): one JSON.parse
 in the engine is much faster than building every row object through the bridge.
 */
final class SQLiteNatives {
    private final class Stmt {
        let ptr: OpaquePointer
        let db: Int
        let reader: Bool
        var busy = false
        init(ptr: OpaquePointer, db: Int, reader: Bool) {
            self.ptr = ptr
            self.db = db
            self.reader = reader
        }
    }

    /// A function the engine added with db.function(); kept alive while the database is open.
    private final class Fn {
        let fn: JSValue
        let ctx: JSContext
        init(fn: JSValue, ctx: JSContext) {
            self.fn = fn
            self.ctx = ctx
        }
    }

    private unowned let engine: Engine
    private var dbs: [Int: OpaquePointer] = [:]
    private var stmts: [Int: Stmt] = [:]
    /// One prepared statement per (database, SQL text), reused like better-sqlite3's prepare() objects.
    private var cache: [String: Int] = [:]
    private var fns: [Int: [Fn]] = [:]
    private var nextId = 1

    init(engine: Engine) {
        self.engine = engine
    }

    // ---------- errors ----------

    private static let primary: [Int32: String] = [
        1: "ERROR", 2: "INTERNAL", 3: "PERM", 4: "ABORT", 5: "BUSY", 6: "LOCKED", 7: "NOMEM", 8: "READONLY", 9: "INTERRUPT",
        10: "IOERR", 11: "CORRUPT", 12: "NOTFOUND", 13: "FULL", 14: "CANTOPEN", 15: "PROTOCOL", 16: "EMPTY", 17: "SCHEMA",
        18: "TOOBIG", 19: "CONSTRAINT", 20: "MISMATCH", 21: "MISUSE", 22: "NOLFS", 23: "AUTH", 24: "FORMAT", 25: "RANGE",
        26: "NOTADB", 27: "NOTICE", 28: "WARNING",
    ]
    private static let constraint: [Int32: String] = [
        1: "CHECK", 2: "COMMITHOOK", 3: "FOREIGNKEY", 4: "FUNCTION", 5: "NOTNULL", 6: "PRIMARYKEY", 7: "TRIGGER", 8: "UNIQUE",
        9: "VTAB", 10: "ROWID", 11: "PINNED", 12: "DATATYPE",
    ]

    static func codeName(_ ext: Int32) -> String {
        let p = ext & 0xff
        var name = "SQLITE_" + (primary[p] ?? "ERROR")
        if p == 19, let c = constraint[ext >> 8] { name += "_" + c }
        return name
    }

    private func fail(_ db: OpaquePointer?, _ rc: Int32) -> JSFail {
        let msg = db.map { String(cString: sqlite3_errmsg($0)) } ?? String(cString: sqlite3_errstr(rc))
        let ext = db.map { sqlite3_extended_errcode($0) } ?? rc
        return JSFail(Self.codeName(ext), msg)
    }

    private func db(_ v: JSValue) throws -> OpaquePointer {
        guard let d = dbs[v.int] else { throw JSFail("SQLITE_MISUSE", "The database connection is not open") }
        return d
    }

    // ---------- install ----------

    func install(_ t: NativeTable) {
        t.add("dbOpen") { [unowned self] a in
            let file = a[0].str
            let readonly = a[1].bool, mustExist = a[2].bool
            var flags = readonly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE
            if !readonly && !mustExist { flags |= SQLITE_OPEN_CREATE }
            flags |= SQLITE_OPEN_NOMUTEX
            var h: OpaquePointer?
            let rc = sqlite3_open_v2(file.isEmpty ? ":memory:" : file, &h, flags, nil)
            if rc != SQLITE_OK {
                let f = fail(h, rc)
                sqlite3_close_v2(h)
                throw f
            }
            sqlite3_extended_result_codes(h, 1)
            sqlite3_busy_timeout(h, 5000)
            let id = nextId
            nextId += 1
            dbs[id] = h
            return id
        }

        t.add("dbClose") { [unowned self] a in
            closeDb(a[0].int)
            return nil
        }

        t.add("dbExec") { [unowned self] a in
            let h = try db(a[0])
            var err: UnsafeMutablePointer<CChar>?
            let rc = sqlite3_exec(h, a[1].str, nil, nil, &err)
            if let e = err { sqlite3_free(e) }
            if rc != SQLITE_OK { throw fail(h, rc) }
            return nil
        }

        t.add("dbPrepare") { [unowned self] a in
            let dbId = a[0].int
            let h = try db(a[0])
            let sql = a[1].str
            let key = "\(dbId)\u{0}\(sql)"
            if let id = cache[key], let s = stmts[id], !s.busy {
                return ["id": id, "reader": s.reader] as [String: Any]
            }
            var p: OpaquePointer?
            let rc = sqlite3_prepare_v3(h, sql, -1, UInt32(SQLITE_PREPARE_PERSISTENT), &p, nil)
            if rc != SQLITE_OK { throw fail(h, rc) }
            guard let ptr = p else { throw JSFail("SQLITE_MISUSE", "The supplied SQL string contains no statements") }
            let id = nextId
            nextId += 1
            let s = Stmt(ptr: ptr, db: dbId, reader: sqlite3_column_count(ptr) > 0)
            stmts[id] = s
            if cache[key] == nil { cache[key] = id }
            return ["id": id, "reader": s.reader] as [String: Any]
        }

        t.add("dbRun") { [unowned self] a in
            let s = try stmt(a[0])
            let h = dbs[s.db]!
            s.busy = true
            defer {
                sqlite3_reset(s.ptr)
                sqlite3_clear_bindings(s.ptr)
                s.busy = false
            }
            try bind(s, a[1])
            var rc = sqlite3_step(s.ptr)
            while rc == SQLITE_ROW { rc = sqlite3_step(s.ptr) }
            if rc != SQLITE_DONE { throw fail(h, rc) }
            return ["changes": Double(sqlite3_changes64(h)), "lastInsertRowid": Double(sqlite3_last_insert_rowid(h))] as [String: Any]
        }

        t.add("dbQuery") { [unowned self] a in
            let s = try stmt(a[0])
            let h = dbs[s.db]!
            let firstOnly = a[2].int == 1
            let shape = a[3].int
            s.busy = true
            defer {
                sqlite3_reset(s.ptr)
                sqlite3_clear_bindings(s.ptr)
                s.busy = false
            }
            try bind(s, a[1])
            let n = sqlite3_column_count(s.ptr)
            var names: [String] = []
            for i in 0..<n { names.append(Self.jsonString(String(cString: sqlite3_column_name(s.ptr, i)))) }
            var out = ""
            out.reserveCapacity(256)
            var blobs = false
            var rows = 0
            if !firstOnly { out += "[" }
            while true {
                let rc = sqlite3_step(s.ptr)
                if rc == SQLITE_DONE { break }
                if rc != SQLITE_ROW { throw fail(h, rc) }
                if rows > 0 { out += "," }
                rows += 1
                switch shape {
                case 2:
                    Self.appendValue(&out, s.ptr, 0, &blobs)
                case 1:
                    out += "["
                    for i in 0..<n {
                        if i > 0 { out += "," }
                        Self.appendValue(&out, s.ptr, i, &blobs)
                    }
                    out += "]"
                default:
                    out += "{"
                    for i in 0..<n {
                        if i > 0 { out += "," }
                        out += names[Int(i)]
                        out += ":"
                        Self.appendValue(&out, s.ptr, i, &blobs)
                    }
                    out += "}"
                }
                if firstOnly { break }
            }
            if firstOnly { if rows == 0 { out = "null" } } else { out += "]" }
            return (blobs ? "B" : "J") + out
        }

        t.add("dbFunction") { [unowned self] a in
            let dbId = a[0].int
            let h = try db(a[0])
            let f = Fn(fn: a[2], ctx: t.ctx)
            fns[dbId, default: []].append(f)
            var flags = SQLITE_UTF8
            if a[4].bool { flags |= SQLITE_DETERMINISTIC }
            let rc = sqlite3_create_function_v2(h, a[1].str, Int32(a[3].int), flags, Unmanaged.passUnretained(f).toOpaque(), { c, argc, argv in
                let f = Unmanaged<Fn>.fromOpaque(sqlite3_user_data(c)!).takeUnretainedValue()
                var args: [Any] = []
                for i in 0..<Int(argc) { args.append(SQLiteNatives.jsValue(argv![i]!, f.ctx)) }
                f.ctx.exception = nil
                let r = f.fn.call(withArguments: args)
                if let e = f.ctx.exception {
                    f.ctx.exception = nil
                    sqlite3_result_error(c, e.toString(), -1)
                    return
                }
                SQLiteNatives.result(c!, r)
            }, nil, nil, nil)
            if rc != SQLITE_OK { throw fail(h, rc) }
            return nil
        }

        t.add("dbAutocommit") { [unowned self] a in
            guard let h = dbs[a[0].int] else { return true }
            return sqlite3_get_autocommit(h) != 0
        }
    }

    private func stmt(_ v: JSValue) throws -> Stmt {
        guard let s = stmts[v.int], dbs[s.db] != nil else { throw JSFail("SQLITE_MISUSE", "The database connection is not open") }
        return s
    }

    private func closeDb(_ id: Int) {
        for (k, s) in stmts where s.db == id {
            sqlite3_finalize(s.ptr)
            stmts[k] = nil
        }
        cache = cache.filter { !$0.key.hasPrefix("\(id)\u{0}") }
        if let h = dbs.removeValue(forKey: id) { sqlite3_close_v2(h) }
        fns[id] = nil
    }

    func closeAll() {
        for id in Array(dbs.keys) { closeDb(id) }
    }

    // ---------- values ----------

    private func bind(_ s: Stmt, _ params: JSValue) throws {
        let p = s.ptr
        let count = sqlite3_bind_parameter_count(p)
        if count == 0 { return }
        let ctx = params.context!
        let isArray = params.isArray
        let length = isArray ? Int(params.forProperty("length").toInt32()) : 0
        for i in 1...count {
            let v: JSValue
            if isArray {
                if Int(i) > length { throw JSFail("SQLITE_RANGE", "Too few parameter values were provided") }
                v = params.atIndex(Int(i) - 1)
            } else {
                guard let raw = sqlite3_bind_parameter_name(p, i) else {
                    throw JSFail("SQLITE_RANGE", "Named and anonymous parameters can't be mixed here")
                }
                let name = String(String(cString: raw).dropFirst())
                guard params.hasProperty(name) else { throw JSFail("SQLITE_RANGE", "Missing named parameter \"\(name)\"") }
                v = params.forProperty(name)
            }
            let rc: Int32
            if v.isNull || v.isUndefined {
                rc = sqlite3_bind_null(p, i)
            } else if v.isNumber {
                // Like better-sqlite3 on Windows: every JavaScript number is a REAL (3 -> '3.0' in a TEXT column).
                rc = sqlite3_bind_double(p, i, v.toDouble())
            } else if v.isString {
                rc = sqlite3_bind_text(p, i, v.toString(), -1, cm_sqlite_transient())
            } else if v.isTypedArray {
                rc = v.withBytes { b in sqlite3_bind_blob(p, i, b.baseAddress ?? UnsafeRawPointer(bitPattern: 1), Int32(b.count), cm_sqlite_transient()) } ?? SQLITE_MISUSE
            } else if v.isBoolean {
                rc = sqlite3_bind_int64(p, i, v.toBool() ? 1 : 0)
            } else {
                throw JSFail("SQLITE_MISMATCH", "SQLite3 can only bind numbers, strings, bigints, buffers, and null")
            }
            if rc != SQLITE_OK { throw fail(sqlite3_db_handle(p), rc) }
            _ = ctx
        }
    }

    private static func appendValue(_ out: inout String, _ p: OpaquePointer, _ i: Int32, _ blobs: inout Bool) {
        switch sqlite3_column_type(p, i) {
        case SQLITE_INTEGER:
            out += String(sqlite3_column_int64(p, i))
        case SQLITE_FLOAT:
            let d = sqlite3_column_double(p, i)
            out += d.isFinite ? "\(d)" : "null"
        case SQLITE_TEXT:
            let n = Int(sqlite3_column_bytes(p, i))
            let t = sqlite3_column_text(p, i)
            let s = t.map { String(decoding: UnsafeBufferPointer(start: $0, count: n), as: UTF8.self) } ?? ""
            out += jsonString(s)
        case SQLITE_BLOB:
            blobs = true
            let n = Int(sqlite3_column_bytes(p, i))
            let d = n > 0 ? Data(bytes: sqlite3_column_blob(p, i), count: n) : Data()
            out += "\"\\u0000b64:" + d.base64EncodedString() + "\""
        default:
            out += "null"
        }
    }

    static func jsonString(_ s: String) -> String {
        var o = "\""
        o.reserveCapacity(s.utf8.count + 2)
        for u in s.unicodeScalars {
            switch u {
            case "\"": o += "\\\""
            case "\\": o += "\\\\"
            case "\n": o += "\\n"
            case "\r": o += "\\r"
            case "\t": o += "\\t"
            case "\u{2028}": o += "\\u2028"
            case "\u{2029}": o += "\\u2029"
            default:
                if u.value < 0x20 { o += String(format: "\\u%04x", u.value) } else { o.unicodeScalars.append(u) }
            }
        }
        o += "\""
        return o
    }

    private static func jsValue(_ v: OpaquePointer, _ ctx: JSContext) -> Any {
        switch sqlite3_value_type(v) {
        case SQLITE_INTEGER: return Double(sqlite3_value_int64(v))
        case SQLITE_FLOAT: return sqlite3_value_double(v)
        case SQLITE_TEXT:
            let n = Int(sqlite3_value_bytes(v))
            return sqlite3_value_text(v).map { String(decoding: UnsafeBufferPointer(start: $0, count: n), as: UTF8.self) } ?? ""
        case SQLITE_BLOB:
            let n = Int(sqlite3_value_bytes(v))
            return ctx.bytes(sqlite3_value_blob(v), n)
        default: return NSNull()
        }
    }

    private static func result(_ c: OpaquePointer, _ r: JSValue?) {
        guard let r, !r.isNull, !r.isUndefined else { return sqlite3_result_null(c) }
        if r.isNumber {
            sqlite3_result_double(c, r.toDouble()) // as better-sqlite3 does
        } else if r.isBoolean {
            sqlite3_result_int64(c, r.toBool() ? 1 : 0)
        } else if r.isString {
            sqlite3_result_text(c, r.toString(), -1, cm_sqlite_transient())
        } else if r.isTypedArray {
            r.withBytes { b in sqlite3_result_blob(c, b.baseAddress ?? UnsafeRawPointer(bitPattern: 1), Int32(b.count), cm_sqlite_transient()) }
        } else {
            sqlite3_result_text(c, r.toString(), -1, cm_sqlite_transient())
        }
    }
}
