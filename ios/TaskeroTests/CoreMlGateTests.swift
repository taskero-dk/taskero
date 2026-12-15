import Foundation
import XCTest
@testable import Taskero

final class CoreMlGateTests: XCTestCase {
    private func makeTestTokenizer() -> WordPieceTokenizer {
        let tokens = [
            "[PAD]", "[UNK]", "[CLS]", "[SEP]",
            "Taskero", "Husk", "at", "med", "##bringe",
            "regn", "##tøj", "i", "morgen", "!", ",",
            "på", "æøå", "skole", "##n", "a", "b", "中",
        ]
        return WordPieceTokenizer(vocabText: tokens.joined(separator: "\n"))
    }

    func testWordPieceTokenizerCasedDanishPunctuationAndCjk() {
        let tok = makeTestTokenizer()
        XCTAssertEqual(tok.padId, 0)
        XCTAssertEqual(tok.unkId, 1)
        XCTAssertEqual(tok.clsId, 2)
        XCTAssertEqual(tok.sepId, 3)

        // Exact subword split + punctuation separation:
        // [CLS]=2, Husk=5, at=6, med=7, ##bringe=8, regn=9, ##tøj=10, i=11, morgen=12, !=13, [SEP]=3
        let ids = tok.tokenizeIds("Husk at medbringe regntøj i morgen!", maxLength: 96)
        XCTAssertEqual(ids, [2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 3])

        // Cased lookup preserves exact case and maps unknown words to [UNK]
        let casedIds = tok.tokenizeIds("Taskero TASKERO æøå", maxLength: 96)
        XCTAssertEqual(casedIds, [2, 4, 1, 16, 3])

        // Entire word with missing continuation subword falls back to [UNK]
        let missingSub = tok.tokenizeIds("skolexyz", maxLength: 96)
        XCTAssertEqual(missingSub, [2, 1, 3])

        // Overly long words (> 100 scalars) become [UNK]
        let longWord = String(repeating: "a", count: 105)
        XCTAssertEqual(tok.tokenizeIds(longWord, maxLength: 96), [2, 1, 3])

        // CJK character is isolated cleanly with spaces
        let cjkIds = tok.tokenizeIds("a中b", maxLength: 96)
        XCTAssertEqual(cjkIds, [2, 19, 21, 20, 3])

        // Truncation respects maxLength including [CLS] and [SEP]
        let truncated = tok.tokenizeIds("Husk at medbringe regntøj", maxLength: 5)
        XCTAssertEqual(truncated, [2, 5, 6, 7, 3])
    }

    func testWordPieceEncodeBatchPaddingAndFixedSeqLen() {
        let tok = makeTestTokenizer()
        let dynBatch = tok.encodeBatch(["at", "Husk regntøj"], maxLength: 16, padToMaxLength: false)
        XCTAssertEqual(dynBatch.batchSize, 2)
        XCTAssertEqual(dynBatch.seqLen, 5) // [CLS], Husk, regn, ##tøj, [SEP]
        XCTAssertEqual(Array(dynBatch.inputIds[0..<5]), [2, 6, 3, 0, 0])
        XCTAssertEqual(Array(dynBatch.attentionMask[0..<5]), [1, 1, 1, 0, 0])
        XCTAssertEqual(Array(dynBatch.inputIds[5..<10]), [2, 5, 9, 10, 3])
        XCTAssertEqual(Array(dynBatch.attentionMask[5..<10]), [1, 1, 1, 1, 1])
        XCTAssertTrue(dynBatch.tokenTypeIds.allSatisfy { $0 == 0 })

        let fixedBatch = tok.encodeBatch(["at"], maxLength: 8, padToMaxLength: true)
        XCTAssertEqual(fixedBatch.seqLen, 8)
        XCTAssertEqual(fixedBatch.inputIds, [2, 6, 3, 0, 0, 0, 0, 0])
        XCTAssertEqual(fixedBatch.attentionMask, [1, 1, 1, 0, 0, 0, 0, 0])

        let emptyBatch = tok.encodeBatch([], maxLength: 8, padToMaxLength: false)
        XCTAssertEqual(emptyBatch.batchSize, 0)
        XCTAssertEqual(emptyBatch.seqLen, 0)
        XCTAssertTrue(emptyBatch.inputIds.isEmpty)
    }

    func testSoftmaxNumericStabilityAndBuildScoreDict() throws {
        let probs = CoreMlGateEngine.softmax([1000.0, 1002.0, 999.0, 998.0])
        XCTAssertEqual(probs.count, 4)
        let sum = probs.reduce(0, +)
        XCTAssertEqual(sum, 1.0, accuracy: 1e-6)
        XCTAssertGreaterThan(probs[1], probs[0])
        XCTAssertGreaterThan(probs[0], probs[2])
        XCTAssertGreaterThan(probs[2], probs[3])

        let score = CoreMlGateEngine.buildScoreDict(
            logits: [0.1, 3.4, 0.2, -0.5],
            labels: ["stoej", "pakke", "opgave", "aendring"]
        )
        XCTAssertEqual(score["label"] as? String, "pakke")
        let conf = try XCTUnwrap(score["confidence"] as? Double)
        XCTAssertGreaterThan(conf, 0.85)
        let probsDict = try XCTUnwrap(score["probs"] as? [String: Double])
        XCTAssertEqual(probsDict.count, 4)
        XCTAssertNotNil(probsDict["stoej"])
        XCTAssertNotNil(probsDict["aendring"])
    }

    func testCoreMlGateFailsClosedGracefullyWhenUnbundled() throws {
        let engine = CoreMlGateEngine(bundle: Bundle(for: Self.self))
        XCTAssertFalse(engine.isAssetPresent())

        let status = engine.getStatusDict()
        XCTAssertTrue(JSONSerialization.isValidJSONObject(status))
        XCTAssertEqual(status["available"] as? Bool, false)
        XCTAssertEqual(status["ready"] as? Bool, false)
        XCTAssertEqual(status["backend"] as? String, "CoreML")
        XCTAssertEqual(status["version"] as? Int, 7)
        XCTAssertEqual(status["noiseThreshold"] as? Double ?? 0, 0.80, accuracy: 1e-6)
        XCTAssertEqual(status["rescueThreshold"] as? Double ?? 0, 0.99, accuracy: 1e-6)
        XCTAssertTrue(status["modelId"] is NSNull)

        let classify = engine.classifyBatch(["Husk drikkedunk og skiftetøj i morgen"])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(classify))
        XCTAssertEqual(classify["available"] as? Bool, false)
        XCTAssertEqual(classify["backend"] as? String, "CoreML")
        let results = classify["results"] as? [Any]
        XCTAssertEqual(results?.count, 0)
    }

    func testBridgeDispatcherRoutesOnnxGateMethodsToCoreMlEngine() throws {
        let services = TaskeroNativeServices()
        let dispatcher = TaskeroBridgeDispatcher(services: services, uiHost: nil, webViewProvider: { nil })
        let hasBundledModel = services.gateEngine.isAssetPresent()

        let status = dispatcher.executeSyncMethod(method: "getOnnxGateStatus", args: [:]) as? [String: Any]
        XCTAssertEqual(status?["backend"] as? String, "CoreML")
        XCTAssertEqual(status?["version"] as? Int, 7)
        XCTAssertEqual(status?["available"] as? Bool, hasBundledModel)

        let classify = dispatcher.executeSyncMethod(
            method: "classifySentencesOnnx",
            args: [
                "texts": [
                    "Husk regntøj og gummistøvler på fredag!",
                    "God weekend til jer alle sammen"
                ]
            ]
        ) as? [String: Any]
        XCTAssertEqual(classify?["backend"] as? String, "CoreML")
        XCTAssertEqual(classify?["available"] as? Bool, hasBundledModel)
        let results = try XCTUnwrap(classify?["results"] as? [[String: Any]])
        if hasBundledModel {
            XCTAssertEqual(results.count, 2)
            XCTAssertEqual(results[0]["label"] as? String, "pakke")
            XCTAssertEqual(results[1]["label"] as? String, "stoej")
        } else {
            XCTAssertEqual(results.count, 0)
        }

        let fallbackCoreMlInfo = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 17,
            physicalMemoryBytes: 6 * 1024 * 1024 * 1024,
            aiState: .unsupportedOs,
            coreMlModelId: "skole-gate-da-v7"
        )
        XCTAssertEqual(fallbackCoreMlInfo["modelFormat"] as? String, "onnx-gate")
        XCTAssertEqual(fallbackCoreMlInfo["backend"] as? String, "CoreML")
        XCTAssertEqual(fallbackCoreMlInfo["activeModelKey"] as? String, "skole-gate-da-v7")

        let aiPriorityInfo = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 26,
            physicalMemoryBytes: 8 * 1024 * 1024 * 1024,
            aiState: .available,
            coreMlModelId: "skole-gate-da-v7"
        )
        XCTAssertEqual(aiPriorityInfo["modelFormat"] as? String, "foundation-models")
        XCTAssertEqual(aiPriorityInfo["backend"] as? String, "ANE")
        XCTAssertEqual(aiPriorityInfo["activeModelKey"] as? String, AppleIntelligenceBridge.modelKey)

        let bgCoreMlInfo = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 26,
            physicalMemoryBytes: 8 * 1024 * 1024 * 1024,
            aiState: .available,
            coreMlModelId: "skole-gate-da-v7",
            isBackgroundSync: true
        )
        XCTAssertEqual(bgCoreMlInfo["modelFormat"] as? String, "onnx-gate")
        XCTAssertEqual(bgCoreMlInfo["backend"] as? String, "CoreML")
        XCTAssertEqual(bgCoreMlInfo["activeModelKey"] as? String, "skole-gate-da-v7")
    }
}
