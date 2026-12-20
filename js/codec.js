/**
 * Compact payload encoding/decoding for Bookmarklet -> GitHub Pages transfer,
 * plus flexible manual playlist text parsing.
 */

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const clean = String(str || '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '');
  if (!clean || clean.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(clean)) {
    throw new Error('分享码格式无效或不完整，请回到原页面重新点「复制分享码」再粘贴');
  }
  const padded = clean + '==='.slice((clean.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encodePayload(obj) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(jsonBytes);
      writer.close();
      const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
      return 'z:' + bytesToBase64Url(compressed);
    } catch {
      // Fall through to plain base64url
    }
  }
  return 'j:' + bytesToBase64Url(jsonBytes);
}

export async function decodePayload(token) {
  if (!token || typeof token !== 'string') return null;
  const trimmed = token.trim();

  if (trimmed.startsWith('z:')) {
    const bytes = base64UrlToBytes(trimmed.slice(2));
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持解压压缩书签数据，请升级浏览器或使用复制粘贴导入。');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = await new Response(ds.readable).text();
    return JSON.parse(out);
  }

  if (trimmed.startsWith('j:')) {
    const bytes = base64UrlToBytes(trimmed.slice(2));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // Raw base64url JSON fallback
  const bytes = base64UrlToBytes(trimmed);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function buildShareObject(show) {
  if (!show || !Array.isArray(show.sources) || show.sources.length === 0) {
    throw new Error('当前剧集没有可分享的线路数据');
  }
  const compact = {
    t: show.title || '未命名剧集',
    p: show.poster || '',
    o: show.originUrl || '',
    a: Number.isInteger(show.activeSourceIndex) ? show.activeSourceIndex : 0,
    i: Number.isInteger(show.lastEpisodeIndex) ? show.lastEpisodeIndex : 0,
    s: show.sources.map((src) => ({
      n: src.name,
      e: (src.episodes || []).map((ep) => [ep.name, ep.url]),
    })),
  };

  if (show.skipIntro > 0) compact.si = show.skipIntro;
  if (show.skipOutro > 0) compact.so = show.skipOutro;

  if (show.progress && typeof show.progress === 'object') {
    const progOut = {};
    for (const [k, v] of Object.entries(show.progress)) {
      if (v && (v.time > 0 || v.watched)) {
        progOut[k] = [
          Math.floor(v.time || 0),
          Math.floor(v.duration || 0),
          v.watched ? 1 : 0,
          v.updatedAt || Date.now(),
        ];
      }
    }
    if (Object.keys(progOut).length > 0) {
      compact.pr = progOut;
    }
  }
  return compact;
}

/**
 * 100% synchronous Share Code encoder (`ZJ:j:...`) so iOS Chrome/Safari
 * can call navigator.clipboard.writeText() immediately inside the tap gesture.
 */
export function encodeShareCodeSync(show) {
  const compact = buildShareObject(show);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(compact));
  return 'ZJ:j:' + bytesToBase64Url(jsonBytes);
}

/**
 * Compressed async Share Code encoder (`ZJ:z:...`).
 */
export async function encodeShareCode(show) {
  const compact = buildShareObject(show);
  const token = await encodePayload(compact);
  return 'ZJ:' + token;
}

/**
 * Normalize compact or full payload from bookmarklet/userscript/share-code/JSON into standard show input:
 * { title, poster, originUrl, activeSourceIndex, currentIndex, sources, progress, skipIntro, skipOutro }
 */
export function normalizeIncomingPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const title = String(raw.t || raw.title || '').trim() || '未命名剧集';
  const poster = String(raw.p || raw.poster || '').trim();
  let originUrl = String(raw.o || raw.originUrl || '').trim();
  if (originUrl) {
    try {
      const u = new URL(originUrl);
      u.searchParams.delete('__cf_chl_tk');
      originUrl = u.href;
    } catch {
      // Keep original string if not parseable
    }
  }
  const currentIndex = Number.isInteger(raw.i) ? raw.i : (Number.isInteger(raw.currentIndex) ? raw.currentIndex : 0);
  const activeSourceIndex = Number.isInteger(raw.a)
    ? raw.a
    : (Number.isInteger(raw.activeSourceIndex) ? raw.activeSourceIndex : -1);

  const sources = [];

  // Compact multi-source format: s: [{ n: '线路1', e: [['第1集', 'https://...'], ...] }]
  const rawSources = raw.s || raw.sources;
  if (Array.isArray(rawSources) && rawSources.length > 0) {
    rawSources.forEach((src, idx) => {
      const srcName = String(src.n || src.name || `线路 ${idx + 1}`).trim();
      const rawEps = src.e || src.episodes || [];
      const episodes = normalizeEpisodeList(rawEps);
      if (episodes.length > 0) {
        sources.push({ name: srcName, episodes });
      }
    });
  }

  // Single-source format: e / episodes
  if (sources.length === 0) {
    const rawEps = raw.e || raw.episodes;
    if (Array.isArray(rawEps) && rawEps.length > 0) {
      const episodes = normalizeEpisodeList(rawEps);
      if (episodes.length > 0) {
        sources.push({ name: String(raw.source || '默认线路'), episodes });
      }
    }
  }

  // Single URL fallback
  if (sources.length === 0 && (raw.url || raw.u)) {
    const url = sanitizeUrl(raw.url || raw.u);
    if (url) {
      sources.push({
        name: String(raw.source || '默认线路'),
        episodes: [{ name: '正片', url }],
      });
    }
  }

  if (sources.length === 0) return null;

  // Optional progress map (from share code or full show object)
  let progress = null;
  if (raw.pr && typeof raw.pr === 'object') {
    progress = {};
    for (const [k, arr] of Object.entries(raw.pr)) {
      if (Array.isArray(arr)) {
        progress[k] = {
          time: Number(arr[0]) || 0,
          duration: Number(arr[1]) || 0,
          watched: Boolean(arr[2]),
          updatedAt: Number(arr[3]) || Date.now(),
        };
      }
    }
  } else if (raw.progress && typeof raw.progress === 'object') {
    progress = raw.progress;
  }

  return {
    title,
    poster,
    originUrl,
    activeSourceIndex,
    currentIndex: Math.max(0, currentIndex),
    sources,
    progress,
    skipIntro: Number(raw.si ?? raw.skipIntro) || 0,
    skipOutro: Number(raw.so ?? raw.skipOutro) || 0,
  };
}

function normalizeEpisodeList(list) {
  const result = [];
  const seenUrls = new Set();

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    let name = '';
    let url = '';

    if (Array.isArray(item)) {
      name = String(item[0] || '').trim();
      url = sanitizeUrl(item[1]);
    } else if (typeof item === 'string') {
      const parsed = parseSingleLine(item, result.length);
      if (parsed) {
        name = parsed.name;
        url = parsed.url;
      }
    } else if (item && typeof item === 'object') {
      name = String(item.name || item.n || '').trim();
      url = sanitizeUrl(item.url || item.u);
    }

    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    result.push({
      name: name || `第 ${result.length + 1} 集`,
      url,
    });
  }
  return result;
}

export function sanitizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let url = raw.trim().replace(/\\\//g, '/');
  if (url.startsWith('//')) {
    url = 'https:' + url;
  }
  if (!/^https?:\/\//i.test(url)) return '';
  return url;
}

function parseSingleLine(line, idx) {
  const clean = line.trim();
  if (!clean) return null;

  // Format: 第01集$https://...m3u8  or  第01集,https://...  or  第01集|https://...
  const sepMatch = clean.match(/^(.+?)\s*[\$|,]\s*(https?:\/\/\S+|\/\/\S+)$/i);
  if (sepMatch) {
    const url = sanitizeUrl(sepMatch[2]);
    if (!url) return null;
    return { name: sepMatch[1].trim(), url };
  }

  // Raw URL inside line
  const urlMatch = clean.match(/(https?:\/\/[^\s"'<>]+|\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*)/i);
  if (urlMatch) {
    const url = sanitizeUrl(urlMatch[1]);
    if (!url) return null;
    const prefix = clean.slice(0, urlMatch.index).replace(/[:：\-|,\s]+$/, '').trim();
    return { name: prefix || `第 ${idx + 1} 集`, url };
  }

  return null;
}

/**
 * Parse manual text pasted by user:
 * - JSON object/array exported from bookmarklet or backup
 * - Multiple lines of "第01集$https://...m3u8" or raw URLs
 * - Single string containing "#" separated episodes (common CMS format: "第1集$url1#第2集$url2")
 */
export function parseManualImportText(text, fallbackTitle = '', sourceName = '默认线路') {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;

  // Try JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const episodes = normalizeEpisodeList(parsed);
        if (episodes.length > 0) {
          return {
            title: fallbackTitle.trim() || '导入的剧集',
            poster: '',
            originUrl: '',
            currentIndex: 0,
            sources: [{ name: sourceName.trim() || '默认线路', episodes }],
          };
        }
      } else {
        const normalized = normalizeIncomingPayload(parsed);
        if (normalized) {
          if (fallbackTitle.trim()) normalized.title = fallbackTitle.trim();
          return normalized;
        }
      }
    } catch {
      // Not valid JSON; proceed as text lines
    }
  }

  // Support CMS inline "#" separator when there are no newlines but multiple "$"
  let lines = trimmed.split(/\r?\n/);
  if (lines.length === 1 && trimmed.includes('$') && trimmed.includes('#')) {
    lines = trimmed.split('#');
  }

  const episodes = [];
  const seen = new Set();
  for (const line of lines) {
    const item = parseSingleLine(line, episodes.length);
    if (item && !seen.has(item.url)) {
      seen.add(item.url);
      episodes.push(item);
    }
  }

  if (episodes.length === 0) return null;

  return {
    title: fallbackTitle.trim() || (episodes.length === 1 ? '单集影片' : `剧集 (${episodes.length} 集)`),
    poster: '',
    originUrl: '',
    currentIndex: 0,
    sources: [{ name: sourceName.trim() || '默认线路', episodes }],
  };
}

/**
 * Smart async import parser accepting:
 * - Share codes (`ZJ:z:...` or `ZJ:j:...`)
 * - Full share/bookmarklet URLs containing `#import=...`
 * - Raw compressed tokens (`z:...` / `j:...`)
 * - JSON / CMS text / raw m3u8 URLs
 */
export async function parseSmartImportInput(text, fallbackTitle = '', sourceName = '默认线路') {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;

  // Give a clear hint if the user accidentally pasted the bookmarklet code instead of a Share Code
  if (/^javascript:/i.test(trimmed)) {
    throw new Error('你粘贴的是「书签代码」，不是剧集分享码。请先在剧集页点「复制分享码」再回来粘贴。');
  }

  // Strip whitespace/newlines so line-wrapped Share Codes from Notes/chat still decode cleanly
  const noWs = trimmed.replace(/\s+/g, '');
  const zjMatch = noWs.match(/ZJ:([zj]:[A-Za-z0-9\-_+=]+)/);
  if (zjMatch) {
    const raw = await decodePayload(zjMatch[1]);
    const normalized = normalizeIncomingPayload(raw);
    if (normalized && fallbackTitle.trim()) normalized.title = fallbackTitle.trim();
    return normalized;
  }

  // Extract token from a pasted URL containing `#import=z:...` or `#import=j:...`
  const hashMatch = trimmed.match(/[#&]import=([zj](?:%3A|:)[A-Za-z0-9\-_+=%]+)/i);
  if (hashMatch) {
    const raw = await decodePayload(decodeURIComponent(hashMatch[1]));
    const normalized = normalizeIncomingPayload(raw);
    if (normalized && fallbackTitle.trim()) normalized.title = fallbackTitle.trim();
    return normalized;
  }

  // Raw compressed/encoded token (`z:...` or `j:...`)
  if (/^[zj]:[A-Za-z0-9\-_+=]{12,}$/.test(noWs)) {
    const raw = await decodePayload(noWs);
    const normalized = normalizeIncomingPayload(raw);
    if (normalized && fallbackTitle.trim()) normalized.title = fallbackTitle.trim();
    return normalized;
  }

  return parseManualImportText(trimmed, fallbackTitle, sourceName);
}

/**
 * Check current location hash/query for an incoming import payload.
 */
export async function readImportFromLocation() {
  const hash = window.location.hash || '';
  const hashMatch = hash.match(/[#&]import=([^&]+)/);
  if (hashMatch && hashMatch[1]) {
    const raw = await decodePayload(decodeURIComponent(hashMatch[1]));
    return normalizeIncomingPayload(raw);
  }

  const params = new URLSearchParams(window.location.search);
  const directUrl = params.get('url');
  if (directUrl) {
    return normalizeIncomingPayload({
      title: params.get('title') || '外链播放',
      url: directUrl,
      originUrl: params.get('origin') || '',
    });
  }

  return null;
}
