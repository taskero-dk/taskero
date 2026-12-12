import SwiftUI
import UIKit

struct CameraPickerSheet: UIViewControllerRepresentable {
    let onFinish: ([String: Any]) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = UIImagePickerController.isSourceTypeAvailable(.camera) ? .camera : .photoLibrary
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        private let onFinish: ([String: Any]) -> Void
        private var resolved = false

        init(onFinish: @escaping ([String: Any]) -> Void) {
            self.onFinish = onFinish
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            guard !resolved else { return }
            resolved = true
            onFinish(["ok": true, "cancelled": true])
        }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            guard !resolved else { return }
            resolved = true
            guard let image = info[.originalImage] as? UIImage else {
                onFinish(["ok": false, "error": "Kunne ikke indlæse foto"])
                return
            }
            let upright = IosUrlAndImageHelper.normalizeImageOrientationUp(image)
            guard let data = upright.jpegData(compressionQuality: 0.88) else {
                onFinish(["ok": false, "error": "Kunne ikke indlæse foto"])
                return
            }
            let fileName = "seddel_\(Int(Date().timeIntervalSince1970)).jpg"
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
            do {
                try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                onFinish([
                    "ok": true,
                    "uri": url.absoluteString,
                    "mimeType": "image/jpeg",
                    "fileName": fileName
                ])
            } catch {
                onFinish(["ok": false, "error": error.localizedDescription])
            }
        }
    }
}
