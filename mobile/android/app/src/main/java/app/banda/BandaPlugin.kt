package app.banda

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.webkit.WebViewFeature
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import computer.iroh.BiStream
import computer.iroh.IrohAndroid
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * The app's `Banda` plugin (`web/src/lib/transport.ts`, `BandaPlugin`): the daemon's HTTP API over Iroh, as this
 * paired device. Each request is one HTTP/1.1 request on its own bi-stream; a stream (server-sent events) answers its
 * head, then its body as `chunk` events and one `end`. No token: the device's key, which the QUIC handshake proves, is
 * what the daemon lets in. Two rules from the spike hold on this side too: the request's send side is finished once it
 * is written, and a finished send side is never reset (stopping a stream stops its receive side instead).
 */
@CapacitorPlugin(name = "Banda")
class BandaPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var daemon: Daemon
    private lateinit var pages: Pages
    private val streams = ConcurrentHashMap<String, Running>()

    /** A `banda://pair` link the app was opened with, until the app pairs with it. */
    @Volatile private var link: String? = null

    private class Running(val job: Job, @Volatile var bi: BiStream? = null)

    /**
     * Only the app's own page may call the shell. Capacitor hears the main frame alone through a web message listener,
     * but on a WebView without one it falls back to a JavaScript interface that every frame can call, an artifact's
     * page too: there the shell answers nothing.
     */
    private var heard = false

    override fun load() {
        heard = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && !bridge.config.isUsingLegacyBridge
        if (!heard) Log.w(TAG, "this WebView lets any frame call the shell: the shell refuses")
        IrohAndroid.installAndroidContext(context)
        daemon = Daemon(context)
        link = pairingLink(activity?.intent)
        pages = Pages(frames())
        bridge.setWebViewClient(PageClient(bridge, pages))
    }

    /** The headers a frame is answered with, as the build wrote them; none when this build has no `frames.json`. */
    private fun frames(): Pages.Frames? = try {
        val json = JSONObject(context.assets.open("public/frames.json").bufferedReader().use { it.readText() })
        fun headers(kind: String) = json.getJSONObject(kind).let { o -> o.keys().asSequence().associateWith { o.getString(it) } }
        Pages.Frames(headers("page"), headers("inert"))
    } catch (error: Exception) {
        Log.w(TAG, "no headers to seal a page with: pages show without their scripts", error)
        null
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        val url = pairingLink(intent) ?: return
        link = url
        notifyListeners("link", JSObject().put("url", url))
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }

    private fun pairingLink(intent: Intent?): String? {
        val data = intent?.data ?: return null
        return if (data.scheme == "banda" && data.host == "pair") data.toString() else null
    }

    /** Where the shell stands: the daemon it is set to, this device's id and a name to suggest, a link opened with. */
    @PluginMethod
    fun state(call: PluginCall) {
        if (refused(call)) return
        scope.launch {
            try {
                val answer = JSObject()
                daemon.id()?.let { answer.put("daemon", it) }
                answer.put("device", daemon.device())
                answer.put("name", deviceName())
                link?.let { answer.put("link", it) }
                call.resolve(answer)
            } catch (error: Exception) {
                call.reject(error.message ?: "the shell could not read its state", error)
            }
        }
    }

    /** Try the daemon a pairing link's ticket names: requests go to it until it is kept or reverted. */
    @PluginMethod
    fun setDaemon(call: PluginCall) {
        if (refused(call)) return
        val ticket = call.getString("ticket") ?: return call.reject("a ticket is needed")
        scope.launch {
            try {
                daemon.use(ticket)
                link = null
                call.resolve()
            } catch (error: Exception) {
                call.reject("that code is not a banda pairing code", "TICKET", error)
            }
        }
    }

    /** Keep the daemon being tried: it approved this phone. */
    @PluginMethod
    fun keepDaemon(call: PluginCall) {
        if (refused(call)) return
        scope.launch {
            try {
                daemon.keep()
                call.resolve()
            } catch (error: Exception) {
                call.reject(error.message ?: "could not save the paired computer", error)
            }
        }
    }

    /** Stop trying a daemon: requests go to the saved one again. */
    @PluginMethod
    fun revertDaemon(call: PluginCall) {
        if (refused(call)) return
        scope.launch {
            try {
                for (running in streams.values) running.job.cancel()
                streams.clear()
                daemon.revert()
                call.resolve()
            } catch (error: Exception) {
                call.reject(error.message ?: "could not stop trying the computer", error)
            }
        }
    }

    /** Forget the daemon and this device's key: a revoked phone pairs again as a new device. */
    @PluginMethod
    fun forget(call: PluginCall) {
        if (refused(call)) return
        scope.launch {
            try {
                for (running in streams.values) running.job.cancel()
                streams.clear()
                daemon.forget()
                call.resolve()
            } catch (error: Exception) {
                call.reject(error.message ?: "could not forget this pairing", error)
            }
        }
    }

    @PluginMethod
    fun request(call: PluginCall) {
        if (refused(call)) return
        val method = call.getString("method") ?: "GET"
        val path = call.getString("path") ?: return call.reject("a path is needed")
        val headers = headersOf(call.getObject("headers"))
        val body = call.getString("body")?.let { Base64.decode(it, Base64.NO_WRAP) }
        scope.launch {
            var bi: BiStream? = null
            try {
                bi = send(method, path, headers, body)
                val recv = bi.recv()
                val response = Http.Response { recv.read(CHUNK) }
                val head = response.head()
                val bytes = response.all()
                call.resolve(
                    JSObject()
                        .put("status", head.status)
                        .put("headers", JSObject().apply { head.headers.forEach { (k, v) -> put(k, v) } })
                        .put("body", Base64.encodeToString(bytes, Base64.NO_WRAP)),
                )
            } catch (error: Exception) {
                reject(call, error)
            } finally {
                bi?.close()
            }
        }
    }

    @PluginMethod
    fun stream(call: PluginCall) {
        if (refused(call)) return
        val id = call.getString("id") ?: return call.reject("an id is needed")
        val path = call.getString("path") ?: return call.reject("a path is needed")
        val headers = headersOf(call.getObject("headers"))
        val job =
            scope.launch(start = CoroutineStart.LAZY) {
                var answered = false
                var bi: BiStream? = null
                try {
                    bi = send("GET", path, headers, null)
                    streams[id]?.bi = bi
                    val recv = bi.recv()
                    val response = Http.Response { recv.read(CHUNK) }
                    val head = response.head()
                    call.resolve(
                        JSObject()
                            .put("status", head.status)
                            .put("headers", JSObject().apply { head.headers.forEach { (k, v) -> put(k, v) } }),
                    )
                    answered = true
                    while (true) {
                        val piece = response.body() ?: break
                        if (piece.isEmpty()) continue
                        notifyListeners("chunk", JSObject().put("id", id).put("data", Base64.encodeToString(piece, Base64.NO_WRAP)))
                    }
                    if (streams.remove(id) != null) notifyListeners("end", JSObject().put("id", id))
                } catch (error: CancellationException) {
                    // cancelled by the app: it hears nothing more
                    if (!answered) call.reject("cancelled", "CANCELLED")
                } catch (error: Exception) {
                    if (!answered) {
                        streams.remove(id)
                        reject(call, error)
                    } else if (streams.remove(id) != null) {
                        notifyListeners("end", JSObject().put("id", id).put("error", error.message ?: "the stream broke"))
                    }
                } finally {
                    bi?.let { open ->
                        withContext(NonCancellable) {
                            // the request's send side finished long ago: stop reading, never reset
                            runCatching { open.recv().stop(0u) }
                        }
                        open.close()
                    }
                }
            }
        streams[id] = Running(job)
        job.start()
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        if (refused(call)) return
        val id = call.getString("id") ?: return call.reject("an id is needed")
        streams.remove(id)?.job?.cancel()
        call.resolve()
    }

    /**
     * Save a file where the owner chooses: the system's save sheet (a document to create), which every Android with a
     * documents provider has and which needs no storage permission. The web view downloads nothing by itself, so an
     * anchor with `download` does nothing here; the app brings the bytes instead. The sheet closed resolves
     * `saved: false`; a place the bytes could not be written to rejects (`SAVE`).
     */
    @PluginMethod
    fun saveFile(call: PluginCall) {
        if (refused(call)) return
        if (call.getString("body") == null) return call.reject("the file's bytes are needed")
        val type = call.getString("mimeType")?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type)
            .putExtra(Intent.EXTRA_TITLE, SaveName.of(call.getString("name")))
        try {
            startActivityForResult(call, intent, "saved")
        } catch (error: Exception) {
            call.reject("This phone has no app that saves files.", "SAVE", error)
        }
    }

    /** The save sheet's answer: where to write the bytes `saveFile` was called with, or nowhere. */
    @ActivityCallback
    private fun saved(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK) return call.resolve(JSObject().put("saved", false))
        val uri = result.data?.data ?: return call.reject("The save sheet chose no place for the file.", "SAVE")
        val body = call.getString("body") ?: return call.reject("the file's bytes are needed", "SAVE")
        scope.launch {
            try {
                val bytes = Base64.decode(body, Base64.NO_WRAP)
                val resolver = context.contentResolver
                // "wt" truncates a file the sheet let the owner replace; a provider without it takes "w"
                val out = runCatching { resolver.openOutputStream(uri, "wt") }.getOrNull()
                    ?: resolver.openOutputStream(uri, "w")
                    ?: throw IllegalStateException("the chosen place could not be opened")
                out.use {
                    it.write(bytes)
                    it.flush()
                }
                call.resolve(JSObject().put("saved", true))
            } catch (error: Exception) {
                call.reject("Couldn't write the file there: ${error.message ?: "the chosen place refused it"}.", "SAVE", error)
            }
        }
    }

    /** Keep a page the app is about to frame, for the web view to answer at its path (`Pages`). */
    @PluginMethod
    fun storePage(call: PluginCall) {
        if (refused(call)) return
        val path = call.getString("path") ?: return call.reject("a page's path is needed")
        val document = call.getString("document") ?: return call.reject("a page's document is needed")
        try {
            pages.store(path, document)
            call.resolve()
        } catch (error: Exception) {
            call.reject(error.message ?: "the shell could not keep the page", "PAGE", error)
        }
    }

    /** Whether the web view answers `path` with a page the app handed over. */
    @PluginMethod
    fun pageServed(call: PluginCall) {
        if (refused(call)) return
        val path = call.getString("path") ?: return call.reject("a page's path is needed")
        call.resolve(JSObject().put("served", pages.served(path)))
    }

    private fun refused(call: PluginCall): Boolean {
        if (heard) return false
        call.reject("this phone's Android System WebView is too old for banda: update it", "WEBVIEW")
        return true
    }

    /** Open a bi-stream, write the request whole and finish its send side: the daemon answers once it has it all. */
    private suspend fun send(method: String, path: String, headers: Map<String, String>, body: ByteArray?): BiStream {
        val bytes = Http.request(method, path, headers, body)
        val bi = daemon.open()
        try {
            val send = bi.send()
            var at = 0
            while (at < bytes.size) {
                val end = minOf(bytes.size, at + CHUNK.toInt())
                send.writeAll(bytes.copyOfRange(at, end))
                at = end
            }
            send.finish()
        } catch (error: Exception) {
            bi.close()
            throw error
        }
        Log.d(TAG, "$method ${path.substringBefore('?')}")
        return bi
    }

    /**
     * Unreachable or broken: the app tells them apart by the code. Neither says what this device is; the daemon's
     * answer to `GET /api/devices/pair` does.
     */
    private fun reject(call: PluginCall, error: Exception) {
        if (error is Daemon.Unreachable) call.reject(error.message, "UNREACHABLE", error)
        else call.reject(error.message ?: "the request broke", "BROKEN", error)
    }

    private fun headersOf(headers: JSObject?): Map<String, String> {
        if (headers == null) return emptyMap()
        val map = linkedMapOf<String, String>()
        for (name in headers.keys()) headers.getString(name)?.let { map[name] = it }
        return map
    }

    private fun deviceName(): String =
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() }
            ?: Build.MODEL

    companion object {
        private const val TAG = "banda"

        /** At most this much is read from a stream at once. */
        private val CHUNK = 64u * 1024u
    }
}
