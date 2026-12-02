import Foundation

public struct WordPieceEncodedBatch {
    public let batchSize: Int
    public let seqLen: Int
    public let inputIds: [Int32]
    public let attentionMask: [Int32]
    public let tokenTypeIds: [Int32]
}

/// Pure Swift cased WordPiece tokenizer (`do_lower_case = false`) matching Android `WordPieceTokenizer.kt`.
public final class WordPieceTokenizer {
    private static let maxCharsPerWord = 100
    private static let unkToken = "[UNK]"
    private static let padToken = "[PAD]"
    private static let clsToken = "[CLS]"
    private static let sepToken = "[SEP]"

    private let vocab: [String: Int32]
    public let padId: Int32
    public let unkId: Int32
    public let clsId: Int32
    public let sepId: Int32

    public convenience init(vocabUrl: URL) throws {
        let text = try String(contentsOf: vocabUrl, encoding: .utf8)
        self.init(vocabText: text)
    }

    public init(vocabText: String) {
        var map: [String: Int32] = [:]
        var lines = vocabText.components(separatedBy: "\n")
        if lines.last == "" {
            lines.removeLast()
        }
        map.reserveCapacity(lines.count)
        for (idx, rawLine) in lines.enumerated() {
            let token = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
            if !token.isEmpty || idx == 0 {
                map[token] = Int32(idx)
            }
        }
        self.vocab = map
        self.padId = map[Self.padToken] ?? 0
        self.unkId = map[Self.unkToken] ?? 1
        self.clsId = map[Self.clsToken] ?? 2
        self.sepId = map[Self.sepToken] ?? 3
    }

    public func tokenizeIds(_ text: String, maxLength: Int = 96) -> [Int32] {
        let contentBudget = max(0, maxLength - 2)
        var subwordIds: [Int32] = []
        subwordIds.reserveCapacity(min(contentBudget, 32))

        for word in basicTokenize(text) {
            if subwordIds.count >= contentBudget { break }
            for id in wordpieceTokenize(word) {
                subwordIds.append(id)
                if subwordIds.count >= contentBudget { break }
            }
        }

        var ids: [Int32] = []
        ids.reserveCapacity(subwordIds.count + 2)
        ids.append(clsId)
        ids.append(contentsOf: subwordIds)
        ids.append(sepId)
        return ids
    }

    public func encodeBatch(
        _ texts: [String],
        maxLength: Int = 96,
        padToMaxLength: Bool = false
    ) -> WordPieceEncodedBatch {
        if texts.isEmpty {
            return WordPieceEncodedBatch(
                batchSize: 0,
                seqLen: 0,
                inputIds: [],
                attentionMask: [],
                tokenTypeIds: []
            )
        }
        let tokenized = texts.map { tokenizeIds($0, maxLength: maxLength) }
        let longest = tokenized.map(\.count).max() ?? 0
        let seqLen = padToMaxLength ? max(1, maxLength) : max(1, min(maxLength, longest))
        let batchSize = texts.count
        let total = batchSize * seqLen

        var inputIds = [Int32](repeating: padId, count: total)
        var attentionMask = [Int32](repeating: 0, count: total)
        let tokenTypeIds = [Int32](repeating: 0, count: total)

        for (rowIdx, rowTokens) in tokenized.enumerated() {
            let rowOffset = rowIdx * seqLen
            let limit = min(rowTokens.count, seqLen)
            for colIdx in 0..<limit {
                inputIds[rowOffset + colIdx] = rowTokens[colIdx]
                attentionMask[rowOffset + colIdx] = 1
            }
        }

        return WordPieceEncodedBatch(
            batchSize: batchSize,
            seqLen: seqLen,
            inputIds: inputIds,
            attentionMask: attentionMask,
            tokenTypeIds: tokenTypeIds
        )
    }

    private func basicTokenize(_ text: String) -> [String] {
        let cleaned = cleanAndPadCjk(text)
        var outputTokens: [String] = []
        for wsToken in cleaned.split(separator: " ", omittingEmptySubsequences: true) {
            outputTokens.append(contentsOf: splitOnPunctuation(String(wsToken)))
        }
        return outputTokens
    }

    private func cleanAndPadCjk(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        out.reserveCapacity(text.unicodeScalars.count)
        for scalar in text.unicodeScalars {
            let cp = scalar.value
            if cp == 0 || cp == 0xFFFD || Self.isControl(scalar) {
                continue
            }
            if Self.isWhitespace(scalar) {
                out.append(" ")
            } else if Self.isCjk(cp) {
                out.append(" ")
                out.append(scalar)
                out.append(" ")
            } else {
                out.append(scalar)
            }
        }
        return String(out)
    }

    private func splitOnPunctuation(_ token: String) -> [String] {
        var result: [String] = []
        var current = String.UnicodeScalarView()
        for scalar in token.unicodeScalars {
            if Self.isPunctuation(scalar) {
                if !current.isEmpty {
                    result.append(String(current))
                    current.removeAll(keepingCapacity: true)
                }
                result.append(String(scalar))
            } else {
                current.append(scalar)
            }
        }
        if !current.isEmpty {
            result.append(String(current))
        }
        return result
    }

    private func wordpieceTokenize(_ token: String) -> [Int32] {
        let scalars = Array(token.unicodeScalars)
        if scalars.isEmpty { return [] }
        if scalars.count > Self.maxCharsPerWord { return [unkId] }

        var subIds: [Int32] = []
        var start = 0
        while start < scalars.count {
            var end = scalars.count
            var matchedId: Int32?
            while start < end {
                var piece = String(String.UnicodeScalarView(scalars[start..<end]))
                if start > 0 {
                    piece = "##" + piece
                }
                if let id = vocab[piece] {
                    matchedId = id
                    break
                }
                end -= 1
            }
            guard let id = matchedId else {
                return [unkId]
            }
            subIds.append(id)
            start = end
        }
        return subIds
    }

    private static func isWhitespace(_ scalar: Unicode.Scalar) -> Bool {
        if scalar == " " || scalar == "\t" || scalar == "\n" || scalar == "\r" {
            return true
        }
        return scalar.properties.generalCategory == .spaceSeparator
    }

    private static func isControl(_ scalar: Unicode.Scalar) -> Bool {
        if scalar == "\t" || scalar == "\n" || scalar == "\r" {
            return false
        }
        let cat = scalar.properties.generalCategory
        return cat == .control || cat == .format || cat == .privateUse || cat == .surrogate || cat == .unassigned
    }

    private static func isPunctuation(_ scalar: Unicode.Scalar) -> Bool {
        let cp = scalar.value
        if (cp >= 33 && cp <= 47) ||
            (cp >= 58 && cp <= 64) ||
            (cp >= 91 && cp <= 96) ||
            (cp >= 123 && cp <= 126) {
            return true
        }
        switch scalar.properties.generalCategory {
        case .connectorPunctuation, .dashPunctuation, .openPunctuation,
             .closePunctuation, .initialPunctuation, .finalPunctuation,
             .otherPunctuation:
            return true
        default:
            return false
        }
    }

    private static func isCjk(_ cp: UInt32) -> Bool {
        (cp >= 0x4E00 && cp <= 0x9FFF) ||
            (cp >= 0x3400 && cp <= 0x4DBF) ||
            (cp >= 0x20000 && cp <= 0x2A6DF) ||
            (cp >= 0x2A700 && cp <= 0x2B73F) ||
            (cp >= 0x2B740 && cp <= 0x2B81F) ||
            (cp >= 0x2B820 && cp <= 0x2CEAF) ||
            (cp >= 0xF900 && cp <= 0xFAFF) ||
            (cp >= 0x2F800 && cp <= 0x2FA1F)
    }
}
