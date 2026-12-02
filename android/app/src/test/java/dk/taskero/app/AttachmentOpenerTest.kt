package dk.taskero.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class AttachmentOpenerTest {
    @Test
    fun validatesOnlyNonLoginAulaMediaHttpsUrls() {
        assertTrue(AttachmentOpener.isAllowedAulaMediaUrl("https://media-prod.aula.dk/1001/200/demo-invite.jpg"))
        assertTrue(AttachmentOpener.isAllowedAulaMediaUrl("https://www.aula.dk/api/v25/?method=media.get"))
        assertFalse(AttachmentOpener.isAllowedAulaMediaUrl("https://login.aula.dk/simplesaml"))
        assertFalse(AttachmentOpener.isAllowedAulaMediaUrl("http://media-prod.aula.dk/file.jpg"))
        assertFalse(AttachmentOpener.isAllowedAulaMediaUrl("https://docs.google.com/document/d/123"))
        assertFalse(AttachmentOpener.isAllowedAulaMediaUrl("https://evil-aula.dk/file.jpg"))
    }

    @Test
    fun detectsCloudFrontAccessDeniedXmlPayloads() {
        val xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Error><Code>AccessDenied</Code><Message>Access denied</Message></Error>"
        assertTrue(AttachmentOpener.looksLikeAccessDeniedXml(xml.toByteArray(Charsets.UTF_8)))
        assertFalse(AttachmentOpener.looksLikeAccessDeniedXml(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte())))
        assertFalse(AttachmentOpener.looksLikeAccessDeniedXml("%PDF-1.7\n...".toByteArray(Charsets.US_ASCII)))
    }

    @Test
    fun detectsMimeTypesFromMagicBytesAndExtensions() {
        val jpegBytes = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte())
        val pdfBytes = "%PDF-1.5\n".toByteArray(Charsets.US_ASCII)
        val pngBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A)
        assertEquals("image/jpeg", AttachmentOpener.detectMimeType("bilag", jpegBytes))
        assertEquals("application/pdf", AttachmentOpener.detectMimeType("seddel", pdfBytes))
        assertEquals("image/png", AttachmentOpener.detectMimeType("skema", pngBytes))
        assertEquals(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            AttachmentOpener.detectMimeType("Ugebrev.docx", byteArrayOf(0x50, 0x4B)),
        )
    }

    @Test
    fun sanitizesFileNamesAndPrunesOldCachedAttachments() {
        assertEquals("IMG_8355.jpeg", AttachmentOpener.sanitizeFileName("../dir/IMG_8355.jpeg", "image/jpeg"))
        assertEquals("invitation.pdf", AttachmentOpener.sanitizeFileName("...invitation", "application/pdf"))

        val tempDir = createTempDirectory("taskero-att-test-").toFile()
        try {
            val payload = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0x00)
            for (i in 1..23) {
                AttachmentOpener.writeCachedAttachment(tempDir, "file_$i.jpg", "image/jpeg", payload)
            }
            val files = File(tempDir, "aula_attachments").listFiles()?.toList() ?: emptyList()
            assertEquals(20, files.size)
            val saved = File(tempDir, "aula_attachments/file_23.jpg")
            assertTrue(saved.isFile)
            assertArrayEquals(payload, saved.readBytes())
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
