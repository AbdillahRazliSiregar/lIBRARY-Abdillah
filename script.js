/* ============================================================
   vintec.pkl — script.js (VERSI GOOGLE SHEETS)
   Database belajar pribadi:
   Google Sheets (via Apps Script) + cache localStorage
   + ekspor/impor JSON
   Cek: baris terakhir file ini harus  })(); 
   ============================================================ */
(function () {
  'use strict';

  /* ---------- konstanta ---------- */
  var LS_KEY     = 'vintec.library.v1';
  var DIRTY_KEY  = 'vintec.library.dirty';
  var SYNCED_KEY = 'vintec.library.synced';
  var SHEET_API  = 'https://script.google.com/macros/s/AKfycbyYE3Jl53ti7tGzXv_IdkLogpcZNXKhp-1_fXxDV5TJFhlMpuaefWtNKIhhOku5X4WFlw/exec';
  var CLOUD_DEBOUNCE = 800;

  var KATEGORI = ['Koleksi', 'Project', 'English'];
  var TIPE     = ['Materi', 'Notebook', 'Gambar', 'File', 'Project'];
  var WARNA = {
    pink: 'var(--pink)',
    violet: 'var(--violet)',
    cyan: 'var(--cyan)',
    green: 'var(--green)',
    gold: 'var(--gold)'
  };
  var XP = { buka: 10, tamat: 40, harian: 15, perLevel: 100 };
  var TABS = ['Semua'].concat(KATEGORI);

  var PAGE = document.body ? (document.body.getAttribute('data-page') || 'home') : 'home';

  var state      = null;       // { items, xp, lastActive }
  var filterKat  = 'Semua';
  var searchTerm = '';
  var editingId  = null;
  var nextId     = null;
  var toastTimer = null;

  /* ---------- state sinkronisasi ---------- */
  var cloudReady  = false;     // true setelah berhasil load dari Sheets
  var cloudBusy   = false;
  var cloudTimer  = null;
  var cloudRetry  = null;
  var cloudSeq    = 0;
  var syncState   = 'loading';

  /* ---------- helper ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function dateLabel(d) {
    d = d || new Date();
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function dateKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isDone(it) { return it.selesai >= it.total; }

  function pctOf(it) {
    if (!it || !it.total) return 0;
    return Math.max(0, Math.min(100, Math.round((it.selesai / it.total) * 100)));
  }

  function hasWarna(w) { return Object.prototype.hasOwnProperty.call(WARNA, w); }

  function cleanLink(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (/^(https?:)?\/\//i.test(s)) return s.replace(/^\/\//, 'https://');
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;       // mailto:, dll
    if (/^[./]/.test(s)) return s;                       // path relatif lokal
    if (/^www\./i.test(s)) return 'https://' + s;
    if (/^[\w-]+(\.[\w-]+)*\.(com|net|org|id|io|dev|app|edu|gov|me|co|tv|ly|be|gg|xyz|info|site|online|blog|sch|ac)([\/:?#].*)?$/i.test(s)) {
      return 'https://' + s;
    }
    return s;
  }

  /* ---------- localStorage kecil-kecilan untuk flag sync ---------- */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) { /* ignore */ }
  }
  function isDirty()   { return lsGet(DIRTY_KEY) === '1'; }
  function setDirty(v) { lsSet(DIRTY_KEY, v ? '1' : null); }
  function hasSynced() { return lsGet(SYNCED_KEY) === '1'; }
  function markSynced(){ lsSet(SYNCED_KEY, '1'); }

  /* ---------- data contoh ---------- */
  var SEED = [
    { emoji: '📘', judul: 'Fundamental kalkulus',              kategori: 'Koleksi', tipe: 'Materi',   selesai: 0, total: 239, warna: 'pink'   },
    { emoji: '🧮', judul: 'Aljabar linear',                    kategori: 'Koleksi', tipe: 'Materi',   selesai: 0, total: 64,  warna: 'violet' },
    { emoji: '📐', judul: 'Statistika dasar',                  kategori: 'Koleksi', tipe: 'Materi',   selesai: 0, total: 48,  warna: 'cyan'   },
    { emoji: '🐍', judul: 'Python dasar',                      kategori: 'Koleksi', tipe: 'Notebook', selesai: 0, total: 32,  warna: 'green'  },
    { emoji: '🗄️', judul: 'Basis data relasional',             kategori: 'Koleksi', tipe: 'Materi',   selesai: 0, total: 40,  warna: 'gold'   },
    { emoji: '🌐', judul: 'Jaringan komputer',                 kategori: 'Koleksi', tipe: 'Materi',   selesai: 0, total: 36,  warna: 'cyan'   },
    { emoji: '🤖', judul: 'Klasifikasi citra CNN',             kategori: 'Project', tipe: 'Project',  selesai: 0, total: 12,  warna: 'violet' },
    { emoji: '🕹️', judul: 'MountainCar dengan Q-Learning',     kategori: 'Project', tipe: 'Project',  selesai: 0, total: 18,  warna: 'pink'   },
    { emoji: '🧠', judul: 'Fuzzy logic analisis emosi berita', kategori: 'Project', tipe: 'Project',  selesai: 0, total: 14,  warna: 'gold'   },
    { emoji: '🗣️', judul: 'Daily conversation',                kategori: 'English', tipe: 'Materi',   selesai: 0, total: 24,  warna: 'green'  },
    { emoji: '📖', judul: 'Reading comprehension',             kategori: 'English', tipe: 'Materi',   selesai: 0, total: 20,  warna: 'cyan'   },
    { emoji: '✍️', judul: 'Writing task 1',                     kategori: 'English', tipe: 'Notebook', selesai: 0, total: 16,  warna: 'pink'   },
    { emoji: '🎧', judul: 'Listening practice',                kategori: 'English', tipe: 'File',     selesai: 0, total: 30,  warna: 'violet' }
  ];

  function seedItems() {
    return SEED.map(function (s) {
      var it = normalizeItem(s);
      it.id = uid();
      return it;
    });
  }

  function freshState() {
    return { items: seedItems(), xp: 0, lastActive: '' };
  }

  /* ---------- normalisasi data ---------- */
  function normalizeItem(raw) {
    raw = raw || {};

    var total = Math.max(1, parseInt(raw.total, 10) || 1);
    var selesai = Math.max(0, parseInt(raw.selesai, 10) || 0);
    if (selesai > total) selesai = total;

    return {
      id: String(raw.id || uid()),
      judul: String(raw.judul || 'Tanpa judul').slice(0, 80),
      kategori: KATEGORI.indexOf(raw.kategori) >= 0 ? raw.kategori : 'Koleksi',
      tipe: TIPE.indexOf(raw.tipe) >= 0 ? raw.tipe : 'Materi',
      selesai: selesai,
      total: total,
      emoji: String(raw.emoji || '📘').slice(0, 4),
      warna: hasWarna(raw.warna) ? raw.warna : 'pink',
      link: cleanLink(raw.link),
      kunci: !!raw.kunci,
      dibuka: !!raw.dibuka,
      rewarded: raw.rewarded != null ? !!raw.rewarded : (selesai >= total)
    };
  }

  function normalizeState(raw) {
    raw = raw || {};
    var items = Array.isArray(raw.items) ? raw.items.map(normalizeItem) : seedItems();
    return {
      items: items,
      xp: Math.max(0, parseInt(raw.xp, 10) || 0),
      lastActive: typeof raw.lastActive === 'string' ? raw.lastActive : ''
    };
  }

  /* ---------- localStorage ---------- */
  function loadState() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return freshState();
      return normalizeState(JSON.parse(raw));
    } catch (err) {
      console.warn('[vintec] Gagal memuat data, pakai data contoh.', err);
      return freshState();
    }
  }

  function save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('[vintec] Gagal menyimpan data.', err);
    }
    scheduleCloudSave();
  }

  /* ---------- badge status sinkron ---------- */
  function ensureSyncBadge() {
    if ($('#syncBadge')) return;

    if (!$('#syncBadgeStyle')) {
      var st = document.createElement('style');
      st.id = 'syncBadgeStyle';
      st.textContent =
        '#syncBadge{position:fixed;left:14px;bottom:14px;z-index:70;' +
        'font:11px/1 var(--mono,ui-monospace,SFMono-Regular,monospace);letter-spacing:.04em;' +
        'padding:7px 11px;border-radius:999px;border:1px solid var(--line,#2a2850);' +
        'background:rgba(7,5,26,.9);color:var(--muted,#9a98c4);backdrop-filter:blur(6px);' +
        'pointer-events:none;opacity:.95;transition:color .2s}';
      document.head.appendChild(st);
    }

    var b = document.createElement('div');
    b.id = 'syncBadge';
    b.textContent = '☁ memuat sheet…';
    document.body.appendChild(b);
  }

  function setSync(mode) {
    syncState = mode;
    var b = $('#syncBadge');
    if (!b) return;

    var map = {
      loading: '☁ memuat sheet…',
      saving:  '☁ menyimpan…',
      saved:   '☁ tersimpan di Sheets',
      offline: '⚠ offline · data lokal',
      error:   '⚠ gagal simpan · data lokal'
    };
    b.textContent = map[mode] || mode;
    b.style.color =
      (mode === 'offline' || mode === 'error')
        ? 'var(--gold, #ffd166)'
        : 'var(--muted, #9a98c4)';
  }

  /* ---------- sinkron Google Sheets ---------- */
  function cloudPayload() {
    return JSON.stringify({
      action: 'save',
      items: state.items,
      state: { xp: state.xp, lastActive: state.lastActive }
    });
  }

  function cloudJSONP() {
    return new Promise(function (resolve, reject) {
      var cb = '__vintecCb' + Date.now() + Math.floor(Math.random() * 1e4);
      var s = document.createElement('script');
      var done = false;

      var timer = setTimeout(function () {
        finish();
        reject(new Error('timeout'));
      }, 12000);

      function finish() {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
      }

      window[cb] = function (data) { finish(); resolve(data); };
      s.onerror = function () { finish(); reject(new Error('jsonp error')); };
      s.src = SHEET_API + '?callback=' + encodeURIComponent(cb) + '&t=' + Date.now();
      document.head.appendChild(s);
    });
  }

  function cloudLoad() {
    var ctrl = null, timer = null;
    var opts = { cache: 'no-store' };

    try {
      if (window.AbortController) {
        ctrl = new AbortController();
        opts.signal = ctrl.signal;
        timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, 12000);
      }
    } catch (e) { /* ignore */ }

    function clearTimer() {
      if (timer) { clearTimeout(timer); timer = null; }
    }

    return fetch(SHEET_API + '?t=' + Date.now(), opts)
      .then(function (r) {
        clearTimer();
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function () {
        clearTimer();
        return cloudJSONP();
      });
  }

  function mergeCloud(res) {
    var incoming = (res && Array.isArray(res.items)) ? res.items.map(normalizeItem) : [];
    var cs = (res && res.state) || {};

    var merged = {
      items: incoming,
      xp: Math.max(0, parseInt(cs.xp, 10) || 0),
      lastActive: typeof cs.lastActive === 'string' ? cs.lastActive : ''
    };

    /* Sheet masih kosong → pakai data lokal / seed */
    if (!merged.items.length) {
      if (state && state.items && state.items.length) return state;
      return freshState();
    }

    var localItems = (state && Array.isArray(state.items)) ? state.items : [];
    var localMap = {};
    localItems.forEach(function (it) {
      localMap[String(it.judul || '').trim().toLowerCase()] = it;
    });

    var cloudTitles = {};
    merged.items.forEach(function (it) {
      var key = String(it.judul || '').trim().toLowerCase();
      cloudTitles[key] = true;

      var old = localMap[key];
      if (old) {
        it.selesai = Math.min(it.total, Math.max(it.selesai, old.selesai));
        it.dibuka = it.dibuka || !!old.dibuka;
        it.kunci = it.kunci || !!old.kunci;
        it.rewarded = it.rewarded || !!old.rewarded;
        if (it.selesai >= it.total) it.rewarded = true;
      }
    });

    /* Item lokal yang belum pernah kekirim ke Sheets jangan hilang */
    if (isDirty() || !hasSynced()) {
      localItems.forEach(function (it) {
        var key = String(it.judul || '').trim().toLowerCase();
        if (cloudTitles[key]) return;
        cloudTitles[key] = true;
        merged.items.push(normalizeItem(it));
      });
    }

    merged.xp = Math.max(merged.xp, state && state.xp ? state.xp : 0);
    if (state && state.lastActive && state.lastActive > merged.lastActive) {
      merged.lastActive = state.lastActive;
    }

    return normalizeState(merged);
  }

  function scheduleCloudSave() {
    if (!cloudReady) return;
    setDirty(true);
    setSync('saving');
    cloudSeq++;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(cloudSaveNow, CLOUD_DEBOUNCE);
  }

  function cloudSaveNow() {
    clearTimeout(cloudTimer);
    cloudTimer = null;
    if (!cloudReady) return;

    var seq = cloudSeq;

    fetch(SHEET_API, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: cloudPayload()
    }).then(function () {
      if (seq !== cloudSeq) return;
      setDirty(false);
      markSynced();
      setSync('saved');
    }).catch(function () {
      if (seq !== cloudSeq) return;
      var was = syncState;
      setSync('error');
      if (was !== 'error') toast('⚠ Gagal simpan ke Sheets — data aman di browser');
    });
  }

  function flushCloud() {
    if (!cloudReady || !cloudTimer) return;
    clearTimeout(cloudTimer);
    cloudTimer = null;
    try {
      var blob = new Blob([cloudPayload()], { type: 'text/plain;charset=utf-8' });
      if (navigator.sendBeacon) navigator.sendBeacon(SHEET_API, blob);
      else cloudSaveNow();
    } catch (err) { /* biarkan tetap dirty */ }
  }

  function loadFromCloud() {
    if (cloudBusy) return Promise.resolve(false);
    cloudBusy = true;
    setSync('loading');

    return cloudLoad().then(function (res) {
      cloudBusy = false;
      if (!res || res.ok === false) throw new Error('Respon tidak valid');

      state = mergeCloud(res);
      cloudReady = true;

      if (cloudRetry) { clearInterval(cloudRetry); cloudRetry = null; }

      checkDaily();   // aman: kalau sudah aktif hari ini, tidak nambah lagi
      save();         // lokal + kirim balik hasil merge ke Sheets
      renderAll();
      return true;
    }).catch(function (err) {
      cloudBusy = false;
      console.warn('[vintec] Gagal memuat dari Google Sheets:', err);
      cloudReady = false;
      setSync('offline');
      if (!cloudRetry) {
        cloudRetry = setInterval(function () {
          if (!cloudReady) loadFromCloud();
        }, 30000);
      }
      return false;
    });
  }

  /* ---------- toast ---------- */
  function toast(msg) {
    var el = $('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2000);
  }

  /* ---------- XP & level ---------- */
  function levelInfo() {
    var per = XP.perLevel;
    return {
      level: Math.floor(state.xp / per) + 1,
      inLevel: state.xp % per,
      per: per,
      pct: Math.round(((state.xp % per) / per) * 100)
    };
  }

  function renderHud() {
    var li = levelInfo();

    var lv = $('#levelLabel');
    if (lv) lv.textContent = 'LV ' + pad2(li.level);

    var fill = $('#xpFill');
    if (fill) fill.style.width = li.pct + '%';

    var num = $('#xpNum');
    if (num) num.textContent = state.xp + ' XP';
  }

  function addXP(n, why) {
    if (!n) return;
    state.xp += n;
    save();
    renderHud();
    toast('+' + n + ' XP · ' + why);
  }

  function checkDaily() {
    var today = dateKey();
    if (state.lastActive !== today) {
      state.lastActive = today;
      save();
      addXP(XP.harian, 'aktif hari ini');
    }
  }

  /* ---------- aksi item ---------- */
  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function openLink(it) {
    if (!it) return;
    if (!it.link) {
      toast('Belum ada link materi — isi lewat Mode Edit ✎ atau kolom link di Sheets');
      return;
    }
    window.open(it.link, '_blank', 'noopener');
  }

  function openItem(it) {
    if (!it) return;

    var first = !it.dibuka;
    if (first) {
      it.dibuka = true;
      save();
      addXP(XP.buka, 'buka file');
    }

    if (it.link) {
      openLink(it);
    } else if (!first) {
      toast('📂 ' + it.judul);
    }

    renderAll();
  }

  function advanceItem(it, n) {
    if (!it) return;

    if (it.selesai >= it.total) {
      toast('✓ ' + it.judul + ' sudah tamat');
      return;
    }

    it.selesai = Math.min(it.total, it.selesai + (n || 1));

    var justDone = it.selesai >= it.total && !it.rewarded;
    if (justDone) it.rewarded = true;

    save();
    renderAll();

    if (justDone) addXP(XP.tamat, 'tamatin file');
  }

  /* ---------- mode edit ---------- */
  function setEdit(on) {
    on = !!on;
    document.body.classList.toggle('editing', on);

    var btn = $('#editToggle');
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.textContent = on ? '✓ Mode Edit' : '✎ Mode Edit';
    }

    renderGrid();
  }

  /* ---------- render: tab ---------- */
  function countBy(k) {
    if (k === 'Semua') return state.items.length;
    return state.items.filter(function (it) { return it.kategori === k; }).length;
  }

  function renderTabs() {
    var tabsEl = $('#tabs');
    if (!tabsEl) return;

    tabsEl.innerHTML = TABS.map(function (k) {
      return '<button class="tab' + (k === filterKat ? ' is-active' : '') + '"' +
        ' type="button" role="tab" data-tab="' + esc(k) + '"' +
        ' aria-selected="' + (k === filterKat ? 'true' : 'false') + '">' +
        esc(k) + ' <span class="count">(' + countBy(k) + ')</span></button>';
    }).join('');
  }

  /* ---------- render: daftar item ---------- */
  function visibleItems() {
    var q = searchTerm.trim().toLowerCase();

    return state.items.filter(function (it) {
      if (filterKat !== 'Semua' && it.kategori !== filterKat) return false;
      if (!q) return true;
      return (it.judul + ' ' + it.tipe + ' ' + it.kategori).toLowerCase().indexOf(q) >= 0;
    });
  }

  function cardHTML(it) {
    var done = isDone(it);
    var c = WARNA[it.warna] || 'var(--pink)';
    var pct = pctOf(it);

    return '' +
      '<article class="card' + (it.kunci ? ' locked' : '') + '" data-id="' + esc(it.id) + '" style="--c:' + c + '">' +
        '<div class="card-top">' +
          '<span class="card-emoji" aria-hidden="true">' + esc(it.emoji) + '</span>' +
          '<span class="card-tag">' + esc(it.tipe) + '</span>' +
        '</div>' +
        '<h3 class="card-title">' + esc(it.judul) + '</h3>' +
        '<p class="card-meta">' + esc(it.kategori) + (it.dibuka ? ' · dibuka' : '') + (it.kunci ? ' · 🔒' : '') + '</p>' +
        '<div class="card-prog"><span>' + it.selesai + '/' + it.total + ' sesi</span><span>' + pct + '%</span></div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
        '<span class="card-status' + (done ? ' done' : '') + '">' + (done ? '✓ Selesai' : 'Belum') + '</span>' +
        '<div class="card-actions">' +
          '<button class="btn btn-pink sm" type="button" data-act="materi" data-materi="' + it.id + '">Buka Materi →</button>' +

          (it.link ? '<button class="btn btn-ghost sm" type="button" data-act="link" aria-label="Buka materi" title="Buka materi">↗</button>' : '') +
          (done ? '' : '<button class="btn btn-ghost sm" type="button" data-act="next">+1 sesi</button>') +
          '<button class="btn btn-ghost sm edit-only" type="button" data-act="edit" aria-label="Edit">✎</button>' +
          '<button class="btn btn-ghost sm edit-only" type="button" data-act="del" aria-label="Hapus">🗑</button>' +
        '</div>' +
      '</article>';
  }

  function renderGrid() {
    var grid = $('#grid');
    if (!grid) return;

    var items = visibleItems();
    var empty = $('#empty');

    if (!items.length) {
      grid.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;

    if (PAGE === 'collection' && filterKat === 'Semua') {
      var out = '';
      KATEGORI.forEach(function (k) {
        var group = items.filter(function (it) { return it.kategori === k; });
        if (!group.length) return;

        var sesDone = 0, sesAll = 0;
        group.forEach(function (it) { sesDone += it.selesai; sesAll += it.total; });

        out += '<h2 style="grid-column:1/-1;margin:.5rem 0 .15rem;font-size:.78rem;letter-spacing:.06em;color:#fff">' +
                 esc(k) +
                 ' <span style="color:var(--muted);font-family:var(--mono);font-size:.68rem">· ' +
                 sesDone + '/' + sesAll + ' sesi</span>' +
               '</h2>';
        out += group.map(cardHTML).join('');
      });
      grid.innerHTML = out;
    } else {
      grid.innerHTML = items.map(cardHTML).join('');
    }
  }

  /* ---------- render: hero (beranda) ---------- */
  function pickNext() {
    var pending = state.items.filter(function (it) { return !isDone(it); });
    var opened = pending.filter(function (it) { return it.dibuka; });
    return opened[0] || pending[0] || null;
  }

  function renderHero() {
    if (PAGE !== 'home') return;

    var titleEl = $('#nextTitle');
    if (!titleEl) return;

    var next = pickNext();
    nextId = next ? next.id : null;

    var metaEl = $('#nextMeta');
    var btnEl = $('#nextBtn');

    if (next) {
      titleEl.textContent = next.judul;
      if (metaEl) {
        metaEl.textContent = next.tipe + ' · tamatin dapet +' + XP.tamat +
          ' XP · ' + next.selesai + '/' + next.total + ' sesi';
      }
      if (btnEl) {
        btnEl.removeAttribute('aria-disabled');
        btnEl.style.opacity = '';
        if ('disabled' in btnEl) btnEl.disabled = false;
      }
    } else {
      titleEl.textContent = 'Semua item sudah tamat 🎉';
      if (metaEl) metaEl.textContent = 'Tambah item baru buat lanjut belajar';
      if (btnEl) {
        btnEl.setAttribute('aria-disabled', 'true');
        btnEl.style.opacity = '.55';
        if ('disabled' in btnEl) btnEl.disabled = true;
      }
    }
  }

  function renderStepper() {
    var ol = $('#stepper');
    if (!ol) return;

    var opened = state.items.some(function (it) { return it.dibuka; });
    var finished = state.items.some(function (it) { return isDone(it); });
    var leveled = state.xp >= XP.perLevel;

    var steps = [
      { label: 'Buka file', done: opened },
      { label: 'Tamatin file', done: finished },
      { label: 'Naik level', done: leveled }
    ];

    var activeSet = false;
    ol.innerHTML = steps.map(function (s) {
      var cls = s.done ? 'is-done' : (!activeSet ? 'is-active' : '');
      if (!s.done && !activeSet) activeSet = true;
      return '<li class="' + cls + '">' + (s.done ? '✓ ' : '') + esc(s.label) + '</li>';
    }).join('');
  }

  function renderStats() {
    var a = $('#statItems');
    var b = $('#statDone');
    var c = $('#statSesi');

    var done = 0, sesDone = 0, sesAll = 0;
    state.items.forEach(function (it) {
      if (isDone(it)) done++;
      sesDone += it.selesai;
      sesAll += it.total;
    });

    if (a) a.textContent = String(state.items.length);
    if (b) b.textContent = String(done);
    if (c) c.textContent = sesDone + '/' + sesAll;
  }

  /* ---------- render: halaman koleksi ---------- */
  function renderCollectionHero() {
    if (PAGE !== 'collection') return;

    var items = visibleItems();
    var sesDone = 0, sesAll = 0;
    items.forEach(function (it) { sesDone += it.selesai; sesAll += it.total; });

    var t = $('#colTitle');
    if (t) t.textContent = filterKat === 'Semua' ? 'Semua Koleksi' : filterKat;

    var m = $('#colMeta');
    if (m) m.textContent = items.length + ' item · ' + sesDone + '/' + sesAll + ' sesi';

    var c1 = $('#crumbKategori');
    if (c1) c1.textContent = 'Koleksi';

    var c2 = $('#crumbKategori2');
    if (c2) c2.textContent = filterKat === 'Semua' ? 'Semua' : filterKat;

    var lib = $('#libTitle');
    if (lib) lib.textContent = 'C:\\Vintec\\Library\\' + (filterKat === 'Semua' ? 'Koleksi' : filterKat);

    document.title = (filterKat === 'Semua' ? 'Koleksi' : filterKat) + ' · vintec.pkl';
  }

  function renderAll() {
    renderHud();
    renderTabs();
    renderHero();
    renderStepper();
    renderStats();
    renderCollectionHero();
    renderGrid();
  }

  /* ---------- modal ---------- */
  function openModal(item) {
    var modalEl = $('#modal');
    if (!modalEl) return;

    editingId = item ? item.id : null;

    var titleEl = $('#modalTitle');
    if (titleEl) titleEl.textContent = item ? 'Edit Item' : 'Tambah Item';

    $('#fJudul').value    = item ? item.judul : '';
    $('#fKategori').value = item ? item.kategori : (filterKat !== 'Semua' ? filterKat : 'Koleksi');
    $('#fTipe').value     = item ? item.tipe : 'Materi';
    $('#fSelesai').value  = item ? item.selesai : 0;
    $('#fTotal').value    = item ? item.total : 10;
    $('#fEmoji').value    = item ? item.emoji : '📘';
    $('#fWarna').value    = item ? item.warna : 'pink';
    $('#fLink').value     = item ? item.link : '';
    $('#fKunci').checked  = item ? !!item.kunci : false;

    var del = $('#deleteBtn');
    if (del) del.hidden = !item;

    modalEl.hidden = false;
    document.body.classList.add('modal-open');

    setTimeout(function () {
      var j = $('#fJudul');
      if (j) j.focus();
    }, 40);
  }

  function closeModal() {
    var modalEl = $('#modal');
    if (!modalEl) return;
    modalEl.hidden = true;
    document.body.classList.remove('modal-open');
    editingId = null;
  }

  function onSubmit(e) {
    e.preventDefault();

    var judulEl = $('#fJudul');
    var judul = judulEl ? judulEl.value.trim() : '';
    if (!judul) {
      toast('Judul wajib diisi');
      if (judulEl) judulEl.focus();
      return;
    }

    var total = parseInt($('#fTotal').value, 10);
    if (!total || total < 1) total = 1;

    var selesai = parseInt($('#fSelesai').value, 10);
    if (!selesai || selesai < 0) selesai = 0;
    if (selesai > total) selesai = total;

    var data = {
      judul: judul,
      kategori: $('#fKategori').value,
      tipe: $('#fTipe').value,
      selesai: selesai,
      total: total,
      emoji: ($('#fEmoji').value || '').trim() || '📘',
      warna: $('#fWarna').value,
      link: ($('#fLink').value || '').trim(),
      kunci: $('#fKunci').checked
    };

    /* --- edit item lama --- */
    if (editingId) {
      var it = findItem(editingId);
      if (!it) { closeModal(); return; }

      var wasDone = isDone(it);

      it.judul    = data.judul;
      it.kategori = KATEGORI.indexOf(data.kategori) >= 0 ? data.kategori : 'Koleksi';
      it.tipe     = TIPE.indexOf(data.tipe) >= 0 ? data.tipe : 'Materi';
      it.total    = data.total;
      it.selesai  = data.selesai;
      it.emoji    = data.emoji.slice(0, 4);
      it.warna    = hasWarna(data.warna) ? data.warna : 'pink';
      it.link     = cleanLink(data.link);
      it.kunci    = data.kunci;

      var awardNow = false;
      if (!wasDone && isDone(it) && !it.rewarded) {
        it.rewarded = true;
        awardNow = true;
      }

      save();
      closeModal();
      renderAll();

      if (awardNow) addXP(XP.tamat, 'tamatin file');
      else toast('Item diperbarui ✓');
      return;
    }

    /* --- tambah item baru --- */
    var baru = normalizeItem(data);
    baru.id = uid();
    if (isDone(baru)) baru.rewarded = true;

    state.items.push(baru);
    save();
    closeModal();
    renderAll();
    toast('Item ditambahkan: ' + baru.judul);
  }

  function deleteItem(it) {
    if (!it) return;
    if (!window.confirm('Hapus "' + it.judul + '"? Tidak bisa dibatalkan.')) return;

    state.items = state.items.filter(function (x) { return x.id !== it.id; });
    save();
    renderAll();
    toast('Item dihapus');
  }

  /* ---------- ekspor / impor ---------- */
  function exportJSON() {
    var payload = {
      app: 'vintec.pkl',
      version: 1,
      exportedAt: new Date().toISOString(),
      xp: state.xp,
      lastActive: state.lastActive,
      items: state.items
    };

    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);

    var a = document.createElement('a');
    a.href = url;
    a.download = 'vintec-library-' + dateKey() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    toast('Backup diekspor ⬇');
  }

  function importJSON(file) {
    var reader = new FileReader();

    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result));
        var incoming = Array.isArray(parsed) ? { items: parsed } : parsed;

        if (!incoming || !Array.isArray(incoming.items)) {
          throw new Error('Struktur JSON tidak dikenali');
        }

        state = normalizeState(incoming);
        save();
        renderAll();
        toast('Data diimpor (' + state.items.length + ' item)' + (cloudReady ? ' & dikirim ke Sheets' : ''));
      } catch (err) {
        console.warn('[vintec] Impor gagal:', err);
        toast('Gagal impor: file JSON tidak valid');
      }
    };

    reader.onerror = function () { toast('Gagal membaca file'); };
    reader.readAsText(file);
  }

  function resetAll() {
    if (!window.confirm('Reset semua data ke contoh awal? Data di browser DAN Google Sheets akan ditimpa.')) return;

    state = freshState();
    state.lastActive = dateKey();
    save();
    filterKat = 'Semua';
    searchTerm = '';
    renderAll();
    toast('Data direset ↺');
  }

  /* ---------- aksi klik kartu ---------- */
  function onGridClick(e) {
    var actEl = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!actEl) return;

    var card = actEl.closest('[data-id]');
    if (!card) return;

    var it = findItem(card.getAttribute('data-id'));
    if (!it) return;

    var act = actEl.getAttribute('data-act');

    if (act === 'open') {
      openItem(it);
    } else if (act === 'next') {
      advanceItem(it, 1);
    } else if (act === 'link') {
      openLink(it);
    } else if (act === 'edit') {
      if (!document.body.classList.contains('editing')) {
        toast('Aktifkan "Mode Edit" dulu ✎');
        return;
      }
      openModal(it);
    } else if (act === 'del') {
      if (!document.body.classList.contains('editing')) {
        toast('Aktifkan "Mode Edit" dulu ✎');
        return;
      }
      deleteItem(it);
    }
  }

  /* ---------- pasang event ---------- */
  function wire() {
    /* tab */
    var tabsEl = $('#tabs');
    if (tabsEl) {
      tabsEl.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-tab]') : null;
        if (!btn) return;

        filterKat = btn.getAttribute('data-tab');

        if (PAGE === 'collection') {
          try {
            var base = window.location.pathname +
              (filterKat === 'Semua' ? '' : '?kategori=' + encodeURIComponent(filterKat));
            history.replaceState(null, '', base);
          } catch (err) { /* file:// kadang menolak */ }
        }

        renderAll();
      });
    }

    /* pencarian */
    var search = $('#search');
    if (search) {
      search.value = searchTerm;
      search.addEventListener('input', function () {
        searchTerm = search.value;
        renderGrid();
      });
    }

    /* tombol tambah */
    var addBtn = $('#addBtn');
    if (addBtn) {
      addBtn.addEventListener('click', function () { openModal(null); });
    }

    /* mode edit */
    var editToggle = $('#editToggle');
    if (editToggle) {
      editToggle.addEventListener('click', function () {
        setEdit(!document.body.classList.contains('editing'));
      });
    }

    /* tombol lanjut belajar */
    var nextBtn = $('#nextBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', function (e) {
        e.preventDefault();
        var it = nextId ? findItem(nextId) : null;
        if (it) openItem(it);
        else toast('Semua item sudah tamat 🎉');
      });
    }

    /* klik kartu */
    var grid = $('#grid');
    if (grid) grid.addEventListener('click', onGridClick);

    /* modal */
    var modal = $('#modal');
    if (modal) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeModal();
      });

      var closeBtn = $('#modalClose');
      if (closeBtn) closeBtn.addEventListener('click', closeModal);

      var cancelBtn = $('#cancelBtn');
      if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

      var form = $('#itemForm');
      if (form) form.addEventListener('submit', onSubmit);

      var delBtn = $('#deleteBtn');
      if (delBtn) {
        delBtn.addEventListener('click', function () {
          if (!editingId) return;
          var it = findItem(editingId);
          if (!it) { closeModal(); return; }
          if (!window.confirm('Hapus "' + it.judul + '"? Tidak bisa dibatalkan.')) return;

          state.items = state.items.filter(function (x) { return x.id !== it.id; });
          save();
          closeModal();
          renderAll();
          toast('Item dihapus');
        });
      }
    }

    /* ESC tutup modal */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var m = $('#modal');
        if (m && !m.hidden) closeModal();
      }
    });

    /* footer */
    var exp = $('#exportBtn');
    if (exp) exp.addEventListener('click', exportJSON);

    var imp = $('#importFile');
    if (imp) {
      imp.addEventListener('change', function () {
        var f = imp.files && imp.files[0];
        if (f) importJSON(f);
        imp.value = '';
      });
    }

    var resetBtn = $('#resetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetAll);
  }

  /* ---------- init ---------- */
  function init() {
    state = loadState();

    /* kategori dari URL: collection.html?kategori=Project */
    if (PAGE === 'collection') {
      try {
        var q = new URLSearchParams(window.location.search).get('kategori');
        if (q && KATEGORI.indexOf(q) >= 0) filterKat = q;
      } catch (err) { /* ignore */ }
    }

    wire();
    ensureSyncBadge();
    setSync('loading');

    /* tanggal & tahun */
    var y = $('#year');
    if (y) y.textContent = String(new Date().getFullYear());

    var today = $('#today');
    if (today) today.textContent = dateLabel(new Date());

    var dl = $('#dateLabel');
    if (dl) dl.textContent = dateLabel(new Date());

    /* tampilkan cache lokal dulu biar cepat */
    renderAll();

    /* lalu sinkron dari Google Sheets */
    loadFromCloud().then(function (ok) {
      if (!ok) {
        /* offline → jalan terus pakai data lokal */
        checkDaily();
        save();
        renderAll();
      }
    });

    window.addEventListener('pagehide', flushCloud);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
/* === kartu mapel -> materi.html === */
document.addEventListener('click', function (e) {
  var btn = e.target.closest ? e.target.closest('[data-act="materi"]') : null;
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  var id = btn.getAttribute('data-materi');
  if (id) location.href = 'materi.html?mapel=' + encodeURIComponent(id);
}, true);

})();



