package com.opencode.android;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Copies user-picked / shared files (content:// URIs) into the OpenCode workspace
 * ({@code <OpenCode>/.uploads/<timestamp>/}) so the local AI engine can read them
 * from the plain filesystem. Pure helpers (sanitize/unique/extension/text
 * detection) use only java.* APIs and are unit-testable on the JVM.
 */
final class FileImporter {

    static final long MAX_FILE_BYTES = 100L * 1024L * 1024L;
    static final long MAX_TOTAL_BYTES = 200L * 1024L * 1024L;
    static final int MAX_FILES = 20;
    static final int TEXT_PREVIEW_BYTES = 64 * 1024;
    static final int TOTAL_PREVIEW_CHARS = 128 * 1024;

    private static final Set<String> TEXT_EXTS = new HashSet<>(Arrays.asList(
        "txt", "md", "markdown", "rst", "adoc",
        "json", "jsonc", "json5", "xml", "html", "htm", "css", "scss", "less",
        "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte",
        "java", "kt", "kts", "scala", "groovy", "gradle",
        "c", "h", "cpp", "hpp", "cc", "hh", "cs", "go", "rs", "swift", "dart",
        "py", "rb", "php", "pl", "pm", "lua", "r", "jl", "clj", "cljs",
        "ex", "exs", "erl", "hrl", "hs", "ml", "fs", "fsx", "vb", "asm", "s",
        "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd",
        "csv", "tsv", "log", "yaml", "yml", "toml", "ini", "cfg", "conf",
        "properties", "env", "sql", "graphql", "proto", "tex", "bib",
        "diff", "patch", "dockerfile", "makefile", "cmake",
        "svg", "srt", "vtt", "ass", "ics", "vcf", "eml"
    ));

    private static final Set<String> BINARY_EXTS = new HashSet<>(Arrays.asList(
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "heic", "heif", "avif", "tiff", "tif",
        "pdf", "zip", "tar", "gz", "bz2", "xz", "7z", "rar", "zst", "lz4",
        "apk", "aab", "dex", "jar", "war", "so", "dll", "exe", "bin", "dylib", "class",
        "mp3", "mp4", "mov", "avi", "mkv", "wav", "ogg", "flac", "webm", "m4a", "m4v", "3gp",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "epub", "mobi",
        "ttf", "otf", "woff", "woff2", "eot", "db", "sqlite", "sqlite3"
    ));

    private FileImporter() {}

    static final class CopyOutcome {
        File file;
        String name = "file";
        long size;
        String mime = "application/octet-stream";
        String error;

        boolean ok() { return file != null && error == null; }
    }

    /** New timestamped uploads directory under {@code .uploads/} (never reuses a previous batch). */
    static File newUploadsDir(File workspace) {
        File root = new File(workspace, ".uploads");
        if (!root.exists()) root.mkdirs();
        String stamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        File dir = new File(root, stamp);
        int n = 0;
        while (dir.exists()) {
            dir = new File(root, stamp + "-" + (++n));
        }
        dir.mkdirs();
        return dir;
    }

    static CopyOutcome copy(Context ctx, Uri uri, File dir, long remainingBytes) {
        CopyOutcome out = new CopyOutcome();
        if (uri == null) {
            out.error = "null uri";
            return out;
        }
        out.name = sanitizeFileName(displayName(ctx, uri));
        File part = null;
        try {
            if (!dir.exists() && !dir.mkdirs()) {
                throw new IOException("cannot create " + dir.getAbsolutePath());
            }
            out.mime = mimeFor(ctx, uri, out.name);
            long limit = Math.min(MAX_FILE_BYTES, Math.max(0L, remainingBytes));
            File dest = uniqueFile(dir, out.name);
            part = new File(dir, dest.getName() + ".part");
            int pn = 0;
            while (part.exists()) {
                part = new File(dir, dest.getName() + ".part" + (++pn));
            }

            InputStream in = ctx.getContentResolver().openInputStream(uri);
            if (in == null) throw new IOException("cannot open source");

            long total = 0;
            boolean tooLarge = false;
            try (InputStream src = in;
                 OutputStream os = new FileOutputStream(part)) {
                byte[] buf = new byte[262144];
                int r;
                while ((r = src.read(buf)) != -1) {
                    total += r;
                    if (total > limit) {
                        tooLarge = true;
                        break;
                    }
                    os.write(buf, 0, r);
                }
                os.flush();
            }
            if (tooLarge) {
                part.delete();
                out.error = "TOO_LARGE";
                out.size = total;
                return out;
            }
            if (!part.renameTo(dest)) {
                throw new IOException("cannot finalize file");
            }
            out.file = dest;
            out.name = dest.getName();
            out.size = total;
            return out;
        } catch (Exception e) {
            if (part != null && part.exists()) part.delete();
            out.error = e.getClass().getSimpleName()
                + (e.getMessage() != null ? ": " + e.getMessage() : "");
            return out;
        }
    }

    /** Strips directories/traversal, unsafe chars and leading dots; caps length while keeping the extension. */
    static String sanitizeFileName(String raw) {
        if (raw == null) return "file";
        String s = raw.trim();
        int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (slash >= 0) s = s.substring(slash + 1);
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7F || ":*?\"<>|".indexOf(c) >= 0) {
                b.append('_');
            } else {
                b.append(c);
            }
        }
        s = b.toString().trim();
        while (s.startsWith(".")) s = s.substring(1);
        while (s.endsWith(".")) s = s.substring(0, s.length() - 1);
        if (s.isEmpty()) return "file";
        if (s.length() > 180) {
            String ext = extensionOf(s);
            int keep = ext.isEmpty() ? 180 : Math.max(1, 180 - ext.length() - 1);
            s = s.substring(0, Math.min(keep, s.length())) + (ext.isEmpty() ? "" : "." + ext);
            while (s.startsWith(".")) s = s.substring(1);
            if (s.isEmpty()) return "file";
        }
        return s;
    }

    static File uniqueFile(File dir, String name) {
        String safe = sanitizeFileName(name);
        File f = new File(dir, safe);
        if (!f.exists()) return f;
        String ext = extensionOf(safe);
        String base = ext.isEmpty() ? safe : safe.substring(0, safe.length() - ext.length() - 1);
        for (int i = 2; i < 10000; i++) {
            f = new File(dir, base + " (" + i + ")" + (ext.isEmpty() ? "" : "." + ext));
            if (!f.exists()) return f;
        }
        return new File(dir, safe + "-" + System.currentTimeMillis());
    }

    static String extensionOf(String name) {
        if (name == null) return "";
        int d = name.lastIndexOf('.');
        if (d <= 0 || d == name.length() - 1) return "";
        return name.substring(d + 1).toLowerCase(Locale.US);
    }

    static String displayName(Context ctx, Uri uri) {
        if (uri == null) return "file";
        try {
            Cursor c = ctx.getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (idx >= 0) {
                            String v = c.getString(idx);
                            if (v != null && !v.trim().isEmpty()) return v;
                        }
                    }
                } finally {
                    c.close();
                }
            }
        } catch (Exception ignored) {}
        try {
            String seg = uri.getLastPathSegment();
            if (seg != null && !seg.isEmpty()) {
                try {
                    seg = URLDecoder.decode(seg, "UTF-8");
                } catch (Exception ignored) {}
                if (!seg.trim().isEmpty()) return seg;
            }
        } catch (Exception ignored) {}
        return "file";
    }

    static String mimeFor(Context ctx, Uri uri, String name) {
        String m = null;
        try {
            m = ctx.getContentResolver().getType(uri);
        } catch (Exception ignored) {}
        if (m != null && !m.isEmpty()) return m;
        String byExt = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extensionOf(name));
        return byExt != null ? byExt : "application/octet-stream";
    }

    static boolean isTextLike(String mime, String name) {
        String ext = extensionOf(name);
        if (BINARY_EXTS.contains(ext)) return false;
        if (TEXT_EXTS.contains(ext)) return true;
        if (mime == null) return false;
        String m = mime.toLowerCase(Locale.US);
        if (m.startsWith("text/")) return true;
        return m.equals("application/json")
            || m.equals("application/javascript")
            || m.equals("application/ecmascript")
            || m.equals("application/xml")
            || m.endsWith("+xml")
            || m.endsWith("+json")
            || m.equals("image/svg+xml");
    }

    /**
     * Reads up to {@link #TEXT_PREVIEW_BYTES} as UTF-8 text, or null when the
     * content looks binary (NUL bytes / excessive replacement characters).
     */
    static String readTextPreview(File f) {
        try (InputStream in = new FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int remaining = TEXT_PREVIEW_BYTES;
            int r;
            while (remaining > 0 && (r = in.read(buf, 0, Math.min(buf.length, remaining))) != -1) {
                for (int i = 0; i < r; i++) {
                    if (buf[i] == 0) return null;
                }
                out.write(buf, 0, r);
                remaining -= r;
            }
            String s = new String(out.toByteArray(), StandardCharsets.UTF_8);
            int replacements = 0;
            for (int i = 0; i < s.length(); i++) {
                if (s.charAt(i) == '�') replacements++;
            }
            if (replacements > Math.max(4, s.length() / 50)) return null;
            if (s.endsWith("�")) s = s.substring(0, s.length() - 1);
            return s;
        } catch (Exception e) {
            return null;
        }
    }
}
