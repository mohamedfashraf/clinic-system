import Foundation
import JavaScriptCore
import PhotosUI
import QuickLook
import UIKit
import UniformTypeIdentifiers
import WebKit

/// What the engine asks of the screen: pick files or photos, share, preview, open links, clipboard, PDF and printing.
final class UINatives: NSObject {
    private unowned let engine: Engine
    private var pending: [ObjectIdentifier: AnyObject] = [:]

    init(engine: Engine) {
        self.engine = engine
    }

    private var presenter: UIViewController? {
        var top = engine.screen?.presenter
        while let p = top?.presentedViewController, !p.isBeingDismissed { top = p }
        return top
    }

    func install(_ t: NativeTable) {
        t.add("pickFiles") { [unowned self] a in
            let id = a[1].int
            let opts = (try? JSONSerialization.jsonObject(with: Data(a[0].str.utf8))) as? [String: Any] ?? [:]
            DispatchQueue.main.async { self.pick(id, opts) }
            return nil
        }
        t.add("shareFile") { [unowned self] a in
            let url = URL(fileURLWithPath: a[0].str)
            DispatchQueue.main.async { self.share(url) }
            return nil
        }
        t.add("previewFile") { [unowned self] a in
            let id = a[1].int
            let url = URL(fileURLWithPath: a[0].str)
            DispatchQueue.main.async {
                guard FileManager.default.fileExists(atPath: url.path) else {
                    return self.engine.finish(id, error: JSFail("ENOENT", "File not found"))
                }
                self.preview(url)
                self.engine.finish(id) { _ in true }
            }
            return nil
        }
        t.add("openURL") { [unowned self] a in
            let id = a[1].int
            let s = a[0].str
            DispatchQueue.main.async {
                guard let url = URL(string: s), ["https", "http", "whatsapp", "mailto", "tel", "sidestore"].contains(url.scheme?.lowercased() ?? "") else {
                    return self.engine.finish(id) { _ in false }
                }
                UIApplication.shared.open(url) { ok in self.engine.finish(id) { _ in ok } }
            }
            return nil
        }
        t.add("clipboardText") { _ in
            // Only reads text that looks like an invitation link; iOS shows its own "pasted from" note.
            UIPasteboard.general.hasStrings ? (UIPasteboard.general.string ?? "") : ""
        }
        t.add("htmlToPdf") { [unowned self] a in
            let html = a[0].str, size = a[1].str, id = a[2].int
            DispatchQueue.main.async {
                PdfMaker.make(html: html, pageSize: size) { r in
                    switch r {
                    case .success(let pdf): self.engine.finish(id) { c in c.bytes(pdf) }
                    case .failure(let e): self.engine.finish(id, error: JSFail("ERR_PDF", e.localizedDescription))
                    }
                }
            }
            return nil
        }
        t.add("printHtml") { [unowned self] a in
            let html = a[0].str, size = a[1].str, id = a[2].int
            DispatchQueue.main.async {
                PdfMaker.make(html: html, pageSize: size) { r in
                    switch r {
                    case .failure(let e): self.engine.finish(id, error: JSFail("ERR_PRINT", e.localizedDescription))
                    case .success(let pdf):
                        let pc = UIPrintInteractionController.shared
                        let info = UIPrintInfo(dictionary: nil)
                        info.outputType = .general
                        info.jobName = "Clinic Manager"
                        pc.printInfo = info
                        pc.printingItem = pdf
                        let done: UIPrintInteractionController.CompletionHandler = { _, completed, err in
                            if let err { self.engine.finish(id, error: JSFail("ERR_PRINT", err.localizedDescription)) }
                            else { self.engine.finish(id) { _ in completed } }
                        }
                        if UIDevice.current.userInterfaceIdiom == .pad, let v = self.presenter?.view {
                            pc.present(from: CGRect(x: v.bounds.midX, y: v.bounds.midY, width: 1, height: 1), in: v, animated: true, completionHandler: done)
                        } else {
                            pc.present(animated: true, completionHandler: done)
                        }
                    }
                }
            }
            return nil
        }
    }

    // ---------- share / preview ----------

    private func anchor(_ vc: UIViewController) {
        guard let pop = vc.popoverPresentationController, let v = presenter?.view else { return }
        pop.sourceView = v
        pop.sourceRect = CGRect(x: v.bounds.midX, y: v.bounds.maxY - 60, width: 1, height: 1)
        pop.permittedArrowDirections = [.down]
    }

    private func share(_ url: URL) {
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        anchor(vc)
        presenter?.present(vc, animated: true)
    }

    private final class PreviewSource: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
    }

    private func preview(_ url: URL) {
        let ql = QLPreviewController()
        let src = PreviewSource(url)
        objc_setAssociatedObject(ql, "src", src, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        ql.dataSource = src
        presenter?.present(ql, animated: true)
    }

    // ---------- pickers ----------

    private func pickedDir() -> URL {
        let d = engine.paths.tmp.appendingPathComponent("picked").appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    private func pick(_ id: Int, _ o: [String: Any]) {
        let multiple = o["multiple"] as? Bool ?? false
        if o["folder"] as? Bool == true {
            // Folders outside the app can't be kept on iPhone/iPad: the app keeps its own (and shares copies).
            let alert = UIAlertController(title: nil, message: "On iPhone and iPad the app keeps its own folders. — على الآيفون والآيباد يحتفظ التطبيق بمجلداته الخاصة.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in self.engine.finish(id) { _ in [String]() } })
            presenter?.present(alert, animated: true)
            return
        }
        if o["images"] as? Bool == true {
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                sheet.addAction(UIAlertAction(title: "Camera — الكاميرا", style: .default) { _ in self.camera(id) })
            }
            sheet.addAction(UIAlertAction(title: "Photos — الصور", style: .default) { _ in self.photos(id, multiple) })
            sheet.addAction(UIAlertAction(title: "Files — الملفات", style: .default) { _ in self.documents(id, o, multiple) })
            sheet.addAction(UIAlertAction(title: "Cancel — إلغاء", style: .cancel) { _ in self.engine.finish(id) { _ in [String]() } })
            anchor(sheet)
            presenter?.present(sheet, animated: true)
            return
        }
        documents(id, o, multiple)
    }

    private func documents(_ id: Int, _ o: [String: Any], _ multiple: Bool) {
        let exts = o["extensions"] as? [String] ?? []
        var types = exts.compactMap { UTType(filenameExtension: $0) }
        if types.isEmpty || exts.contains(where: { UTType(filenameExtension: $0)?.isDynamic ?? true }) { types = [.data] }
        let vc = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        vc.allowsMultipleSelection = multiple
        let d = DocDelegate { urls in
            let dir = self.pickedDir()
            var out: [String] = []
            for u in urls {
                let to = dir.appendingPathComponent(u.lastPathComponent)
                try? FileManager.default.removeItem(at: to)
                if (try? FileManager.default.moveItem(at: u, to: to)) != nil || (try? FileManager.default.copyItem(at: u, to: to)) != nil {
                    out.append(to.path)
                }
            }
            self.engine.finish(id) { _ in out }
        }
        objc_setAssociatedObject(vc, "d", d, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        vc.delegate = d
        presenter?.present(vc, animated: true)
    }

    private final class DocDelegate: NSObject, UIDocumentPickerDelegate {
        let done: ([URL]) -> Void
        init(_ done: @escaping ([URL]) -> Void) { self.done = done }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(urls) }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done([]) }
    }

    private func photos(_ id: Int, _ multiple: Bool) {
        var cfg = PHPickerConfiguration()
        cfg.filter = .images
        cfg.selectionLimit = multiple ? 0 : 1
        cfg.preferredAssetRepresentationMode = .compatible
        let vc = PHPickerViewController(configuration: cfg)
        let d = PhotoDelegate { results in
            let dir = self.pickedDir()
            let group = DispatchGroup()
            var out: [String] = []
            let lock = NSLock()
            for (i, r) in results.enumerated() {
                group.enter()
                // JPEG: what the Windows app reads (jpg/png/webp).
                r.itemProvider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    defer { group.leave() }
                    guard let data, let img = UIImage(data: data), let jpg = img.jpegData(compressionQuality: 0.92) else { return }
                    let to = dir.appendingPathComponent(String(format: "photo-%02d.jpg", i + 1))
                    if (try? jpg.write(to: to)) != nil {
                        lock.lock()
                        out.append(to.path)
                        lock.unlock()
                    }
                }
            }
            group.notify(queue: .main) { self.engine.finish(id) { _ in out.sorted() } }
        }
        objc_setAssociatedObject(vc, "d", d, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        vc.delegate = d
        presenter?.present(vc, animated: true)
    }

    private final class PhotoDelegate: NSObject, PHPickerViewControllerDelegate {
        let done: ([PHPickerResult]) -> Void
        init(_ done: @escaping ([PHPickerResult]) -> Void) { self.done = done }
        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            picker.dismiss(animated: true)
            done(results)
        }
    }

    private func camera(_ id: Int) {
        let vc = UIImagePickerController()
        vc.sourceType = .camera
        let d = CameraDelegate { img in
            guard let img, let jpg = img.jpegData(compressionQuality: 0.92) else { return self.engine.finish(id) { _ in [String]() } }
            let to = self.pickedDir().appendingPathComponent("camera.jpg")
            if (try? jpg.write(to: to)) != nil { self.engine.finish(id) { _ in [to.path] } }
            else { self.engine.finish(id) { _ in [String]() } }
        }
        objc_setAssociatedObject(vc, "d", d, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        vc.delegate = d
        presenter?.present(vc, animated: true)
    }

    private final class CameraDelegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(_ done: @escaping (UIImage?) -> Void) { self.done = done }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            picker.dismiss(animated: true)
            done(info[.originalImage] as? UIImage)
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            picker.dismiss(animated: true)
            done(nil)
        }
    }
}

/// HTML (a receipt) -> PDF pages, A4 or A5, with WebKit's own print layout.
enum PdfMaker {
    private static var busy: [WKWebView] = []

    private final class Loader: NSObject, WKNavigationDelegate {
        let done: (WKWebView, Error?) -> Void
        init(_ done: @escaping (WKWebView, Error?) -> Void) { self.done = done }
        func webView(_ w: WKWebView, didFinish navigation: WKNavigation!) { done(w, nil) }
        func webView(_ w: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done(w, error) }
        func webView(_ w: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { done(w, error) }
    }

    static func make(html: String, pageSize: String, done: @escaping (Result<Data, Error>) -> Void) {
        // Points: A4 595x842, A5 420x595. Margins 0.4 inch, as on Windows.
        let paper = pageSize == "A4" ? CGSize(width: 595.2, height: 841.8) : CGSize(width: 419.5, height: 595.2)
        let margin: CGFloat = 28.8
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        let w = WKWebView(frame: CGRect(x: -10000, y: 0, width: paper.width - 2 * margin, height: paper.height), configuration: cfg)
        w.isHidden = true
        if let win = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first { win.addSubview(w) }
        busy.append(w)
        var finished = false
        let finish: (Result<Data, Error>) -> Void = { r in
            if finished { return }
            finished = true
            w.removeFromSuperview()
            busy.removeAll { $0 === w }
            done(r)
        }
        let loader = Loader { web, err in
            if let err { return finish(.failure(err)) }
            web.evaluateJavaScript("document.fonts.ready.then(() => true)") { _, _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    let r = UIPrintPageRenderer()
                    r.addPrintFormatter(web.viewPrintFormatter(), startingAtPageAt: 0)
                    let paperRect = CGRect(origin: .zero, size: paper)
                    r.setValue(NSValue(cgRect: paperRect), forKey: "paperRect")
                    r.setValue(NSValue(cgRect: paperRect.insetBy(dx: margin, dy: margin)), forKey: "printableRect")
                    let data = NSMutableData()
                    UIGraphicsBeginPDFContextToData(data, paperRect, nil)
                    r.prepare(forDrawingPages: NSRange(location: 0, length: r.numberOfPages))
                    for i in 0..<max(1, r.numberOfPages) {
                        UIGraphicsBeginPDFPage()
                        if i < r.numberOfPages { r.drawPage(at: i, in: UIGraphicsGetPDFContextBounds()) }
                    }
                    UIGraphicsEndPDFContext()
                    finish(.success(data as Data))
                }
            }
        }
        objc_setAssociatedObject(w, "l", loader, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        w.navigationDelegate = loader
        w.loadHTMLString(html, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
            finish(.failure(NSError(domain: "pdf", code: 1, userInfo: [NSLocalizedDescriptionKey: "PDF timed out"])))
        }
    }
}
