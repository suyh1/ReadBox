package io.github.suyh1.readbox

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.widget.Toast
import java.io.File
import java.util.UUID
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession.PromptDelegate.FilePrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.TextView
import android.widget.Button
import android.widget.LinearLayout
import android.util.Base64
import android.webkit.URLUtil
import java.io.InputStream
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebResponse
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView

class MainActivity : Activity() {
    private lateinit var view: GeckoView
    private val session = GeckoSession()

    @Volatile private var port: WebExtension.Port? = null
    private var bridgeReady = false
    private var extension: WebExtension? = null
    private val shared = mutableListOf<Uri>()
    private var sending = false
    private val nextChunk = Semaphore(0)
    private var pendingDownload: InputStream? = null
    private var lastBatch = emptyList<File>()
    private var painted = false
    private var reading = false
    private var panelOpen = false
    private var libraryUrl: String? = null
    private var pendingFile: Pair<FilePrompt, GeckoResult<PromptResponse>>? = null
    private val importDir by lazy { File(cacheDir, "imports/" + UUID.randomUUID()) }
    private val backCallback by lazy { OnBackInvokedCallback { readerBack() } }

    @Suppress("DEPRECATION")
    private fun updateSystemBars() {
        val light = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK != Configuration.UI_MODE_NIGHT_YES
        if (Build.VERSION.SDK_INT >= 30) {
            val controller = window.insetsController ?: return
            val icons = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            controller.setSystemBarsAppearance(if (light) icons else 0, icons)
            controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            val bars = WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars()
            if (reading) controller.hide(bars) else controller.show(bars)
        } else {
            // On Android 8–10 Gecko reports cutouts, but not visible system bars,
            // to CSS. Let the system fit the shelf and extend only the reader.
            val icons = if (light) View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0
            val immersive = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            window.decorView.systemUiVisibility = if (reading) icons or immersive else icons
            if (Build.VERSION.SDK_INT >= 28) {
                val mode = if (reading) WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
                if (window.attributes.layoutInDisplayCutoutMode != mode) {
                    window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = mode }
                }
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) updateSystemBars()
    }

    private fun readerBack() {
        if (panelOpen) session.goBack(false)
        else if (reading && bridgeReady && port != null) send("back")
        else libraryUrl?.let { session.loadUri(it) }
    }

    private fun setupNavigation() {
        session.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLocationChange(
                session: GeckoSession,
                url: String?,
                perms: List<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean
            ) {
                val inReader = libraryUrl?.let { url?.startsWith("$it?book=") } == true
                val handledBack = reading || panelOpen
                panelOpen = (inReader && url?.endsWith("#tools") == true) ||
                    (libraryUrl != null && url?.startsWith("${libraryUrl}#") == true)
                if (reading != inReader) {
                    reading = inReader
                    updateSystemBars()
                }
                if (Build.VERSION.SDK_INT >= 33 && handledBack != (reading || panelOpen)) {
                    if (reading || panelOpen) onBackInvokedDispatcher.registerOnBackInvokedCallback(
                        OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback)
                    else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(backCallback)
                }
            }
        }
    }

    @Deprecated("Used on Android 8–12")
    override fun onBackPressed() {
        if (reading || panelOpen) readerBack() else super.onBackPressed()
    }

    private fun send(kind: String, value: String = "") {
        port?.postMessage(JSONObject().put("kind", kind).put("value", value))
    }

    private fun status(text: String) {
        send("status", text)
        if (text.isNotEmpty() && (port == null || reading)) {
            Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        }
    }

    private fun nameOf(uri: Uri): String {
        val name = runCatching {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
        }.getOrNull()
        return name?.substringAfterLast('/')?.takeIf { it.isNotBlank() && it != "." && it != ".." } ?: "book.epub"
    }

    @Suppress("DEPRECATION")
    private fun acceptShare(source: Intent) {
        val uris = when (source.action) {
            Intent.ACTION_VIEW -> listOfNotNull(source.data)
            Intent.ACTION_SEND -> listOfNotNull(source.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> source.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return
        }
        // Never use this activity as a generic file reader for arbitrary paths.
        shared.addAll(uris.filter { it.scheme == "content" && it.authority != packageName })
        deliverShares()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        acceptShare(intent)
    }

    private fun deliverShares() {
        val destination = port ?: return
        if (!bridgeReady || sending || shared.isEmpty()) return
        val batch = shared.toList()
        shared.clear()
        sending = true
        nextChunk.drainPermits()
        Thread {
            val failed = mutableListOf<String>()
            val buffer = ByteArray(192 * 1024)
            for ((index, uri) in batch.withIndex()) {
                val name = nameOf(uri)
                runOnUiThread { if (port === destination) send("status", "读取文件 ${index + 1}/${batch.size} · $name") }
                runCatching {
                    requireNotNull(contentResolver.openInputStream(uri)).use { input ->
                        while (true) {
                            val count = input.read(buffer)
                            if (count == -1) break
                            val payload = Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)
                            runOnUiThread { if (port === destination) send("chunk", payload) }
                            check(nextChunk.tryAcquire(15, TimeUnit.SECONDS) && port === destination)
                        }
                    }
                    runOnUiThread { if (port === destination) send("file", name) }
                }.onFailure {
                    failed.add(name)
                    runOnUiThread { if (port === destination) send("failed") }
                }
                if (port !== destination) break
            }
            runOnUiThread {
                sending = false
                if (port === destination) {
                    send("end")
                    status(if (failed.isEmpty()) "" else "无法读取：" + failed.joinToString())
                } else if (!isDestroyed) shared.addAll(batch)
                deliverShares()
            }
        }.start()
    }

    private val bridge = object : WebExtension.MessageDelegate {
        override fun onConnect(connection: WebExtension.Port) {
            val origin = connection.sender.url.substringBefore('?').substringBefore('#')
            if (isDestroyed || origin != libraryUrl || !connection.sender.isTopLevel ||
                connection.sender.environmentType != WebExtension.MessageSender.ENV_TYPE_EXTENSION ||
                (connection.sender.session != null && connection.sender.session !== session)) {
                android.util.Log.w("ReadBox", "Rejected native bridge sender")
                connection.disconnect()
                return
            }
            bridgeReady = false
            port = connection
            connection.setDelegate(object : WebExtension.PortDelegate {
                override fun onPortMessage(message: Any, port: WebExtension.Port) {
                    if (port !== this@MainActivity.port) return
                    when (message) {
                        "connect" -> send("hello")
                        "ready" -> {
                            bridgeReady = true
                            if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) {
                                android.util.Log.d("ReadBox", "Native bridge ready")
                            }
                            deliverShares()
                        }
                        "next" -> nextChunk.release()
                        "copied" -> {
                            val completed = lastBatch
                            lastBatch = emptyList()
                            Thread { completed.forEach { it.deleteRecursively() } }.start()
                        }
                    }
                }
                override fun onDisconnect(port: WebExtension.Port) {
                    if (port === this@MainActivity.port) {
                        bridgeReady = false
                        this@MainActivity.port = null
                        nextChunk.release()
                    }
                }
            })
        }
    }

    private fun setupFilePicker() {
        session.promptDelegate = object : GeckoSession.PromptDelegate {
            override fun onFilePrompt(session: GeckoSession, prompt: FilePrompt): GeckoResult<PromptResponse> {
                if (pendingFile != null) return GeckoResult.fromValue(prompt.dismiss())
                val result = GeckoResult<PromptResponse>()
                pendingFile = Pair(prompt, result)
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    val backup = prompt.mimeTypes?.contains("application/zip") == true
                    putExtra(Intent.EXTRA_MIME_TYPES, if (backup) arrayOf("application/zip", "application/octet-stream")
                        else arrayOf("application/epub+zip", "application/octet-stream", "application/zip"))
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, prompt.type == FilePrompt.Type.MULTIPLE)
                }
                try {
                    startActivityForResult(intent, 1)
                } catch (error: android.content.ActivityNotFoundException) {
                    pendingFile = null
                    result.complete(prompt.dismiss())
                    status("系统文件选择器不可用。请从文件管理器选择 EPUB，用 ReadBox 打开。")
                }
                return result
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 2) {
            val input = pendingDownload ?: return
            pendingDownload = null
            val uri = data?.data
            if (resultCode != RESULT_OK || uri == null) {
                input.close()
                return
            }
            Thread {
                val success = runCatching {
                    input.use { source ->
                        requireNotNull(contentResolver.openOutputStream(uri, "wt")).use { output -> source.copyTo(output) }
                    }
                }.isSuccess
                runOnUiThread {
                    if (!isDestroyed) Toast.makeText(this, if (success) "文件已保存" else "保存失败，请检查空间和写入权限", Toast.LENGTH_LONG).show()
                }
            }.start()
            return
        }
        if (requestCode != 1) return
        val (prompt, result) = pendingFile ?: return
        val clips = data?.clipData
        val uris = if (clips != null) (0 until clips.itemCount).map { clips.getItemAt(it).uri }
            else listOfNotNull(data?.data)
        if (resultCode != RESULT_OK || uris.isEmpty()) {
            pendingFile = null
            if (!prompt.isComplete) result.complete(prompt.dismiss())
            return
        }
        // Document providers may only expose streams. Gecko expects readable local paths.
        Thread {
            val copies = mutableListOf<Uri>()
            val dirs = mutableListOf<File>()
            val failures = mutableListOf<String>()
            for ((index, uri) in uris.withIndex()) {
                if (isDestroyed) break
                val name = nameOf(uri)
                runOnUiThread { send("status", "读取文件 ${index + 1}/${uris.size} · $name") }
                val dir = File(importDir, UUID.randomUUID().toString())
                runCatching {
                    require(uri.scheme == "content")
                    check(dir.mkdirs())
                    val file = File(dir, name)
                    requireNotNull(contentResolver.openInputStream(uri)).use { input ->
                        file.outputStream().use { output -> input.copyTo(output) }
                    }
                    dirs.add(dir)
                    copies.add(Uri.fromFile(file))
                }.onFailure { error ->
                    dir.deleteRecursively()
                    val message = when {
                        error is SecurityException -> "缺少访问权限"
                        error.message?.contains("ENOSPC") == true -> "存储空间不足"
                        else -> "文件不可读"
                    }
                    failures.add("$name（$message）")
                }
            }
            runOnUiThread {
                pendingFile = null
                if (isDestroyed || prompt.isComplete) return@runOnUiThread
                lastBatch = dirs
                status(failures.joinToString("，"))
                if (copies.isNotEmpty()) result.complete(prompt.confirm(applicationContext, copies.toTypedArray()))
                else result.complete(prompt.dismiss())
            }
        }.start()
    }

    private fun loadingFailed() {
        if (isDestroyed || isFinishing) return
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(64, 64, 64, 64)
        }
        container.addView(TextView(this).apply { text = "本地界面加载失败。书库已保留，请重试。" })
        container.addView(Button(this).apply { text = "重试"; setOnClickListener { recreate() } })
        container.addView(Button(this).apply { text = "退出"; setOnClickListener { finish() } })
        setContentView(container)
    }

    private fun setupContent() {
        session.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onFirstContentfulPaint(session: GeckoSession) { painted = true }
            override fun onCrash(session: GeckoSession) { loadingFailed() }
            override fun onKill(session: GeckoSession) { loadingFailed() }
            override fun onExternalResponse(session: GeckoSession, response: WebResponse) {
                val stream = response.body ?: return
                if (pendingDownload != null || !response.uri.startsWith("blob:moz-extension:")) {
                    stream.close()
                    return
                }
                val mime = response.headers["Content-Type"]?.substringBefore(';') ?: "application/octet-stream"
                val filename = URLUtil.guessFileName(response.uri, response.headers["Content-Disposition"], mime)
                val name = if (mime == "application/zip" && !filename.endsWith(".zip")) "ReadBox.zip" else filename
                val save = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mime
                    putExtra(Intent.EXTRA_TITLE, name)
                }
                pendingDownload = stream
                try { startActivityForResult(save, 2) }
                catch (error: android.content.ActivityNotFoundException) {
                    pendingDownload = null
                    stream.close()
                    Toast.makeText(this@MainActivity, "系统文件保存器不可用", Toast.LENGTH_LONG).show()
                }
            }
        }
        view.postDelayed({ if (!painted && !isDestroyed) loadingFailed() }, 30000)
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val runtime = GeckoRuntime.getDefault(applicationContext)
        if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            runtime.settings.setConsoleOutputEnabled(true)
        }
        view = GeckoView(this)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            }
        }
        // GeckoView supplies CSS safe-area-inset-* from the root window.
        // Its surface must cover that window so insets are applied exactly once.
        view.coverUntilFirstPaint(getColor(R.color.library_surface))
        setContentView(view)
        updateSystemBars()
        setupNavigation()
        setupFilePicker()
        setupContent()
        if (savedInstanceState == null) acceptShare(intent)
        val own = importDir
        Thread {
            own.parentFile?.listFiles()?.filter { it != own && it.lastModified() < System.currentTimeMillis() - 86400000L }
                ?.forEach { it.deleteRecursively() }
        }.start()
        session.open(runtime)
        view.setSession(session)
        runtime.webExtensionController.ensureBuiltIn("resource://android/assets/ui/", "ui@readbox.local")
            .accept({ extension ->
                if (!isDestroyed && extension != null) {
                    val url = extension.metaData.baseUrl + "index.html"
                    libraryUrl = url
                    this.extension = extension
                    extension.setMessageDelegate(bridge, "readbox")
                    session.webExtensionController.setMessageDelegate(extension, bridge, "readbox")
                    session.loadUri(url)
                }
            }, { error ->
                android.util.Log.e("ReadBox", "本地界面加载失败", error)
                loadingFailed()
            })
    }

    override fun onDestroy() {
        pendingFile?.let { (prompt, result) -> if (!prompt.isComplete) result.complete(prompt.dismiss()) }
        pendingFile = null
        extension?.setMessageDelegate(null, "readbox")
        port?.disconnect()
        port = null
        nextChunk.release()
        pendingDownload?.close()
        view.releaseSession()
        session.close()
        importDir.deleteRecursively()
        super.onDestroy()
    }
}
