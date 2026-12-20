/**
 * LocalStorage persistence for shows, per-episode playback progress,
 * user preferences, JSON backup, and optional GitHub Gist cloud sync.
 */

const STORAGE_KEY_SHOWS = 'm3u8_player_shows_v1';
const STORAGE_KEY_SETTINGS = 'm3u8_player_settings_v1';
const GIST_FILENAME = 'm3u8-player-sync.json';

const DEFAULT_SETTINGS = {
  autoNext: true,
  playbackRate: 1,
  gistToken: '',
  gistId: '',
  gistAutoSync: false,
  lastSyncedAt: 0,
};

function generateId() {
  return 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[\s\-_·:：()（）\[\]【】]/g, '');
}

function normalizeOriginKey(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/+$/, '').toLowerCase();
  } catch {
    return '';
  }
}

export function loadShows() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SHOWS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveShows(shows) {
  try {
    localStorage.setItem(STORAGE_KEY_SHOWS, JSON.stringify(shows));
  } catch (err) {
    console.error('Failed to save shows:', err);
  }
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial) {
  const next = { ...loadSettings(), ...partial };
  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(next));
  } catch (err) {
    console.error('Failed to save settings:', err);
  }
  return next;
}

export function getShowById(showId) {
  return loadShows().find((s) => s.id === showId) || null;
}

export function getActiveSource(show) {
  if (!show || !Array.isArray(show.sources) || show.sources.length === 0) {
    return { name: '默认线路', episodes: [] };
  }
  const idx = Math.min(Math.max(0, show.activeSourceIndex || 0), show.sources.length - 1);
  return show.sources[idx];
}

/**
 * Insert a new show or merge updated episodes into an existing show
 * while preserving all existing episode progress and skip settings.
 */
export function upsertShow(incoming) {
  const shows = loadShows();
  const now = Date.now();
  const originKey = normalizeOriginKey(incoming.originUrl);
  const titleKey = normalizeTitleKey(incoming.title);

  let existing = shows.find((s) => {
    if (originKey && normalizeOriginKey(s.originUrl) === originKey) return true;
    if (titleKey && normalizeTitleKey(s.title) === titleKey) return true;
    return false;
  });

  if (existing) {
    const updatedSources = mergeSources(existing.sources || [], incoming.sources || []);
    existing.title = incoming.title || existing.title;
    if (incoming.poster) existing.poster = incoming.poster;
    if (incoming.originUrl) existing.originUrl = incoming.originUrl;
    existing.sources = updatedSources;

    if (
      Number.isInteger(incoming.activeSourceIndex) &&
      incoming.activeSourceIndex >= 0 &&
      incoming.activeSourceIndex < incoming.sources.length
    ) {
      const targetName = incoming.sources[incoming.activeSourceIndex].name;
      const resolvedIdx = updatedSources.findIndex((s) => s.name === targetName);
      if (resolvedIdx >= 0) existing.activeSourceIndex = resolvedIdx;
    } else if (existing.activeSourceIndex >= updatedSources.length) {
      existing.activeSourceIndex = 0;
    }

    const activeSrc = getActiveSource(existing);
    if (incoming.progress && typeof incoming.progress === 'object') {
      existing.progress = existing.progress || {};
      for (const [epKey, inProg] of Object.entries(incoming.progress)) {
        const curProg = existing.progress[epKey];
        if (!curProg || (inProg.updatedAt || 0) > (curProg.updatedAt || 0)) {
          existing.progress[epKey] = inProg;
        }
      }
      if (Number.isInteger(incoming.currentIndex) && incoming.currentIndex >= 0 && incoming.currentIndex < activeSrc.episodes.length) {
        existing.lastEpisodeIndex = incoming.currentIndex;
      }
    }
    if (incoming.skipIntro > 0 && !existing.skipIntro) existing.skipIntro = incoming.skipIntro;
    if (incoming.skipOutro > 0 && !existing.skipOutro) existing.skipOutro = incoming.skipOutro;

    if (existing.lastEpisodeIndex >= activeSrc.episodes.length) {
      existing.lastEpisodeIndex = Math.max(0, activeSrc.episodes.length - 1);
    }
    existing.updatedAt = now;
    saveShows(shows);
    return { show: existing, isUpdate: true };
  }

  const initialSourceIdx =
    Number.isInteger(incoming.activeSourceIndex) &&
    incoming.activeSourceIndex >= 0 &&
    incoming.activeSourceIndex < incoming.sources.length
      ? incoming.activeSourceIndex
      : 0;
  const initialEpCount = incoming.sources[initialSourceIdx]?.episodes?.length || 1;

  const created = {
    id: generateId(),
    title: incoming.title || '未命名剧集',
    poster: incoming.poster || '',
    originUrl: incoming.originUrl || '',
    sources: incoming.sources,
    activeSourceIndex: initialSourceIdx,
    lastEpisodeIndex: Math.min(Math.max(0, incoming.currentIndex || 0), Math.max(0, initialEpCount - 1)),
    progress: incoming.progress && typeof incoming.progress === 'object' ? { ...incoming.progress } : {},
    skipIntro: Number(incoming.skipIntro) || 0,
    skipOutro: Number(incoming.skipOutro) || 0,
    createdAt: now,
    updatedAt: now,
  };

  shows.unshift(created);
  saveShows(shows);
  return { show: created, isUpdate: false };
}

function mergeSources(oldSources, newSources) {
  const incomingHasMulti = newSources.some((s) => (s.episodes || []).length > 1) || newSources.length > 1;
  // Drop temporary 1-episode runtime fallback once full multi-episode sources are imported
  const filteredOld = incomingHasMulti
    ? oldSources.filter((s) => !(s.name === '实时捕获源' && (s.episodes || []).length <= 1))
    : oldSources;

  const result = filteredOld.map((s) => ({ ...s, episodes: [...(s.episodes || [])] }));

  for (const incomingSrc of newSources) {
    const matchIdx = result.findIndex((s) => s.name === incomingSrc.name);
    if (matchIdx >= 0) {
      // Replace with fresher links (handles updated ongoing episodes & refreshed expired tokens)
      result[matchIdx] = {
        name: incomingSrc.name,
        episodes: incomingSrc.episodes,
      };
    } else {
      result.push(incomingSrc);
    }
  }
  return result;
}

export function updateShow(showId, mutator) {
  const shows = loadShows();
  const target = shows.find((s) => s.id === showId);
  if (!target) return null;
  mutator(target);
  target.updatedAt = Date.now();
  saveShows(shows);
  return target;
}

export function deleteShow(showId) {
  const shows = loadShows().filter((s) => s.id !== showId);
  saveShows(shows);
  return shows;
}

export function recordProgress(showId, epIndex, time, duration) {
  if (!showId || epIndex < 0 || !Number.isFinite(time)) return null;
  const safeTime = Math.max(0, Math.floor(time));
  const safeDuration = Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 0;

  return updateShow(showId, (show) => {
    if (!show.progress || typeof show.progress !== 'object') {
      show.progress = {};
    }
    const prev = show.progress[epIndex] || {};
    const finalDuration = safeDuration || prev.duration || 0;
    const watched = prev.watched || (finalDuration > 30 && safeTime / finalDuration >= 0.92);

    show.lastEpisodeIndex = epIndex;
    show.progress[epIndex] = {
      time: safeTime,
      duration: finalDuration,
      watched,
      updatedAt: Date.now(),
    };
  });
}

export function markEpisodeWatched(showId, epIndex, duration) {
  return updateShow(showId, (show) => {
    if (!show.progress) show.progress = {};
    const prev = show.progress[epIndex] || {};
    const finalDuration = (Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : prev.duration) || 0;
    show.progress[epIndex] = {
      time: finalDuration,
      duration: finalDuration,
      watched: true,
      updatedAt: Date.now(),
    };
  });
}

export function clearAllData() {
  localStorage.removeItem(STORAGE_KEY_SHOWS);
}

/**
 * Merge two show arrays (used for JSON backup restore & Gist sync)
 * keeping newer per-episode progress and latest episode lists.
 */
export function mergeShowCollections(localShows, remoteShows) {
  const byKey = new Map();

  const keyFor = (s) => {
    const o = normalizeOriginKey(s.originUrl);
    if (o) return 'o:' + o;
    const t = normalizeTitleKey(s.title);
    if (t) return 't:' + t;
    return 'id:' + s.id;
  };

  for (const s of localShows) {
    byKey.set(keyFor(s), structuredClone(s));
  }

  for (const remote of remoteShows) {
    if (!remote || !remote.title) continue;
    const key = keyFor(remote);
    const local = byKey.get(key);
    if (!local) {
      byKey.set(key, structuredClone(remote));
      continue;
    }

    // Merge progress episode by episode, keeping the more recently updated timestamp
    const mergedProgress = { ...(local.progress || {}) };
    for (const [epKey, rProg] of Object.entries(remote.progress || {})) {
      const lProg = mergedProgress[epKey];
      if (!lProg || (rProg.updatedAt || 0) > (lProg.updatedAt || 0)) {
        mergedProgress[epKey] = rProg;
      }
    }

    const remoteIsNewer = (remote.updatedAt || 0) > (local.updatedAt || 0);
    const merged = {
      ...(remoteIsNewer ? remote : local),
      id: local.id,
      sources: mergeSources(local.sources || [], remote.sources || []),
      progress: mergedProgress,
      updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
    };
    byKey.set(key, merged);
  }

  const list = Array.from(byKey.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  saveShows(list);
  return list;
}

export function exportBackupPayload() {
  return {
    version: 1,
    exportedAt: Date.now(),
    shows: loadShows(),
  };
}

/**
 * GitHub Gist Sync Helpers
 */
export async function pushToGist() {
  const settings = loadSettings();
  if (!settings.gistToken) {
    throw new Error('请先填写 GitHub Token（需要 gist 权限）。');
  }

  const content = JSON.stringify(exportBackupPayload(), null, 2);
  const headers = {
    Authorization: `Bearer ${settings.gistToken.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  let url = 'https://api.github.com/gists';
  let method = 'POST';
  const body = {
    description: '追剧小站 (M3U8 Player) 自动同步数据',
    public: false,
    files: {
      [GIST_FILENAME]: { content },
    },
  };

  if (settings.gistId && settings.gistId.trim()) {
    url = `https://api.github.com/gists/${encodeURIComponent(settings.gistId.trim())}`;
    method = 'PATCH';
    delete body.public;
  }

  const res = await fetch(url, { method, headers, body: JSON.stringify(body) });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`上传失败 (HTTP ${res.status})${errText ? ': ' + errText.slice(0, 100) : ''}`);
  }

  const data = await res.json();
  saveSettings({
    gistId: data.id,
    lastSyncedAt: Date.now(),
  });
  return data.id;
}

export async function pullFromGist() {
  const settings = loadSettings();
  if (!settings.gistToken || !settings.gistId) {
    throw new Error('拉取需要同时填写 GitHub Token 和 Gist ID。');
  }

  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(settings.gistId.trim())}`, {
    headers: {
      Authorization: `Bearer ${settings.gistToken.trim()}`,
      Accept: 'application/vnd.github+json',
    },
  });

  if (!res.ok) {
    throw new Error(`拉取失败 (HTTP ${res.status})`);
  }

  const data = await res.json();
  const file = data.files && data.files[GIST_FILENAME];
  if (!file || !file.content) {
    throw new Error(`Gist 中未找到 ${GIST_FILENAME} 文件。`);
  }

  const parsed = JSON.parse(file.content);
  const remoteShows = Array.isArray(parsed.shows) ? parsed.shows : [];
  const merged = mergeShowCollections(loadShows(), remoteShows);
  saveSettings({ lastSyncedAt: Date.now() });
  return merged;
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatRelativeTime(ts) {
  if (!ts) return '';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
