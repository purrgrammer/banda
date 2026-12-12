package app.banda

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The shell's answer to the app's pages: a page the app handed over, sealed; any other path under `/page`, nothing. */
class PagesTest {
    private val page = mapOf("content-security-policy" to "sandbox allow-scripts; default-src 'none'")
    private val inert = mapOf("content-security-policy" to "sandbox; default-src 'none'")

    @Test fun aPageTheAppHandedOverIsAnsweredWithTheHeadersThatSealIt() {
        val pages = Pages(Pages.Frames(page, inert))
        pages.store("/page/a1/2", "<p>é</p>")
        val answer = pages.answer("/page/a1/2")!!
        assertEquals(200, answer.status)
        assertEquals(page, answer.headers)
        assertArrayEquals("<p>é</p>".toByteArray(Charsets.UTF_8), answer.body)
        assertEquals("text/html", answer.mimeType)
        assertEquals("utf-8", answer.encoding)
        assertTrue(pages.served("/page/a1/2"))
    }

    @Test fun anyOtherPageIsAnsweredWithNothingAndTheAppsFilesAreNotTouched() {
        val pages = Pages(Pages.Frames(page, inert))
        pages.store("/page/a1/2", "<p>a</p>")
        for (path in listOf("/page/a1/3", "/page", "/page/")) {
            val answer = pages.answer(path)!!
            assertEquals(404, answer.status)
            assertEquals(inert, answer.headers)
            assertEquals(0, answer.body.size)
            assertFalse(pages.served(path))
        }
        // a path written another way is still a page's, and answered by what the app wrote, not what it decodes to
        assertEquals(404, pages.answer("/page/a1/2", "/%70age/a1/2")!!.status)
        assertNull(pages.answer("/"))
        assertNull(pages.answer("/index.html"))
        assertNull(pages.answer("/pages/a1/2"))
        assertThrows(IllegalArgumentException::class.java) { pages.store("/a1/2", "<p>a</p>") }
    }

    @Test fun aPageHandedOverButNeverAskedForIsNotServed() {
        // the web view's client never asked for it (not installed): the app is told, and shows the page inline
        val pages = Pages(Pages.Frames(page, inert))
        pages.store("/page/a1/2", "<p>a</p>")
        assertFalse(pages.served("/page/a1/2"))
        pages.answer("/page/a1/3")
        assertFalse(pages.served("/page/a1/2"))
        pages.answer("/page/a1/2")
        assertTrue(pages.served("/page/a1/2"))
    }

    @Test fun withoutTheHeadersNoPageIsKeptAndEveryPageIsAnsweredWithNothing() {
        val pages = Pages(null)
        assertThrows(IllegalStateException::class.java) { pages.store("/page/a1/2", "<p>a</p>") }
        assertFalse(pages.served("/page/a1/2"))
        val answer = pages.answer("/page/a1/2")!!
        assertEquals(404, answer.status)
        assertEquals(0, answer.body.size)
    }

    @Test fun theShellKeepsThePagesHandedOverLast() {
        val pages = Pages(Pages.Frames(page, inert))
        for (n in 0..Pages.KEPT) pages.store("/page/a/$n", "$n")
        // handed over again, the first is among the last
        pages.store("/page/a/1", "1")
        pages.store("/page/a/${Pages.KEPT + 1}", "next")
        for (n in 0..Pages.KEPT + 1) pages.answer("/page/a/$n")
        assertFalse(pages.served("/page/a/0"))
        assertFalse(pages.served("/page/a/2"))
        assertTrue(pages.served("/page/a/1"))
        assertTrue(pages.served("/page/a/${Pages.KEPT + 1}"))
    }
}
