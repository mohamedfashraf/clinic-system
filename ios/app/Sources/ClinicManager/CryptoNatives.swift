import CNative
import CryptoKit
import Foundation
import JavaScriptCore
import Security

/// The engine's cryptography, on CryptoKit, Security and CNative (scrypt, gzip). Same formats as Node on Windows.
enum CryptoNatives {
    static func install(_ t: NativeTable, engine: Engine) {
        let ctx = t.ctx

        t.add("randomBytes") { a in
            let n = max(0, a[0].int)
            var d = Data(count: n)
            if n > 0 {
                let rc = d.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, n, $0.baseAddress!) }
                if rc != errSecSuccess { throw JSFail("ERR_CRYPTO", "No random bytes") }
            }
            return ctx.bytes(d)
        }

        t.add("sha256") { a in ctx.bytes(Data(SHA256.hash(data: try a[0].req()))) }

        t.add("gcmSeal") { a in
            let key = SymmetricKey(data: try a[0].req())
            let nonce = try AES.GCM.Nonce(data: try a[1].req())
            let plain = try a[2].req()
            let box = a[3].isTypedArray
                ? try AES.GCM.seal(plain, using: key, nonce: nonce, authenticating: try a[3].req())
                : try AES.GCM.seal(plain, using: key, nonce: nonce)
            return ctx.bytes(box.ciphertext + box.tag)
        }

        t.add("gcmOpen") { a in
            do {
                let key = SymmetricKey(data: try a[0].req())
                let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: try a[1].req()), ciphertext: try a[2].req(), tag: try a[3].req())
                let plain = a[4].isTypedArray
                    ? try AES.GCM.open(box, using: key, authenticating: try a[4].req())
                    : try AES.GCM.open(box, using: key)
                return ctx.bytes(plain)
            } catch {
                throw JSFail("ERR_CRYPTO", "Unsupported state or unable to authenticate data")
            }
        }

        t.add("scrypt") { a in
            let pw = try a[0].req(), salt = try a[1].req()
            let n = UInt64(a[2].num), r = UInt32(a[3].num), p = UInt32(a[4].num), len = a[5].int, id = a[6].int
            DispatchQueue.global(qos: .userInitiated).async {
                var out = Data(count: len)
                let rc = out.withUnsafeMutableBytes { o in
                    pw.withUnsafeBytes { pwb in
                        salt.withUnsafeBytes { sb in
                            cm_scrypt(pwb.bindMemory(to: UInt8.self).baseAddress, pw.count, sb.bindMemory(to: UInt8.self).baseAddress, salt.count,
                                      n, r, p, o.bindMemory(to: UInt8.self).baseAddress, len)
                        }
                    }
                }
                if rc != 0 { engine.finish(id, error: JSFail("ERR_CRYPTO_INVALID_SCRYPT_PARAMS", "Invalid scrypt params")) }
                else { engine.finish(id) { c in c.bytes(out) } }
            }
            return nil
        }

        t.add("hkdf") { a in
            let k = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: try a[0].req()), salt: try a[1].req(), info: try a[2].req(),
                                           outputByteCount: a[3].int)
            return ctx.bytes(k.withUnsafeBytes { Data($0) })
        }

        t.add("edPublic") { a in
            ctx.bytes(try Curve25519.Signing.PrivateKey(rawRepresentation: try a[0].req()).publicKey.rawRepresentation)
        }
        t.add("edSign") { a in
            ctx.bytes(try Curve25519.Signing.PrivateKey(rawRepresentation: try a[0].req()).signature(for: try a[1].req()))
        }
        t.add("edVerify") { a in
            guard let pub = try? Curve25519.Signing.PublicKey(rawRepresentation: try a[0].req()) else { return false }
            return pub.isValidSignature(try a[2].req(), for: try a[1].req())
        }
        t.add("xPublic") { a in
            ctx.bytes(try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: try a[0].req()).publicKey.rawRepresentation)
        }
        t.add("xShared") { a in
            let priv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: try a[0].req())
            let pub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: try a[1].req())
            let s = try priv.sharedSecretFromKeyAgreement(with: pub)
            return ctx.bytes(s.withUnsafeBytes { Data($0) })
        }

        t.add("rsaOaepSha256") { a in
            let pkcs1 = try rsaPublicKeyFromSpki(try a[0].req())
            let attrs: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeRSA, kSecAttrKeyClass as String: kSecAttrKeyClassPublic]
            var err: Unmanaged<CFError>?
            guard let key = SecKeyCreateWithData(pkcs1 as CFData, attrs as CFDictionary, &err) else {
                throw JSFail("ERR_CRYPTO", "Bad RSA key")
            }
            guard let out = SecKeyCreateEncryptedData(key, .rsaEncryptionOAEPSHA256, try a[1].req() as CFData, &err) else {
                throw JSFail("ERR_CRYPTO", "RSA encryption failed")
            }
            return ctx.bytes(out as Data)
        }

        t.add("gzip") { a in
            let input = try a[0].req()
            var out: UnsafeMutablePointer<UInt8>?
            var n = 0
            let rc = input.withUnsafeBytes { cm_gzip($0.bindMemory(to: UInt8.self).baseAddress, input.count, &out, &n) }
            if rc != 0 { throw JSFail("Z_DATA_ERROR", "gzip failed") }
            defer { cm_free(out) }
            return ctx.bytes(out, n)
        }

        t.add("gunzip") { a in
            let input = try a[0].req()
            let max = Int(min(a[1].num, Double(Int32.max)))
            var out: UnsafeMutablePointer<UInt8>?
            var n = 0
            let rc = input.withUnsafeBytes { cm_gunzip($0.bindMemory(to: UInt8.self).baseAddress, input.count, max, &out, &n) }
            if rc == -2 { throw JSFail("ERR_BUFFER_TOO_LARGE", "Cannot create a Buffer larger than \(max) bytes") }
            if rc != 0 { throw JSFail("Z_DATA_ERROR", "incorrect header check") }
            defer { cm_free(out) }
            return ctx.bytes(out, n)
        }
    }

    /// SubjectPublicKeyInfo DER -> the PKCS#1 RSAPublicKey inside its BIT STRING (what SecKeyCreateWithData wants).
    static func rsaPublicKeyFromSpki(_ der: Data) throws -> Data {
        let b = [UInt8](der)
        var i = 0
        func len() throws -> Int {
            guard i < b.count else { throw JSFail("ERR_CRYPTO", "Bad key") }
            let first = Int(b[i]); i += 1
            if first < 0x80 { return first }
            let n = first & 0x7f
            var v = 0
            for _ in 0..<n {
                guard i < b.count else { throw JSFail("ERR_CRYPTO", "Bad key") }
                v = (v << 8) | Int(b[i]); i += 1
            }
            return v
        }
        func expect(_ tag: UInt8) throws -> Int {
            guard i < b.count, b[i] == tag else { throw JSFail("ERR_CRYPTO", "Bad key") }
            i += 1
            return try len()
        }
        _ = try expect(0x30) // SubjectPublicKeyInfo
        let algLen = try expect(0x30) // AlgorithmIdentifier
        i += algLen
        let bitLen = try expect(0x03) // BIT STRING
        guard i < b.count, b[i] == 0 else { throw JSFail("ERR_CRYPTO", "Bad key") }
        i += 1
        guard i + bitLen - 1 <= b.count else { throw JSFail("ERR_CRYPTO", "Bad key") }
        return Data(b[i..<(i + bitLen - 1)])
    }
}
