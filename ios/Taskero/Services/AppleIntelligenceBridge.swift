import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

public enum AppleIntelligenceState: String, Equatable {
    case available = "available"
    case notEnabled = "apple_intelligence_not_enabled"
    case modelNotReady = "model_not_ready"
    case deviceNotEligible = "device_not_eligible"
    case unsupportedLocale = "unsupported_locale"
    case unsupportedOs = "unsupported_os"

    public var isReady: Bool { self == .available }

    public var diagnosticErrorValue: Any {
        switch self {
        case .notEnabled, .modelNotReady, .unsupportedLocale:
            return rawValue
        case .available, .deviceNotEligible, .unsupportedOs:
            return NSNull()
        }
    }
}

public final class AppleIntelligenceBridge {
    public static let shared = AppleIntelligenceBridge()
    public static let modelKey = "apple-foundation-models"
    public static let virtualModelPath = "apple-intelligence://apple-foundation-models"
    public static let displayModelName = "Apple Intelligence"
    public static let maxPromptChars = 6500
    public static let systemInstructions =
        "Du er en præcis dansk udtræksmotor til skolesedler, Aula-beskeder og ugeplaner. Returnér altid kun gyldig JSON i det format brugerens prompt beder om, uden forklarende tekst eller markdown."

    private actor InferenceSerialQueue {
        func execute(prompt: String) async -> [String: Any] {
            #if canImport(FoundationModels)
            if #available(iOS 26.0, *) {
                let clamped = String(prompt.prefix(AppleIntelligenceBridge.maxPromptChars))
                let session = LanguageModelSession(
                    instructions: AppleIntelligenceBridge.systemInstructions
                )
                let options = GenerationOptions(
                    temperature: 0.1,
                    maximumResponseTokens: 700
                )
                do {
                    let response = try await session.respond(to: clamped, options: options)
                    let trimmed = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
                    if trimmed.isEmpty {
                        return ["available": false, "error": "Tomt svar fra Apple Intelligence"]
                    }
                    return [
                        "available": true,
                        "output": trimmed,
                        "modelName": AppleIntelligenceBridge.displayModelName,
                    ]
                } catch {
                    return ["available": false, "error": error.localizedDescription]
                }
            }
            #endif
            return ["available": false, "error": AppleIntelligenceState.unsupportedOs.rawValue]
        }
    }

    private let queue = InferenceSerialQueue()

    public init() {}

    public static func detectState() -> AppleIntelligenceState {
        #if targetEnvironment(simulator)
        return .deviceNotEligible
        #else
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            let model = SystemLanguageModel.default
            switch model.availability {
            case .available:
                let supportsDa =
                    model.supportsLocale(Locale(identifier: "da_DK"))
                    || model.supportsLocale(Locale(identifier: "da"))
                return supportsDa ? .available : .unsupportedLocale
            case .unavailable(let reason):
                switch reason {
                case .deviceNotEligible:
                    return .deviceNotEligible
                case .appleIntelligenceNotEnabled:
                    return .notEnabled
                case .modelNotReady:
                    return .modelNotReady
                @unknown default:
                    return .deviceNotEligible
                }
            }
        }
        #endif
        return .unsupportedOs
        #endif
    }

    public func runPrompt(_ prompt: String, isBackgroundSync: Bool) async -> [String: Any] {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return ["available": false, "error": "Tom prompt"]
        }
        guard !isBackgroundSync else {
            return ["available": false, "error": "Baggrundssynk bruger hurtig Dansk Hybrid"]
        }
        let state = Self.detectState()
        guard state == .available else {
            return ["available": false, "error": state.rawValue]
        }
        return await queue.execute(prompt: trimmed)
    }
}
