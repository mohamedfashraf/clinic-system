import Foundation
import JavaScriptCore

/// An error the engine sees as a JavaScript Error with a Node-like `code` (ENOENT, SQLITE_CONSTRAINT_UNIQUE, ...).
struct JSFail: Error {
    let code: String
    let message: String
    init(_ code: String, _ message: String? = nil) {
        self.code = code
        self.message = message ?? code
    }
}

/// POSIX errno as Node names it.
func errnoFail(_ op: String, _ path: String, _ e: Int32 = errno) -> JSFail {
    let names: [Int32: String] = [
        ENOENT: "ENOENT", EEXIST: "EEXIST", ENOTDIR: "ENOTDIR", EISDIR: "EISDIR", ENOTEMPTY: "ENOTEMPTY", EACCES: "EACCES",
        EPERM: "EPERM", ENOSPC: "ENOSPC", EBADF: "EBADF", EBUSY: "EBUSY", EINVAL: "EINVAL", EIO: "EIO", EMFILE: "EMFILE", EROFS: "EROFS",
        EXDEV: "EXDEV", ENAMETOOLONG: "ENAMETOOLONG",
    ]
    let code = names[e] ?? "EIO"
    return JSFail(code, "\(code): \(String(cString: strerror(e))), \(op) '\(path)'")
}

extension JSContext {
    var ref: JSGlobalContextRef { jsGlobalContextRef }

    /// A new Uint8Array holding a copy of `data`.
    func bytes(_ data: Data) -> JSValue {
        var exc: JSValueRef?
        let obj = JSObjectMakeTypedArray(ref, kJSTypedArrayTypeUint8Array, data.count, &exc)!
        if data.count > 0, let ptr = JSObjectGetTypedArrayBytesPtr(ref, obj, &exc) {
            data.copyBytes(to: ptr.assumingMemoryBound(to: UInt8.self), count: data.count)
        }
        return JSValue(jsValueRef: obj, in: self)
    }

    func bytes(_ ptr: UnsafeRawPointer?, _ count: Int) -> JSValue {
        var exc: JSValueRef?
        let obj = JSObjectMakeTypedArray(ref, kJSTypedArrayTypeUint8Array, count, &exc)!
        if count > 0, let src = ptr, let dst = JSObjectGetTypedArrayBytesPtr(ref, obj, &exc) {
            dst.copyMemory(from: src, byteCount: count)
        }
        return JSValue(jsValueRef: obj, in: self)
    }

    func fail(_ f: JSFail) {
        let e = JSValue(newErrorFromMessage: f.message, in: self)!
        e.setValue(f.code, forProperty: "code")
        exception = e
    }
}

extension JSValue {
    var isTypedArray: Bool {
        JSValueGetTypedArrayType(context.ref, jsValueRef, nil) != kJSTypedArrayTypeNone
    }

    /// The bytes of a Uint8Array / Buffer (a copy), or nil when this is not a typed array.
    var data: Data? {
        let ctx = context.ref
        guard JSValueGetTypedArrayType(ctx, jsValueRef, nil) != kJSTypedArrayTypeNone,
              let obj = JSValueToObject(ctx, jsValueRef, nil) else { return nil }
        let n = JSObjectGetTypedArrayByteLength(ctx, obj, nil)
        guard n > 0, let base = JSObjectGetTypedArrayBytesPtr(ctx, obj, nil) else { return Data() }
        // JSObjectGetTypedArrayBytesPtr points at the start of the whole ArrayBuffer, not at this view: a Buffer slice
        // (subarray) starts byteOffset further in.
        return Data(bytes: base + JSObjectGetTypedArrayByteOffset(ctx, obj, nil), count: n)
    }

    /// Run `body` on the bytes without copying them (valid only inside `body`).
    func withBytes<T>(_ body: (UnsafeRawBufferPointer) throws -> T) rethrows -> T? {
        let ctx = context.ref
        guard JSValueGetTypedArrayType(ctx, jsValueRef, nil) != kJSTypedArrayTypeNone,
              let obj = JSValueToObject(ctx, jsValueRef, nil) else { return nil }
        let n = JSObjectGetTypedArrayByteLength(ctx, obj, nil)
        let base = n > 0 ? JSObjectGetTypedArrayBytesPtr(ctx, obj, nil) : nil
        let p = base.map { UnsafeRawPointer($0) + JSObjectGetTypedArrayByteOffset(ctx, obj, nil) } // see `data`
        return try body(UnsafeRawBufferPointer(start: p, count: n))
    }

    func req() throws -> Data {
        guard let d = data else { throw JSFail("ERR_INVALID_ARG_TYPE", "Expected bytes") }
        return d
    }

    var str: String { isUndefined || isNull ? "" : toString() }
    var num: Double { toDouble() }
    var int: Int { Int(toDouble()) }
    var bool: Bool { toBool() }
}

/// Registers native functions on an object. Each function gets its arguments as [JSValue]; a thrown JSFail becomes a
/// JavaScript exception with that code.
final class NativeTable {
    let ctx: JSContext
    let obj: JSValue

    init(_ ctx: JSContext) {
        self.ctx = ctx
        obj = JSValue(newObjectIn: ctx)
    }

    func add(_ name: String, _ fn: @escaping ([JSValue]) throws -> Any?) {
        let ctx = self.ctx
        let block: @convention(block) () -> JSValue = {
            let args = (JSContext.currentArguments() as? [JSValue]) ?? []
            do {
                let r = try fn(args)
                switch r {
                case nil: return JSValue(undefinedIn: ctx)
                case let v as JSValue: return v
                case let b as Bool: return JSValue(bool: b, in: ctx)
                case let d as Data: return ctx.bytes(d)
                default: return JSValue(object: r, in: ctx)
                }
            } catch let f as JSFail {
                ctx.fail(f)
            } catch {
                ctx.fail(JSFail("EIO", "\(error)"))
            }
            return JSValue(undefinedIn: ctx)
        }
        obj.setValue(block, forProperty: name)
    }
}
