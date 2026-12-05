(function () {
  'use strict';

  var TMDB_KEY = '844dba0bfd8f3a4f3799f6130ef9e335';
  var TMDB_BASE = 'https://api.themoviedb.org/3';
  var IMG_W500 = 'https://image.tmdb.org/t/p/w500';
  var SECOND_PLAYLIST_URL = 'https://raw.githubusercontent.com/slava-67/TV/refs/heads/IPTV/provayder.m3u';

  var PLAYLIST_1 = (typeof ALL_BEKA_CHANNELS !== 'undefined' && Array.isArray(ALL_BEKA_CHANNELS))
    ? ALL_BEKA_CHANNELS.map(function (c, i) {
        return {
          id: i + 1,
          name: c.name || ('არხი ' + (i + 1)),
          group: c.group || '🇬🇪 ქართული არხები',
          logo: c.logo || '',
          url: c.url || ''
        };
      }).filter(function (c) { return !!c.url; })
    : [];

  var LOCAL_CATALOG = (typeof window.LOCAL_MOVIES !== 'undefined' && Array.isArray(window.LOCAL_MOVIES))
    ? window.LOCAL_MOVIES
    : ((typeof ALL_NEXTX_MOVIES !== 'undefined' && Array.isArray(ALL_NEXTX_MOVIES)) ? ALL_NEXTX_MOVIES : []);

  var SMART_PL2_CATS = [
    {
      key: 'SMART_UFC',
      label: '🥊 UFC / MMA / Боец',
      match: function (c) { return /боец|бокс|ufc|mma|fight|удар|udar|мма|бой/i.test(c.name); }
    },
    {
      key: 'SMART_FOOTBALL',
      label: '⚽ ფეხბურთი & Setanta',
      match: function (c) { return /футбол|football|setanta|матч!\s*премьер|матч\s*тв|матч!\s*арена|eleven\s*sports|bein|tnt\s*sports/i.test(c.name); }
    },
    {
      key: 'SMART_SPORTS',
      label: '🏆 ყველა სპორტი',
      match: function (c) { return /боец|бокс|ufc|mma|fight|удар|матч|спорт|sport|setanta|eurosport|футбол|football|хоккей|кхл|khl|теннис|viasat\s*sport|extreme/i.test(c.name + ' ' + c.group); }
    },
    {
      key: 'SMART_CINEMA',
      label: '🎬 კინო & სერიალები',
      match: function (c) { return /кино|kino|film|cinema|tv1000|hbo|amedia|комедия|боевик|фантастика/i.test(c.name + ' ' + c.group); }
    }
  ];

  var GENRE_ID = { ACTION: 28, COMEDY: 35, DRAMA: 18, SCIFI: 878, ANIMATION: 16, action: 10759, comedy: 35, drama: 18 };

  var state = {
    tab: 'tv',
    playlistId: '1',
    pl2Cache: null,
    channels: PLAYLIST_1,
    filteredChannels: PLAYLIST_1,
    activeCat: 'ALL',
    playingChannelIdx: -1,
    archiveSec: 0,
    isFullscreen: false,
    fsMode: null, // 'live' | 'vod' | 'iframe'
    moviesItems: [],
    seriesItems: [],
    spinGenre: 'ALL',
    modalItem: null,
    modalSources: [],
    modalSourceIdx: 0,
    hlsPreview: null,
    hlsFs: null,
    osdTimer: null,
    lastFsUrl: '',
    lastFsIsHls: false
  };

  function $(id) { return document.getElementById(id); }

  var tvVideo = $('tv-video');
  var fsPlayer = $('fs-player');
  var fsVideo = $('fs-video');
  var fsIframe = $('fs-iframe');
  var fsOsd = $('fs-osd');
  var movieModal = $('movie-modal');

  var isLgTv = /Web0S|webOS|NetCast|LGE|SmartTV/i.test(navigator.userAgent);
  var canNativeHls = !!(tvVideo.canPlayType && tvVideo.canPlayType('application/vnd.apple.mpegurl'));
  var preferredEngine = (isLgTv && canNativeHls) ? 'native' : 'hls';

  function updateEngineLabels() {
    var txt = preferredEngine === 'native' ? '⚙️ Native' : '⚙️ HLS.js';
    $('btn-tv-engine').textContent = txt;
    $('btn-fs-engine').textContent = txt;
  }
  updateEngineLabels();

  var toastTimer = null;
  function showToast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2800);
  }

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function updateClock() {
    var d = new Date();
    var h = d.getHours() < 10 ? '0' + d.getHours() : '' + d.getHours();
    var m = d.getMinutes() < 10 ? '0' + d.getMinutes() : '' + d.getMinutes();
    $('clock').textContent = h + ':' + m;
  }
  updateClock();
  setInterval(updateClock, 15000);

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return '00:00';
    var s = Math.floor(sec);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function parseM3u(text) {
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    var cur = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.indexOf('#EXTINF:') === 0) {
        var logoM = line.match(/tvg-logo="([^"]*)"/i);
        var grpM = line.match(/group-title="([^"]*)"/i);
        var cIdx = line.lastIndexOf(',');
        cur = {
          id: out.length + 1,
          name: cIdx >= 0 ? line.slice(cIdx + 1).trim() : ('არხი ' + (out.length + 1)),
          group: (grpM && grpM[1].trim()) || 'საერთო IPTV',
          logo: (logoM && logoM[1].trim()) || '',
          url: ''
        };
      } else if (line.charAt(0) !== '#' && /^https?:\/\//i.test(line)) {
        if (cur) {
          cur.url = line;
          out.push(cur);
          cur = null;
        }
      }
    }
    return out;
  }

  // =====================================================
  // TOP TABS
  // =====================================================
  function switchTab(tab) {
    state.tab = tab;
    var tabs = document.querySelectorAll('.top-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tab);
    }
    var views = document.querySelectorAll('.view');
    for (var j = 0; j < views.length; j++) {
      views[j].classList.toggle('active', views[j].id === 'view-' + tab);
    }
    if (tab !== 'tv') stopPreviewVideo();
    if (tab === 'movies' && !state.moviesItems.length) loadMovies('GEO_ALL');
    if (tab === 'series' && !state.seriesItems.length) loadSeries('GEO_SERIES');
    if (tab === 'search') setTimeout(function () { $('search-input').focus(); }, 60);
  }

  var topTabs = document.querySelectorAll('.top-tab');
  for (var t = 0; t < topTabs.length; t++) {
    topTabs[t].addEventListener('click', function () {
      switchTab(this.getAttribute('data-tab'));
    });
  }

  // =====================================================
  // VIDEO ENGINE (LG Native + HLS.js)
  // =====================================================
  function destroyHls(isFs) {
    var key = isFs ? 'hlsFs' : 'hlsPreview';
    if (state[key]) {
      try { state[key].destroy(); } catch (e) {}
      state[key] = null;
    }
  }

  function stopPreviewVideo() {
    destroyHls(false);
    tvVideo.onerror = null;
    tvVideo.pause();
    tvVideo.removeAttribute('src');
    tvVideo.load();
  }

  function attachStream(videoEl, url, isHls, isFs, onReady) {
    destroyHls(isFs);
    videoEl.onerror = null;
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();

    var looksHls = isHls || /\.m3u8(\?|$)/i.test(url);

    function runHlsJs() {
      var hls = new window.Hls({
        enableWorker: !isLgTv,
        lowLatencyMode: false,
        maxBufferLength: 30
      });
      state[isFs ? 'hlsFs' : 'hlsPreview'] = hls;
      hls.loadSource(url);
      hls.attachMedia(videoEl);
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
        var p = videoEl.play();
        if (p && p.catch) p.catch(function () {});
        if (onReady) onReady();
      });
      hls.on(window.Hls.Events.ERROR, function (_, data) {
        if (data && data.fatal) {
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else showToast('ნაკადი ვერ გაიხსნა — სცადეთ „⚙️“ გადართვა');
        }
      });
    }

    if (looksHls && preferredEngine === 'native' && canNativeHls) {
      videoEl.src = url;
      videoEl.load();
      var p1 = videoEl.play();
      if (p1 && p1.catch) p1.catch(function () {});
      videoEl.onerror = function () {
        videoEl.onerror = null;
        if (window.Hls && window.Hls.isSupported()) runHlsJs();
      };
      if (onReady) onReady();
      return;
    }

    if (looksHls && window.Hls && window.Hls.isSupported()) {
      runHlsJs();
    } else {
      videoEl.src = url;
      videoEl.load();
      var p2 = videoEl.play();
      if (p2 && p2.catch) p2.catch(function () {});
      if (onReady) onReady();
    }
  }

  function buildArchiveUrl(baseUrl, offsetSec) {
    if (!offsetSec || offsetSec <= 0) return baseUrl;
    var utc = Math.floor(Date.now() / 1000) - offsetSec;
    var sep = baseUrl.indexOf('?') >= 0 ? '&' : '?';
    return baseUrl + sep + 'utc=' + utc + '&lutc=' + Math.floor(Date.now() / 1000);
  }

  // =====================================================
  // LIVE TV (3-COLUMN CLASSIC LAYOUT)
  // =====================================================
  function selectPlaylist(plId) {
    state.playlistId = String(plId);
    state.activeCat = state.playlistId === '2' ? 'SMART_UFC' : 'ALL';
    $('btn-pl-1').classList.toggle('active', state.playlistId === '1');
    $('btn-pl-2').classList.toggle('active', state.playlistId === '2');

    if (state.playlistId === '1') {
      state.channels = PLAYLIST_1;
      renderTvCategories();
      renderTvChannels();
      return;
    }

    if (state.pl2Cache && state.pl2Cache.length) {
      state.channels = state.pl2Cache;
      renderTvCategories();
      renderTvChannels();
      return;
    }

    $('tv-channels-list').innerHTML = '<div style="padding:20px;color:#94a3b8;">მეორე ფლეილისტის ჩატვირთვა...</div>';
    fetch(SECOND_PLAYLIST_URL)
      .then(function (r) { return r.text(); })
      .then(function (txt) {
        state.pl2Cache = parseM3u(txt);
        state.channels = state.pl2Cache;
        renderTvCategories();
        renderTvChannels();
      })
      .catch(function () {
        $('tv-channels-list').innerHTML = '<div style="padding:20px;color:#f87171;">ფლეილისტი ვერ ჩაიტვირთა</div>';
      });
  }

  $('btn-pl-1').addEventListener('click', function () { selectPlaylist('1'); });
  $('btn-pl-2').addEventListener('click', function () { selectPlaylist('2'); });

  function renderTvCategories() {
    var cats = [];
    var counts = {};
    for (var i = 0; i < state.channels.length; i++) {
      var g = state.channels[i].group;
      counts[g] = (counts[g] || 0) + 1;
    }

    if (state.playlistId === '2') {
      for (var s = 0; s < SMART_PL2_CATS.length; s++) {
        var sc = SMART_PL2_CATS[s];
        var cnt = state.channels.filter(sc.match).length;
        if (cnt > 0) cats.push({ key: sc.key, label: sc.label + ' (' + cnt + ')' });
      }
      cats.push({ key: 'ALL', label: '📋 ყველა არხი (' + state.channels.length + ')' });
    } else {
      cats.push({ key: 'ALL', label: '📋 ყველა არხი (' + state.channels.length + ')' });
    }

    var groupKeys = Object.keys(counts);
    for (var k = 0; k < groupKeys.length && k < 12; k++) {
      var gk = groupKeys[k];
      cats.push({ key: gk, label: gk + ' (' + counts[gk] + ')' });
    }

    var html = '';
    for (var c = 0; c < cats.length; c++) {
      var cls = state.activeCat === cats[c].key ? 'cat-row-btn active' : 'cat-row-btn';
      html += '<button class="' + cls + '" data-cat="' + esc(cats[c].key) + '" tabindex="0">' + esc(cats[c].label) + '</button>';
    }
    var box = $('tv-cats-list');
    box.innerHTML = html;
    var btns = box.querySelectorAll('.cat-row-btn');
    for (var b = 0; b < btns.length; b++) {
      btns[b].addEventListener('click', function () {
        state.activeCat = this.getAttribute('data-cat');
        renderTvCategories();
        renderTvChannels();
      });
    }
  }

  function renderTvChannels() {
    var smart = null;
    for (var s = 0; s < SMART_PL2_CATS.length; s++) {
      if (SMART_PL2_CATS[s].key === state.activeCat) { smart = SMART_PL2_CATS[s]; break; }
    }
    var list = smart
      ? state.channels.filter(smart.match)
      : (state.activeCat === 'ALL' ? state.channels : state.channels.filter(function (c) { return c.group === state.activeCat; }));

    state.filteredChannels = list;
    $('tv-cat-header').textContent = (smart ? smart.label : (state.activeCat === 'ALL' ? 'ყველა არხი' : state.activeCat)) + ' (' + list.length + ')';

    var html = '';
    var limit = Math.min(list.length, 250);
    for (var i = 0; i < limit; i++) {
      var ch = list[i];
      var gIdx = state.channels.indexOf(ch);
      var cls = gIdx === state.playingChannelIdx ? 'ch-row-btn playing' : 'ch-row-btn';
      html += '<button class="' + cls + '" data-gidx="' + gIdx + '" tabindex="0">' +
        '<span class="ch-num">' + (i + 1) + '</span>' +
        '<img class="ch-logo" src="' + esc(ch.logo || '../icon.png') + '" onerror="this.src=\'../icon.png\'" alt="">' +
        '<span class="ch-title">' + esc(ch.name) + '</span>' +
        '</button>';
    }
    var box = $('tv-channels-list');
    box.innerHTML = html || '<div style="padding:20px;color:#94a3b8;">არხები ვერ მოიძებნა</div>';

    var btns = box.querySelectorAll('.ch-row-btn');
    for (var b = 0; b < btns.length; b++) {
      btns[b].addEventListener('click', function () {
        var idx = Number(this.getAttribute('data-gidx'));
        if (idx === state.playingChannelIdx) {
          openFullscreenLive(idx, state.archiveSec);
        } else {
          playPreviewChannel(idx, 0);
        }
      });
    }
  }

  function playPreviewChannel(idx, archiveSec) {
    if (idx < 0 || idx >= state.channels.length) return;
    var ch = state.channels[idx];
    state.playingChannelIdx = idx;
    state.archiveSec = archiveSec || 0;

    $('tv-placeholder').style.display = 'none';
    $('tv-spinner').style.display = 'block';
    $('now-ch-name').textContent = ch.name;
    $('now-ch-meta').textContent = archiveSec > 0
      ? ('⏪ არქივი (-' + Math.round(archiveSec / 60) + ' წთ) • ' + ch.group)
      : ('🔴 პირდაპირი ეთერი • ' + ch.group + ' (დააჭირეთ კიდევ ერთხელ სრული ეკრანისთვის)');

    var btns = $('tv-channels-list').querySelectorAll('.ch-row-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('playing', Number(btns[i].getAttribute('data-gidx')) === idx);
    }

    attachStream(tvVideo, buildArchiveUrl(ch.url, archiveSec), true, false);
  }

  tvVideo.addEventListener('playing', function () { $('tv-spinner').style.display = 'none'; });
  tvVideo.addEventListener('waiting', function () { $('tv-spinner').style.display = 'block'; });

  $('btn-tv-full').addEventListener('click', function () {
    if (state.playingChannelIdx >= 0) openFullscreenLive(state.playingChannelIdx, state.archiveSec);
    else if (state.filteredChannels.length) openFullscreenLive(state.channels.indexOf(state.filteredChannels[0]), 0);
  });
  $('preview-box').addEventListener('click', function () {
    if (state.playingChannelIdx >= 0) openFullscreenLive(state.playingChannelIdx, state.archiveSec);
  });
  $('btn-tv-live').addEventListener('click', function () {
    if (state.playingChannelIdx >= 0) playPreviewChannel(state.playingChannelIdx, 0);
  });
  $('btn-tv-back15').addEventListener('click', function () {
    if (state.playingChannelIdx >= 0) playPreviewChannel(state.playingChannelIdx, 900);
  });
  $('btn-tv-back60').addEventListener('click', function () {
    if (state.playingChannelIdx >= 0) playPreviewChannel(state.playingChannelIdx, 3600);
  });

  function toggleEngine() {
    preferredEngine = preferredEngine === 'native' ? 'hls' : 'native';
    updateEngineLabels();
    showToast(preferredEngine === 'native' ? '⚙️ LG Native რეჟიმი' : '⚙️ HLS.js რეჟიმი');
    if (state.isFullscreen && state.lastFsUrl && state.fsMode !== 'iframe') {
      attachStream(fsVideo, state.lastFsUrl, state.lastFsIsHls, true);
    } else if (state.playingChannelIdx >= 0) {
      playPreviewChannel(state.playingChannelIdx, state.archiveSec);
    }
  }
  $('btn-tv-engine').addEventListener('click', toggleEngine);
  $('btn-fs-engine').addEventListener('click', toggleEngine);

  // =====================================================
  // FULLSCREEN PLAYER (LG webOS TRANSPARENT PLANE)
  // =====================================================
  function setFsClass(active) {
    document.documentElement.classList.toggle('fs-active', active);
    document.body.classList.toggle('fs-active', active);
  }

  function showFsOsd(keep) {
    fsOsd.classList.remove('hidden');
    clearTimeout(state.osdTimer);
    if (!keep) {
      state.osdTimer = setTimeout(function () {
        if (!fsVideo.paused && state.fsMode !== 'iframe') fsOsd.classList.add('hidden');
      }, 4500);
    }
  }

  function openFullscreenLive(idx, archiveSec) {
    if (idx < 0 || idx >= state.channels.length) return;
    stopPreviewVideo();
    var ch = state.channels[idx];
    state.playingChannelIdx = idx;
    state.archiveSec = archiveSec || 0;
    state.isFullscreen = true;
    state.fsMode = 'live';

    setFsClass(true);
    fsPlayer.style.display = 'block';
    fsVideo.style.display = 'block';
    fsIframe.style.display = 'none';
    fsIframe.src = 'about:blank';
    $('fs-title').textContent = ch.name;
    $('btn-fs-prev').style.display = 'inline-block';
    $('btn-fs-next').style.display = 'inline-block';
    $('btn-fs-engine').style.display = 'inline-block';
    $('btn-fs-rw').style.display = 'none';
    $('btn-fs-ff').style.display = 'none';
    $('fs-time').textContent = archiveSec > 0 ? ('არქივი -' + Math.round(archiveSec / 60) + ' წთ') : '🔴 LIVE';

    var url = buildArchiveUrl(ch.url, archiveSec);
    state.lastFsUrl = url;
    state.lastFsIsHls = true;
    attachStream(fsVideo, url, true, true);
    showFsOsd(false);
    setTimeout(function () { $('btn-fs-pp').focus(); }, 80);
  }

  function openFullscreenVod(title, url) {
    stopPreviewVideo();
    state.isFullscreen = true;
    state.fsMode = 'vod';

    setFsClass(true);
    fsPlayer.style.display = 'block';
    fsVideo.style.display = 'block';
    fsIframe.style.display = 'none';
    fsIframe.src = 'about:blank';
    $('fs-title').textContent = title;
    $('btn-fs-prev').style.display = 'none';
    $('btn-fs-next').style.display = 'none';
    $('btn-fs-engine').style.display = 'inline-block';
    $('btn-fs-rw').style.display = 'inline-block';
    $('btn-fs-ff').style.display = 'inline-block';

    var isHls = /\.m3u8(\?|$)/i.test(url);
    state.lastFsUrl = url;
    state.lastFsIsHls = isHls;
    attachStream(fsVideo, url, isHls, true);
    showFsOsd(false);
    setTimeout(function () { $('btn-fs-pp').focus(); }, 80);
  }

  function openFullscreenIframe(title, url) {
    stopPreviewVideo();
    destroyHls(true);
    fsVideo.pause();
    fsVideo.removeAttribute('src');
    state.isFullscreen = true;
    state.fsMode = 'iframe';

    setFsClass(true);
    fsPlayer.style.display = 'block';
    fsVideo.style.display = 'none';
    fsIframe.style.display = 'block';
    fsIframe.src = url;
    $('fs-title').textContent = title;
    $('btn-fs-prev').style.display = 'none';
    $('btn-fs-next').style.display = 'none';
    $('btn-fs-engine').style.display = 'none';
    $('btn-fs-rw').style.display = 'none';
    $('btn-fs-ff').style.display = 'none';
    showFsOsd(true);
    setTimeout(function () { $('btn-fs-back').focus(); }, 80);
  }

  function closeFullscreen() {
    destroyHls(true);
    fsVideo.pause();
    fsVideo.removeAttribute('src');
    fsVideo.load();
    fsIframe.src = 'about:blank';
    fsIframe.style.display = 'none';
    fsPlayer.style.display = 'none';
    setFsClass(false);
    state.isFullscreen = false;
    state.fsMode = null;
    if (state.tab === 'tv' && state.playingChannelIdx >= 0) {
      playPreviewChannel(state.playingChannelIdx, state.archiveSec);
    }
  }

  $('btn-fs-back').addEventListener('click', closeFullscreen);
  $('btn-fs-pp').addEventListener('click', function () {
    if (fsVideo.paused) { fsVideo.play().catch(function () {}); $('btn-fs-pp').textContent = '⏸ პაუზა'; }
    else { fsVideo.pause(); $('btn-fs-pp').textContent = '▶️ გაგრძელება'; }
    showFsOsd(false);
  });
  $('btn-fs-rw').addEventListener('click', function () { fsVideo.currentTime = Math.max(0, fsVideo.currentTime - 15); showFsOsd(false); });
  $('btn-fs-ff').addEventListener('click', function () { fsVideo.currentTime = Math.min(fsVideo.duration || fsVideo.currentTime + 15, fsVideo.currentTime + 15); showFsOsd(false); });
  $('btn-fs-prev').addEventListener('click', function () {
    if (!state.channels.length) return;
    openFullscreenLive((state.playingChannelIdx - 1 + state.channels.length) % state.channels.length, 0);
  });
  $('btn-fs-next').addEventListener('click', function () {
    if (!state.channels.length) return;
    openFullscreenLive((state.playingChannelIdx + 1) % state.channels.length, 0);
  });

  fsVideo.addEventListener('timeupdate', function () {
    if (state.fsMode === 'vod') {
      $('fs-time').textContent = fmtTime(fsVideo.currentTime) + ' / ' + fmtTime(fsVideo.duration);
    }
  });
  fsPlayer.addEventListener('mousemove', function () { if (state.fsMode !== 'iframe') showFsOsd(false); });

  // =====================================================
  // MOVIES, SERIES, SPIN & SEARCH
  // =====================================================
  function normalizeLocal(m) {
    return {
      id: String(m.id),
      tmdbId: m.tmdbId ? String(m.tmdbId) : (/^\d+$/.test(String(m.id)) ? String(m.id) : ''),
      mediaType: m.category === 'SERIES' ? 'tv' : 'movie',
      title: m.title || 'უსათაურო',
      year: m.year || '',
      rating: m.rating || '7.5',
      overview: m.overview || '',
      poster: m.poster || '../icon.png',
      category: m.category || 'ALL',
      streams: Array.isArray(m.streams) ? m.streams : [],
      embedUrl: m.embedUrl || '',
      okVideoId: m.okVideoId || ''
    };
  }

  function normalizeTmdb(x, forcedType) {
    var mt = forcedType || x.media_type || (x.first_air_date ? 'tv' : 'movie');
    var ds = x.release_date || x.first_air_date || '';
    return {
      id: 'tmdb_' + mt + '_' + x.id,
      tmdbId: String(x.id),
      mediaType: mt,
      title: x.title || x.name || x.original_title || 'უსათაურო',
      year: ds ? ds.slice(0, 4) : '',
      rating: x.vote_average ? Number(x.vote_average).toFixed(1) : '7.0',
      overview: x.overview || '',
      poster: x.poster_path ? (IMG_W500 + x.poster_path) : '../icon.png',
      streams: [],
      embedUrl: ''
    };
  }

  function renderPosters(container, items) {
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var m = items[i];
      html += '<button class="poster-card" data-idx="' + i + '" tabindex="0">' +
        '<img src="' + esc(m.poster || '../icon.png') + '" onerror="this.src=\'../icon.png\'" alt="">' +
        '<div class="poster-card-body">' +
        '<div class="poster-card-title">' + esc(m.title) + '</div>' +
        '<div class="poster-card-sub">' + esc(m.year || 'HD') + ' • ⭐ ' + esc(m.rating) + '</div>' +
        '</div></button>';
    }
    container.innerHTML = html || '<div style="padding:30px;font-size:18px;color:#94a3b8;">ფილმები ვერ მოიძებნა</div>';
    var cards = container.querySelectorAll('.poster-card');
    for (var c = 0; c < cards.length; c++) {
      cards[c].addEventListener('click', function () {
        openMovieModal(items[Number(this.getAttribute('data-idx'))]);
      });
    }
  }

  function loadMovies(cat) {
    var grid = $('movies-grid');
    if (cat === 'TMDB_TRENDING') {
      grid.innerHTML = '<div style="padding:30px;font-size:18px;color:#94a3b8;">იტვირთება...</div>';
      fetch(TMDB_BASE + '/trending/movie/week?language=ka-GE&api_key=' + TMDB_KEY)
        .then(function (r) { return r.json(); })
        .then(function (d) {
          state.moviesItems = (d.results || []).filter(function (x) { return !!x.poster_path; }).map(function (x) { return normalizeTmdb(x, 'movie'); });
          renderPosters(grid, state.moviesItems);
        });
      return;
    }
    var list = LOCAL_CATALOG.map(normalizeLocal).filter(function (m) { return m.mediaType !== 'tv'; });
    if (cat !== 'GEO_ALL') {
      var flt = list.filter(function (m) { return String(m.category).toUpperCase().indexOf(cat) >= 0; });
      if (flt.length) list = flt;
    }
    state.moviesItems = list;
    renderPosters(grid, list);
  }

  function loadSeries(cat) {
    var grid = $('series-grid');
    if (cat === 'GEO_SERIES') {
      var loc = LOCAL_CATALOG.map(normalizeLocal).filter(function (m) { return m.mediaType === 'tv'; });
      if (loc.length) { state.seriesItems = loc; renderPosters(grid, loc); return; }
      cat = 'trending';
    }
    grid.innerHTML = '<div style="padding:30px;font-size:18px;color:#94a3b8;">იტვირთება...</div>';
    var ep = GENRE_ID[cat]
      ? ('/discover/tv?with_genres=' + GENRE_ID[cat] + '&sort_by=popularity.desc&language=ka-GE')
      : '/trending/tv/week?language=ka-GE';
    fetch(TMDB_BASE + ep + '&api_key=' + TMDB_KEY)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        state.seriesItems = (d.results || []).filter(function (x) { return !!x.poster_path; }).map(function (x) { return normalizeTmdb(x, 'tv'); });
        renderPosters(grid, state.seriesItems);
      });
  }

  var mCats = $('movies-cats').querySelectorAll('.cat-btn');
  for (var mc = 0; mc < mCats.length; mc++) {
    mCats[mc].addEventListener('click', function () {
      for (var x = 0; x < mCats.length; x++) mCats[x].classList.remove('active');
      this.classList.add('active');
      loadMovies(this.getAttribute('data-cat'));
    });
  }

  var sCats = $('series-cats').querySelectorAll('.cat-btn');
  for (var sc = 0; sc < sCats.length; sc++) {
    sCats[sc].addEventListener('click', function () {
      for (var x = 0; x < sCats.length; x++) sCats[x].classList.remove('active');
      this.classList.add('active');
      loadSeries(this.getAttribute('data-cat'));
    });
  }

  // Spin
  var spBtns = $('spin-genres').querySelectorAll('.cat-btn');
  for (var sp = 0; sp < spBtns.length; sp++) {
    spBtns[sp].addEventListener('click', function () {
      for (var x = 0; x < spBtns.length; x++) spBtns[x].classList.remove('active');
      this.classList.add('active');
      state.spinGenre = this.getAttribute('data-genre');
    });
  }

  $('btn-spin-go').addEventListener('click', function () {
    var pool = LOCAL_CATALOG.map(normalizeLocal).filter(function (m) { return m.mediaType !== 'tv'; });
    if (state.spinGenre !== 'ALL') {
      var flt = pool.filter(function (m) { return String(m.category).toUpperCase().indexOf(state.spinGenre) >= 0; });
      if (flt.length >= 4) pool = flt;
    }
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    renderPosters($('spin-grid'), pool.slice(0, 4));
  });

  // Search
  function doSearch() {
    var q = $('search-input').value.trim().toLowerCase();
    if (!q) return;
    var chHits = state.channels.filter(function (c) { return c.name.toLowerCase().indexOf(q) >= 0; }).slice(0, 15);
    var chHtml = '';
    for (var i = 0; i < chHits.length; i++) {
      var gIdx = state.channels.indexOf(chHits[i]);
      chHtml += '<button class="search-ch-chip" data-gidx="' + gIdx + '" tabindex="0">📺 ' + esc(chHits[i].name) + '</button>';
    }
    $('search-results-channels').innerHTML = chHtml;
    var chBtns = $('search-results-channels').querySelectorAll('.search-ch-chip');
    for (var b = 0; b < chBtns.length; b++) {
      chBtns[b].addEventListener('click', function () {
        openFullscreenLive(Number(this.getAttribute('data-gidx')), 0);
      });
    }

    var mHits = LOCAL_CATALOG.map(normalizeLocal).filter(function (m) { return m.title.toLowerCase().indexOf(q) >= 0; });
    renderPosters($('search-results-movies'), mHits);
  }
  $('btn-search-go').addEventListener('click', doSearch);
  $('search-input').addEventListener('keydown', function (e) { if (e.keyCode === 13) doSearch(); });

  // Movie Modal
  function openMovieModal(item) {
    if (!item) return;
    state.modalItem = item;
    var srcs = [];
    if (item.streams && item.streams.length) {
      for (var i = 0; i < item.streams.length; i++) {
        if (item.streams[i].url) srcs.push({ label: item.streams[i].label || 'HD', url: item.streams[i].url, mode: 'vod' });
      }
    }
    if (item.okVideoId) srcs.push({ label: '🇬🇪 OK.ru', url: 'https://ok.ru/videoembed/' + item.okVideoId + '?autoplay=1', mode: 'iframe' });
    if (item.embedUrl) srcs.push({ label: '🌐 Embed', url: item.embedUrl, mode: 'iframe' });
    if (item.tmdbId) {
      var tp = item.mediaType === 'tv' ? 'tv' : 'movie';
      srcs.push({ label: '🌍 VidSrc HD', url: 'https://vidsrc.xyz/embed/' + tp + '/' + item.tmdbId, mode: 'iframe' });
    }
    state.modalSources = srcs;
    state.modalSourceIdx = 0;

    $('m-poster').src = item.poster || '../icon.png';
    $('m-title').textContent = item.title;
    $('m-meta').textContent = (item.year || 'HD') + ' • ⭐ ' + (item.rating || '7.5');
    $('m-desc').textContent = item.overview || '';

    var sHtml = '';
    for (var s = 0; s < srcs.length; s++) {
      sHtml += '<button class="' + (s === 0 ? 'btn-red' : 'btn-dark') + '" data-sidx="' + s + '" tabindex="0">' + esc(srcs[s].label) + '</button>';
    }
    $('m-sources').innerHTML = sHtml || '<span style="color:#94a3b8;">წყარო ვერ მოიძებნა</span>';
    var sBtns = $('m-sources').querySelectorAll('button');
    for (var sb = 0; sb < sBtns.length; sb++) {
      sBtns[sb].addEventListener('click', function () {
        state.modalSourceIdx = Number(this.getAttribute('data-sidx'));
        for (var z = 0; z < sBtns.length; z++) sBtns[z].className = z === state.modalSourceIdx ? 'btn-red' : 'btn-dark';
      });
    }

    movieModal.style.display = 'block';
    setTimeout(function () { $('btn-m-play').focus(); }, 60);
  }

  $('btn-m-close').addEventListener('click', function () { movieModal.style.display = 'none'; });
  $('btn-m-play').addEventListener('click', function () {
    var src = state.modalSources[state.modalSourceIdx];
    if (!src) return showToast('წყარო ვერ მოიძებნა');
    var title = state.modalItem.title;
    movieModal.style.display = 'none';
    if (src.mode === 'iframe') openFullscreenIframe(title, src.url);
    else openFullscreenVod(title, src.url);
  });

  // =====================================================
  // LG webOS REMOTE KEYS & SPATIAL NAVIGATION
  // =====================================================
  function moveFocus(dir) {
    var root = state.isFullscreen ? fsOsd : (movieModal.style.display === 'block' ? movieModal : $('app'));
    var all = root.querySelectorAll('button, input');
    var list = [];
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) list.push(all[i]);
    }
    if (!list.length) return;
    var active = document.activeElement;
    if (!active || !root.contains(active)) { list[0].focus(); return; }

    var a = active.getBoundingClientRect();
    var ax = a.left + a.width / 2;
    var ay = a.top + a.height / 2;
    var best = null;
    var bestScore = 1e9;

    for (var j = 0; j < list.length; j++) {
      if (list[j] === active) continue;
      var b = list[j].getBoundingClientRect();
      var dx = (b.left + b.width / 2) - ax;
      var dy = (b.top + b.height / 2) - ay;
      if (dir === 'right' && dx <= 10) continue;
      if (dir === 'left' && dx >= -10) continue;
      if (dir === 'down' && dy <= 10) continue;
      if (dir === 'up' && dy >= -10) continue;
      var p = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      var s = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      var score = p + s * 2.5;
      if (score < bestScore) { bestScore = score; best = list[j]; }
    }
    if (best) {
      best.focus();
      if (best.scrollIntoView) best.scrollIntoView({ block: 'nearest' });
    }
  }

  document.addEventListener('keydown', function (e) {
    var code = e.keyCode || e.which;
    var isInput = document.activeElement && document.activeElement.tagName === 'INPUT';

    if (code === 461 || code === 10009 || code === 27 || (code === 8 && !isInput)) {
      e.preventDefault();
      if (state.isFullscreen) closeFullscreen();
      else if (movieModal.style.display === 'block') movieModal.style.display = 'none';
      return;
    }

    if (state.isFullscreen && state.fsMode !== 'iframe') {
      showFsOsd(false);
      if (code === 415 || code === 19 || code === 32) { e.preventDefault(); $('btn-fs-pp').click(); return; }
      if (code === 427 || code === 33) { e.preventDefault(); $('btn-fs-next').click(); return; }
      if (code === 428 || code === 34) { e.preventDefault(); $('btn-fs-prev').click(); return; }
    }

    if (isInput && (code === 37 || code === 39)) return;
    if (code === 37) { e.preventDefault(); moveFocus('left'); }
    else if (code === 38) { e.preventDefault(); moveFocus('up'); }
    else if (code === 39) { e.preventDefault(); moveFocus('right'); }
    else if (code === 40) { e.preventDefault(); moveFocus('down'); }
  });

  // Boot
  selectPlaylist('1');
  if (PLAYLIST_1.length) {
    setTimeout(function () { playPreviewChannel(0, 0); }, 400);
  }
})();
