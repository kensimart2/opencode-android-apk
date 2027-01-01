package com.opencode.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks the GitHub releases feed (at most once per 24 h) and offers the
 * newest APK — preferably the GoFile mirror linked in the release notes —
 * when a newer version than the running build exists. Every failure path is
 * silent: an update check must never disturb app startup.
 */
public final class UpdateChecker {

    private static final String TAG = "OcUpdateChecker";
    private static final String LATEST_RELEASE_URL =
            "https://api.github.com/repos/kensimart2/opencode-android-apk/releases/latest";
    private static final String DISCORD_URL = "https://discord.gg/cgpU7MvsSg";
    private static final long CHECK_INTERVAL_MS = 24L * 60L * 60L * 1000L;
    private static final long SNOOZE_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final String PREFS = "opencode_prefs";
    private static final String KEY_LAST_CHECK = "update_last_check_ms";
    private static final String KEY_SNOOZED_VERSION = "update_snoozed_version";
    private static final String KEY_SNOOZE_UNTIL = "update_snooze_until_ms";
    private static final Pattern GOFILE_PATTERN =
            Pattern.compile("https://gofile\\.io/d/[A-Za-z0-9]+");
    private static final AtomicBoolean CHECKING = new AtomicBoolean(false);

    private UpdateChecker() {}

    /** Kick off a background check; no-op when checked recently or already running. */
    public static void maybeCheck(final Activity activity) {
        if (activity == null) return;
        try {
            final SharedPreferences prefs =
                    activity.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            final long now = System.currentTimeMillis();
            if (now - prefs.getLong(KEY_LAST_CHECK, 0L) < CHECK_INTERVAL_MS) return;
            if (!CHECKING.compareAndSet(false, true)) return;
            prefs.edit().putLong(KEY_LAST_CHECK, now).apply();

            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String json = fetch(LATEST_RELEASE_URL);
                        final String tag = extractJsonStringField(json, "tag_name");
                        if (tag == null) return;
                        String latest = normalizeVersion(tag);
                        if (!isNewerVersion(latest, BuildConfig.VERSION_NAME)) return;
                        if (latest.equals(prefs.getString(KEY_SNOOZED_VERSION, ""))
                                && System.currentTimeMillis() < prefs.getLong(KEY_SNOOZE_UNTIL, 0L)) {
                            return;
                        }
                        String body = extractJsonStringField(json, "body");
                        String downloadUrl = extractGoFileLink(body != null ? body : json);
                        if (downloadUrl == null) {
                            downloadUrl = extractJsonStringField(json, "html_url");
                        }
                        if (downloadUrl == null) return;
                        final String version = latest;
                        final String url = downloadUrl;
                        activity.runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                showUpdateDialog(activity, prefs, version, url);
                            }
                        });
                    } catch (Throwable t) {
                        Log.d(TAG, "Update check failed silently", t);
                    } finally {
                        CHECKING.set(false);
                    }
                }
            }, "oc-update-check").start();
        } catch (Throwable t) {
            CHECKING.set(false);
            Log.d(TAG, "Update check failed silently", t);
        }
    }

    private static void showUpdateDialog(final Activity activity, final SharedPreferences prefs,
                                         final String version, final String downloadUrl) {
        try {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            AlertDialog.Builder builder = new AlertDialog.Builder(activity);
            builder.setTitle(R.string.update_available_title);
            builder.setMessage(activity.getString(R.string.update_available_msg, version)
                    + "\n\n" + activity.getString(R.string.update_discord_ps));
            builder.setNeutralButton(R.string.update_join_discord, (dialog, which) -> {
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(DISCORD_URL)));
                } catch (Exception ignored) {}
            });
            builder.setPositiveButton(R.string.update_download, (dialog, which) -> {
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)));
                } catch (Exception ignored) {}
            });
            builder.setNegativeButton(R.string.update_later, (dialog, which) -> {
                try {
                    prefs.edit()
                            .putString(KEY_SNOOZED_VERSION, version)
                            .putLong(KEY_SNOOZE_UNTIL, System.currentTimeMillis() + SNOOZE_MS)
                            .apply();
                } catch (Exception ignored) {}
            });
            builder.show();
        } catch (Throwable t) {
            Log.d(TAG, "Could not show update dialog", t);
        }
    }

    private static String fetch(String url) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("User-Agent", "OpenCode-Android-UpdateChecker");
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            InputStream in = conn.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            in.close();
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // ---- Pure helpers (covered by JVM unit tests) ----

    static String normalizeVersion(String version) {
        if (version == null) return "";
        String v = version.trim();
        if (v.startsWith("v") || v.startsWith("V")) v = v.substring(1);
        return v;
    }

    static boolean isNewerVersion(String latest, String current) {
        return compareVersions(latest, current) > 0;
    }

    static int compareVersions(String a, String b) {
        int[] pa = parseVersion(a);
        int[] pb = parseVersion(b);
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int x = i < pa.length ? pa[i] : 0;
            int y = i < pb.length ? pb[i] : 0;
            if (x != y) return x < y ? -1 : 1;
        }
        return 0;
    }

    private static int[] parseVersion(String version) {
        String v = normalizeVersion(version);
        if (v.isEmpty()) return new int[0];
        String[] parts = v.split("\\.");
        int[] out = new int[parts.length];
        for (int i = 0; i < parts.length; i++) {
            String digits = leadingDigits(parts[i]);
            out[i] = digits.isEmpty() ? 0 : Integer.parseInt(digits);
        }
        return out;
    }

    private static String leadingDigits(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') break;
            sb.append(c);
        }
        return sb.toString();
    }

    static String extractGoFileLink(String text) {
        if (text == null) return null;
        Matcher m = GOFILE_PATTERN.matcher(text);
        return m.find() ? m.group() : null;
    }

    /** Minimal JSON string-field extractor (good enough for release payloads). */
    static String extractJsonStringField(String json, String field) {
        if (json == null || field == null) return null;
        Pattern p = Pattern.compile(
                "\"" + Pattern.quote(field) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
        Matcher m = p.matcher(json);
        if (!m.find()) return null;
        return unescapeJsonString(m.group(1));
    }

    private static String unescapeJsonString(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '\\' || i + 1 >= s.length()) {
                sb.append(c);
                continue;
            }
            char next = s.charAt(++i);
            switch (next) {
                case 'n': sb.append('\n'); break;
                case 't': sb.append('\t'); break;
                case 'r': sb.append('\r'); break;
                case 'b': sb.append('\b'); break;
                case 'f': sb.append('\f'); break;
                case 'u':
                    if (i + 4 < s.length()) {
                        try {
                            sb.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16));
                            i += 4;
                        } catch (NumberFormatException ignored) {
                            sb.append('u');
                        }
                    } else {
                        sb.append('u');
                    }
                    break;
                default: sb.append(next); break;
            }
        }
        return sb.toString();
    }
}
