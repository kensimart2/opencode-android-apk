# Changelog

All notable changes to this unofficial Android port (`Zar-Manah/opencode-android-apk`) are documented in this file.

## [5.9.1] - 2027-01-02

### Fixed
- **Back button missed visible dialogs.** `handleBackAction()`'s JS used
  `querySelector` (first match) — with a hidden dialog first in the DOM,
  Escape was never sent and Back exited the app instead of closing the
  open dialog. Now loops all dialogs/menus/listboxes (same fix class as
  the enhancer's `hasOpenModal` in v5.6.3).
- **Stale WASM after app updates.** The local Rune static server sent
  `Cache-Control: public, max-age=86400` without validators, so WebView
  could serve the previous version's cached bundle for a day after an
  update re-extracted `rune-web`. Assets now get an ETag
  (size+mtime, changes on re-extract) with `max-age=0, must-revalidate`
  and proper `304 Not Modified` handling for `If-None-Match`.

### Changed
- **Light splash, no black flash.** `MainActivity`'s splash wrap and the
  WebView background were still black while the default theme is white
  (v5.7.0): splash is now `#FAFAFA` with dark brand text and an amber
  progress fill, the WebView background matches, and the splash fades
  out (180 ms) instead of cutting. Splash dismissal additionally fires
  from the bridge-alive probe (`ensureMobileScriptInjected`) instead of
  only the blind 2.8 s/4.5 s timers — slow first boots no longer drop
  to a blank canvas with the splash gone.
- `Theme.OpenCode` now sets `windowLightStatusBar` /
  `windowLightNavigationBar` (icons were white-on-white since the white
  bars landed in v5.7.0).
- WebView `setMediaPlaybackRequiresUserGesture(false)` so TTS replies
  play without a preceding tap.

## [5.9.0] - 2027-01-02

### Changed
- **Motion pass: tab switches, scroll-in rows, and AI activity now animate.**
  New `patches/rune-cpnk-motion.patch` (upstream `2f3114d4`):
  - `TimelineHost::software_decorative_reduced()` now returns false in the
    CPNK build, re-enabling upstream's decorative motion suite on the
    software/canvas tier the phone settles on: the Working label's shimmer
    sweep and rolling relabels, streaming line reveals, status-line flights,
    activity tiles and growth springs. Sole-use call sites (compaction,
    timeline suppress flag, jump loading pill, gap glide) now also gate on
    `reduced_motion()`, so Reduce Motion still wins everywhere.
  - Fresh sessions/tabs enter with a 0.24 s fade+rise on the per-session
    content region (`shell/view/session.rs`); parked-tab region reuse stays
    instant.
  - Timeline rows get a 0.16 s fade+rise on mount (`cpnk_row_enter` in
    `timeline/mod.rs`, all row return paths incl. the virtualized builder),
    so messages land softly and history fades in while scrolling; turn steps
    (thoughts, tool calls, text) get the same entrance in `turns/view.rs`
    as the run produces them, placeholders keeping their tuned exit.
- **Enhancer micro-animations** (`mobile-enhancer.js`): home panel fades in,
  the five suggestion chips stagger up, file toasts slide in; all disabled
  under `prefers-reduced-motion`.

### Added
- `patches/rune-cpnk-motion.patch`, applied by `scripts/build-cpnk-rune.sh`
  after the desktop patch; Rune CI cache key hashes all five patches.

## [5.8.0] - 2027-01-02

### Changed
- **Full overhaul: the phone now renders the desktop UI.** Analysis of the
  upstream source (the pinned `2f3114d4` is `anomalyco/opencode-rune` dev,
  2026-12-13 — the repo was archived 2026-12-16 and its only later commit
  adds a sunset modal, so the pin is effectively final) showed why earlier
  changes looked like "no change": `features/narrow` switches any window
  under 768 CSS px to a mobile layout (bottom tabs/more drawers, stripped
  session chrome), and Home drops to its Narrow tier (projects dropdown).
  New `patches/rune-cpnk-desktop.patch` removes that switch at source:
  `is_narrow_viewport()` always returns false (Mode stays Wide — top tab
  strip, full session header, complete composer; its toolbar folding and
  the header fit logic already adapt desktop chrome to small widths), and
  Home's `Tier::of()` resolves below `lg` to the desktop Medium layout
  (project picker inside the search field, full-width sessions list,
  Settings/Help foot) instead of the narrow dropdown. The two-column Wide
  home grid is preserved from 1024 px up. The enhancer greeting/chips
  stack remains anchored above the (now desktop) composer.

### Added
- `patches/rune-cpnk-desktop.patch` (upstream `2f3114d4`:
  `features/narrow/src/machine.rs`, `apps/desktop/src/shell/view/home.rs`),
  applied by `scripts/build-cpnk-rune.sh` after the theme, empty-state and
  light-default patches; Rune CI cache key hashes all four patches.

## [5.7.0] - 2027-01-02

### Changed
- **White background by default.** The CPNK build now resolves Rune's `System`
  colour scheme to Light at source level (new `patches/rune-cpnk-light-default.patch`
  on `Scheme::color_scheme`, so the saved-settings default `System` paints the
  light CPNK palette with a white chat background instead of following the phone
  into dark). An explicit Dark picked in Rune's Appearance settings still wins.
  The native `Theme.OpenCode` window/status/navigation background also flips
  `#080808` -> white so the chrome around WebView matches.
- **Home greeting moved to the bottom stack.** The `#oc-cpnk-home` panel is now
  bottom-anchored (`justify-content:flex-end`): greeting + suggestion chips sit
  as one group directly above the composer instead of the greeting floating
  pinned under the header (read as a rendering bug against the mid-screen
  composer). Site preview mock mirrors both changes and opens in the light scheme.

### Added
- `patches/rune-cpnk-light-default.patch` (upstream `2f3114d4`, `features/settings/src/types.rs`).

## [5.6.3] - 2027-01-01

### Fixed (full-app bug sweep)
- **Plain chat background (matches the reference apps)**: the home panel's gradient backdrop (`linear-gradient(... .94 → 0)`, dark + light) is removed. Its only purpose was masking Rune's wordmark, which v5.6.2 removed at source — keeping it would leave a faint tint band over a now-clean background. The empty chat now shows Rune's uniform theme background behind greeting/chips/composer, exactly like the TRAE-style reference. The website preview mock (`site/index.html`, `.m-stage`) was flattened the same way.
- **`hasOpenModal()` checked only the first dialog**: `querySelector('[role="dialog"], …')` could return a hidden element while a later dialog was actually open, wrongly keeping the attach/mic pill (and home overlay) visible over modal UI. Now iterates all dialogs/menus and reports open if any is visible. Regression test: hidden dialog first + visible dialog second hides the pill; removing both restores it.
- **`_ocInsertPrompt` textarea-only path could silently no-op**: if a composer build has no `<textarea>` (contenteditable textbox only), chip taps and attachment-prompt fallbacks returned `false` without inserting. Added a contenteditable fallback (focus textbox, placeholder-aware base text, `execCommand insertText` with text-node + `input` event fallback, same autoSubmit/refresh tails). Regression test removes the textarea and asserts insertion lands in the textbox.

### Audit (checked, no further defects found)
- All 11 Java files parse clean (javalang); `onRenderProcessGone` correctly has no `@Override` (compile-stub mismatch that broke CI in v5.2.0 stays fixed); ports consistent (`PORT=4096` engine, `RUNE_PORT=4097` Rune UI, `SERVER_URL` matches); `getServerPassword()` never returns null (48-hex generated), so `buildSessionUrl`'s password path is safe; no hardcoded version strings in Java (`UpdateChecker` reads `BuildConfig.VERSION_NAME`, numeric per-component compare, GoFile-first, silent-fail — verified by reading); enhancer injection probe/retry and pending prompt/file delivery in `MainActivity` reviewed sound.
- Resources: all `res/**/*.xml` + `AndroidManifest.xml` well-formed; strings parity exact (77 keys × EN/ES/ID, no dupes/missing); `memory.json` valid JSON, `opencode.jsonc` valid JSONC (comment-aware parse); workflow YAML valid; `bash -n` clean on all scripts; asset paths referenced from Java are provided by `fetch-assets.sh`'s verified bundle (SHA-256 checked).
- Manifest: only `MainActivity` exported (launcher); storage permissions scoped (`READ maxSdk 32`, `WRITE maxSdk 29`, `MANAGE_EXTERNAL_STORAGE` for the `/storage/emulated/0/OpenCode/` workspace design).

### Changed (version)
- Version bump `5.6.2` (`236`) → `5.6.3` (`237`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes; Rune WASM unchanged from v5.6.2 (cache-warm, patch-hash key unchanged).

## [5.6.2] - 2027-01-01

### Changed (removed at the Rune source level — answering "can't it be changed?")
- **Yes it can: the "opencode" wordmark and provider-tip banner are now removed in Rune's own Rust code** via new `patches/rune-cpnk-empty-state.patch`, applied by `scripts/build-cpnk-rune.sh` (env `RUNE_EXTRA_PATCH`) right after the theme patch; the Rune CI cache key now hashes both patches. Changes: (1) `apps/desktop/src/surfaces/egg.rs` (wasm wordmark) — the 40-rect "opencode" letter logo is no longer attached to the wordmark box (box geometry preserved, so composer positioning is byte-identical); (2) `apps/desktop/src/shell/view/splash.rs` — first-launch splash wordmark disabled the same way; (3) `apps/desktop/src/shell/view/home/tip.rs` — `visible()` now always returns false, so the "Connect to 75+ providers…" banner is never rendered (Home foot and new-session foot both funnel through it). The patch was verified to apply cleanly to pristine upstream `2f3114d433a1` on top of the theme patch. The enhancer's wordmark masking and tip-dismiss retry remain as harmless fallbacks (they simply find nothing), so there is no first-frame flash left to mitigate.
- Version bump `5.6.1` (`235`) → `5.6.2` (`236`) including matching release-workflow artifact/tag names. No Java changes; the Rune WASM build changes only by the two source patches above (full recompile in CI, cache keyed on patch contents).

## [5.6.1] - 2027-01-01

### Fixed
- **Rune wordmark flash on every New Session press**: the big "opencode" splash is Rune's own empty-session art, painted before our overlay can react (MutationObserver → rAF → 150 ms floor → 400 ms content cache). Mitigations in `mobile-enhancer.js`: a session-id change now sets `forceVisCheck` to bypass the 150 ms floor so the panel + wordmark-masking run on the very next frame, and the home panel gradient stays near-opaque down to 55% of the panel (`.92` alpha, fading only after 78%) in both themes so letter bottoms beside the composer are masked too.
- **"Connect to 75+ providers…" tip banner reappearing in every new chat**: `maybeDismissProviderTip` was one-shot (`tipDismissAttempted`) — if the banner wasn't mounted at the 1.5 s boot attempt it never retried. It is now a throttled retry (max one attempt per 5 s from the visibility check, plus a forced attempt 700 ms after every session change) until Rune's dismiss tap lands and hides the tip for 30 days. jsdom regression: tip re-dismissed after a session change (`session=session-baru` pushState).

### Changed (version)
- Version bump `5.6.0` (`234`) → `5.6.1` (`235`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes; the Rune WASM build is unchanged from v5.6.0 (cache-warm). The GitHub Pages site from PR #15 is unaffected (still awaiting the one-time Settings → Pages activation by the repo owner).

## [5.6.0] - 2027-01-01

### Changed (full revamp of the empty-chat home overlay, from the user's v5.5.1 screenshot)
- **Two-zone home panel instead of a floating stack**: `#oc-cpnk-home` is now a full-height flex panel starting below Rune's header (`top: 72px; bottom: 0`) with `padding-bottom` set from the composer position. The greeting zone (amber gradient CPNK logo mark + greeting + sub-copy) is pinned at the top; the chip stack is anchored just above the composer via `margin-top: auto`. The v5.5.1 layout stacked everything directly above Rune's mid-screen empty-state composer, leaving the lower half of the screen a void.
- **Gradient backdrop masks the Rune wordmark**: the panel paints a navy→transparent gradient (CPNK bg-deep at .94→.90→.5→0; white equivalent in light theme) behind the greeting/chips. Root cause of the ghosting in the screenshot: the v5.5.1 chips were translucent (`rgba(21,24,41,.88)`) and the wordmark-hide only targeted the first matching element — split-letter spans, svg text, or a mirror copy meant the visible letters stayed. Chips are now fully opaque, and the backdrop guarantees masking even if the wordmark is painted underneath.
- **Watermark detection collects all candidates**: `findRuneWatermarks()` returns every plausible "opencode" wordmark element (single text node, split-letter containers via flattened text + largish font or small subtree, svg `text` elements) with a minimum on-screen size; all are hidden while the greeting is up and restored afterwards (tracked as a list, cleaned up when replaced).
- **Chips are full-width suggestion rows**: icon in an amber-tinted rounded tile + label + trailing arrow, 44px rows, solid `#171B2E` cards (white in light theme), replacing the hanging pills.
- **Responsive sizing**: the chip stack's `max-height` is computed each scan from the actual space between the greeting block and the composer; below 260px the panel switches to a compact mode (smaller greeting/logo, tighter rows, sub-copy hidden) so chips are clipped gracefully instead of overlapping the composer.

### Changed (version)
- Version bump `5.5.1` (`233`) → `5.6.0` (`234`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes; the Rune WASM build is unchanged (cache-warm). Empty-chat detection from v5.5.1 (placeholder-aware composer check, settle window, cap 2400) is unchanged.

## [5.5.1] - 2027-01-01

### Fixed
- **Empty-chat greeting/chips now appear on device (v5.5.0 regression, from the user's screenshot)**: on a real phone the v5.5.0 overlay never showed on fresh chats. Root causes in `mobile-enhancer.js`: (1) the composer-empty check read a textbox composer's placeholder text ("Ask anything, / for commands, @ for context...") as typed text, permanently hiding the overlay; (2) the absolute mirror-text cap (460 chars) sat below a real Rune session's chrome text; (3) the per-session baseline could be captured before Rune finished mounting, so normal UI growth looked like conversation content. Fixes: placeholder-aware composer-text detection (`promptHasText`: placeholder attributes + Rune's known placeholder), composer subtree/overlap exclusion in the long-text scan, a 2.5 s baseline settle window absorbing mount-time growth, cap raised to 2400, and Rune's empty-state "opencode" wordmark treated as a positive empty-chat signal — also hidden (`.oc-rune-watermark-hide`) while the greeting is shown so they don't collide. jsdom regression tests cover the placeholder-textbox and wordmark cases from the screenshot.
- **Attach/mic pill no longer covers the composer's model row on empty chats**: Rune centers the composer mid-screen when empty, but the pill's 0.5×viewport-height bottom clamp forced it down onto the model/"Default" selectors (visible in the screenshot). The clamp now only keeps the 48px pill itself on-screen; the home overlay's bottom clamp was similarly relaxed (`vh - 70`) so it follows the composer when the keyboard raises it.

### Changed (version)
- Version bump `5.5.0` (`232`) → `5.5.1` (`233`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes; the Rune WASM build is unchanged from v5.5.0 (cache-warm).

## [5.5.0] - 2027-01-01

### Added
- **Empty-chat start screen (TRAE-style concept)**: `mobile-enhancer.js` now renders a DOM overlay above the composer on fresh/empty chats — a large greeting ("Hey there, Talk to CPNK, ship your code.") and five suggestion chips (Build me an app, Understand this project, Fix a bug, Write some code, Brainstorm ideas) with inline SVG icons. Tapping a chip inserts its starter prompt into Rune's composer via `_ocInsertPrompt` (never auto-sends). The overlay is theme-aware (navy glass + amber on dark, white cards on light), anchored above the composer/pill and following keyboard/viewport moves, and hides as soon as the chat has content: detection combines long own-text elements in the central band, mirror-text growth against a per-session baseline captured at session start, an absolute mirror-text cap, a non-empty composer check, and modal suppression — all cached at 400 ms to preserve the anti-lag design. Delivery via the host overlay (instead of patching Rune's Rust composer/dock views) keeps the upstream WASM build a color-only patch and makes the concept fully testable in jsdom.

### Changed (version)
- Version bump `5.4.0` (`231`) → `5.5.0` (`232`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes; the Rune WASM build is unchanged from v5.4.0 (cache-warm).

## [5.4.0] - 2027-01-01

### Added
- **CPNK-themed chat (Rune rebuilt from source)**: release builds now compile the Rune web client (wasm32) in CI from the pinned upstream commit (`2f3114d433a1`) with `patches/rune-cpnk-theme.patch` applied, via the reusable `build-rune.yml` workflow + `scripts/build-cpnk-rune.sh` (a faithful bash translation of upstream `scripts/web.ps1`: same cargo profile/rustflags, wasm-bindgen, Binaryen `-Oz` pass, mermaid/spell guest modules, staging copies, node packaging steps, Brotli sidecars). The patch recolors the default dark theme to the CPNK brand — navy backgrounds (`#0B0D17` base, `#151829`/`#1D2138`/`#262C4A` layers), lavender-white text (`#F2F4FF`/`#9AA3C7`/`#77809F`), and amber accents (`#FFB224`) for focus rings, selection, and interactive icons — and renames the default theme entry to **CPNK**. Layout/behavior/code syntax colors are untouched. During the swap, files that exist only in the Zar-Manah bundle (e.g. `android-boot.js`, incl. its `<script>` tag transplant into `index.html`) are preserved, and the swap aborts unless the built `themes.json` carries the CPNK theme. Cargo registry + `target/` are cached between runs.

### Changed (version)
- Version bump `5.3.1` (`230`) → `5.4.0` (`231`) including matching release-workflow artifact/tag names. Bundled engine/toolchain assets unchanged (only `rune-web.tar.gz` is now built in-workflow instead of taken from the v5.0.5 bundle).

## [5.3.1] - 2027-01-01

### Fixed
- **Attach/mic pill overlapped the composer**: the v5.2.0 corner-docking placed the pill's bottom edge below the textbox bottom, so the 48dp pill body sat on top of the composer's corner and covered the placeholder text (visible in user screenshots). The pill now docks fully *above* the composer's top-right corner (`vh - rect.top + 10`), still following keyboard/viewport moves and staying clear of the box.

### Changed (version)
- Version bump `5.3.0` (`229`) → `5.3.1` (`230`) including matching release-workflow artifact/tag names. No Java or bundled-asset changes.

## [5.3.0] - 2027-01-01

### Changed (rebrand)
- **Renamed OpenCode → CPNK** everywhere user-visible: launcher/app name (`R.string.app_name` in EN/ES/ID), setup screen title, boot/splash and shortcut/reminder strings, notification channel + titles (app-name driven), clipboard label, generated project READMEs ("Created with CPNK on Android"), README title/tagline/diagrams, release titles, and release artifact names (`cpnk-android-v<version>-arm64-v8a.apk`, `cpnk-desktop-<variant>-arm64-v8a.apk`). Deliberately unchanged for compatibility: `applicationId` (`com.zarmanah.opencode`), the `/storage/emulated/0/OpenCode/` workspace (incl. `.uploads/` + `.downloads/`), SharedPreferences name, engine/toolchain asset names, and upstream-attribution copy — updates install in place over v5.2.x with sessions/settings intact.

### Fixed
- **Uploads attach as real files**: imported files are no longer pasted into the composer as a path/preview text prompt the user had to delete by hand. The enhancer now reads the on-disk copies back through a new bounded bridge method (`AndroidBridge.readAttachmentBase64`, canonical-path confined to `.uploads/`, 25 MB/file cap), builds browser `File` objects, and hands them to Rune's own `<input type="file">` (preferred) or a synthetic drop on the composer/canvas (verified via the a11y mirror before trusting it). The previous draft-prompt flow remains only as a fallback for >25 MB files or when no attach path works, so the AI can still read everything from `.uploads/`.
- **Setup could loop forever**: `SetupActivity.needed()` required the notifications permission, so skipping it re-showed setup on every launch despite `setup_done`. Notifications/installs are now genuinely optional; only storage access is required.

### Added
- **Discord invite in the update dialog**: when a newer release is found, the dialog message ends with an English "P.S." line and a neutral **Join our Discord** button (discord.gg/cgpU7MvsSg, one tap to the browser), next to Download/Later.
- **Redesigned setup screen**: navy (#0B0D17) + amber (#FFB224) palette distinct from other forks, amber "C" brand badge, plain-English welcome copy (deliberately English in all locales), **Continue** primary button, **Skip** for the optional steps once storage is granted, and no more 180 ms auto-finish — the user taps Continue themselves.
- **First-run orientation hint**: a one-time English toast in the chat points new users at the paperclip (attach files the AI can read) and mic buttons.

### Testing
- jsdom suite updated for the new upload behavior (native bytes reach Rune's file input as a named `File`; the composer text stays empty) with a minimal DataTransfer shim (jsdom lacks it; Chrome WebView has it natively). All previous suites (pill docking, themes, tip dismiss, Send visibility) retained.

### Changed (version)
- Version bump `5.2.0` (`228`) → `5.3.0` (`229`) including matching release-workflow artifact/tag names. Bundled engine/toolchain assets unchanged.

## [5.2.0] - 2027-01-01

### Added
- **In-App Update Checker** (`UpdateChecker.java`): at most once per 24 h (SharedPreferences-gated, single-flight thread) the app fetches `repos/kensimart2/opencode-android-apk/releases/latest`, compares `tag_name` against `BuildConfig.VERSION_NAME`, and when newer shows a dialog offering the download — the GoFile mirror parsed from the release body when present, else the GitHub release page. "Later" snoozes that exact version for 7 days. All failures (offline, rate-limited, malformed payload) are silent. Version comparison, GoFile-link extraction, and the minimal JSON field extractor are pure helpers covered by JVM unit tests.
- **WebView Renderer Crash Recovery**: `WebViewClient.onRenderProcessGone` (API 26+; harmless no-op below) destroys the dead view, detaches it, nulls the reference, and restarts the activity so a fresh WebView loads the last session. A persisted crash counter caps this at 3 restarts per 2-minute window (then a toast asks the user to reopen manually), preventing crash loops.

### Changed
- **Composer-Docked Voice/Attach Pill**: `mobile-enhancer.js` now positions the 📎+mic pill relative to the composer textbox's rect (just below its right corner, clamped to the viewport) instead of a fixed `right:14px;bottom:72px` guess, driven by the existing mutation/rAF checks plus `resize`/`visualViewport` listeners so it follows the soft keyboard and viewport changes. Positions are written only when they move by more than 2 px. The pill also detects Rune's theme via the composer's effective background luminance and switches to a light variant (`oc-light`), and the buttons grew from 34 px to 42 px inside 3 px padding for a 48dp touch target.

### Testing
- **CI test coverage**: new JVM unit tests (`UpdateCheckerTest`: version ordering, `v`-prefix handling, GoFile link/JSON extraction) run via `:app:testReleaseUnitTest`, and new jsdom tests (`tests/mobile-enhancer.test.js`: pill docking math, theme flips, keyboard-move repositioning, plus v5.1.x regressions for upload prompt, Send-button visibility, and provider-tip auto-dismiss) run with jsdom installed outside the repo tree. Both run on every PR with `::error::` annotations on failure.

### Changed (version)
- Version bump `5.1.1` (`227`) → `5.2.0` (`228`) including JUnit 4 test dependency and matching release-workflow artifact/tag names. Bundled engine/toolchain assets unchanged.

## [5.1.1] - 2027-01-01

### Changed
- **Anti-Lag Scrolling**: Replaced `mobile-enhancer.js`'s permanent 250 ms polling loop (which scanned every button and forced layout via `getBoundingClientRect`/`getComputedStyle` 4×/second, even when idle) with mutation-driven checks: a `MutationObserver` coalesced through `requestAnimationFrame` with a 150 ms floor, cached Send/Stop button validation (one rect read instead of a full scan), time-based composer-grace instead of poll counting, `location.href` caching for session reporting, and a full pause while `document.hidden`. Native side now re-injects the enhancer only when a cheap `window._ocRuneBridgeInstalled` probe reports it missing, instead of blind re-injects at 450/1400 ms and on every history update.
- **WebView Performance**: Enabled offscreen pre-raster (API 26+) and an explicit hardware layer, and removed algorithmic darkening / forced-dark repaint passes (Rune is already dark-themed) that taxed the canvas compositor on every frame.

### Added
- **Tidier Chat Chrome**: Attach + mic controls are now a single slim pill anchored bottom-right above the provider tip (shared chrome, no per-button shadows), the toast offset matches, and the Home screen's "Connect to 75+ providers…" tip is auto-dismissed once via its accessibility-mirror dismiss button (Rune then hides it for 30 days; strict same-row heuristic, skipped while a modal is open).

### Changed (version)
- Version bump `5.1.0` (`226`) → `5.1.1` (`227`) with matching release-workflow artifact/tag names. Bundled engine/toolchain assets unchanged.

## [5.1.0] - 2027-01-01

### Added
- **File Upload — AI Can Read Attachments**: New paperclip button next to the voice button in the chat bar (`mobile-enhancer.js` + `AndroidBridge.pickFiles()`). Picked files are copied natively into `~/OpenCode/.uploads/<timestamp>/` (max 20 files per batch, 100 MB per file, 200 MB total, traversal-safe filenames, collision-proof names) and a draft prompt listing their absolute paths is inserted into the Rune composer, with an inline text preview for small text/code files. The AI then reads the files via its read/bash tools; binary formats (PDF, DOCX, ZIP, images) are referenced by path for extraction/inspection.
- **Share-Sheet Intake**: `ACTION_SEND` / `ACTION_SEND_MULTIPLE` with `*/*` now imports shared files the same way (previously only `text/plain` was handled and shared files were silently dropped).
- **Indonesian (Bahasa Indonesia) Strings**: Added `values-in` resources for the new file-upload UI (existing strings fall back to English on `id` devices).
- **Release Workflow**: New `.github/workflows/build-apk.yml` (manual dispatch) builds the full standalone APK, verifies the version with `aapt`, publishes a GitHub Release, and best-effort mirrors the APK to GoFile via `scripts/upload-gofile.py`.

### Fixed
- **WebView File Chooser Bugs**: URI grants are now taken as persistable, the callback is cleared before delivery (re-entrancy safe), a pending callback is released in `onDestroy` (previously Rune hung forever if the activity was recreated mid-pick), and the picker's accept types / multiple mode from `FileChooserParams` are honored instead of always forcing `*/*`.
- **On-Disk Copy for Rune Attachments**: Files picked through Rune's own attach button are now also copied into `.uploads/` with a toast showing the saved paths, so the AI can read them by path even if the in-page attachment was not consumed by the model.
- **Downloads**: Loopback engine downloads are fetched natively with Basic auth into `~/OpenCode/.downloads/` (external `ACTION_VIEW` previously failed with 401), and `blob:` downloads from the client are saved via a bounded (25 MB) bridge instead of silently failing.
- **Duplicate Prompt Delivery**: Attachment delivery is guarded (`deliveringFiles`) so repeated page-finished injections cannot insert the same attachment prompt twice.

### Changed
- Version bump `5.0.5` (`225`) → `5.1.0` (`226`). Bundled engine/toolchain assets are unchanged (`scripts/fetch-assets.sh v5.0.5`); `AGENTS.md` / memory seed document the `.uploads/` read-first rule.

## [5.0.5] - 2026-12-15

### Added
- **Official OpenCode (Rune) Client Integration**: Replaced the legacy web client with the compiled **OpenCode (Rune)** Rust/WASM frontend (`anomalyco/opencode-rune`, `apps/web` `2f3114d433a`), unpacked into private app storage (`rune-web`) and served over loopback `http://127.0.0.1:4097` inside a fullscreen Android `WebView` with CSP-safe pre-boot configuration (`android-boot.js`).
- **Upgraded Local Engine (`v2.5.1`)**: Updated bundled native `arm64-v8a` OpenCode server (`127.0.0.1:4096`) with `--cors http://127.0.0.1:4097`, `home_memory`, and `sqlite_fts` session search.
- **Native Personal Assistant Capabilities**: Added local `ReminderReceiver` + `AlarmManager` persistent reminders (`remind` tool and `pc remind`), Clock alarms/timers (`pc alarm`, `pc timer`), Calendar intents (`pc calendar`), HITL dial/SMS/email/map/share/search intents, native Android `TextToSpeech` (`pc speak`), media playback (`pc media`), clipboard (`pc clip`), and live telemetry (`pc status`) plus `personal-assistant` skill.
- **Last-Session Resume**: Persists `last_session_id` across restarts via `SharedPreferences` and `AndroidBridge.saveLastSession` (falling back to the latest `/api/session` entry or creating a fresh session on first launch).
- **Updated Dual Memory Plugin**: Migrated memory plugin to `plugins/memory/index.js` + `package.json` paired with `home_memory` (`android-architecture.md` seed doc auto-migrated for `v5.0.5`).
- **Reproducible Asset Bundle**: Updated `scripts/fetch-assets.sh` and `scripts/build.sh` for `opencode-build-assets-v5.0.5.tar.gz` (including `rune-web.tar.gz`).

### Changed
- **Single Native Big Send/Stop Button**: Removed the duplicate mini floating send button; after Android voice dictation finishes, the soft keyboard stays suppressed (`suppressKeyboard`) while Rune displays its native bottom rectangular `Send`/`Stop` bar directly.
- **Clean Edge-to-Edge WindowInsets**: Consumed `WindowInsets` (`WindowInsets.CONSUMED` / `consumeSystemWindowInsets()`) in `MainActivity` and `SetupActivity` to prevent duplicate top/bottom padding in Android 15+ WebViews (`viewport-fit=cover`), matching `#080808` across `outer`, status bar, and navigation bar.
- **Robust TAR/GZIP Asset Extraction**: Updated `ensureAndStartRuneWeb()` to load `assets/rune-web.tar` (AGP-decompressed from `rune-web.tar.gz`), repacked the archive in clean GNU tar format, and added extension + `0x1F 0x8B` magic-byte detection in `extractTarAsset()` / `extractTar()`.

### Removed
- Removed 30+ unused legacy UI strings (including obsolete native assistant dialog placeholders), dead `MainActivity` helpers (`buildRuneHudBar()`, `buildAuthToken()`, `encodeUrlSafeBase64()`), and orphaned `ic_hud_menu.xml`.
- Removed legacy `plugins/memory.js` (replaced by `plugins/memory/`).

## [3.0.0] - 2026-12-03

### Added
- Native W^X trampoline & preload C helpers ([oc_wrap.c](app/src/main/jni/oc_wrap.c), [oc_preload.c](app/src/main/jni/oc_preload.c)) compiled cleanly with `-Wall -Wextra -Werror` and 16 KB ELF page alignment (`-Wl,-z,max-page-size=16384`).
- Declarative native dispatch mappings (`assets/toolchain/elf-symlinks.txt`, `assets/toolchain/script-wraps.txt`) linking 215 native `arm64-v8a` binaries cleanly from read-only `nativeLibraryDir`.
- Pre-bundled plugin runtime dependencies (`config/opencode-deps.tar.gz`, strict USTAR format, zero ELFs) so first-boot `/session` starts without blocking on npm package resolution.
- Loopback-restricted [network_security_config.xml](app/src/main/res/xml/network_security_config.xml) (`127.0.0.1` and `localhost` only) and `android:foregroundServiceType="specialUse"` metadata.
- Notification permission row in initial Setup ([SetupActivity.java](app/src/main/java/com/opencode/android/SetupActivity.java)) for Android 13+.
- Source-build asset fetcher (`scripts/fetch-assets.sh`), `opencode-build-assets-v3.0.0.tar.gz`, `SHA256SUMS.txt`, GitHub Actions CI, and upstream references.

### Changed
- Migrated application ID to `com.zarmanah.opencode` (`targetSdkVersion 35`, `minSdkVersion 24`).
- Signed release APKs with RSA-4096 v2 + v3 signing schemes (`v1` disabled).
- Made `Install built apps` optional in Setup so Storage access alone lets users enter Chat directly (`pc install` requests permission on demand if not yet granted).
- Fixed OpenJDK 21 launch infinite re-exec loop (`mustsetenv: TRUE`) by matching `LD_LIBRARY_PATH` prefix order in `oc_wrap`, switching executable path lookup to kernel `SYS_readlinkat`, and adding `realpath` / `dladdr` interposition for `libjli`/`libjvm`/`libjava`/`libawt` in `oc_preload`.
- Updated splash progression labels (`boot_starting`, `boot_preparing_engine`, `boot_configuring_wrappers`, `boot_starting_server`, `boot_active`) in English and Spanish.

### Removed
- Removed all ELF binaries from `assets/` (`assets/server/*` ELFs, `assets/bin/rg`, legacy `assets/bin/wrap/{java,javac,keytool,git,aapt2,adb}`, and ELFs inside `toolchain-native.tar`).
- Removed `BootReceiver`, `EngineFetcher`, `RECEIVE_BOOT_COMPLETED`, `ACCESS_WIFI_STATE`, global `usesCleartextTraffic`, and `app/dev_keystore.jks`.
- Removed `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` and the Setup battery exemption option so standard Android Doze/battery optimization applies when idle.

## [2.2.15] - 2026-11-27

- Extracted `CompatUtils` for Android 7.0+ (`minSdkVersion 24`) API compatibility and zero-error `:app:lintRelease`.
- Removed obsolete wireless ADB components and locked `InstallResultReceiver` (`exported="false"`).
- Added bundled-runtime HTTP health fallback in `opencode-maintenance` and localized error strings (EN/ES).

## [2.2.14] - 2026-11-26

- Clarified Security & Privacy documentation and full GNU GPLv3 license text.

## [2.1.2] - 2026-11-01

- Initial public release featuring native `ld-musl-aarch64` OpenCode execution, `MediaProjection` capture (`pc shot`), `PackageInstaller` (`pc install`), on-device Android App Factory (JDK 21, SDK, Gradle), and persistent memory plugin.
