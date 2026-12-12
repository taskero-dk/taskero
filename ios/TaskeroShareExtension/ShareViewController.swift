import Foundation
import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private static let supportedFileMimes: [String: String] = [
        "pdf": "application/pdf",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "heic": "image/heic",
        "webp": "image/webp"
    ]

    private var handled = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !handled else { return }
        handled = true
        processIncomingItems()
    }

    private func processIncomingItems() {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        guard !providers.isEmpty else {
            finishExtension()
            return
        }

        if let pdfProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) }) {
            loadFileAttachment(provider: pdfProvider, typeId: UTType.pdf.identifier, defaultExt: "pdf", mimeType: "application/pdf")
            return
        }
        if let imageProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }) {
            loadFileAttachment(provider: imageProvider, typeId: UTType.image.identifier, defaultExt: "jpg", mimeType: "image/jpeg")
            return
        }
        if let fileProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }) {
            loadUrlAttachment(provider: fileProvider, typeId: UTType.fileURL.identifier)
            return
        }
        if let textProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
            textProvider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { [weak self] item, _ in
                let text = (item as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
                if let text, !text.isEmpty {
                    TaskeroAppGroup.savePendingSharePayload(PendingSharePayload(uri: nil, mimeType: "text/plain", fileName: nil, text: text))
                    self?.openMainApp()
                }
                self?.finishExtension()
            }
            return
        }
        if let urlProvider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }) {
            loadUrlAttachment(provider: urlProvider, typeId: UTType.url.identifier)
            return
        }
        finishExtension()
    }

    private func loadFileAttachment(provider: NSItemProvider, typeId: String, defaultExt: String, mimeType: String) {
        provider.loadFileRepresentation(forTypeIdentifier: typeId) { [weak self] url, _ in
            guard let self else { return }
            if let url {
                _ = self.copySharedFileUrl(url, defaultExt: defaultExt, fallbackMime: mimeType)
            }
            self.finishExtension()
        }
    }

    private func loadUrlAttachment(provider: NSItemProvider, typeId: String) {
        provider.loadItem(forTypeIdentifier: typeId, options: nil) { [weak self] item, _ in
            guard let self else { return }
            guard let url = self.resolveUrl(from: item) else {
                self.finishExtension()
                return
            }
            if url.isFileURL {
                let ext = url.pathExtension.lowercased()
                guard let mime = Self.supportedFileMimes[ext] else {
                    self.finishExtension()
                    return
                }
                if self.copySharedFileUrl(url, defaultExt: ext, fallbackMime: mime) {
                    self.finishExtension()
                } else {
                    self.loadFileAttachment(provider: provider, typeId: typeId, defaultExt: ext, mimeType: mime)
                }
                return
            }
            let scheme = url.scheme?.lowercased() ?? ""
            let text = url.absoluteString.trimmingCharacters(in: .whitespacesAndNewlines)
            if (scheme == "http" || scheme == "https"), !text.isEmpty {
                TaskeroAppGroup.savePendingSharePayload(
                    PendingSharePayload(uri: nil, mimeType: "text/plain", fileName: nil, text: text)
                )
                self.openMainApp()
            }
            self.finishExtension()
        }
    }

    private func copySharedFileUrl(_ url: URL, defaultExt: String, fallbackMime: String) -> Bool {
        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed { url.stopAccessingSecurityScopedResource() }
        }
        let rawName = url.lastPathComponent.isEmpty ? "delt.\(defaultExt)" : url.lastPathComponent
        let safeName = "\(UUID().uuidString.prefix(8))_\(rawName)"
        let dest = TaskeroAppGroup.pendingShareDirectory.appendingPathComponent(safeName)
        do {
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.copyItem(at: url, to: dest)
            try? FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: dest.path
            )
            TaskeroAppGroup.excludeFromBackup(dest)
            let ext = dest.pathExtension.lowercased()
            let actualMime = Self.supportedFileMimes[ext] ?? fallbackMime
            TaskeroAppGroup.savePendingSharePayload(
                PendingSharePayload(uri: dest.absoluteString, mimeType: actualMime, fileName: rawName, text: nil)
            )
            openMainApp()
            return true
        } catch {
            return false
        }
    }

    private func resolveUrl(from item: NSSecureCoding?) -> URL? {
        if let url = item as? URL { return url }
        if let str = item as? String {
            return URL(string: str.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let data = item as? Data,
           let str = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) {
            return URL(string: str)
        }
        return nil
    }

    private func openMainApp() {
        guard let targetUrl = URL(string: "taskero://share-intake") else { return }
        DispatchQueue.main.async {
            var responder: UIResponder? = self
            while let current = responder {
                if let app = current as? UIApplication {
                    app.open(targetUrl, options: [:], completionHandler: nil)
                    break
                }
                responder = current.next
            }
        }
    }

    private func finishExtension() {
        DispatchQueue.main.async { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
    }
}
