(function () {
  if (window._ocRuneBridgeInstalled) return;
  window._ocRuneBridgeInstalled = true;

  var hideSuppressUntilMs = 0;
  var missingBoxStreak = 0;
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
      var sid = new URLSearchParams(location.search).get('session') || '';
      if (!sid) {
        var m = location.pathname.match(/\/session\/([^\/?#]+)/);
        if (m && m[1]) sid = decodeURIComponent(m[1]);
      }
      if (sid && sid !== lastReportedSession) {
        lastReportedSession = sid;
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

  function findRuneButtonByText(candidates) {
    var btns = document.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      if (isOwnOverlayEl(btn)) continue;
      var r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      var t = (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
      for (var k = 0; k < candidates.length; k++) {
        if (t === candidates[k]) return btn;
      }
    }
    return null;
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
      '#oc-rune-voice-bar{position:fixed;right:18px;bottom:56px;z-index:9999;display:flex;align-items:center;gap:6px;pointer-events:auto;touch-action:manipulation;}' +
      '#oc-rune-mic{width:34px;height:34px;min-width:34px;min-height:34px;padding:0;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:opacity 120ms,transform 100ms;background:rgba(36,36,36,0.92);border:1px solid rgba(255,255,255,0.14);color:#ededed;box-shadow:0 2px 10px rgba(0,0,0,0.45);}' +
      '#oc-rune-mic:active{background:rgba(60,60,60,0.95);transform:scale(0.95);}' +
      '#oc-rune-attach{width:34px;height:34px;min-width:34px;min-height:34px;padding:0;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:opacity 120ms,transform 100ms;background:rgba(36,36,36,0.92);border:1px solid rgba(255,255,255,0.14);color:#ededed;box-shadow:0 2px 10px rgba(0,0,0,0.45);}' +
      '#oc-rune-attach:active{background:rgba(60,60,60,0.95);transform:scale(0.95);}' +
      '#oc-file-toast{position:fixed;left:14px;right:14px;bottom:104px;z-index:10000;display:none;background:rgba(24,24,24,0.97);border:1px solid rgba(255,255,255,0.16);color:#f5f5f5;padding:10px 12px;border-radius:12px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.45;white-space:pre-line;word-break:break-all;box-shadow:0 4px 18px rgba(0,0,0,0.55);}';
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
    var dlg = document.querySelector('[role="dialog"], [role="menu"], [data-slot="dialog-content"]');
    if (dlg) {
      var dr = dlg.getBoundingClientRect();
      if (dr.width > 0 && dr.height > 0) return true;
    }
    return false;
  }

  function updateVoiceBarVisibility() {
    reportCurrentSession();
    var bar = ensureVoiceBar();
    if (!bar) return;

    var modalOpen = hasOpenModal();
    var tbEl = document.querySelector('[role="textbox"][aria-label]');
    var taFocusedEl = document.querySelector('textarea[aria-label="Prompt"]');
    var hasBoxNow = !!(tbEl || taFocusedEl);
    if (hasBoxNow) {
      missingBoxStreak = 0;
    } else {
      missingBoxStreak++;
    }

    var runeStopBtn = findRuneButtonByText(['stop', 'detener']);
    var runeSendBtn = findRuneButtonByText(['send', 'enviar']);
    var nativeFooterActive = !!(runeStopBtn || runeSendBtn);
    var suppressTransient = Date.now() < hideSuppressUntilMs;
    var composerGone = missingBoxStreak >= 2;
    var shouldShowBar = !modalOpen && !composerGone && !nativeFooterActive && (!suppressTransient || !nativeFooterActive);
    if (!document.querySelector('canvas')) shouldShowBar = false;

    if (lastBarVisible !== shouldShowBar) {
      lastBarVisible = shouldShowBar;
      bar.style.display = shouldShowBar ? 'flex' : 'none';
    }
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
    if (!curTa) return false;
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

  // Native picker / share-sheet: files are copied to OpenCode/.uploads/<ts>/ — build a
  // draft prompt with absolute paths (+ inline preview for small text files) so the AI reads them.
  window._ocOnFilesImported = function (json) {
    try {
      var files = (typeof json === 'string') ? JSON.parse(json) : json;
      if (!files || !files.length) return false;
      var prompt = locText(
        'I attached the following file(s). Please read their contents and help me based on them:\n',
        'Adjunté el/los siguiente(s) archivo(s). Lee su contenido y ayúdame en función de ellos:\n',
        'Saya melampirkan file berikut. Baca isinya dan bantu saya berdasarkan file tersebut:\n');
      var previews = [];
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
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
      window._ocQueueFilesPrompt(prompt, locText(
        'Files attached above — review, then tap Send',
        'Archivos adjuntos arriba — revísalos y pulsa Enviar',
        'File terlampir di atas — periksa, lalu ketuk Kirim'));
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

  setInterval(updateVoiceBarVisibility, 250);
  ensureVoiceBar();
  reportCurrentSession();
})();
