package com.opencode.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.RecognizerIntent;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.MimeTypeMap;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebViewDatabase;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ImageView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/** OpenCode: Native Android host for OpenCode (Rune) + local engine & personal assistant bridge. */
public class MainActivity extends Activity {

    private static final String TAG = "OpenCodeMain";
    static final String SERVER_URL = "http://127.0.0.1:4097/";
    private static final int REQ_FILE = 1001;
    private static final int REQ_VOICE = 1002;
    private static final int REQ_PICK_FILES = 1003;
    private static final String PREF_TTS_REPLIES = "pref_tts_replies";
    private static final String PREF_LAST_SESSION_ID = "last_session_id";

    private WebView web;
    private View splash;
    private ProgressBar progressBar;
    private TextView progressLabel;
    private ImageButton ttsStopBtn;
    private volatile boolean loaded;
    private volatile boolean splashDismissed;
    private volatile boolean ttsRepliesEnabled;
    private volatile long suppressImeUntilMs = 0L;
    private ValueCallback<Uri[]> fileCallback;
    private final AtomicBoolean waitingForServer = new AtomicBoolean(false);
    private volatile String lastChatUrl = null;
    private volatile String cachedMobileScript = null;
    private volatile String cachedWorkspacePath = null;
    private volatile String pendingSharedPrompt = null;
    private volatile String pendingShortcutAction = null;
    private volatile String pendingFilesJson = null;
    private volatile String pendingFilesFallbackPrompt = null;
    private volatile boolean deliveringFiles = false;

    private static String stripQuery(String url) {
        if (url == null) return "";
        int q = url.indexOf('?');
        return q >= 0 ? url.substring(0, q) : url;
    }

    private static String buildSessionUrl(String sessionId) {
        try {
            String server = "http://127.0.0.1:" + OpenCodeService.PORT;
            String pass = OpenCodeService.getServerPassword();
            String lang = Locale.getDefault().getLanguage();
            String uiLang = "es".equalsIgnoreCase(lang) ? "es" : "en";
            StringBuilder sb = new StringBuilder();
            sb.append("http://127.0.0.1:").append(OpenCodeService.RUNE_PORT).append("/?server=")
                .append(URLEncoder.encode(server, "UTF-8"))
                .append("&password=").append(URLEncoder.encode(pass, "UTF-8"))
                .append("&language=").append(uiLang);
            if (sessionId != null && !sessionId.isEmpty()) {
                sb.append("&session=").append(URLEncoder.encode(sessionId, "UTF-8"));
            }
            return sb.toString();
        } catch (Exception e) {
            return "http://127.0.0.1:" + OpenCodeService.RUNE_PORT + "/?server=http://127.0.0.1:"
                + OpenCodeService.PORT;
        }
    }

    private static boolean isArm64Supported() {
        for (String abi : Build.SUPPORTED_64_BIT_ABIS) {
            if ("arm64-v8a".equals(abi)) return true;
        }
        return false;
    }

    private File workspaceDir() {
        File ext = new File(Environment.getExternalStorageDirectory(), "OpenCode");
        if (ext.exists() || ext.mkdirs()) {
            if (ext.canWrite()) return ext;
        }
        File priv = new File(getFilesDir(), "server-home/OpenCode");
        if (!priv.exists()) priv.mkdirs();
        return priv;
    }

    public class AndroidBridge {
        @JavascriptInterface
        public String listProjects() {
            try {
                File dir = workspaceDir();
                File[] files = dir.listFiles();
                JSONArray arr = new JSONArray();
                if (files != null) {
                    Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                    for (File f : files) {
                        if (isUsableProjectDir(f, dir)) {
                            JSONObject o = new JSONObject();
                            o.put("name", f.getName());
                            o.put("path", f.getAbsolutePath());
                            arr.put(o);
                        }
                    }
                }
                return arr.toString();
            } catch (Exception e) {
                return "[]";
            }
        }

        @JavascriptInterface
        public String createProject(final String name) {
            try {
                String n = (name == null || name.trim().isEmpty())
                    ? "project-" + (System.currentTimeMillis() % 10000) : name.trim();
                String clean = n.replaceAll("[^a-zA-Z0-9._-]", "-").replaceAll("^\\.+", "");
                if (clean.isEmpty()) clean = "project-" + (System.currentTimeMillis() % 10000);
                final String finalName = clean;
                final File pDir = new File(workspaceDir(), finalName);
                new Thread(() -> {
                    try {
                        if (!pDir.exists()) {
                            pDir.mkdirs();
                            File readme = new File(pDir, "README.md");
                            try (FileOutputStream fos = new FileOutputStream(readme)) {
                                fos.write(("# " + finalName + "\n\nCreated with CPNK on Android.\n")
                                    .getBytes(StandardCharsets.UTF_8));
                            }
                        }
                        openDirSessionAsync(pDir, finalName, false);
                    } catch (Exception e) {
                        notifyProjectError(e.getMessage());
                    }
                }, "OpenCode-CreateProj").start();
                return new JSONObject().put("started", true).put("name", finalName).toString();
            } catch (Exception e) {
                return "{\"error\":\"" + String.valueOf(e.getMessage()).replace("\"", "'") + "\"}";
            }
        }

        @JavascriptInterface
        public String openProject(final String name) {
            try {
                if (name == null || name.trim().isEmpty()) {
                    return "{\"error\":\"empty project name\"}";
                }
                final File pDir = new File(workspaceDir(), name.trim());
                new Thread(() -> {
                    try {
                        if (!pDir.exists()) pDir.mkdirs();
                        openDirSessionAsync(pDir, name.trim(), true);
                    } catch (Exception e) {
                        notifyProjectError(e.getMessage());
                    }
                }, "OpenCode-OpenProj").start();
                return new JSONObject().put("started", true).put("name", name.trim()).toString();
            } catch (Exception e) {
                return "{\"error\":\"" + String.valueOf(e.getMessage()).replace("\"", "'") + "\"}";
            }
        }

        @JavascriptInterface
        public String getRuntimeStatus() {
            try {
                return new JSONObject()
                    .put("factoryReady", OpenCodeService.factoryReady)
                    .put("progress", OpenCodeService.bootProgress)
                    .put("stage", OpenCodeService.bootStage)
                    .put("engineVersion", "v2.5.1")
                    .toString();
            } catch (Exception e) {
                return "{\"factoryReady\":true}";
            }
        }

        @JavascriptInterface
        public void notifyUiReady() {
            OpenCodeService.uiFirstPaintReady = true;
            runOnUiThread(MainActivity.this::dismissSplashOnce);
        }

        @JavascriptInterface
        public void saveLastSession(final String sessionId) {
            saveLastSessionId(sessionId);
        }

        @JavascriptInterface
        public boolean isTtsEnabled() {
            return ttsRepliesEnabled;
        }

        @JavascriptInterface
        public void speakReply(final String text) {
            if (!ttsRepliesEnabled || text == null || text.trim().isEmpty()) return;
            new Thread(() -> {
                try {
                    DeviceBridgeService.handleSpeak(text, Locale.getDefault().toLanguageTag());
                    runOnUiThread(() -> {
                        if (ttsStopBtn != null) ttsStopBtn.setVisibility(View.VISIBLE);
                    });
                } catch (Exception ignored) {}
            }, "OpenCode-TTS").start();
        }

        @JavascriptInterface
        public void startVoice() {
            runOnUiThread(MainActivity.this::launchVoiceInput);
        }

        /** Native paperclip button (mobile-enhancer.js): pick files so the AI can read them from disk. */
        @JavascriptInterface
        public void pickFiles() {
            runOnUiThread(MainActivity.this::launchNativeFilePicker);
        }

        /**
         * Bytes of a previously imported file (base64), so the enhancer can
         * attach it to Rune as a real browser File instead of pasting a path
         * prompt into the chat. Hard-bounded: only files inside
         * OpenCode/.uploads and at most 25 MB; anything else returns null.
         */
        @JavascriptInterface
        public String readAttachmentBase64(String path) {
            try {
                if (path == null || path.isEmpty()) return null;
                File root = new File(workspaceDir(), ".uploads").getCanonicalFile();
                File f = new File(path).getCanonicalFile();
                if (!f.getPath().startsWith(root.getPath() + File.separator)) return null;
                if (!f.isFile() || f.length() > 25L * 1024L * 1024L) return null;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (FileInputStream in = new FileInputStream(f)) {
                    byte[] buf = new byte[8192];
                    int n;
                    long total = 0;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > 25L * 1024L * 1024L) return null;
                        out.write(buf, 0, n);
                    }
                }
                return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            } catch (Exception e) {
                return null;
            }
        }

        /** Blob downloads from the Rune client: hand the bytes to native storage (bounded, off UI thread). */
        @JavascriptInterface
        public void saveDownloadedBlob(final String name, final String base64) {
            if (base64 == null || base64.isEmpty()) return;
            new Thread(() -> {
                try {
                    byte[] data = Base64.decode(base64, Base64.DEFAULT);
                    if (data.length > FileImporter.MAX_FILE_BYTES) {
                        runOnUiThread(() -> notifyFilesError(
                            getString(R.string.file_too_large, FileImporter.sanitizeFileName(name))));
                        return;
                    }
                    File dir = new File(workspaceDir(), ".downloads");
                    if (!dir.exists()) dir.mkdirs();
                    File dest = FileImporter.uniqueFile(dir,
                        name != null && !name.trim().isEmpty() ? name : "download.bin");
                    try (FileOutputStream fos = new FileOutputStream(dest)) {
                        fos.write(data);
                    }
                    final String savedPath = dest.getAbsolutePath();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        getString(R.string.download_saved, savedPath), Toast.LENGTH_LONG).show());
                } catch (Exception e) {
                    runOnUiThread(() -> notifyFilesError(getString(R.string.download_failed)));
                }
            }, "OpenCode-BlobSave").start();
        }

        @JavascriptInterface
        public void suppressKeyboard(final int ms) {
            suppressImeUntilMs = SystemClock.uptimeMillis() + Math.max(0, ms);
            runOnUiThread(() -> {
                if (web != null) {
                    try {
                        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                        if (imm != null) imm.hideSoftInputFromWindow(web.getWindowToken(), 0);
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void tapCanvasCss(final float cssX, final float cssY) {
            runOnUiThread(() -> {
                if (web == null || isFinishing() || isDestroyed()) return;
                float scale = getResources().getDisplayMetrics().density;
                if (scale <= 0f) scale = 1f;
                float vx = cssX * scale;
                float vy = cssY * scale;
                long downTime = SystemClock.uptimeMillis();
                MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, vx, vy, 0);
                MotionEvent up = MotionEvent.obtain(downTime, downTime + 25, MotionEvent.ACTION_UP, vx, vy, 0);
                web.dispatchTouchEvent(down);
                web.dispatchTouchEvent(up);
                down.recycle();
                up.recycle();
            });
        }

        private void notifyProjectError(final String msg) {
            Log.e(TAG, "Project error: " + msg);
            runOnUiThread(() -> {
                if (web != null) {
                    web.evaluateJavascript(
                        "window._ocOnProjectError && window._ocOnProjectError("
                            + JSONObject.quote(msg != null ? msg : getString(R.string.err_open_project)) + ");",
                        null);
                }
            });
        }

        private void openDirSessionAsync(File pDir, String clean, boolean preferExisting) throws Exception {
            String dirPath = pDir.getAbsolutePath();
            String id = null;
            if (preferExisting) {
                try {
                    String listRes = http("http://127.0.0.1:4096/api/session", null);
                    JSONObject wrap = new JSONObject(listRes);
                    JSONArray arr = wrap.optJSONArray("data");
                    if (arr != null) {
                        long bestTime = -1;
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject s = arr.getJSONObject(i);
                            JSONObject loc = s.optJSONObject("location");
                            String sDir = loc != null ? loc.optString("directory", "") : "";
                            if (!dirPath.equals(sDir)) continue;
                            long t = s.optJSONObject("time") != null
                                ? s.optJSONObject("time").optLong("updated", 0) : 0;
                            if (t >= bestTime) {
                                bestTime = t;
                                id = s.optString("id", null);
                            }
                        }
                    }
                } catch (Exception ignored) {}
            }

            if (id == null || id.isEmpty()) {
                JSONObject payload = new JSONObject()
                    .put("title", clean != null && !clean.isEmpty() ? clean : "Chat")
                    .put("location", new JSONObject().put("directory", dirPath));
                Exception lastErr = null;
                for (int attempt = 0; attempt < 15; attempt++) {
                    try {
                        String sessRes = http("http://127.0.0.1:4096/api/session", payload.toString());
                        JSONObject obj = new JSONObject(sessRes);
                        JSONObject data = obj.optJSONObject("data");
                        id = data != null ? data.optString("id", null) : obj.optString("id", null);
                        if (id != null && !id.isEmpty()) break;
                    } catch (Exception e) {
                        lastErr = e;
                        try { Thread.sleep(350); } catch (InterruptedException ie) { break; }
                    }
                }
                if (id == null || id.isEmpty()) {
                    throw lastErr != null ? lastErr : new RuntimeException("Could not open session");
                }
            }

            lastChatUrl = buildSessionUrl(id);
            final String targetUrl = lastChatUrl;
            runOnUiThread(() -> {
                if (web != null) {
                    web.evaluateJavascript(
                        "window._ocOnProjectReady && window._ocOnProjectReady();"
                            + "window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', keyCode:27, which:27, bubbles:true}));",
                        null);
                    web.postDelayed(() -> {
                        if (web != null) web.loadUrl(targetUrl);
                    }, 60);
                }
            });
        }
    }

    private String getMobileScript() {
        String workPath = workspaceDir().getAbsolutePath();
        if (cachedMobileScript != null && workPath.equals(cachedWorkspacePath)) {
            return cachedMobileScript;
        }
        try (InputStream in = getAssets().open("mobile-enhancer.js");
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            String workJson = JSONObject.quote(workPath);
            cachedWorkspacePath = workPath;
            cachedMobileScript = "window._ocWorkspace=" + workJson + ";\n"
                + new String(out.toByteArray(), StandardCharsets.UTF_8);
            return cachedMobileScript;
        } catch (Exception e) {
            return "";
        }
    }

    private void injectMobileEnhancements() {
        if (web == null) return;
        String js = getMobileScript();
        if (!js.isEmpty()) web.evaluateJavascript(js, null);
        deliverPendingPromptOrAction();
    }

    /** Cheap re-check used after SPA history updates: full injection only when missing. */
    private void ensureMobileScriptInjected() {
        if (web == null || isFinishing() || isDestroyed()) return;
        try {
            web.evaluateJavascript("(function(){return !!window._ocRuneBridgeInstalled;})()", res -> {
                if (web == null) return;
                if ("true".equals(res)) {
                    deliverPendingPromptOrAction();
                    // Bridge alive => Rune JS is up: lift the splash now instead
                    // of waiting out the blind fixed timers (blank-canvas gap
                    // on slow first boots). Timers remain as backstop.
                    dismissSplashOnce();
                } else {
                    injectMobileEnhancements();
                }
            });
        } catch (Exception ignored) {}
    }

    private void deliverPendingPromptOrAction() {
        if (web == null) return;
        final String shared = pendingSharedPrompt;
        if (shared != null && !shared.isEmpty()) {
            web.evaluateJavascript(
                "(function(){ return !!(window._ocInsertPrompt && window._ocInsertPrompt("
                    + JSONObject.quote(shared) + ", false)); })()",
                res -> {
                    if ("true".equals(res)) pendingSharedPrompt = null;
                });
        }
        if (pendingFilesJson != null && !deliveringFiles) {
            deliveringFiles = true;
            final String filesJson = pendingFilesJson;
            final String fallback = pendingFilesFallbackPrompt;
            web.evaluateJavascript(
                "(function(){ try { return !!(window._ocOnFilesImported && window._ocOnFilesImported("
                    + JSONObject.quote(filesJson) + ")); } catch (e) { return false; } })()",
                res -> {
                    deliveringFiles = false;
                    if ("true".equals(res)) {
                        pendingFilesJson = null;
                        pendingFilesFallbackPrompt = null;
                        return;
                    }
                    if (fallback != null && !fallback.isEmpty() && web != null) {
                        web.evaluateJavascript(
                            "(function(){ return !!(window._ocInsertPrompt && window._ocInsertPrompt("
                                + JSONObject.quote(fallback) + ", false)); })()",
                            r2 -> {
                                if ("true".equals(r2)) {
                                    pendingFilesJson = null;
                                    pendingFilesFallbackPrompt = null;
                                }
                            });
                    }
                });
        }
        final String act = pendingShortcutAction;
        if (act != null && !act.isEmpty()) {
            pendingShortcutAction = null;
            if ("voice".equals(act)) {
                launchVoiceInput();
            } else if ("new_session".equals(act)) {
                web.evaluateJavascript("window._ocOpenNewSession && window._ocOpenNewSession();", null);
            }
        }
    }

    private static boolean isLocalOpenCodeUri(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        if (!"127.0.0.1".equals(host) && !"localhost".equals(host)) return false;
        int p = uri.getPort();
        return p == OpenCodeService.PORT || p == OpenCodeService.RUNE_PORT;
    }

    private static void deleteDirRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) deleteDirRecursive(c);
        }
        f.delete();
    }

    private void disableAndCleanServiceWorkers() {
        try {
            ServiceWorkerController swc = ServiceWorkerController.getInstance();
            swc.getServiceWorkerWebSettings().setAllowContentAccess(false);
            swc.setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    Uri u = request != null ? request.getUrl() : null;
                    if (u != null && isLocalOpenCodeUri(u)) {
                        String p = u.getPath();
                        if ("/sw.js".equals(p) || "/registerSW.js".equals(p)) {
                            byte[] empty = "/* sw disabled */\n".getBytes(StandardCharsets.UTF_8);
                            return new WebResourceResponse("application/javascript", "UTF-8", 200, "OK",
                                corsHeaders(), new ByteArrayInputStream(empty));
                        }
                    }
                    return null;
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "ServiceWorkerController setup: " + e.getMessage());
        }
    }

    private WebResourceResponse handleIntercept(WebResourceRequest request, Uri uri) {
        if (uri == null || uri.getPath() == null || !isLocalOpenCodeUri(uri)) return null;
        String path = uri.getPath();
        String method = request != null && request.getMethod() != null
            ? request.getMethod().toUpperCase(Locale.US) : "GET";

        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            return null;
        }

        // Disable ServiceWorker in Android WebView so requests always hit loopback directly
        if ("GET".equals(method) && ("/sw.js".equals(path) || "/registerSW.js".equals(path))) {
            byte[] js = "/* sw disabled in WebView */\n".getBytes(StandardCharsets.UTF_8);
            return new WebResourceResponse("application/javascript", "UTF-8", 200, "OK",
                corsHeaders(), new ByteArrayInputStream(js));
        }

        if ("GET".equals(method) && "/_oc_app_logo.png".equals(path)) {
            byte[] png = readDrawableBytes(R.drawable.ic_foreground);
            if (png != null) {
                Map<String, String> h = new HashMap<>();
                h.put("Cache-Control", "max-age=86400");
                return new WebResourceResponse("image/png", null, 200, "OK",
                    h, new ByteArrayInputStream(png));
            }
        }

        File workDir = workspaceDir();
        String workPath = workDir.getAbsolutePath();

        if ("GET".equals(method) && path.equals("/api/fs/list")) {
            String dirParam = uri.getQueryParameter("location[directory]");
            if (dirParam == null) dirParam = uri.getQueryParameter("directory");
            if (dirParam == null || dirParam.isEmpty() || dirParam.equals(workPath)
                || dirParam.endsWith("/OpenCode") || dirParam.contains("server-home") || dirParam.equals("~")) {
                try {
                    File[] subFiles = workDir.listFiles();
                    JSONArray arr = new JSONArray();
                    if (subFiles != null) {
                        for (File f : subFiles) {
                            if (isUsableProjectDir(f, workDir)) {
                                JSONObject itm = new JSONObject();
                                itm.put("path", f.getName() + "/");
                                itm.put("type", "directory");
                                arr.put(itm);
                            }
                        }
                    }
                    JSONObject resp = new JSONObject()
                        .put("location", new JSONObject().put("directory", workPath))
                        .put("data", arr);
                    byte[] data = resp.toString().getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse("application/json", "UTF-8", 200, "OK",
                        corsHeaders(), new ByteArrayInputStream(data));
                } catch (Exception ignored) {}
            }
        }

        return null;
    }

    private static Map<String, String> corsHeaders() {
        Map<String, String> m = new HashMap<>();
        m.put("Cache-Control", "no-store");
        return m;
    }

    private void showUnsupportedAbiScreen() {
        LinearLayout errLayout = new LinearLayout(this);
        errLayout.setOrientation(LinearLayout.VERTICAL);
        errLayout.setBackgroundColor(0xFFFAFAFA);
        errLayout.setGravity(Gravity.CENTER);
        int pad = (int) (28 * getResources().getDisplayMetrics().density);
        errLayout.setPadding(pad, pad, pad, pad);

        TextView t = new TextView(this);
        t.setText(R.string.unsupported_abi_title);
        t.setTextColor(0xFF141414);
        t.setTextSize(22);
        errLayout.addView(t);

        TextView msg = new TextView(this);
        msg.setText(getString(R.string.unsupported_abi_msg, Arrays.toString(Build.SUPPORTED_ABIS)));
        msg.setTextColor(0xFF6F6F6F);
        msg.setPadding(0, 16, 0, 0);
        errLayout.addView(msg);
        setContentView(errLayout);
    }

    private GradientDrawable roundedBox(int fill, int stroke, int strokePx, float radiusPx) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(radiusPx);
        if (strokePx > 0) d.setStroke(strokePx, stroke);
        return d;
    }

    private byte[] readDrawableBytes(int resId) {
        try (InputStream in = getResources().openRawResource(resId);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (Exception ignored) {
            return null;
        }
    }

    private ImageButton mkHudIconBtn(int iconRes, String desc, int bgColor, int strokeColor, float d) {
        ImageButton b = new ImageButton(this, null, android.R.attr.borderlessButtonStyle);
        b.setImageResource(iconRes);
        b.setContentDescription(desc);
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setPadding(0, 0, 0, 0);
        b.setBackground(roundedBox(bgColor, strokeColor, (int) Math.max(1, d), 18 * d));
        return b;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractIntentExtras(intent);
        deliverPendingPromptOrAction();
    }

    @SuppressWarnings("deprecation")
    private static Uri getStreamUriExtra(Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            }
            return intent.getParcelableExtra(Intent.EXTRA_STREAM);
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static ArrayList<Uri> getStreamUriListExtra(Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
            }
            return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        } catch (Exception e) {
            return null;
        }
    }

    private void extractIntentExtras(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)) {
            String txt = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (txt != null && !txt.trim().isEmpty()) {
                pendingSharedPrompt = txt.trim();
            }
            Uri stream = getStreamUriExtra(intent);
            if (stream != null) {
                List<Uri> uris = new ArrayList<>();
                uris.add(stream);
                importUrisInBackground(uris, true);
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            String txt = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (txt != null && !txt.trim().isEmpty()) {
                pendingSharedPrompt = txt.trim();
            }
            ArrayList<Uri> streams = getStreamUriListExtra(intent);
            if (streams != null && !streams.isEmpty()) {
                importUrisInBackground(new ArrayList<Uri>(streams), true);
            }
        }
        String sc = intent.getStringExtra("opencode_action");
        if (sc != null && !sc.isEmpty()) {
            pendingShortcutAction = sc;
        }
    }

    /** WebView chooser intent honoring the page's accept types / multiple mode (extensions ignored). */
    private Intent buildFileChooserIntent(WebChromeClient.FileChooserParams params) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        String type = "*/*";
        boolean multiple = true;
        try {
            if (params != null) {
                multiple = params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
                String[] accepts = params.getAcceptTypes();
                if (accepts != null) {
                    for (String a : accepts) {
                        if (a == null) continue;
                        String t = a.trim();
                        // Only real MIME types (contains '/') are valid for Intent.setType.
                        if (!t.isEmpty() && t.indexOf('/') >= 0 && !"*/*".equals(t)) {
                            type = t;
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        i.setType(type);
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        return i;
    }

    private void launchVoiceInput() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag());
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, getString(R.string.voice_prompt_hint));
        if (i.resolveActivity(getPackageManager()) == null) {
            Toast.makeText(this, R.string.voice_unavailable, Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            startActivityForResult(i, REQ_VOICE);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.voice_unavailable, Toast.LENGTH_SHORT).show();
        }
    }

    /** Paperclip picker: any file type, multi-select. Falls back to GET_CONTENT on odd OEM pickers. */
    private void launchNativeFilePicker() {
        if (isFinishing() || isDestroyed()) return;
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(
                Intent.createChooser(i, getString(R.string.file_picker_title)), REQ_PICK_FILES);
        } catch (ActivityNotFoundException e) {
            try {
                Intent g = new Intent(Intent.ACTION_GET_CONTENT);
                g.addCategory(Intent.CATEGORY_OPENABLE);
                g.setType("*/*");
                g.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                g.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(
                    Intent.createChooser(g, getString(R.string.file_picker_title)), REQ_PICK_FILES);
            } catch (Exception e2) {
                Toast.makeText(this, R.string.file_no_picker, Toast.LENGTH_SHORT).show();
                notifyFilesError(getString(R.string.file_no_picker));
            }
        } catch (Exception e) {
            Toast.makeText(this, R.string.file_no_picker, Toast.LENGTH_SHORT).show();
            notifyFilesError(getString(R.string.file_no_picker));
        }
    }

    private void notifyFilesError(final String msg) {
        runOnUiThread(() -> {
            if (web != null && !isFinishing() && !isDestroyed()) {
                web.evaluateJavascript(
                    "(function(){ try { window._ocOnFilesError && window._ocOnFilesError("
                        + JSONObject.quote(msg != null ? msg : "") + "); } catch (e) {} })()", null);
            }
        });
    }

    private static List<Uri> extractResultUris(Intent data) {
        List<Uri> out = new ArrayList<>();
        if (data == null) return out;
        try {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                for (int i = 0; i < n; i++) {
                    Uri u = data.getClipData().getItemAt(i).getUri();
                    if (u != null) out.add(u);
                }
            } else if (data.getData() != null) {
                out.add(data.getData());
            }
        } catch (Exception ignored) {}
        return out;
    }

    private void takePersistableQuietly(Uri uri) {
        if (uri == null) return;
        try {
            getContentResolver().takePersistableUriPermission(
                uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {}
    }

    /**
     * Copies picked/shared URIs into {@code <OpenCode>/.uploads/<timestamp>/} on a
     * background thread, then (when {@code insertPrompt}) queues a composer draft
     * listing the absolute paths (+ inline preview for small text files) so the AI
     * can read them. From the WebView chooser the URIs already went to Rune, so we
     * only keep the on-disk copy + toast (no duplicate prompt).
     */
    private void importUrisInBackground(List<Uri> uris, final boolean insertPrompt) {
        if (uris == null || uris.isEmpty()) return;
        List<Uri> deduped = new ArrayList<>(new LinkedHashSet<Uri>(uris));
        if (deduped.size() > FileImporter.MAX_FILES) {
            deduped = new ArrayList<>(deduped.subList(0, FileImporter.MAX_FILES));
        }
        final List<Uri> toImport = deduped;
        new Thread(() -> {
            File dir = FileImporter.newUploadsDir(workspaceDir());
            JSONArray arr = new JSONArray();
            StringBuilder fallback = new StringBuilder();
            fallback.append(getString(R.string.attached_files_intro)).append("\n");
            long remaining = FileImporter.MAX_TOTAL_BYTES;
            int previewCharsLeft = FileImporter.TOTAL_PREVIEW_CHARS;
            int okCount = 0;
            String firstError = null;
            for (Uri uri : toImport) {
                FileImporter.CopyOutcome o = FileImporter.copy(MainActivity.this, uri, dir, remaining);
                if (!o.ok()) {
                    if (firstError == null) {
                        firstError = "TOO_LARGE".equals(o.error)
                            ? getString(R.string.file_too_large, o.name)
                            : (o.name + ": " + o.error);
                    }
                    continue;
                }
                remaining = Math.max(0L, remaining - o.size);
                okCount++;
                try {
                    JSONObject item = new JSONObject();
                    item.put("name", o.name);
                    item.put("path", o.file.getAbsolutePath());
                    item.put("size", o.size);
                    item.put("mime", o.mime != null ? o.mime : "application/octet-stream");
                    boolean textLike = FileImporter.isTextLike(o.mime, o.name);
                    item.put("textLike", textLike);
                    if (textLike && previewCharsLeft > 0) {
                        String preview = FileImporter.readTextPreview(o.file);
                        if (preview != null && !preview.isEmpty()) {
                            boolean truncated = o.size > FileImporter.TEXT_PREVIEW_BYTES
                                || preview.length() > previewCharsLeft;
                            if (preview.length() > previewCharsLeft) {
                                preview = preview.substring(0, previewCharsLeft);
                            }
                            item.put("textPreview", preview);
                            item.put("truncated", truncated);
                            previewCharsLeft -= preview.length();
                        }
                    }
                    arr.put(item);
                } catch (Exception ignored) {}
                fallback.append("- ").append(o.file.getAbsolutePath()).append("\n");
            }
            final int ok = okCount;
            final String err = firstError;
            final String json = arr.toString();
            final String fallbackPrompt = fallback.toString().trim();
            if (isFinishing() || isDestroyed()) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null) return;
                if (ok == 0) {
                    String msg = err != null
                        ? err + " — " + getString(R.string.file_import_failed_generic)
                        : getString(R.string.file_import_failed_generic);
                    Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
                    if (insertPrompt) notifyFilesError(msg);
                    return;
                }
                Toast.makeText(MainActivity.this,
                    getString(R.string.files_attached_toast, ok), Toast.LENGTH_SHORT).show();
                if (insertPrompt) {
                    pendingFilesJson = json;
                    pendingFilesFallbackPrompt = fallbackPrompt;
                    deliverPendingPromptOrAction();
                } else {
                    web.evaluateJavascript(
                        "(function(){ try { window._ocOnWebViewFilesSaved && window._ocOnWebViewFilesSaved("
                            + JSONObject.quote(json) + "); } catch (e) {} })()", null);
                }
                if (err != null) {
                    Toast.makeText(MainActivity.this,
                        getString(R.string.file_import_failed_generic) + ": " + err,
                        Toast.LENGTH_LONG).show();
                }
            });
        }, "OpenCode-FileImport").start();
    }

    /** Downloads a loopback engine file with Basic auth (external ACTION_VIEW would 401). */
    private void downloadLocalFileInBackground(final String url) {
        new Thread(() -> {
            String savedPath = null;
            String error = null;
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(60000);
                c.setRequestProperty("Authorization", OpenCodeService.getBasicAuthHeader());
                try {
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null && !cookie.isEmpty()) {
                        c.setRequestProperty("Cookie", cookie);
                    }
                } catch (Exception ignored) {}
                int code = c.getResponseCode();
                if (code < 200 || code >= 300) throw new IOException("HTTP " + code);

                String name = "download";
                String disp = c.getHeaderField("Content-Disposition");
                if (disp != null) {
                    int idx = disp.indexOf("filename=");
                    if (idx >= 0) {
                        String fn = disp.substring(idx + "filename=".length()).trim();
                        if (fn.startsWith("\"") && fn.endsWith("\"") && fn.length() > 2) {
                            fn = fn.substring(1, fn.length() - 1);
                        }
                        if (!fn.isEmpty()) name = fn;
                    }
                } else {
                    try {
                        String seg = Uri.parse(url).getLastPathSegment();
                        if (seg != null && !seg.isEmpty()) name = URLDecoder.decode(seg, "UTF-8");
                    } catch (Exception ignored) {}
                }
                File dir = new File(workspaceDir(), ".downloads");
                if (!dir.exists()) dir.mkdirs();
                File dest = FileImporter.uniqueFile(dir, name);
                long total = 0;
                try (InputStream in = c.getInputStream();
                     FileOutputStream fos = new FileOutputStream(dest)) {
                    byte[] buf = new byte[262144];
                    int r;
                    while ((r = in.read(buf)) != -1) {
                        total += r;
                        if (total > FileImporter.MAX_FILE_BYTES) {
                            fos.flush();
                            dest.delete();
                            throw new IOException("TOO_LARGE");
                        }
                        fos.write(buf, 0, r);
                    }
                }
                savedPath = dest.getAbsolutePath();
            } catch (Exception e) {
                error = "TOO_LARGE".equals(e.getMessage())
                    ? getString(R.string.file_too_large, "file")
                    : getString(R.string.download_failed) + ": " + e.getMessage();
            } finally {
                if (c != null) c.disconnect();
            }
            final String pathMsg = savedPath;
            final String errMsg = error;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (pathMsg != null) {
                    Toast.makeText(MainActivity.this,
                        getString(R.string.download_saved, pathMsg), Toast.LENGTH_LONG).show();
                } else {
                    Toast.makeText(MainActivity.this,
                        errMsg != null ? errMsg : getString(R.string.download_failed),
                        Toast.LENGTH_LONG).show();
                }
            });
        }, "OpenCode-Download").start();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        // White system bars matching the light theme (the XML theme already
        // declares them white; keep runtime in sync — these were #080808
        // leftovers from the dark-theme era). Dark icons: status via the
        // XML windowLightStatusBar attr (API 23+), navigation needs API 26+
        // so it is set here behind a version guard.
        getWindow().setStatusBarColor(0xFFFFFFFF);
        getWindow().setNavigationBarColor(0xFFFFFFFF);
        if (Build.VERSION.SDK_INT >= 26) {
            View decor = getWindow().getDecorView();
            decor.setSystemUiVisibility(decor.getSystemUiVisibility() | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }

        if (!isArm64Supported()) {
            showUnsupportedAbiScreen();
            return;
        }

        SharedPreferences prefs = getSharedPreferences("opencode_prefs", MODE_PRIVATE);
        ttsRepliesEnabled = prefs.getBoolean(PREF_TTS_REPLIES, false);
        int swCleaned = prefs.getInt("sw_cleaned_ver", 0);
        if (swCleaned < BuildConfig.VERSION_CODE) {
            // Remove any stale ServiceWorker storage from v4.0.0 before WebView initializes
            try {
                deleteDirRecursive(new File(getApplicationInfo().dataDir, "app_webview/Default/Service Worker"));
                deleteDirRecursive(new File(getApplicationInfo().dataDir, "app_webview/Service Worker"));
            } catch (Exception ignored) {}
            prefs.edit().putInt("sw_cleaned_ver", BuildConfig.VERSION_CODE).apply();
        }
        disableAndCleanServiceWorkers();
        extractIntentExtras(getIntent());

        FrameLayout outer = new FrameLayout(this);
        outer.setBackgroundColor(0xFFFAFAFA); // match WebView/splash: inset & gap areas stay light
        outer.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(sys.left, sys.top, sys.right, sys.bottom);
                return WindowInsets.CONSUMED;
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
                return insets.consumeSystemWindowInsets();
            }
        });

        float d = getResources().getDisplayMetrics().density;
        LinearLayout mainCol = new LinearLayout(this);
        mainCol.setOrientation(LinearLayout.VERTICAL);
        mainCol.setBackgroundColor(0xFFFAFAFA);

        // Full-screen OpenCode (Rune) WebView host: Rune draws its own native tabs, session switcher, and top bar
        web = new WebView(this) {
            private void triggerImeEnterOnUi() {
                runOnUiThread(() -> {
                    if (web != null && !isFinishing() && !isDestroyed()) {
                        web.evaluateJavascript(
                            "window._ocHandleImeEnter && window._ocHandleImeEnter()", null);
                    }
                });
            }

            @Override
            public boolean onCheckIsTextEditor() {
                if (SystemClock.uptimeMillis() < suppressImeUntilMs) return false;
                return super.onCheckIsTextEditor();
            }

            @Override
            public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
                if (SystemClock.uptimeMillis() < suppressImeUntilMs) return null;
                final InputConnection base = super.onCreateInputConnection(outAttrs);
                if (base == null) return null;
                return new InputConnectionWrapper(base, true) {
                    @Override
                    public boolean performEditorAction(int editorAction) {
                        triggerImeEnterOnUi();
                        return super.performEditorAction(editorAction);
                    }

                    @Override
                    public boolean sendKeyEvent(KeyEvent event) {
                        if (event != null && event.getAction() == KeyEvent.ACTION_UP
                            && (event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                                || event.getKeyCode() == KeyEvent.KEYCODE_NUMPAD_ENTER)) {
                            triggerImeEnterOnUi();
                        }
                        return super.sendKeyEvent(event);
                    }

                    @Override
                    public boolean commitText(CharSequence text, int newCursorPosition) {
                        if (text != null && text.toString().indexOf('\n') >= 0) {
                            triggerImeEnterOnUi();
                        }
                        return super.commitText(text, newCursorPosition);
                    }
                };
            }

            @Override
            public boolean dispatchKeyEvent(KeyEvent event) {
                if (event != null && event.getAction() == KeyEvent.ACTION_UP
                    && (event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                        || event.getKeyCode() == KeyEvent.KEYCODE_NUMPAD_ENTER)) {
                    triggerImeEnterOnUi();
                }
                return super.dispatchKeyEvent(event);
            }
        };
        web.setBackgroundColor(0xFFFAFAFA); // match Rune light bg: no black flash before first paint
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // Media (TTS replies) must not wait for a user gesture.
        s.setMediaPlaybackRequiresUserGesture(false);
        // Anti-lag (v5.1.1): Rune is a canvas app, so WebView algorithmic
        // darkening only adds repaint cost — leave it off.
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        if (Build.VERSION.SDK_INT >= 26) {
            // Pre-rasterize offscreen tiles for smoother scrolling/compositing.
            try {
                s.setOffscreenPreRaster(true);
            } catch (Throwable ignored) {}
        }
        if (swCleaned < BuildConfig.VERSION_CODE) {
            web.clearCache(true);
        }
        s.setUserAgentString("Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 "
            + "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 OpenCode-Rune-Android");

        // Cache HTTP Basic auth for local engine in WebView DB on API 26+ alongside interceptors
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                WebViewDatabase db = WebViewDatabase.getInstance(this);
                if (db != null) {
                    db.setHttpAuthUsernamePassword("127.0.0.1:" + OpenCodeService.PORT,
                        "Secure Area", OpenCodeService.SERVER_USER, OpenCodeService.getServerPassword());
                }
            } catch (Exception ignored) {}
        }

        web.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
        web.setDownloadListener((url, ua, cd, mime, len) -> {
            if (url == null || url.isEmpty()) return;
            Uri parsed = Uri.parse(url);
            String scheme = parsed.getScheme();
            if ("blob".equalsIgnoreCase(scheme)) {
                // External VIEW cannot open blob: URLs — bounce the bytes back via the bridge (bounded 25 MB).
                String ext = null;
                try {
                    ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                } catch (Exception ignored) {}
                String blobName = "download" + (ext != null && !ext.isEmpty() ? "." + ext : ".bin");
                String tooLargeMsg = getString(R.string.file_too_large, blobName);
                if (web != null) {
                    web.evaluateJavascript(
                        "(function(){try{fetch(" + JSONObject.quote(url)
                            + ").then(function(r){return r.blob();}).then(function(b){"
                            + "if(b.size>" + (25 * 1024 * 1024) + "){window._ocOnFilesError&&window._ocOnFilesError("
                            + JSONObject.quote(tooLargeMsg) + ");return;}"
                            + "var rd=new FileReader();rd.onload=function(){var s=String(rd.result||'');"
                            + "var i=s.indexOf(',');"
                            + "window.AndroidBridge&&window.AndroidBridge.saveDownloadedBlob("
                            + JSONObject.quote(blobName) + ",i>=0?s.substring(i+1):s);};"
                            + "rd.readAsDataURL(b);}).catch(function(){});}catch(e){}})()", null);
                }
                return;
            }
            if (isLocalOpenCodeUri(parsed)) {
                downloadLocalFileInBackground(url);
                return;
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, parsed));
            } catch (Exception ignored) {}
        });

        web.setWebViewClient(new WebViewClient() {
            // API 26+: the framework only calls this where it exists; on older
            // devices the override is simply never invoked. No @Override here:
            // the compile-time stub used by CI does not declare the method,
            // and the annotation has no runtime effect anyway.
            @SuppressLint("NewApi")
            public boolean onRenderProcessGone(WebView view) {
                return handleRendererGone(view);
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                if (host != null && (host.contains("127.0.0.1") || host.contains("localhost"))) {
                    handler.proceed(OpenCodeService.SERVER_USER, OpenCodeService.getServerPassword());
                    return;
                }
                super.onReceivedHttpAuthRequest(view, handler, host, realm);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                return handleExternalLink(uri);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleExternalLink(url != null ? Uri.parse(url) : null);
            }

            private boolean handleExternalLink(Uri uri) {
                if (uri == null) return false;
                String host = uri.getHost();
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    WebResourceResponse res = handleIntercept(request, request.getUrl());
                    if (res != null) return res;
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
                if (url != null) {
                    WebResourceResponse res = handleIntercept(null, Uri.parse(url));
                    if (res != null) return res;
                }
                return super.shouldInterceptRequest(view, url);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && error != null) {
                    Log.e(TAG, "WebView error " + error.getErrorCode() + " (" + error.getDescription()
                        + ") url=" + stripQuery(String.valueOf(request.getUrl())));
                }
                super.onReceivedError(view, request, error);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request != null && errorResponse != null) {
                    Log.w(TAG, "WebView HTTP " + errorResponse.getStatusCode()
                        + " url=" + stripQuery(String.valueOf(request.getUrl())));
                }
                super.onReceivedHttpError(view, request, errorResponse);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (url != null && url.contains("session=")) {
                    lastChatUrl = url;
                    extractAndSaveSessionFromUrl(url);
                }
                // Unregister any leftover ServiceWorkers on origin
                if (web != null) {
                    web.evaluateJavascript(
                        "(function(){try{"
                            + "if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});});}"
                            + "}catch(e){}})();", null);
                }
                injectMobileEnhancements();
                if (web != null) {
                    // One lightweight re-check instead of blind re-injects at
                    // 450/1400 ms: injects the full script only if it is missing.
                    web.postDelayed(MainActivity.this::ensureMobileScriptInjected, 900);
                    if (!splashDismissed) {
                        web.postDelayed(MainActivity.this::dismissSplashOnce, 2800);
                    }
                }
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (url != null && url.contains("session=")) {
                    lastChatUrl = url;
                    extractAndSaveSessionFromUrl(url);
                }
                if (web != null) {
                    web.postDelayed(MainActivity.this::ensureMobileScriptInjected, 120);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                if (cm != null && cm.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.w(TAG, "WebError L" + cm.lineNumber() + ": " + cm.message());
                }
                return super.onConsoleMessage(cm);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = buildFileChooserIntent(params);
                try {
                    startActivityForResult(Intent.createChooser(i, null), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });
        mainCol.addView(web, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        outer.addView(mainCol, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // Floating TTS stop pill (only visible while spoken reply audio is playing)
        ttsStopBtn = mkHudIconBtn(
            R.drawable.ic_hud_mute, getString(R.string.hud_stop_tts), 0xFF3F1D2B, 0xFF881337, d);
        ttsStopBtn.setVisibility(View.GONE);
        ttsStopBtn.setOnClickListener(v -> {
            DeviceBridgeService.stopSpeaking();
            ttsStopBtn.setVisibility(View.GONE);
        });
        FrameLayout.LayoutParams lpStop = new FrameLayout.LayoutParams((int) (36 * d), (int) (36 * d));
        lpStop.gravity = Gravity.TOP | Gravity.END;
        lpStop.topMargin = (int) (54 * d);
        lpStop.rightMargin = (int) (12 * d);
        outer.addView(ttsStopBtn, lpStop);

        // Sleek splash screen with live extraction/startup progress bar
        LinearLayout splashWrap = new LinearLayout(this);
        splashWrap.setOrientation(LinearLayout.VERTICAL);
        splashWrap.setBackgroundColor(0xFFFAFAFA);
        splashWrap.setGravity(Gravity.CENTER);
        int sidePad = (int) (40 * d);
        splashWrap.setPadding(sidePad, sidePad, sidePad, sidePad);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        int iconSize = (int) (96 * d);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(iconSize, iconSize);
        iconLp.bottomMargin = (int) (20 * d);
        splashWrap.addView(icon, iconLp);

        TextView brand = new TextView(this);
        brand.setText(R.string.app_name);
        brand.setTextColor(0xFF141414);
        brand.setTextSize(22);
        brand.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams brandLp = new LinearLayout.LayoutParams(-2, -2);
        brandLp.bottomMargin = (int) (20 * d);
        splashWrap.addView(brand, brandLp);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgress(0);
        GradientDrawable progBg = new GradientDrawable();
        progBg.setColor(0xFFEAEAEA);
        progBg.setCornerRadius(4 * d);
        GradientDrawable progFillDraw = new GradientDrawable();
        progFillDraw.setColor(0xFFFFB224);
        progFillDraw.setCornerRadius(4 * d);
        ClipDrawable progFill = new ClipDrawable(progFillDraw, Gravity.START, ClipDrawable.HORIZONTAL);
        LayerDrawable layers = new LayerDrawable(new android.graphics.drawable.Drawable[]{progBg, progFill});
        layers.setId(0, android.R.id.background);
        layers.setId(1, android.R.id.progress);
        progressBar.setProgressDrawable(layers);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams((int) (220 * d), (int) (4 * d));
        barLp.bottomMargin = (int) (12 * d);
        splashWrap.addView(progressBar, barLp);

        progressLabel = new TextView(this);
        String curStage = OpenCodeService.bootStage;
        progressLabel.setText(curStage != null && !curStage.isEmpty() ? curStage : getString(R.string.boot_starting));
        progressLabel.setTextColor(0xFF6F6F6F);
        progressLabel.setTextSize(13);
        progressLabel.setGravity(Gravity.CENTER);
        splashWrap.addView(progressLabel, new LinearLayout.LayoutParams(-2, -2));

        outer.addView(splashWrap, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        splash = splashWrap;

        setContentView(outer);

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBackAction);
        }

        if (SetupActivity.needed(this)) {
            startActivity(new Intent(this, SetupActivity.class));
            return;
        }
        startOpenCodeService();
        waitForServer();
        UpdateChecker.maybeCheck(this);
    }

    private void startOpenCodeService() {
        try {
            Intent svc = new Intent(this, OpenCodeService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc);
            } else {
                startService(svc);
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to start OpenCodeService", e);
        }
    }

    private void dismissSplashOnce() {
        if (splashDismissed) return;
        splashDismissed = true;
        OpenCodeService.uiFirstPaintReady = true;
        if (splash != null) {
            final View s = splash;
            try {
                s.animate().alpha(0f).setDuration(180L)
                    .withEndAction(() -> s.setVisibility(View.GONE)).start();
            } catch (Exception ignored) {
                s.setVisibility(View.GONE);
            }
        }
    }

    /**
     * WebView renderer died (usually OOM on low-RAM devices =&gt; blank screen).
     * Destroy the dead view and restart the activity so a fresh WebView loads;
     * give up after 3 crashes inside a 2-minute window to avoid a crash loop.
     */
    private boolean handleRendererGone(WebView view) {
        try {
            SharedPreferences prefs = getSharedPreferences("opencode_prefs", MODE_PRIVATE);
            long now = System.currentTimeMillis();
            long windowStart = prefs.getLong("renderer_crash_window_ms", 0L);
            int count = prefs.getInt("renderer_crash_count", 0);
            if (windowStart == 0L || now - windowStart > 120000L) {
                windowStart = now;
                count = 0;
            }
            count++;
            prefs.edit()
                    .putLong("renderer_crash_window_ms", windowStart)
                    .putInt("renderer_crash_count", count)
                    .apply();
            Log.e(TAG, "WebView renderer gone (crash #" + count + " in window)");

            if (view != null) {
                try {
                    ViewGroup parent = (ViewGroup) view.getParent();
                    if (parent != null) parent.removeView(view);
                } catch (Exception ignored) {}
                try { view.destroy(); } catch (Exception ignored) {}
                if (web == view) web = null;
            }

            if (count > 3) {
                Toast.makeText(this, R.string.renderer_crashed_give_up, Toast.LENGTH_LONG).show();
                return true;
            }
            Toast.makeText(this, R.string.renderer_crashed_restarting, Toast.LENGTH_SHORT).show();
            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (!isFinishing() && !isDestroyed()) recreate();
                }
            }, 600);
        } catch (Exception e) {
            Log.e(TAG, "Renderer recovery failed", e);
        }
        return true;
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.onPause();
            web.pauseTimers();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.resumeTimers();
            web.onResume();
        }
        if (!isArm64Supported()) return;
        if (SetupActivity.needed(this)) {
            if (progressLabel != null) {
                progressLabel.setText(R.string.tap_complete_setup);
            }
            if (splash != null) {
                splash.setOnClickListener(v -> startActivity(new Intent(this, SetupActivity.class)));
            }
            return;
        }
        if (splash != null) splash.setOnClickListener(null);
        if (!loaded || !OpenCodeService.engineStarted) {
            startOpenCodeService();
        }
        if (!loaded) waitForServer();
        else if (web != null && (pendingSharedPrompt != null || pendingFilesJson != null)) {
            web.postDelayed(this::deliverPendingPromptOrAction, 120);
        }
    }

    private void waitForServer() {
        if (loaded) return;
        if (!waitingForServer.compareAndSet(false, true)) return;
        new Thread(() -> {
            try {
                while (!loaded && !isFinishing()) {
                    final String stage = OpenCodeService.fatalError != null
                        ? OpenCodeService.fatalError
                        : OpenCodeService.bootStage;
                    final int pct = OpenCodeService.bootProgress;
                    runOnUiThread(() -> {
                        if (progressBar != null) progressBar.setProgress(pct);
                        if (progressLabel != null) progressLabel.setText(stage);
                    });

                    if (OpenCodeService.engineStarted && serverUp() && OpenCodeService.runeWebUp()) {
                        loaded = true;
                        final String url = resolveChatUrl();
                        lastChatUrl = url;
                        Log.i(TAG, "Loading Rune URL: " + stripQuery(url));
                        runOnUiThread(() -> {
                            if (web != null) {
                                web.loadUrl(url);
                                web.postDelayed(this::dismissSplashOnce, 4500);
                            }
                        });
                        return;
                    }
                    try { Thread.sleep(120); } catch (InterruptedException ignored) { return; }
                }
            } finally {
                waitingForServer.set(false);
            }
        }, "OpenCode-Wait").start();
    }

    private void saveLastSessionId(String sessionId) {
        if (sessionId == null) return;
        String clean = sessionId.trim();
        if (clean.isEmpty()) return;
        try {
            getSharedPreferences("opencode_prefs", MODE_PRIVATE)
                .edit().putString(PREF_LAST_SESSION_ID, clean).apply();
        } catch (Exception ignored) {}
    }

    private void extractAndSaveSessionFromUrl(String url) {
        if (url == null || url.isEmpty()) return;
        try {
            Uri uri = Uri.parse(url);
            String sid = uri.getQueryParameter("session");
            if (sid != null && !sid.trim().isEmpty()) {
                saveLastSessionId(sid.trim());
            }
        } catch (Exception ignored) {}
    }

    private String findLatestSessionId() {
        try {
            String raw = http("http://127.0.0.1:4096/api/session", null);
            JSONObject obj = new JSONObject(raw);
            JSONArray arr = obj.optJSONArray("data");
            if (arr == null || arr.length() == 0) return null;
            String bestId = null;
            long bestTs = Long.MIN_VALUE;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty()) continue;
                JSONObject t = item.optJSONObject("time");
                long ts = 0L;
                if (t != null) {
                    ts = t.optLong("updated", t.optLong("created", 0L));
                }
                if (bestId == null || ts >= bestTs) {
                    bestTs = ts;
                    bestId = id;
                }
            }
            return bestId;
        } catch (Exception ignored) {
            return null;
        }
    }

    private String resolveChatUrl() {
        try {
            File workDir = workspaceDir();
            if (!workDir.exists()) workDir.mkdirs();

            httpWithRetry("http://127.0.0.1:4096/api/info", 12, 250);

            String savedId = getSharedPreferences("opencode_prefs", MODE_PRIVATE)
                .getString(PREF_LAST_SESSION_ID, null);
            if (savedId != null && !savedId.trim().isEmpty()) {
                try {
                    http("http://127.0.0.1:4096/api/session/"
                        + URLEncoder.encode(savedId.trim(), "UTF-8"), null);
                    return buildSessionUrl(savedId.trim());
                } catch (Exception ignored) {}
            }

            String latestId = findLatestSessionId();
            if (latestId != null && !latestId.isEmpty()) {
                saveLastSessionId(latestId);
                return buildSessionUrl(latestId);
            }

            File projDir = findOrCreateInitialProjectDir(workDir);
            String createdId = ensureSessionForDirectory(projDir.getAbsolutePath());
            if (createdId != null && !createdId.isEmpty()) {
                saveLastSessionId(createdId);
                return buildSessionUrl(createdId);
            }
        } catch (Exception ignored) {}
        return buildSessionUrl(null);
    }

    private String httpWithRetry(String url, int maxAttempts, long delayMs) {
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            if (isFinishing() || isDestroyed()) return null;
            try {
                return http(url, null);
            } catch (Exception ignored) {}
            try { Thread.sleep(delayMs); } catch (InterruptedException e) { return null; }
        }
        return null;
    }

    private static boolean isUsableProjectDir(File dir, File workDir) {
        if (dir == null || !dir.isDirectory()) return false;
        String path = dir.getAbsolutePath();
        if ("/".equals(path) || path.equals(workDir.getAbsolutePath()) || path.contains("server-home")) {
            return false;
        }
        String name = dir.getName();
        return !name.isEmpty()
            && !name.startsWith(".")
            && !"tmp".equals(name)
            && !"tools".equals(name)
            && !"android-sdk".equals(name)
            && !"toolchain".equals(name);
    }

    private File findOrCreateInitialProjectDir(File workDir) {
        File latest = null;
        long latestMod = Long.MIN_VALUE;
        File[] children = workDir.listFiles();
        if (children != null) {
            for (File child : children) {
                if (!isUsableProjectDir(child, workDir)) continue;
                long mod = child.lastModified();
                if (mod >= latestMod) {
                    latestMod = mod;
                    latest = child;
                }
            }
        }
        if (latest != null) return latest;

        String defaultName = getString(R.string.default_project_dir).trim();
        if (defaultName.isEmpty()) defaultName = "initial-project";
        File initialDir = new File(workDir, defaultName);
        if (!initialDir.exists()) initialDir.mkdirs();
        File readme = new File(initialDir, "README.md");
        if (!readme.exists()) {
            try (FileOutputStream out = new FileOutputStream(readme)) {
                String content = "# " + initialDir.getName() + "\n\nCreated with CPNK on Android.\n";
                out.write(content.getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {}
        }
        return initialDir;
    }

    private String ensureSessionForDirectory(String projPath) {
        for (int attempt = 0; attempt < 12; attempt++) {
            if (isFinishing() || isDestroyed()) return null;
            try {
                JSONObject body = new JSONObject()
                    .put("title", "Chat")
                    .put("location", new JSONObject().put("directory", projPath));
                String res = http("http://127.0.0.1:4096/api/session", body.toString());
                JSONObject obj = new JSONObject(res);
                JSONObject data = obj.optJSONObject("data");
                String id = data != null ? data.optString("id", null) : obj.optString("id", null);
                if (id != null && !id.isEmpty()) return id;
            } catch (Exception ignored) {}
            try { Thread.sleep(300); } catch (InterruptedException e) { return null; }
        }
        return null;
    }

    private static String http(String url, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Authorization", OpenCodeService.getBasicAuthHeader());
        try {
            if (body != null) {
                c.setRequestMethod("POST");
                c.setRequestProperty("Content-Type", "application/json");
                c.setDoOutput(true);
                c.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            InputStream stream = code >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            if (stream != null) {
                try (InputStream in = stream) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) != -1) o.write(buf, 0, n);
                }
            }
            String txt = new String(o.toByteArray(), StandardCharsets.UTF_8);
            if (code >= 400) {
                throw new IOException("HTTP " + code + " from " + url + ": " + txt);
            }
            return txt;
        } finally {
            c.disconnect();
        }
    }

    private static boolean serverUp() {
        return OpenCodeService.serverUp();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            List<Uri> picked = resultCode == RESULT_OK ? extractResultUris(data) : null;
            if (cb != null) {
                if (picked != null && !picked.isEmpty()) {
                    for (Uri u : picked) takePersistableQuietly(u);
                    cb.onReceiveValue(picked.toArray(new Uri[0]));
                    // Keep an on-disk copy in the workspace so the AI can also read by path.
                    importUrisInBackground(picked, false);
                } else {
                    cb.onReceiveValue(null);
                }
            }
        } else if (requestCode == REQ_PICK_FILES) {
            if (resultCode == RESULT_OK && data != null) {
                List<Uri> picked = extractResultUris(data);
                if (picked != null && !picked.isEmpty()) {
                    for (Uri u : picked) takePersistableQuietly(u);
                    importUrisInBackground(picked, true);
                }
            }
        } else if (requestCode == REQ_VOICE && resultCode == RESULT_OK && data != null) {
            ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (matches != null && !matches.isEmpty()) {
                String spoken = matches.get(0);
                if (spoken != null && !spoken.trim().isEmpty()) {
                    pendingSharedPrompt = spoken.trim();
                    deliverPendingPromptOrAction();
                }
            }
        }
    }

    private void handleBackAction() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("(function(){\n"
            + "  var dlgs = document.querySelectorAll('[role=\"dialog\"], [role=\"menu\"], [role=\"listbox\"], [data-slot=\"dialog-content\"]');\n"
            + "  for (var i = 0; i < dlgs.length; i++) { var dlg = dlgs[i];\n"
            + "  if (dlg && dlg.getBoundingClientRect().width > 0 && dlg.getBoundingClientRect().height > 0) {\n"
            + "    window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', keyCode:27, which:27, bubbles:true, cancelable:true}));\n"
            + "    return 'escaped';\n"
            + "  } }\n"
            + "  return 'none';\n"
            + "})()", value -> {
            String res = value != null ? value.replace("\"", "").trim() : "";
            if ("escaped".equals(res)) return;
            if (web.canGoBack()) web.goBack();
            else finish();
        });
    }

    @Override
    public void onBackPressed() {
        handleBackAction();
    }

    @Override
    protected void onDestroy() {
        if (fileCallback != null) {
            try { fileCallback.onReceiveValue(null); } catch (Exception ignored) {}
            fileCallback = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        SharedPreferences prefs = getSharedPreferences("opencode_prefs", MODE_PRIVATE);
        boolean is24_7 = prefs.getBoolean("pref_24_7", false);
        if (isFinishing() && !is24_7) {
            startService(new Intent(this, OpenCodeService.class).setAction(OpenCodeService.ACTION_STOP_SERVICE));
        }
        super.onDestroy();
    }
}
