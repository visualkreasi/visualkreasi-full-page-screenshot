// Service worker. A click on the toolbar icon (or the keyboard shortcut) captures the whole
// page of the current tab: page.js scrolls it one screen at a time, the visible part is
// captured after every scroll, the tiles are joined on an OffscreenCanvas here, and the PNG
// files are handed to a new result tab. Nothing is sent anywhere; the extension's security
// policy blocks all network connections.
import { MAX_CAPTURE_HEIGHT, planPositions, layoutTiles, splitParts, fileName } from './plan.js';
import { saveCapture, deleteOlderThan, MAX_AGE_MS } from './store.js';

// Added to the page for the length of a capture, with origin USER so the page's own
// !important rules cannot override it: no scrollbar in the picture, no smooth scrolling and
// no scroll snapping (both would move the page away from the requested position).
const PAGE_CSS = 'html{scrollbar-width:none!important;scroll-behavior:auto!important;scroll-snap-type:none!important}'
  + 'html::-webkit-scrollbar{display:none!important}'
  + 'body{scroll-behavior:auto!important;scroll-snap-type:none!important}';
// Chromium refuses more than MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND captures per second
// (2 in Brave 159; a second capture right after the first fails). 50 ms of margin.
const CAPTURE_INTERVAL_MS = Math.ceil(1000 / chrome.tabs.MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND) + 50;
// Least time between scrolling and capturing, for lazy images and scroll handlers.
const SETTLE_MS = 150;
const RESULT_RETRY_MS = 200;
const RESULT_ATTEMPTS = 300;
const BADGE_COLOR = '#171412';
const BADGE_TEXT_COLOR = '#fda403';

// One capture at a time, in the whole browser: the capture quota is shared.
let running = false;

class CaptureError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail === undefined ? '' : String(detail);
  }
}

function sleep(ms) {
  return new Promise(function (done) { setTimeout(done, ms); });
}

async function callPage(tabId, name, args) {
  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: function (functionName, functionArgs) {
        if (globalThis.vkFullPageScreenshot === undefined) {
          return { error: 'navigated' };
        }
        return globalThis.vkFullPageScreenshot[functionName].apply(null, functionArgs);
      },
      args: [name, args],
    });
  } catch (error) {
    throw new CaptureError('navigated', error.message);
  }
  if (!Array.isArray(results) || results.length === 0 || results[0].result === undefined || results[0].result === null) {
    throw new CaptureError('navigated', 'no result from the page');
  }
  const result = results[0].result;
  if (typeof result.error === 'string') {
    throw new CaptureError(result.error);
  }
  return result;
}

// captureVisibleTab returns a data: URL. fetch() cannot read it (the security policy allows
// connections to the extension only), so the base64 is decoded here.
function dataUrlToBlob(dataUrl) {
  const prefix = 'data:image/png;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) {
    throw new CaptureError('failed', 'capture did not return a PNG');
  }
  const binary = atob(dataUrl.slice(prefix.length));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

async function setBadge(tabId, text) {
  try {
    await chrome.action.setBadgeText({ tabId: tabId, text: text });
  } catch (error) {
    // The tab was closed; nothing to show.
  }
}

async function captureTiles(tab, info, plan) {
  const tiles = [];
  let lastCapture = 0;
  for (let i = 0; i < plan.positions.length; i++) {
    const step = await callPage(tab.id, 'scrollTo', [plan.positions[i], i > 0]);
    if (step.viewWidth !== info.viewWidth || step.viewHeight !== info.viewHeight
      || step.innerWidth !== info.innerWidth || step.innerHeight !== info.innerHeight) {
      throw new CaptureError('resized');
    }
    if (Math.abs(step.zoom - 1) > 0.001) {
      throw new CaptureError('pinch-zoom');
    }
    if (info.mode === 'container' && (Math.abs(step.box.left - info.box.left) > 0.5 || Math.abs(step.box.top - info.box.top) > 0.5
      || step.box.width !== info.box.width || step.box.height !== info.box.height)) {
      throw new CaptureError('resized');
    }
    if (step.visible !== true) {
      throw new CaptureError('hidden');
    }
    await sleep(Math.max(SETTLE_MS, lastCapture + CAPTURE_INTERVAL_MS - Date.now()));
    const current = await chrome.tabs.get(tab.id);
    if (!current.active || current.windowId !== tab.windowId) {
      throw new CaptureError('switched');
    }
    lastCapture = Date.now();
    let dataUrl;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    } catch (error) {
      throw new CaptureError('failed', error.message);
    }
    // captureVisibleTab captures whichever tab is in front; check again that it was this one.
    const after = await chrome.tabs.get(tab.id);
    if (!after.active || after.windowId !== tab.windowId) {
      throw new CaptureError('switched');
    }
    // The page must still be painted after the capture; otherwise the capture can be an old
    // frame (see visibility in page.js).
    const seen = await callPage(tab.id, 'visibility', []);
    if (seen.visible !== true) {
      throw new CaptureError('hidden');
    }
    tiles.push({ y: step.y, blob: dataUrlToBlob(dataUrl) });
    await setBadge(tab.id, Math.min(99, Math.round((i + 1) / plan.positions.length * 100)) + '%');
  }
  return tiles;
}

async function joinTiles(tiles, info, plan, host, date) {
  const first = await createImageBitmap(tiles[0].blob);
  const tileWidth = first.width;
  const tileHeight = first.height;
  first.close();
  const scale = tileWidth / info.innerWidth;
  if (!(scale > 0) || Math.abs(tileHeight / info.innerHeight - scale) > 0.02) {
    throw new CaptureError('failed', 'unexpected capture size ' + tileWidth + 'x' + tileHeight);
  }
  const box = info.mode === 'container' ? info.box : { left: 0, top: 0, width: info.viewWidth, height: info.viewHeight };
  const sx = Math.max(0, Math.round(box.left * scale));
  const sy = Math.max(0, Math.round(box.top * scale));
  const width = Math.min(tileWidth - sx, Math.round(box.width * scale));
  const height = Math.min(tileHeight - sy, Math.round(box.height * scale));
  if (width < 1 || height < 1) {
    throw new CaptureError('failed', 'empty capture area');
  }
  const layout = layoutTiles(tiles.map(function (tile) { return tile.y; }), scale, height, plan.captureHeight);
  const parts = splitParts(width, layout.height);
  const files = [];
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const canvas = new OffscreenCanvas(width, part.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new CaptureError('failed', 'no canvas of ' + width + 'x' + part.height);
    }
    for (let t = 0; t < tiles.length; t++) {
      const from = Math.max(layout.tiles[t].from, part.top);
      const to = Math.min(layout.tiles[t].to, part.top + part.height);
      if (to <= from) {
        continue;
      }
      const bitmap = await createImageBitmap(tiles[t].blob);
      if (bitmap.width !== tileWidth || bitmap.height !== tileHeight) {
        bitmap.close();
        throw new CaptureError('resized');
      }
      context.drawImage(bitmap, sx, sy + from - layout.tiles[t].top, width, to - from, 0, from - part.top, width, to - from);
      bitmap.close();
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    files.push({ blob: blob, width: width, height: part.height, name: fileName(host, date, p, parts.length) });
  }
  return { files: files, width: width, height: layout.height, scale: scale };
}

async function capture(tab) {
  const date = new Date();
  const id = crypto.randomUUID();
  let address = null;
  try {
    address = new URL(tab.url);
  } catch (error) {
    address = null;
  }
  const record = {
    id: id,
    created: date.getTime(),
    url: typeof tab.url === 'string' ? tab.url : '',
    title: typeof tab.title === 'string' ? tab.title : '',
  };
  let injected = false;
  let styled = false;
  try {
    await deleteOlderThan(MAX_AGE_MS);
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: BADGE_COLOR });
    await chrome.action.setBadgeTextColor({ tabId: tab.id, color: BADGE_TEXT_COLOR });
    await setBadge(tab.id, '…');
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
      injected = true;
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, css: PAGE_CSS, origin: 'USER' });
      styled = true;
    } catch (error) {
      // Browser pages give no address or a non-web one. A web page or a file refuses when it
      // was still loading (a new document ends the access the click gave) or when the browser
      // blocks extensions on that site. (A click gives access to a file page even when
      // "Allow access to file URLs" is off: measured in Brave 159.)
      const scheme = address === null ? '' : address.protocol;
      const code = scheme === 'http:' || scheme === 'https:' || scheme === 'file:' ? 'blocked' : 'restricted';
      throw new CaptureError(code, error.message);
    }
    const info = await callPage(tab.id, 'prepare', []);
    // The page is scrolled through once before the capture (see visit in page.js); its
    // height is measured again afterwards.
    let total = info.total;
    if (info.mode !== 'viewport') {
      const visited = await callPage(tab.id, 'visit', [MAX_CAPTURE_HEIGHT]);
      total = visited.total;
    }
    const plan = planPositions(total, info.mode === 'container' ? info.box.height : info.viewHeight, MAX_CAPTURE_HEIGHT);
    let tiles;
    try {
      tiles = await captureTiles(tab, info, plan);
    } finally {
      // Restore the page before joining, so it is usable again as soon as possible.
      await callPage(tab.id, 'restore', []).catch(function () {});
      injected = false;
      await chrome.scripting.removeCSS({ target: { tabId: tab.id }, css: PAGE_CSS, origin: 'USER' }).catch(function () {});
      styled = false;
    }
    await setBadge(tab.id, '…');
    const joined = await joinTiles(tiles, info, plan, address === null ? '' : address.hostname, date);
    record.files = joined.files;
    record.width = joined.width;
    record.height = joined.height;
    record.scale = joined.scale;
    record.truncated = plan.truncated;
    record.mode = info.mode;
  } catch (error) {
    record.error = error instanceof CaptureError ? error.code : 'failed';
    // A page is also hidden when another tab came to the front: say that instead.
    if (record.error === 'hidden') {
      const current = await chrome.tabs.get(tab.id).catch(function () { return null; });
      if (current !== null && (!current.active || current.windowId !== tab.windowId)) {
        record.error = 'switched';
      }
    }
    record.detail = error instanceof CaptureError ? error.detail : String(error && error.message ? error.message : error);
  } finally {
    if (injected) {
      await callPage(tab.id, 'restore', []).catch(function () {});
    }
    if (styled) {
      await chrome.scripting.removeCSS({ target: { tabId: tab.id }, css: PAGE_CSS, origin: 'USER' }).catch(function () {});
    }
    await setBadge(tab.id, '');
  }
  await saveCapture(record);
  // The browser refuses to open a tab while the user holds the mouse on the tab strip: "Tabs
  // cannot be edited right now (user may be dragging a tab)." (measured in Brave 159 when
  // another tab was clicked during a capture). Try again every RESULT_RETRY_MS, at most
  // RESULT_ATTEMPTS times (one minute).
  for (let attempt = 1; attempt <= RESULT_ATTEMPTS; attempt++) {
    const source = await chrome.tabs.get(tab.id).catch(function () { return null; });
    try {
      if (source !== null) {
        await chrome.tabs.create({ url: chrome.runtime.getURL('result.html#' + id), windowId: source.windowId, index: source.index + 1, openerTabId: source.id });
      } else {
        // The page's tab is gone: open the result in the current window instead.
        await chrome.tabs.create({ url: chrome.runtime.getURL('result.html#' + id) });
      }
      return;
    } catch (error) {
      if (attempt === RESULT_ATTEMPTS) {
        throw error;
      }
      await sleep(RESULT_RETRY_MS);
    }
  }
}

async function start(tab) {
  if (running || tab === undefined || tab.id === undefined || tab.id === chrome.tabs.TAB_ID_NONE) {
    return false;
  }
  running = true;
  try {
    await capture(tab);
  } finally {
    running = false;
  }
  return true;
}

chrome.action.onClicked.addListener(function (tab) {
  start(tab);
});

// A result tab that never opened leaves its record behind; remove leftovers on browser start
// and on install or update.
chrome.runtime.onStartup.addListener(function () {
  deleteOlderThan(0);
});
chrome.runtime.onInstalled.addListener(function () {
  deleteOlderThan(0);
});
