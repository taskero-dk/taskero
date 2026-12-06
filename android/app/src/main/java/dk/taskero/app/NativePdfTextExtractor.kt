package dk.taskero.app

import android.content.Context
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.encryption.InvalidPasswordException
import com.tom_roush.pdfbox.text.PDFTextStripper
import com.tom_roush.pdfbox.text.TextPosition
import java.io.ByteArrayInputStream
import java.io.StringWriter
import kotlin.math.max
import kotlin.math.min

/**
 * Extracts embedded text per PDF page via PdfBox-Android, falling back to an
 * OCR callback for pages without enough native text or unreadable PDFs.
 */
object NativePdfTextExtractor {
    const val MAX_PDF_PAGES = 8
    const val MIN_DENSE_CHARS_PER_PAGE = 24
    const val ENGINE_PDFBOX = "PDFBox"
    const val ENGINE_PDFBOX_AND_MLKIT = "PDFBox + ML Kit"
    const val ENGINE_MLKIT = "ML Kit OCR"

    @Volatile
    private var resourceLoaderInitialized = false

    data class PdfExtractionResult(
        val ok: Boolean,
        val text: String,
        val pages: Int,
        val engine: String,
        val usedNative: Boolean,
        val usedOcr: Boolean,
        val usedFallback: Boolean = false,
        val error: String? = null,
    )

    fun ensureInitialized(context: Context?) {
        if (resourceLoaderInitialized || context == null) return
        synchronized(this) {
            if (resourceLoaderInitialized) return
            try {
                val appContext = context.applicationContext ?: context
                PDFBoxResourceLoader.init(appContext)
                if (PDFBoxResourceLoader.isReady()) {
                    resourceLoaderInitialized = true
                }
            } catch (_: Throwable) {
                // Plain JVM unit tests may run without Android Context/AssetManager resources.
            }
        }
    }

    fun countDenseChars(text: String): Int = text.count { !it.isWhitespace() }

    fun selectEngine(usedNative: Boolean, usedOcr: Boolean): String = when {
        usedNative && usedOcr -> ENGINE_PDFBOX_AND_MLKIT
        usedNative -> ENGINE_PDFBOX
        else -> ENGINE_MLKIT
    }

    internal fun normalizePageText(raw: String): String {
        val unified = raw.replace("\r\n", "\n").replace('\r', '\n')
        val trimmedLines = unified.split('\n').map { it.trimEnd() }
        val collapsed = ArrayList<String>(trimmedLines.size)
        var blankRun = 0
        for (line in trimmedLines) {
            if (line.isEmpty()) {
                blankRun += 1
                if (blankRun <= 1 && collapsed.isNotEmpty()) {
                    collapsed.add("")
                }
            } else {
                blankRun = 0
                collapsed.add(line)
            }
        }
        while (collapsed.isNotEmpty() && collapsed.last().isEmpty()) {
            collapsed.removeAt(collapsed.lastIndex)
        }
        return collapsed.joinToString("\n").trim()
    }

    private fun failedExtraction(
        engine: String,
        usedFallback: Boolean,
        error: String,
    ) = PdfExtractionResult(
        ok = false,
        text = "",
        pages = 0,
        engine = engine,
        usedNative = false,
        usedOcr = false,
        usedFallback = usedFallback,
        error = error,
    )

    fun extractText(
        bytes: ByteArray,
        maxPages: Int = MAX_PDF_PAGES,
        minDenseCharsPerPage: Int = MIN_DENSE_CHARS_PER_PAGE,
        fallbackPageCount: () -> Int = { 0 },
        ocrPage: (Int) -> String = { "" },
    ): PdfExtractionResult {
        if (bytes.isEmpty()) {
            return runFullOcrFallback(maxPages, fallbackPageCount, ocrPage, "Tom PDF-fil")
        }

        val document = try {
            ByteArrayInputStream(bytes).use { stream -> PDDocument.load(stream) }
        } catch (_: InvalidPasswordException) {
            return failedExtraction(ENGINE_PDFBOX, usedFallback = false, error = "PDF-filen er beskyttet med adgangskode")
        } catch (err: Exception) {
            return runFullOcrFallback(maxPages, fallbackPageCount, ocrPage, err.message ?: "PDF-læsning fejlede")
        }

        return document.use { doc ->
            val totalPages = doc.numberOfPages
            if (totalPages <= 0) {
                return@use runFullOcrFallback(maxPages, fallbackPageCount, ocrPage, "PDF-dokumentet indeholder ingen sider")
            }

            val inspectCount = minOf(totalPages, maxPages.coerceAtLeast(1))
            val pageTexts = ArrayList<String>(inspectCount)
            var usedNative = false
            var usedOcr = false
            val stripper = ColumnAwarePdfTextStripper()

            for (idx in 0 until inspectCount) {
                val rawPageText = try {
                    stripper.extractSinglePage(doc, idx + 1)
                } catch (_: Exception) {
                    ""
                }
                val normalized = normalizePageText(rawPageText)
                if (countDenseChars(normalized) >= minDenseCharsPerPage) {
                    usedNative = true
                    pageTexts.add(normalized)
                } else {
                    usedOcr = true
                    val recognized = try { ocrPage(idx).trim() } catch (_: Exception) { "" }
                    if (recognized.isNotEmpty()) pageTexts.add(recognized)
                }
            }

            PdfExtractionResult(
                ok = true,
                text = pageTexts.joinToString("\n\n"),
                pages = inspectCount,
                engine = selectEngine(usedNative, usedOcr),
                usedNative = usedNative,
                usedOcr = usedOcr,
                usedFallback = false,
            )
        }
    }

    private fun runFullOcrFallback(
        maxPages: Int,
        fallbackPageCount: () -> Int,
        ocrPage: (Int) -> String,
        failureReason: String,
    ): PdfExtractionResult {
        val rawCount = try {
            fallbackPageCount()
        } catch (err: Exception) {
            return failedExtraction(ENGINE_MLKIT, usedFallback = true, error = err.message?.takeIf { it.isNotBlank() } ?: failureReason)
        }
        val count = minOf(rawCount.coerceAtLeast(0), maxPages.coerceAtLeast(1))
        if (count <= 0) {
            return failedExtraction(ENGINE_MLKIT, usedFallback = true, error = failureReason)
        }
        val pageTexts = ArrayList<String>(count)
        for (idx in 0 until count) {
            val recognized = try { ocrPage(idx).trim() } catch (_: Exception) { "" }
            if (recognized.isNotEmpty()) pageTexts.add(recognized)
        }
        return PdfExtractionResult(
            ok = true,
            text = pageTexts.joinToString("\n\n"),
            pages = count,
            engine = ENGINE_MLKIT,
            usedNative = false,
            usedOcr = true,
            usedFallback = true,
        )
    }

    private data class WordSpan(val xStart: Float, val xEnd: Float, val text: String)

    /**
     * Captures PdfBox word bounding boxes per visual line and de-interleaves
     * true multi-line two-column blocks (reading left column before right column).
     */
    private class ColumnAwarePdfTextStripper : PDFTextStripper() {
        private val currentLine = mutableListOf<WordSpan>()
        private val capturedLines = mutableListOf<List<WordSpan>>()
        private var currentPageWidth = 595f

        init {
            sortByPosition = true
            suppressDuplicateOverlappingText = true
            lineSeparator = "\n"
        }

        fun extractSinglePage(doc: PDDocument, pageNumber: Int): String {
            startPage = pageNumber
            endPage = pageNumber
            capturedLines.clear()
            currentLine.clear()
            writeText(doc, StringWriter())
            return layoutLines(capturedLines, currentPageWidth)
        }

        override fun processPage(page: PDPage) {
            val box = page.cropBox ?: page.mediaBox
            val rawW = box?.width ?: 595f
            val rot = ((page.rotation % 360) + 360) % 360
            currentPageWidth = if (rot == 90 || rot == 270) (box?.height ?: rawW) else rawW
            if (currentPageWidth <= 0f) currentPageWidth = 595f
            super.processPage(page)
        }

        override fun writeString(text: String, textPositions: MutableList<TextPosition>) {
            val clean = text.trim()
            if (clean.isNotEmpty() && textPositions.isNotEmpty()) {
                val minX = textPositions.minOf { it.xDirAdj }
                val maxX = textPositions.maxOf { it.xDirAdj + it.widthDirAdj }
                currentLine.add(WordSpan(minX, maxX, clean))
            }
            super.writeString(text, textPositions)
        }

        override fun writeLineSeparator() {
            flushLine()
            super.writeLineSeparator()
        }

        override fun writePageEnd() {
            flushLine()
            super.writePageEnd()
        }

        private fun flushLine() {
            if (currentLine.isNotEmpty()) {
                capturedLines.add(currentLine.sortedBy { it.xStart })
                currentLine.clear()
            } else if (capturedLines.isNotEmpty() && capturedLines.last().isNotEmpty()) {
                capturedLines.add(emptyList())
            }
        }
    }

    private fun layoutLines(lines: List<List<WordSpan>>, pageWidth: Float): String {
        if (lines.isEmpty()) return ""
        val w = if (pageWidth > 0f) pageWidth else 595f
        val minGap = max(20f, w * 0.035f)
        val gutterMinX = w * 0.40f
        val gutterMaxX = w * 0.60f
        val out = ArrayList<String>(lines.size + 4)

        var i = 0
        while (i < lines.size) {
            val split = findCentralSplit(lines[i], minGap, gutterMinX, gutterMaxX)
            if (split == null) {
                out.add(joinSpans(lines[i], minGap))
                i += 1
                continue
            }

            var leftEdge = split.first
            var rightEdge = split.second
            val leftCol = mutableListOf<String>()
            val rightCol = mutableListOf<String>()
            var dualRows = 0
            var endIdx = i

            var j = i
            while (j < lines.size) {
                val cur = lines[j]
                if (cur.isEmpty()) {
                    if (leftCol.lastOrNull()?.isNotEmpty() == true) leftCol.add("")
                    if (rightCol.lastOrNull()?.isNotEmpty() == true) rightCol.add("")
                    endIdx = j++
                    continue
                }
                val curSplit = findCentralSplit(cur, minGap, gutterMinX, gutterMaxX)
                if (curSplit != null) {
                    val nextLeft = max(leftEdge, curSplit.first)
                    val nextRight = min(rightEdge, curSplit.second)
                    if (nextRight - nextLeft < 16f) break
                    leftEdge = nextLeft
                    rightEdge = nextRight
                    val gutterMid = (leftEdge + rightEdge) / 2f
                    leftCol.add(joinSpans(cur.filter { it.xEnd <= gutterMid }, minGap))
                    rightCol.add(joinSpans(cur.filter { it.xStart >= gutterMid }, minGap))
                    dualRows += 1
                    endIdx = j++
                } else {
                    val x0 = cur.first().xStart
                    val x1 = cur.last().xEnd
                    if (x1 <= rightEdge - 8f && x1 <= w * 0.56f) {
                        leftCol.add(joinSpans(cur, minGap))
                        endIdx = j++
                    } else if (x0 >= leftEdge + 8f && x0 >= w * 0.42f) {
                        rightCol.add(joinSpans(cur, minGap))
                        endIdx = j++
                    } else break
                }
            }

            val leftNonBlank = leftCol.filter { it.isNotEmpty() }
            val rightNonBlank = rightCol.filter { it.isNotEmpty() }
            val isKeyValue = leftNonBlank.count { it.endsWith(":") } >= max(2, leftNonBlank.size / 2) ||
                leftNonBlank.all { it.length <= 16 && !it.contains(' ') }
            if (dualRows >= 2 && leftNonBlank.size >= 3 && rightNonBlank.size >= 3 && !isKeyValue) {
                out.addAll(trimBlankEdges(leftCol))
                out.add("")
                out.addAll(trimBlankEdges(rightCol))
                i = endIdx + 1
            } else {
                out.add(joinSpans(lines[i], minGap))
                i += 1
            }
        }
        return out.joinToString("\n")
    }

    private fun findCentralSplit(
        spans: List<WordSpan>,
        minGap: Float,
        gutterMinX: Float,
        gutterMaxX: Float,
    ): Pair<Float, Float>? {
        if (spans.size < 2) return null
        var bestGap = -1f
        var bestPair: Pair<Float, Float>? = null
        for (k in 0 until spans.size - 1) {
            val lEnd = spans[k].xEnd
            val rStart = spans[k + 1].xStart
            val gap = rStart - lEnd
            if (gap >= minGap && lEnd <= gutterMaxX && rStart >= gutterMinX && gap > bestGap) {
                bestGap = gap
                bestPair = lEnd to rStart
            }
        }
        return bestPair
    }

    private fun joinSpans(spans: List<WordSpan>, wideGap: Float): String = buildString {
        for (idx in spans.indices) {
            if (idx > 0) append(if (spans[idx].xStart - spans[idx - 1].xEnd >= wideGap) "    " else " ")
            append(spans[idx].text)
        }
    }

    private fun trimBlankEdges(lines: List<String>): List<String> {
        var start = 0
        var end = lines.size
        while (start < end && lines[start].isEmpty()) start += 1
        while (end > start && lines[end - 1].isEmpty()) end -= 1
        return lines.subList(start, end)
    }
}
