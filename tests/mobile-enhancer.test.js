// jsdom tests for app/src/main/assets/mobile-enhancer.js
// Run in CI with jsdom installed outside the repo (see ci.yml).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const js = fs.readFileSync(
  path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'mobile-enhancer.js'), 'utf8');

const dom = new JSDOM(
  '<!DOCTYPE html><html lang="id"><head></head><body><canvas></canvas>' +
  '<div id="wrap" style="background-color: rgb(245, 245, 245)">' +
  '<textarea aria-label="Prompt"></textarea></div>' +
  '<input type="file" id="rune-file" multiple style="display:none"></body></html>',
  { url: 'http://127.0.0.1:4097/?session=test', runScripts: 'outside-only', pretendToBeVisual: true }
);
const w = dom.window;

let picked = false;
const taps = [];
let inputGotFiles = null;
w.AndroidBridge = {
  pickFiles() { picked = true; },
  suppressKeyboard() {},
  saveLastSession() {},
  tapCanvasCss(x, y) { taps.push([x, y]); },
  readAttachmentBase64() { return Buffer.from('Isi tugas.').toString('base64'); },
};

function mockRect(el, left, top, width, height) {
  el.getBoundingClientRect = () => ({
    left, top, width, height,
    right: left + width, bottom: top + height, x: left, y: top,
  });
}

const ta = w.document.querySelector('textarea');
ta.style.backgroundColor = 'rgba(0, 0, 0, 0)'; // let luminance come from the wrapper div
let box = { left: 20, top: 500, width: 340, height: 60 };
ta.getBoundingClientRect = () => ({
  left: box.left, top: box.top, width: box.width, height: box.height,
  right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top,
});

// Provider-tip fixtures must exist before the enhancer's 1500 ms dismiss timer.
const tip = w.document.createElement('button');
tip.setAttribute('role', 'button');
tip.setAttribute('aria-label', 'Connect to 75+ providers to use other models, including Claude, GPT, Gemini, etc');
mockRect(tip, 10, 600, 220, 24);
const dismiss = w.document.createElement('button');
dismiss.setAttribute('role', 'button');
dismiss.setAttribute('aria-label', 'Dismiss');
mockRect(dismiss, 320, 600, 24, 24);
w.document.body.appendChild(tip);
w.document.body.appendChild(dismiss);
// jsdom lacks DataTransfer/FileList (real Chrome WebView has both); shim the
// minimal surface the enhancer uses so the input-attach path stays tested.
class FakeDataTransfer {
  constructor() {
    this._files = [];
    this.items = { add: (f) => this._files.push(f) };
  }
  get files() { return this._files; }
}
w.DataTransfer = FakeDataTransfer;
const runeFileInput = w.document.querySelector('input[type="file"]');
let assignedFiles = null;
Object.defineProperty(runeFileInput, 'files', {
  configurable: true,
  get() { return assignedFiles; },
  set(v) { assignedFiles = v; },
});
runeFileInput.addEventListener('change', (e) => {
  inputGotFiles = e.target.files ? Array.from(e.target.files) : e.target.files;
});

w.eval(js);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function viewport() {
  const vv = w.visualViewport;
  return {
    vw: vv && vv.width ? vv.width : w.innerWidth,
    vh: vv && vv.height ? vv.height + (vv.offsetTop || 0) : w.innerHeight,
  };
}
function expectedPos() {
  const { vw, vh } = viewport();
  let right = Math.round(vw - (box.left + box.width) + 10);
  const maxRight = Math.max(10, Math.round(vw * 0.45));
  right = Math.min(Math.max(right, 10), maxRight);
  let bottom = Math.round(vh - box.top + 10); // v5.3.1: pill sits above the composer
  const maxBottom = Math.max(96, Math.round(vh - 60)); // v5.5.1: on-screen clamp only
  bottom = Math.min(Math.max(bottom, 64), maxBottom);
  return { right: right + 'px', bottom: bottom + 'px' };
}

(async () => {
  const bar = w.document.getElementById('oc-rune-voice-bar');
  assert.ok(bar, 'voice bar exists');

  await sleep(500);
  assert.strictEqual(bar.style.display, 'flex', 'bar visible');

  // v5.3.1: pill docks above the composer's top-right corner, outside the box.
  let exp = expectedPos();
  assert.strictEqual(bar.style.right, exp.right, 'pill right follows composer');
  assert.strictEqual(bar.style.bottom, exp.bottom, 'pill bottom follows composer');

  // v5.2.0: light theme detected from ancestor background.
  assert.ok(bar.classList.contains('oc-light'), 'light theme class applied');

  // Composer moves (keyboard opens) -> resize event repositions the pill.
  box = { left: 20, top: 300, width: 340, height: 60 };
  w.dispatchEvent(new w.Event('resize'));
  await sleep(500);
  exp = expectedPos();
  assert.strictEqual(bar.style.bottom, exp.bottom, 'pill bottom follows composer after resize');

  // Theme flips to dark -> light class removed.
  w.document.getElementById('wrap').style.backgroundColor = 'rgb(20, 20, 20)';
  w.dispatchEvent(new w.Event('resize'));
  await sleep(500);
  assert.ok(!bar.classList.contains('oc-light'), 'dark theme removes light class');

  // v5.5.0: TRAE-style home overlay (greeting + suggestion chips) on empty chat.
  const home = w.document.getElementById('oc-cpnk-home');
  assert.ok(home, 'home overlay exists');
  assert.strictEqual(home.style.display, 'flex', 'home overlay visible on empty chat');
  const chips = home.querySelectorAll('.oc-chip');
  assert.strictEqual(chips.length, 5, 'five suggestion chips');
  assert.strictEqual(chips[0].querySelector('.oc-chip-label').textContent, 'Build me an app', 'chip label rendered');
  assert.ok(home.querySelector('.oc-home-top'), 'greeting zone exists');
  assert.ok(home.querySelector('.oc-home-logo'), 'brand logo exists');
  assert.ok((home.style.paddingBottom || '').endsWith('px'), 'panel anchored above composer (bottom stack)');
  assert.ok(Array.from(w.document.querySelectorAll('style')).some(function (st) { return st.textContent.indexOf('@keyframes ocChipIn') > -1; }), 'entrance keyframes injected');
  chips[0].click();
  assert.ok(ta.value.includes('Help me build an app'), 'chip inserts starter prompt');
  await sleep(600);
  assert.strictEqual(home.style.display, 'none', 'overlay hides once composer has text');
  ta.value = '';
  w.dispatchEvent(new w.Event('resize')); // programmatic clear fires no mutation; real typing does
  await sleep(600);
  assert.strictEqual(home.style.display, 'flex', 'overlay returns when composer cleared');
  // v5.5.1 regression (from on-device screenshot): Rune's empty-state
  // "opencode" wordmark is a positive empty-chat signal; the overlay stays
  // up and the wordmark is hidden while the greeting is shown.
  const wm = w.document.createElement('div');
  wm.textContent = 'opencode';
  mockRect(wm, 20, 140, 320, 50);
  w.document.body.appendChild(wm);
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay visible with Rune wordmark present');
  assert.ok(wm.classList.contains('oc-rune-watermark-hide'), 'wordmark hidden while overlay shown');
  // v5.6.0: split-letter wordmark containers are also collected and hidden.
  const wm2 = w.document.createElement('div');
  wm2.innerHTML = '<span>o</span><span>p</span><span>e</span><span>n</span><span>c</span><span>o</span><span>d</span><span>e</span>';
  mockRect(wm2, 20, 210, 320, 50);
  w.document.body.appendChild(wm2);
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay still visible with split-letter wordmark');
  assert.ok(wm2.classList.contains('oc-rune-watermark-hide'), 'split-letter wordmark hidden while overlay shown');
  const msg = w.document.createElement('div');
  msg.textContent = 'This is a fairly long assistant message that should hide the home overlay from view.';
  mockRect(msg, 20, 200, 400, 60);
  w.document.body.appendChild(msg);
  await sleep(700);
  assert.strictEqual(home.style.display, 'none', 'overlay hides when messages exist');
  assert.ok(!wm.classList.contains('oc-rune-watermark-hide'), 'wordmark restored when overlay hides');
  assert.ok(!wm2.classList.contains('oc-rune-watermark-hide'), 'split-letter wordmark restored when overlay hides');
  msg.remove();
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay returns when messages gone');

  // v5.5.1 regression (root cause on device): a textbox-anchor composer whose
  // placeholder is real text ("Ask anything, / for commands, @ for context...")
  // must count as EMPTY; typed text in the same box must hide the overlay.
  const tb = w.document.createElement('div');
  tb.setAttribute('role', 'textbox');
  tb.setAttribute('aria-label', 'Prompt');
  const ph = w.document.createElement('span');
  ph.textContent = 'Ask anything, / for commands, @ for context...';
  tb.appendChild(ph);
  mockRect(tb, 20, 300, 340, 60);
  mockRect(ph, 30, 310, 300, 20);
  w.document.body.appendChild(tb);
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay ignores composer placeholder text');
  ph.textContent = 'hello draft';
  await sleep(700);
  assert.strictEqual(home.style.display, 'none', 'overlay hides when textbox has typed text');
  ph.textContent = 'Ask anything, / for commands, @ for context...';
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay returns when textbox back to placeholder');
  tb.remove();
  await sleep(700);
  assert.strictEqual(home.style.display, 'flex', 'overlay still visible on textarea anchor after textbox removed');

  // Attach button still calls the native picker.
  const attach = w.document.getElementById('oc-rune-attach');
  assert.ok(attach, 'attach button exists');
  attach.click();
  assert.ok(picked, 'pickFiles called');

  // v5.3.0: import attaches a real File to Rune's input; chat stays empty
  // (no path prompt dumped into the composer for the user to delete).
  const payload = JSON.stringify([
    { name: 'tugas.txt', path: '/storage/emulated/0/OpenCode/.uploads/20270101-120000/tugas.txt',
      size: 2048, mime: 'text/plain', textPreview: 'Isi tugas.', truncated: false },
  ]);
  assert.strictEqual(w._ocOnFilesImported(payload), true, 'import handled');
  assert.ok(inputGotFiles && inputGotFiles.length === 1, 'Rune input received a file');
  assert.strictEqual(inputGotFiles[0].name, 'tugas.txt', 'attached file keeps its name');
  assert.strictEqual(inputGotFiles[0].size, 10, 'attached file has the native bytes');
  assert.ok(!(ta.value || '').includes('/.uploads/'), 'no path prompt dumped into chat');

  // Native Send button appearance hides our pill via MutationObserver (no polling).
  const send = w.document.createElement('button');
  send.setAttribute('role', 'button');
  send.setAttribute('aria-label', 'Send');
  send.textContent = 'Send';
  mockRect(send, 300, 700, 60, 36);
  w.document.body.appendChild(send);
  await sleep(700);
  assert.strictEqual(bar.style.display, 'none', 'bar hidden while Send present');

  send.remove();
  await sleep(700);
  assert.strictEqual(bar.style.display, 'flex', 'bar back after Send removed');

  // Provider tip was auto-dismissed by tapping its dismiss mirror button.
  await sleep(900);
  assert.ok(taps.some(([x, y]) => x === 332 && y === 612),
    'provider tip dismiss tapped, got ' + JSON.stringify(taps));

  // v5.6.1: the provider tip reappearing on a new session is re-dismissed
  // (session-change hook forces a fresh attempt; the old one-shot gave up).
  const tapsBefore = taps.length;
  w.history.pushState({}, '', '/?session=session-baru');
  w.document.body.appendChild(tip);
  await sleep(1800);
  assert.ok(taps.length > tapsBefore, 'provider tip re-dismissed after session change, taps=' + JSON.stringify(taps));

  // v5.6.3 audit: a hidden dialog earlier in the DOM must not mask a
  // visible one later; any visible dialog suppresses the pill.
  const dlgHidden = w.document.createElement('div');
  dlgHidden.setAttribute('role', 'dialog');
  mockRect(dlgHidden, 0, 0, 0, 0);
  const dlgVisible = w.document.createElement('div');
  dlgVisible.setAttribute('role', 'dialog');
  mockRect(dlgVisible, 100, 100, 200, 150);
  w.document.body.appendChild(dlgHidden);
  w.document.body.appendChild(dlgVisible);
  await sleep(700);
  assert.strictEqual(bar.style.display, 'none', 'bar hidden while any dialog visible');
  dlgVisible.remove();
  dlgHidden.remove();
  await sleep(700);
  assert.strictEqual(bar.style.display, 'flex', 'bar back after dialogs removed');

  // v5.6.3 audit: _ocInsertPrompt falls back to a contenteditable textbox
  // when no textarea exists (chips must never silently no-op).
  const tb2 = w.document.createElement('div');
  tb2.setAttribute('role', 'textbox');
  tb2.setAttribute('aria-label', 'Prompt');
  tb2.setAttribute('contenteditable', 'true');
  mockRect(tb2, 20, 300, 340, 60);
  w.document.body.appendChild(tb2);
  ta.remove();
  await sleep(400);
  assert.strictEqual(w._ocInsertPrompt('draft from chip', false), true, 'fallback insert returns true');
  assert.ok((tb2.textContent || '').includes('draft from chip'), 'fallback insert landed in textbox');
  w.document.body.appendChild(ta);
  tb2.remove();
  await sleep(400);
  assert.strictEqual(bar.style.display, 'flex', 'bar healthy after textarea restored');

  console.log('mobile-enhancer: all tests passed');
  process.exit(0);
})().catch((e) => {
  console.error('mobile-enhancer: TEST FAILED');
  console.error(e);
  process.exit(1);
});
