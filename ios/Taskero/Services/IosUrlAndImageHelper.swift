import Foundation
import UIKit

/// Sanitizes outbound external URLs (incl. Android -> iOS SMS query rewriting) and normalizes camera image orientation.
public enum IosUrlAndImageHelper {
    public static let allowedExternalSchemes: Set<String> = [
        "http", "https", "sms", "smsto", "mailto", "tel", "mobilepay"
    ]

    public static func normalizeExternalUrl(_ rawUrl: String) -> URL? {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let colonIdx = trimmed.firstIndex(of: ":") else { return nil }
        let scheme = String(trimmed[..<colonIdx]).lowercased()
        guard allowedExternalSchemes.contains(scheme) else { return nil }

        if scheme == "sms" || scheme == "smsto" {
            let afterColon = String(trimmed[trimmed.index(after: colonIdx)...])
            let bodyPart = afterColon.hasPrefix("//") ? String(afterColon.dropFirst(2)) : afterColon
            guard !bodyPart.isEmpty else { return nil }
            let normalized: String
            if let qIdx = bodyPart.firstIndex(of: "?") {
                let recipient = String(bodyPart[..<qIdx])
                let query = String(bodyPart[bodyPart.index(after: qIdx)...])
                normalized = query.isEmpty ? "sms:\(recipient)" : "sms:\(recipient)&\(query)"
            } else {
                normalized = "sms:\(bodyPart)"
            }
            return URL(string: normalized)
        }

        guard let url = URL(string: trimmed), url.scheme?.lowercased() == scheme else { return nil }
        if scheme == "http" || scheme == "https" {
            guard let host = url.host, !host.isEmpty else { return nil }
        }
        return url
    }

    public static func normalizeImageOrientationUp(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up {
            return image
        }
        guard image.size.width > 0, image.size.height > 0 else {
            return image
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = image.scale
        format.opaque = false
        return UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }
}
