/* ============================================================
   materi.js — halaman materi bertingkat
   Mapel → Bab → Kartu → Halaman Baca
   Dipakai oleh: materi.html
   Data: Google Sheets via Apps Script (SHEET_API)
   ============================================================ */
(function () {
  'use strict';

  /* ⚠️ URL Web App kamu.
     Catatan: URL ini berakhiran "/dev" (Test deployment).
     Kalau nanti pas dibuka dari GitHub Pages muncul error / data tidak mau simpan,
     ganti dengan URL yang berakhiran "/exec" dari Deploy → Manage deployments. */
  var SHEET_API = 'https://script.google.com/macros/s/AKfycbxxEoATh-QWxsnbdSjEr0c9AWpq-1jwoux6RRXaLZS523QzaeMplrmkde5pnqu2BE1UPA/exec';

  var XP_KARTU = 15; // XP didapat saat kartu pertama kali ditandai selesai

  var KUNCI_CACHE = {
    items: 'vintec.materi.items',
    kartu: 'vintec.materi.kartu',
    state: 'vintec.materi.state'
  };

  var TIPE = {
    teks: 'Teks',
    html: 'HTML',
    pdf: 'PDF',
    gambar: 'Gambar',
    video: 'Video'
  };

  // ---------- state aplikasi ----------
  var items = [];
  var kartu = [];
  var state = { xp: 0, lastActive: '' };
  var mapelId = '';
  var mapel = null;
  var aktifId = ''; // id kartu yang sedang dibaca ('' = tidak ada)
  var siap = false; // true setelah data termuat

  // ---------- util kecil ----------
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, teks) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (teks !== undefined && teks !== null) e.textContent = teks;
    return e;
  }

  function qs() {
    var p = new URLSearchParams(location.search);
    return { mapel: p.get('mapel') || '', kartu: p.get('kartu') || '' };
  }

  function angka(n, cadangan) {
    n = parseInt(n, 10);
    return isNaN(n) ? (cadangan || 0) : n;
  }

  function amanUrl(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    if (/^javascript:/i.test(s)) return '';
    if (/^data:text\/html/i.test(s)) return '';
    return s;
  }

  function pushUrl(url, st) {
    try { history.pushState(st || {}, '', url); } catch (e) { /* abaikan */ }
  }

  // ---------- toast & badge sinkron ----------
  var toastTimer = null;
  function toast(pesan) {
    var t = $('toast');
    if (!t) return;
    t.textContent = pesan;
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  var badgeTimer = null;
  function badge(teks, warn, autoHide) {
    var b = $('syncBadge');
    if (!b) return;
    b.hidden = false;
    b.textContent = teks;
    b.classList.toggle('warn', !!warn);
    if (badgeTimer) { clearTimeout(badgeTimer); badgeTimer = null; }
    if (autoHide) {
      badgeTimer = setTimeout(function () { b.hidden = true; }, autoHide);
    }
  }

  // ---------- cache localStorage ----------
  function bacaCache(kunci, cadangan) {
    try {
      var raw = localStorage.getItem(kunci);
      return raw ? JSON.parse(raw) : cadangan;
    } catch (e) { return cadangan; }
  }

  function tulisCache() {
    try {
      localStorage.setItem(KUNCI_CACHE.items, JSON.stringify(items));
      localStorage.setItem(KUNCI_CACHE.kartu, JSON.stringify(kartu));
      localStorage.setItem(KUNCI_CACHE.state, JSON.stringify(state));
    } catch (e) { /* private mode / penuh: abaikan */ }
  }

  // ---------- jaringan ----------
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var cbName = 'vntJsonp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var s = document.createElement('script');
      var selesai = false;

      function bersih() {
        if (s.parentNode) s.parentNode.removeChild(s);
        try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
      }
      function gagal(pesan) {
        if (selesai) return;
        selesai = true;
        clearTimeout(timer);
        bersih();
        reject(new Error(pesan || 'JSONP gagal'));
      }

      var timer = setTimeout(function () { gagal('Timeout'); }, 15000);
      window[cbName] = function (data) {
        if (selesai) return;
        selesai = true;
        clearTimeout(timer);
        bersih();
        resolve(data);
      };
      s.onerror = function () { gagal('Script gagal dimuat'); };
      var pemisah = url.indexOf('?') >= 0 ? '&' : '?';
      s.src = url + pemisah + 'callback=' + cbName;
      document.body.appendChild(s);
    });
  }

  function apiGet() {
    var url = SHEET_API + (SHEET_API.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
    return fetch(url, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function () { return jsonp(url); });
  }

  // ---------- normalisasi data ----------
  function normBab(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return 'bab-1';
    s = s.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
    var m = /^bab[_-]?(\d+)$/.exec(s);
    if (m) return 'bab-' + m[1];
    return s || 'bab-1';
  }

  function labelBab(bab) {
    var s = String(bab || '').trim();
    var m = /^bab[_-]?(\d+)$/i.exec(s);
    if (m) return 'Bab ' + m[1];
    if (!s) return 'Bab 1';
    return s.replace(/[-_]+/g, ' ').replace(/^\w/, function (c) { return c.toUpperCase(); });
  }

  function normalKartu(k) {
    k = k || {};
    return {
      id: String(k.id == null ? '' : k.id),
      mapelId: String(k.mapelId == null ? '' : k.mapelId),
      bab: normBab(k.bab || 'bab-1'),
      urut: angka(k.urut, 0),
      judul: String(k.judul == null ? '' : k.judul).trim() || 'Tanpa judul',
      tipe: String(k.tipe || 'teks').toLowerCase(),
      isi: String(k.isi == null ? '' : k.isi),
      link: String(k.link == null ? '' : k.link).trim(),
      emoji: String(k.emoji == null ? '' : k.emoji).trim() || '📄',
      selesai: !!k.selesai,
      dibuka: !!k.dibuka
    };
  }

  function muatData() {
    return apiGet().then(function (res) {
      if (!res || !res.ok || !Array.isArray(res.items)) throw new Error('Respon API tidak valid');
      items = res.items;
      kartu = (Array.isArray(res.kartu) ? res.kartu : []).map(normalKartu);
      state = res.state && typeof res.state === 'object' ? res.state : { xp: 0, lastActive: '' };
      state.xp = Number(state.xp) || 0;
      state.lastActive = state.lastActive || '';
      tulisCache();
    }).catch(function (err) {
      // fallback: pakai cache kalau ada
      var cItems = bacaCache(KUNCI_CACHE.items, []);
      var cKartu = bacaCache(KUNCI_CACHE.kartu, []);
      var cState = bacaCache(KUNCI_CACHE.state, null);
      if (!Array.isArray(cItems)) cItems = [];
      if (!Array.isArray(cKartu)) cKartu = [];
      if (!cItems.length && !cKartu.length) throw err;

      items = cItems;
      kartu = cKartu.map(normalKartu);
      state = (cState && typeof cState === 'object') ? cState : { xp: 0, lastActive: '' };
      state.xp = Number(state.xp) || 0;
      state.lastActive = state.lastActive || '';
      badge('⚠️ Offline — pakai data cache', true, 5000);
    });
  }

  // ---------- helper data ----------
  function cariMapel(id) {
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].id) === String(id)) return items[i];
    }
    return null;
  }

  function kartuMapel() {
    var hasil = [];
    for (var i = 0; i < kartu.length; i++) {
      if (kartu[i].mapelId === mapelId) hasil.push(kartu[i]);
    }
    return hasil;
  }

  function cariKartu(id) {
    for (var i = 0; i < kartu.length; i++) {
      if (kartu[i].id === id) return kartu[i];
    }
    return null;
  }

  function nomorBab(bab) {
    var m = /(\d+)/.exec(String(bab || ''));
    return m ? parseInt(m[1], 10) : 999;
  }

  function urutkanKartu(daftar) {
    return daftar.slice().sort(function (a, b) {
      var ba = nomorBab(a.bab), bb = nomorBab(b.bab);
      if (ba !== bb) return ba - bb;
      if (a.bab !== b.bab) return a.bab < b.bab ? -1 : 1;
      if (a.urut !== b.urut) return a.urut - b.urut;
      return a.judul.localeCompare(b.judul);
    });
  }

  function kelompokBab(daftar) {
    var urut = urutkanKartu(daftar);
    var hasil = [];
    var peta = {};
    for (var i = 0; i < urut.length; i++) {
      var k = urut[i];
      if (!peta[k.bab]) {
        peta[k.bab] = { bab: k.bab, judul: labelBab(k.bab), kartu: [] };
        hasil.push(peta[k.bab]);
      }
      peta[k.bab].kartu.push(k);
    }
    return hasil;
  }

  // ---------- URL isi ----------
  function urlMateri(u) {
    var s = amanUrl(u);
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^(\/|\.\/|\.\.\/)/.test(s)) return s;
    if (/^materi\//i.test(s)) return s;
    if (/^data:image\//i.test(s)) return s;
    return 'materi/' + s.replace(/^\/+/, '');
  }

  function youtubeId(u) {
    var s = amanUrl(u);
    if (!s) return '';
    var m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{6,})/i.exec(s);
    if (m) return m[1];
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    return '';
  }

  // ---------- simpan ke Sheets ----------
  var antreSimpan = Promise.resolve();

  function simpan(pesanSukses) {
    state.lastActive = new Date().toISOString();
    tulisCache();
    badge('Menyimpan…', false, 0);

    var body = JSON.stringify({ action: 'save', items: items, kartu: kartu, state: state });

    var tugas = function () {
      return fetch(SHEET_API, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: body
      }).then(function () {
        badge('Tersimpan ✓', false, 2500);
        if (pesanSukses) toast(pesanSukses);
      }).catch(function () {
        badge('⚠️ Gagal simpan — cek koneksi', true, 0);
        toast('⚠️ Gagal simpan ke Sheets. Perubahan masih ada di perangkat ini.');
      });
    };

    // antre biar tidak saling timpa
    antreSimpan = antreSimpan.then(tugas, tugas);
    return antreSimpan;
  }

  // ---------- render: daftar bab & kartu ----------
  function renderList() {
    if (!mapel) mapel = cariMapel(mapelId);

    var emojiEl = $('mapelEmoji');
    var titleEl = $('mapelTitle');
    var metaEl = $('mapelMeta');
    var barEl = $('mapelBar');
    var wrap = $('babWrap');
    var empty = $('emptyList');
    var tambah = $('addKartu');

    if (!mapel) {
      emojiEl.textContent = '❓';
      titleEl.textContent = 'Mapel tidak ditemukan';
      metaEl.textContent = 'Id mapel "' + mapelId + '" tidak ada di tab Materi.';
      if (barEl) barEl.style.width = '0%';
      wrap.innerHTML = '';
      empty.hidden = false;
      empty.textContent = 'Mapel tidak ditemukan. Balik ke Koleksi dan pilih mapel lain →';
      if (tambah) tambah.hidden = true;
      document.title = 'Mapel tidak ditemukan · Vintec Library';
      return;
    }

    if (tambah) tambah.hidden = false;
    emojiEl.textContent = mapel.emoji || '📚';
    titleEl.textContent = mapel.judul || mapelId;
    document.title = (mapel.judul || 'Materi') + ' · Vintec Library';

    var daftar = kartuMapel();
    var selesai = 0;
    for (var i = 0; i < daftar.length; i++) if (daftar[i].selesai) selesai++;
    var total = daftar.length;
    var persen = total ? Math.round((selesai / total) * 100) : 0;
    if (barEl) barEl.style.width = persen + '%';

    var meta = [];
    if (mapel.kategori) meta.push(mapel.kategori);
    meta.push(selesai + '/' + total + ' kartu selesai');
    if (state && state.xp) meta.push('⭐ ' + state.xp + ' XP');
    metaEl.textContent = meta.join(' · ');

    wrap.innerHTML = '';
    var grup = kelompokBab(daftar);

    // isi datalist bab untuk form
    var dl = $('babList');
    if (dl) {
      dl.innerHTML = '';
      for (var g0 = 0; g0 < grup.length; g0++) {
        var o = document.createElement('option');
        o.value = grup[g0].bab;
        o.label = grup[g0].judul;
        dl.appendChild(o);
      }
    }

    if (!grup.length) {
      empty.hidden = false;
      empty.textContent = 'Belum ada kartu materi di mapel ini. Klik "➕ Tambah kartu" untuk mulai.';
      return;
    }
    empty.hidden = true;

    for (var g = 0; g < grup.length; g++) {
      var bab = grup[g];
      var selesaiBab = 0;
      for (var c = 0; c < bab.kartu.length; c++) if (bab.kartu[c].selesai) selesaiBab++;

      var section = el('section', 'bab');
      var head = el('div', 'bab-head');
      head.appendChild(el('div', 'bab-label', 'BAB'));
      head.appendChild(el('div', 'bab-title', bab.judul));
      head.appendChild(el('div', 'bab-count', selesaiBab + '/' + bab.kartu.length + ' selesai'));
      section.appendChild(head);

      var grid = el('div', 'kartu-grid');
      for (var c2 = 0; c2 < bab.kartu.length; c2++) {
        grid.appendChild(buatKartu(bab.kartu[c2]));
      }
      section.appendChild(grid);
      wrap.appendChild(section);
    }
  }

  function buatKartu(k) {
    var card = el('article', 'kartu' + (k.selesai ? ' done' : ''));
    card.setAttribute('data-id', k.id);

    card.appendChild(el('div', 'emoji', k.emoji));

    var body = el('div', 'body');
    body.appendChild(el('div', 'judul', k.judul));
    var subTeks = (TIPE[k.tipe] || k.tipe) + (k.selesai ? ' · ✅ selesai' : '');
    body.appendChild(el('div', 'sub', subTeks));
    card.appendChild(body);

    var tools = el('div', 'tools');
    var bEdit = el('button', null, '✎');
    bEdit.type = 'button';
    bEdit.title = 'Edit kartu';
    bEdit.addEventListener('click', function (ev) {
      ev.stopPropagation();
      bukaModal(k);
    });

    var bHapus = el('button', null, '🗑');
    bHapus.type = 'button';
    bHapus.title = 'Hapus kartu';
    bHapus.addEventListener('click', function (ev) {
      ev.stopPropagation();
      hapusKartu(k.id);
    });

    tools.appendChild(bEdit);
    tools.appendChild(bHapus);
    card.appendChild(tools);

    card.addEventListener('click', function () { bukaKartu(k.id, true); });
    return card;
  }

  // ---------- navigasi view ----------
  function keList(push) {
    aktifId = '';
    $('viewRead').hidden = true;
    $('viewList').hidden = false;
    if (push) pushUrl('materi.html?mapel=' + encodeURIComponent(mapelId));
    renderList();
  }

  function bukaKartu(id, push) {
    var k = cariKartu(id);
    if (!k) { toast('Kartu tidak ditemukan'); return; }
    aktifId = id;
    if (push) {
      pushUrl('materi.html?mapel=' + encodeURIComponent(mapelId) + '&kartu=' + encodeURIComponent(id));
    }
    $('viewList').hidden = true;
    $('viewRead').hidden = false;
    renderRead();

    if (!k.dibuka) {
      k.dibuka = true;
      simpan();
    }
  }

  function refreshTampilan() {
    renderList();
    if (aktifId) renderRead();
  }

  // ---------- render: halaman baca ----------
  function renderRead() {
    var k = cariKartu(aktifId);
    if (!k) { keList(false); return; }
    if (!mapel) mapel = cariMapel(mapelId);

    // breadcrumb: Mapel › Bab › Judul
    var crumb = $('crumb');
    if (crumb) {
      crumb.innerHTML = '';
      var aMapel = document.createElement('a');
      aMapel.href = 'materi.html?mapel=' + encodeURIComponent(mapelId);
      aMapel.textContent = ((mapel && mapel.emoji) ? mapel.emoji + ' ' : '') + ((mapel && mapel.judul) ? mapel.judul : mapelId);
      aMapel.style.color = 'inherit';
      aMapel.style.textDecoration = 'none';
      aMapel.addEventListener('click', function (ev) {
        ev.preventDefault();
        keList(true);
      });
      crumb.appendChild(aMapel);
      crumb.appendChild(document.createTextNode(' › ' + labelBab(k.bab) + ' › '));

      var spanJudul = el('span', null, k.judul);
      spanJudul.style.fontWeight = '600';
      crumb.appendChild(spanJudul);
    }

    $('readTitle').textContent = k.emoji + ' ' + k.judul;
    document.title = k.judul + ' · ' + ((mapel && mapel.judul) ? mapel.judul : 'Materi');

    var body = $('readBody');
    body.innerHTML = '';

    function kosong(teks) {
      body.appendChild(el('div', 'empty', teks));
    }

    function linkMentah(href, teks) {
      var a = el('a', 'open-raw', teks);
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      body.appendChild(a);
    }

    var tipe = k.tipe;

    if (tipe === 'teks') {
      if (!k.isi.trim()) {
        kosong('Belum ada isi teks untuk kartu ini. Klik ✎ Edit untuk menulis.');
      } else {
        body.appendChild(el('div', 'teks', k.isi));
      }

    } else if (tipe === 'html') {
      var srcHtml = urlMateri(k.link);
      if (!srcHtml) {
        kosong('Link HTML belum diisi. Klik ✎ Edit untuk menambahkan (mis. materi/xxx.html).');
      } else {
        var fr = el('iframe', 'media html-frame');
        fr.src = srcHtml;
        fr.title = k.judul;
        fr.loading = 'lazy';
        body.appendChild(fr);
        linkMentah(srcHtml, 'Buka halaman HTML di tab baru ↗');
      }

    } else if (tipe === 'pdf') {
      var srcPdf = urlMateri(k.link);
      if (!srcPdf) {
        kosong('Link PDF belum diisi. Klik ✎ Edit untuk menambahkan.');
      } else {
        var frPdf = el('iframe', 'media pdf-frame');
        frPdf.src = srcPdf;
        frPdf.title = k.judul;
        frPdf.loading = 'lazy';
        body.appendChild(frPdf);
        linkMentah(srcPdf, 'Buka PDF di tab baru ↗');
      }

    } else if (tipe === 'gambar') {
      var srcImg = urlMateri(k.link);
      if (!srcImg) {
        kosong('Link gambar belum diisi. Klik ✎ Edit untuk menambahkan.');
      } else {
        var img = el('img', 'media');
        img.src = srcImg;
        img.alt = k.judul;
        img.loading = 'lazy';
        body.appendChild(img);
        linkMentah(srcImg, 'Buka gambar ukuran penuh ↗');
      }

    } else if (tipe === 'video') {
      var yid = youtubeId(k.link);
      if (!yid) {
        kosong('Link video YouTube belum valid. Isi URL watch / youtu.be / shorts. Klik ✎ Edit.');
      } else {
        var vwrap = el('div', 'video-wrap');
        var vfr = el('iframe');
        vfr.src = 'https://www.youtube.com/embed/' + yid;
        vfr.title = k.judul;
        vfr.loading = 'lazy';
        vfr.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
        vfr.setAttribute('allowfullscreen', '');
        vwrap.appendChild(vfr);
        body.appendChild(vwrap);
        linkMentah('https://www.youtube.com/watch?v=' + yid, 'Buka di YouTube ↗');
      }

    } else {
      kosong('Tipe kartu tidak dikenal: "' + tipe + '". Klik ✎ Edit untuk memperbaiki.');
    }

    // tombol selesai
    var doneBtn = $('doneBtn');
    if (doneBtn) {
      doneBtn.disabled = false;
      doneBtn.textContent = k.selesai ? '✅ Sudah Selesai' : '✅ Tandai Selesai';
    }

    // prev / next dalam bab yang sama saja
    var saudara = urutkanKartu(kartuMapel().filter(function (x) { return x.bab === k.bab; }));
    var idx = -1;
    for (var i = 0; i < saudara.length; i++) if (saudara[i].id === k.id) idx = i;
    var prev = idx > 0 ? saudara[idx - 1] : null;
    var next = (idx >= 0 && idx < saudara.length - 1) ? saudara[idx + 1] : null;

    var prevBtn = $('prevBtn'), nextBtn = $('nextBtn');
    if (prevBtn) {
      prevBtn.disabled = !prev;
      prevBtn.onclick = function () { if (prev) bukaKartu(prev.id, true); };
    }
    if (nextBtn) {
      nextBtn.disabled = !next;
      nextBtn.onclick = function () { if (next) bukaKartu(next.id, true); };
    }
  }

  // ---------- tandai selesai (+XP) ----------
  function tandaiSelesai() {
    var k = cariKartu(aktifId);
    if (!k) return;
    if (k.selesai) {
      toast('Kartu ini sudah ditandai selesai ✓');
      return;
    }
    k.selesai = true;
    state.xp = (Number(state.xp) || 0) + XP_KARTU;
    refreshTampilan();
    simpan('+' + XP_KARTU + ' XP! Kartu ditandai selesai 🎉');
  }

  // ---------- modal form ----------
  function sinkronTipe() {
    var tipe = $('kTipe').value;
    var pakaiIsi = (tipe === 'teks');
    $('wrapIsi').hidden = !pakaiIsi;
    $('wrapLink').hidden = pakaiIsi;

    var link = $('kLink');
    if (link) {
      if (tipe === 'html') link.placeholder = 'materi/xxx.html atau https://...';
      else if (tipe === 'pdf') link.placeholder = 'materi/xxx.pdf atau https://drive.google.com/...';
      else if (tipe === 'gambar') link.placeholder = 'materi/xxx.png atau https://...';
      else if (tipe === 'video') link.placeholder = 'https://www.youtube.com/watch?v=...';
      else link.placeholder = '';
    }
  }

  function bukaModal(k) {
    var baru = !k;
    $('modalTitle').textContent = baru ? 'Tambah Kartu Materi' : 'Edit Kartu Materi';
    $('deleteKartuBtn').hidden = baru;

    if (baru) {
      var terurut = urutkanKartu(kartuMapel());
      var babBaru = terurut.length ? terurut[terurut.length - 1].bab : 'bab-1';
      var urutBaru = 1;
      for (var i = 0; i < terurut.length; i++) {
        if (terurut[i].bab === babBaru && terurut[i].urut >= urutBaru) {
          urutBaru = terurut[i].urut + 1;
        }
      }
      $('kId').value = '';
      $('kJudul').value = '';
      $('kBab').value = babBaru;
      $('kUrut').value = urutBaru;
      $('kTipe').value = 'teks';
      $('kEmoji').value = '📄';
      $('kIsi').value = '';
      $('kLink').value = '';
    } else {
      $('kId').value = k.id;
      $('kJudul').value = k.judul;
      $('kBab').value = k.bab;
      $('kUrut').value = k.urut;
      $('kTipe').value = TIPE[k.tipe] ? k.tipe : 'teks';
      $('kEmoji').value = k.emoji;
      $('kIsi').value = k.isi;
      $('kLink').value = k.link;
    }

    sinkronTipe();
    $('modal').hidden = false;
    setTimeout(function () {
      try { $('kJudul').focus(); $('kJudul').select(); } catch (e) { /* abaikan */ }
    }, 40);
  }

  function tutupModal() {
    $('modal').hidden = true;
  }

  function simpanForm(ev) {
    ev.preventDefault();

    var judul = $('kJudul').value.trim();
    if (!judul) {
      toast('Judul kartu belum diisi');
      $('kJudul').focus();
      return;
    }

    var tipe = $('kTipe').value;
    if (!TIPE[tipe]) tipe = 'teks';

    var link = amanUrl($('kLink').value);
    if (tipe !== 'teks' && !link) {
      toast('Link wajib diisi untuk tipe ' + TIPE[tipe]);
      $('kLink').focus();
      return;
    }

    var idLama = $('kId').value;

    if (idLama) {
      var k = cariKartu(idLama);
      if (!k) { toast('Kartu tidak ditemukan'); return; }
      k.judul = judul;
      k.bab = normBab($('kBab').value || 'bab-1');
      k.urut = angka($('kUrut').value, 0);
      k.tipe = tipe;
      k.emoji = ($('kEmoji').value || '').trim().slice(0, 4) || '📄';
      k.isi = $('kIsi').value;
      k.link = link;
    } else {
      var baru = normalKartu({
        id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        mapelId: mapelId,
        bab: $('kBab').value || 'bab-1',
        urut: $('kUrut').value,
        judul: judul,
        tipe: tipe,
        isi: $('kIsi').value,
        link: link,
        emoji: ($('kEmoji').value || '').trim().slice(0, 4) || '📄'
      });
      kartu.push(baru);
    }

    tutupModal();
    refreshTampilan();
    simpan(idLama ? 'Kartu diperbarui ✓' : 'Kartu ditambahkan ✓');
  }

  function hapusKartu(id) {
    if (!id) return;
    if (!window.confirm('Hapus kartu ini? Tidak bisa dibatalkan.')) return;

    var sisa = [];
    for (var i = 0; i < kartu.length; i++) {
      if (kartu[i].id !== id) sisa.push(kartu[i]);
    }
    kartu = sisa;

    tutupModal();
    if (aktifId === id) {
      keList(true);
    } else {
      refreshTampilan();
    }
    simpan('Kartu dihapus');
  }

  // ---------- init ----------
  function init() {
    var q = qs();
    mapelId = q.mapel;

    if (!mapelId) {
      $('mapelEmoji').textContent = '📚';
      $('mapelTitle').textContent = 'Mapel belum dipilih';
      $('mapelMeta').textContent = 'Buka halaman ini dari kartu mapel di Koleksi.';
      $('babWrap').innerHTML = '';
      $('emptyList').hidden = false;
      $('emptyList').textContent = 'Pilih mapel dulu di halaman Koleksi →';
      var addBtn0 = $('addKartu');
      if (addBtn0) addBtn0.hidden = true;
      return;
    }

    // event tetap
    $('kTipe').addEventListener('change', sinkronTipe);
    $('kartuForm').addEventListener('submit', simpanForm);
    $('closeModal').addEventListener('click', tutupModal);
    $('cancelKartuBtn').addEventListener('click', tutupModal);
    $('modal').addEventListener('click', function (ev) {
      if (ev.target === $('modal')) tutupModal();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && $('modal') && !$('modal').hidden) tutupModal();
    });

    $('addKartu').addEventListener('click', function () { bukaModal(null); });
    $('editBtn').addEventListener('click', function () {
      var k = cariKartu(aktifId);
      if (k) bukaModal(k);
    });
    $('doneBtn').addEventListener('click', tandaiSelesai);
    $('deleteKartuBtn').addEventListener('click', function () {
      hapusKartu($('kId').value);
    });

    $('backLink').href = 'collection.html';
    $('backToList').addEventListener('click', function (ev) {
      ev.preventDefault();
      keList(true);
    });

    window.addEventListener('popstate', function () {
      var p = qs();
      if (p.mapel && p.mapel !== mapelId) {
        location.href = 'materi.html?mapel=' + encodeURIComponent(p.mapel) +
          (p.kartu ? '&kartu=' + encodeURIComponent(p.kartu) : '');
        return;
      }
      if (p.kartu && cariKartu(p.kartu)) bukaKartu(p.kartu, false);
      else keList(false);
    });

    $('mapelTitle').textContent = 'Memuat…';

    muatData().then(function () {
      siap = true;
      mapel = cariMapel(mapelId);
      if (q.kartu && cariKartu(q.kartu)) {
        renderList();
        bukaKartu(q.kartu, false);
      } else {
        keList(false);
      }
    }).catch(function () {
      $('mapelEmoji').textContent = '⚠️';
      $('mapelTitle').textContent = 'Gagal memuat data';
      $('mapelMeta').textContent = 'Cek koneksi internet & URL SHEET_API di materi.js.';
      $('emptyList').hidden = false;
      $('emptyList').textContent = 'Data tidak bisa dimuat. Pastikan URL /exec di materi.js sudah benar.';
      toast('Gagal memuat data');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
