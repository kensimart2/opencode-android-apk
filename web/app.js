(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var LS_SESSIONS = 'cpnk.sessions.v1';
  var LS_ACTIVE = 'cpnk.active.v1';
  var LS_THEME = 'cpnk.theme.v1';
  var MAX_FILES = 8;

  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function store(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function drop(key) {
    try { localStorage.removeItem(key); } catch (e) {}
  }
  function uid() { return 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function newSession() {
    return { id: uid(), title: 'New session', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  }

  var sessions = load(LS_SESSIONS, []);
  if (!Array.isArray(sessions) || !sessions.length) sessions = [newSession()];
  sessions.forEach(function (s) {
    if (!Array.isArray(s.messages)) s.messages = [];
    if (!s.title) s.title = 'New session';
    if (!s.id) s.id = uid();
  });
  var activeId = load(LS_ACTIVE, null);
  if (!sessions.some(function (s) { return s.id === activeId; })) activeId = sessions[0].id;
  var theme = load(LS_THEME, 'dark');
  if (theme !== 'light') theme = 'dark';

  var pending = [];
  var stream = null;
  var deferredPrompt = null;
  var recognition = null;

  var els = {
    splash: $('#splash'),
    clock: $('#clock'),
    chatScroll: $('#chat-scroll'),
    empty: $('#empty'),
    messages: $('#messages'),
    chips: $('#chips'),
    input: $('#input'),
    composer: $('#composer'),
    pending: $('#pending'),
    send: $('#btn-send'),
    attach: $('#btn-attach'),
    mic: $('#btn-mic'),
    fileInput: $('#file-input'),
    drawer: $('#drawer'),
    scrim: $('#scrim'),
    sessionList: $('#session-list'),
    drawerCount: $('#drawer-count'),
    sheet: $('#sheet'),
    about: $('#about'),
    toast: $('#toast'),
    themeLabel: $('#btn-theme-label'),
    themeSwitch: $('#theme-switch')
  };

  function activeSession() {
    var s = sessions.filter(function (x) { return x.id === activeId; })[0];
    if (!s) { s = sessions[0]; activeId = s.id; }
    return s;
  }
  function save() { store(LS_SESSIONS, sessions); store(LS_ACTIVE, activeId); }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function inlineFmt(s) {
    return s.replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function md(text) {
    var chunks = String(text == null ? '' : text).split('```');
    return chunks.map(function (chunk, i) {
      if (i % 2 === 1) {
        var nl = chunk.indexOf('\n');
        var first = nl >= 0 ? chunk.slice(0, nl).trim() : '';
        var code = chunk;
        if (nl >= 0 && first && /^[a-zA-Z0-9+#._-]{1,12}$/.test(first)) {
          code = chunk.slice(nl + 1);
        }
        return '<pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>';
      }
      return inlineFmt(esc(chunk))
        .replace(/(^|\n)[-*]\s+(.+)/g, '$1\u2022 $2')
        .replace(/\n/g, '<br>');
    }).join('');
  }
  function fmtSize(n) {
    if (!n && n !== 0) return '';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    while (n >= 1024 && i < units.length - 1) { n = n / 1024; i++; }
    var val = i === 0 ? String(Math.round(n)) : n.toFixed(1).replace('.', ',');
    return val + ' ' + units[i];
  }
  function relTime(ts) {
    var d = Date.now() - (ts || 0);
    if (d < 60000) return 'baru saja';
    if (d < 3600000) return Math.floor(d / 60000) + ' mnt lalu';
    if (d < 86400000) return Math.floor(d / 3600000) + ' jam lalu';
    try { return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); }
    catch (e) { return ''; }
  }
  function timeOf(ts) {
    var d = new Date(ts || Date.now());
    var h = String(d.getHours()).padStart(2, '0');
    var m = String(d.getMinutes()).padStart(2, '0');
    return h + ':' + m;
  }
  function scrollBottom() {
    requestAnimationFrame(function () {
      if (els.chatScroll) els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
    });
  }

  var CHIPS = [
    { label: 'Build me an app', icon: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
      prompt: 'Help me build an app. First ask me what kind of app I want, then build it step by step.' },
    { label: 'Understand this project', icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      prompt: 'Look at the current project and explain what it is, how it is organized, and what already works.' },
    { label: 'Fix a bug', icon: '<path d="M8 2l1.5 3M16 2l-1.5 3M12 8a5 5 0 0 1 5 5v1H7v-1a5 5 0 0 1 5-5z"/><path d="M7 12H3M7 17l-3 2M21 12h-4M17 17l3 2"/>',
      prompt: 'I hit a bug. Ask me what happens, then track it down and fix it.' },
    { label: 'Write some code', icon: '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>',
      prompt: 'Help me write code for ' },
    { label: 'Brainstorm ideas', icon: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c.8.7 1 1.2 1 2h6c0-.8.2-1.3 1-2a6 6 0 0 0-4-10z"/>',
      prompt: 'Give me a few project ideas I can build on this phone, with a short pitch for each.' }
  ];
  var ARROW = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var SEND_ICON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  var STOP_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>';

  function renderChips() {
    if (!els.chips) return;
    els.chips.innerHTML = '';
    CHIPS.forEach(function (chip) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.innerHTML = '<span class="ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
        chip.icon + '</svg></span><span class="lbl"></span><span class="arr">' + ARROW + '</span>';
      btn.querySelector('.lbl').textContent = chip.label;
      btn.addEventListener('click', function () {
        els.input.value = chip.prompt;
        autosize();
        updateSend();
        els.input.focus();
        toast('Prompt terisi. Edit dulu, lalu kirim.');
      });
      els.chips.appendChild(btn);
    });
  }

  function messageRow(msg) {
    var row = document.createElement('div');
    row.className = 'msg-row ' + msg.role;
    var bubble = document.createElement('div');
    bubble.className = 'msg ' + msg.role;
    if (msg.role === 'assistant') {
      bubble.innerHTML = msg.text ? md(msg.text) : '<span class="typing"><i></i><i></i><i></i></span>';
    } else {
      if (msg.files && msg.files.length) bubble.appendChild(filesEl(msg.files));
      var t = document.createElement('span');
      t.textContent = msg.text || '';
      bubble.appendChild(t);
    }
    row.appendChild(bubble);
    var meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent = (msg.role === 'assistant' ? 'CPNK demo' : 'You') + ' \u00b7 ' + timeOf(msg.at);
    row.appendChild(meta);
    return row;
  }

  function filesEl(files) {
    var wrap = document.createElement('div');
    wrap.className = 'msg-files';
    files.forEach(function (f) {
      var el = document.createElement('span');
      el.className = 'msg-file';
      el.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
      var b = document.createElement('b');
      b.textContent = f.name;
      el.appendChild(b);
      wrap.appendChild(el);
    });
    return wrap;
  }

  function renderChat() {
    var s = activeSession();
    var has = s.messages.length > 0;
    els.empty.classList.toggle('hidden', has);
    els.messages.innerHTML = '';
    if (has) {
      s.messages.forEach(function (msg) { els.messages.appendChild(messageRow(msg)); });
    }
    scrollBottom();
  }

  function renderPending() {
    els.pending.innerHTML = '';
    pending.forEach(function (f, i) {
      var chip = document.createElement('span');
      chip.className = 'pending-chip';
      var b = document.createElement('b');
      b.textContent = f.name;
      chip.appendChild(b);
      var size = document.createElement('span');
      size.textContent = fmtSize(f.size);
      chip.appendChild(size);
      var x = document.createElement('button');
      x.type = 'button';
      x.setAttribute('aria-label', 'Hapus ' + f.name);
      x.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', function () {
        pending.splice(i, 1);
        renderPending();
        updateSend();
      });
      chip.appendChild(x);
      els.pending.appendChild(chip);
    });
  }

  function renderDrawer() {
    els.drawerCount.textContent = sessions.length + ' percakapan';
    els.sessionList.innerHTML = '';
    var sorted = sessions.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (!sorted.length) {
      els.sessionList.innerHTML = '<div class="session-empty">Belum ada sesi.</div>';
      return;
    }
    sorted.forEach(function (s) {
      var item = document.createElement('div');
      item.className = 'session-item' + (s.id === activeId ? ' active' : '');
      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'session-main';
      var title = document.createElement('b');
      title.textContent = s.title;
      var sub = document.createElement('span');
      sub.textContent = s.messages.length + ' pesan \u00b7 ' + relTime(s.updatedAt || s.createdAt);
      main.appendChild(title);
      main.appendChild(sub);
      main.addEventListener('click', function () { switchSession(s.id); });
      item.appendChild(main);
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'session-del';
      del.setAttribute('aria-label', 'Hapus sesi ' + s.title);
      del.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        deleteSession(s.id);
      });
      item.appendChild(del);
      els.sessionList.appendChild(item);
    });
  }

  function switchSession(id) {
    if (id === activeId) { closeDrawer(); return; }
    stopStream();
    activeId = id;
    save();
    renderChat();
    renderDrawer();
    closeDrawer();
    updateSend();
  }

  function deleteSession(id) {
    if (stream && stream.sessionId === id) stopStream();
    sessions = sessions.filter(function (s) { return s.id !== id; });
    if (!sessions.length) sessions = [newSession()];
    if (!sessions.some(function (s) { return s.id === activeId; })) activeId = sessions[0].id;
    save();
    renderChat();
    renderDrawer();
    updateSend();
    toast('Sesi dihapus.');
  }

  function createSession() {
    stopStream();
    var s = newSession();
    sessions.unshift(s);
    activeId = s.id;
    pending = [];
    renderPending();
    save();
    renderChat();
    renderDrawer();
    closeDrawer();
    updateSend();
    els.input.focus();
  }

  function autosize() {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(els.input.scrollHeight, 132) + 'px';
  }

  function updateSend() {
    if (stream) {
      els.send.disabled = false;
      els.send.classList.add('stop');
      els.send.innerHTML = STOP_ICON;
      els.send.setAttribute('aria-label', 'Stop');
      return;
    }
    els.send.classList.remove('stop');
    els.send.innerHTML = SEND_ICON;
    els.send.setAttribute('aria-label', 'Kirim');
    els.send.disabled = !els.input.value.trim() && !pending.length;
  }

  function generateReply(text, files) {
    var t = (text || '').toLowerCase();
    var prefix = '';
    if (files && files.length) {
      prefix = 'Aku menerima ' + files.length + ' lampiran: ' +
        files.map(function (f) { return f.name; }).join(', ') + '.\n\n';
    }
    if (/^(hi|hai|hello|hey|halo|pagi|siang|malam)\b/.test(t)) {
      return prefix + 'Hai! Aku CPNK, asisten coding yang biasanya jalan di Android. Versi web ini menjalankan antarmuka APK yang sama langsung di browser.\n\nMau mulai dari mana? Coba salah satu saran di layar kosong, atau ceritakan aplikasi yang ingin kamu bangun.';
    }
    if (/apk|android|web|browser|install/.test(t)) {
      return prefix + 'Versi ini adalah **build web** dari CPNK. Semua yang kamu lihat (splash, sesi, composer, lampiran, voice input) berjalan di browser tanpa APK.\n\nBedanya dengan APK Android:\n- APK menjalankan engine OpenCode lokal di `127.0.0.1:4096`.\n- Demo web ini memakai balasan yang disimulasikan supaya bisa dicoba tanpa server.\n\nKamu tetap bisa meng-install halaman ini sebagai app lewat menu **Install sebagai app** agar terasa seperti aplikasi native.';
    }
    if (/build|buat.*app|bikin.*app|aplikasi|app/.test(t)) {
      return prefix + 'Oke, kita bangun aplikasinya bertahap.\n\n1. Tentukan dulu masalah yang mau diselesaikan dan siapa penggunanya.\n2. Pilih stack paling sederhana yang kamu kuasai.\n3. Bikin satu layar inti yang sudah bisa dipakai.\n4. Baru tambah penyimpanan data, autentikasi, dan polish.\n\nContoh mulai cepat dengan Vite:\n```bash\nnpm create vite@latest app-saya\ncd app-saya\nnpm install\nnpm run dev\n```\n\nCeritakan jenis aplikasinya, nanti aku bantu susun struktur folder dan layar pertamanya.';
    }
    if (/bug|error|rusak|fix|gagal|crash/.test(t)) {
      return prefix + 'Baik, kita debug bareng. Kirimkan pesan error lengkap dan langkah yang memicunya.\n\nSambil menunggu, cek tiga hal ini:\n- Reproduksi di kondisi paling minimal.\n- Baca stack trace dari baris paling atas yang menyebut kode kamu.\n- Tambahkan log di sekitar nilai yang berubah.\n\n```js\ntry {\n  const data = await loadData();\n  console.log({ data });\n} catch (err) {\n  console.error(err);\n}\n```\n\nKalau kamu tempel error-nya, aku bantu tunjuk penyebab paling mungkin.';
    }
    if (/understand|project|repo|kode|struktur|proyek/.test(t)) {
      return prefix + 'Repo ini adalah **CPNK / OpenCode Android**, port tidak resmi OpenCode ke Android.\n\nStrukturnya:\n- `app/src/main/java/com/opencode/android/` berisi host Java + WebView.\n- `app/src/main/assets/` menyimpan aset runtime, skill, plugin memori, dan enhancer mobile.\n- `site/` adalah halaman rilis, sedangkan `web/` adalah build web yang sedang kamu buka.\n- `scripts/` menangani fetch aset besar dan build APK.\n\nYang sudah berjalan: UI chat, sesi, lampiran, voice input, tema, dan build APK lewat Gradle. Versi web menambahkan mode demo tanpa engine.';
    }
    if (/idea|ide|brainstorm|saran/.test(t)) {
      return prefix + 'Beberapa ide yang cocok dikerjakan dari HP:\n\n1. **Catatan suara pintar** \u2014 rekam ide, otomatis jadi ringkasan dan daftar tugas.\n2. **Pelacak kebiasaan offline-first** \u2014 data lokal, grafik mingguan, tanpa akun.\n3. **Asisten belanja** \u2014 scan struk, kelompokkan pengeluaran, ingatkan budget.\n4. **Generator landing page** \u2014 isi formulir singkat, hasilkan halaman statis siap deploy.\n\nPilih satu, aku bantu pecah jadi langkah teknis pertama.';
    }
    if (/write|code|kode|function|fungsi/.test(t)) {
      return prefix + 'Siap. Kirimkan potongan kode atau jelaskan fungsi yang kamu butuhkan, termasuk bahasa dan framework-nya.\n\nKalau belum ada bayangan, ini contoh fungsi kecil yang aman:\n```js\nexport function debounce(fn, wait = 250) {\n  let timer;\n  return (...args) => {\n    clearTimeout(timer);\n    timer = setTimeout(() => fn(...args), wait);\n  };\n}\n```\n\nBeri tahu konteksnya, nanti aku sesuaikan dengan gaya kode proyekmu.';
    }
    if (!text && files && files.length) {
      return prefix + 'Lampiran sudah masuk ke percakapan demo. Di APK Android, file disalin ke folder OpenCode lalu isinya bisa dibaca AI.\n\nDi sini aku hanya menampilkan nama file. Coba tulis pertanyaan tentang isi file tersebut.';
    }
    return prefix + 'Aku menangkap: "' + (text || '') + '"\n\nIni demo web, jadi jawabanku disimulasikan. Coba pertanyaan yang lebih spesifik seperti **build me an app**, **fix a bug**, atau **understand this project**, atau ketuk salah satu chip di layar kosong.\n\nDi APK Android, pesan ini akan diteruskan ke engine OpenCode lokal dan dijawab oleh model yang kamu pilih.';
  }

  function streamReply(sessionId, text) {
    var s = sessions.filter(function (x) { return x.id === sessionId; })[0];
    if (!s) return;
    var msg = { role: 'assistant', text: '', at: Date.now(), streaming: true };
    s.messages.push(msg);
    s.updatedAt = Date.now();
    renderChat();
    var row = els.messages.lastElementChild;
    var bubble = row ? row.querySelector('.msg') : null;
    var chunks = String(text).match(/\S+\s*/g) || [];
    var i = 0;
    var take = Math.max(1, Math.ceil(chunks.length / 70));
    stream = { sessionId: sessionId, msg: msg, bubble: bubble, chunks: chunks, index: 0 };
    updateSend();
    stream.timer = setInterval(function () {
      if (!stream) return;
      if (i >= chunks.length) { finishStream(); return; }
      msg.text += chunks.slice(i, i + take).join('');
      i += take;
      stream.index = i;
      if (bubble) bubble.innerHTML = md(msg.text) + '<span class="caret"></span>';
      scrollBottom();
    }, 26);
  }

  function finishStream() {
    if (!stream) return;
    clearInterval(stream.timer);
    var s = sessions.filter(function (x) { return x.id === stream.sessionId; })[0];
    if (s) {
      stream.msg.streaming = false;
      s.updatedAt = Date.now();
    }
    stream = null;
    save();
    renderChat();
    renderDrawer();
    updateSend();
  }

  function stopStream() {
    if (!stream) return;
    clearInterval(stream.timer);
    var s = sessions.filter(function (x) { return x.id === stream.sessionId; })[0];
    if (s) {
      stream.msg.streaming = false;
      s.updatedAt = Date.now();
    }
    stream = null;
    save();
    renderChat();
    renderDrawer();
    updateSend();
  }

  function submit() {
    if (stream) { stopStream(); return; }
    var s = activeSession();
    var text = els.input.value.trim();
    if (!text && !pending.length) return;
    var files = pending.map(function (f) { return { name: f.name, size: f.size, type: f.type }; });
    var userMsg = { role: 'user', text: text, files: files, at: Date.now() };
    var firstUser = !s.messages.some(function (m) { return m.role === 'user'; });
    s.messages.push(userMsg);
    if (firstUser) {
      var titleSource = text || (files[0] && files[0].name) || 'New session';
      s.title = titleSource.length > 42 ? titleSource.slice(0, 42) + '\u2026' : titleSource;
    }
    s.updatedAt = Date.now();
    els.input.value = '';
    pending = [];
    autosize();
    renderPending();
    save();
    renderChat();
    renderDrawer();
    updateSend();
    var reply = generateReply(text, files);
    setTimeout(function () { streamReply(s.id, reply); }, 380);
  }

  function addFiles(fileList) {
    if (!fileList || !fileList.length) return;
    var added = 0;
    for (var i = 0; i < fileList.length; i++) {
      if (pending.length >= MAX_FILES) break;
      var f = fileList[i];
      var dup = pending.some(function (p) { return p.name === f.name && p.size === f.size; });
      if (dup) continue;
      pending.push({ name: f.name, size: f.size, type: f.type });
      added++;
    }
    renderPending();
    updateSend();
    if (added) toast(added + ' file dilampirkan.');
    else if (pending.length >= MAX_FILES) toast('Maksimal ' + MAX_FILES + ' lampiran.');
  }

  function openDrawer() {
    closeSheet();
    renderDrawer();
    els.drawer.classList.add('open');
    els.drawer.setAttribute('aria-hidden', 'false');
    els.scrim.classList.add('show');
  }
  function closeDrawer() {
    els.drawer.classList.remove('open');
    els.drawer.setAttribute('aria-hidden', 'true');
    if (!els.sheet.classList.contains('open')) els.scrim.classList.remove('show');
  }
  function openSheet() {
    closeDrawer();
    els.sheet.classList.add('open');
    els.scrim.classList.add('show');
  }
  function closeSheet() {
    els.sheet.classList.remove('open');
    if (!els.drawer.classList.contains('open')) els.scrim.classList.remove('show');
  }
  function openAbout() {
    closeSheet();
    els.about.classList.add('open');
  }
  function closeAbout() { els.about.classList.remove('open'); }

  var toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 3200);
  }

  function applyTheme() {
    document.documentElement.dataset.theme = theme;
    var meta = $('#meta-theme');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#07080F' : '#FAFAFA');
    els.themeLabel.textContent = theme === 'dark' ? 'Mode terang' : 'Mode gelap';
    els.themeSwitch.classList.toggle('on', theme === 'light');
  }
  function toggleTheme() {
    theme = theme === 'dark' ? 'light' : 'dark';
    store(LS_THEME, theme);
    applyTheme();
    toast(theme === 'light' ? 'Mode terang aktif.' : 'Mode gelap aktif.');
  }

  function updateClock() {
    var d = new Date();
    els.clock.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function toggleMic() {
    if (recognition) {
      try { recognition.stop(); } catch (e) {}
      return;
    }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast('Input suara tidak didukung browser ini. Ketik saja.');
      return;
    }
    var rec = new SR();
    recognition = rec;
    var lang = (navigator.language || 'id-ID').toLowerCase();
    rec.lang = lang.indexOf('id') === 0 ? 'id-ID' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    var base = els.input.value;
    rec.onresult = function (e) {
      var txt = '';
      for (var i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript;
      els.input.value = base ? base + ' ' + txt : txt;
      autosize();
      updateSend();
    };
    rec.onerror = function (ev) {
      var msg = 'Input suara gagal.';
      if (ev && ev.error === 'not-allowed') msg = 'Izin mikrofon ditolak.';
      else if (ev && ev.error === 'service-not-allowed') msg = 'Input suara diblokir di pratinjau ini.';
      toast(msg);
    };
    rec.onend = function () {
      recognition = null;
      els.mic.classList.remove('rec');
    };
    els.mic.classList.add('rec');
    toast('Mendengarkan\u2026');
    try { rec.start(); }
    catch (e) {
      recognition = null;
      els.mic.classList.remove('rec');
      toast('Input suara tidak bisa dimulai.');
    }
  }

  function installApp() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function (choice) {
        if (choice && choice.outcome === 'accepted') toast('CPNK dipasang sebagai app.');
        deferredPrompt = null;
      }).catch(function () {});
      return;
    }
    toast('Buka menu browser, lalu pilih "Add to Home screen" / "Install app".');
  }

  function resetDemo() {
    stopStream();
    sessions = [newSession()];
    activeId = sessions[0].id;
    pending = [];
    drop(LS_SESSIONS);
    drop(LS_ACTIVE);
    renderPending();
    renderChat();
    renderDrawer();
    closeSheet();
    updateSend();
    toast('Data demo direset.');
  }

  function bind() {
    els.send.addEventListener('click', submit);
    els.input.addEventListener('input', function () { autosize(); updateSend(); });
    els.input.addEventListener('focus', function () { els.composer.classList.add('focus'); });
    els.input.addEventListener('blur', function () { els.composer.classList.remove('focus'); });
    els.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submit();
      }
    });
    els.input.addEventListener('paste', function (e) {
      if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length) {
        e.preventDefault();
        addFiles(e.clipboardData.files);
      }
    });

    els.attach.addEventListener('click', function () { els.fileInput.click(); });
    els.fileInput.addEventListener('change', function () {
      addFiles(els.fileInput.files);
      els.fileInput.value = '';
    });
    els.mic.addEventListener('click', toggleMic);

    ['dragenter', 'dragover'].forEach(function (ev) {
      els.composer.addEventListener(ev, function (e) {
        e.preventDefault();
        els.composer.classList.add('drag');
      });
    });
    ['dragleave', 'dragend', 'drop'].forEach(function (ev) {
      els.composer.addEventListener(ev, function () { els.composer.classList.remove('drag'); });
    });
    els.composer.addEventListener('drop', function (e) {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) { e.preventDefault(); });

    $('#btn-drawer').addEventListener('click', openDrawer);
    $('#btn-drawer-close').addEventListener('click', closeDrawer);
    $('#btn-new').addEventListener('click', createSession);
    $('#btn-new-2').addEventListener('click', createSession);
    $('#btn-menu').addEventListener('click', openSheet);
    $('#btn-sheet-close').addEventListener('click', closeSheet);
    $('#btn-theme').addEventListener('click', toggleTheme);
    $('#btn-install').addEventListener('click', installApp);
    $('#btn-about').addEventListener('click', openAbout);
    $('#btn-about-2').addEventListener('click', openAbout);
    $('#btn-about-close').addEventListener('click', closeAbout);
    $('#btn-reset').addEventListener('click', resetDemo);

    els.scrim.addEventListener('click', function () { closeDrawer(); closeSheet(); });
    els.about.addEventListener('click', function (e) { if (e.target === els.about) closeAbout(); });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (els.about.classList.contains('open')) closeAbout();
      else if (els.sheet.classList.contains('open')) closeSheet();
      else if (els.drawer.classList.contains('open')) closeDrawer();
    });

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
    });
    window.addEventListener('appinstalled', function () { toast('CPNK terpasang sebagai app.'); });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  function boot() {
    applyTheme();
    renderChips();
    renderChat();
    renderDrawer();
    updateSend();
    renderPending();
    updateClock();
    setInterval(updateClock, 20000);
    bind();
    registerServiceWorker();
    setTimeout(function () {
      els.splash.classList.add('gone');
      setTimeout(function () {
        if (els.splash && els.splash.parentNode) els.splash.parentNode.removeChild(els.splash);
      }, 650);
    }, 1150);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
