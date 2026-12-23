/**
 * Main UI controller for 追剧小站 (M3U8 Drama Player).
 */

import { buildBookmarkletCode, buildUserscriptCode } from './bookmarklet.js?v=1.4.2';
import {
  encodeShareCodeSync,
  normalizeIncomingPayload,
  parseManualImportText,
  parseSmartImportInput,
  readImportFromLocation,
} from './codec.js?v=1.4.2';
import { DramaPlayer } from './player.js?v=1.4.2';
import {
  clearAllData,
  deleteShow,
  exportBackupPayload,
  formatRelativeTime,
  formatTime,
  getActiveSource,
  getShowById,
  loadSettings,
  loadShows,
  mergeShowCollections,
  pullFromGist,
  pushToGist,
  saveSettings,
  updateShow,
  upsertShow,
} from './storage.js?v=1.4.2';

const DEMO_SHOW = {
  title: '演示剧集 · 多集断点续播体验',
  poster: '',
  originUrl: '',
  currentIndex: 0,
  sources: [
    {
      name: '公开测试源 (HLS)',
      episodes: [
        { name: '第01集', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
        {
          name: '第02集',
          url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
        },
        { name: '第03集', url: 'https://test-streams.mux.dev/pts_shift/master.m3u8' },
      ],
    },
  ],
};

const state = {
  view: 'library',
  currentShowId: null,
  reverseOrder: false,
  episodeRangePage: -1,
  searchQuery: '',
  syncInFlight: false,
  isLandscape: false,
  hudDimTimer: null,
  savedScrollY: 0,
};

const EPISODE_PAGE_SIZE = 50;

const $ = (id) => document.getElementById(id);

const dom = {
  views: {
    library: $('view-library'),
    player: $('view-player'),
    import: $('view-import'),
    settings: $('view-settings'),
  },
  navButtons: document.querySelectorAll('[data-view]'),
  brandHomeBtn: $('brand-home-btn'),
  topbarPasteBtn: $('topbar-paste-btn'),
  quickImportBtn: $('quick-import-btn'),

  // Library
  libraryStats: $('library-stats'),
  librarySearchWrap: $('library-search-wrap'),
  librarySearchInput: $('library-search-input'),
  libraryEmpty: $('library-empty'),
  showsGrid: $('shows-grid'),
  emptyPasteImportBtn: $('empty-paste-import-btn'),
  emptyBookmarkletBtn: $('empty-goto-bookmarklet-btn'),
  emptyDemoBtn: $('empty-load-demo-btn'),

  // Player
  playerEmpty: $('player-empty'),
  playerLayout: $('player-layout'),
  playerEmptyLibraryBtn: $('player-empty-library-btn'),
  playerEmptyDemoBtn: $('player-empty-demo-btn'),
  videoStage: $('video-stage'),
  video: $('video-el'),
  landscapeHud: $('landscape-hud'),
  landscapeTitle: $('landscape-title'),
  hudPrevEp: $('hud-prev-ep'),
  hudNextEp: $('hud-next-ep'),
  hudSpeedBtn: $('hud-speed'),
  hudExitLandscape: $('hud-exit-landscape'),
  landscapeSeekLayer: $('landscape-seek-layer'),
  hudSeekBack: $('hud-seek-back'),
  hudSeekFwd: $('hud-seek-fwd'),
  resumeBanner: $('resume-banner'),
  resumeBannerText: $('resume-banner-text'),
  resumeRestartBtn: $('resume-restart-btn'),
  autoNextOverlay: $('autonext-overlay'),
  autoNextLabel: $('autonext-label'),
  autoNextNowBtn: $('autonext-now-btn'),
  autoNextCancelBtn: $('autonext-cancel-btn'),
  errorOverlay: $('player-error-overlay'),
  errorTitle: $('player-error-title'),
  errorDesc: $('player-error-desc'),
  errorRetryBtn: $('player-retry-btn'),
  errorCopyUrlBtn: $('player-copy-url-btn'),
  errorOriginLink: $('player-origin-link'),

  showTitle: $('player-show-title'),
  epBadge: $('player-ep-badge'),
  timeReadout: $('player-time-readout'),
  saveIndicator: $('save-indicator'),
  btnPrevEp: $('btn-prev-ep'),
  btnNextEp: $('btn-next-ep'),
  btnLandscape: $('btn-landscape'),
  btnNativeFs: $('btn-native-fs'),
  btnSeekBack: $('btn-seek-back'),
  btnSeekFwd: $('btn-seek-fwd'),
  speedBtn: $('btn-speed'),
  toggleAutoNext: $('toggle-autonext'),
  btnSkipConfig: $('btn-skip-config'),
  skipDrawer: $('skip-drawer'),
  skipIntroInput: $('skip-intro-input'),
  skipOutroInput: $('skip-outro-input'),
  btnSaveSkip: $('btn-save-skip'),
  btnShareShow: $('btn-share-show'),
  btnEditShow: $('btn-edit-show'),

  episodesCountLabel: $('episodes-count-label'),
  btnReverseOrder: $('btn-reverse-order'),
  panelOriginBtn: $('panel-origin-btn'),
  sourceTabs: $('source-tabs'),
  episodeRangeTabs: $('episode-range-tabs'),
  episodeGrid: $('episode-grid'),

  // Import & Bookmarklet
  bookmarkletPreview: $('bookmarklet-code-preview'),
  btnCopyBookmarklet: $('btn-copy-bookmarklet'),
  desktopDragBookmarklet: $('desktop-drag-bookmarklet'),
  guideTabs: document.querySelectorAll('.guide-tab'),
  guideBodies: document.querySelectorAll('.guide-body'),
  btnCopyUserscript: $('btn-copy-userscript'),
  btnDownloadUserscript: $('btn-download-userscript'),
  btnPasteShareCode: $('btn-paste-share-code'),
  manualImportForm: $('manual-import-form'),
  importTitle: $('import-title'),
  importSourceName: $('import-source-name'),
  importEpisodesText: $('import-episodes-text'),
  importDemoBtn: $('import-demo-btn'),

  // Settings
  gistSyncStatus: $('gist-sync-status'),
  gistSettingsForm: $('gist-settings-form'),
  gistTokenInput: $('gist-token-input'),
  gistIdInput: $('gist-id-input'),
  gistAutoSyncToggle: $('gist-autosync-toggle'),
  btnGistPush: $('btn-gist-push'),
  btnGistPull: $('btn-gist-pull'),
  btnExportJson: $('btn-export-json'),
  inputImportJson: $('input-import-json'),
  btnForceRefresh: $('btn-force-refresh'),
  btnClearAll: $('btn-clear-all'),

  // Paste Share Code Modal
  pasteModal: $('paste-modal'),
  pasteModalClose: $('paste-modal-close'),
  pasteModalCancel: $('paste-modal-cancel'),
  pasteModalForm: $('paste-modal-form'),
  pasteModalInput: $('paste-modal-input'),

  // Share Code Fallback Modal
  shareModal: $('share-modal'),
  shareModalClose: $('share-modal-close'),
  shareModalCancel: $('share-modal-cancel'),
  shareModalDesc: $('share-modal-desc'),
  shareModalInput: $('share-modal-input'),
  shareModalCopyBtn: $('share-modal-copy-btn'),

  // Edit Modal
  editModal: $('edit-modal'),
  editModalClose: $('edit-modal-close'),
  editShowForm: $('edit-show-form'),
  editShowTitleInput: $('edit-show-title-input'),
  editShowEpisodesInput: $('edit-show-episodes-input'),
  editShowDeleteBtn: $('edit-show-delete-btn'),

  toastStack: $('toast-stack'),
};

let player = null;

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast${type === 'success' ? ' is-success' : type === 'error' ? ' is-error' : ''}`;
  el.textContent = message;
  dom.toastStack.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 200ms, transform 200ms';
    window.setTimeout(() => el.remove(), 220);
  }, 2800);
}

async function copyText(text, successMsg = '已复制到剪贴板', silentError = false) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, 'success');
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) {
      showToast(successMsg, 'success');
      return true;
    }
  } catch {
    // Fall through
  }

  if (!silentError) {
    showToast('复制失败，请手动全选文本框复制', 'error');
  }
  return false;
}

function switchView(nextView) {
  if (!dom.views[nextView]) return;
  if (nextView !== 'player' && state.isLandscape) {
    exitLandscape();
  }
  state.view = nextView;

  Object.entries(dom.views).forEach(([key, section]) => {
    section.classList.toggle('is-active', key === nextView);
  });

  dom.navButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === nextView);
  });

  if (nextView === 'library') {
    renderLibrary();
  } else if (nextView === 'player') {
    renderPlayerChrome();
  } else if (nextView === 'import') {
    refreshBookmarkletTools();
  } else if (nextView === 'settings') {
    renderSettings();
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ==========================================================================
   Library Rendering
   ========================================================================== */

function renderLibrary() {
  const shows = loadShows().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const query = state.searchQuery.trim().toLowerCase();
  const filtered = query ? shows.filter((s) => (s.title || '').toLowerCase().includes(query)) : shows;

  dom.librarySearchWrap.hidden = shows.length < 2;

  if (shows.length === 0) {
    dom.libraryEmpty.hidden = false;
    dom.showsGrid.hidden = true;
    dom.libraryStats.textContent = '自动记忆每部剧的当前集数与精确秒数';
    return;
  }

  dom.libraryEmpty.hidden = true;
  dom.showsGrid.hidden = false;
  dom.libraryStats.textContent = `共收藏 ${shows.length} 部剧 · 点击卡片即刻从上次进度续播`;

  if (filtered.length === 0) {
    dom.showsGrid.innerHTML = `<div class="surface-card" style="grid-column:1/-1;text-align:center;color:var(--text-secondary);">没有找到包含 “${escapeHtml(state.searchQuery)}” 的剧集</div>`;
    return;
  }

  dom.showsGrid.innerHTML = filtered
    .map((show) => {
      const activeSrc = getActiveSource(show);
      const totalEps = activeSrc.episodes.length;
      const epIdx = Math.min(Math.max(0, show.lastEpisodeIndex || 0), Math.max(0, totalEps - 1));
      const ep = activeSrc.episodes[epIdx];
      const prog = show.progress && show.progress[epIdx];

      const curTime = prog ? prog.time || 0 : 0;
      const dur = prog ? prog.duration || 0 : 0;
      const pct = dur > 0 ? Math.min(100, Math.round((curTime / dur) * 100)) : 0;

      const watchedCount = Object.values(show.progress || {}).filter((p) => p && p.watched).length;
      const timeLabel =
        curTime > 0
          ? dur > 0
            ? `${formatTime(curTime)} / ${formatTime(dur)}`
            : `已看 ${formatTime(curTime)}`
          : '尚未开始播放';

      const initial = (show.title || '剧').trim().slice(0, 1);
      const posterHtml = show.poster
        ? `<img src="${escapeHtml(show.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
        : escapeHtml(initial);

      return `
        <article class="show-card" data-show-id="${escapeHtml(show.id)}" tabindex="0" role="button" aria-label="继续观看 ${escapeHtml(show.title)}">
          <div class="show-card-top">
            <div class="show-poster">${posterHtml}</div>
            <div class="show-card-body">
              <div>
                <div class="show-card-title-row">
                  <h3 class="show-card-title">${escapeHtml(show.title)}</h3>
                  <div class="show-card-actions">
                    <button type="button" class="show-card-share" data-share-show="${escapeHtml(show.id)}" title="复制分享码" aria-label="复制分享码">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>
                    </button>
                    <button type="button" class="show-card-delete" data-delete-show="${escapeHtml(show.id)}" title="删除剧集" aria-label="删除剧集">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
                    </button>
                  </div>
                </div>
                <div class="show-card-meta">
                  <span class="show-ep-highlight">${escapeHtml(ep ? ep.name : '暂无剧集')}</span>
                  <span class="mono-time">${escapeHtml(timeLabel)}</span>
                </div>
              </div>
              <div class="show-card-footer">
                <span>共 ${totalEps} 集${watchedCount > 0 ? ` · 看完 ${watchedCount} 集` : ''}</span>
                <span>${escapeHtml(formatRelativeTime(show.updatedAt))}</span>
              </div>
            </div>
          </div>
          <div class="show-progress-track">
            <div class="show-progress-fill" style="width:${pct}%"></div>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ==========================================================================
   Player View Rendering
   ========================================================================== */

function openShowInPlayer(showId, epIndex = null, options = {}) {
  const show = getShowById(showId);
  if (!show) return;
  state.currentShowId = show.id;
  state.episodeRangePage = -1;
  switchView('player');
  player.load(show.id, epIndex, options);
  renderPlayerChrome();
}

function renderPlayerChrome() {
  const shows = loadShows();
  if (!state.currentShowId && shows.length > 0) {
    const latest = shows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    state.currentShowId = latest.id;
    player.load(latest.id, null, { autoplay: false });
  }

  const show = state.currentShowId ? getShowById(state.currentShowId) : null;
  if (!show) {
    dom.playerEmpty.hidden = false;
    dom.playerLayout.hidden = true;
    return;
  }

  dom.playerEmpty.hidden = true;
  dom.playerLayout.hidden = false;

  const activeSrc = getActiveSource(show);
  const episodes = activeSrc.episodes || [];
  const epIdx = player.showId === show.id ? player.episodeIndex : (show.lastEpisodeIndex || 0);
  const curEp = episodes[epIdx];

  dom.showTitle.textContent = show.title;
  dom.epBadge.textContent = curEp ? curEp.name : '暂无选集';
  dom.btnPrevEp.disabled = epIdx <= 0;
  dom.btnNextEp.disabled = epIdx >= episodes.length - 1;
  dom.landscapeTitle.textContent = curEp ? `${show.title} · ${curEp.name}` : show.title;
  dom.hudPrevEp.disabled = epIdx <= 0;
  dom.hudNextEp.disabled = epIdx >= episodes.length - 1;
  dom.episodesCountLabel.textContent = `共 ${episodes.length} 集`;

  const settings = loadSettings();
  dom.toggleAutoNext.checked = settings.autoNext !== false;
  player.applyPlaybackRate();

  dom.skipIntroInput.value = show.skipIntro || 0;
  dom.skipOutroInput.value = show.skipOutro || 0;
  const hasSkip = (show.skipIntro || 0) > 0 || (show.skipOutro || 0) > 0;
  dom.btnSkipConfig.classList.toggle('is-active', hasSkip);
  dom.btnSkipConfig.textContent = hasSkip
    ? `跳过 ${show.skipIntro || 0}s / ${show.skipOutro || 0}s`
    : '跳过片头/尾';

  if (show.originUrl) {
    dom.panelOriginBtn.href = show.originUrl;
    dom.panelOriginBtn.hidden = false;
  } else {
    dom.panelOriginBtn.hidden = true;
  }

  // Source / Line tabs
  if (show.sources && show.sources.length > 1) {
    dom.sourceTabs.hidden = false;
    dom.sourceTabs.innerHTML = show.sources
      .map(
        (src, idx) => `
          <button type="button" class="source-tab ${idx === (show.activeSourceIndex || 0) ? 'is-active' : ''}" data-source-idx="${idx}">
            ${escapeHtml(src.name)} (${src.episodes.length})
          </button>
        `
      )
      .join('');
  } else {
    dom.sourceTabs.hidden = true;
  }

  // Episode grid (with 50-episode range tabs for 60+ episode dramas)
  let indices = episodes.map((_, i) => i);
  if (state.reverseOrder) indices.reverse();
  dom.btnReverseOrder.textContent = state.reverseOrder ? '倒序' : '正序';

  if (episodes.length > 60) {
    const totalPages = Math.ceil(episodes.length / EPISODE_PAGE_SIZE);
    const activePos = indices.indexOf(epIdx);
    const defaultPage = activePos >= 0 ? Math.floor(activePos / EPISODE_PAGE_SIZE) : 0;
    const page =
      state.episodeRangePage >= 0 && state.episodeRangePage < totalPages
        ? state.episodeRangePage
        : defaultPage;

    dom.episodeRangeTabs.hidden = false;
    dom.episodeRangeTabs.innerHTML = Array.from({ length: totalPages }, (_, p) => {
      const startIdx = p * EPISODE_PAGE_SIZE;
      const endIdx = Math.min(episodes.length - 1, startIdx + EPISODE_PAGE_SIZE - 1);
      const label = state.reverseOrder
        ? `${episodes.length - startIdx}-${episodes.length - endIdx}`
        : `${startIdx + 1}-${endIdx + 1}`;
      return `<button type="button" class="range-tab${p === page ? ' is-active' : ''}" data-range-page="${p}">${label}</button>`;
    }).join('');

    indices = indices.slice(page * EPISODE_PAGE_SIZE, (page + 1) * EPISODE_PAGE_SIZE);
  } else {
    dom.episodeRangeTabs.hidden = true;
    state.episodeRangePage = -1;
  }

  dom.episodeGrid.innerHTML = indices
    .map((idx) => {
      const ep = episodes[idx];
      const prog = show.progress && show.progress[idx];
      const pct = prog && prog.duration > 0 ? Math.min(100, Math.round((prog.time / prog.duration) * 100)) : 0;
      const isCurrent = idx === epIdx;
      const isWatched = Boolean(prog && prog.watched && !isCurrent);

      return `
        <button
          type="button"
          class="ep-btn${isCurrent ? ' is-current' : ''}${isWatched ? ' is-watched' : ''}"
          data-ep-idx="${idx}"
          title="${escapeHtml(ep.name)}${prog && prog.time > 0 ? ' · 已看 ' + formatTime(prog.time) : ''}"
        >
          <span class="ep-btn-label">${escapeHtml(ep.name)}</span>
          ${
            pct > 0
              ? `<span class="ep-mini-progress"><span class="ep-mini-progress-fill" style="width:${pct}%"></span></span>`
              : ''
          }
        </button>
      `;
    })
    .join('');
}

/* ==========================================================================
   Bookmarklet & Import Tools
   ========================================================================== */

function refreshBookmarkletTools() {
  const bmCode = buildBookmarkletCode();
  dom.bookmarkletPreview.value = bmCode;
  dom.desktopDragBookmarklet.href = bmCode;
}

function handleImportedPayload(payload) {
  if (!payload) {
    showToast('导入失败：未识别到有效的 M3U8 链接', 'error');
    return;
  }

  const { show, isUpdate } = upsertShow(payload);
  const totalEps = getActiveSource(show).episodes.length;
  showToast(
    isUpdate
      ? `已更新《${show.title}》（${totalEps} 集），原有进度已保留`
      : `已导入《${show.title}》（共 ${totalEps} 集）`,
    'success'
  );

  openShowInPlayer(show.id, isUpdate ? null : payload.currentIndex || 0, { autoplay: true });
}

/* ==========================================================================
   Settings & Cloud Sync
   ========================================================================== */

function renderSettings() {
  const s = loadSettings();
  dom.gistTokenInput.value = s.gistToken || '';
  dom.gistIdInput.value = s.gistId || '';
  dom.gistAutoSyncToggle.checked = Boolean(s.gistAutoSync);

  if (s.gistToken && s.gistId) {
    dom.gistSyncStatus.textContent = s.lastSyncedAt
      ? `已连接 · ${formatRelativeTime(s.lastSyncedAt)}同步`
      : '已配置';
  } else if (s.gistToken) {
    dom.gistSyncStatus.textContent = '待首次上传';
  } else {
    dom.gistSyncStatus.textContent = '未开启';
  }
}

async function maybeAutoSyncGist() {
  const s = loadSettings();
  if (!s.gistAutoSync || !s.gistToken || state.syncInFlight) return;
  state.syncInFlight = true;
  try {
    await pushToGist();
  } catch {
    // Silent failure on background auto-sync; manual push shows error
  } finally {
    state.syncInFlight = false;
  }
}

/* ==========================================================================
   Edit Show Modal
   ========================================================================== */

function openEditModal() {
  const show = state.currentShowId ? getShowById(state.currentShowId) : null;
  if (!show) return;
  const activeSrc = getActiveSource(show);
  dom.editShowTitleInput.value = show.title;
  dom.editShowEpisodesInput.value = activeSrc.episodes.map((e) => `${e.name}$${e.url}`).join('\n');
  dom.editModal.hidden = false;
}

function closeEditModal() {
  dom.editModal.hidden = true;
}

/* ==========================================================================
   Forced Landscape Mode (PWA Full-bleed) & Native Fullscreen
   ========================================================================== */

function wakeLandscapeHud() {
  if (!state.isLandscape) return;
  dom.landscapeHud.classList.remove('is-dimmed');
  dom.landscapeSeekLayer.classList.remove('is-dimmed');
  clearTimeout(state.hudDimTimer);
  state.hudDimTimer = window.setTimeout(() => {
    if (state.isLandscape) {
      dom.landscapeHud.classList.add('is-dimmed');
      dom.landscapeSeekLayer.classList.add('is-dimmed');
    }
  }, 4500);
}

function applyCssLandscapeLayout() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isAlreadyWide = w > h;
  dom.videoStage.classList.toggle('is-css-landscape', !isAlreadyWide);
  dom.videoStage.classList.toggle('is-css-landscape-flat', isAlreadyWide);
  if (!isAlreadyWide) {
    dom.videoStage.style.width = `${h}px`;
    dom.videoStage.style.height = `${w}px`;
  } else {
    dom.videoStage.style.width = '';
    dom.videoStage.style.height = '';
  }
}

async function enterLandscape() {
  if (state.isLandscape) return;
  state.isLandscape = true;
  state.savedScrollY = window.scrollY || 0;
  dom.btnLandscape.classList.add('is-active');
  dom.landscapeHud.hidden = false;
  dom.landscapeSeekLayer.hidden = false;
  wakeLandscapeHud();

  let nativeLocked = false;
  if (
    dom.videoStage.requestFullscreen &&
    screen.orientation &&
    typeof screen.orientation.lock === 'function'
  ) {
    try {
      await dom.videoStage.requestFullscreen();
      await screen.orientation.lock('landscape');
      nativeLocked = true;
    } catch {
      if (document.fullscreenElement === dom.videoStage && window.innerWidth <= window.innerHeight) {
        try {
          await document.exitFullscreen();
        } catch {}
      }
    }
  }

  if (!nativeLocked && document.fullscreenElement !== dom.videoStage) {
    document.documentElement.classList.add('is-landscape-lock');
    document.body.classList.add('is-landscape-lock');
    applyCssLandscapeLayout();
  }
}

async function exitLandscape() {
  if (!state.isLandscape) return;
  state.isLandscape = false;
  clearTimeout(state.hudDimTimer);
  dom.btnLandscape.classList.remove('is-active');
  dom.landscapeHud.hidden = true;
  dom.landscapeHud.classList.remove('is-dimmed');
  dom.landscapeSeekLayer.hidden = true;
  dom.landscapeSeekLayer.classList.remove('is-dimmed');
  document.documentElement.classList.remove('is-landscape-lock');
  document.body.classList.remove('is-landscape-lock');
  dom.videoStage.classList.remove('is-css-landscape', 'is-css-landscape-flat');
  dom.videoStage.style.width = '';
  dom.videoStage.style.height = '';

  if (screen.orientation && typeof screen.orientation.unlock === 'function') {
    try {
      screen.orientation.unlock();
    } catch {}
  }
  if (document.fullscreenElement === dom.videoStage && document.exitFullscreen) {
    try {
      await document.exitFullscreen();
    } catch {}
  }

  window.scrollTo({ top: state.savedScrollY || 0, behavior: 'instant' });
}

function toggleLandscape() {
  if (state.isLandscape) {
    exitLandscape();
  } else {
    enterLandscape();
  }
}

function enterNativeFullscreen() {
  const v = dom.video;
  if (state.isLandscape) {
    exitLandscape();
  }

  // Android / Desktop supporting Element.requestFullscreen + landscape lock
  if (
    dom.videoStage.requestFullscreen &&
    screen.orientation &&
    typeof screen.orientation.lock === 'function'
  ) {
    dom.videoStage
      .requestFullscreen()
      .then(() => screen.orientation.lock('landscape').catch(() => {}))
      .catch(() => {
        if (typeof v.webkitEnterFullscreen === 'function') {
          try {
            v.webkitEnterFullscreen();
          } catch {}
        }
      });
    return;
  }

  // iPhone Safari & Chrome: synchronous call to native iOS player fullscreen (hides browser bars)
  if (typeof v.webkitEnterFullscreen === 'function') {
    try {
      v.webkitEnterFullscreen();
      return;
    } catch {
      v.play().catch(() => {});
      showToast('请先等待视频开始加载后再点全屏');
      return;
    }
  }

  if (dom.videoStage.requestFullscreen) {
    dom.videoStage.requestFullscreen().catch(() => {});
  } else if (v.requestFullscreen) {
    v.requestFullscreen().catch(() => {});
  }
}

function openShareModal(code, summaryText) {
  dom.shareModalDesc.textContent = summaryText;
  dom.shareModalInput.value = code;
  dom.shareModal.hidden = false;
  window.setTimeout(() => {
    dom.shareModalInput.focus();
    dom.shareModalInput.select();
    dom.shareModalInput.setSelectionRange(0, code.length);
  }, 60);
}

function closeShareModal() {
  dom.shareModal.hidden = true;
  dom.shareModalInput.value = '';
}

function copyShareCodeForShow(showId) {
  const show = getShowById(showId);
  if (!show) return;
  if (player && player.showId === show.id) {
    player.flushProgress(false);
  }
  const latest = getShowById(showId);
  const totalSources = (latest.sources || []).length;
  const totalEps = getActiveSource(latest).episodes.length;
  const successMsg = `已复制《${latest.title}》分享码（${totalSources} 条线路 · ${totalEps} 集 · 含进度）`;

  let code = '';
  try {
    code = encodeShareCodeSync(latest);
  } catch (err) {
    showToast(err.message || '生成分享码失败', 'error');
    return;
  }

  // Call clipboard.writeText synchronously on the exact click tick (same path as Bookmarklet copy, proven on iOS Chrome)
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard
      .writeText(code)
      .then(() => {
        showToast(successMsg, 'success');
      })
      .catch(() => {
        openShareModal(
          code,
          `《${latest.title}》（${totalSources} 条线路 · ${totalEps} 集）：点下方按钮复制，或长按文本框全选拷贝`
        );
      });
    return;
  }

  openShareModal(
    code,
    `《${latest.title}》（${totalSources} 条线路 · ${totalEps} 集）：点下方按钮复制，或长按文本框全选拷贝`
  );
}

function openPasteModal(prefill = '') {
  dom.pasteModalInput.value = prefill;
  dom.pasteModal.hidden = false;
  window.setTimeout(() => {
    dom.pasteModalInput.focus();
  }, 60);
}

function closePasteModal() {
  dom.pasteModal.hidden = true;
  dom.pasteModalInput.value = '';
}

async function submitPasteModalText(rawText) {
  const text = (rawText || '').trim();
  if (!text) {
    showToast('请先长按输入框粘贴分享码', 'error');
    return false;
  }
  try {
    const parsed = await parseSmartImportInput(text);
    if (!parsed) {
      showToast('未识别为有效分享码（应以 ZJ: 开头）或 M3U8 链接', 'error');
      return false;
    }
    closePasteModal();
    handleImportedPayload(parsed);
    return true;
  } catch (err) {
    showToast(err.message || '分享码解析失败', 'error');
    return false;
  }
}

async function importFromClipboard() {
  if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
    openPasteModal();
    return;
  }

  let clip = '';
  try {
    clip = (await navigator.clipboard.readText()).trim();
  } catch {
    openPasteModal();
    return;
  }

  if (!clip) {
    openPasteModal();
    return;
  }

  try {
    const parsed = await parseSmartImportInput(clip);
    if (!parsed) {
      openPasteModal(clip);
      showToast('剪贴板内容不是分享码，请重新粘贴', 'error');
      return;
    }
    handleImportedPayload(parsed);
  } catch (err) {
    openPasteModal();
    showToast(err.message || '分享码解析失败', 'error');
  }
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */

function bindEvents() {
  // Navigation
  dom.navButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  dom.brandHomeBtn.addEventListener('click', () => switchView('library'));
  dom.topbarPasteBtn.addEventListener('click', () => importFromClipboard());
  dom.quickImportBtn.addEventListener('click', () => switchView('import'));

  // Empty states
  dom.emptyPasteImportBtn.addEventListener('click', () => importFromClipboard());
  dom.emptyBookmarkletBtn.addEventListener('click', () => switchView('import'));
  dom.emptyDemoBtn.addEventListener('click', () => handleImportedPayload(DEMO_SHOW));
  dom.playerEmptyLibraryBtn.addEventListener('click', () => switchView('library'));
  dom.playerEmptyDemoBtn.addEventListener('click', () => handleImportedPayload(DEMO_SHOW));

  // Library search & card clicks
  dom.librarySearchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderLibrary();
  });

  dom.showsGrid.addEventListener('click', (e) => {
    const shareBtn = e.target.closest('[data-share-show]');
    if (shareBtn) {
      e.stopPropagation();
      copyShareCodeForShow(shareBtn.dataset.shareShow);
      return;
    }

    const delBtn = e.target.closest('[data-delete-show]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.deleteShow;
      const show = getShowById(id);
      if (show && window.confirm(`确定删除《${show.title}》及其观看记录吗？`)) {
        if (state.currentShowId === id) {
          player.stop();
          state.currentShowId = null;
        }
        deleteShow(id);
        renderLibrary();
        showToast('已删除剧集');
      }
      return;
    }

    const card = e.target.closest('[data-show-id]');
    if (card) {
      openShowInPlayer(card.dataset.showId);
    }
  });

  dom.showsGrid.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const card = e.target.closest('[data-show-id]');
      if (card) {
        e.preventDefault();
        openShowInPlayer(card.dataset.showId);
      }
    }
  });

  // Player controls
  dom.btnPrevEp.addEventListener('click', () => player.playPrev());
  dom.btnNextEp.addEventListener('click', () => player.playNext());
  dom.btnLandscape.addEventListener('click', () => toggleLandscape());
  dom.btnNativeFs.addEventListener('click', () => enterNativeFullscreen());
  dom.hudExitLandscape.addEventListener('click', (e) => {
    e.stopPropagation();
    exitLandscape();
  });
  dom.hudPrevEp.addEventListener('click', (e) => {
    e.stopPropagation();
    wakeLandscapeHud();
    player.playPrev();
  });
  dom.hudNextEp.addEventListener('click', (e) => {
    e.stopPropagation();
    wakeLandscapeHud();
    player.playNext();
  });
  dom.hudSpeedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    wakeLandscapeHud();
    const rate = player.cycleSpeed();
    showToast(`播放倍速：${rate}x`);
  });
  dom.hudSeekBack.addEventListener('click', (e) => {
    e.stopPropagation();
    wakeLandscapeHud();
    player.seekBy(-15);
  });
  dom.hudSeekFwd.addEventListener('click', (e) => {
    e.stopPropagation();
    wakeLandscapeHud();
    player.seekBy(15);
  });
  dom.videoStage.addEventListener('pointerdown', () => {
    if (state.isLandscape) wakeLandscapeHud();
  });
  window.addEventListener('resize', () => {
    if (state.isLandscape && document.fullscreenElement !== dom.videoStage) {
      applyCssLandscapeLayout();
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && state.isLandscape && !document.body.classList.contains('is-landscape-lock')) {
      exitLandscape();
    }
  });
  dom.btnSeekBack.addEventListener('click', () => player.seekBy(-15));
  dom.btnSeekFwd.addEventListener('click', () => player.seekBy(30));
  dom.speedBtn.addEventListener('click', () => {
    const rate = player.cycleSpeed();
    showToast(`播放倍速：${rate}x`);
  });

  dom.resumeRestartBtn.addEventListener('click', () => player.restartCurrent());
  dom.autoNextNowBtn.addEventListener('click', () => {
    player.cancelAutoNext();
    player.playNext();
  });
  dom.autoNextCancelBtn.addEventListener('click', () => player.cancelAutoNext());

  dom.errorRetryBtn.addEventListener('click', () => player.retry());
  dom.errorCopyUrlBtn.addEventListener('click', () => {
    const ep = player.currentEpisode;
    if (ep) copyText(ep.url, '已复制当前集 M3U8 地址');
  });

  dom.toggleAutoNext.addEventListener('change', (e) => {
    saveSettings({ autoNext: e.target.checked });
    showToast(e.target.checked ? '已开启播完自动下一集' : '已关闭自动下一集');
  });

  dom.btnSkipConfig.addEventListener('click', () => {
    dom.skipDrawer.hidden = !dom.skipDrawer.hidden;
  });

  dom.btnSaveSkip.addEventListener('click', () => {
    if (!state.currentShowId) return;
    const intro = Math.max(0, Math.min(600, parseInt(dom.skipIntroInput.value, 10) || 0));
    const outro = Math.max(0, Math.min(600, parseInt(dom.skipOutroInput.value, 10) || 0));
    updateShow(state.currentShowId, (show) => {
      show.skipIntro = intro;
      show.skipOutro = outro;
    });
    dom.skipDrawer.hidden = true;
    renderPlayerChrome();
    showToast(`已设置：跳过片头 ${intro}s / 片尾 ${outro}s`, 'success');
  });

  dom.btnShareShow.addEventListener('click', () => {
    if (state.currentShowId) copyShareCodeForShow(state.currentShowId);
  });
  dom.btnEditShow.addEventListener('click', openEditModal);
  dom.btnReverseOrder.addEventListener('click', () => {
    state.reverseOrder = !state.reverseOrder;
    state.episodeRangePage = -1;
    renderPlayerChrome();
  });

  dom.sourceTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-source-idx]');
    if (!tab || !state.currentShowId) return;
    const nextSrcIdx = parseInt(tab.dataset.sourceIdx, 10);
    state.episodeRangePage = -1;
    updateShow(state.currentShowId, (show) => {
      show.activeSourceIndex = nextSrcIdx;
    });
    player.load(state.currentShowId, player.episodeIndex);
    renderPlayerChrome();
    showToast('已切换播放线路，保留当前进度');
  });

  dom.episodeRangeTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-range-page]');
    if (!tab) return;
    state.episodeRangePage = parseInt(tab.dataset.rangePage, 10);
    renderPlayerChrome();
  });

  dom.episodeGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ep-idx]');
    if (!btn || !state.currentShowId) return;
    const idx = parseInt(btn.dataset.epIdx, 10);
    player.load(state.currentShowId, idx, { autoplay: true });
    renderPlayerChrome();
  });

  // Keyboard shortcuts when on player view
  document.addEventListener('keydown', (e) => {
    if (state.view !== 'player' || !dom.editModal.hidden) return;
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

    if (e.key === 'Escape' && state.isLandscape) {
      e.preventDefault();
      exitLandscape();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (dom.video.paused) dom.video.play().catch(() => {});
      else dom.video.pause();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      player.seekBy(-10);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      player.seekBy(10);
    } else if (e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      player.playNext();
    } else if (e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      player.playPrev();
    }
  });

  // Bookmarklet & Guide tabs
  dom.btnCopyBookmarklet.addEventListener('click', () => {
    copyText(dom.bookmarkletPreview.value, '已复制书签代码！去浏览器编辑书签网址粘贴即可');
  });

  dom.guideTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.guide;
      dom.guideTabs.forEach((t) => t.classList.toggle('is-active', t === tab));
      dom.guideBodies.forEach((b) => b.classList.toggle('is-active', b.id === `guide-${target}`));
    });
  });

  dom.btnCopyUserscript.addEventListener('click', () => {
    copyText(buildUserscriptCode(), '已复制油猴脚本，请粘贴到 Tampermonkey / Userscripts');
  });

  dom.btnDownloadUserscript.addEventListener('click', () => {
    const blob = new Blob([buildUserscriptCode()], { type: 'text/javascript;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'm3u8-chase-importer.user.js';
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已开始下载 .user.js 脚本', 'success');
  });

  // Manual import & share code form
  dom.btnPasteShareCode.addEventListener('click', () => importFromClipboard());

  dom.importDemoBtn.addEventListener('click', () => {
    dom.importTitle.value = DEMO_SHOW.title;
    dom.importSourceName.value = DEMO_SHOW.sources[0].name;
    dom.importEpisodesText.value = DEMO_SHOW.sources[0].episodes
      .map((ep) => `${ep.name}$${ep.url}`)
      .join('\n');
    showToast('已填入 3 集公开测试源，点下方导入即可体验');
  });

  dom.manualImportForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const parsed = await parseSmartImportInput(
        dom.importEpisodesText.value,
        dom.importTitle.value,
        dom.importSourceName.value || '默认线路'
      );
      if (!parsed) {
        showToast('未识别到有效的分享码或 M3U8 链接，请检查格式', 'error');
        return;
      }
      dom.importEpisodesText.value = '';
      dom.importTitle.value = '';
      handleImportedPayload(parsed);
    } catch (err) {
      showToast(err.message || '分享码解析失败', 'error');
    }
  });

  // Settings & Gist Sync
  dom.gistSettingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    saveSettings({
      gistToken: dom.gistTokenInput.value.trim(),
      gistId: dom.gistIdInput.value.trim(),
      gistAutoSync: dom.gistAutoSyncToggle.checked,
    });
    renderSettings();
    showToast('同步配置已保存', 'success');
  });

  dom.btnGistPush.addEventListener('click', async () => {
    saveSettings({
      gistToken: dom.gistTokenInput.value.trim(),
      gistId: dom.gistIdInput.value.trim(),
      gistAutoSync: dom.gistAutoSyncToggle.checked,
    });
    dom.btnGistPush.disabled = true;
    try {
      const id = await pushToGist();
      dom.gistIdInput.value = id;
      renderSettings();
      showToast(`上传成功！Gist ID: ${id.slice(0, 8)}...`, 'success');
    } catch (err) {
      showToast(err.message || '上传失败', 'error');
    } finally {
      dom.btnGistPush.disabled = false;
    }
  });

  dom.btnGistPull.addEventListener('click', async () => {
    saveSettings({
      gistToken: dom.gistTokenInput.value.trim(),
      gistId: dom.gistIdInput.value.trim(),
    });
    dom.btnGistPull.disabled = true;
    try {
      const merged = await pullFromGist();
      renderSettings();
      renderLibrary();
      showToast(`拉取合并成功，共 ${merged.length} 部剧`, 'success');
    } catch (err) {
      showToast(err.message || '拉取失败', 'error');
    } finally {
      dom.btnGistPull.disabled = false;
    }
  });

  dom.btnExportJson.addEventListener('click', () => {
    const payload = exportBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `m3u8-player-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已导出 JSON 备份文件', 'success');
  });

  dom.inputImportJson.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed.shows;
      if (!Array.isArray(list)) throw new Error('无效的备份文件格式');
      const merged = mergeShowCollections(loadShows(), list);
      renderLibrary();
      showToast(`导入成功，当前片库共 ${merged.length} 部剧`, 'success');
    } catch (err) {
      showToast(err.message || '备份文件解析失败', 'error');
    } finally {
      e.target.value = '';
    }
  });

  dom.btnForceRefresh.addEventListener('click', () => {
    const u = new URL(window.location.href);
    u.searchParams.set('_', String(Date.now()));
    u.hash = '';
    window.location.replace(u.href);
  });

  dom.btnClearAll.addEventListener('click', () => {
    if (!window.confirm('确定清空本地所有剧集和播放进度吗？此操作无法撤销。')) return;
    player.stop();
    state.currentShowId = null;
    clearAllData();
    renderLibrary();
    showToast('本地数据已清空');
  });

  // Paste Share Code Modal (auto-imports immediately on pasting a ZJ: share code)
  dom.pasteModalClose.addEventListener('click', closePasteModal);
  dom.pasteModalCancel.addEventListener('click', closePasteModal);
  dom.pasteModal.addEventListener('click', (e) => {
    if (e.target === dom.pasteModal) closePasteModal();
  });
  let pasteDebounceTimer = null;
  dom.pasteModalInput.addEventListener('input', () => {
    clearTimeout(pasteDebounceTimer);
    pasteDebounceTimer = window.setTimeout(() => {
      const val = dom.pasteModalInput.value.trim();
      if (/ZJ:[zj]:[A-Za-z0-9\-_+=]{16,}/.test(val.replace(/\s+/g, ''))) {
        submitPasteModalText(val);
      }
    }, 150);
  });
  dom.pasteModalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitPasteModalText(dom.pasteModalInput.value);
  });

  // Share Code Fallback Modal
  dom.shareModalClose.addEventListener('click', closeShareModal);
  dom.shareModalCancel.addEventListener('click', closeShareModal);
  dom.shareModal.addEventListener('click', (e) => {
    if (e.target === dom.shareModal) closeShareModal();
  });
  dom.shareModalCopyBtn.addEventListener('click', async () => {
    const ok = await copyText(dom.shareModalInput.value, '分享码已复制到剪贴板！');
    if (ok) closeShareModal();
  });

  // Edit Show Modal
  dom.editModalClose.addEventListener('click', closeEditModal);
  dom.editModal.addEventListener('click', (e) => {
    if (e.target === dom.editModal) closeEditModal();
  });

  dom.editShowForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.currentShowId) return;
    const title = dom.editShowTitleInput.value.trim();
    const parsed = parseManualImportText(dom.editShowEpisodesInput.value, title);
    if (!parsed) {
      showToast('至少需要保留 1 条有效的 M3U8 地址', 'error');
      return;
    }

    updateShow(state.currentShowId, (show) => {
      show.title = title || show.title;
      const idx = Math.min(Math.max(0, show.activeSourceIndex || 0), show.sources.length - 1);
      show.sources[idx].episodes = parsed.sources[0].episodes;
      if (show.lastEpisodeIndex >= show.sources[idx].episodes.length) {
        show.lastEpisodeIndex = Math.max(0, show.sources[idx].episodes.length - 1);
      }
    });

    closeEditModal();
    renderPlayerChrome();
    showToast('片单已保存', 'success');
  });

  dom.editShowDeleteBtn.addEventListener('click', () => {
    if (!state.currentShowId) return;
    const show = getShowById(state.currentShowId);
    if (show && window.confirm(`确定删除《${show.title}》吗？`)) {
      player.stop();
      deleteShow(state.currentShowId);
      state.currentShowId = null;
      closeEditModal();
      switchView('library');
      showToast('已删除剧集');
    }
  });

  // Incoming URL hash or postMessage imports
  window.addEventListener('hashchange', () => {
    checkIncomingImport();
  });

  window.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'M3U8_PLAYER_IMPORT') return;
    const normalized = normalizeIncomingPayload(event.data.payload);
    if (normalized) handleImportedPayload(normalized);
  });
}

async function checkIncomingImport() {
  if (window.location.hash === '#view=import') {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    switchView('import');
    return true;
  }

  try {
    const incoming = await readImportFromLocation();
    if (incoming) {
      // Clean URL hash so refreshing doesn't re-import
      history.replaceState(null, '', window.location.pathname + window.location.search);
      handleImportedPayload(incoming);
      return true;
    }
  } catch (err) {
    showToast(err.message || '书签数据解析失败', 'error');
  }
  return false;
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

async function init() {
  player = new DramaPlayer(
    {
      video: dom.video,
      resumeBanner: dom.resumeBanner,
      resumeBannerText: dom.resumeBannerText,
      autoNextOverlay: dom.autoNextOverlay,
      autoNextLabel: dom.autoNextLabel,
      errorOverlay: dom.errorOverlay,
      errorTitle: dom.errorTitle,
      errorDesc: dom.errorDesc,
      errorOriginLink: dom.errorOriginLink,
      timeReadout: dom.timeReadout,
      saveIndicator: dom.saveIndicator,
      speedBtn: dom.speedBtn,
      hudSpeedBtn: dom.hudSpeedBtn,
    },
    {
      onStateChange: () => {
        renderPlayerChrome();
      },
      onProgressSaved: (triggerCloud) => {
        if (state.view === 'player') {
          renderPlayerChrome();
        }
        if (triggerCloud) {
          maybeAutoSyncGist();
        }
      },
    }
  );

  bindEvents();
  refreshBookmarkletTools();
  renderLibrary();

  // Notify opener window if launched via window.open
  if (window.opener && window.opener !== window) {
    try {
      window.opener.postMessage({ type: 'M3U8_PLAYER_READY' }, '*');
    } catch {
      // Cross-origin postMessage ignored
    }
  }

  const imported = await checkIncomingImport();
  if (!imported) {
    switchView('library');
  }
}

init();
