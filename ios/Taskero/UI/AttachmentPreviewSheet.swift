import Foundation
import QuickLook
import SwiftUI
import UIKit

public struct AttachmentPreviewItem: Identifiable {
    public let id = UUID()
    public let url: URL

    public init(url: URL) {
        self.url = url
    }
}

public enum AttachmentFileHelper {
    private static let cacheSubdir = "aula_attachments"
    private static let maxBytes = 25 * 1024 * 1024
    private static let maxCachedFiles = 20

    private static let knownExts: Set<String> = [
        "pdf", "jpg", "jpeg", "png", "webp", "gif",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv"
    ]

    private static let mimeToExt: [String: String] = [
        "application/pdf": "pdf",
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "application/msword": "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
        "application/vnd.ms-excel": "xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
        "text/plain": "txt",
        "text/csv": "csv"
    ]

    public static func isAllowedAulaMediaUrl(_ rawUrl: String) -> Bool {
        guard AulaHttpBridge.isAllowedUrl(rawUrl),
              let host = URL(string: rawUrl)?.host?.lowercased() else {
            return false
        }
        return (host == "aula.dk" || host.hasSuffix(".aula.dk")) && host != "login.aula.dk"
    }

    public static func looksLikeAccessDeniedXml(_ data: Data) -> Bool {
        guard !data.isEmpty else { return false }
        let slice = data.prefix(512)
        guard let head = String(data: slice, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
            head.lowercased().hasPrefix("<?xml") || head.lowercased().hasPrefix("<error") else {
            return false
        }
        let lower = head.lowercased()
        return lower.contains("accessdenied") || lower.contains("access denied")
    }

    public static func inferExtension(fileName: String, mimeType: String, data: Data) -> String {
        let bytes = [UInt8](data.prefix(12))
        if bytes.starts(with: [0x25, 0x50, 0x44, 0x46]) { return "pdf" }
        if bytes.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpg" }
        if bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "png" }
        if bytes.count >= 12 &&
            String(bytes: bytes[0..<4], encoding: .ascii) == "RIFF" &&
            String(bytes: bytes[8..<12], encoding: .ascii) == "WEBP" {
            return "webp"
        }
        if bytes.starts(with: Array("GIF8".utf8)) { return "gif" }

        let fileExt = URL(fileURLWithPath: fileName).pathExtension.lowercased()
        if knownExts.contains(fileExt) { return fileExt }
        return mimeToExt[mimeType.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()] ?? "bin"
    }

    public static func sanitizeFileName(_ rawName: String, ext: String) -> String {
        let tail = URL(fileURLWithPath: rawName.trimmingCharacters(in: .whitespacesAndNewlines)).lastPathComponent
        let clean = tail.replacingOccurrences(
            of: "[^a-zA-Z0-9æøåÆØÅ._-]",
            with: "_",
            options: .regularExpression
        ).replacingOccurrences(of: "^\\.+", with: "", options: .regularExpression)
        let base = clean.isEmpty ? "aula-bilag" : String(clean.prefix(80))
        let existingExt = URL(fileURLWithPath: base).pathExtension.lowercased()
        if knownExts.contains(existingExt) { return base }
        return "\(String(base.prefix(70))).\(ext)"
    }

    public static func saveDownloadedAttachment(
        data: Data,
        fileName: String,
        mimeType: String,
        baseDir: URL? = nil
    ) throws -> URL {
        guard data.count <= maxBytes else {
            throw NSError(domain: "AttachmentOpener", code: 413, userInfo: [
                NSLocalizedDescriptionKey: "Bilaget er for stort at åbne automatisk (> 25 MB)"
            ])
        }
        let fm = FileManager.default
        let dir = (baseDir ?? fm.temporaryDirectory).appendingPathComponent(cacheSubdir, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)

        let ext = inferExtension(fileName: fileName, mimeType: mimeType, data: data)
        let safeName = sanitizeFileName(fileName, ext: ext)
        let targetUrl = dir.appendingPathComponent(safeName)

        if let existing = try? fm.contentsOfDirectory(
            at: dir,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: .skipsHiddenFiles
        ) {
            let sorted = existing
                .filter { $0.lastPathComponent != safeName }
                .sorted {
                    let d1 = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                    let d2 = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                    return d1 > d2
                }
            for old in sorted.dropFirst(maxCachedFiles - 1) {
                try? fm.removeItem(at: old)
            }
        }
        try data.write(to: targetUrl, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return targetUrl
    }

    public static func clearCache(baseDir: URL? = nil) {
        let dir = (baseDir ?? FileManager.default.temporaryDirectory).appendingPathComponent(cacheSubdir, isDirectory: true)
        try? FileManager.default.removeItem(at: dir)
    }

    public static func openRemoteAttachment(
        args: [String: Any],
        httpBridge: AulaHttpBridge,
        uiHost: TaskeroUiHost?,
        completion: @escaping ([String: Any]) -> Void
    ) {
        let rawUrl = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let fileName = (args["fileName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let mimeType = (args["mimeType"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard isAllowedAulaMediaUrl(rawUrl) else {
            completion(["ok": false, "status": 403, "error": "Ugyldigt Aula-fillink"])
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let (status, data) = httpBridge.downloadAllowlistedBytes(rawUrl)
            guard (200...299).contains(status), !data.isEmpty else {
                completion(["ok": false, "status": status, "error": "Kunne ikke hente bilaget fra Aula (HTTP \(status))"])
                return
            }
            if looksLikeAccessDeniedXml(data) {
                completion(["ok": false, "status": 403, "error": "Aula afviste adgang til filen (udløbet link eller session)"])
                return
            }
            do {
                let localUrl = try saveDownloadedAttachment(data: data, fileName: fileName, mimeType: mimeType)
                DispatchQueue.main.async {
                    uiHost?.openAttachmentPreview(fileUrl: localUrl)
                    completion(["ok": true, "status": status])
                }
            } catch {
                completion(["ok": false, "status": 500, "error": error.localizedDescription])
            }
        }
    }
}

struct QuickLookPreviewSheet: UIViewControllerRepresentable {
    let fileUrl: URL
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator {
        Coordinator(fileUrl: fileUrl, dismiss: dismiss)
    }

    func makeUIViewController(context: Context) -> UINavigationController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        controller.navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "Luk",
            style: .done,
            target: context.coordinator,
            action: #selector(Coordinator.close)
        )
        return UINavigationController(rootViewController: controller)
    }

    func updateUIViewController(_ uiViewController: UINavigationController, context: Context) {}

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let fileUrl: URL
        let dismiss: DismissAction

        init(fileUrl: URL, dismiss: DismissAction) {
            self.fileUrl = fileUrl
            self.dismiss = dismiss
        }

        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
            fileUrl as NSURL
        }

        @objc func close() {
            dismiss()
        }
    }
}
