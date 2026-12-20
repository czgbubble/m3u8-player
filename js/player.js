/**
 * HLS / M3U8 playback engine with reliable iOS Safari & hls.js resume,
 * skip intro/outro, auto-next countdown, and lifecycle-safe progress saving.
 */

import {
  formatTime,
  getActiveSource,
  getShowById,
  loadSettings,
  markEpisodeWatched,
  recordProgress,
  saveSettings,
} from './storage.js?v=1.2.1';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export class DramaPlayer {
  constructor(dom, callbacks = {}) {
    this.dom = dom;
    this.cb = callbacks;

    this.hls = null;
    this.showId = null;
    this.episodeIndex = 0;
    this.isReadyToTrack = false;
    this.lastSavedAt = 0;
    this.pendingSeekTime = null;
    this.skipOutroTriggered = false;

    this.resumeBannerTimer = null;
    this.autoNextTimer = null;
    this.autoNextSeconds = 0;
    this.networkRecoveryAttempted = false;
    this.mediaRecoveryAttempted = false;

    this.bindVideoEvents();
    this.bindLifecycleEvents();
  }

  get video() {
    return this.dom.video;
  }

  get currentShow() {
    return this.showId ? getShowById(this.showId) : null;
  }

  get currentEpisodes() {
    const show = this.currentShow;
    return show ? getActiveSource(show).episodes : [];
  }

  get currentEpisode() {
    return this.currentEpisodes[this.episodeIndex] || null;
  }

  bindVideoEvents() {
    const v = this.video;

    v.addEventListener('loadedmetadata', () => {
      this.applyPendingSeek('loadedmetadata');
      this.applyPlaybackRate();
      this.updateTimeReadout();
    });

    v.addEventListener('canplay', () => {
      if (this.pendingSeekTime !== null) {
        this.applyPendingSeek('canplay');
      }
      this.isReadyToTrack = true;
    });

    v.addEventListener('timeupdate', () => {
      this.updateTimeReadout();
      if (!this.isReadyToTrack) return;

      const now = Date.now();
      if (now - this.lastSavedAt >= 2500) {
        this.flushProgress(false);
      }

      this.checkSkipOutro();
    });

    v.addEventListener('pause', () => {
      this.flushProgress(true);
    });

    v.addEventListener('seeked', () => {
      this.flushProgress(true);
    });

    v.addEventListener('webkitendfullscreen', () => {
      this.flushProgress(true);
    });

    v.addEventListener('ended', () => {
      this.handleEpisodeEnded();
    });

    v.addEventListener('error', () => {
      // Only handle native playback errors here; hls.js has its own fatal error handler
      if (!this.hls && this.currentEpisode) {
        this.showError(
          '视频加载失败',
          '该 M3U8 源可能存在跨域/防盗链限制、网络超时或临时链接已过期。'
        );
      }
    });
  }

  bindLifecycleEvents() {
    const flush = () => {
      if (this.isReadyToTrack && this.showId) {
        this.flushProgress(true);
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flush();
    });
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  }

  load(showId, epIndex = null, options = {}) {
    const show = getShowById(showId);
    if (!show) return false;

    // Save current episode progress before switching
    if (this.showId && this.isReadyToTrack) {
      this.flushProgress(false);
    }

    this.cancelAutoNext();
    this.hideError();
    this.hideResumeBanner();

    const episodes = getActiveSource(show).episodes;
    if (!episodes || episodes.length === 0) return false;

    const targetIndex =
      epIndex !== null && epIndex !== undefined
        ? Math.min(Math.max(0, epIndex), episodes.length - 1)
        : Math.min(Math.max(0, show.lastEpisodeIndex || 0), episodes.length - 1);

    this.showId = show.id;
    this.episodeIndex = targetIndex;
    this.isReadyToTrack = false;
    this.skipOutroTriggered = false;
    this.networkRecoveryAttempted = false;
    this.mediaRecoveryAttempted = false;

    const ep = episodes[targetIndex];
    const saved = show.progress && show.progress[targetIndex];
    const skipIntro = Number(show.skipIntro) || 0;

    let resumeTime = 0;
    let resumeReason = '';

    if (!options.restart && saved && saved.time > 3) {
      const almostFinished = saved.duration > 30 && saved.time / saved.duration >= 0.96;
      if (!almostFinished) {
        resumeTime = saved.time;
        resumeReason = `已自动定位到上次进度 ${formatTime(resumeTime)}`;
      }
    }

    if (resumeTime === 0 && !options.restart && skipIntro > 0) {
      resumeTime = skipIntro;
      resumeReason = `已自动跳过片头 ${skipIntro} 秒`;
    }

    this.pendingSeekTime = resumeTime > 0 ? resumeTime : null;
    this.pendingResumeReason = resumeReason;

    // Record immediately that this episode is the show's active episode
    recordProgress(show.id, targetIndex, saved ? saved.time : 0, saved ? saved.duration : 0);

    this.attachStream(ep.url, resumeTime, options.autoplay !== false);
    this.cb.onStateChange?.();
    return true;
  }

  attachStream(url, startPosition = 0, autoplay = true) {
    this.destroyHls();
    const v = this.video;
    v.pause();
    v.removeAttribute('src');
    v.load();

    const HlsLib = window.Hls;
    const isHlsUrl = /\.m3u8(\?|$|#)/i.test(url) || url.includes('m3u8');

    // Prefer hls.js when supported (Desktop & Android); Safari/iOS falls back to native HLS
    if (isHlsUrl && HlsLib && HlsLib.isSupported()) {
      const hls = new HlsLib({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: startPosition > 0 ? startPosition : -1,
        backBufferLength: 60,
        maxBufferLength: 45,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      this.hls = hls;

      hls.on(HlsLib.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(url);
      });

      hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
        this.applyPlaybackRate();
        if (autoplay) {
          v.play().catch(() => {
            // Autoplay blocked by mobile browser until user taps play; progress seek still applies
          });
        }
      });

      hls.on(HlsLib.Events.ERROR, (_event, data) => {
        if (!data || !data.fatal) return;

        if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR && !this.networkRecoveryAttempted) {
          this.networkRecoveryAttempted = true;
          hls.startLoad();
          return;
        }
        if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && !this.mediaRecoveryAttempted) {
          this.mediaRecoveryAttempted = true;
          hls.recoverMediaError();
          return;
        }

        const detail = data.response?.code
          ? `服务器返回 HTTP ${data.response.code}，可能是防盗链或链接已过期。`
          : '无法加载该 M3U8 流（可能是目标源未开放跨域 CORS，可尝试切换其他线路或回原站刷新）。';
        this.showError('当前线路播放失败', detail);
      });

      hls.attachMedia(v);
      return;
    }

    // Native HLS (iPhone/iPad Safari, macOS Safari) or direct mp4/webm stream
    v.src = url;
    v.load();
    if (autoplay) {
      v.play().catch(() => {});
    }
  }

  applyPendingSeek(_stage) {
    if (this.pendingSeekTime === null) return;
    const v = this.video;
    const target = this.pendingSeekTime;

    if (Number.isFinite(v.duration) && v.duration > 0 && target >= v.duration - 2) {
      this.pendingSeekTime = null;
      return;
    }

    try {
      // On iOS Safari, seeking works reliably once readyState >= 1
      if (v.readyState >= 1) {
        if (Math.abs(v.currentTime - target) > 1.5) {
          v.currentTime = target;
        }
        this.pendingSeekTime = null;
        this.isReadyToTrack = true;
        if (this.pendingResumeReason) {
          this.showResumeBanner(this.pendingResumeReason);
          this.pendingResumeReason = '';
        }
      }
    } catch {
      // Will retry on canplay
    }
  }

  flushProgress(triggerCloudSync = false) {
    if (!this.showId || !this.isReadyToTrack) return;
    const v = this.video;
    if (!Number.isFinite(v.currentTime) || v.currentTime < 1) return;

    this.lastSavedAt = Date.now();
    recordProgress(this.showId, this.episodeIndex, v.currentTime, v.duration);
    this.flashSaveIndicator();
    this.cb.onProgressSaved?.(triggerCloudSync);
  }

  checkSkipOutro() {
    if (this.skipOutroTriggered || this.autoNextTimer) return;
    const show = this.currentShow;
    if (!show || !show.skipOutro || show.skipOutro <= 0) return;

    const v = this.video;
    if (!Number.isFinite(v.duration) || v.duration < 60) return;

    const remaining = v.duration - v.currentTime;
    if (remaining > 0 && remaining <= show.skipOutro && this.hasNextEpisode()) {
      this.skipOutroTriggered = true;
      markEpisodeWatched(this.showId, this.episodeIndex, v.duration);
      this.startAutoNextCountdown('即将跳过片尾，播放下一集');
    }
  }

  handleEpisodeEnded() {
    if (!this.showId) return;
    markEpisodeWatched(this.showId, this.episodeIndex, this.video.duration);
    this.cb.onProgressSaved?.(true);

    const settings = loadSettings();
    if (settings.autoNext && this.hasNextEpisode()) {
      this.startAutoNextCountdown('本集已播完，即将播放下一集');
    }
  }

  hasPrevEpisode() {
    return this.episodeIndex > 0;
  }

  hasNextEpisode() {
    return this.episodeIndex < this.currentEpisodes.length - 1;
  }

  playPrev() {
    if (!this.hasPrevEpisode()) return false;
    return this.load(this.showId, this.episodeIndex - 1);
  }

  playNext() {
    if (!this.hasNextEpisode()) return false;
    return this.load(this.showId, this.episodeIndex + 1);
  }

  restartCurrent() {
    if (!this.showId) return;
    this.hideResumeBanner();
    this.video.currentTime = 0;
    this.video.play().catch(() => {});
    this.flushProgress(false);
  }

  seekBy(deltaSeconds) {
    const v = this.video;
    if (!Number.isFinite(v.currentTime)) return;
    const max = Number.isFinite(v.duration) ? v.duration : v.currentTime + Math.max(0, deltaSeconds);
    v.currentTime = Math.min(Math.max(0, v.currentTime + deltaSeconds), max);
    this.flushProgress(false);
  }

  cycleSpeed() {
    const settings = loadSettings();
    const cur = settings.playbackRate || 1;
    const idx = SPEED_OPTIONS.indexOf(cur);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    saveSettings({ playbackRate: next });
    this.applyPlaybackRate();
    return next;
  }

  applyPlaybackRate() {
    const rate = loadSettings().playbackRate || 1;
    const label = `${rate.toFixed(rate % 1 === 0 ? 1 : 2)}x`;
    this.video.playbackRate = rate;
    if (this.dom.speedBtn) {
      this.dom.speedBtn.textContent = label;
    }
    if (this.dom.hudSpeedBtn) {
      this.dom.hudSpeedBtn.textContent = label;
    }
  }

  startAutoNextCountdown(prefixText) {
    this.cancelAutoNext();
    const nextEp = this.currentEpisodes[this.episodeIndex + 1];
    if (!nextEp) return;

    this.autoNextSeconds = 3;
    const render = () => {
      this.dom.autoNextLabel.textContent = `${prefixText}：${nextEp.name} (${this.autoNextSeconds}s)`;
    };
    render();
    this.dom.autoNextOverlay.hidden = false;

    this.autoNextTimer = window.setInterval(() => {
      this.autoNextSeconds -= 1;
      if (this.autoNextSeconds <= 0) {
        this.cancelAutoNext();
        this.playNext();
      } else {
        render();
      }
    }, 1000);
  }

  cancelAutoNext() {
    if (this.autoNextTimer) {
      clearInterval(this.autoNextTimer);
      this.autoNextTimer = null;
    }
    if (this.dom.autoNextOverlay) {
      this.dom.autoNextOverlay.hidden = true;
    }
  }

  showResumeBanner(text) {
    if (!this.dom.resumeBanner) return;
    clearTimeout(this.resumeBannerTimer);
    this.dom.resumeBannerText.textContent = text;
    this.dom.resumeBanner.hidden = false;
    this.resumeBannerTimer = window.setTimeout(() => {
      this.hideResumeBanner();
    }, 6500);
  }

  hideResumeBanner() {
    clearTimeout(this.resumeBannerTimer);
    if (this.dom.resumeBanner) {
      this.dom.resumeBanner.hidden = true;
    }
  }

  showError(title, desc) {
    if (!this.dom.errorOverlay) return;
    this.dom.errorTitle.textContent = title;
    this.dom.errorDesc.textContent = desc;
    const show = this.currentShow;
    if (show && show.originUrl) {
      this.dom.errorOriginLink.href = show.originUrl;
      this.dom.errorOriginLink.hidden = false;
    } else {
      this.dom.errorOriginLink.hidden = true;
    }
    this.dom.errorOverlay.hidden = false;
  }

  hideError() {
    if (this.dom.errorOverlay) {
      this.dom.errorOverlay.hidden = true;
    }
  }

  updateTimeReadout() {
    if (!this.dom.timeReadout) return;
    const cur = this.video.currentTime || 0;
    const dur = Number.isFinite(this.video.duration) ? this.video.duration : 0;
    this.dom.timeReadout.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  }

  flashSaveIndicator() {
    const el = this.dom.saveIndicator;
    if (!el) return;
    el.textContent = `已保存 ${formatTime(this.video.currentTime)}`;
    el.classList.add('is-saving');
    clearTimeout(this._saveIndTimer);
    this._saveIndTimer = window.setTimeout(() => {
      el.classList.remove('is-saving');
    }, 1200);
  }

  retry() {
    if (!this.showId) return;
    this.load(this.showId, this.episodeIndex, { autoplay: true });
  }

  destroyHls() {
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        // Ignore cleanup errors
      }
      this.hls = null;
    }
  }

  stop() {
    this.flushProgress(true);
    this.cancelAutoNext();
    this.destroyHls();
    this.video.pause();
  }
}
