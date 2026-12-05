import PDFKit
import UIKit
import XCTest
@testable import Taskero

final class VisionOcrTests: XCTestCase {
    private func renderNoteImage(text: String) -> UIImage {
        let size = CGSize(width: 1200, height: 400)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            let attrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 44, weight: .bold),
                .foregroundColor: UIColor.black
            ]
            NSString(string: text).draw(in: CGRect(x: 48, y: 120, width: 1100, height: 180), withAttributes: attrs)
        }
    }

    func testVisionOcrReadsImageAndPdfDocuments() throws {
        let bridge = OcrAndPdfBridge(httpBridge: AulaHttpBridge(store: AulaSessionStore(secretStore: InMemorySecretStore())))
        let sampleText = "Husk idraetstoj og drikkedunk fredag 28/11"

        // 1. PNG image OCR via Apple Vision
        let img = renderNoteImage(text: sampleText)
        let pngData = try XCTUnwrap(img.pngData())
        let imgRes = bridge.extractImageOrPdfText([
            "base64Data": pngData.base64EncodedString(),
            "mimeType": "image/png",
            "fileName": "seddel.png"
        ])
        XCTAssertEqual(imgRes["ok"] as? Bool, true)
        let recognized = (imgRes["text"] as? String ?? "").lowercased()
        XCTAssertTrue(recognized.contains("drikkedunk"), "Expected drikkedunk in OCR output: \(recognized)")

        // 2. Native text PDF via PDFKit
        let pdfData = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { ctx in
            ctx.beginPage()
            NSString(string: sampleText).draw(
                in: CGRect(x: 40, y: 60, width: 520, height: 200),
                withAttributes: [.font: UIFont.systemFont(ofSize: 18)]
            )
        }
        let pdfRes = bridge.extractImageOrPdfText([
            "base64Data": pdfData.base64EncodedString(),
            "mimeType": "application/pdf",
            "fileName": "ugebrev.pdf"
        ])
        XCTAssertEqual(pdfRes["ok"] as? Bool, true)
        XCTAssertEqual(pdfRes["pages"] as? Int, 1)
        let pdfText = (pdfRes["text"] as? String ?? "").lowercased()
        XCTAssertTrue(pdfText.contains("drikkedunk"), "Expected drikkedunk in PDF text: \(pdfText)")

        // 3. Image-only scanned PDF fallback via PDFKit + Apple Vision
        let scannedPdfData = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 1200, height: 400)).pdfData { ctx in
            ctx.beginPage()
            img.draw(in: CGRect(x: 0, y: 0, width: 1200, height: 400))
        }
        let scannedRes = bridge.extractImageOrPdfText([
            "base64Data": scannedPdfData.base64EncodedString(),
            "mimeType": "application/pdf",
            "fileName": "scan.pdf"
        ])
        XCTAssertEqual(scannedRes["ok"] as? Bool, true)
        let scannedText = (scannedRes["text"] as? String ?? "").lowercased()
        XCTAssertTrue(scannedText.contains("drikkedunk"), "Expected drikkedunk in scanned PDF OCR: \(scannedText)")
    }

    func testOrderNormalizedBlocksColumnAwareSortsTwoColumnFlyerAndSingleColumn() {
        let twoCol = OcrAndPdfBridge.orderNormalizedBlocksColumnAware([
            OcrTextBlock(top: 0.04, left: 0.10, right: 0.90, text: "UGEBREV 2.A"),
            OcrTextBlock(top: 0.20, left: 0.05, right: 0.42, text: "Mandag: Tur i skoven"),
            OcrTextBlock(top: 0.21, left: 0.55, right: 0.92, text: "Torsdag: Juleklip"),
            OcrTextBlock(top: 0.32, left: 0.05, right: 0.42, text: "Husk gummistøvler"),
            OcrTextBlock(top: 0.33, left: 0.55, right: 0.92, text: "Medbring saks"),
            OcrTextBlock(top: 0.45, left: 0.05, right: 0.42, text: "Madpakke med"),
            OcrTextBlock(top: 0.46, left: 0.55, right: 0.92, text: "Kl. 14:00-16:00"),
            OcrTextBlock(top: 0.72, left: 0.10, right: 0.90, text: "Mvh Lærerteamet")
        ])
        XCTAssertEqual(twoCol, [
            "UGEBREV 2.A",
            "Mandag: Tur i skoven",
            "Husk gummistøvler",
            "Madpakke med",
            "Torsdag: Juleklip",
            "Medbring saks",
            "Kl. 14:00-16:00",
            "Mvh Lærerteamet"
        ].joined(separator: "\n"))

        let singleCol = OcrAndPdfBridge.orderNormalizedBlocksColumnAware([
            OcrTextBlock(top: 0.30, left: 0.08, right: 0.85, text: "Husk drikkedunk"),
            OcrTextBlock(top: 0.10, left: 0.08, right: 0.85, text: "Kære forældre")
        ])
        XCTAssertEqual(singleCol, "Kære forældre\nHusk drikkedunk")
    }
}
