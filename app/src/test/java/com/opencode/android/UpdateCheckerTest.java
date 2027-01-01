package com.opencode.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** JVM unit tests for the pure helpers in {@link UpdateChecker}. */
public class UpdateCheckerTest {

    @Test
    public void newerPatchMinorMajorDetected() {
        assertTrue(UpdateChecker.isNewerVersion("5.2.0", "5.1.1"));
        assertTrue(UpdateChecker.isNewerVersion("5.1.2", "5.1.1"));
        assertTrue(UpdateChecker.isNewerVersion("6.0.0", "5.9.9"));
        assertFalse(UpdateChecker.isNewerVersion("5.1.1", "5.1.1"));
        assertFalse(UpdateChecker.isNewerVersion("5.1.0", "5.1.1"));
        assertFalse(UpdateChecker.isNewerVersion("5.1", "5.1.1"));
    }

    @Test
    public void leadingVAndMissingPartsHandled() {
        assertEquals(0, UpdateChecker.compareVersions("v5.2.0", "5.2.0"));
        assertEquals(0, UpdateChecker.compareVersions("V5.2", "5.2.0"));
        assertTrue(UpdateChecker.compareVersions("v5.10.0", "5.9.9") > 0);
        assertEquals("5.2.0", UpdateChecker.normalizeVersion(" v5.2.0 "));
        assertEquals(0, UpdateChecker.compareVersions(null, ""));
    }

    @Test
    public void goFileLinkExtractedFromReleaseBody() {
        String body = "notes\nDownload also available via GoFile: https://gofile.io/d/LQdlXIbf\nend";
        assertEquals("https://gofile.io/d/LQdlXIbf", UpdateChecker.extractGoFileLink(body));
        assertNull(UpdateChecker.extractGoFileLink("no mirror here"));
        assertNull(UpdateChecker.extractGoFileLink(null));
    }

    @Test
    public void jsonStringFieldExtractedAndUnescaped() {
        String json = "{\"tag_name\":\"v5.2.0\",\"html_url\":\"https://github.com/x/y\\u002freleases\","
                + "\"body\":\"see https:\\/\\/gofile.io\\/d\\/AbC123\"}";
        assertEquals("v5.2.0", UpdateChecker.extractJsonStringField(json, "tag_name"));
        String body = UpdateChecker.extractJsonStringField(json, "body");
        assertEquals("https://gofile.io/d/AbC123", UpdateChecker.extractGoFileLink(body));
        assertNull(UpdateChecker.extractJsonStringField(json, "missing_field"));
        assertNull(UpdateChecker.extractJsonStringField(null, "tag_name"));
    }
}
