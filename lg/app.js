(function () {
  'use strict';

  const TMDB_KEY = '844dba0bfd8f3a4f3799f6130ef9e335';
  const TMDB_BASE = 'https://api.themoviedb.org/3';
  const IMG_W500 = 'https://image.tmdb.org/t/p/w500';
  const SECOND_PLAYLIST_URL = 'https://raw.githubusercontent.com/slava-67/TV/refs/heads/IPTV/provayder.m3u';
  const FAV_KEY = 'nextx_lg_favorites_v1';

  const PLAYLIST_1 = (typeof ALL_BEKA_CHANNELS !== 'undefined' && Array.isArray(ALL_BEKA_CHANNELS))
    ? ALL_BEKA_CHANNELS.map((c, i) => ({
        id: i + 1,
        name: c.name || ('არხი ' + (i + 1)),
        group: c.group || '🇬🇪 ქართული არხები',
        logo: c.logo || '',
        url: c.url || ''
      })).filter((c) => c.url)
    : [];

  const LOCAL_CATALOG = (typeof window.LOCAL_MOVIES !== 'undefined' && Array.isArray(window.LOCAL_MOVIES))
    ? window.LOCAL_MOVIES
    : ((typeof ALL_NEXTX_MOVIES !== 'undefined' && Array.isArray(ALL_NEXTX_MOVIES)) ? ALL_NEXTX_MOVIES : []);

  const GENRE_ID = {
    ACTION: 28,
    COMEDY: 35,
    DRAMA: 18,
    SCIFI: 878,
    ANIMATION: 16,
    ROMANCE: 10749,
    action: 10759,
    comedy: 35,
    drama: 18,
    scifi: 10765
  };

  const state = {
    activeTab: 'live',
    activePlaylist: '1',
    playlist2Cache: null,
    channels: PLAYLIST_1,
    activeGroup: 'ALL',
    moviesCat: 'GEO_ALL',
    moviesPage: 1,
    moviesItems: [],
    seriesCat: 'GEO_SERIES',
    seriesPage: 1,
    seriesItems: [],
    spinGenre: 'ALL',
    modalItem: null,
    modalSources: [],
    selectedSourceIdx: 0,
    playerMode: null, // 'live' | 'vod' | 'iframe'
    currentChannelIdx: -1,
    currentLiveArchiveSec: 0,
    hls: null,
    osdTimer: null
  };

  const $ = (id) => document.getElementById(id);
  const videoEl = $('video-el');
  const iframeEl = $('iframe-el');
  const btnIframeBack = $('btn-iframe-back');
  const playerOverlay = $('player-overlay');
  const playerOsd = $('player-osd');
  const playerSpinner = $('player-spinner');
  const playerDrawer = $('player-drawer');
  const detailModal = $('detail-modal');

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function updateClock() {
    const d = new Date();
    $('clock-display').textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  updateClock();
  setInterval(updateClock, 15000);

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  // Favorites
  function getFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch { return []; }
  }
  function isFavorite(id) {
    return getFavorites().some((x) => String(x.id) === String(id));
  }
  function toggleFavorite(item) {
    const favs = getFavorites();
    const idx = favs.findIndex((x) => String(x.id) === String(item.id));
    if (idx >= 0) {
      favs.splice(idx, 1);
      showToast('წაიშალა რჩეულებიდან');
    } else {
      favs.unshift(item);
      showToast('❤️ დაემატა რჩეულებში');
    }
    localStorage.setItem(FAV_KEY, JSON.stringify(favs));
    if (state.activeTab === 'favorites') renderFavorites();
  }

  // M3U Parser for Playlist 2
  function parseM3u(text) {
    const lines = String(text || '').split(/\r?\n/);
    const out = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const logoM = line.match(/tvg-logo="([^"]*)"/i);
        const grpM = line.match(/group-title="([^"]*)"/i);
        const cIdx = line.lastIndexOf(',');
        cur = {
          id: out.length + 1,
          name: cIdx >= 0 ? line.slice(cIdx + 1).trim() : ('არხი ' + (out.length + 1)),
          group: (grpM && grpM[1].trim()) || 'საერთო IPTV',
          logo: (logoM && logoM[1].trim()) || '',
          url: ''
        };
      } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
        if (cur) {
          cur.url = line;
          out.push(cur);
          cur = null;
        } else {
          out.push({ id: out.length + 1, name: 'არხი ' + (out.length + 1), group: 'საერთო IPTV', logo: '', url: line });
        }
      }
    }
    return out;
  }

  // Tabs
  const TAB_META = {
    live: ['📺 პირდაპირი ეთერი', 'ფლეილისტი 1 (VIP) და ფლეილისტი 2 (საერთო IPTV)'],
    movies: ['🎬 ფილმები', 'ქართული კინო და მსოფლიო ფილმები HD ხარისხით'],
    series: ['🍿 სერიალები', 'სერიალების კატალოგი'],
    spin: ['🎰 სპინ-რულეტკა', 'აირჩიე ჟანრი, დაატრიალე სპინი და ჩართე 4 რეკომენდებული ფილმიდან ერთ-ერთი'],
    search: ['🔍 ძებნა', 'მოძებნე ტელეარხები, ფილმები და სერიალები'],
    favorites: ['❤️ რჩეულები', 'შენახული ფილმები და სერიალები']
  };

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-view').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + tab));
    const meta = TAB_META[tab] || ['NextX TV', ''];
    $('view-title').textContent = meta[0];
    $('view-subtitle').textContent = meta[1];

    if (tab === 'movies' && !state.moviesItems.length) loadMovies(state.moviesCat, 1, false);
    if (tab === 'series' && !state.seriesItems.length) loadSeries(state.seriesCat, 1, false);
    if (tab === 'favorites') renderFavorites();
    if (tab === 'search') setTimeout(() => $('search-input').focus(), 80);
  }

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  function toggleFullscreen() {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    } else {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
  }
  $('btn-fullscreen').addEventListener('click', toggleFullscreen);
  $('btn-player-fs').addEventListener('click', toggleFullscreen);

  // =====================================================
  // LIVE TV (PLAYLIST 1 + PLAYLIST 2)
  // =====================================================
  async function selectLivePlaylist(plId) {
    state.activePlaylist = String(plId);
    state.activeGroup = 'ALL';
    $('live-playlists').querySelectorAll('.pill').forEach((b) => b.classList.toggle('active', b.dataset.pl === state.activePlaylist));

    if (state.activePlaylist === '1') {
      state.channels = PLAYLIST_1;
      $('view-subtitle').textContent = `ფლეილისტი 1: ბექას VIP • ${state.channels.length} არხი`;
      renderLiveGroups();
      renderLiveChannels();
      return;
    }

    if (state.playlist2Cache && state.playlist2Cache.length) {
      state.channels = state.playlist2Cache;
      $('view-subtitle').textContent = `ფლეილისტი 2: საერთო IPTV • ${state.channels.length} არხი`;
      renderLiveGroups();
      renderLiveChannels();
      return;
    }

    $('live-grid').innerHTML = '<div class="empty-box">მეორე ფლეილისტის ჩატვირთვა...</div>';
    $('live-groups').innerHTML = '';
    try {
      const resp = await fetch(SECOND_PLAYLIST_URL);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const txt = await resp.text();
      const parsed = parseM3u(txt);
      state.playlist2Cache = parsed;
      state.channels = parsed;
      $('view-subtitle').textContent = `ფლეილისტი 2: საერთო IPTV • ${state.channels.length} არხი`;
      renderLiveGroups();
      renderLiveChannels();
    } catch (err) {
      $('live-grid').innerHTML = `<div class="empty-box">მეორე ფლეილისტი ვერ ჩაიტვირთა: ${escapeHtml(err.message)}</div>`;
    }
  }

  $('live-playlists').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => selectLivePlaylist(btn.dataset.pl));
  });

  const SMART_PL2_CATS = [
    {
      key: 'SMART_UFC',
      label: '🥊 UFC / MMA / Боец',
      match: (c) => /боец|бокс|ufc|mma|fight|удар|udar|мма|бой/i.test(c.name)
    },
    {
      key: 'SMART_FOOTBALL',
      label: '⚽ ფეხბურთი & Setanta',
      match: (c) => /футбол|football|setanta|матч!\s*премьер|матч\s*тв|матч!\s*арена|eleven\s*sports|bein|tnt\s*sports/i.test(c.name)
    },
    {
      key: 'SMART_SPORTS',
      label: '🏆 ყველა სპორტი',
      match: (c) => /боец|бокс|ufc|mma|fight|удар|матч|спорт|sport|setanta|eurosport|футбол|football|хоккей|кхл|khl|теннис|viasat\s*sport|extreme/i.test(c.name + ' ' + c.group)
    },
    {
      key: 'SMART_CINEMA',
      label: '🎬 კინო & სერიალები',
      match: (c) => /кино|kino|film|cinema|tv1000|hbo|amedia|комедия|боевик|фантастика/i.test(c.name + ' ' + c.group)
    }
  ];

  function renderLiveGroups() {
    const counts = new Map();
    for (const c of state.channels) counts.set(c.group, (counts.get(c.group) || 0) + 1);

    let groups = [];
    if (state.activePlaylist === '2') {
      for (const sc of SMART_PL2_CATS) {
        const cnt = state.channels.filter(sc.match).length;
        if (cnt > 0) groups.push({ name: sc.key, label: `${sc.label} (${cnt})` });
      }
      groups.push({ name: 'ALL', label: `ყველა (${state.channels.length})` });
      groups = groups.concat(
        Array.from(counts.entries())
          .slice(0, 10)
          .map(([name, count]) => ({ name, label: `${name} (${count})` }))
      );
    } else {
      groups = [{ name: 'ALL', label: `ყველა (${state.channels.length})` }].concat(
        Array.from(counts.entries())
          .slice(0, 14)
          .map(([name, count]) => ({ name, label: `${name} (${count})` }))
      );
    }

    const wrap = $('live-groups');
    wrap.innerHTML = groups
      .map((g) => `<button class="pill ${state.activeGroup === g.name ? 'active' : ''}" data-group="${escapeHtml(g.name)}" tabindex="0">${escapeHtml(g.label)}</button>`)
      .join('');
    wrap.querySelectorAll('.pill').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeGroup = b.dataset.group;
        renderLiveGroups();
        renderLiveChannels();
      });
    });
  }

  function renderLiveChannels() {
    const smartCat = SMART_PL2_CATS.find((sc) => sc.key === state.activeGroup);
    const list = smartCat
      ? state.channels.filter(smartCat.match)
      : (state.activeGroup === 'ALL' ? state.channels : state.channels.filter((c) => c.group === state.activeGroup));
    const grid = $('live-grid');
    if (!list.length) {
      grid.innerHTML = '<div class="empty-box">არხები ვერ მოიძებნა</div>';
      return;
    }
    const maxShow = list.slice(0, 250);
    grid.innerHTML = maxShow
      .map((ch) => {
        const idx = state.channels.indexOf(ch);
        return `
          <button class="channel-card" data-ch-idx="${idx}" tabindex="0">
            <img class="channel-logo" src="${escapeHtml(ch.logo || '../icon.png')}" onerror="this.src='../icon.png'" alt="">
            <div class="channel-info">
              <div class="channel-name">${escapeHtml(ch.name)}</div>
              <div class="channel-group">${escapeHtml(ch.group)}</div>
              <span class="channel-badge">🔴 LIVE</span>
            </div>
          </button>`;
      })
      .join('');
    grid.querySelectorAll('.channel-card').forEach((card) => {
      card.addEventListener('click', () => playLiveChannel(Number(card.dataset.chIdx), 0));
    });
  }

  // =====================================================
  // MOVIES & SERIES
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
    const mediaType = forcedType || x.media_type || (x.first_air_date ? 'tv' : 'movie');
    const dateStr = x.release_date || x.first_air_date || '';
    return {
      id: 'tmdb_' + mediaType + '_' + x.id,
      tmdbId: String(x.id),
      mediaType,
      title: x.title || x.name || x.original_title || x.original_name || 'უსათაურო',
      year: dateStr ? dateStr.slice(0, 4) : '',
      rating: x.vote_average ? Number(x.vote_average).toFixed(1) : '7.0',
      overview: x.overview || '',
      poster: x.poster_path ? (IMG_W500 + x.poster_path) : '../icon.png',
      streams: [],
      embedUrl: ''
    };
  }

  async function fetchTmdb(path) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await fetch(`${TMDB_BASE}${path}${sep}api_key=${TMDB_KEY}`);
    if (!r.ok) throw new Error('TMDB HTTP ' + r.status);
    return r.json();
  }

  async function loadMovies(cat, page, append) {
    state.moviesCat = cat;
    state.moviesPage = page;
    const grid = $('movies-grid');
    if (cat === 'TMDB_TRENDING') {
      $('movies-more-wrap').style.display = 'flex';
      if (!append) grid.innerHTML = '<div class="empty-box">იტვირთება...</div>';
      try {
        const data = await fetchTmdb(`/trending/movie/week?language=ka-GE&page=${page}`);
        const items = (data.results || []).filter((x) => x.poster_path).map((x) => normalizeTmdb(x, 'movie'));
        state.moviesItems = append ? state.moviesItems.concat(items) : items;
        renderPosterGrid(grid, state.moviesItems);
      } catch (err) {
        if (!append) grid.innerHTML = `<div class="empty-box">შეცდომა: ${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    $('movies-more-wrap').style.display = 'none';
    let list = LOCAL_CATALOG.map(normalizeLocal).filter((m) => m.mediaType !== 'tv');
    if (cat !== 'GEO_ALL') {
      const filtered = list.filter((m) => String(m.category || '').toUpperCase().includes(cat));
      if (filtered.length) list = filtered;
    }
    state.moviesItems = list;
    renderPosterGrid(grid, state.moviesItems);
  }

  async function loadSeries(cat, page, append) {
    state.seriesCat = cat;
    state.seriesPage = page;
    const grid = $('series-grid');
    if (cat === 'GEO_SERIES') {
      $('series-more-wrap').style.display = 'none';
      const localSeries = LOCAL_CATALOG.map(normalizeLocal).filter((m) => m.mediaType === 'tv');
      if (localSeries.length) {
        state.seriesItems = localSeries;
        renderPosterGrid(grid, state.seriesItems);
        return;
      }
      cat = 'trending';
    }

    $('series-more-wrap').style.display = 'flex';
    if (!append) grid.innerHTML = '<div class="empty-box">იტვირთება...</div>';
    try {
      let endpoint = `/trending/tv/week?language=ka-GE&page=${page}`;
      if (cat === 'top_rated') endpoint = `/tv/top_rated?language=ka-GE&page=${page}`;
      else if (GENRE_ID[cat]) endpoint = `/discover/tv?with_genres=${GENRE_ID[cat]}&sort_by=popularity.desc&language=ka-GE&page=${page}`;
      const data = await fetchTmdb(endpoint);
      const items = (data.results || []).filter((x) => x.poster_path).map((x) => normalizeTmdb(x, 'tv'));
      state.seriesItems = append ? state.seriesItems.concat(items) : items;
      renderPosterGrid(grid, state.seriesItems);
    } catch (err) {
      if (!append) grid.innerHTML = `<div class="empty-box">შეცდომა: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderPosterGrid(container, items) {
    if (!items.length) {
      container.innerHTML = '<div class="empty-box">ფილმები ვერ მოიძებნა</div>';
      return;
    }
    container.innerHTML = items
      .map(
        (m, i) => `
      <button class="poster-card" data-idx="${i}" tabindex="0">
        <div class="poster-img-wrap">
          <img src="${escapeHtml(m.poster || '../icon.png')}" onerror="this.src='../icon.png'" alt="">
          ${m.year ? `<span class="poster-year">${escapeHtml(m.year)}</span>` : ''}
          <span class="poster-rating">⭐ ${escapeHtml(m.rating)}</span>
        </div>
        <div class="poster-title">${escapeHtml(m.title)}</div>
      </button>`
      )
      .join('');
    container.querySelectorAll('.poster-card').forEach((card) => {
      card.addEventListener('click', () => {
        const item = items[Number(card.dataset.idx)];
        if (item) openDetailModal(item);
      });
    });
  }

  $('movie-cats').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('movie-cats').querySelectorAll('.pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      loadMovies(btn.dataset.cat, 1, false);
    });
  });

  $('series-cats').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('series-cats').querySelectorAll('.pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      loadSeries(btn.dataset.cat, 1, false);
    });
  });

  $('btn-movies-more').addEventListener('click', () => loadMovies(state.moviesCat, state.moviesPage + 1, true));
  $('btn-series-more').addEventListener('click', () => loadSeries(state.seriesCat, state.seriesPage + 1, true));

  // Spin Wheel
  $('spin-genres').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('spin-genres').querySelectorAll('.pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.spinGenre = btn.dataset.genre;
    });
  });

  $('btn-spin-go').addEventListener('click', async () => {
    const status = $('spin-status');
    const grid = $('spin-results');
    status.textContent = '🎰 ბორბალი ტრიალებს... ვარჩევთ 4 ფილმს!';
    grid.innerHTML = '';

    let pool = LOCAL_CATALOG.map(normalizeLocal).filter((m) => m.mediaType !== 'tv');
    if (state.spinGenre !== 'ALL') {
      const filtered = pool.filter((m) => String(m.category || '').toUpperCase().includes(state.spinGenre));
      if (filtered.length >= 4) pool = filtered;
      else if (GENRE_ID[state.spinGenre]) {
        try {
          const data = await fetchTmdb(`/discover/movie?with_genres=${GENRE_ID[state.spinGenre]}&sort_by=popularity.desc&language=ka-GE&page=${Math.floor(Math.random() * 3) + 1}`);
          pool = (data.results || []).filter((x) => x.poster_path).map((x) => normalizeTmdb(x, 'movie'));
        } catch {}
      }
    }

    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picks = pool.slice(0, 4);
    setTimeout(() => {
      status.textContent = '✨ აირჩიე 4 რეკომენდებული ფილმიდან ნებისმიერი:';
      renderPosterGrid(grid, picks);
      const first = grid.querySelector('.poster-card');
      if (first) first.focus();
    }, 600);
  });

  // Search
  async function runSearch() {
    const q = $('search-input').value.trim();
    if (!q) return;
    const ql = q.toLowerCase();
    $('search-empty').style.display = 'none';

    const matchedCh = state.channels.filter((c) => c.name.toLowerCase().includes(ql));
    const liveSec = $('search-live-section');
    const liveGrid = $('search-live-grid');
    if (matchedCh.length) {
      liveSec.style.display = 'block';
      liveGrid.innerHTML = matchedCh
        .slice(0, 12)
        .map((ch) => {
          const idx = state.channels.indexOf(ch);
          return `<button class="channel-card" data-ch-idx="${idx}" tabindex="0">
            <img class="channel-logo" src="${escapeHtml(ch.logo || '../icon.png')}" onerror="this.src='../icon.png'" alt="">
            <div class="channel-info"><div class="channel-name">${escapeHtml(ch.name)}</div><div class="channel-group">${escapeHtml(ch.group)}</div></div>
          </button>`;
        })
        .join('');
      liveGrid.querySelectorAll('.channel-card').forEach((card) => {
        card.addEventListener('click', () => playLiveChannel(Number(card.dataset.chIdx), 0));
      });
    } else {
      liveSec.style.display = 'none';
    }

    const localHits = LOCAL_CATALOG.map(normalizeLocal).filter((m) => m.title.toLowerCase().includes(ql));
    let tmdbHits = [];
    try {
      const data = await fetchTmdb(`/search/multi?query=${encodeURIComponent(q)}&language=ka-GE&include_adult=false`);
      tmdbHits = (data.results || []).filter((x) => x.media_type !== 'person' && x.poster_path).map((x) => normalizeTmdb(x));
    } catch {}

    const combined = localHits.concat(tmdbHits);
    const vodSec = $('search-vod-section');
    const vodGrid = $('search-vod-grid');
    if (combined.length) {
      vodSec.style.display = 'block';
      renderPosterGrid(vodGrid, combined);
    } else {
      vodSec.style.display = 'none';
      if (!matchedCh.length) {
        $('search-empty').textContent = 'ვერაფერი მოიძებნა: ' + q;
        $('search-empty').style.display = 'block';
      }
    }
  }
  $('btn-search-go').addEventListener('click', runSearch);
  $('search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });

  function renderFavorites() {
    const favs = getFavorites();
    $('fav-empty').style.display = favs.length ? 'none' : 'block';
    renderPosterGrid($('fav-grid'), favs);
  }

  // =====================================================
  // DETAIL MODAL
  // =====================================================
  function buildSourcesForItem(item) {
    const list = [];
    if (Array.isArray(item.streams)) {
      for (const s of item.streams) {
        if (s.url) list.push({ label: s.label || s.quality || 'HD Video', url: s.url, mode: 'video' });
      }
    }
    if (item.okVideoId) {
      list.push({ label: '🇬🇪 OK.ru პლეერი', url: `https://ok.ru/videoembed/${item.okVideoId}?autoplay=1`, mode: 'iframe' });
    }
    if (item.embedUrl) {
      list.push({ label: '🌐 სერვერი (Embed)', url: item.embedUrl, mode: 'iframe' });
    }
    if (item.tmdbId) {
      const type = item.mediaType === 'tv' ? 'tv' : 'movie';
      list.push({ label: '🌍 VidSrc HD (ENG)', url: `https://vidsrc.xyz/embed/${type}/${item.tmdbId}`, mode: 'iframe' });
      list.push({ label: '🌍 VidLink HD', url: `https://vidlink.pro/${type}/${item.tmdbId}${type === 'tv' ? '/1/1' : ''}`, mode: 'iframe' });
    }
    return list;
  }

  function openDetailModal(item) {
    state.modalItem = item;
    state.modalSources = buildSourcesForItem(item);
    state.selectedSourceIdx = 0;

    $('modal-poster').src = item.poster || '../icon.png';
    $('modal-title').textContent = item.title;
    $('modal-year').textContent = item.year || 'HD';
    $('modal-rating').textContent = '⭐ ' + (item.rating || '7.5');
    $('modal-type').textContent = item.mediaType === 'tv' ? 'სერიალი' : 'ფილმი';
    $('modal-overview').textContent = item.overview || 'აღწერა დროებით მიუწვდომელია.';
    $('btn-modal-fav').textContent = isFavorite(item.id) ? '💔 წაშლა რჩეულებიდან' : '❤️ შენახვა';

    const wrap = $('modal-sources');
    if (!state.modalSources.length) {
      wrap.innerHTML = '<span class="muted">წყარო ვერ მოიძებნა</span>';
    } else {
      wrap.innerHTML = state.modalSources
        .map((s, i) => `<button class="pill ${i === 0 ? 'active' : ''}" data-sidx="${i}" tabindex="0">${escapeHtml(s.label)}</button>`)
        .join('');
      wrap.querySelectorAll('.pill').forEach((b) => {
        b.addEventListener('click', () => {
          state.selectedSourceIdx = Number(b.dataset.sidx);
          wrap.querySelectorAll('.pill').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
        });
      });
    }

    detailModal.classList.add('open');
    detailModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => $('btn-modal-play').focus(), 60);
  }

  function closeDetailModal() {
    detailModal.classList.remove('open');
    detailModal.setAttribute('aria-hidden', 'true');
  }
  $('btn-modal-close').addEventListener('click', closeDetailModal);
  $('btn-modal-fav').addEventListener('click', () => {
    if (!state.modalItem) return;
    toggleFavorite(state.modalItem);
    $('btn-modal-fav').textContent = isFavorite(state.modalItem.id) ? '💔 წაშლა რჩეულებიდან' : '❤️ შენახვა';
  });
  $('btn-modal-play').addEventListener('click', () => {
    const src = state.modalSources[state.selectedSourceIdx];
    if (!src) return showToast('სტრიმი ვერ მოიძებნა');
    const item = state.modalItem;
    closeDetailModal();
    if (src.mode === 'iframe') playIframeSource(item.title, src.url);
    else playVodVideo(item.title, src.url, src.label);
  });

  // =====================================================
  // PLAYER (LG webOS Hardware Video Plane + Native HLS / HLS.js + IFRAME)
  // =====================================================
  const isLgTv = /Web0S|webOS|NetCast|LGE|SmartTV/i.test(navigator.userAgent);
  const canNativeHls = Boolean(videoEl.canPlayType && videoEl.canPlayType('application/vnd.apple.mpegurl'));
  let preferredEngine = (isLgTv && canNativeHls) ? 'native' : 'hls';
  let lastPlayUrl = '';
  let lastPlayIsHls = false;

  function updateEngineButton() {
    const btn = $('btn-player-engine');
    if (btn) btn.textContent = preferredEngine === 'native' ? '⚙️ რეჟიმი: LG Native' : '⚙️ რეჟიმი: HLS.js';
  }
  updateEngineButton();

  function setPlayerActiveClass(active) {
    document.documentElement.classList.toggle('player-active', active);
    document.body.classList.toggle('player-active', active);
  }

  function destroyMedia() {
    if (state.hls) {
      try { state.hls.destroy(); } catch {}
      state.hls = null;
    }
    videoEl.onerror = null;
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
    iframeEl.src = 'about:blank';
    iframeEl.classList.remove('active');
    btnIframeBack.classList.remove('active');
    videoEl.style.display = 'block';
    playerOsd.style.display = 'flex';
  }

  function showOsd(permanent) {
    playerOsd.classList.remove('hidden');
    clearTimeout(state.osdTimer);
    if (!permanent) {
      state.osdTimer = setTimeout(() => {
        if (!playerDrawer.classList.contains('open') && !videoEl.paused) {
          playerOsd.classList.add('hidden');
        }
      }, 4500);
    }
  }

  function startHlsJs(url) {
    const hls = new window.Hls({
      enableWorker: !isLgTv,
      lowLatencyMode: false,
      maxBufferLength: 30,
      fragLoadingTimeOut: 20000
    });
    state.hls = hls;
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      videoEl.play().catch(() => {});
    });
    hls.on(window.Hls.Events.ERROR, (_, data) => {
      if (data.fatal) {
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else {
          playerSpinner.style.display = 'none';
          showToast('ნაკადი ვერ გაიხსნა — სცადეთ „⚙️ რეჟიმი“ გადართვა');
        }
      }
    });
  }

  function startVideoStream(url, isHls) {
    destroyMedia();
    lastPlayUrl = url;
    lastPlayIsHls = Boolean(isHls);
    playerSpinner.style.display = 'flex';
    const looksHls = isHls || /\.m3u8(\?|$)/i.test(url);

    if (looksHls && preferredEngine === 'native' && canNativeHls) {
      videoEl.src = url;
      videoEl.load();
      videoEl.play().catch(() => {});
      videoEl.onerror = () => {
        videoEl.onerror = null;
        if (window.Hls && window.Hls.isSupported()) {
          showToast('გადართვა HLS.js რეჟიმზე...');
          startHlsJs(url);
        }
      };
      return;
    }

    if (looksHls && window.Hls && window.Hls.isSupported()) {
      startHlsJs(url);
    } else {
      videoEl.src = url;
      videoEl.load();
      videoEl.play().catch(() => {});
    }
  }

  const btnEngine = $('btn-player-engine');
  if (btnEngine) {
    btnEngine.addEventListener('click', () => {
      preferredEngine = preferredEngine === 'native' ? 'hls' : 'native';
      updateEngineButton();
      showToast(preferredEngine === 'native' ? 'გადართულია LG Native პლეერზე' : 'გადართულია HLS.js პლეერზე');
      if (lastPlayUrl && state.playerMode !== 'iframe') {
        startVideoStream(lastPlayUrl, lastPlayIsHls);
      }
    });
  }

  function buildArchiveUrl(baseUrl, offsetSec) {
    if (!offsetSec || offsetSec <= 0) return baseUrl;
    const utc = Math.floor(Date.now() / 1000) - offsetSec;
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}utc=${utc}&lutc=${Math.floor(Date.now() / 1000)}`;
  }

  function playLiveChannel(idx, archiveSec) {
    if (idx < 0 || idx >= state.channels.length) return;
    const ch = state.channels[idx];
    state.playerMode = 'live';
    state.currentChannelIdx = idx;
    state.currentLiveArchiveSec = archiveSec || 0;

    setPlayerActiveClass(true);
    playerOverlay.classList.add('open');
    playerOverlay.setAttribute('aria-hidden', 'false');
    $('osd-title').textContent = ch.name;
    $('osd-sub').textContent = archiveSec > 0 ? `⏪ არქივი (-${Math.round(archiveSec / 60)} წთ)` : `🔴 LIVE • ${ch.group}`;

    $('btn-player-channels').style.display = 'inline-flex';
    $('btn-player-archive').style.display = 'inline-flex';
    $('btn-ch-prev').style.display = 'inline-flex';
    $('btn-ch-next').style.display = 'inline-flex';
    $('btn-player-sources').style.display = 'none';
    $('vod-progress-wrap').style.display = 'none';

    startVideoStream(buildArchiveUrl(ch.url, archiveSec), true);
    showOsd(false);
    setTimeout(() => $('btn-playpause').focus(), 80);
  }

  function playVodVideo(title, url, label) {
    state.playerMode = 'vod';
    setPlayerActiveClass(true);
    playerOverlay.classList.add('open');
    playerOverlay.setAttribute('aria-hidden', 'false');
    $('osd-title').textContent = title;
    $('osd-sub').textContent = label || 'HD';

    $('btn-player-channels').style.display = 'none';
    $('btn-player-archive').style.display = 'none';
    $('btn-ch-prev').style.display = 'none';
    $('btn-ch-next').style.display = 'none';
    $('btn-player-sources').style.display = state.modalSources.length > 1 ? 'inline-flex' : 'none';
    $('vod-progress-wrap').style.display = 'flex';

    startVideoStream(url, /\.m3u8(\?|$)/i.test(url));
    showOsd(false);
    setTimeout(() => $('btn-playpause').focus(), 80);
  }

  function playIframeSource(title, url) {
    destroyMedia();
    state.playerMode = 'iframe';
    setPlayerActiveClass(true);
    playerOverlay.classList.add('open');
    playerOverlay.setAttribute('aria-hidden', 'false');
    videoEl.style.display = 'none';
    playerOsd.style.display = 'none';
    playerSpinner.style.display = 'none';
    iframeEl.src = url;
    iframeEl.classList.add('active');
    btnIframeBack.classList.add('active');
    setTimeout(() => btnIframeBack.focus(), 80);
  }

  function closePlayer() {
    closePlayerDrawer();
    destroyMedia();
    setPlayerActiveClass(false);
    playerOverlay.classList.remove('open');
    playerOverlay.setAttribute('aria-hidden', 'true');
    state.playerMode = null;
  }

  videoEl.addEventListener('playing', () => {
    playerSpinner.style.display = 'none';
    $('btn-playpause').textContent = '⏸ პაუზა';
  });
  videoEl.addEventListener('waiting', () => { playerSpinner.style.display = 'flex'; });
  videoEl.addEventListener('pause', () => {
    $('btn-playpause').textContent = '▶️ გაგრძელება';
    showOsd(true);
  });
  videoEl.addEventListener('timeupdate', () => {
    if (state.playerMode !== 'vod') return;
    const dur = videoEl.duration || 0;
    const cur = videoEl.currentTime || 0;
    $('time-cur').textContent = fmtTime(cur);
    $('time-dur').textContent = fmtTime(dur);
    if (dur > 0) $('seek-bar').value = String(Math.round((cur / dur) * 100));
  });
  $('seek-bar').addEventListener('input', () => {
    if (videoEl.duration > 0) videoEl.currentTime = (Number($('seek-bar').value) / 100) * videoEl.duration;
  });

  function togglePlayPause() {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
    showOsd(false);
  }

  $('btn-playpause').addEventListener('click', togglePlayPause);
  $('btn-player-back').addEventListener('click', closePlayer);
  btnIframeBack.addEventListener('click', closePlayer);
  $('btn-rw').addEventListener('click', () => { videoEl.currentTime = Math.max(0, videoEl.currentTime - 15); showOsd(false); });
  $('btn-ff').addEventListener('click', () => { videoEl.currentTime = Math.min(videoEl.duration || videoEl.currentTime + 15, videoEl.currentTime + 15); showOsd(false); });
  $('btn-ch-prev').addEventListener('click', () => {
    if (!state.channels.length) return;
    playLiveChannel((state.currentChannelIdx - 1 + state.channels.length) % state.channels.length, 0);
  });
  $('btn-ch-next').addEventListener('click', () => {
    if (!state.channels.length) return;
    playLiveChannel((state.currentChannelIdx + 1) % state.channels.length, 0);
  });
  playerOverlay.addEventListener('mousemove', () => { if (state.playerMode !== 'iframe') showOsd(false); });

  function openPlayerDrawer(title, items) {
    $('player-drawer-title').textContent = title;
    const list = $('player-drawer-list');
    list.innerHTML = items
      .map((it, i) => `<button class="drawer-item ${it.active ? 'active' : ''}" data-didx="${i}" tabindex="0">${escapeHtml(it.label)}</button>`)
      .join('');
    list.querySelectorAll('.drawer-item').forEach((b) => {
      b.addEventListener('click', () => {
        const it = items[Number(b.dataset.didx)];
        if (it && it.onSelect) it.onSelect();
        closePlayerDrawer();
      });
    });
    playerDrawer.classList.add('open');
    showOsd(true);
    const active = list.querySelector('.drawer-item.active') || list.querySelector('.drawer-item');
    if (active) setTimeout(() => active.focus(), 60);
  }
  function closePlayerDrawer() { playerDrawer.classList.remove('open'); }
  $('btn-drawer-close').addEventListener('click', closePlayerDrawer);

  $('btn-player-channels').addEventListener('click', () => {
    openPlayerDrawer(
      `📺 არხები (${state.channels.length})`,
      state.channels.slice(0, 250).map((ch, idx) => ({
        label: `${idx + 1}. ${ch.name}`,
        active: idx === state.currentChannelIdx,
        onSelect: () => playLiveChannel(idx, 0)
      }))
    );
  });

  $('btn-player-archive').addEventListener('click', () => {
    const presets = [
      { label: '🔴 პირდაპირი ეთერი (LIVE)', sec: 0 },
      { label: '⏪ -15 წუთი', sec: 900 },
      { label: '⏪ -30 წუთი', sec: 1800 },
      { label: '⏪ -1 საათი', sec: 3600 },
      { label: '⏪ -2 საათი', sec: 7200 },
      { label: '⏪ -3 საათი', sec: 10800 },
      { label: '⏪ -6 საათი', sec: 21600 }
    ];
    openPlayerDrawer(
      '⏪ არქივი / გადახვევა',
      presets.map((p) => ({
        label: p.label,
        active: state.currentLiveArchiveSec === p.sec,
        onSelect: () => playLiveChannel(state.currentChannelIdx, p.sec)
      }))
    );
  });

  $('btn-player-sources').addEventListener('click', () => {
    openPlayerDrawer(
      '🌐 სერვერები',
      state.modalSources.map((s, idx) => ({
        label: s.label,
        active: idx === state.selectedSourceIdx,
        onSelect: () => {
          state.selectedSourceIdx = idx;
          if (s.mode === 'iframe') playIframeSource(state.modalItem.title, s.url);
          else playVodVideo(state.modalItem.title, s.url, s.label);
        }
      }))
    );
  });

  // =====================================================
  // LG webOS REMOTE + D-PAD NAVIGATION
  // =====================================================
  function getActiveRoot() {
    if (playerDrawer.classList.contains('open')) return playerDrawer;
    if (playerOverlay.classList.contains('open')) return state.playerMode === 'iframe' ? playerOverlay : playerOsd;
    if (detailModal.classList.contains('open')) return detailModal;
    return document.getElementById('app');
  }

  function moveFocus(dir) {
    const root = getActiveRoot();
    const list = Array.from(root.querySelectorAll('button, a[href], input')).filter((el) => {
      if (el.disabled) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
    if (!list.length) return;
    const active = document.activeElement;
    if (!active || !root.contains(active)) { list[0].focus(); return; }

    const a = active.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;

    for (const el of list) {
      if (el === active) continue;
      const r = el.getBoundingClientRect();
      const dx = (r.left + r.width / 2) - ax;
      const dy = (r.top + r.height / 2) - ay;
      if (dir === 'right' && dx <= 10) continue;
      if (dir === 'left' && dx >= -10) continue;
      if (dir === 'down' && dy <= 10) continue;
      if (dir === 'up' && dy >= -10) continue;
      const primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      const secondary = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.4;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) {
      best.focus({ preventScroll: false });
      best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }

  document.addEventListener('keydown', (e) => {
    const code = e.keyCode || e.which;
    const isInput = document.activeElement && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'range';

    if (code === 461 || code === 10009 || code === 27 || (code === 8 && !isInput)) {
      e.preventDefault();
      if (playerDrawer.classList.contains('open')) closePlayerDrawer();
      else if (playerOverlay.classList.contains('open')) closePlayer();
      else if (detailModal.classList.contains('open')) closeDetailModal();
      else {
        const nav = document.querySelector('.nav-item.active');
        if (nav) nav.focus();
      }
      return;
    }

    if (playerOverlay.classList.contains('open') && state.playerMode !== 'iframe') {
      showOsd(false);
      if (code === 415 || code === 19 || (code === 32 && !isInput)) { e.preventDefault(); togglePlayPause(); return; }
      if (code === 413) { e.preventDefault(); closePlayer(); return; }
      if (code === 412) { e.preventDefault(); videoEl.currentTime = Math.max(0, videoEl.currentTime - 15); return; }
      if (code === 417) { e.preventDefault(); videoEl.currentTime = Math.min(videoEl.duration || videoEl.currentTime + 15, videoEl.currentTime + 15); return; }
      if ((code === 427 || code === 33) && state.playerMode === 'live') { e.preventDefault(); $('btn-ch-next').click(); return; }
      if ((code === 428 || code === 34) && state.playerMode === 'live') { e.preventDefault(); $('btn-ch-prev').click(); return; }
    }

    if (isInput && (code === 37 || code === 39)) return;
    if (code === 37) { e.preventDefault(); moveFocus('left'); }
    else if (code === 38) { e.preventDefault(); moveFocus('up'); }
    else if (code === 39) { e.preventDefault(); moveFocus('right'); }
    else if (code === 40) { e.preventDefault(); moveFocus('down'); }
  });

  // Boot
  selectLivePlaylist('1');
  const firstNav = document.querySelector('.nav-item.active');
  if (firstNav) firstNav.focus();
})();
