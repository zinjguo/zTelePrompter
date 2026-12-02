/* zTelePrompter — plain HTML/JS teleprompter. No dependencies. */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);

  /* ================= Constants ================= */
  const KEYS = {
    scripts: 'ztp.scripts.v1',
    settings: 'ztp.settings.v1',
    current: 'ztp.current.v1',
  };

  const DEFAULTS = Object.freeze({
    speed: 12,          // 0–100, see pxPerSec()
    fontSize: 64,       // px
    margin: 10,         // % of width, each side
    lineHeight: 1.4,
    guidePos: 35,       // reading line, % from top
    dim: 60,            // % darkening of lines outside the reading line (0 = off)
    mirrorH: false,
    mirrorV: false,
    showGuide: true,
    countdown: true,
    highlightBold: true,
    uppercase: false,
    shelfOpen: true,    // prompter settings shelf expanded
  });

  const RANGES = {
    speed:      { min: 0,  max: 100, step: 0.5 },
    fontSize:   { min: 16, max: 240, step: 1 },
    margin:     { min: 0,  max: 40,  step: 0.5 },
    lineHeight: { min: 1,  max: 3,   step: 0.05 },
    guidePos:   { min: 5,  max: 90,  step: 1 },
    dim:        { min: 0,  max: 90,  step: 5 },
  };

  const WPM = 150; // estimated speaking rate for the editor's time estimate

  /* ================= Sanitising =================
     Stored script bodies are a tiny HTML subset: escaped text, <b>…</b> and <br>.
     Everything that enters the editor or the prompter goes through serialize(). */
  const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'TR', 'TABLE']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'HEAD', 'TITLE']);

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function boldState(el, inherited) {
    if (el.tagName === 'B' || el.tagName === 'STRONG') return true;
    const fw = el.style && el.style.fontWeight;
    if (fw) {
      if (fw === 'bold' || fw === 'bolder' || parseInt(fw, 10) >= 600) return true;
      if (fw === 'normal' || fw === 'lighter' || parseInt(fw, 10) < 600) return false;
    }
    return inherited;
  }

  function serialize(root) {
    let out = '';
    const endsWithBreak = () => out.endsWith('<br>');
    (function walk(node, bold) {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const lines = child.nodeValue.split(/\r\n|\r|\n/);
          lines.forEach((line, i) => {
            if (i > 0) out += '<br>';
            if (line) out += bold ? `<b>${esc(line)}</b>` : esc(line);
          });
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName.toUpperCase();
          if (tag === 'BR') { out += '<br>'; continue; }
          if (SKIP_TAGS.has(tag)) continue;
          const block = BLOCK_TAGS.has(tag);
          if (block && out && !endsWithBreak()) out += '<br>';
          walk(child, boldState(child, bold));
          if (block && out && !endsWithBreak()) out += '<br>';
        }
      }
    })(root, false);
    return out.replace(/<\/b><b>/g, '');
  }

  function sanitizeHTML(html) {
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
    return serialize(doc.body);
  }

  const textToBody = (text) => text.replace(/\r\n?/g, '\n').split('\n').map(esc).join('<br>');

  function bodyToText(body) {
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${body.replace(/<br>/g, '\n')}</body>`, 'text/html');
    return doc.body.textContent || '';
  }

  /* ================= Storage ================= */
  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error(err);
      toast('Could not save — browser storage is full or disabled.');
      return false;
    }
  }

  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

  function normalizeScript(s) {
    return {
      id: typeof s.id === 'string' && s.id ? s.id : uid(),
      title: String(s.title ?? 'Untitled script').slice(0, 120),
      body: sanitizeHTML(String(s.body ?? '')),
      created: Number(s.created) || Date.now(),
      updated: Number(s.updated) || Date.now(),
    };
  }

  let firstRun = false;
  try { firstRun = localStorage.getItem(KEYS.scripts) === null; } catch { /* storage blocked */ }
  let scripts = load(KEYS.scripts, []);
  scripts = Array.isArray(scripts) ? scripts.filter((s) => s && typeof s === 'object').map(normalizeScript) : [];

  let settings = Object.assign({}, DEFAULTS, load(KEYS.settings, {}));
  for (const k of Object.keys(DEFAULTS)) {
    if (typeof settings[k] !== typeof DEFAULTS[k] || Number.isNaN(settings[k])) settings[k] = DEFAULTS[k];
    if (RANGES[k]) settings[k] = clamp(settings[k], RANGES[k].min, RANGES[k].max);
  }

  let currentId = load(KEYS.current, null);

  const persistScripts = () => store(KEYS.scripts, scripts);
  // Every option (sliders, checkboxes, shortcuts, shelf state) is in `settings` and saved here.
  // Saves are batched while a slider is dragged and flushed whenever the page is closed or hidden.
  let settingsTimer = 0;
  let settingsPending = false;
  const flushSettings = () => {
    clearTimeout(settingsTimer);
    if (!settingsPending) return;
    settingsPending = false;
    store(KEYS.settings, settings);
  };
  const persistSettingsSoon = () => {
    settingsPending = true;
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(flushSettings, 250);
  };

  /* ================= Helpers ================= */
  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
  function roundStep(v, step) { return +(Math.round(v / step) * step).toFixed(4); }

  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function fmtDuration(sec) {
    if (!isFinite(sec)) return '—';
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }

  const fmtDate = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* ================= Library ================= */
  const listEl = $('#scriptList');
  const searchEl = $('#search');
  const editorPane = $('#editorPane');
  const emptyState = $('#emptyState');
  const titleEl = $('#title');
  const editor = $('#editor');
  const statsEl = $('#stats');
  const saveStateEl = $('#saveState');

  const current = () => scripts.find((s) => s.id === currentId) || null;

  function renderList() {
    const q = searchEl.value.trim().toLowerCase();
    const items = scripts
      .filter((s) => !q || s.title.toLowerCase().includes(q) || bodyToText(s.body).toLowerCase().includes(q))
      .sort((a, b) => b.updated - a.updated);

    listEl.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = scripts.length ? 'No matching scripts.' : 'No scripts yet.';
      listEl.append(li);
      return;
    }
    for (const s of items) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = s.id === currentId ? 'active' : '';
      const t = document.createElement('span');
      t.className = 's-title';
      t.textContent = s.title.trim() || 'Untitled script';
      const m = document.createElement('span');
      m.className = 's-meta';
      m.textContent = fmtDate(s.updated);
      btn.append(t, m);
      btn.addEventListener('click', () => openScript(s.id));
      li.append(btn);
      listEl.append(li);
    }
  }

  function showEditor(show) {
    editorPane.hidden = !show;
    emptyState.hidden = show;
  }

  function openScript(id) {
    flushSave();
    const s = scripts.find((x) => x.id === id);
    if (!s) { currentId = null; store(KEYS.current, null); showEditor(false); renderList(); return; }
    currentId = id;
    store(KEYS.current, id);
    titleEl.value = s.title;
    editor.innerHTML = s.body;
    saveStateEl.textContent = '';
    showEditor(true);
    updateStats();
    renderList();
  }

  function createScript(title = 'Untitled script', body = '', open = true) {
    const now = Date.now();
    const s = { id: uid(), title, body, created: now, updated: now };
    scripts.push(s);
    persistScripts();
    if (open) openScript(s.id);
    return s;
  }

  function deleteCurrent() {
    const s = current();
    if (!s) return;
    if (!confirm(`Delete "${s.title || 'Untitled script'}"? This cannot be undone.`)) return;
    clearTimeout(saveTimer);
    scripts = scripts.filter((x) => x.id !== s.id);
    persistScripts();
    const next = [...scripts].sort((a, b) => b.updated - a.updated)[0];
    currentId = null;
    if (next) openScript(next.id);
    else { store(KEYS.current, null); showEditor(false); renderList(); }
    toast('Script deleted.');
  }

  /* ================= Editor ================= */
  let saveTimer = 0;
  let dirty = false;

  function scheduleSave() {
    dirty = true;
    saveStateEl.textContent = 'Editing…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
    updateStats();
  }

  function flushSave() {
    clearTimeout(saveTimer);
    if (!dirty) return;
    dirty = false;
    const s = current();
    if (!s) return;
    s.body = serialize(editor);
    s.title = titleEl.value;
    s.updated = Date.now();
    if (persistScripts()) saveStateEl.textContent = 'Saved';
    renderList();
  }

  function updateStats() {
    const text = editor.innerText || '';
    const words = (text.match(/\S+/g) || []).length;
    statsEl.textContent = `${words.toLocaleString()} word${words === 1 ? '' : 's'} · ~${fmtDuration((words / WPM) * 60)} at ${WPM} wpm`;
    editor.classList.toggle('is-empty', text.trim() === '' && !editor.querySelector('b'));
  }

  function insertPlainText(text) {
    text = text.replace(/\r\n?/g, '\n');
    if (!text) return;
    // execCommand keeps the native undo stack working; fall back to manual insertion if unsupported.
    if (!document.execCommand('insertText', false, text)) {
      const sel = window.getSelection();
      if (!sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const frag = document.createDocumentFragment();
      text.split('\n').forEach((line, i) => {
        if (i) frag.append(document.createElement('br'));
        if (line) frag.append(document.createTextNode(line));
      });
      const last = frag.lastChild;
      range.insertNode(frag);
      if (last) { range.setStartAfter(last); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); }
    }
    scheduleSave();
  }

  function selectionInEditor() {
    const sel = window.getSelection();
    return sel.rangeCount > 0 && editor.contains(sel.anchorNode);
  }

  function setBold(mode) {
    if (!selectionInEditor()) { editor.focus(); return; }
    document.execCommand('styleWithCSS', false, false);
    const isBold = document.queryCommandState('bold');
    if (mode === 'toggle' || (mode === 'off' && isBold) || (mode === 'on' && !isBold)) {
      document.execCommand('bold');
    }
    scheduleSave();
    updateBoldButton();
  }

  function updateBoldButton() {
    if (!selectionInEditor()) return;
    $('#btnBold').classList.toggle('active', document.queryCommandState('bold'));
  }

  editor.addEventListener('input', scheduleSave);

  editor.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    insertPlainText(text);
  });

  editor.addEventListener('drop', (e) => {
    e.preventDefault();
    const text = e.dataTransfer && e.dataTransfer.getData('text/plain');
    if (!text) return;
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
    else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); }
    }
    if (range) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
    insertPlainText(text);
  });

  // Only plain text + bold: block every other formatting command.
  editor.addEventListener('beforeinput', (e) => {
    if (e.inputType && e.inputType.startsWith('format') && e.inputType !== 'formatBold') e.preventDefault();
  });

  editor.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); setBold('toggle'); }
    else if (k === 'i' || k === 'u') e.preventDefault();
    else if (k === 'enter') { e.preventDefault(); openPrompter(); }
  });

  document.addEventListener('selectionchange', updateBoldButton);

  for (const id of ['#btnBold', '#btnUnbold']) {
    // Keep the text selection when clicking the toolbar buttons.
    $(id).addEventListener('mousedown', (e) => e.preventDefault());
  }
  $('#btnBold').addEventListener('click', () => setBold('toggle'));
  $('#btnUnbold').addEventListener('click', () => setBold('off'));

  titleEl.addEventListener('input', scheduleSave);
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });

  $('#btnNew').addEventListener('click', () => { createScript(); editor.focus(); });
  $('#btnNew2').addEventListener('click', () => { createScript(); editor.focus(); });
  $('#btnDelete').addEventListener('click', deleteCurrent);
  $('#btnStart').addEventListener('click', openPrompter);
  searchEl.addEventListener('input', renderList);

  // Save anything pending when the tab closes, reloads, or goes to the background.
  // (pagehide covers mobile/tablet browsers, which often skip beforeunload.)
  const flushAll = () => { flushSave(); flushSettings(); };
  window.addEventListener('beforeunload', flushAll);
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });

  // Keep multiple open tabs in sync.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEYS.scripts) return;
    const fresh = load(KEYS.scripts, []);
    if (!Array.isArray(fresh)) return;
    scripts = fresh.map(normalizeScript);
    const s = current();
    if (s && !dirty && document.activeElement !== editor) { titleEl.value = s.title; editor.innerHTML = s.body; updateStats(); }
    renderList();
  });

  /* ================= Import / export ================= */
  $('#btnExport').addEventListener('click', () => {
    flushSave();
    const data = { app: 'zTelePrompter', version: 1, exported: new Date().toISOString(), scripts };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ztelepr-scripts-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  const fileImport = $('#fileImport');
  $('#btnImport').addEventListener('click', () => fileImport.click());
  fileImport.addEventListener('change', async () => {
    flushSave();
    let count = 0, lastId = null;
    for (const file of fileImport.files) {
      try {
        const text = await file.text();
        if (/\.json$/i.test(file.name) || file.type === 'application/json') {
          const data = JSON.parse(text);
          const list = Array.isArray(data) ? data : (data && Array.isArray(data.scripts) ? data.scripts : []);
          for (const raw of list) {
            if (!raw || typeof raw !== 'object') continue;
            const s = normalizeScript(raw);
            if (scripts.some((x) => x.id === s.id)) s.id = uid();
            scripts.push(s);
            lastId = s.id;
            count++;
          }
        } else {
          const s = createScript(file.name.replace(/\.[^.]+$/, '') || 'Imported script', textToBody(text), false);
          lastId = s.id;
          count++;
        }
      } catch (err) {
        console.error(err);
        toast(`Could not import ${file.name}.`);
      }
    }
    fileImport.value = '';
    if (count) {
      persistScripts();
      openScript(lastId);
      toast(`Imported ${count} script${count === 1 ? '' : 's'}.`);
    }
  });

  /* ================= Prompter ================= */
  const prompter = $('#prompter');
  const stage = $('#stage');
  const scroller = $('#scroller');
  const pBody = $('#pBody');
  const guide = $('#guide');
  const dimTop = $('#dimTop');
  const dimBottom = $('#dimBottom');
  const countdownEl = $('#countdownEl');
  const pControls = $('#pControls');
  const progressBar = $('#progressBar');
  const pTime = $('#pTime');
  const pPlay = $('#pPlay');
  const pHelp = $('#pHelp');

  const P = {
    open: false, playing: false, counting: false,
    pos: 0, max: 0, lineH: 0,
    last: 0, raf: 0, cdTimer: 0, hideTimer: 0,
    wakeLock: null, drag: null, timeText: '',
  };

  // Scroll speed scales with line height so a given number feels similar at any font size.
  const pxPerSec = () => (settings.speed * P.lineH) / 20;

  function openPrompter() {
    flushSave();
    const s = current();
    if (!s) return;
    pBody.innerHTML = s.body.trim()
      ? sanitizeHTML(s.body)
      : '<span class="empty-note">This script is empty — exit and add some text.</span>';
    prompter.hidden = false;
    document.body.classList.add('prompting');
    P.open = true;
    P.playing = false;
    P.pos = 0;
    P.max = 0;
    P.last = 0;
    pHelp.hidden = true;
    syncControls();
    applySettings();
    setShelf(settings.shelfOpen, false);
    updatePlayButton();
    showControls();
    cancelAnimationFrame(P.raf);
    P.raf = requestAnimationFrame(frame);
    pPlay.focus({ preventScroll: true });
  }

  function closePrompter() {
    pause();
    P.open = false;
    cancelAnimationFrame(P.raf);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    prompter.hidden = true;
    document.body.classList.remove('prompting');
    prompter.classList.remove('idle');
  }

  function applySettings() {
    const st = pBody.style;
    st.fontSize = settings.fontSize + 'px';
    st.lineHeight = String(settings.lineHeight);
    st.paddingLeft = st.paddingRight = settings.margin + '%';
    st.textTransform = settings.uppercase ? 'uppercase' : 'none';
    pBody.classList.toggle('hl', settings.highlightBold);
    stage.style.transform = `scale(${settings.mirrorH ? -1 : 1}, ${settings.mirrorV ? -1 : 1})`;
    guide.hidden = !settings.showGuide;
    stage.style.setProperty('--dim', String(settings.dim / 100));
    dimTop.hidden = dimBottom.hidden = settings.dim === 0;
    layout();
  }

  function layout() {
    const ratio = P.max > 0 ? P.pos / P.max : 0;
    const H = stage.clientHeight;
    P.lineH = settings.fontSize * settings.lineHeight;
    const top = Math.max(0, (H * settings.guidePos) / 100 - P.lineH / 2);
    scroller.style.paddingTop = top + 'px';
    scroller.style.paddingBottom = H + 'px';
    guide.style.top = top + 'px';
    guide.style.height = P.lineH + 'px';
    // Dim everything outside the reading band, fading over a third of a line.
    stage.style.setProperty('--fade', Math.round(P.lineH / 3) + 'px');
    dimTop.style.height = top + 'px';
    dimBottom.style.height = Math.max(0, H - top - P.lineH) + 'px';
    P.max = Math.max(0, pBody.offsetHeight - P.lineH);
    P.pos = ratio * P.max; // keep place when font/margins change
    render();
  }

  function render() {
    scroller.style.transform = `translate3d(0, ${-P.pos}px, 0)`;
    progressBar.style.width = (P.max > 0 ? (P.pos / P.max) * 100 : 0) + '%';
    const speed = pxPerSec();
    const remaining = speed > 0 ? (P.max - P.pos) / speed : Infinity;
    const text = `${fmtDuration(remaining)} left`;
    if (text !== P.timeText) { P.timeText = text; pTime.textContent = text; }
  }

  function frame(ts) {
    if (!P.open) return;
    const dt = P.last ? Math.min(0.1, (ts - P.last) / 1000) : 0;
    P.last = ts;
    if (P.playing) {
      P.pos += pxPerSec() * dt;
      if (P.pos >= P.max) { P.pos = P.max; pause(); }
    }
    render();
    P.raf = requestAnimationFrame(frame);
  }

  function setPos(v) { P.pos = clamp(v, 0, P.max); }

  function play() {
    if (P.playing || P.counting) return;
    if (P.pos >= P.max - 0.5) P.pos = 0;
    if (settings.countdown && P.pos < 1) startCountdown();
    else startPlaying();
  }

  function startPlaying() {
    P.counting = false;
    P.playing = true;
    updatePlayButton();
    requestWakeLock();
    scheduleHide();
  }

  function startCountdown() {
    P.counting = true;
    let n = 3;
    countdownEl.textContent = n;
    countdownEl.hidden = false;
    updatePlayButton();
    requestWakeLock();
    scheduleHide();
    P.cdTimer = setInterval(() => {
      n -= 1;
      if (n <= 0) {
        clearInterval(P.cdTimer);
        countdownEl.hidden = true;
        startPlaying();
      } else {
        countdownEl.textContent = n;
      }
    }, 1000);
  }

  function pause() {
    clearInterval(P.cdTimer);
    countdownEl.hidden = true;
    P.counting = false;
    P.playing = false;
    updatePlayButton();
    releaseWakeLock();
    showControls();
  }

  const toggle = () => (P.playing || P.counting ? pause() : play());

  function restart() { pause(); P.pos = 0; }

  function updatePlayButton() {
    pPlay.textContent = P.playing || P.counting ? '❚❚ Pause' : '▶ Play';
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !P.wakeLock) {
        P.wakeLock = await navigator.wakeLock.request('screen');
        P.wakeLock.addEventListener('release', () => { P.wakeLock = null; });
      }
    } catch { /* not supported or not allowed */ }
  }

  function releaseWakeLock() {
    if (P.wakeLock) { P.wakeLock.release().catch(() => {}); P.wakeLock = null; }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && P.open && (P.playing || P.counting)) requestWakeLock();
  });

  // Auto-hide the control bar while scrolling.
  function showControls() {
    prompter.classList.remove('idle');
    scheduleHide();
  }

  function scheduleHide() {
    clearTimeout(P.hideTimer);
    if (!(P.playing || P.counting)) return;
    P.hideTimer = setTimeout(() => {
      if ((P.playing || P.counting) && !pControls.matches(':hover') && pHelp.hidden) prompter.classList.add('idle');
    }, 2500);
  }

  prompter.addEventListener('mousemove', showControls);

  /* ----- Settings shelf: row 1 always visible, the rest swipes / taps away ----- */
  const shelfBody = $('#shelfBody');
  const shelfInner = shelfBody.querySelector('.shelf-inner');
  const shelfHandle = $('#shelfHandle');
  const INTERACTIVE = 'input, select, textarea, a, label, button:not(#shelfHandle)';
  let shelfDrag = null;
  let shelfJustDragged = false;

  function setShelf(open, animate = true) {
    const full = shelfInner.offsetHeight;
    shelfHandle.setAttribute('aria-expanded', String(open));
    shelfBody.toggleAttribute('inert', !open); // collapsed controls can't be tabbed into
    if (!animate || (open && Math.abs(shelfBody.offsetHeight - full) < 1)) {
      shelfBody.style.transition = 'none';
      shelfBody.style.height = open ? 'auto' : '0px';
      void shelfBody.offsetHeight;
      shelfBody.style.transition = '';
    } else {
      // Animate from the current pixel height to the target, then let "open" go back to auto.
      shelfBody.style.height = shelfBody.offsetHeight + 'px';
      void shelfBody.offsetHeight;
      shelfBody.style.height = (open ? full : 0) + 'px';
    }
    if (settings.shelfOpen !== open) { settings.shelfOpen = open; persistSettingsSoon(); }
  }

  shelfBody.addEventListener('transitionend', (e) => {
    if (e.target === shelfBody && settings.shelfOpen) shelfBody.style.height = 'auto';
  });

  const toggleShelf = () => setShelf(!settings.shelfOpen);

  shelfHandle.addEventListener('click', () => {
    if (shelfJustDragged) return; // a swipe already handled this gesture
    toggleShelf();
    shelfHandle.blur();
  });

  pControls.addEventListener('pointerdown', (e) => {
    shelfJustDragged = false;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest(INTERACTIVE)) return; // sliders, buttons, checkboxes keep working
    shelfDrag = {
      id: e.pointerId,
      y: e.clientY,
      startH: shelfBody.offsetHeight,
      full: shelfInner.offsetHeight,
      moved: false,
    };
  });

  // Listen on window so a mouse drag keeps working after the pointer leaves the bar.
  window.addEventListener('pointermove', (e) => {
    if (!shelfDrag || e.pointerId !== shelfDrag.id) return;
    const dy = e.clientY - shelfDrag.y;
    if (!shelfDrag.moved) {
      if (Math.abs(dy) < 6) return;
      shelfDrag.moved = true;
      shelfBody.style.transition = 'none';
    }
    shelfBody.style.height = clamp(shelfDrag.startH - dy, 0, shelfDrag.full) + 'px';
  });

  const endShelfDrag = (e) => {
    if (!shelfDrag || e.pointerId !== shelfDrag.id) return;
    const d = shelfDrag;
    shelfDrag = null;
    if (!d.moved) return;
    shelfJustDragged = true;
    shelfBody.style.transition = '';
    const dy = e.clientY - d.y;
    // A clear flick decides; otherwise snap to whichever is closer.
    const open = dy > 30 ? false : dy < -30 ? true : shelfBody.offsetHeight > d.full / 2;
    setShelf(open);
    showControls();
  };
  window.addEventListener('pointerup', endShelfDrag);
  window.addEventListener('pointercancel', endShelfDrag);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (prompter.requestFullscreen) prompter.requestFullscreen().catch(() => toast('Fullscreen is not available here.'));
    else toast('Fullscreen is not supported in this browser.');
  }

  document.addEventListener('fullscreenchange', () => {
    $('#pFull').textContent = document.fullscreenElement ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
    if (P.open) requestAnimationFrame(layout);
  });

  window.addEventListener('resize', () => { if (P.open) layout(); });

  // Manual scrolling: wheel and drag. Direction follows what the talent sees when flipped.
  const vDir = () => (settings.mirrorV ? -1 : 1);

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? P.lineH : e.deltaMode === 2 ? stage.clientHeight : 1;
    setPos(P.pos + e.deltaY * unit * vDir());
    showControls();
  }, { passive: false });

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    P.drag = { y: e.clientY, pos: P.pos, moved: false, id: e.pointerId };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!P.drag || e.pointerId !== P.drag.id) return;
    const dy = e.clientY - P.drag.y;
    if (Math.abs(dy) > 6) P.drag.moved = true;
    if (P.drag.moved) setPos(P.drag.pos - dy * vDir());
  });
  const endDrag = (e) => {
    if (!P.drag || e.pointerId !== P.drag.id) return;
    const wasTap = !P.drag.moved && e.type === 'pointerup';
    P.drag = null;
    if (wasTap) toggle();
    showControls();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  /* ----- Controls: slider + number pairs and toggles ----- */
  const PAIRS = [
    ['speed', '#speedRange', '#speedNum'],
    ['fontSize', '#sizeRange', '#sizeNum'],
    ['margin', '#marginRange', '#marginNum'],
    ['lineHeight', '#lhRange', '#lhNum'],
    ['guidePos', '#guideRange', '#guideNum'],
    ['dim', '#dimRange', '#dimNum'],
  ].map(([key, r, n]) => ({ key, range: $(r), num: $(n) }));

  const TOGGLES = [
    ['mirrorH', '#optMirrorH'],
    ['mirrorV', '#optMirrorV'],
    ['showGuide', '#optGuide'],
    ['countdown', '#optCountdown'],
    ['highlightBold', '#optHighlight'],
    ['uppercase', '#optUpper'],
  ].map(([key, sel]) => ({ key, el: $(sel) }));

  function setSetting(key, value, sourceEl) {
    if (RANGES[key]) {
      const r = RANGES[key];
      value = clamp(roundStep(value, r.step), r.min, r.max);
    }
    const changed = settings[key] !== value;
    settings[key] = value;
    syncControls(sourceEl);
    if (!changed) return;
    persistSettingsSoon();
    if (P.open && key !== 'speed' && key !== 'countdown') applySettings();
  }

  function syncControls(skipEl) {
    for (const { key, range, num } of PAIRS) {
      if (range !== skipEl) range.value = settings[key];
      if (num !== skipEl) num.value = settings[key];
    }
    for (const { key, el } of TOGGLES) el.checked = !!settings[key];
  }

  for (const { key, range, num } of PAIRS) {
    const { min, max, step } = RANGES[key];
    for (const el of [range, num]) { el.min = min; el.max = max; el.step = step; }
    range.addEventListener('input', () => setSetting(key, parseFloat(range.value), range));
    range.addEventListener('change', () => range.blur()); // return keyboard shortcuts to the prompter
    num.addEventListener('input', () => {
      const v = parseFloat(num.value);
      if (!Number.isNaN(v)) setSetting(key, v, num);
    });
    num.addEventListener('change', () => syncControls()); // normalise display after typing
    num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); });
  }

  for (const { key, el } of TOGGLES) {
    el.addEventListener('change', () => { setSetting(key, el.checked); el.blur(); });
  }

  const bump = (key, delta) => setSetting(key, settings[key] + delta);

  pPlay.addEventListener('click', () => { toggle(); pPlay.blur(); });
  $('#pRestart').addEventListener('click', (e) => { restart(); e.currentTarget.blur(); });
  $('#pFull').addEventListener('click', (e) => { toggleFullscreen(); e.currentTarget.blur(); });
  $('#pExit').addEventListener('click', closePrompter);
  $('#pHelpBtn').addEventListener('click', (e) => { pHelp.hidden = false; pause(); e.currentTarget.blur(); });
  $('#pHelpClose').addEventListener('click', () => { pHelp.hidden = true; });
  pHelp.addEventListener('click', (e) => { if (e.target === pHelp) pHelp.hidden = true; });

  document.addEventListener('keydown', (e) => {
    if (!P.open) return;
    const t = e.target;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!pHelp.hidden) pHelp.hidden = true;
      else closePrompter();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const isTyping = t instanceof HTMLInputElement && (t.type === 'number' || t.type === 'text');
    if (isTyping) return;
    const isRange = t instanceof HTMLInputElement && t.type === 'range';

    let handled = true;
    switch (e.key) {
      case ' ': case 'k': case 'K': toggle(); break;
      case 'ArrowUp': if (isRange) { handled = false; break; } bump('speed', e.shiftKey ? 5 : 1); break;
      case 'ArrowDown': if (isRange) { handled = false; break; } bump('speed', e.shiftKey ? -5 : -1); break;
      case 'ArrowRight': if (isRange) { handled = false; break; } setPos(P.pos + P.lineH); break;
      case 'ArrowLeft': if (isRange) { handled = false; break; } setPos(P.pos - P.lineH); break;
      case 'PageDown': setPos(P.pos + stage.clientHeight * 0.5); break;
      case 'PageUp': setPos(P.pos - stage.clientHeight * 0.5); break;
      case 'Home': case 'r': case 'R': restart(); break;
      case 'End': setPos(P.max); break;
      case '+': case '=': bump('fontSize', 2); break;
      case '-': case '_': bump('fontSize', -2); break;
      case ']': bump('margin', 1); break;
      case '[': bump('margin', -1); break;
      case 'h': case 'H': setSetting('mirrorH', !settings.mirrorH); break;
      case 'v': case 'V': setSetting('mirrorV', !settings.mirrorV); break;
      case 'g': case 'G': setSetting('showGuide', !settings.showGuide); break;
      case 'f': case 'F': toggleFullscreen(); break;
      case 's': case 'S': toggleShelf(); break;
      case '?': pHelp.hidden = !pHelp.hidden; if (!pHelp.hidden) pause(); break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); showControls(); }
  });

  /* ================= Boot ================= */
  if (firstRun && scripts.length === 0) {
    createScript('Welcome to zTelePrompter', [
      'Welcome to <b>zTelePrompter</b>!',
      '',
      'Paste or type your script in the editor. Select any words and press <b>Ctrl+B</b> to make them bold — handy for <b>emphasis</b> and cues.',
      '',
      'Press <b>Start prompter</b> to go to display mode. There you can change the <b>speed</b>, <b>font size</b>, <b>margins</b> and <b>line spacing</b>, and <b>mirror</b> the text for teleprompter glass.',
      '',
      'Press Space to play or pause, and the arrow keys to change speed. Press ? in display mode for all shortcuts.',
      '',
      'Your scripts are saved automatically in this browser.',
    ].join('<br>'), false);
    currentId = scripts[0].id;
  }

  syncControls();
  if (current()) openScript(currentId);
  else {
    const latest = [...scripts].sort((a, b) => b.updated - a.updated)[0];
    if (latest) openScript(latest.id);
    else { showEditor(false); renderList(); }
  }
})();
