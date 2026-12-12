package app.banda

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import java.io.ByteArrayInputStream

/**
 * The app's pages (DESIGN.md "The app"), answered as the browser's service worker answers them (`web/public/sw.js`):
 * the shell has no worker, so its web view answers `/page/<artifact>/<version>` itself, with the document the app
 * handed it for that path under the headers that seal it, and any other path under `/page` with nothing. The headers
 * are the worker's, as the build wrote them (`frames.json`, `FRAMES` in web/vite.config.ts); without them the shell
 * takes no page, and the app shows the page where its scripts cannot run, and says so.
 */
internal class Pages(private val frames: Frames?) {
    /** The headers of a page's answer and of anything else's. */
    class Frames(val page: Map<String, String>, val inert: Map<String, String>)

    class Answer(val status: Int, val headers: Map<String, String>, val body: ByteArray) {
        /** What the web view is told the body is, whatever it makes of the headers: a document, in UTF-8. */
        val mimeType = "text/html"
        val encoding = "utf-8"
    }

    private class Held(val document: ByteArray) {
        var answered = false
    }

    private val held = LinkedHashMap<String, Held>()

    /** Keep the document for `path`, as the app wrote it, and let go of the oldest beyond `KEPT`. */
    @Synchronized
    fun store(path: String, document: String) {
        require(isPage(path)) { "not a page's path: $path" }
        checkNotNull(frames) { "this build has no headers to seal a page with" }
        held.remove(path)
        held[path] = Held(document.toByteArray(Charsets.UTF_8))
        while (held.size > KEPT) held.remove(held.keys.first())
    }

    /**
     * Whether a frame at `path` was answered with the page the app handed over: only what answers says so, so a web
     * view whose client never asks (`PageClient` not installed) serves nothing, and the app says so.
     */
    @Synchronized
    fun served(path: String): Boolean = frames != null && held[path]?.answered == true

    /**
     * What answers a request for `path` on the app's own origin (`encoded` as the request wrote it): a page the app
     * handed over, nothing for any other path under `/page`, and null for the app's own files.
     */
    @Synchronized
    fun answer(path: String, encoded: String = path): Answer? {
        if (!isPage(path)) return null
        val page = held[encoded]
        if (frames != null && page != null) {
            page.answered = true
            return Answer(200, frames.page, page.document)
        }
        return Answer(404, frames?.inert.orEmpty(), ByteArray(0))
    }

    companion object {
        /** How many pages the shell keeps: the ones handed over last, since every framing hands its page over again. */
        const val KEPT = 32

        fun isPage(path: String) = path == "/page" || path.startsWith("/page/")
    }
}

/** Capacitor's web view client, with the app's pages answered before its own files (`Pages`). */
internal class PageClient(bridge: Bridge, private val pages: Pages) : BridgeWebViewClient(bridge) {
    private val local = Uri.parse(bridge.localUrl)

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.scheme == local.scheme && url.authority == local.authority) {
            val answer = pages.answer(url.path.orEmpty(), url.encodedPath.orEmpty())
            if (answer != null) {
                val reason = if (answer.status == 200) "OK" else "Not Found"
                return WebResourceResponse(answer.mimeType, answer.encoding, answer.status, reason, answer.headers, ByteArrayInputStream(answer.body))
            }
        }
        return super.shouldInterceptRequest(view, request)
    }
}
