/**
 * Generates the universal mobile-friendly Bookmarklet and Tampermonkey/Userscripts
 * extractor targeting the current deployed GitHub Pages URL.
 * Includes dedicated same-origin `/api/getRes*` multi-line extraction for ikanbot.com
 * (supporting 100+ episode lines & auto-matching the currently playing line/episode),
 * plus generic DOM/script/resource fallback for other video sites.
 */

export function getPlayerBaseUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = '';
  return url.href;
}

function extractorSource(PLAYER_URL) {
  (async function () {
    const toast = (msg) => {
      let el = document.getElementById('__m3u8_bm_toast');
      if (!el) {
        el = document.createElement('div');
        el.id = '__m3u8_bm_toast';
        el.style.cssText =
          'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:2147483647;background:#14161d;color:#fbbf24;border:1px solid rgba(245,158,11,0.5);border-radius:999px;padding:9px 16px;font-size:13px;font-weight:600;font-family:-apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,0.55);white-space:nowrap;';
        document.body.appendChild(el);
      }
      el.textContent = msg;
      return el;
    };

    const removeToast = () => {
      const el = document.getElementById('__m3u8_bm_toast');
      if (el) el.remove();
    };

    const cleanUrl = (u) => {
      if (!u || typeof u !== 'string') return '';
      let s = u.trim().replace(/\\\//g, '/').replace(/&amp;/g, '&');
      if (s.startsWith('//')) s = 'https:' + s;
      return /^https?:\/\/.+\.m3u8/i.test(s) ? s : '';
    };

    const getTitle = () => {
      const selectors = [
        'h1',
        '.video-title',
        '.play-title',
        '.movie-title',
        'meta[property="og:title"]',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const txt = (el.getAttribute('content') || el.textContent || '').trim();
        if (txt && txt.length >= 1 && txt.length <= 80) {
          return txt
            .replace(/\s*[-_|–—]\s*(爱看机器人|ikanbot|在线观看|免费观看|高清|完整版).*$/i, '')
            .trim();
        }
      }
      return (document.title || '未命名剧集')
        .replace(/\s*[-_|–—]\s*(爱看机器人|ikanbot|在线观看|免费观看).*$/i, '')
        .trim();
    };

    const getPoster = () => {
      const meta = document.querySelector('meta[property="og:image"]');
      if (meta && meta.content) return meta.content;
      const v = document.querySelector('video[poster]');
      if (v && v.poster) return v.poster;
      const img = document.querySelector('.poster img, .cover img, .vod-img img, .detail-pic img');
      return img ? (img.currentSrc || img.src || '') : '';
    };

    toast('正在提取全集 M3U8 (v1.2.1)...');

    // Collect currently playing m3u8 URLs first so we can auto-match active line & episode
    const playingUrls = [];
    document.querySelectorAll('video, source').forEach((el) => {
      const u = cleanUrl(el.currentSrc || el.src || '');
      if (u && !playingUrls.includes(u)) playingUrls.push(u);
    });
    const perfEntries =
      typeof performance !== 'undefined' && performance.getEntriesByType
        ? performance.getEntriesByType('resource') || []
        : [];
    for (let i = perfEntries.length - 1; i >= 0; i--) {
      const u = cleanUrl(perfEntries[i].name || '');
      if (u && !playingUrls.includes(u)) playingUrls.push(u);
    }

    const sources = [];
    let activeSourceIdx = -1;
    let detectedActiveIdx = 0;

    // Strategy 0: Dedicated same-origin `/api/getRes*` extractor (e.g. ikanbot.com multi-line 100+ episodes)
    try {
      let apiUrl = '';
      for (let i = perfEntries.length - 1; i >= 0; i--) {
        const name = perfEntries[i].name || '';
        if (/\/api\/getRes/i.test(name)) {
          apiUrl = name;
          break;
        }
      }

      if (!apiUrl) {
        const cidEl = document.getElementById('current_id');
        const tokEl = document.getElementById('e_token');
        const mtypeEl = document.getElementById('mtype');
        const cid = cidEl ? (cidEl.value || '').trim() : '';
        let etok = tokEl ? (tokEl.value || '').trim() : '';
        const mtype = mtypeEl ? (mtypeEl.value || '2').trim() : '2';

        if (cid && (etok || window.v_tks)) {
          let tks = typeof window.v_tks === 'string' && window.v_tks ? window.v_tks : '';
          if (!tks && cid.length >= 4 && etok.length >= 32) {
            const tail = cid.slice(-4);
            const parts = [];
            for (let k = 0; k < tail.length; k++) {
              const num = parseInt(tail[k], 10);
              if (Number.isNaN(num)) break;
              const begin = (num % 3) + 1;
              parts.push(etok.substring(begin, begin + 8));
              etok = etok.substring(begin + 8);
            }
            tks = parts.join('');
          }
          if (tks) {
            apiUrl = `${location.origin}/api/getResN?videoId=${encodeURIComponent(cid)}&mtype=${encodeURIComponent(mtype)}&token=${encodeURIComponent(tks)}`;
          }
        }
      }

      if (apiUrl) {
        const resp = await fetch(apiUrl, { credentials: 'include' });
        if (resp.ok) {
          const json = await resp.json();
          const list = json && json.data && Array.isArray(json.data.list) ? json.data.list : [];
          for (let li = 0; li < list.length; li++) {
            const item = list[li];
            const rawRes = item && item.resData;
            let entries = [];
            if (Array.isArray(rawRes)) {
              entries = rawRes;
            } else if (typeof rawRes === 'string') {
              try {
                const parsed = JSON.parse(rawRes);
                entries = Array.isArray(parsed) ? parsed : [parsed];
              } catch {
                const m = rawRes.replace(/\\/g, '').match(/"flag":"([^"]*)","url":"([^"]*)"/);
                if (m) entries = [{ flag: m[1], url: m[2] }];
              }
            }

            for (const ent of entries) {
              const urlStr = ent && ent.url ? String(ent.url) : '';
              if (!urlStr) continue;
              const flag = ent.flag ? String(ent.flag).trim() : '';
              const eps = [];
              const seenEp = new Set();
              const chunks = urlStr.split(/#+/);
              for (const ch of chunks) {
                if (!ch) continue;
                const segs = ch.split('$');
                let epUrl = '';
                for (const seg of segs) {
                  const candidate = cleanUrl(seg);
                  if (candidate) {
                    epUrl = candidate;
                    break;
                  }
                }
                if (!epUrl || seenEp.has(epUrl)) continue;
                seenEp.add(epUrl);
                const epName = (segs[0] && !/^https?:/i.test(segs[0]) ? segs[0].trim() : '') || `第${eps.length + 1}集`;
                eps.push([epName, epUrl]);
              }
              if (eps.length > 0) {
                sources.push({
                  n: flag ? `线路${li + 1} (${flag})` : `线路${li + 1}`,
                  e: eps,
                });
              }
            }
          }
        }
      }
    } catch {}

    // Strategy 1: Scan interactive DOM elements & group by parent container
    if (sources.length === 0) {
      const containerMap = new Map();
      const els = document.querySelectorAll(
        'button, a, li, span, div[onclick], option, [data-url], [data-src], [data-play], [name*="m3u8"], [url*="m3u8"]'
      );
      const m3u8Re = /(https?:\\?\/\\?\/[^\s"'<>\\`]+\.m3u8[^\s"'<>\\`]*|\/\/[^\s"'<>\\`]+\.m3u8[^\s"'<>\\`]*)/i;

      for (const el of els) {
        let foundUrl = '';
        if (el.attributes) {
          for (const attr of el.attributes) {
            const m = attr.value && attr.value.match(m3u8Re);
            if (m) {
              foundUrl = cleanUrl(m[1]);
              if (foundUrl) break;
            }
          }
        }
        if (!foundUrl) continue;

        const label = (el.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const parent = el.parentElement || document.body;
        if (!containerMap.has(parent)) containerMap.set(parent, []);
        const list = containerMap.get(parent);
        if (!list.some((x) => x[1] === foundUrl)) {
          const cls = (el.className || '').toString();
          if (/\b(active|cur|current|selected|playing|on|btn-primary|btn-danger)\b/i.test(cls)) {
            detectedActiveIdx = list.length;
          }
          list.push([label || `第${list.length + 1}集`, foundUrl]);
        }
      }

      let lineNo = 1;
      for (const [, eps] of containerMap.entries()) {
        if (eps.length > 0) {
          sources.push({ n: `线路 ${lineNo++}`, e: eps });
        }
      }
    }

    // Strategy 2: Scan inline scripts for CMS patterns (第1集$https://...m3u8)
    if (sources.length === 0) {
      const scriptEps = [];
      const seenScript = new Set();
      const pairRe = /([^\s"'<>#$\\]{1,24})\$(https?:\\?\/\\?\/[^\s"'<>#$\\]+\.m3u8[^\s"'<>#$\\]*)/gi;
      const scripts = document.querySelectorAll('script:not([src])');
      for (const sc of scripts) {
        const txt = sc.textContent || '';
        if (!txt.includes('m3u8')) continue;
        let m;
        while ((m = pairRe.exec(txt)) !== null) {
          const u = cleanUrl(m[2]);
          if (u && !seenScript.has(u)) {
            seenScript.add(u);
            scriptEps.push([m[1].trim(), u]);
          }
        }
        if (scriptEps.length === 0) {
          const allMatches = txt.match(/(https?:\\?\/\\?\/[^\s"'<>\\`]+\.m3u8[^\s"'<>\\`]*)/gi) || [];
          for (const raw of allMatches) {
            const u = cleanUrl(raw);
            if (u && !seenScript.has(u)) {
              seenScript.add(u);
              scriptEps.push([`第${scriptEps.length + 1}集`, u]);
            }
          }
        }
      }
      if (scriptEps.length > 0) {
        sources.push({ n: '脚本解析源', e: scriptEps });
      }
    }

    // Strategy 3: Fallback to active <video> / resource timing m3u8
    if (sources.length === 0 && playingUrls.length > 0) {
      sources.push({
        n: '实时捕获源',
        e: playingUrls.map((u, idx) => [idx === 0 ? '当前播放' : `视频源 ${idx + 1}`, u]),
      });
    }

    // Auto-match currently playing URL against extracted lines so the exact active line & episode open automatically
    if (sources.length > 0 && playingUrls.length > 0) {
      const pathOf = (u) => {
        try {
          return new URL(u).pathname;
        } catch {
          return u;
        }
      };
      const playingPaths = playingUrls.map(pathOf);

      outer: for (let sIdx = 0; sIdx < sources.length; sIdx++) {
        const eps = sources[sIdx].e;
        for (let eIdx = 0; eIdx < eps.length; eIdx++) {
          const epUrl = eps[eIdx][1];
          if (playingUrls.includes(epUrl) || playingPaths.includes(pathOf(epUrl))) {
            activeSourceIdx = sIdx;
            detectedActiveIdx = eIdx;
            break outer;
          }
        }
      }
    }

    // If still no active line matched and multiple lines exist, default to the line with the most episodes
    if (activeSourceIdx < 0 && sources.length > 1) {
      let bestIdx = 0;
      for (let i = 1; i < sources.length; i++) {
        if (sources[i].e.length > sources[bestIdx].e.length) bestIdx = i;
      }
      activeSourceIdx = bestIdx;
    }

    removeToast();

    // If still nothing found, show diagnostic sheet
    if (sources.length === 0) {
      const old = document.getElementById('__m3u8_bm_sheet');
      if (old) old.remove();

      const iframes = Array.from(document.querySelectorAll('iframe'))
        .map((f) => f.src)
        .filter((s) => s && /^https?:/i.test(s));

      const diag = {
        host: location.host,
        path: location.pathname,
        title: document.title,
        hasCurrentId: Boolean(document.getElementById('current_id')),
        hasEToken: Boolean(document.getElementById('e_token')),
        resApis: perfEntries.map((e) => e.name).filter((n) => /api|res|play/i.test(n)).slice(0, 10),
        iframes,
        videoCount: document.querySelectorAll('video').length,
      };

      const box = document.createElement('div');
      box.id = '__m3u8_bm_sheet';
      box.style.cssText =
        'position:fixed;left:12px;right:12px;bottom:16px;z-index:2147483647;background:#14161d;color:#f4f5f7;border:1px solid rgba(245,158,11,0.45);border-radius:14px;padding:16px;font-family:-apple-system,sans-serif;font-size:14px;box-shadow:0 12px 36px rgba(0,0,0,0.6);max-width:460px;margin:0 auto;';
      box.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
        '<strong style="color:#fbbf24;">未在当前页面直接检测到 .m3u8</strong>' +
        '<button id="__bm_close" style="background:#262a36;color:#fff;border:0;border-radius:6px;padding:4px 9px;cursor:pointer;">关闭</button>' +
        '</div>' +
        '<p style="margin:0 0 10px;color:#9ba3b2;font-size:13px;line-height:1.5;">请等待集数列表加载完成后再点书签，或复制页面诊断发给助手适配。</p>' +
        '<div id="__bm_actions" style="display:flex;flex-wrap:wrap;gap:8px;"></div>';

      const actions = box.querySelector('#__bm_actions');
      const copyBtn = document.createElement('button');
      copyBtn.textContent = '复制页面结构诊断';
      copyBtn.style.cssText =
        'background:#f59e0b;color:#111;border:0;border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer;';
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
          copyBtn.textContent = '已复制诊断信息';
        } catch {
          prompt('请复制以下诊断信息：', JSON.stringify(diag));
        }
      };
      actions.appendChild(copyBtn);

      if (iframes.length > 0) {
        const ifBtn = document.createElement('a');
        ifBtn.href = iframes[0];
        ifBtn.target = '_blank';
        ifBtn.textContent = '打开内嵌播放页 ↗';
        ifBtn.style.cssText =
          'background:#262a36;color:#fff;text-decoration:none;border-radius:8px;padding:8px 12px;font-size:13px;';
        actions.appendChild(ifBtn);
      }

      box.querySelector('#__bm_close').onclick = () => box.remove();
      document.body.appendChild(box);
      return;
    }

    const toB64Url = (bytes) => {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    const compressObj = async (obj) => {
      const jsonBytes = new TextEncoder().encode(JSON.stringify(obj));
      if (typeof CompressionStream === 'function') {
        try {
          const cs = new CompressionStream('deflate-raw');
          const w = cs.writable.getWriter();
          w.write(jsonBytes);
          w.close();
          const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
          return 'z:' + toB64Url(compressed);
        } catch {}
      }
      return 'j:' + toB64Url(jsonBytes);
    };

    const cleanOrigin = (() => {
      try {
        const u = new URL(location.href);
        u.searchParams.delete('__cf_chl_tk');
        return u.href;
      } catch {
        return location.href;
      }
    })();

    const makePayload = (srcList, aIdx) => ({
      t: getTitle(),
      p: getPoster(),
      o: cleanOrigin,
      a: aIdx >= 0 ? aIdx : 0,
      i: detectedActiveIdx,
      s: srcList,
    });

    // Try sending all lines first; if huge (> 26KB compressed), keep active line + largest lines within budget
    let chosenSources = sources;
    let chosenActive = activeSourceIdx >= 0 ? activeSourceIdx : 0;
    let token = await compressObj(makePayload(chosenSources, chosenActive));

    if (PLAYER_URL.length + token.length + 10 > 26000 && sources.length > 1) {
      const primary = sources[chosenActive];
      const others = sources
        .filter((_, idx) => idx !== chosenActive)
        .sort((x, y) => y.e.length - x.e.length);
      chosenSources = [primary];
      chosenActive = 0;
      token = await compressObj(makePayload(chosenSources, 0));

      for (const cand of others) {
        const trial = [...chosenSources, cand];
        const trialToken = await compressObj(makePayload(trial, 0));
        if (PLAYER_URL.length + trialToken.length + 10 <= 24000) {
          chosenSources = trial;
          token = trialToken;
        } else {
          break;
        }
      }
    }

    const targetUrl = PLAYER_URL + '#import=' + encodeURIComponent(token);

    if (targetUrl.length > 32000) {
      try {
        await navigator.clipboard.writeText(JSON.stringify(makePayload(chosenSources, chosenActive)));
        alert('集数非常多，已将全集数据复制到剪贴板，即将打开播放器，请直接粘贴导入。');
      } catch {}
      location.href = PLAYER_URL + '#view=import';
      return;
    }

    location.href = targetUrl;
  })();
}

/**
 * Produce a clean single-line `javascript:...` bookmarklet string.
 */
export function buildBookmarkletCode(playerUrl = getPlayerBaseUrl()) {
  const fnStr = extractorSource.toString();
  const body = fnStr.slice(fnStr.indexOf('{') + 1, fnStr.lastIndexOf('}'));
  const compact = body
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*([{}();,])\s*/g, '$1')
    .replace(/PLAYER_URL/g, JSON.stringify(playerUrl))
    .trim();

  return 'javascript:' + encodeURI(compact);
}

/**
 * Produce a ready-to-install Tampermonkey / iOS Userscripts `.user.js` file
 * that adds a sleek floating "🎬 发到追剧小站" button on video pages.
 */
export function buildUserscriptCode(playerUrl = getPlayerBaseUrl()) {
  const fnStr = extractorSource.toString();
  const body = fnStr
    .slice(fnStr.indexOf('{') + 1, fnStr.lastIndexOf('}'))
    .replace(/PLAYER_URL/g, JSON.stringify(playerUrl));

  return `// ==UserScript==
// @name         追剧小站 · 一键发送全集 M3U8 断点续播
// @namespace    https://github.com/czgbubble/m3u8-player
// @version      1.1.0
// @description  在影视播放页添加悬浮按钮，一键提取全集 M3U8（含多线路上百集）并跳转到追剧小站自动保存观看进度。
// @match        *://*.ikanbot.com/play/*
// @match        *://ikanbot.com/play/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return;

  const btn = document.createElement('button');
  btn.textContent = '🎬 发到追剧小站';
  btn.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:22px',
    'z-index:2147483646',
    'background:linear-gradient(135deg,#f59e0b,#ea580c)',
    'color:#111216',
    'border:0',
    'border-radius:999px',
    'padding:10px 16px',
    'font-size:14px',
    'font-weight:700',
    'font-family:-apple-system,BlinkMacSystemFont,sans-serif',
    'box-shadow:0 8px 24px rgba(234,88,12,0.38)',
    'cursor:pointer'
  ].join(';');

  btn.addEventListener('click', () => {
${body}
  });

  document.body.appendChild(btn);
})();
`;
}
