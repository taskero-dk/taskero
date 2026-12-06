package dk.taskero.app

import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream

class PdfNativeTextExtractionTest {

    private data class PdfTextRun(
        val x: Int,
        val y: Int,
        val text: String,
    )

    private fun escapePdfLiteral(text: String): String = buildString {
        for (ch in text) {
            when (ch) {
                '\\' -> append("\\\\")
                '(' -> append("\\(")
                ')' -> append("\\)")
                else -> append(ch)
            }
        }
    }

    private fun buildMinimalPdf(pages: List<List<PdfTextRun>>): ByteArray {
        val out = ByteArrayOutputStream()
        val offsets = mutableListOf<Int>()

        fun writeAscii(s: String) {
            out.write(s.toByteArray(Charsets.ISO_8859_1))
        }

        fun beginObj(id: Int) {
            offsets.add(out.size())
            writeAscii("$id 0 obj\n")
        }

        writeAscii("%PDF-1.4\n")

        // Object 1: Catalog, Object 2: Pages, Object 3: Helvetica WinAnsi font
        val pageCount = pages.size
        val firstPageObjId = 4

        beginObj(1)
        writeAscii("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

        beginObj(2)
        val kids = (0 until pageCount).joinToString(" ") { "${firstPageObjId + it * 2} 0 R" }
        writeAscii("<< /Type /Pages /Kids [ $kids ] /Count $pageCount >>\nendobj\n")

        beginObj(3)
        writeAscii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n")

        for (i in pages.indices) {
            val pageObjId = firstPageObjId + i * 2
            val contentObjId = pageObjId + 1
            val streamText = buildString {
                for (run in pages[i]) {
                    append("BT /F1 12 Tf 1 0 0 1 ${run.x} ${run.y} Tm (${escapePdfLiteral(run.text)}) Tj ET\n")
                }
            }
            val streamBytes = streamText.toByteArray(Charsets.ISO_8859_1)

            beginObj(pageObjId)
            writeAscii(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] " +
                    "/Resources << /Font << /F1 3 0 R >> >> /Contents $contentObjId 0 R >>\nendobj\n",
            )

            beginObj(contentObjId)
            writeAscii("<< /Length ${streamBytes.size} >>\nstream\n")
            out.write(streamBytes)
            writeAscii("\nendstream\nendobj\n")
        }

        val xrefOffset = out.size()
        val totalObjs = offsets.size + 1
        writeAscii("xref\n0 $totalObjs\n")
        writeAscii("0000000000 65535 f \n")
        for (offset in offsets) {
            writeAscii(String.format("%010d 00000 n \n", offset))
        }
        writeAscii("trailer\n<< /Size $totalObjs /Root 1 0 R >>\nstartxref\n$xrefOffset\n%%EOF\n")
        return out.toByteArray()
    }

    @Test
    fun `extracts native Danish text and column spacing without invoking OCR fallback`() {
        val pdfBytes = buildMinimalPdf(
            listOf(
                listOf(
                    PdfTextRun(50, 760, "UGEBREV 3.B - Æblehaven Skole"),
                    PdfTextRun(50, 720, "Mandag: Tur til Øresund"),
                    PdfTextRun(320, 720, "Torsdag: Åben svømmehal"),
                    PdfTextRun(50, 690, "Husk madpakke, drikkedunk og gummistøvler på fredag."),
                ),
            ),
        )
        val ocrCalls = mutableListOf<Int>()
        val result = NativePdfTextExtractor.extractText(
            bytes = pdfBytes,
            fallbackPageCount = { error("Should not query fallbackPageCount on valid PDF") },
            ocrPage = { idx ->
                ocrCalls.add(idx)
                "SHOULD NOT BE CALLED"
            },
        )

        assertTrue("Expected ok=true, got error=${result.error}", result.ok)
        assertTrue("Expected usedNative=true, text=${result.text}", result.usedNative)
        assertFalse(result.usedOcr)
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX, result.engine)
        assertEquals(1, result.pages)
        assertTrue(ocrCalls.isEmpty())
        assertTrue(NativePdfTextExtractor.countDenseChars(result.text) >= 24)

        val lines = result.text.lines()
        assertEquals(3, lines.size)
        assertEquals("UGEBREV 3.B - Æblehaven Skole", lines[0])
        assertTrue(lines[1].contains("Mandag: Tur til Øresund"))
        assertTrue(lines[1].contains("Torsdag: Åben svømmehal"))
        assertEquals("Husk madpakke, drikkedunk og gummistøvler på fredag.", lines[2])
    }

    @Test
    fun `caps extraction cleanly at 8 pages on a 10-page PDF`() {
        val pages = (1..10).map { pageNum ->
            listOf(
                PdfTextRun(50, 760, "Side $pageNum: Ugeplan og huskeliste til hele klassen i denne uge."),
            )
        }
        val pdfBytes = buildMinimalPdf(pages)
        val result = NativePdfTextExtractor.extractText(bytes = pdfBytes)

        assertTrue(result.ok)
        assertEquals(8, result.pages)
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX, result.engine)
        assertTrue(result.text.contains("Side 1:"))
        assertTrue(result.text.contains("Side 8:"))
        assertFalse(result.text.contains("Side 9:"))
        assertFalse(result.text.contains("Side 10:"))
    }

    @Test
    fun `uses per-page OCR fallback on low-density pages while preserving native pages`() {
        val pdfBytes = buildMinimalPdf(
            listOf(
                listOf(PdfTextRun(50, 760, "Kære forældre, husk regntøj og ekstra sokker i morgen.")),
                listOf(PdfTextRun(50, 760, "Side 2")), // < 24 dense chars -> triggers OCR
                emptyList(), // blank/image-only page -> triggers OCR
            ),
        )
        val ocrRequested = mutableListOf<Int>()
        val result = NativePdfTextExtractor.extractText(
            bytes = pdfBytes,
            ocrPage = { idx ->
                ocrRequested.add(idx)
                when (idx) {
                    1 -> "Scannet seddel: Tur til skoven kl. 09:00"
                    2 -> "Bilag side 3: Medbring drikkedunk"
                    else -> ""
                }
            },
        )

        assertTrue(result.ok)
        assertEquals(3, result.pages)
        assertTrue(result.usedNative)
        assertTrue(result.usedOcr)
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX_AND_MLKIT, result.engine)
        assertEquals(listOf(1, 2), ocrRequested)
        assertEquals(
            listOf(
                "Kære forældre, husk regntøj og ekstra sokker i morgen.",
                "Scannet seddel: Tur til skoven kl. 09:00",
                "Bilag side 3: Medbring drikkedunk",
            ).joinToString("\n\n"),
            result.text,
        )
    }

    @Test
    fun `falls back cleanly on corrupt or unreadable PDF bytes without throwing`() {
        val corruptBytes = "%PDF-1.4\n%%%corrupted xref garbage%%%".toByteArray(Charsets.UTF_8)

        val noRendererResult = NativePdfTextExtractor.extractText(bytes = corruptBytes)
        assertFalse(noRendererResult.ok)
        assertTrue(noRendererResult.usedFallback)
        assertEquals(0, noRendererResult.pages)

        val withRendererResult = NativePdfTextExtractor.extractText(
            bytes = corruptBytes,
            fallbackPageCount = { 2 },
            ocrPage = { idx -> "Fallback side ${idx + 1}" },
        )
        assertTrue(withRendererResult.ok)
        assertTrue(withRendererResult.usedFallback)
        assertFalse(withRendererResult.usedNative)
        assertTrue(withRendererResult.usedOcr)
        assertEquals(2, withRendererResult.pages)
        assertEquals(NativePdfTextExtractor.ENGINE_MLKIT, withRendererResult.engine)
        assertEquals("Fallback side 1\n\nFallback side 2", withRendererResult.text)

        val emptyResult = NativePdfTextExtractor.extractText(bytes = ByteArray(0))
        assertFalse(emptyResult.ok)
        assertTrue(emptyResult.usedFallback)
        assertEquals(0, emptyResult.pages)
    }

    @Test
    fun `respects 24 non-whitespace threshold and extracts PDDocument Helvetica PDFs cleanly`() {
        NativePdfTextExtractor.ensureInitialized(null)

        val docBytes = ByteArrayOutputStream().use { baos ->
            PDDocument().use { doc ->
                val page1 = PDPage()
                doc.addPage(page1)
                PDPageContentStream(doc, page1).use { cs ->
                    cs.beginText()
                    cs.setFont(PDType1Font.HELVETICA, 12f)
                    cs.newLineAtOffset(50f, 740f)
                    cs.showText("12345678901234567890123") // exactly 23 dense chars -> OCR fallback
                    cs.endText()
                }
                val page2 = PDPage()
                doc.addPage(page2)
                PDPageContentStream(doc, page2).use { cs ->
                    cs.beginText()
                    cs.setFont(PDType1Font.HELVETICA, 12f)
                    cs.newLineAtOffset(50f, 740f)
                    cs.showText("1234 5678 9012 3456 7890 1234") // 24 dense chars -> native
                    cs.endText()
                }
                doc.save(baos)
            }
            baos.toByteArray()
        }

        val ocrPages = mutableListOf<Int>()
        val result = NativePdfTextExtractor.extractText(
            bytes = docBytes,
            ocrPage = { idx ->
                ocrPages.add(idx)
                "OCR side ${idx + 1}"
            },
        )
        assertTrue(result.ok)
        assertEquals(listOf(0), ocrPages)
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX_AND_MLKIT, result.engine)
        assertEquals("OCR side 1\n\n1234 5678 9012 3456 7890 1234", result.text)

        // All-OCR path when every page has < 24 dense chars
        val scannedOnlyPdf = buildMinimalPdf(listOf(emptyList()))
        val scannedRes = NativePdfTextExtractor.extractText(
            bytes = scannedOnlyPdf,
            ocrPage = { "Kun scannet tekst" },
        )
        assertTrue(scannedRes.ok)
        assertFalse(scannedRes.usedNative)
        assertTrue(scannedRes.usedOcr)
        assertEquals(NativePdfTextExtractor.ENGINE_MLKIT, scannedRes.engine)
        assertEquals("Kun scannet tekst", scannedRes.text)
    }

    @Test
    fun `de-interleaves multi-line two-column tables while keeping key-value rows intact`() {
        val twoColPdf = buildMinimalPdf(
            listOf(
                listOf(
                    PdfTextRun(45, 780, "Ugeplan uge 49 - 2.A"),
                    PdfTextRun(50, 740, "Mandag 30/11"),
                    PdfTextRun(315, 740, "Torsdag 3/12"),
                    PdfTextRun(50, 720, "Dansk og matematik i klassen."),
                    PdfTextRun(315, 720, "Skovtur kl. 09:00 med madpakke."),
                    PdfTextRun(50, 700, "Tirsdag 1/12"),
                    PdfTextRun(315, 700, "Fredag 4/12"),
                    PdfTextRun(50, 680, "Byttet rundt på dansk og"),
                    PdfTextRun(315, 680, "Adventshygge i 2.A."),
                    PdfTextRun(50, 665, "design."),
                    PdfTextRun(315, 665, "Skal medbringe saks og limstift."),
                    PdfTextRun(45, 625, "Alle tider gælder hele ugen for klassen."),
                ),
            ),
        )
        val res = NativePdfTextExtractor.extractText(bytes = twoColPdf)
        assertTrue(res.ok)
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX, res.engine)
        val idxTirsdag = res.text.indexOf("Tirsdag 1/12")
        val idxDesign = res.text.indexOf("design.")
        val idxTorsdag = res.text.indexOf("Torsdag 3/12")
        val idxDansk = res.text.indexOf("Dansk og matematik")
        val idxSkovtur = res.text.indexOf("Skovtur kl. 09:00")
        val idxSaks = res.text.indexOf("Skal medbringe saks")
        assertTrue(
            "Left column (including short wrapped words) should precede right column: ${res.text}",
            idxDansk in 0 until idxTirsdag && idxTirsdag < idxDesign && idxDesign < idxTorsdag && idxTorsdag < idxSkovtur && idxSkovtur < idxSaks,
        )

        val keyValuePdf = buildMinimalPdf(
            listOf(
                listOf(
                    PdfTextRun(50, 740, "Dato:"),
                    PdfTextRun(240, 740, "Lørdag d. 12/12 kl. 13:00-16:00"),
                    PdfTextRun(50, 720, "Mødested:"),
                    PdfTextRun(240, 720, "Skolegården ved hovedindgangen"),
                    PdfTextRun(50, 700, "Frist:"),
                    PdfTextRun(240, 700, "Svar senest fredag til læreren"),
                ),
            ),
        )
        val kvRes = NativePdfTextExtractor.extractText(bytes = keyValuePdf)
        assertTrue(kvRes.ok)
        assertTrue("Key-value lines must stay paired: ${kvRes.text}", kvRes.text.lines().any { it.contains("Dato:") && it.contains("Lørdag d. 12/12") })
    }

    @Test
    fun `rejects password-encrypted PDFs cleanly and handles throwing fallback callbacks`() {
        val encrypted = ByteArrayOutputStream().use { baos ->
            PDDocument().use { doc ->
                val p = PDPage()
                doc.addPage(p)
                PDPageContentStream(doc, p).use { cs ->
                    cs.beginText()
                    cs.setFont(PDType1Font.HELVETICA, 12f)
                    cs.newLineAtOffset(50f, 740f)
                    cs.showText("Beskyttet skolebesked med adgangskode")
                    cs.endText()
                }
                val policy = StandardProtectionPolicy("owner", "user", AccessPermission())
                policy.encryptionKeyLength = 128
                doc.protect(policy)
                doc.save(baos)
            }
            baos.toByteArray()
        }
        var fallbackInvoked = false
        val encRes = NativePdfTextExtractor.extractText(
            bytes = encrypted,
            fallbackPageCount = {
                fallbackInvoked = true
                1
            },
        )
        assertFalse(encRes.ok)
        assertFalse("Password PDF must not trigger renderer fallback", fallbackInvoked)
        assertEquals("PDF-filen er beskyttet med adgangskode", encRes.error)

        val truncated = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog".toByteArray(Charsets.UTF_8)
        val throwingFallbackRes = NativePdfTextExtractor.extractText(
            bytes = truncated,
            fallbackPageCount = { throw SecurityException("Cannot open truncated PDF") },
        )
        assertFalse(throwingFallbackRes.ok)
        assertTrue(throwingFallbackRes.usedFallback)
        assertEquals("Cannot open truncated PDF", throwingFallbackRes.error)
    }
}
