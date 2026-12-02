package dk.taskero.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class WordPieceTokenizerTest {
    private data class ParityVector(
        val text: String,
        val inputIds: IntArray,
        val attentionMask: IntArray,
    )

    private fun resolveVocabFile(): File {
        val candidates = listOf(
            File("src/main/assets/models/vocab.txt"),
            File("app/src/main/assets/models/vocab.txt"),
        )
        return candidates.firstOrNull { it.isFile }
            ?: error("vocab.txt not found from ${File(".").absolutePath}")
    }

    private fun readParityVectorsText(): String {
        val stream = javaClass.classLoader?.getResourceAsStream("onnx/tokenizer_parity_vectors.json")
        if (stream != null) return stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        val candidates = listOf(
            File("src/test/resources/onnx/tokenizer_parity_vectors.json"),
            File("app/src/test/resources/onnx/tokenizer_parity_vectors.json"),
        )
        val file = candidates.firstOrNull { it.isFile }
            ?: error("tokenizer_parity_vectors.json not found from ${File(".").absolutePath}")
        return file.readText(Charsets.UTF_8)
    }

    private fun parseJsonString(raw: String, startIdx: Int): Pair<String, Int> {
        var i = startIdx + 1
        val sb = StringBuilder()
        while (i < raw.length) {
            val ch = raw[i]
            if (ch == '"') return sb.toString() to (i + 1)
            if (ch == '\\' && i + 1 < raw.length) {
                val esc = raw[i + 1]
                when (esc) {
                    '"', '\\', '/' -> { sb.append(esc); i += 2 }
                    'b' -> { sb.append('\b'); i += 2 }
                    'f' -> { sb.append('\u000C'); i += 2 }
                    'n' -> { sb.append('\n'); i += 2 }
                    'r' -> { sb.append('\r'); i += 2 }
                    't' -> { sb.append('\t'); i += 2 }
                    'u' -> {
                        val hex = raw.substring(i + 2, i + 6)
                        sb.append(hex.toInt(16).toChar())
                        i += 6
                    }
                    else -> { sb.append(esc); i += 2 }
                }
            } else {
                sb.append(ch)
                i += 1
            }
        }
        error("Unterminated JSON string")
    }

    private fun parseIntArrayField(objStr: String, key: String): IntArray {
        val marker = "\"$key\":"
        val idx = objStr.indexOf(marker)
        require(idx >= 0) { "Missing $key" }
        val open = objStr.indexOf('[', idx + marker.length)
        val close = objStr.indexOf(']', open)
        val body = objStr.substring(open + 1, close).trim()
        if (body.isEmpty()) return IntArray(0)
        return body.split(',').map { it.trim().toInt() }.toIntArray()
    }

    private fun parseParityVectors(raw: String): List<ParityVector> {
        val vectors = ArrayList<ParityVector>()
        var idx = 0
        while (true) {
            val start = raw.indexOf("\"text\":", idx)
            if (start < 0) break
            val qStart = raw.indexOf('"', start + 7)
            val (text, afterText) = parseJsonString(raw, qStart)
            val nextStart = raw.indexOf("\"text\":", afterText).let { if (it < 0) raw.length else it }
            val slice = raw.substring(start, nextStart)
            vectors.add(
                ParityVector(
                    text = text,
                    inputIds = parseIntArrayField(slice, "inputIds"),
                    attentionMask = parseIntArrayField(slice, "attentionMask"),
                ),
            )
            idx = afterText
        }
        return vectors
    }

    @Test
    fun matchesHuggingFaceAelaectraVectorsBitForBit() {
        val tokenizer = resolveVocabFile().inputStream().use { WordPieceTokenizer.fromVocabStream(it) }
        assertEquals(0, tokenizer.padId)
        assertEquals(1, tokenizer.unkId)
        assertEquals(2, tokenizer.clsId)
        assertEquals(3, tokenizer.sepId)

        val vectors = parseParityVectors(readParityVectorsText())
        assertTrue("Expected at least 15 parity vectors", vectors.size >= 15)

        for ((index, vec) in vectors.withIndex()) {
            val actualIds = tokenizer.tokenizeIds(vec.text, maxLength = 96)
            assertArrayEquals("Token ID mismatch at vector #$index: ${vec.text}", vec.inputIds, actualIds)
            val batch = tokenizer.encodeBatch(listOf(vec.text), maxLength = 96)
            assertArrayEquals(
                "Attention mask mismatch at vector #$index",
                vec.attentionMask.map { it.toLong() }.toLongArray(),
                batch.attentionMask,
            )
        }
    }

    @Test
    fun handlesBatchPaddingAndEmptyInputSafely() {
        val tokenizer = resolveVocabFile().inputStream().use { WordPieceTokenizer.fromVocabStream(it) }
        val emptyBatch = tokenizer.encodeBatch(emptyList())
        assertEquals(0, emptyBatch.batchSize)
        assertEquals(0, emptyBatch.seqLength)

        val batch = tokenizer.encodeBatch(listOf("Husk regntøj", "Æbletræer i Østergade på Åboulevarden"))
        assertEquals(2, batch.batchSize)
        assertTrue(batch.seqLength <= 96)
        assertEquals(batch.batchSize * batch.seqLength, batch.inputIds.size)
    }
}
