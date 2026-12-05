import Foundation
import ImageIO
import PDFKit
import UIKit
import Vision

public struct OcrTextBlock {
    public let top: Double
    public let left: Double
    public let right: Double
    public let text: String

    public init(top: Double, left: Double, right: Double, text: String) {
        self.top = top
        self.left = left
        self.right = right
        self.text = text
    }
}

public final class OcrAndPdfBridge {
    private let httpBridge: AulaHttpBridge

    public init(httpBridge: AulaHttpBridge) {
        self.httpBridge = httpBridge
    }

    public func extractImageOrPdfText(_ args: [String: Any]) -> [String: Any] {
        let mime = (args["mimeType"] as? String ?? "").lowercased()
        let fileName = (args["fileName"] as? String ?? "").lowercased()
        let sourceUri = args["sourceUri"] as? String ?? ""
        let base64Data = args["base64Data"] as? String ?? ""
        let remoteUrl = args["remoteUrl"] as? String ?? ""

        let bytes: Data
        if !base64Data.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let decoded = Data(base64Encoded: base64Data, options: .ignoreUnknownCharacters), !decoded.isEmpty else {
                return errorDict("Ugyldige billed-/PDF-data")
            }
            bytes = decoded
        } else if !sourceUri.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let localData = readLocalFile(uriString: sourceUri), !localData.isEmpty else {
                return errorDict("Kunne ikke læse lokal fil")
            }
            bytes = localData
        } else if !remoteUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let (status, raw) = httpBridge.downloadAllowlistedBytes(remoteUrl)
            guard (200...299).contains(status), !raw.isEmpty else {
                return errorDict("Kunne ikke hente Aula-bilag (HTTP \(status))")
            }
            bytes = raw
        } else {
            return errorDict("Ingen billed- eller PDF-kilde angivet")
        }

        let isPdf = mime == "application/pdf" ||
            fileName.hasSuffix(".pdf") ||
            bytes.starts(with: Data("%PDF".utf8))

        return isPdf ? extractPdf(bytes) : extractImage(bytes)
    }

    private func readLocalFile(uriString: String) -> Data? {
        if let url = URL(string: uriString), url.isFileURL {
            return try? Data(contentsOf: url)
        }
        return try? Data(contentsOf: URL(fileURLWithPath: uriString))
    }

    private func extractImage(_ bytes: Data) -> [String: Any] {
        guard let cgImage = decodeOrientedImage(bytes: bytes, maxDimension: 2200) else {
            return errorDict("Ugyldigt billedformat")
        }
        do {
            let text = try recognizeTextSync(cgImage: cgImage)
            return [
                "ok": true,
                "text": text,
                "pages": 1,
                "engine": "Apple Vision OCR"
            ]
        } catch {
            return errorDict(error.localizedDescription)
        }
    }

    private func extractPdf(_ bytes: Data) -> [String: Any] {
        guard let doc = PDFDocument(data: bytes), doc.pageCount > 0 else {
            return errorDict("Kunne ikke åbne PDF-dokument")
        }
        let maxPages = min(doc.pageCount, 8)
        var pageTexts: [String] = []
        var usedOcr = false

        for idx in 0..<maxPages {
            guard let page = doc.page(at: idx) else { continue }
            let embedded = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let denseCount = embedded.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }.count
            if denseCount >= 24 {
                pageTexts.append(embedded)
                continue
            }
            usedOcr = true
            if let pageImage = renderPdfPage(page),
               let recognized = try? recognizeTextSync(cgImage: pageImage).trimmingCharacters(in: .whitespacesAndNewlines),
               !recognized.isEmpty {
                pageTexts.append(recognized)
            }
        }

        return [
            "ok": true,
            "text": pageTexts.joined(separator: "\n\n"),
            "pages": maxPages,
            "engine": usedOcr ? "PDFKit + Apple Vision" : "PDFKit"
        ]
    }

    private func decodeOrientedImage(bytes: Data, maxDimension: Int) -> CGImage? {
        if let source = CGImageSourceCreateWithData(bytes as CFData, nil) {
            let opts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: maxDimension,
                kCGImageSourceCreateThumbnailWithTransform: true
            ]
            if let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) {
                return thumb
            }
        }
        return UIImage(data: bytes).flatMap { IosUrlAndImageHelper.normalizeImageOrientationUp($0).cgImage }
    }

    private func renderPdfPage(_ page: PDFPage) -> CGImage? {
        let bounds = page.bounds(for: .mediaBox)
        let w = max(bounds.width, 1)
        let h = max(bounds.height, 1)
        let scale = min(2.0, 1800.0 / max(w, h))
        let targetSize = CGSize(width: max(600, w * scale), height: max(600, h * scale))
        let thumb = page.thumbnail(of: targetSize, for: .mediaBox)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let rendered = UIGraphicsImageRenderer(size: targetSize, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: targetSize))
            thumb.draw(in: CGRect(origin: .zero, size: targetSize))
        }
        return rendered.cgImage
    }

    private func recognizeTextSync(cgImage: CGImage) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        let supported = (try? request.supportedRecognitionLanguages()) ?? []
        let preferred = ["da-DK", "en-US"].filter { supported.contains($0) }
        if !preferred.isEmpty {
            request.recognitionLanguages = preferred
        }
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try handler.perform([request])
        let blocks: [OcrTextBlock] = (request.results ?? []).compactMap { obs in
            guard let candidate = obs.topCandidates(1).first?.string else { return nil }
            let box = obs.boundingBox
            return OcrTextBlock(
                top: 1.0 - Double(box.maxY),
                left: Double(box.minX),
                right: Double(box.maxX),
                text: candidate
            )
        }
        return Self.orderNormalizedBlocksColumnAware(blocks)
    }

    public static func orderNormalizedBlocksColumnAware(_ blocks: [OcrTextBlock]) -> String {
        let cleaned = blocks.compactMap { b -> OcrTextBlock? in
            let trimmed = b.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : OcrTextBlock(top: b.top, left: b.left, right: b.right, text: trimmed)
        }
        if cleaned.isEmpty { return "" }
        let byBandAndLeft: (OcrTextBlock, OcrTextBlock) -> Bool = { a, b in
            let bandA = Int(max(0.0, a.top) * 30.0)
            let bandB = Int(max(0.0, b.top) * 30.0)
            return bandA != bandB ? bandA < bandB : a.left < b.left
        }
        if cleaned.count < 6 {
            return cleaned.sorted(by: byBandAndLeft).map(\.text).joined(separator: "\n")
        }
        let mid = 0.48
        let margin = 0.025
        var leftBlocks: [OcrTextBlock] = []
        var rightBlocks: [OcrTextBlock] = []
        var spanning: [OcrTextBlock] = []
        for b in cleaned {
            let centerX = (b.left + b.right) / 2.0
            if b.right <= mid + margin && centerX < mid {
                leftBlocks.append(b)
            } else if b.left >= mid - margin && centerX >= mid {
                rightBlocks.append(b)
            } else {
                spanning.append(b)
            }
        }
        if leftBlocks.count >= 3 && rightBlocks.count >= 3 {
            let topSpan = spanning.filter { $0.top < 0.14 }.sorted(by: byBandAndLeft)
            let botSpan = spanning.filter { $0.top >= 0.14 }.sorted(by: byBandAndLeft)
            let ordered = topSpan + leftBlocks.sorted(by: byBandAndLeft) + rightBlocks.sorted(by: byBandAndLeft) + botSpan
            return ordered.map(\.text).joined(separator: "\n")
        }
        return cleaned.sorted(by: byBandAndLeft).map(\.text).joined(separator: "\n")
    }

    private func errorDict(_ message: String) -> [String: Any] {
        [
            "ok": false,
            "text": "",
            "pages": 0,
            "engine": "error",
            "error": message
        ]
    }
}
