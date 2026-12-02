package dk.taskero.app

import java.io.InputStream

/**
 * Pure-Kotlin HuggingFace-compatible cased WordPiece tokenizer (`do_lower_case = false`)
 * for `Maltehb/aelaectra-danish-electra-small-cased` with zero `android.*` dependencies.
 */
class WordPieceTokenizer(
    private val vocab: Map<String, Int>,
    private val maxInputCharsPerWord: Int = 100,
) {
    val padId: Int = vocab["[PAD]"] ?: 0
    val unkId: Int = vocab["[UNK]"] ?: 1
    val clsId: Int = vocab["[CLS]"] ?: 2
    val sepId: Int = vocab["[SEP]"] ?: 3

    data class EncodedBatch(
        val inputIds: LongArray,
        val attentionMask: LongArray,
        val tokenTypeIds: LongArray,
        val batchSize: Int,
        val seqLength: Int,
    )

    companion object {
        fun fromVocabStream(stream: InputStream): WordPieceTokenizer {
            val map = HashMap<String, Int>(33_000)
            stream.bufferedReader(Charsets.UTF_8).use { reader ->
                var idx = 0
                var line = reader.readLine()
                while (line != null) {
                    val token = line.trimEnd('\r')
                    if (token.isNotEmpty() || idx == 0) {
                        map[token] = idx
                    }
                    idx += 1
                    line = reader.readLine()
                }
            }
            return WordPieceTokenizer(map)
        }

        private fun isWhitespace(cp: Int): Boolean {
            if (cp == ' '.code || cp == '\t'.code || cp == '\n'.code || cp == '\r'.code) return true
            return Character.getType(cp) == Character.SPACE_SEPARATOR.toInt()
        }

        private fun isControl(cp: Int): Boolean {
            if (cp == '\t'.code || cp == '\n'.code || cp == '\r'.code) return false
            val t = Character.getType(cp)
            return t == Character.CONTROL.toInt() ||
                t == Character.FORMAT.toInt() ||
                t == Character.PRIVATE_USE.toInt() ||
                t == Character.SURROGATE.toInt() ||
                t == Character.UNASSIGNED.toInt()
        }

        private fun isChineseChar(cp: Int): Boolean {
            return (cp in 0x4E00..0x9FFF) ||
                (cp in 0x3400..0x4DBF) ||
                (cp in 0x20000..0x2A6DF) ||
                (cp in 0x2A700..0x2B73F) ||
                (cp in 0x2B740..0x2B81F) ||
                (cp in 0x2B820..0x2CEAF) ||
                (cp in 0xF900..0xFAFF) ||
                (cp in 0x2F800..0x2FA1F)
        }

        private fun isPunctuation(cp: Int): Boolean {
            if ((cp in 33..47) || (cp in 58..64) || (cp in 91..96) || (cp in 123..126)) {
                return true
            }
            val t = Character.getType(cp)
            return t == Character.DASH_PUNCTUATION.toInt() ||
                t == Character.START_PUNCTUATION.toInt() ||
                t == Character.END_PUNCTUATION.toInt() ||
                t == Character.CONNECTOR_PUNCTUATION.toInt() ||
                t == Character.OTHER_PUNCTUATION.toInt() ||
                t == Character.INITIAL_QUOTE_PUNCTUATION.toInt() ||
                t == Character.FINAL_QUOTE_PUNCTUATION.toInt()
        }
    }

    fun tokenizeIds(text: String, maxLength: Int = 96): IntArray {
        val cleaned = cleanAndPadCjk(text)
        val preTokens = splitOnWhitespaceAndPunct(cleaned)
        val wpIds = ArrayList<Int>(preTokens.size + 8)
        val limit = (maxLength - 2).coerceAtLeast(0)
        for (word in preTokens) {
            if (wpIds.size >= limit) break
            appendWordPieceIds(word, wpIds, limit)
        }
        val len = wpIds.size + 2
        val out = IntArray(len)
        out[0] = clsId
        for (i in wpIds.indices) {
            out[i + 1] = wpIds[i]
        }
        out[len - 1] = sepId
        return out
    }

    fun encodeBatch(texts: List<String>, maxLength: Int = 96): EncodedBatch {
        val batchSize = texts.size
        if (batchSize == 0) {
            return EncodedBatch(LongArray(0), LongArray(0), LongArray(0), 0, 0)
        }
        val seqs = texts.map { tokenizeIds(it, maxLength) }
        val seqLen = seqs.maxOf { it.size }.coerceAtLeast(1)
        val inputIds = LongArray(batchSize * seqLen) { padId.toLong() }
        val attentionMask = LongArray(batchSize * seqLen)
        val tokenTypeIds = LongArray(batchSize * seqLen)
        for (row in seqs.indices) {
            val ids = seqs[row]
            val base = row * seqLen
            for (col in ids.indices) {
                inputIds[base + col] = ids[col].toLong()
                attentionMask[base + col] = 1L
            }
        }
        return EncodedBatch(inputIds, attentionMask, tokenTypeIds, batchSize, seqLen)
    }

    private fun cleanAndPadCjk(text: String): String {
        val sb = StringBuilder(text.length + 8)
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            i += Character.charCount(cp)
            if (cp == 0 || cp == 0xFFFD || isControl(cp)) continue
            if (isWhitespace(cp)) {
                sb.append(' ')
            } else if (isChineseChar(cp)) {
                sb.append(' ').appendCodePoint(cp).append(' ')
            } else {
                sb.appendCodePoint(cp)
            }
        }
        return sb.toString()
    }

    private fun splitOnWhitespaceAndPunct(cleaned: String): List<String> {
        val out = ArrayList<String>(32)
        val cur = StringBuilder()
        var i = 0
        while (i < cleaned.length) {
            val cp = cleaned.codePointAt(i)
            val charLen = Character.charCount(cp)
            i += charLen
            if (cp == ' '.code) {
                if (cur.isNotEmpty()) {
                    out.add(cur.toString())
                    cur.setLength(0)
                }
            } else if (isPunctuation(cp)) {
                if (cur.isNotEmpty()) {
                    out.add(cur.toString())
                    cur.setLength(0)
                }
                out.add(String(Character.toChars(cp)))
            } else {
                cur.appendCodePoint(cp)
            }
        }
        if (cur.isNotEmpty()) out.add(cur.toString())
        return out
    }

    private fun appendWordPieceIds(word: String, dest: MutableList<Int>, limit: Int) {
        if (word.codePointCount(0, word.length) > maxInputCharsPerWord) {
            dest.add(unkId)
            return
        }
        var start = 0
        val subIds = ArrayList<Int>(4)
        var isBad = false
        while (start < word.length) {
            var end = word.length
            var matchedId: Int? = null
            while (start < end) {
                val sub = if (start == 0) {
                    word.substring(start, end)
                } else {
                    "##" + word.substring(start, end)
                }
                val id = vocab[sub]
                if (id != null) {
                    matchedId = id
                    break
                }
                val prevCp = word.codePointBefore(end)
                end -= Character.charCount(prevCp)
            }
            if (matchedId == null) {
                isBad = true
                break
            }
            subIds.add(matchedId)
            start = end
        }
        if (isBad) {
            if (dest.size < limit) dest.add(unkId)
        } else {
            for (id in subIds) {
                if (dest.size >= limit) break
                dest.add(id)
            }
        }
    }
}
