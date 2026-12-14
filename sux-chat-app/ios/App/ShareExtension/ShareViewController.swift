import UIKit
import ImageIO
import UniformTypeIdentifiers

/// «Поделиться → WYX» из Фото, Файлов, Safari и других приложений.
///
/// Расширение не может показать чат само: оно живёт отдельным процессом без
/// сессии и без нашего WebView. Поэтому оно только принимает вложения,
/// складывает их в общий контейнер App Group (`group.com.hyax.messenger`),
/// пишет манифест и открывает основное приложение по схеме `whoyax://share`.
/// Дальше всё делает само приложение: показывает выбор чата и подставляет
/// файлы в поле ввода (см. lib/shareInbox.ts и ShareInboxPlugin.swift).
final class ShareViewController: UIViewController {
    static let group = "group.com.hyax.messenger"

    private let spinner = UIActivityIndicatorView(style: .large)
    private let label = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.08, alpha: 0.96)
        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        // Язык — выбранный в приложении (App Group, см. AppLang.swift).
        label.text = AppLang.t("share.sending", "Отправляем в WYX…")
        label.textColor = .white
        label.font = .systemFont(ofSize: 17, weight: .medium)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner); view.addSubview(label)
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -16),
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 16),
        ])
        spinner.startAnimating()
        collect()
    }

    private struct Item { let path: String; let name: String; let type: String }

    private func collect() {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else {
            finish(); return
        }
        let inbox = container.appendingPathComponent("inbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
        // Старое, что не забрали (приложение так и не открылось), выкидываем.
        (try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil))?.forEach { try? FileManager.default.removeItem(at: $0) }

        let extensionItems = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let providers = extensionItems.flatMap { $0.attachments ?? [] }
        var items: [Item] = []
        var texts: [String] = []
        let group = DispatchGroup()
        let lock = NSLock()

        // Файл — копией в контейнер (вызывается из обработчиков провайдеров).
        func store(_ url: URL) {
            let name = url.lastPathComponent.isEmpty ? "file" : url.lastPathComponent
            let dst = inbox.appendingPathComponent("\(UUID().uuidString.prefix(8))-\(name)")
            if (try? FileManager.default.copyItem(at: url, to: dst)) != nil {
                let mime = UTType(filenameExtension: dst.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                lock.lock(); items.append(Item(path: dst.path, name: name, type: mime)); lock.unlock()
            }
        }
        func imageLongSide(_ url: URL) -> Int {
            guard let src = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
                  let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
                  let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
                  let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue else {
                return 0
            }
            return max(w, h)
        }
        func storeDataAsJpeg(_ img: UIImage, minSide: Int) {
            let maxPx = max(img.size.width * img.scale, img.size.height * img.scale)
            guard Int(maxPx) >= minSide, let jpg = img.jpegData(compressionQuality: 0.9) else { return }
            let dst = inbox.appendingPathComponent("\(UUID().uuidString.prefix(8))-share.jpg")
            if (try? jpg.write(to: dst, options: .atomic)) != nil {
                lock.lock(); items.append(Item(path: dst.path, name: "share.jpg", type: "image/jpeg")); lock.unlock()
            }
        }
        func copyFile(_ p: NSItemProvider, _ type: String, minImageSide: Int = 0) {
            group.enter()
            p.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                if let url = url {
                    defer { group.leave() }
                    if minImageSide > 0 {
                        // Не сохраняем крошечные фавиконки рядом со ссылкой, а фото товара оставляем.
                        let side = imageLongSide(url)
                        if side > 0 && side < minImageSide { return }
                    }
                    store(url)
                    return
                }
                if type == UTType.image.identifier {
                    p.loadItem(forTypeIdentifier: type, options: nil) { obj, _ in
                        defer { group.leave() }
                        if let u = obj as? URL {
                            if minImageSide == 0 || imageLongSide(u) >= minImageSide { store(u) }
                        } else if let img = obj as? UIImage {
                            storeDataAsJpeg(img, minSide: minImageSide)
                        } else if let d = obj as? Data, let img = UIImage(data: d) {
                            storeDataAsJpeg(img, minSide: minImageSide)
                        }
                    }
                    return
                }
                group.leave()
            }
        }
        func addText(_ s: String) { lock.lock(); texts.append(s); lock.unlock() }
        func addAttributed(_ attr: NSAttributedString) {
            let raw = attr.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if !raw.isEmpty { addText(raw) }
            attr.enumerateAttribute(.link, in: NSRange(location: 0, length: attr.length), options: []) { val, _, _ in
                if let u = val as? URL, !u.isFileURL { addText(u.absoluteString) }
                else if let s = val as? String, s.hasPrefix("http://") || s.hasPrefix("https://") { addText(s) }
            }
        }

        for ext in extensionItems {
            if let attr = ext.attributedContentText { addAttributed(attr) }
        }

        for p in providers {
            // Ссылка (public.url, но не локальный файл) — раньше картинок и медиа:
            // Safari и приложения магазинов кладут рядом со ссылкой её превью-картинку,
            // и старый порядок забирал только картинку, теряя сам URL.
            let isFile = p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
            if !isFile, p.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                group.enter()
                p.loadItem(forTypeIdentifier: UTType.url.identifier) { obj, _ in
                    var extracted = false
                    if let u = obj as? URL {
                        if u.isFileURL { store(u) } else { addText(u.absoluteString) }
                        extracted = true
                    } else if let s = obj as? String, s.hasPrefix("http://") || s.hasPrefix("https://") {
                        addText(s)
                        extracted = true
                    } else if let d = obj as? Data {
                        if let u = URL(dataRepresentation: d, relativeTo: nil), !u.isFileURL, u.scheme?.hasPrefix("http") == true {
                            addText(u.absoluteString)
                            extracted = true
                        } else if let s = String(data: d, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                                  s.hasPrefix("http://") || s.hasPrefix("https://") {
                            addText(s)
                            extracted = true
                        }
                    }
                    if !extracted, p.canLoadObject(ofClass: URL.self) {
                        _ = p.loadObject(ofClass: URL.self) { u, _ in
                            defer { group.leave() }
                            if let u = u {
                                if u.isFileURL { store(u) } else { addText(u.absoluteString) }
                            }
                        }
                        return
                    }
                    group.leave()
                }
                if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    group.enter()
                    p.loadItem(forTypeIdentifier: UTType.plainText.identifier) { obj, _ in
                        defer { group.leave() }
                        if let s = obj as? String { addText(s) }
                        else if let attr = obj as? NSAttributedString { addAttributed(attr) }
                        else if let d = obj as? Data, let s = String(data: d, encoding: .utf8) { addText(s) }
                    }
                }
                // Если приложение положило рядом со ссылкой фото товара — сохраняем и его.
                if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    copyFile(p, UTType.image.identifier, minImageSide: 80)
                }
                continue
            }
            // Фото, видео, аудио, PDF — файлом. Тип берём по идентификатору,
            // чтобы Фото отдали HEIC/JPEG как файл, а не как UIImage.
            let media = [UTType.movie, .image, .audio, .pdf].map(\.identifier)
            if let t = media.first(where: { p.hasItemConformingToTypeIdentifier($0) }) {
                copyFile(p, t)
                continue
            }
            if !isFile, p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                group.enter()
                p.loadItem(forTypeIdentifier: UTType.plainText.identifier) { obj, _ in
                    defer { group.leave() }
                    if let s = obj as? String { addText(s) }
                    else if let attr = obj as? NSAttributedString { addAttributed(attr) }
                    else if let d = obj as? Data, let s = String(data: d, encoding: .utf8) { addText(s) }
                    // Текстовый документ отдают ссылкой на файл — это файл.
                    else if let u = obj as? URL, u.isFileURL { store(u) }
                }
                continue
            }
            if p.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
                copyFile(p, UTType.data.identifier)
            }
        }

        group.notify(queue: .main) { [weak self] in
            guard let self = self else { return }
            let manifest: [String: Any] = [
                "items": items.map { ["path": $0.path, "name": $0.name, "type": $0.type] },
                "text": Self.uniqueTexts(texts).joined(separator: "\n"),
                "at": Date().timeIntervalSince1970 * 1000,
            ]
            if let data = try? JSONSerialization.data(withJSONObject: manifest) {
                try? data.write(to: inbox.appendingPathComponent("manifest.json"), options: .atomic)
            }
            self.openHostApp()
            // Даём системе кадр на запуск приложения, потом закрываемся.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.finish() }
        }
    }

    /// Приложения часто отдают и ссылку, и текст с той же ссылкой («Смотрите…
    /// https://…»): ссылку, которая уже есть в тексте, второй раз не вставляем.
    static func uniqueTexts(_ texts: [String]) -> [String] {
        var out: [String] = []
        for t in texts.map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) where !t.isEmpty {
            if out.contains(where: { $0.contains(t) }) { continue }
            out.removeAll(where: { t.contains($0) })
            out.append(t)
        }
        return out
    }

    /// Расширению открывать приложения не положено, но UIApplication.open через
    /// цепочку responder'ов работает во всех версиях iOS — так делают все
    /// мессенджеры, у которых «поделиться» ведёт в само приложение.
    private func openHostApp() {
        guard let url = URL(string: "whoyax://share") else { return }
        var responder: UIResponder? = self
        while let r = responder {
            if let app = r as? UIApplication {
                app.open(url, options: [:], completionHandler: nil)
                return
            }
            responder = r.next
        }
        // Запасной путь: на некоторых версиях расширению дают открыть URL напрямую.
        extensionContext?.open(url, completionHandler: nil)
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: [], completionHandler: nil)
    }
}
