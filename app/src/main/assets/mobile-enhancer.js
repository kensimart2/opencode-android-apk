(function () {
  if (window._ocRuneBridgeInstalled) return;
  window._ocRuneBridgeInstalled = true;

  var hideSuppressUntilMs = 0;
  var lastBoxSeenMs = Date.now();
  var lastHref = '';
  var cachedStopBtn = null;
  var cachedSendBtn = null;
  var visRafPending = false;
  var forceVisCheck = false;
  var lastVisCheckMs = 0;
  var visObserver = null;
  var lastTipAttemptMs = 0;
  var lastBarRightPx = -1;
  var lastBarBottomPx = -1;
  var lastBarLight = null;
  var homeBaselineLen = -1;
  var homeBaselineSid = null;
  var homeBaselineAtMs = Date.now() + 900;
  var homeContentCache = { at: 0, has: false };
  var lastHomeVisible = null;
  var lastHomeBottomPx = -1;
  var lastHomeLight = null;
  var lastWatermarkEls = [];
  var lastHomeCompact = false;
  var lastMicTapMs = 0;
  var lastAttachTapMs = 0;
  var fileToastTimer = null;
  var pendingFilesQueueTimer = null;
  var lastBarVisible = null;
  var lastReportedSession = '';

  // Ensure initial notice & sign-in modals never block Android WebView
  try {
    localStorage.setItem('opencode-rune.notice-seen', '1');
    var srv = 'http://127.0.0.1:4096';
    var d = JSON.parse(localStorage.getItem('opencode-rune.signin-declined') || '[]');
    if (!Array.isArray(d)) d = [];
    if (d.indexOf(srv) === -1) d.push(srv);
    localStorage.setItem('opencode-rune.signin-declined', JSON.stringify(d));
  } catch (e) {}

  function reportCurrentSession() {
    try {
      var href = location.href || '';
      if (href === lastHref) return;
      lastHref = href;
      var sid = new URLSearchParams(location.search).get('session') || '';
      if (!sid) {
        var m = location.pathname.match(/\/session\/([^\/?#]+)/);
        if (m && m[1]) sid = decodeURIComponent(m[1]);
      }
      if (sid && sid !== lastReportedSession) {
        lastReportedSession = sid;
        // New chat surface: re-baseline the mirror-text heuristic (overlay).
        homeBaselineSid = sid;
        homeBaselineLen = -1;
        homeBaselineAtMs = Date.now() + 900;
        homeContentCache = { at: 0, has: false };
        forceVisCheck = true;
        setTimeout(function () { maybeDismissProviderTip(true); }, 700);
        if (window.AndroidBridge && window.AndroidBridge.saveLastSession) {
          window.AndroidBridge.saveLastSession(sid);
        }
      }
    } catch (e) {}
  }

  function notifyReady() {
    if (window._ocNotifiedReady) return;
    if (document.querySelector('canvas')) {
      window._ocNotifiedReady = true;
      if (window.AndroidBridge && window.AndroidBridge.notifyUiReady) {
        window.AndroidBridge.notifyUiReady();
      }
    }
  }
  document.addEventListener('runepresent', notifyReady, { once: true });
  setTimeout(notifyReady, 600);

  function isEsUi() {
    var lang = (document.documentElement.lang || navigator.language || '').toLowerCase();
    return lang.indexOf('es') === 0;
  }

  function isIdUi() {
    var lang = (document.documentElement.lang || navigator.language || '').toLowerCase();
    return lang.indexOf('id') === 0 || lang.indexOf('in') === 0;
  }

  function locText(en, es, id) {
    if (isIdUi()) return id;
    return isEsUi() ? es : en;
  }

  function isOwnOverlayEl(el) {
    if (!el) return false;
    if (el.hasAttribute && el.hasAttribute('data-oc-voice-ui')) return true;
    return !!(el.closest && el.closest('#oc-rune-voice-bar'));
  }

  function buttonTextOf(btn) {
    return (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
  }

  function findRuneButtonByText(candidates) {
    var btns = document.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      if (isOwnOverlayEl(btn)) continue;
      var r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      var t = buttonTextOf(btn);
      for (var k = 0; k < candidates.length; k++) {
        if (t === candidates[k]) return btn;
      }
    }
    return null;
  }

  // Visibility checks run on DOM mutations: reuse the last Send/Stop element
  // (validated with one rect read) instead of scanning every button each time.
  function findFooterButtonCached(candidates, isStop) {
    var cached = isStop ? cachedStopBtn : cachedSendBtn;
    if (cached && cached.isConnected && !isOwnOverlayEl(cached)) {
      var r = cached.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && candidates.indexOf(buttonTextOf(cached)) !== -1) {
        return cached;
      }
    }
    var found = findRuneButtonByText(candidates);
    if (isStop) cachedStopBtn = found; else cachedSendBtn = found;
    return found;
  }

  window._ocFindPromptBox = function () {
    return document.querySelector(
      'textarea[aria-label="Prompt"], textarea[aria-label="Text input"], textarea[aria-label*="mensaje" i], textarea'
    );
  };

  function tapNativeElement(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    if (window.AndroidBridge && window.AndroidBridge.tapCanvasCss) {
      window.AndroidBridge.tapCanvasCss(cx, cy);
      return true;
    }
    el.click();
    return true;
  }

  window._ocToggleSidebar = function () {
    var tabsBtn = findRuneButtonByText(['tabs', 'pestañas']);
    return tapNativeElement(tabsBtn);
  };

  window._ocOpenNewSession = function () {
    window._ocToggleSidebar();
    setTimeout(function () {
      var nb = findRuneButtonByText(['new session', 'nueva sesión']);
      tapNativeElement(nb);
    }, 180);
  };

  function injectStyle() {
    if (document.getElementById('oc-rune-voice-css')) return;
    var parent = document.head || document.documentElement;
    if (!parent) return;
    var st = document.createElement('style');
    st.id = 'oc-rune-voice-css';
    st.textContent =
      '#oc-rune-voice-bar{position:fixed;right:14px;bottom:72px;z-index:9999;display:flex;align-items:center;gap:2px;padding:3px;pointer-events:auto;touch-action:manipulation;background:rgba(24,24,24,0.88);border:1px solid rgba(255,255,255,0.12);border-radius:999px;box-shadow:0 4px 16px rgba(0,0,0,0.45);}' +
      '#oc-rune-mic{width:42px;height:42px;min-width:42px;min-height:42px;padding:0;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:opacity 120ms,transform 100ms;background:transparent;border:none;color:#ededed;}' +
      '#oc-rune-mic:active{background:rgba(70,70,70,0.95);transform:scale(0.95);}' +
      '#oc-rune-attach{width:42px;height:42px;min-width:42px;min-height:42px;padding:0;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:opacity 120ms,transform 100ms;background:transparent;border:none;color:#ededed;}' +
      '#oc-rune-attach:active{background:rgba(70,70,70,0.95);transform:scale(0.95);}' +
      '#oc-rune-voice-bar.oc-light{background:rgba(255,255,255,0.92);border:1px solid rgba(0,0,0,0.14);color:#1b1b1b;box-shadow:0 4px 16px rgba(0,0,0,0.25);}' +
      '#oc-rune-voice-bar.oc-light #oc-rune-mic,#oc-rune-voice-bar.oc-light #oc-rune-attach{color:#1b1b1b;}' +
      '#oc-rune-voice-bar.oc-light #oc-rune-mic:active,#oc-rune-voice-bar.oc-light #oc-rune-attach:active{background:rgba(0,0,0,0.10);}' +
            '#oc-cpnk-home{position:fixed;left:0;right:0;top:72px;bottom:0;z-index:9998;display:none;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;padding:14px 16px 0;overflow:hidden;flex-direction:column;justify-content:flex-end;}' +
      '.oc-home-top{flex:0 0 auto;}' +
      '.oc-home-brandrow{display:flex;align-items:center;gap:12px;}' +
      '.oc-home-logo{flex:0 0 auto;width:44px;height:44px;border-radius:13px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#FFB224,#D98E04);box-shadow:0 4px 14px rgba(217,142,4,.35);}' +
      '.oc-home-greet{font-size:24px;line-height:1.28;font-weight:700;color:#F2F4FF;letter-spacing:.1px;text-shadow:0 1px 8px rgba(0,0,0,.35);}' +
      '.oc-home-greet .brand{color:#FFB224;}' +
      '.oc-home-sub{margin:10px 2px 0;font-size:13.5px;line-height:1.4;color:#9AA3C7;}' +
      '.oc-home-chips{display:flex;flex-direction:column;gap:8px;margin-top:14px;overflow:hidden;}' +
      '.oc-chip{pointer-events:auto;display:flex;align-items:center;gap:12px;width:100%;padding:9px 14px 9px 10px;border-radius:16px;background:#171B2E;border:1px solid rgba(255,178,36,.28);color:#F2F4FF;font-size:15px;font-weight:600;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;box-shadow:0 4px 14px rgba(0,0,0,.35);text-align:left;}' +
      '.oc-chip:active{transform:scale(.98);background:#1F2438;}' +
      '@keyframes ocChipIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}' +
      '.oc-chip{animation:ocChipIn .26s cubic-bezier(.2,.7,.3,1) backwards;}' +
      '.oc-home-chips .oc-chip:nth-child(2){animation-delay:.05s;}' +
      '.oc-home-chips .oc-chip:nth-child(3){animation-delay:.1s;}' +
      '.oc-home-chips .oc-chip:nth-child(4){animation-delay:.15s;}' +
      '.oc-home-chips .oc-chip:nth-child(5){animation-delay:.2s;}' +
      '@keyframes ocHomeIn{from{opacity:0}to{opacity:1}}' +
      '#oc-cpnk-home{animation:ocHomeIn .2s ease-out both;}' +
      '@keyframes ocToastIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}' +
      '#oc-file-toast{animation:ocToastIn .18s ease-out both;}' +
      '@media (prefers-reduced-motion:reduce){#oc-cpnk-home,.oc-chip,#oc-file-toast{animation:none !important;}}' +
      '.oc-chip .ic{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:32px;height:32px;border-radius:10px;background:rgba(255,178,36,.14);color:#FFB224;}' +
      '.oc-chip-label{flex:1 1 auto;}' +
      '.oc-chip-arrow{display:inline-flex;flex:0 0 auto;color:#9AA3C7;}' +
      '#oc-cpnk-home.oc-light .oc-home-greet{color:#141414;text-shadow:none;}' +
      '#oc-cpnk-home.oc-light .oc-home-greet .brand{color:#B97A0A;}' +
      '#oc-cpnk-home.oc-light .oc-home-sub{color:#5A5A5A;}' +
      '#oc-cpnk-home.oc-light .oc-chip{background:#FFFFFF;border:1px solid rgba(0,0,0,.12);color:#141414;box-shadow:0 3px 12px rgba(0,0,0,.12);}' +
      '#oc-cpnk-home.oc-light .oc-chip .ic{background:rgba(185,122,10,.12);color:#B97A0A;}' +
      '#oc-cpnk-home.oc-light .oc-chip-arrow{color:#8A8A8A;}' +
      '#oc-cpnk-home.oc-light .oc-chip:active{background:#F0F0F0;}' +
      '#oc-cpnk-home.oc-home-compact{padding-top:8px;}' +
      '#oc-cpnk-home.oc-home-compact .oc-home-sub{display:none;}' +
      '#oc-cpnk-home.oc-home-compact .oc-home-greet{font-size:21px;}' +
      '#oc-cpnk-home.oc-home-compact .oc-home-logo{width:34px;height:34px;border-radius:10px;}' +
      '#oc-cpnk-home.oc-home-compact .oc-chip{padding:7px 12px 7px 8px;font-size:14px;}' +
      '.oc-rune-watermark-hide{opacity:0 !important;pointer-events:none !important;}' +
      '#oc-file-toast{position:fixed;left:14px;right:14px;bottom:132px;z-index:10000;display:none;background:rgba(24,24,24,0.97);border:1px solid rgba(255,255,255,0.16);color:#f5f5f5;padding:10px 12px;border-radius:12px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.45;white-space:pre-line;word-break:break-all;box-shadow:0 4px 18px rgba(0,0,0,0.55);}';
    parent.appendChild(st);
  }

  function makeSvg(svgInner, color) {
    var span = document.createElement('span');
    span.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;pointer-events:none;color:' + color + ';';
    span.innerHTML = svgInner;
    return span;
  }

  function stopBubbleOnly(e) {
    e.stopPropagation();
  }

  function ensureVoiceBar() {
    injectStyle();
    if (!document.body) return null;
    var bar = document.getElementById('oc-rune-voice-bar');
    if (bar) return bar;

    bar = document.createElement('div');
    bar.id = 'oc-rune-voice-bar';
    bar.setAttribute('data-oc-voice-ui', '1');
    bar.addEventListener('pointerdown', stopBubbleOnly);
    bar.addEventListener('touchstart', stopBubbleOnly, { passive: true });
    bar.addEventListener('mousedown', stopBubbleOnly);

    var mic = document.createElement('button');
    mic.id = 'oc-rune-mic';
    mic.type = 'button';
    mic.setAttribute('data-oc-voice-ui', '1');
    mic.setAttribute('aria-label', isEsUi() ? 'Dictar por voz' : 'Voice input');
    mic.appendChild(makeSvg(
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>' +
      '<path d="M19 10v2a7 7 0 0 1-14 0v-2"/>' +
      '<line x1="12" y1="19" x2="12" y2="23"/>' +
      '<line x1="8" y1="23" x2="16" y2="23"/></svg>',
      '#ededed'
    ));
    mic.onclick = function (e) {
      e.preventDefault();
      e.stopPropagation();
      var now = Date.now();
      if (now - lastMicTapMs < 400) return;
      lastMicTapMs = now;
      if (window.AndroidBridge && window.AndroidBridge.suppressKeyboard) {
        window.AndroidBridge.suppressKeyboard(250);
      }
      if (window.AndroidBridge && window.AndroidBridge.startVoice) {
        window.AndroidBridge.startVoice();
      }
    };
    var attach = document.createElement('button');
    attach.id = 'oc-rune-attach';
    attach.type = 'button';
    attach.setAttribute('data-oc-voice-ui', '1');
    attach.setAttribute('aria-label', locText('Attach files for AI to read', 'Adjuntar archivos para que la IA los lea', 'Lampirkan file agar AI bisa membaca'));
    attach.appendChild(makeSvg(
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
      '#ededed'
    ));
    attach.onclick = function (e) {
      e.preventDefault();
      e.stopPropagation();
      var now = Date.now();
      if (now - lastAttachTapMs < 500) return;
      lastAttachTapMs = now;
      if (window.AndroidBridge && window.AndroidBridge.suppressKeyboard) {
        window.AndroidBridge.suppressKeyboard(250);
      }
      if (window.AndroidBridge && window.AndroidBridge.pickFiles) {
        window.AndroidBridge.pickFiles();
        return;
      }
      var inp = document.querySelector('input[type="file"]');
      if (inp) {
        inp.click();
        return;
      }
      window._ocShowFileToast(locText(
        'File picker not available',
        'Selector de archivos no disponible',
        'Pemilih file tidak tersedia'));
    };
    bar.appendChild(attach);
    bar.appendChild(mic);

    document.body.appendChild(bar);
    return bar;
  }

  function hasOpenModal() {
    var conn = document.querySelector('#connect');
    if (conn && getComputedStyle(conn).display !== 'none') return true;
    var stay = document.querySelector('#stay');
    if (stay && getComputedStyle(stay).display === 'block') return true;
    // Any visible dialog/menu counts (audit fix: the first match could be a
    // hidden element while a later one was actually open).
    var dlgs = document.querySelectorAll('[role="dialog"], [role="menu"], [data-slot="dialog-content"]');
    for (var di = 0; di < dlgs.length; di++) {
      var dr = dlgs[di].getBoundingClientRect();
      if (dr.width > 0 && dr.height > 0) return true;
    }
    return false;
  }

  // Walk up from an element to find the first opaque background and return
  // its luminance (0..1), or null when no themed background is found.
  function parseBgLuminance(el) {
    var node = el;
    for (var depth = 0; node && depth < 4; depth++) {
      try {
        var bg = getComputedStyle(node).backgroundColor || '';
        var m = bg.match(/rgba?\(([^)]+)\)/);
        if (m) {
          var parts = m[1].split(',');
          var rgb = [];
          for (var i = 0; i < parts.length && i < 4; i++) rgb.push(parseFloat(parts[i]));
          var alpha = rgb.length > 3 ? rgb[3] : 1;
          if (alpha > 0.05 && rgb.length >= 3) {
            return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
          }
        }
      } catch (e) {}
      node = node.parentElement;
    }
    return null;
  }

  // Dock the pill just ABOVE the composer's top-right corner (fully outside
  // the composer box, so it never covers the placeholder/text), following it
  // when the soft keyboard or visual viewport moves the composer. Style writes
  // only happen when the target moved by more than 2px (no layout thrash),
  // and the pill also flips to a light variant when Rune uses a light theme.
  function positionVoiceBar(bar, anchorEl) {
    if (!bar || !anchorEl || !anchorEl.getBoundingClientRect) return;
    var r = anchorEl.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return;
    var vv = window.visualViewport;
    var vw = vv && vv.width ? vv.width : (window.innerWidth || 0);
    var vh = vv && vv.height ? (vv.height + (vv.offsetTop || 0)) : (window.innerHeight || 0);
    if (vw <= 0 || vh <= 0) return;
    var right = Math.round(vw - r.right + 10);
    var maxRight = Math.max(10, Math.round(vw * 0.45));
    if (right < 10) right = 10;
    if (right > maxRight) right = maxRight;
    var bottom = Math.round(vh - r.top + 10);
    // Empty-state Rune centers the composer mid-screen; only keep the pill
    // itself (48px) on-screen rather than clamping onto the model row.
    var maxBottom = Math.max(96, Math.round(vh - 60));
    if (bottom < 64) bottom = 64;
    if (bottom > maxBottom) bottom = maxBottom;
    if (Math.abs(right - lastBarRightPx) > 2 || Math.abs(bottom - lastBarBottomPx) > 2) {
      lastBarRightPx = right;
      lastBarBottomPx = bottom;
      bar.style.right = right + 'px';
      bar.style.bottom = bottom + 'px';
    }
    var lum = parseBgLuminance(anchorEl);
    if (lum !== null) {
      var light = lum > 0.62;
      if (light !== lastBarLight) {
        lastBarLight = light;
        if (bar.classList && bar.classList.toggle) bar.classList.toggle('oc-light', light);
      }
    }
  }

  // --- TRAE-style empty-chat home overlay ----------------------------------
  // Greeting + suggestion chips anchored above the composer, shown only on
  // an empty chat (no messages yet, composer text empty). Chips insert a
  // starter prompt into Rune's composer (never auto-send). Detection is
  // heuristic over the a11y mirror: long own-text elements in the central
  // band (composer chrome excluded), mirror-text growth vs the per-session
  // baseline (with a settle window while Rune mounts), a generous absolute
  // cap, a placeholder-aware composer-text check, and Rune's empty-state
  // "opencode" wordmark as a positive empty-chat signal. All scans are
  // cached for 400 ms to stay anti-lag friendly.
  // Layout (v5.7.0): full-height transparent panel below the header with
  // the whole stack (greeting + chips) anchored at the bottom, just above
  // the composer — the greeting used to float pinned at the top, which read
  // as a rendering bug next to the mid-screen composer. No backdrop tint:
  // Rune's own background shows through (white by default — the System
  // scheme resolves to Light in the CPNK build, see the light-default patch).
  var HOME_CHIPS = [
    { label: 'Build me an app',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M12 18h.01"/></svg>',
      prompt: 'Help me build an app. First ask me what kind of app I want, then build it step by step.' },
    { label: 'Understand this project',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
      prompt: 'Look at the current project and explain what it is, how it is organized, and what already works.' },
    { label: 'Fix a bug',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l1.5 3M16 2l-1.5 3M12 8a5 5 0 0 1 5 5v1H7v-1a5 5 0 0 1 5-5z"/><path d="M7 12H3M7 17l-3 2M21 12h-4M17 17l3 2M12 8v6"/></svg>',
      prompt: 'I hit a bug. Ask me what happens, then track it down and fix it.' },
    { label: 'Write some code',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/></svg>',
      prompt: 'Help me write code for ' },
    { label: 'Brainstorm ideas',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c.8.7 1 1.2 1 2h6c0-.8.2-1.3 1-2a6 6 0 0 0-4-10z"/></svg>',
      prompt: 'Give me a few project ideas I can build on this phone, with a short pitch for each.' }
  ];

  function ensureHomeOverlay() {
    injectStyle();
    if (!document.body) return null;
    var home = document.getElementById('oc-cpnk-home');
    if (home) return home;
    home = document.createElement('div');
    home.id = 'oc-cpnk-home';
    home.setAttribute('data-oc-voice-ui', '1');
    var top = document.createElement('div');
    top.className = 'oc-home-top';
    var brandrow = document.createElement('div');
    brandrow.className = 'oc-home-brandrow';
    var logo = document.createElement('div');
    logo.className = 'oc-home-logo';
    logo.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0B0D17" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/></svg>';
    brandrow.appendChild(logo);
    var greet = document.createElement('div');
    greet.className = 'oc-home-greet';
    greet.innerHTML = 'Hey there,<br>Talk to <span class="brand">CPNK</span>, ship your code.';
    brandrow.appendChild(greet);
    top.appendChild(brandrow);
    var sub = document.createElement('div');
    sub.className = 'oc-home-sub';
    sub.textContent = 'Pick a suggestion to get started, or just type below.';
    top.appendChild(sub);
    home.appendChild(top);
    var wrap = document.createElement('div');
    wrap.className = 'oc-home-chips';
    for (var i = 0; i < HOME_CHIPS.length; i++) {
      (function (chip) {
        var btn = document.createElement('button');
        btn.className = 'oc-chip';
        btn.innerHTML = '<span class="ic">' + chip.icon + '</span><span class="oc-chip-label"></span>' +
          '<span class="oc-chip-arrow"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
        btn.querySelector('.oc-chip-label').textContent = chip.label;
        btn.addEventListener('pointerdown', stopBubbleOnly);
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          window._ocInsertPrompt(chip.prompt, false);
        });
        wrap.appendChild(btn);
      })(HOME_CHIPS[i]);
    }
    home.appendChild(wrap);
    document.body.appendChild(home);
    return home;
  }

  function mirrorTextTotal(excludeEls) {
    try {
      var total = document.body && document.body.innerText ? document.body.innerText.length : 0;
      for (var i = 0; i < excludeEls.length; i++) {
        var el = excludeEls[i];
        if (el && el.innerText) total -= el.innerText.length;
      }
      return Math.max(0, total);
    } catch (e) { return 0; }
  }

  function ownTextOf(el) {
    var own = '';
    var nodes = el.childNodes;
    for (var j = 0; j < nodes.length; j++) {
      if (nodes[j].nodeType === 3) own += nodes[j].textContent;
    }
    return own;
  }

  function findRuneWatermarks() {
    // Rune's empty-session splash renders a large "opencode" wordmark in the
    // middle of the chat area; its presence signals an empty chat. The
    // wordmark may be one text node, split per-letter spans, or svg text —
    // collect EVERY plausible candidate (hiding only the first was the
    // v5.5.1 bug: the visible letters stayed behind the chips).
    var out = [];
    try {
      var els = document.querySelectorAll('div, span, p, text');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (isOwnOverlayEl(el)) continue;
        if (el.closest && el.closest('#oc-cpnk-home')) continue;
        var own = ownTextOf(el).trim().toLowerCase();
        var isWm = own === 'opencode';
        if (!isWm && own.length === 0) {
          var flat = (el.innerText || el.textContent || '').trim().replace(/\s+/g, '').toLowerCase();
          if (flat === 'opencode') {
            var fs = parseFloat((getComputedStyle(el).fontSize || '0'), 10) || 0;
            if (fs >= 24 || (el.querySelectorAll ? el.querySelectorAll('div, span, p').length : 99) <= 12) isWm = true;
          }
        }
        if (!isWm) continue;
        var r = el.getBoundingClientRect();
        if (r && r.width >= 80 && r.height >= 20) out.push(el);
      }
    } catch (e) {}
    return out;
  }

  function promptHasText(anchorEl) {
    // v5.5.1 fix: a contenteditable/textbox composer's PLACEHOLDER text
    // ("Ask anything, / for commands, @ for context...") lives inside the
    // anchor element on device, so naive innerText checks always reported
    // "user typed something" and the overlay never showed. Treat text that
    // matches a placeholder attribute (or Rune's known placeholder) as empty.
    try {
      var ta = window._ocFindPromptBox ? window._ocFindPromptBox() : null;
      if (ta && 'value' in ta && (ta.value || '').trim()) return true;
      var el = anchorEl;
      if (!el || el.tagName === 'TEXTAREA') return false;
      var t = (el.innerText != null ? el.innerText : (el.textContent || '')).trim();
      if (!t) return false;
      var cand = [
        el.getAttribute('placeholder'),
        el.getAttribute('data-placeholder'),
        ta && ta.getAttribute ? ta.getAttribute('placeholder') : null
      ];
      for (var i = 0; i < cand.length; i++) {
        var ph = cand[i] ? cand[i].trim() : '';
        if (ph && (t === ph || ph.indexOf(t) === 0 || t.indexOf(ph) === 0)) return false;
      }
      if (/^ask anything/i.test(t)) return false;
      return true;
    } catch (e) { return false; }
  }

  function hasCentralLongText(anchorEl, anchorRect, vh) {
    try {
      var els = document.querySelectorAll('div, span, p');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (isOwnOverlayEl(el)) continue;
        if (el.closest && el.closest('#oc-cpnk-home')) continue;
        // Skip the composer subtree/containers: placeholder rows and picker
        // chrome are not conversation content.
        if (anchorEl && (el === anchorEl || (anchorEl.contains && anchorEl.contains(el)) ||
            (el.contains && el.contains(anchorEl)))) continue;
        var own = ownTextOf(el).trim();
        if (own.length < 40) continue;
        if (own.toLowerCase() === 'opencode') continue;
        var r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.top <= vh * 0.12) continue;
        if (r.bottom >= anchorRect.top + 6) continue;
        // Skip anything overlapping the composer box (inflated): chrome.
        if (r.bottom > anchorRect.top - 24 && r.top < anchorRect.bottom + 24 &&
            r.right > anchorRect.left - 24 && r.left < anchorRect.right + 24) continue;
        return true;
      }
    } catch (e) {}
    return false;
  }

  function updateHomeOverlay(anchorEl, pillShown, modalOpen) {
    var home = ensureHomeOverlay();
    if (!home) return;
    var show = false;
    if (anchorEl && anchorEl.getBoundingClientRect && !modalOpen) {
      var r = anchorEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        var vv = window.visualViewport;
        var vh = vv && vv.height ? (vv.height + (vv.offsetTop || 0)) : (window.innerHeight || 0);
        if (vh > 0) {
          var now = Date.now();
          var hasContent;
          if (homeContentCache.at && now - homeContentCache.at < 400) {
            hasContent = homeContentCache.has;
          } else {
            var total = mirrorTextTotal([
              home,
              document.getElementById('oc-file-toast'),
              document.getElementById('oc-rune-voice-bar')
            ]);
            if (homeBaselineLen < 0 && now >= homeBaselineAtMs) homeBaselineLen = total;
            else if (homeBaselineLen >= 0 && now < homeBaselineAtMs + 2500 && total > homeBaselineLen) {
              // Settle window: Rune may still be mounting session chrome;
              // absorbing growth here avoids mistaking it for content.
              homeBaselineLen = total;
            }
            var wmList = findRuneWatermarks();
            for (var wi = 0; wi < lastWatermarkEls.length; wi++) {
              var oldWm = lastWatermarkEls[wi];
              if (wmList.indexOf(oldWm) === -1 && oldWm.isConnected && oldWm.classList) {
                oldWm.classList.remove('oc-rune-watermark-hide');
              }
            }
            lastWatermarkEls = wmList;
            hasContent = hasCentralLongText(anchorEl, r, vh)
              || (!wmList.length && ((homeBaselineLen >= 0 && total > homeBaselineLen + 160) || total > 2400));
            homeContentCache = { at: now, has: hasContent };
          }
          show = !hasContent && !promptHasText(anchorEl);
          if (show) {
            var gapPx = pillShown ? 64 : 18;
            var padBottom = Math.round(vh - r.top + gapPx);
            var maxPad = Math.max(140, Math.round(vh - 70));
            if (padBottom < 80) padBottom = 80;
            if (padBottom > maxPad) padBottom = maxPad;
            if (Math.abs(padBottom - lastHomeBottomPx) > 2) {
              lastHomeBottomPx = padBottom;
              home.style.paddingBottom = padBottom + 'px';
            }
            // Keep the chip stack sized to the space between the greeting
            // block and the composer; compact mode on short screens.
            var topEl = home.querySelector('.oc-home-top');
            var chipsWrap = home.querySelector('.oc-home-chips');
            if (topEl && chipsWrap && topEl.getBoundingClientRect) {
              var avail = Math.round(r.top - topEl.getBoundingClientRect().bottom - gapPx - 10);
              var compact = avail < 260;
              if (compact !== lastHomeCompact) {
                lastHomeCompact = compact;
                if (home.classList && home.classList.toggle) home.classList.toggle('oc-home-compact', compact);
                avail = Math.round(r.top - topEl.getBoundingClientRect().bottom - gapPx - 10);
              }
              if (avail < 90) avail = 90;
              chipsWrap.style.maxHeight = avail + 'px';
            }
            var lum = parseBgLuminance(anchorEl);
            if (lum !== null) {
              var light = lum > 0.62;
              if (light !== lastHomeLight) {
                lastHomeLight = light;
                if (home.classList && home.classList.toggle) home.classList.toggle('oc-light', light);
              }
            }
          }
        }
      }
    }
    if (show !== lastHomeVisible) {
      lastHomeVisible = show;
      home.style.display = show ? 'flex' : 'none';
    }
    // Hide Rune's empty-state "opencode" wordmark while the greeting is up
    // so the two do not collide visually.
    for (var wi2 = 0; wi2 < lastWatermarkEls.length; wi2++) {
      var wmEl = lastWatermarkEls[wi2];
      if (!wmEl || !wmEl.isConnected || !wmEl.classList) continue;
      var wmHidden = wmEl.classList.contains('oc-rune-watermark-hide');
      if (show && !wmHidden) wmEl.classList.add('oc-rune-watermark-hide');
      else if (!show && wmHidden) wmEl.classList.remove('oc-rune-watermark-hide');
    }
  }

  function updateVoiceBarVisibility() {
    if (document.hidden) return;
    reportCurrentSession();
    var bar = ensureVoiceBar();
    if (!bar) return;

    var now = Date.now();
    var modalOpen = hasOpenModal();
    var tbEl = document.querySelector('[role="textbox"][aria-label]');
    var taFocusedEl = document.querySelector('textarea[aria-label="Prompt"]');
    var hasBoxNow = !!(tbEl || taFocusedEl);
    if (hasBoxNow) {
      lastBoxSeenMs = now;
    }
    // Time-based grace (was: 2 missed 250 ms polls) — event-driven checks
    // no longer arrive at a fixed cadence, so count-based logic is invalid.
    var composerGone = !hasBoxNow && (now - lastBoxSeenMs > 800);

    var runeStopBtn = findFooterButtonCached(['stop', 'detener'], true);
    var runeSendBtn = findFooterButtonCached(['send', 'enviar'], false);
    var nativeFooterActive = !!(runeStopBtn || runeSendBtn);
    var shouldShowBar = !modalOpen && !composerGone && !nativeFooterActive;
    if (!document.querySelector('canvas')) shouldShowBar = false;

    if (lastBarVisible !== shouldShowBar) {
      lastBarVisible = shouldShowBar;
      bar.style.display = shouldShowBar ? 'flex' : 'none';
    }
    if (shouldShowBar) {
      positionVoiceBar(bar, tbEl || taFocusedEl);
    }
    updateHomeOverlay(tbEl || taFocusedEl, shouldShowBar, modalOpen);
    maybeDismissProviderTip(false);
  }

  // Anti-lag scheduling: checks are driven by DOM mutations (coalesced via
  // rAF + a 150 ms floor) instead of a permanent 250 ms polling interval
  // that scanned every button and forced layout 4x/second, even when idle.
  function scheduleVisibilityCheck() {
    if (visRafPending || document.hidden) return;
    visRafPending = true;
    requestAnimationFrame(function () {
      visRafPending = false;
      if (document.hidden) return;
      var now = Date.now();
      if (now - lastVisCheckMs < 150 && !forceVisCheck) {
        setTimeout(scheduleVisibilityCheck, 160);
        return;
      }
      forceVisCheck = false;
      lastVisCheckMs = now;
      updateVoiceBarVisibility();
    });
  }

  function installVisibilityObserver() {
    if (visObserver || !document.body || typeof MutationObserver !== 'function') return;
    try {
      visObserver = new MutationObserver(scheduleVisibilityCheck);
      visObserver.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-label', 'aria-hidden']
      });
    } catch (e) {}
  }

  // Home screen tidy: the "Connect to 75+ providers…" tip row is canvas UI
  // with an accessibility mirror. Tap its dismiss (×) mirror button (Rune
  // then hides the tip for 30 days); retry throttled until it lands — the
  // old one-shot attempt gave up if the tip was not mounted yet at boot.
  // a small button on the same row, to the right of the tip row, no modal open.
  function maybeDismissProviderTip(force) {
    if (document.hidden || hasOpenModal()) return;
    var now = Date.now();
    if (!force && now - lastTipAttemptMs < 5000) return;
    lastTipAttemptMs = now;
    try {
      if (document.hidden || hasOpenModal()) return;
      var btns = document.querySelectorAll('button, [role="button"]');
      var tip = null;
      for (var i = 0; i < btns.length; i++) {
        if (isOwnOverlayEl(btns[i])) continue;
        var lab = (btns[i].getAttribute('aria-label') || btns[i].innerText || '');
        if (lab.indexOf('75+') === -1) continue;
        var r = btns[i].getBoundingClientRect();
        if (r.width > 0 && r.height > 0) { tip = { el: btns[i], r: r }; break; }
      }
      if (!tip) return;
      var cy = tip.r.top + tip.r.height / 2;
      var tipCx = tip.r.left + tip.r.width / 2;
      var best = null;
      var bestDx = Infinity;
      for (var j = 0; j < btns.length; j++) {
        if (btns[j] === tip.el || isOwnOverlayEl(btns[j])) continue;
        var b = btns[j].getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0 || b.width > 44 || b.height > 44) continue;
        var by = b.top + b.height / 2;
        var bx = b.left + b.width / 2;
        var dx = bx - tipCx;
        if (Math.abs(by - cy) <= 16 && dx > 0 && dx < bestDx) {
          bestDx = dx;
          best = { el: btns[j], x: bx, y: by };
        }
      }
      if (!best) return;
      if (window.AndroidBridge && window.AndroidBridge.tapCanvasCss) {
        window.AndroidBridge.tapCanvasCss(best.x, best.y);
      } else if (best.el.click) {
        best.el.click();
      }
    } catch (e) {}
  }

  function submitViaNativeButton(attempt) {
    var sendBtn = findRuneButtonByText(['send', 'enviar']);
    if (sendBtn) {
      tapNativeElement(sendBtn);
      return;
    }
    if (attempt < 3) {
      setTimeout(function () { submitViaNativeButton(attempt + 1); }, 75);
      return;
    }
    var curTa = window._ocFindPromptBox();
    if (curTa) {
      curTa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', metaKey: true, keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    }
  }

  window._ocInsertPrompt = function (text, autoSubmit) {
    if (!text) return false;
    hideSuppressUntilMs = Date.now() + 250;
    // Keep soft keyboard suppressed while inserting & keeping Rune's native composer footer (big Send button) open
    if (window.AndroidBridge && window.AndroidBridge.suppressKeyboard) {
      window.AndroidBridge.suppressKeyboard(650);
    }
    var pBox = document.querySelector('[role="textbox"][aria-label]');
    if (pBox) {
      try { pBox.click(); } catch (e) {}
    }
    var curTa = window._ocFindPromptBox();
    if (!curTa) {
      // Fallback for composer builds without a textarea (contenteditable
      // textbox): insert there directly so chips/attachments never no-op.
      var tb = document.querySelector('[role="textbox"][aria-label]');
      if (!tb) return false;
      try { tb.focus(); } catch (e) {}
      var base = promptHasText(tb) ? (tb.innerText != null ? tb.innerText : (tb.textContent || '')) : '';
      if (!base.trim()) {
        try { tb.textContent = ''; } catch (e) {}
        base = '';
      }
      var chunkTb = base && !/\s$/.test(base) ? (' ' + text) : text;
      var okTb = false;
      try { okTb = document.execCommand('insertText', false, chunkTb); } catch (e) {}
      if (!okTb) {
        tb.appendChild(document.createTextNode(chunkTb));
        tb.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: chunkTb }));
      }
      if (autoSubmit) {
        setTimeout(function () { submitViaNativeButton(0); }, 80);
      } else {
        setTimeout(updateVoiceBarVisibility, 80);
      }
      return true;
    }
    try { curTa.focus(); } catch (e) {}
    var prev = curTa.value || '';
    var chunk = prev && !/\s$/.test(prev) ? (' ' + text) : text;
    var ok = false;
    try { ok = document.execCommand('insertText', false, chunk); } catch (e) {}
    if (!ok) {
      var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      var next = prev + chunk;
      if (setter && setter.set) setter.set.call(curTa, next);
      else curTa.value = next;
      curTa.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: chunk }));
    }
    // Keep composer focused so Rune shows its single native large rectangular Send/Stop button below
    if (autoSubmit) {
      setTimeout(function () { submitViaNativeButton(0); }, 80);
    } else {
      setTimeout(updateVoiceBarVisibility, 80);
    }
    return true;
  };

  window._ocShowFileToast = function (msg) {
    if (!document.body) return;
    var toast = document.getElementById('oc-file-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'oc-file-toast';
      toast.setAttribute('data-oc-voice-ui', '1');
      document.body.appendChild(toast);
    }
    toast.textContent = msg || '';
    toast.style.display = 'block';
    if (fileToastTimer) clearTimeout(fileToastTimer);
    fileToastTimer = setTimeout(function () {
      toast.style.display = 'none';
    }, 4500);
  };

  window._ocOnFilesError = function (msg) {
    window._ocShowFileToast(msg || locText(
      'A file could not be imported',
      'No se pudo importar un archivo',
      'Sebuah file gagal diimpor'));
  };

  function ocHumanSize(bytes) {
    if (bytes === null || bytes === undefined) return '';
    if (bytes < 1024) return bytes + ' B';
    var units = ['KB', 'MB', 'GB'];
    var v = bytes / 1024;
    var i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v = v / 1024;
      i++;
    }
    return (Math.round(v * 10) / 10) + ' ' + units[i];
  }

  // Retry inserting the attachment prompt until Rune's composer exists.
  window._ocQueueFilesPrompt = function (promptText, readyMsg) {
    if (pendingFilesQueueTimer) {
      clearInterval(pendingFilesQueueTimer);
      pendingFilesQueueTimer = null;
    }
    var tries = 0;
    var attempt = function () {
      tries++;
      if (window._ocInsertPrompt(promptText, false)) {
        if (pendingFilesQueueTimer) {
          clearInterval(pendingFilesQueueTimer);
          pendingFilesQueueTimer = null;
        }
        if (readyMsg) window._ocShowFileToast(readyMsg);
        return true;
      }
      return false;
    };
    if (attempt()) return true;
    pendingFilesQueueTimer = setInterval(function () {
      if (attempt() || tries >= 30) {
        if (pendingFilesQueueTimer) {
          clearInterval(pendingFilesQueueTimer);
          pendingFilesQueueTimer = null;
        }
      }
    }, 400);
    return true;
  };

  // --- Attach imported files as real browser Files -------------------------
  // Picked files must show up as attachments in Rune's composer, not as a
  // pasted text prompt the user has to delete by hand. We read the on-disk
  // copies back through the native bridge (hard-bounded to 25 MB/file) and
  // hand them to Rune's own file input (preferred) or a synthetic drop on
  // the composer/canvas. The old path+preview draft remains ONLY as a
  // fallback for oversize files or when no attachment path works, so the
  // AI can still read those files from disk.
  var ATTACH_MAX_BYTES = 25 * 1024 * 1024;

  function base64ToUint8Array(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function makeBrowserFile(f) {
    try {
      if (!window.AndroidBridge || !window.AndroidBridge.readAttachmentBase64) return null;
      if (f.size && f.size > ATTACH_MAX_BYTES) return null;
      var b64 = window.AndroidBridge.readAttachmentBase64(f.path);
      if (!b64) return null;
      return new File([base64ToUint8Array(b64)], f.name || 'file', {
        type: f.mime || 'application/octet-stream'
      });
    } catch (e) { return null; }
  }

  // Returns 'input', 'drop', or false.
  function attachFilesToRune(fileObjs) {
    if (!fileObjs.length || typeof DataTransfer === 'undefined') return false;
    try {
      var input = document.querySelector('input[type="file"]');
      if (input) {
        var dt = new DataTransfer();
        for (var i = 0; i < fileObjs.length; i++) dt.items.add(fileObjs[i]);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return 'input';
      }
    } catch (e) {}
    try {
      if (typeof DragEvent === 'undefined') return false;
      var dt2 = new DataTransfer();
      for (var j = 0; j < fileObjs.length; j++) dt2.items.add(fileObjs[j]);
      var targets = [];
      var tb = document.querySelector('[role="textbox"][aria-label]');
      if (tb) targets.push(tb);
      var canvas = document.querySelector('canvas');
      if (canvas && canvas !== tb) targets.push(canvas);
      targets.push(document);
      for (var k = 0; k < targets.length; k++) {
        try {
          targets[k].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt2 }));
          targets[k].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt2 }));
        } catch (e2) {}
      }
      return 'drop';
    } catch (e3) { return false; }
  }

  function attachmentEvidence(fileObjs) {
    // A dropped file may surface as an accessibility-mirror button labelled
    // with the file name (for example a remove-attachment control).
    try {
      var els = document.querySelectorAll('button, [role="button"]');
      for (var i = 0; i < els.length; i++) {
        if (isOwnOverlayEl(els[i])) continue;
        var label = (els[i].getAttribute('aria-label') || els[i].innerText || '').toLowerCase();
        for (var j = 0; j < fileObjs.length; j++) {
          var nm = (fileObjs[j].name || '').toLowerCase();
          if (nm && label.indexOf(nm) !== -1) return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function buildFilesPrompt(list) {
    var prompt = locText(
      'I attached the following file(s). Please read their contents and help me based on them:\n',
      'Adjunté el/los siguiente(s) archivo(s). Lee su contenido y ayúdame en función de ellos:\n',
      'Saya melampirkan file berikut. Baca isinya dan bantu saya berdasarkan file tersebut:\n');
    var previews = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (!f || !f.path) continue;
      prompt += '- ' + f.path + (f.size ? ' (' + ocHumanSize(f.size) + ')' : '') + '\n';
      if (f.textPreview) previews.push(f);
    }
    for (var j = 0; j < previews.length; j++) {
      var p = previews[j];
      prompt += '\n\n' + locText('Contents of ', 'Contenido de ', 'Isi file ') + p.name + ':\n```\n'
        + String(p.textPreview).replace(/```/g, '`` `') + '\n```';
      if (p.truncated) {
        prompt += '\n' + locText(
          '[preview truncated — read the full file at the path above]',
          '[vista previa truncada — lee el archivo completo en la ruta anterior]',
          '[pratinjau terpotong — baca file lengkapnya di path di atas]');
      }
    }
    return prompt;
  }

  function attachedToastText() {
    return locText(
      'Attached as file(s) — write your message and tap Send',
      'Adjunto como archivo(s) — escribe tu mensaje y pulsa Enviar',
      'Terlampir sebagai file — tulis pesanmu lalu ketuk Kirim');
  }

  function fallbackToastText() {
    return locText(
      'Files attached above — review, then tap Send',
      'Archivos adjuntos arriba — revísalos y pulsa Enviar',
      'File terlampir di atas — periksa, lalu ketuk Kirim');
  }

  window._ocOnFilesImported = function (json) {
    try {
      var files = (typeof json === 'string') ? JSON.parse(json) : json;
      if (!files || !files.length) return false;
      var valid = [];
      for (var i = 0; i < files.length; i++) {
        if (files[i] && files[i].path) valid.push(files[i]);
      }
      if (!valid.length) return false;

      var attached = [];
      var fallback = [];
      for (var a = 0; a < valid.length; a++) {
        var fo = makeBrowserFile(valid[a]);
        if (fo) attached.push(fo); else fallback.push(valid[a]);
      }

      var mode = attached.length ? attachFilesToRune(attached) : false;
      if (mode === 'input') {
        if (fallback.length) window._ocQueueFilesPrompt(buildFilesPrompt(fallback), null);
        window._ocShowFileToast(attachedToastText());
        return true;
      }
      if (mode === 'drop') {
        setTimeout(function () {
          if (attachmentEvidence(attached)) {
            if (fallback.length) window._ocQueueFilesPrompt(buildFilesPrompt(fallback), null);
            window._ocShowFileToast(attachedToastText());
          } else {
            window._ocQueueFilesPrompt(buildFilesPrompt(valid), fallbackToastText());
          }
        }, 450);
        return true;
      }
      window._ocQueueFilesPrompt(buildFilesPrompt(valid), fallbackToastText());
      return true;
    } catch (e) {
      return false;
    }
  };

  // Rune's own file chooser already delivered the URIs to the page; native only
  // kept an on-disk copy. Confirm the saved paths without inserting a prompt.
  window._ocOnWebViewFilesSaved = function (json) {
    try {
      var files = (typeof json === 'string') ? JSON.parse(json) : json;
      if (!files || !files.length) return;
      var names = [];
      for (var i = 0; i < files.length; i++) {
        if (files[i] && files[i].path) names.push(files[i].path);
      }
      if (!names.length) return;
      var msg = locText(
        'Also saved for the AI at:\n',
        'También guardado para la IA en:\n',
        'Juga tersimpan agar AI bisa membaca:\n') + names.join('\n');
      window._ocShowFileToast(msg);
    } catch (e) {}
  };

  // One-time first-run hint so new users immediately get the two buttons.
  function maybeShowOrientationTip() {
    try {
      if (!document.body) return;
      if (localStorage.getItem('oc-cpnk-orient-v1')) return;
      localStorage.setItem('oc-cpnk-orient-v1', '1');
    } catch (e) { return; }
    setTimeout(function () {
      window._ocShowFileToast('Welcome to CPNK — tap the paperclip to attach files the AI can read, or the mic to talk instead of typing. Then tap Send.');
    }, 1800);
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) scheduleVisibilityCheck();
  });
  window.addEventListener('focus', scheduleVisibilityCheck);
  window.addEventListener('resize', scheduleVisibilityCheck);
  if (window.visualViewport && window.visualViewport.addEventListener) {
    window.visualViewport.addEventListener('resize', scheduleVisibilityCheck);
    window.visualViewport.addEventListener('scroll', scheduleVisibilityCheck);
  }
  document.addEventListener('pointerdown', scheduleVisibilityCheck, { passive: true });
  document.addEventListener('touchstart', scheduleVisibilityCheck, { passive: true });

  ensureVoiceBar();
  installVisibilityObserver();
  scheduleVisibilityCheck();
  // Canvas/composer may mount after first paint; retry observer install once.
  setTimeout(function () {
    installVisibilityObserver();
    scheduleVisibilityCheck();
  }, 600);
  setTimeout(maybeDismissProviderTip, 1500);
  maybeShowOrientationTip();
  reportCurrentSession();
})();
