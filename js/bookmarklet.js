/**
 * Generates the universal mobile-friendly Bookmarklet and Tampermonkey/Userscripts
 * extractor targeting the current deployed GitHub Pages URL.
 */

export function getPlayerBaseUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = '';
  return url.href;
}

/**
 * Core extraction logic executed inside the target video site (e.g. ikanbot.com or any CMS site).
 * Self-contained, zero external network dependencies, CSP-safe, iOS Safari safe (uses location.href).
 */
function extractorSource(PLAYER_URL) {
  (async function () {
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
        '#current_id',
        'meta[property="og:title"]',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const txt = (el.getAttribute('content') || el.textContent || '').trim();
        if (txt && txt.length >= 1 && txt.length <= 80) {
          return txt.replace(/\s*[-_|–—]\s*(爱看机器人|ikanbot|在线观看|免费观看|高清|完整版).*$/i, '').trim();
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

    const sources = [];
    const seenUrlsGlobal = new Set();

    // Strategy 1: Scan interactive DOM elements & group by parent container (multi-line support)
    const containerMap = new Map();
    const els = document.querySelectorAll('button, a, li, span, div[onclick], option, [data-url], [data-src], [data-play], [name*=".m3u8"]');
    const m3u8Re = /(https?:\\?\/\\?\/[^\s"'<>\\`]+\.m3u8[^\s"'<>\\`]*|\/\/[^\s"'<>\\`]+\.m3u8[^\s"'<>\\`]*)/i;
    let detectedActiveIdx = 0;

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
        seenUrlsGlobal.add(foundUrl);
      }
    }

    let lineNo = 1;
    for (const [, eps] of containerMap.entries()) {
      if (eps.length > 0) {
        sources.push({ n: `线路 ${lineNo++}`, e: eps });
      }
    }

    // Strategy 2: Scan inline scripts for CMS patterns (第1集$https://...m3u8) or m3u8 arrays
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

    // Strategy 3: Active <video> / <source> + Performance Resource Timing API (catches dynamically fetched m3u8!)
    if (sources.length === 0) {
      const runtimeEps = [];
      const seenRt = new Set();

      document.querySelectorAll('video, source').forEach((el) => {
        const u = cleanUrl(el.currentSrc || el.src || '');
        if (u && !seenRt.has(u)) {
          seenRt.add(u);
          runtimeEps.push(['当前播放', u]);
        }
      });

      if (typeof performance !== 'undefined' && performance.getEntriesByType) {
        const entries = performance.getEntriesByType('resource') || [];
        for (const entry of entries) {
          const u = cleanUrl(entry.name || '');
          if (u && !seenRt.has(u)) {
            seenRt.add(u);
            runtimeEps.push([runtimeEps.length === 0 ? '当前播放' : `视频源 ${runtimeEps.length + 1}`, u]);
          }
        }
      }

      if (runtimeEps.length > 0) {
        sources.push({ n: '实时捕获源', e: runtimeEps });
      }
    }

    // If still nothing found, render a helpful mobile-friendly diagnostic sheet right on the page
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
        iframes,
        videoCount: document.querySelectorAll('video').length,
        sampleButtons: Array.from(document.querySelectorAll('button, a, li'))
          .filter((el) => /集|线路|HD|BD|全集|播放/i.test(el.textContent || ''))
          .slice(0, 12)
          .map((el) => ({
            tag: el.tagName,
            cls: (el.className || '').toString().slice(0, 60),
            txt: (el.textContent || '').trim().slice(0, 24),
            attrs: Array.from(el.attributes || [])
              .map((a) => `${a.name}=${a.value.slice(0, 60)}`)
              .slice(0, 5),
          })),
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
        '<p style="margin:0 0 10px;color:#9ba3b2;font-size:13px;line-height:1.5;">请先点播一集等待视频开始加载后再点书签；如果视频在第三方 iframe 内，也可以打开下方框架页或复制页面结构诊断。</p>' +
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

    const payload = {
      t: getTitle(),
      p: getPoster(),
      o: location.href,
      i: detectedActiveIdx,
      s: sources,
    };

    const toB64Url = (bytes) => {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    let token = '';
    const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('deflate-raw');
        const w = cs.writable.getWriter();
        w.write(jsonBytes);
        w.close();
        const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
        token = 'z:' + toB64Url(compressed);
      } catch {}
    }
    if (!token) token = 'j:' + toB64Url(jsonBytes);

    const targetUrl = PLAYER_URL + '#import=' + encodeURIComponent(token);

    if (targetUrl.length > 28000) {
      try {
        await navigator.clipboard.writeText(JSON.stringify(payload));
        alert('集数较多，已将全集数据复制到剪贴板，即将打开播放器，请直接粘贴导入。');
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
// @version      1.0.0
// @description  在影视播放页添加悬浮按钮，一键提取全集 M3U8 并跳转到追剧小站自动保存观看进度。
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
