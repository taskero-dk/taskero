import CoreML
import Foundation

/// Native iOS 17+ Core ML runner for the Danish school-noise classifier (`skole-gate`).
/// Fails closed gracefully (`available: false`, `backend: "CoreML"`) when `.mlmodelc` is unbundled.
public final class CoreMlGateEngine {
    private static let maxBatchSize = 32
    private static let defaultMaxLen = 96
    private static let defaultLabels = ["stoej", "pakke", "opgave", "aendring"]
    private static let defaultModelName = "SkoleGateV7"
    private static let defaultModelId = "skole-gate-da-v7"

    public struct MetaConfig {
        public let modelId: String
        public let version: Int
        public let iosModelName: String
        public let sizeBytes: Int
        public let maxLength: Int
        public let labels: [String]
        public let noiseThreshold: Double
        public let rescueThreshold: Double
    }

    private let bundle: Bundle
    private let lock = NSLock()
    private var metaConfig: MetaConfig?
    private var tokenizer: WordPieceTokenizer?
    private var mlModel: MLModel?
    private var lastLatencyMs: Int?
    private var lastError: String?

    public init(bundle: Bundle = .main) {
        self.bundle = bundle
    }

    public func isAssetPresent() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return isAssetPresentLocked(loadMetaLocked())
    }

    public func getStatusDict() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        let meta = loadMetaLocked()
        let present = isAssetPresentLocked(meta)
        let available = present && lastError == nil
        let modelIdVal: Any = present ? meta.modelId : NSNull()
        let latVal: Any = lastLatencyMs.map { $0 as Any } ?? NSNull()
        let errVal: Any = lastError.map { $0 as Any } ?? NSNull()
        return [
            "available": available,
            "ready": available,
            "modelId": modelIdVal,
            "version": meta.version,
            "sizeBytes": present ? meta.sizeBytes : 0,
            "backend": "CoreML",
            "noiseThreshold": meta.noiseThreshold,
            "rescueThreshold": meta.rescueThreshold,
            "lastLatencyMs": latVal,
            "error": errVal,
        ]
    }

    public func classifyBatch(_ texts: [String]) -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        let meta = loadMetaLocked()
        guard isAssetPresentLocked(meta) else {
            return [
                "available": false,
                "backend": "CoreML",
                "results": [],
            ]
        }
        if texts.isEmpty {
            return [
                "available": true,
                "backend": "CoreML",
                "modelId": meta.modelId,
                "latencyMs": 0,
                "noiseThreshold": meta.noiseThreshold,
                "rescueThreshold": meta.rescueThreshold,
                "results": [],
            ]
        }

        let startNs = DispatchTime.now().uptimeNanoseconds
        do {
            let (model, tok) = try ensureInitializedLocked(meta: meta)
            let padFixedSeqLen = detectFixedSeqLen(model: model, maxLen: meta.maxLength)
            var results: [[String: Any]] = []
            results.reserveCapacity(texts.count)

            var offset = 0
            while offset < texts.count {
                let end = min(offset + Self.maxBatchSize, texts.count)
                let slice = Array(texts[offset..<end])
                let encoded = tok.encodeBatch(
                    slice,
                    maxLength: padFixedSeqLen ?? meta.maxLength,
                    padToMaxLength: padFixedSeqLen != nil
                )
                let scores = try runInference(
                    model: model,
                    encoded: encoded,
                    labels: meta.labels
                )
                results.append(contentsOf: scores)
                offset = end
            }

            let elapsedMs = Int((DispatchTime.now().uptimeNanoseconds - startNs) / 1_000_000)
            lastLatencyMs = elapsedMs
            lastError = nil
            return [
                "available": true,
                "backend": "CoreML",
                "modelId": meta.modelId,
                "latencyMs": elapsedMs,
                "noiseThreshold": meta.noiseThreshold,
                "rescueThreshold": meta.rescueThreshold,
                "results": results,
            ]
        } catch {
            lastError = error.localizedDescription
            return [
                "available": false,
                "backend": "CoreML",
                "results": [],
                "error": error.localizedDescription,
            ]
        }
    }

    public static func softmax(_ logits: [Double]) -> [Double] {
        guard let maxVal = logits.max(), !logits.isEmpty else { return [] }
        let exps = logits.map { exp($0 - maxVal) }
        let sum = max(exps.reduce(0, +), 1e-12)
        return exps.map { $0 / sum }
    }

    public static func buildScoreDict(logits: [Double], labels: [String]) -> [String: Any] {
        let resolvedLabels = labels.isEmpty ? defaultLabels : labels
        let probs = softmax(logits)
        var bestIdx = 0
        for idx in 1..<probs.count where probs[idx] > probs[bestIdx] {
            bestIdx = idx
        }
        var probsDict: [String: Double] = [:]
        for (idx, label) in resolvedLabels.enumerated() {
            probsDict[label] = idx < probs.count ? probs[idx] : 0.0
        }
        let bestLabel = bestIdx < resolvedLabels.count ? resolvedLabels[bestIdx] : "stoej"
        let bestConf = bestIdx < probs.count ? probs[bestIdx] : 0.0
        return [
            "label": bestLabel,
            "confidence": bestConf,
            "probs": probsDict,
        ]
    }

    private func isAssetPresentLocked(_ meta: MetaConfig) -> Bool {
        findModelUrl(name: meta.iosModelName) != nil && findVocabUrl() != nil
    }

    private func ensureInitializedLocked(meta: MetaConfig) throws -> (MLModel, WordPieceTokenizer) {
        let tok: WordPieceTokenizer
        if let existingTok = tokenizer {
            tok = existingTok
        } else {
            guard let vocabUrl = findVocabUrl() else {
                throw NSError(domain: "CoreMlGateEngine", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: "vocab.txt ikke fundet i app bundle"
                ])
            }
            tok = try WordPieceTokenizer(vocabUrl: vocabUrl)
            tokenizer = tok
        }

        let model: MLModel
        if let existingModel = mlModel {
            model = existingModel
        } else {
            guard let modelUrl = findModelUrl(name: meta.iosModelName) else {
                throw NSError(domain: "CoreMlGateEngine", code: 2, userInfo: [
                    NSLocalizedDescriptionKey: "\(meta.iosModelName).mlmodelc ikke fundet i app bundle"
                ])
            }
            let config = MLModelConfiguration()
            config.computeUnits = .all
            model = try MLModel(contentsOf: modelUrl, configuration: config)
            mlModel = model
        }
        return (model, tok)
    }

    private func runInference(
        model: MLModel,
        encoded: WordPieceEncodedBatch,
        labels: [String]
    ) throws -> [[String: Any]] {
        let idsArray = try makeInt32Array(values: encoded.inputIds, rows: encoded.batchSize, cols: encoded.seqLen)
        let maskArray = try makeInt32Array(values: encoded.attentionMask, rows: encoded.batchSize, cols: encoded.seqLen)
        let typesArray = try makeInt32Array(values: encoded.tokenTypeIds, rows: encoded.batchSize, cols: encoded.seqLen)

        let provider = try MLDictionaryFeatureProvider(dictionary: [
            "input_ids": MLFeatureValue(multiArray: idsArray),
            "attention_mask": MLFeatureValue(multiArray: maskArray),
            "token_type_ids": MLFeatureValue(multiArray: typesArray),
        ])
        let output = try model.prediction(from: provider)
        guard let logitsArray = output.featureValue(for: "logits")?.multiArrayValue
            ?? output.featureNames.lazy.compactMap({ output.featureValue(for: $0)?.multiArrayValue }).first else {
            throw NSError(domain: "CoreMlGateEngine", code: 3, userInfo: [
                NSLocalizedDescriptionKey: "Core ML output mangler logits tensor"
            ])
        }

        let numLabels = logitsArray.shape.count >= 2 ? logitsArray.shape[1].intValue : labels.count
        var scores: [[String: Any]] = []
        scores.reserveCapacity(encoded.batchSize)
        for row in 0..<encoded.batchSize {
            var rowLogits: [Double] = []
            rowLogits.reserveCapacity(numLabels)
            for col in 0..<numLabels {
                let idx: [NSNumber] = logitsArray.shape.count >= 2
                    ? [NSNumber(value: row), NSNumber(value: col)]
                    : [NSNumber(value: col)]
                rowLogits.append(logitsArray[idx].doubleValue)
            }
            scores.append(Self.buildScoreDict(logits: rowLogits, labels: labels))
        }
        return scores
    }

    private func makeInt32Array(values: [Int32], rows: Int, cols: Int) throws -> MLMultiArray {
        let array = try MLMultiArray(shape: [NSNumber(value: rows), NSNumber(value: cols)], dataType: .int32)
        let ptr = array.dataPointer.assumingMemoryBound(to: Int32.self)
        values.withUnsafeBufferPointer { buf in
            if let base = buf.baseAddress {
                ptr.update(from: base, count: buf.count)
            }
        }
        return array
    }

    private func detectFixedSeqLen(model: MLModel, maxLen: Int) -> Int? {
        guard let constraint = model.modelDescription.inputDescriptionsByName["input_ids"]?.multiArrayConstraint,
              constraint.shape.count == 2 else {
            return nil
        }
        let dim1 = constraint.shape[1].intValue
        guard dim1 > 0 else { return nil }
        if constraint.shapeConstraint.type == .unspecified {
            return min(maxLen, dim1)
        }
        if constraint.shapeConstraint.type == .range {
            let ranges = constraint.shapeConstraint.sizeRangeForDimension
            if ranges.count > 1, ranges[1].rangeValue.length == 1 {
                return min(maxLen, ranges[1].rangeValue.location)
            }
        }
        return nil
    }

    private func findModelUrl(name: String) -> URL? {
        bundle.url(forResource: name, withExtension: "mlmodelc", subdirectory: "models")
            ?? bundle.url(forResource: name, withExtension: "mlmodelc")
    }

    private func findVocabUrl() -> URL? {
        bundle.url(forResource: "vocab", withExtension: "txt", subdirectory: "models")
            ?? bundle.url(forResource: "vocab", withExtension: "txt")
    }

    private func loadMetaLocked() -> MetaConfig {
        if let existing = metaConfig { return existing }
        let fallback = MetaConfig(
            modelId: Self.defaultModelId,
            version: 7,
            iosModelName: Self.defaultModelName,
            sizeBytes: 27_777_267,
            maxLength: Self.defaultMaxLen,
            labels: Self.defaultLabels,
            noiseThreshold: 0.80,
            rescueThreshold: 0.99
        )
        guard let url = bundle.url(forResource: "model_meta", withExtension: "json", subdirectory: "models")
            ?? bundle.url(forResource: "model_meta", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            metaConfig = fallback
            return fallback
        }
        let labelsArr = json["labels"] as? [String]
        let resolvedLabels = (labelsArr?.count == 4) ? labelsArr! : Self.defaultLabels
        let loaded = MetaConfig(
            modelId: json["modelId"] as? String ?? Self.defaultModelId,
            version: json["version"] as? Int ?? 7,
            iosModelName: json["iosModelName"] as? String ?? Self.defaultModelName,
            sizeBytes: json["sizeBytes"] as? Int ?? 27_777_267,
            maxLength: json["maxLength"] as? Int ?? Self.defaultMaxLen,
            labels: resolvedLabels,
            noiseThreshold: json["noiseThreshold"] as? Double ?? 0.80,
            rescueThreshold: json["rescueThreshold"] as? Double ?? 0.99
        )
        metaConfig = loaded
        return loaded
    }
}
