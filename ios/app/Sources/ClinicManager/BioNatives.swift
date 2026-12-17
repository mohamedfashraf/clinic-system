import Foundation
import LocalAuthentication
import Security

/// Login with Face ID, Touch ID or the passcode: one text (the password) per name in the Keychain, on this device only.
/// iOS itself refuses to hand it out until the person has confirmed; the app cannot skip that question.
enum BioNatives {
    private static let service = "clinic-manager-login"

    static func install(_ t: NativeTable, engine: Engine) {
        t.add("bioKind") { _ in kind() }
        t.add("bioSave") { [unowned engine] a in
            let name = a[0].str, secret = a[1].str, reason = a[2].str, id = a[3].int
            let ctx = LAContext()
            ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, err in
                guard ok else { return engine.finish(id, error: fail(err)) }
                let status = save(name, secret, ctx)
                if status == errSecSuccess {
                    engine.finish(id) { _ in true }
                } else {
                    engine.finish(id, error: JSFail("BIO_FAIL", "Keychain \(status)"))
                }
            }
            return nil
        }
        t.add("bioLoad") { [unowned engine] a in
            let name = a[0].str, reason = a[1].str, id = a[2].int
            // Waits for the person's answer, so never on the engine's own queue.
            DispatchQueue.global(qos: .userInitiated).async {
                let ctx = LAContext()
                ctx.localizedReason = reason
                var q = query(name)
                q[kSecReturnData as String] = true
                q[kSecUseAuthenticationContext as String] = ctx
                var out: CFTypeRef?
                let status = SecItemCopyMatching(q as CFDictionary, &out)
                if status == errSecSuccess, let d = out as? Data, let s = String(data: d, encoding: .utf8) {
                    engine.finish(id) { _ in s }
                } else if status == errSecUserCanceled {
                    engine.finish(id, error: JSFail("BIO_CANCEL", "Cancelled"))
                } else if status == errSecItemNotFound {
                    engine.finish(id, error: JSFail("BIO_LOST", "Not in the Keychain"))
                } else {
                    engine.finish(id, error: JSFail("BIO_FAIL", "Keychain \(status)"))
                }
            }
            return nil
        }
        t.add("bioDelete") { a in
            SecItemDelete(query(a[0].str) as CFDictionary)
            return nil
        }
    }

    private static func kind() -> String {
        let ctx = LAContext()
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return "" }
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return "code" }
        return ctx.biometryType == .touchID ? "touch" : "face"
    }

    private static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
    }

    private static func save(_ name: String, _ secret: String, _ ctx: LAContext) -> OSStatus {
        // Gone when the passcode is removed; never in a backup or on another device.
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil)
        else { return errSecParam }
        SecItemDelete(query(name) as CFDictionary)
        var q = query(name)
        q[kSecValueData as String] = Data(secret.utf8)
        q[kSecAttrAccessControl as String] = access
        q[kSecUseAuthenticationContext as String] = ctx
        return SecItemAdd(q as CFDictionary, nil)
    }

    private static func fail(_ e: Error?) -> JSFail {
        switch (e as? LAError)?.code {
        case .userCancel, .appCancel, .systemCancel, .userFallback: return JSFail("BIO_CANCEL", "Cancelled")
        default: return JSFail("BIO_FAIL", e?.localizedDescription ?? "Not confirmed")
        }
    }
}
