import Foundation
import JavaScriptCore

/// Node's synchronous fs calls, with POSIX underneath so error codes match Node's.
enum FileNatives {
    static func install(_ t: NativeTable) {
        let ctx = t.ctx

        t.add("exists") { a in access(a[0].str, F_OK) == 0 }

        t.add("read") { a in
            let path = a[0].str
            let fd = open(path, O_RDONLY)
            if fd < 0 { throw errnoFail("open", path) }
            defer { close(fd) }
            var st = stat()
            if fstat(fd, &st) != 0 { throw errnoFail("fstat", path) }
            if (st.st_mode & S_IFMT) == S_IFDIR { throw errnoFail("read", path, EISDIR) }
            var out = Data(count: Int(st.st_size))
            var got = 0
            try out.withUnsafeMutableBytes { (b: UnsafeMutableRawBufferPointer) in
                while got < b.count {
                    let n = Darwin.read(fd, b.baseAddress! + got, b.count - got)
                    if n < 0 { if errno == EINTR { continue }; throw errnoFail("read", path) }
                    if n == 0 { break }
                    got += n
                }
            }
            if got < out.count { out.count = got }
            return ctx.bytes(out)
        }

        t.add("write") { a in
            let path = a[0].str
            let append = a[2].bool
            let fd = open(path, O_WRONLY | O_CREAT | (append ? O_APPEND : O_TRUNC), 0o644)
            if fd < 0 { throw errnoFail("open", path) }
            defer { close(fd) }
            try a[1].withBytes { b in try writeAll(fd, b, path) }
            return nil
        }

        t.add("mkdir") { a in
            let path = a[0].str
            if a[1].bool {
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: path, isDirectory: &isDir) {
                    if isDir.boolValue { return nil }
                    throw errnoFail("mkdir", path, EEXIST)
                }
                do {
                    try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
                } catch {
                    throw errnoFail("mkdir", path, ENOTDIR)
                }
            } else if mkdir(path, 0o755) != 0 {
                throw errnoFail("mkdir", path)
            }
            return nil
        }

        t.add("readdir") { a in
            let path = a[0].str
            guard let d = opendir(path) else { throw errnoFail("scandir", path) }
            defer { closedir(d) }
            var names: [String] = []
            while let e = readdir(d) {
                let name = withUnsafePointer(to: e.pointee.d_name) { p in
                    p.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { String(cString: $0) }
                }
                if name != "." && name != ".." { names.append(name) }
            }
            return names.sorted()
        }

        t.add("stat") { a in
            let path = a[0].str
            var st = stat()
            if stat(path, &st) != 0 { throw errnoFail("stat", path) }
            let ms = { (t: timespec) -> Double in Double(t.tv_sec) * 1000 + Double(t.tv_nsec) / 1_000_000 }
            let kind = st.st_mode & S_IFMT
            return ["size": Double(st.st_size), "mtimeMs": ms(st.st_mtimespec), "birthtimeMs": ms(st.st_birthtimespec),
                    "dir": kind == S_IFDIR, "file": kind == S_IFREG] as [String: Any]
        }

        t.add("unlink") { a in
            let path = a[0].str
            if unlink(path) != 0 { throw errnoFail("unlink", path) }
            return nil
        }

        t.add("rename") { a in
            let from = a[0].str, to = a[1].str
            if rename(from, to) != 0 { throw errnoFail("rename", from) }
            return nil
        }

        t.add("copy") { a in
            let from = a[0].str, to = a[1].str
            // Node's copyFileSync replaces the target.
            if copyfile(from, to, nil, copyfile_flags_t(COPYFILE_DATA | COPYFILE_UNLINK)) != 0 { throw errnoFail("copyfile", from) }
            return nil
        }

        t.add("rm") { a in
            let path = a[0].str, recursive = a[1].bool, force = a[2].bool
            var st = stat()
            if lstat(path, &st) != 0 {
                if errno == ENOENT && force { return nil }
                throw errnoFail("rm", path)
            }
            if (st.st_mode & S_IFMT) == S_IFDIR {
                if !recursive { throw JSFail("ERR_FS_EISDIR", "Path is a directory: rm returned EISDIR (is a directory) \(path)") }
                do { try FileManager.default.removeItem(atPath: path) } catch { throw errnoFail("rm", path, EACCES) }
            } else if unlink(path) != 0 {
                throw errnoFail("rm", path)
            }
            return nil
        }

        t.add("open") { a in
            let path = a[0].str
            let flags: Int32
            switch a[1].str {
            case "r": flags = O_RDONLY
            case "r+": flags = O_RDWR
            case "w": flags = O_WRONLY | O_CREAT | O_TRUNC
            case "wx", "xw": flags = O_WRONLY | O_CREAT | O_EXCL
            case "w+": flags = O_RDWR | O_CREAT | O_TRUNC
            case "a": flags = O_WRONLY | O_CREAT | O_APPEND
            case "a+": flags = O_RDWR | O_CREAT | O_APPEND
            default: throw JSFail("ERR_INVALID_ARG_VALUE", "Unsupported open flags: \(a[1].str)")
            }
            let fd = open(path, flags, 0o644)
            if fd < 0 { throw errnoFail("open", path) }
            return Int(fd)
        }

        t.add("readFd") { a in
            let fd = Int32(a[0].int), len = max(0, a[1].int), pos = a[2].int
            var out = Data(count: len)
            let n: Int = out.withUnsafeMutableBytes { b in
                pos < 0 ? Darwin.read(fd, b.baseAddress, len) : pread(fd, b.baseAddress, len, off_t(pos))
            }
            if n < 0 { throw errnoFail("read", "fd \(fd)") }
            out.count = n
            return ctx.bytes(out)
        }

        t.add("writeFd") { a in
            let fd = Int32(a[0].int), pos = a[2].int
            let n: Int = try a[1].withBytes { b -> Int in
                if pos < 0 {
                    try writeAll(fd, b, "fd \(fd)")
                    return b.count
                }
                var done = 0
                while done < b.count {
                    let w = pwrite(fd, b.baseAddress! + done, b.count - done, off_t(pos + done))
                    if w < 0 { if errno == EINTR { continue }; throw errnoFail("write", "fd \(fd)") }
                    done += w
                }
                return done
            } ?? 0
            return n
        }

        t.add("closeFd") { a in
            if close(Int32(a[0].int)) != 0 { throw errnoFail("close", "fd") }
            return nil
        }

        t.add("fsyncFd") { a in
            if fsync(Int32(a[0].int)) != 0 { throw errnoFail("fsync", "fd") }
            return nil
        }
    }

    static func writeAll(_ fd: Int32, _ b: UnsafeRawBufferPointer, _ path: String) throws {
        var done = 0
        while done < b.count {
            let n = Darwin.write(fd, b.baseAddress! + done, b.count - done)
            if n < 0 { if errno == EINTR { continue }; throw errnoFail("write", path) }
            done += n
        }
    }
}
