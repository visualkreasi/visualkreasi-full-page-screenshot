// End-to-end test in a headless Chromium-based browser (Brave or Chromium) over CDP, no dependencies.
// Run: node test/e2e.mjs "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" [source-dir]
//      node test/e2e.mjs "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" [source-dir]
// source-dir defaults to src (another folder is used to prove the checks catch broken code).
//
// A test cannot click the toolbar icon, so the test uses a copy of the extension that differs
// from src/ in two places only: the manifest grants host access <all_urls> (instead of
// activeTab, which only a click grants; captureVisibleTab accepts no narrower host access),
// and background.js gets one extra last line,
// `globalThis.testStart = start;`, so the test can start the same capture a click starts.
//
// One more phase loads an unchanged copy of src/ and starts the capture with the keyboard
// shortcut (Alt+Shift+S) sent over CDP, which grants activeTab exactly like a click.
//
// The test pages are made of 100 px stripes whose colors follow from their position, so the
// expected color of every row of the screenshot is known. The test downloads the PNG through
// the result tab's Download link, decodes it here and checks every row.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';

const BROWSER = process.argv[2];
if (!BROWSER) {
  console.error('usage: node test/e2e.mjs <browser-path>');
  process.exit(2);
}
const SOURCE = process.argv[3] === undefined ? resolve('src') : resolve(process.argv[3]);
const WIDTH = 1280;
const HEIGHT = 800;
const work = mkdtempSync(join(tmpdir(), 'vk-full-page-screenshot-e2e-'));
const extension = join(work, 'extension');
const unchanged = join(work, 'unchanged');
const indonesian = join(work, 'indonesian');
const downloads = join(work, 'downloads');
cpSync(SOURCE, extension, { recursive: true });
cpSync(SOURCE, unchanged, { recursive: true });
const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>'];
writeFileSync(join(extension, 'manifest.json'), JSON.stringify(manifest));
// testCreateFailures: the next n chrome.tabs.create calls fail with the error the browser gives
// while the user holds the mouse on the tab strip (seen in Brave 159).
writeFileSync(join(extension, 'background.js'), readFileSync(join(extension, 'background.js'), 'utf8') + '\nglobalThis.testStart = start;\n'
  + 'globalThis.testCreateFailures = 0;\nconst testRealCreate = chrome.tabs.create.bind(chrome.tabs);\n'
  + 'chrome.tabs.create = function (properties) { if (globalThis.testCreateFailures > 0) { globalThis.testCreateFailures -= 1; return Promise.reject(new Error("Tabs cannot be edited right now (user may be dragging a tab).")); } return testRealCreate(properties); };\n');
// Headless Brave ignores --lang, so Indonesian is tested with a copy of the test extension
// that has only _locales/id.
cpSync(extension, indonesian, { recursive: true });
rmSync(join(indonesian, '_locales', 'en'), { recursive: true, force: true });
writeFileSync(join(indonesian, 'manifest.json'), JSON.stringify(Object.assign({}, manifest, { default_locale: 'id' })));

// ---- Test pages ----
function stripeColor(i) {
  return [(i * 67 + 13) % 256, (i * 151 + 71) % 256, (i * 29 + 200) % 256];
}
function stripes(height) {
  let html = '';
  for (let i = 0; i * 100 < height; i++) {
    const c = stripeColor(i);
    html += '<div style="position:absolute;left:0;right:0;top:' + (i * 100) + 'px;height:' + Math.min(100, height - i * 100) + 'px;background:rgb(' + c.join(',') + ')"></div>';
  }
  return html;
}
const MAGENTA = [255, 0, 255];
const CYAN = [0, 255, 255];
const YELLOW = [255, 255, 0];
const DARK_RED = [128, 0, 0];
const BLUE = [0, 128, 255];
const pages = {};
// Long page: fixed header (0-60), fixed box bottom right, a sticky bar at 3000-3040, an element
// that becomes fixed once scrolled (natural place 200-250, x 300-500), a fixed element inside a
// transformed ancestor (6010-6050, x 0-200: it scrolls with the page and must stay), and a fixed
// element without a style attribute (x 800-820, outside the checked columns at every tested zoom).
// Picture widths are always taken from the page (innerWidth): the window frame differs per
// browser (Brave and Chrome 1280 px, Edge 1272 px in a 1280 px window).
function longPage(height) {
  return '<!doctype html><html><head><title>Long page</title><style>body{margin:0}.plain{position:fixed;left:800px;top:300px;width:20px;height:20px;background:rgb(0,0,0)}</style></head><body>'
    + '<div id="stripes" style="position:relative;height:' + height + 'px">' + stripes(height)
    + '<div id="sticky-wrap" style="position:absolute;left:0;right:0;top:3000px;height:2000px"><div id="sticky" style="position:sticky;top:0;height:40px;background:rgb(255,255,0)"></div></div>'
    + '<div id="jsfixed" style="position:absolute;left:300px;width:200px;top:200px;height:50px;background:rgb(128,0,0)"></div>'
    + '<div id="transformed" style="position:absolute;left:0;top:6000px;width:300px;height:100px;transform:translateZ(0)"><div style="position:fixed;left:0;top:10px;width:200px;height:40px;background:rgb(0,128,255)"></div></div>'
    + '</div>'
    + '<div id="header" style="position:fixed;left:0;right:0;top:0;height:60px;background:rgb(255,0,255);transition:opacity 2s" data-x="1"></div>'
    + '<div id="plainfixed" class="plain"></div>'
    + '<div id="corner" style="position:fixed;right:10px;bottom:10px;width:50px;height:50px;background:rgb(0,255,255)"></div>'
    + '<script>addEventListener("scroll",function(){var e=document.getElementById("jsfixed");if(scrollY>300){e.style.position="fixed";e.style.top="0px"}else{e.style.position="absolute";e.style.top="200px"}})</script>'
    + '</body></html>';
}
pages['/long'] = longPage(12345);
pages['/long20000'] = longPage(20000);
pages['/long45000'] = longPage(45000);
// Web app layout: the document does not scroll, a container below an 80 px bar does.
pages['/app'] = '<!doctype html><html><head><title>App</title><style>html,body{margin:0;height:100%;overflow:hidden}'
  + '#bar{height:80px;background:rgb(255,0,255)}#main{position:absolute;top:80px;left:40px;right:40px;bottom:0;overflow:auto}</style></head><body>'
  + '<div id="bar"></div><div id="main"><div style="position:relative;height:5000px">' + stripes(5000) + '</div></div></body></html>';
// Scroll story page, 8000 px, the patterns of pages made with GSAP ScrollTrigger and reveal
// animations (measured on visualkreasi.com):
// - 1000-4000: a stage as large as the viewport (green) pinned by a script: fixed while the
//   page scrolls from 1000 to 4000 - innerHeight, before and after in the page. Every row of
//   1000-4000 must show it.
// - an element (orange, x 600-800) at 500-600, fixed while scrolled 2000-3000 (hidden like any
//   fixed element), then placed at 5500-5600: it must be visible there.
// - 4100-5950: 30 px blocks every 50 px (purple, x 0-500) shown by an IntersectionObserver
//   once 30 % of a block is inside the viewport minus its bottom 10 %, like framer-motion
//   whileInView. Every block must be shown, also at the bottom edge of a captured screen.
// - 6000-8000: a sticky stage as large as the viewport (teal) in a 2000 px box. Every row of
//   6000-8000 must show it.
const GREEN = [60, 220, 0];
const ORANGE = [255, 128, 0];
const PURPLE = [120, 0, 200];
const TEAL = [0, 128, 128];
let revealBlocks = '';
for (let top = 4100; top < 5950; top += 50) {
  revealBlocks += '<div class="reveal" style="position:absolute;left:0;width:500px;top:' + top + 'px;height:30px;background:rgb(120,0,200);opacity:0"></div>';
}
pages['/story'] = '<!doctype html><html><head><title>Story</title><style>body{margin:0}</style></head><body>'
  + '<div style="position:relative;height:8000px">' + stripes(8000)
  + '<div style="position:absolute;left:0;right:0;top:1000px;height:3000px"><div id="stage" style="position:absolute;left:0;top:0;width:100vw;height:100vh;background:rgb(60,220,0)"></div></div>'
  + revealBlocks
  + '<div style="position:absolute;left:0;right:0;top:6000px;height:2000px"><div id="stage2" style="position:sticky;top:0;height:100vh;background:rgb(0,128,128)"></div></div>'
  + '</div>'
  + '<div id="drop" style="position:absolute;left:600px;top:500px;width:200px;height:100px;background:rgb(255,128,0);z-index:5"></div>'
  + '<script>function place(){var s=scrollY,st=document.getElementById("stage"),len=3000-innerHeight,d=document.getElementById("drop");'
  + 'if(s<1000){st.style.position="absolute";st.style.top="0px"}else if(s<1000+len){st.style.position="fixed";st.style.top="0px"}else{st.style.position="absolute";st.style.top=len+"px"}'
  + 'if(s<=2000){d.style.position="absolute";d.style.top="500px"}else if(s<=3000){d.style.position="fixed";d.style.top="100px"}else{d.style.position="absolute";d.style.top="5500px"}}'
  + 'addEventListener("scroll",place);place();'
  + 'var io=new IntersectionObserver(function(list){list.forEach(function(e){if(e.intersectionRatio>=0.3){e.target.style.opacity="1";io.unobserve(e.target)}})},{threshold:[0,0.3,1],rootMargin:"0px 0px -10% 0px"});'
  + 'document.querySelectorAll(".reveal").forEach(function(e){io.observe(e)});</script>'
  + '</body></html>';
pages['/short'] = '<!doctype html><html><head><title>Short</title><style>html,body{margin:0;background:rgb(10,200,30)}</style></head><body><div style="height:300px"></div></body></html>';

let requests = [];
const web = createServer(function (request, response) {
  requests.push(request.url);
  const path = request.url.split('?')[0];
  if (Object.prototype.hasOwnProperty.call(pages, path)) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(pages[path]);
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain' });
  response.end('not found');
});
await new Promise(function (done) { web.listen(0, '127.0.0.1', done); });
const WEB_PORT = web.address().port;
// The extension store host, served locally over HTTPS with a throwaway certificate (made with
// openssl from PATH; the browser is started with --ignore-certificate-errors). Browsers refuse
// extensions on this host, so the capture must explain that.
const STORE_HOST = 'chromewebstore.google.com';
const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '1', '-subj', '/CN=' + STORE_HOST, '-addext', 'subjectAltName=DNS:' + STORE_HOST], { encoding: 'utf8' });
if (made.status !== 0) {
  throw new Error('openssl failed: ' + made.stderr);
}
const store = createSecureServer({ key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) }, function (request, response) {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><title>Store</title><body style="height:3000px">store</body>');
});
await new Promise(function (done) { store.listen(0, '127.0.0.1', done); });
const STORE_URL = 'https://' + STORE_HOST + ':' + store.address().port + '/';
const FILE_URL = 'file://' + join(work, 'file-page.html');
writeFileSync(join(work, 'file-page.html'), pages['/long']);
const url = function (path) { return 'http://site.test:' + WEB_PORT + path; };

// ---- PNG decoder (8-bit RGB or RGBA, no interlace), enough for the browser's own PNGs ----
function decodePng(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, 'bit depth 8');
      assert.ok(body[9] === 2 || body[9] === 6, 'color type RGB or RGBA, got ' + body[9]);
      assert.equal(body[12], 0, 'no interlace');
      channels = body[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = line[x];
      if (filter === 1) {
        value += a;
      } else if (filter === 2) {
        value += b;
      } else if (filter === 3) {
        value += (a + b) >> 1;
      } else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      } else if (filter !== 0) {
        throw new Error('bad PNG filter ' + filter);
      }
      out[x] = value & 255;
    }
  }
  return {
    width: width,
    height: height,
    pixel: function (x, y) {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
        throw new Error('pixel ' + x + ',' + y + ' is outside the ' + width + ' x ' + height + ' picture');
      }
      const i = y * stride + x * channels;
      return [pixels[i], pixels[i + 1], pixels[i + 2]];
    },
  };
}

function same(a, b) {
  return Math.abs(a[0] - b[0]) <= 3 && Math.abs(a[1] - b[1]) <= 3 && Math.abs(a[2] - b[2]) <= 3;
}

// ---- Browser and CDP ----
let browser = null;
let failed = 0;
const sleep = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };

// Starts the browser with CDP over a pipe (file descriptors 3 and 4, messages ending in a NUL
// byte) and loads the extension with Extensions.loadUnpacked. Google Chrome ignores
// --load-extension ("--disable-extensions-except is not allowed in Google Chrome, ignoring",
// measured with Chrome 159); loadUnpacked works in Chrome and Brave and needs the pipe and
// --enable-unsafe-extension-debugging. Returns {socket, send}.
async function startBrowser(profileDir, scaleFactor, extensionDir) {
  browser = spawn(BROWSER, [
    '--headless=new', '--user-data-dir=' + profileDir, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-default-browser-check', '--lang=en-US', '--window-size=' + WIDTH + ',' + HEIGHT,
    '--force-device-scale-factor=' + scaleFactor, '--host-resolver-rules=MAP *.test 127.0.0.1, MAP ' + STORE_HOST + ' 127.0.0.1',
    '--ignore-certificate-errors', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { LANGUAGE: 'en_US', LANG: 'en_US.UTF-8' }) });
  const input = browser.stdio[3];
  const output = browser.stdio[4];
  let id = 0;
  let pending = Buffer.alloc(0);
  const waiting = new Map();
  output.on('data', function (chunk) {
    pending = Buffer.concat([pending, chunk]);
    let end = pending.indexOf(0);
    while (end !== -1) {
      const data = JSON.parse(pending.subarray(0, end).toString('utf8'));
      pending = pending.subarray(end + 1);
      if (data.id && waiting.has(data.id)) {
        waiting.get(data.id)(data);
        waiting.delete(data.id);
      }
      end = pending.indexOf(0);
    }
  });
  const send = function (method, params, sessionId) {
    return new Promise(function (done) {
      id += 1;
      waiting.set(id, done);
      input.write(JSON.stringify({ id: id, method: method, params: params || {}, sessionId: sessionId }) + '\0');
    });
  };
  const version = await Promise.race([send('Browser.getVersion'), sleep(15000).then(function () { return null; })]);
  if (version === null || version.error) {
    throw new Error('browser did not start');
  }
  const loaded = await send('Extensions.loadUnpacked', { path: extensionDir });
  if (loaded.error) {
    throw new Error('Extensions.loadUnpacked failed: ' + loaded.error.message);
  }
  return { socket: { close: function () {} }, send: send, product: version.result.product, extensionId: loaded.result.id };
}

async function stopBrowser() {
  if (browser === null) {
    return;
  }
  const running = browser;
  browser = null;
  running.kill('SIGTERM');
  await new Promise(function (done) { running.once('exit', done); setTimeout(done, 5000); });
}

async function evaluate(cdp, session, expression) {
  const reply = await cdp.send('Runtime.evaluate', { expression: expression, awaitPromise: true, returnByValue: true, userGesture: true }, session);
  if (reply.error) {
    throw new Error(reply.error.message);
  }
  if (reply.result.exceptionDetails) {
    throw new Error(reply.result.exceptionDetails.exception?.description || 'evaluation error');
  }
  return reply.result.result.value;
}

async function workerSession(cdp, ready) {
  for (let i = 0; i < 40; i++) {
    const target = (await cdp.send('Target.getTargets')).result.targetInfos.find(function (t) {
      return t.type === 'service_worker' && t.url === 'chrome-extension://' + cdp.extensionId + '/background.js';
    });
    if (target) {
      const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
      for (let j = 0; j < 40; j++) {
        const reply = await cdp.send('Runtime.evaluate', { expression: ready, returnByValue: true }, session);
        if (reply.result && reply.result.result && reply.result.result.value === true) {
          return { session: session, extensionId: target.url.split('/')[2] };
        }
        await sleep(150);
      }
    }
    await sleep(250);
  }
  throw new Error('service worker not found');
}

// When noEvaluate is true (the extension store host, where CDP may not run scripts), the page
// counts as loaded when its tab shows the address and its title.
async function openPage(cdp, address, noEvaluate) {
  const targetId = (await cdp.send('Target.createTarget', { url: address })).result.targetId;
  const session = (await cdp.send('Target.attachToTarget', { targetId: targetId, flatten: true })).result.sessionId;
  for (let i = 0; i < 80 && noEvaluate === true; i++) {
    const info = (await cdp.send('Target.getTargets')).result.targetInfos.find(function (t) { return t.targetId === targetId; });
    if (info !== undefined && info.url === address && info.title === 'Store') {
      await cdp.send('Target.activateTarget', { targetId: targetId });
      return { targetId: targetId, session: session };
    }
    await sleep(100);
  }
  for (let i = 0; i < 80; i++) {
    const ready = await evaluate(cdp, session, 'location.href === ' + JSON.stringify(address) + " && document.readyState === 'complete'");
    if (ready) {
      await cdp.send('Target.activateTarget', { targetId: targetId });
      return { targetId: targetId, session: session };
    }
    await sleep(100);
  }
  throw new Error('page did not load: ' + address);
}

// Presses the keyboard shortcut (Alt+Shift+S) in the page, waits for the result tab and
// returns {session, state, text, detail}.
async function shortcutCapture(cdp, worker, page) {
  const before = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
  for (const type of ['rawKeyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type: type, modifiers: 1 | 8, key: 'S', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }, page.session);
  }
  let target = null;
  for (let i = 0; i < 300 && target === null; i++) {
    target = (await resultTargets(cdp, worker)).find(function (t) { return !before.has(t.targetId); }) || null;
    if (target === null) {
      await sleep(100);
    }
  }
  assert.ok(target !== null, 'result tab opened after the shortcut');
  const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
  let state = '';
  for (let i = 0; i < 100 && state === ''; i++) {
    state = await evaluate(cdp, session, "document.body && document.body.dataset.state ? document.body.dataset.state : ''").catch(function () { return ''; });
    if (state === '') {
      await sleep(100);
    }
  }
  const texts = await evaluate(cdp, session, "({text: document.getElementById('error-text').textContent, detail: document.getElementById('error-detail').textContent})");
  return { session: session, state: state, text: texts.text, detail: texts.detail };
}

async function closeTarget(cdp, targetId) {
  await cdp.send('Target.closeTarget', { targetId: targetId });
}

// Tab id of the page with this address, read in the service worker.
async function tabId(cdp, worker, address) {
  return evaluate(cdp, worker.session, 'chrome.tabs.query({}).then(tabs => tabs.find(t => t.url === ' + JSON.stringify(address) + ').id)');
}

async function resultTargets(cdp, worker) {
  return (await cdp.send('Target.getTargets')).result.targetInfos.filter(function (t) {
    return t.type === 'page' && t.url.startsWith('chrome-extension://' + worker.extensionId + '/result.html');
  });
}

// Starts a capture of the tab with this address the way a click does, waits for its result
// tab and returns {targetId, session, state, ms}.
async function captureAndOpen(cdp, worker, address) {
  const before = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
  const id = await tabId(cdp, worker, address);
  const started = Date.now();
  const startedNow = await evaluate(cdp, worker.session, 'chrome.tabs.get(' + id + ').then(tab => globalThis.testStart(tab))');
  const ms = Date.now() - started;
  assert.equal(startedNow, true, 'capture started');
  let target = null;
  for (let i = 0; i < 100 && target === null; i++) {
    target = (await resultTargets(cdp, worker)).find(function (t) { return !before.has(t.targetId); }) || null;
    if (target === null) {
      await sleep(100);
    }
  }
  assert.ok(target !== null, 'result tab opened');
  const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
  let state = '';
  for (let i = 0; i < 100 && state === ''; i++) {
    state = await evaluate(cdp, session, "document.body && document.body.dataset.state ? document.body.dataset.state : ''").catch(function () { return ''; });
    if (state === '') {
      await sleep(100);
    }
  }
  if (state === 'error') {
    console.log('      result tab error: ' + await evaluate(cdp, session, "document.getElementById('error-text').textContent + ' | ' + document.getElementById('error-detail').textContent"));
  }
  return { targetId: target.targetId, session: session, state: state, ms: ms };
}

// Clicks every Download link of the result tab and returns the decoded PNG files in order.
async function downloadAll(cdp, result) {
  rmSync(downloads, { recursive: true, force: true });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: false });
  const names = await evaluate(cdp, result.session, "Array.from(document.querySelectorAll('a[download]')).map(a => a.download)");
  const files = [];
  for (let i = 0; i < names.length; i++) {
    await evaluate(cdp, result.session, "document.querySelectorAll('a[download]')[" + i + '].click()');
    const path = join(downloads, names[i]);
    let size = -1;
    for (let j = 0; j < 200; j++) {
      if (existsSync(path)) {
        const now = statSync(path).size;
        if (now > 0 && now === size) {
          break;
        }
        size = now;
      }
      await sleep(100);
    }
    assert.ok(existsSync(path), 'downloaded ' + names[i] + ' (folder: ' + (existsSync(downloads) ? readdirSync(downloads).join(', ') : 'none') + ')');
    files.push({ name: names[i], png: decodePng(readFileSync(path)), bytes: readFileSync(path) });
  }
  return files;
}

// Expected color of picture row r (device pixels from the top of the page) in column x,
// or null when the row is within one device pixel of a stripe or element edge.
function expectedLong(row, x, scale, width) {
  const y = row / scale;
  const near = function (edge) { return Math.abs(y - edge) * scale <= 1.5; };
  const edges = [60, 3000, 3040, 6010, 6050, 200, 250];
  if (near(Math.round(y / 100) * 100) || edges.some(near)) {
    return null;
  }
  if (y < 60) {
    return MAGENTA;
  }
  if (y >= 3000 && y < 3040) {
    return YELLOW;
  }
  const cssX = x / scale;
  if (y >= 6010 && y < 6050 && cssX < 200) {
    return BLUE;
  }
  if (y >= 200 && y < 250 && cssX >= 300 && cssX < 500) {
    return DARK_RED;
  }
  return stripeColor(Math.floor(y / 100));
}

// Expected color of picture row r of the scroll story page in column x, or null near an edge.
function expectedStory(row, x, scale) {
  const y = row / scale;
  const cssX = x / scale;
  const near = function (edge) { return Math.abs(y - edge) * scale <= 1.5; };
  const edges = [500, 600, 1000, 4000, 5500, 5600, 6000];
  for (let top = 4100; top < 5950; top += 50) {
    edges.push(top, top + 30);
  }
  if (near(Math.round(y / 100) * 100) || edges.some(near)) {
    return null;
  }
  if (y >= 1000 && y < 4000) {
    return GREEN;
  }
  if (y >= 6000) {
    return TEAL;
  }
  if (cssX >= 600 && cssX < 800 && ((y >= 500 && y < 600) || (y >= 5500 && y < 5600))) {
    return ORANGE;
  }
  if (cssX < 500 && y >= 4100 && y < 5950 && (y - 4100) % 50 < 30) {
    return PURPLE;
  }
  return stripeColor(Math.floor(y / 100));
}

// Checks every row of the joined picture in several columns. Returns a list of problems.
function checkRows(files, height, expected, columns) {
  const problems = [];
  let top = 0;
  for (const file of files) {
    for (let r = 0; r < file.png.height; r++) {
      for (const x of columns) {
        const want = expected(top + r, x);
        if (want === null) {
          continue;
        }
        const got = file.png.pixel(x, r);
        if (!same(got, want) && problems.length < 10) {
          problems.push('row ' + (top + r) + ' x ' + x + ': got ' + got.join(',') + ' want ' + want.join(','));
        }
      }
    }
    top += file.png.height;
  }
  if (top !== height) {
    problems.push('total height ' + top + ' instead of ' + height);
  }
  return problems;
}

function check(name, assertion) {
  try {
    assertion();
    console.log('PASS  ' + name);
  } catch (error) {
    failed = 1;
    console.log('FAIL  ' + name + '\n      ' + error.message.split('\n').join('\n      '));
  }
}

const RESTORE_STATE = "({y: scrollY, header: document.getElementById('header').getAttribute('style'), sticky: document.getElementById('sticky').getAttribute('style'), corner: document.getElementById('corner').getAttribute('style'), plain: document.getElementById('plainfixed').hasAttribute('style'), scrollbar: getComputedStyle(document.documentElement).scrollbarWidth, behavior: getComputedStyle(document.documentElement).scrollBehavior})";
const PUT_RECORD = function (id, ageMs) {
  return "new Promise((done, fail) => { const r = indexedDB.open('captures', 1); r.onupgradeneeded = () => r.result.createObjectStore('captures', {keyPath: 'id'}); r.onsuccess = () => { const d = r.result; const t = d.transaction('captures', 'readwrite'); t.objectStore('captures').put({id: '" + id + "', created: Date.now() - " + ageMs + ", error: 'failed'}); t.oncomplete = () => { d.close(); done(true); }; t.onerror = () => fail(t.error); }; r.onerror = () => fail(r.error); })";
};
const STORED_IDS = "new Promise((done, fail) => { const r = indexedDB.open('captures', 1); r.onsuccess = () => { const d = r.result; const t = d.transaction('captures').objectStore('captures').getAllKeys(); t.onsuccess = () => { d.close(); done(t.result); }; }; r.onerror = () => fail(r.error); })";
const STORED_COUNT = "new Promise((done, fail) => { const r = indexedDB.open('captures', 1); r.onsuccess = () => { const d = r.result; const t = d.transaction('captures').objectStore('captures').count(); t.onsuccess = () => { d.close(); done(t.result); }; }; r.onerror = () => fail(r.error); })";

try {
  // ---- Unchanged extension, started with the keyboard shortcut (activeTab only) ----
  {
    console.log('---- unchanged extension, keyboard shortcut ----');
    const cdp = await (startBrowser(join(work, 'profile-unchanged'), 1, unchanged));
    console.log('browser: ' + BROWSER + ' (' + cdp.product + '), extension ' + cdp.extensionId);
    const worker = await workerSession(cdp, "typeof chrome !== 'undefined' && typeof chrome.scripting === 'object'");
    const granted = await evaluate(cdp, worker.session, 'chrome.permissions.getAll()');
    const shortcut = await evaluate(cdp, worker.session, 'chrome.commands.getAll().then(list => list.map(c => c.name + "=" + c.shortcut))');
    check('unchanged extension: permissions are activeTab and scripting, no website access', function () {
      assert.deepEqual(granted.permissions.slice().sort(), ['activeTab', 'scripting']);
      assert.deepEqual(granted.origins, []);
    });
    check('unchanged extension: keyboard shortcut ' + shortcut.join(', '), function () {
      assert.deepEqual(shortcut, ['_execute_action=⌥⇧S']);
    });
    const page = await openPage(cdp, url('/long'));
    const noAccess = await evaluate(cdp, worker.session, "chrome.tabs.query({active: true, lastFocusedWindow: true}).then(tabs => [tabs[0].url === undefined, tabs[0].title === undefined]).then(hidden => chrome.tabs.query({active: true, lastFocusedWindow: true}).then(tabs => chrome.scripting.executeScript({target: {tabId: tabs[0].id}, func: () => 1})).then(() => 'access', e => 'refused').then(r => r + ',' + hidden.join(',')))");
    check('unchanged extension: before the shortcut no access to the page, not even its address and title', function () { assert.equal(noAccess, 'refused,true,true'); });
    const pageWidth = await evaluate(cdp, page.session, 'innerWidth');
    const shortcut1 = await shortcutCapture(cdp, worker, page);
    const session = shortcut1.session;
    const state = shortcut1.state;
    const files = await downloadAll(cdp, { session: session });
    check('unchanged extension: the shortcut captures the whole page, every row as expected', function () {
      assert.equal(state, 'ready');
      assert.equal(files.length, 1);
      assert.equal(files[0].png.width, pageWidth);
      assert.equal(files[0].png.height, 12345);
      assert.deepEqual(checkRows(files, 12345, function (r, x) { return expectedLong(r, x, 1, pageWidth); }, [5, 400, 600, pageWidth - 3]), []);
    });
    const filePage = await openPage(cdp, FILE_URL);
    const fileResult = await shortcutCapture(cdp, worker, filePage);
    const fileFiles = await downloadAll(cdp, { session: fileResult.session });
    check('unchanged extension: a file on the computer is captured with the shortcut ("Allow access to file URLs" off)', function () {
      assert.equal(fileResult.state, 'ready');
      assert.equal(fileFiles[0].png.height, 12345);
      assert.match(fileFiles[0].name, /^page_/);
    });
    const storePage = await openPage(cdp, STORE_URL, true);
    const storeResult = await shortcutCapture(cdp, worker, storePage);
    check('unchanged extension: the extension store host is refused with an explanation', function () {
      assert.equal(storeResult.state, 'error');
      assert.match(storeResult.text, /^This page could not be captured\. If it was still loading/);
      assert.equal(storeResult.detail, 'Browser message: The extensions gallery cannot be scripted.');
    });
    cdp.socket.close();
    await stopBrowser();
  }

  // ---- Indonesian texts ----
  {
    console.log('---- Indonesian ----');
    const cdp = await (startBrowser(join(work, 'profile-id'), 1, indonesian));
    const worker = await workerSession(cdp, "typeof globalThis.testStart === 'function'");
    const page = await openPage(cdp, url('/short'));
    const view = await evaluate(cdp, page.session, '({w: document.documentElement.clientWidth, h: document.documentElement.clientHeight})');
    const result = await captureAndOpen(cdp, worker, url('/short'));
    const texts = await evaluate(cdp, result.session, "({lang: document.documentElement.lang, h1: document.querySelector('#section-ready h1').textContent, size: document.getElementById('size').textContent, buttons: Array.from(document.querySelectorAll('#actions a, #actions button')).map(e => e.textContent), privacy: document.querySelector('footer p').textContent})");
    const tooltip = await evaluate(cdp, worker.session, 'chrome.action.getTitle({})');
    check('Indonesian: result tab and toolbar tooltip in Indonesian', function () {
      assert.equal(texts.h1, 'Screenshot siap');
      // The UI language of the headless browser stays English, so numbers use English grouping.
      assert.equal(texts.size, view.w.toLocaleString('en-US') + ' × ' + view.h.toLocaleString('en-US') + ' piksel');
      assert.deepEqual(texts.buttons, ['Unduh PNG', 'Salin gambar']);
      assert.equal(texts.privacy, 'Screenshot ini hanya ada di tab ini. Tidak ada yang diunggah. Menutup atau memuat ulang tab ini membuangnya.');
      assert.equal(tooltip, 'Tangkap seluruh halaman (Visual Kreasi Full Page Screenshot)');
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, result.session);
    await sleep(300);
    const narrow = await evaluate(cdp, result.session, 'document.documentElement.scrollWidth + "/" + document.documentElement.clientWidth');
    check('Indonesian: result tab fits 390 px (' + narrow + ')', function () { assert.equal(narrow, '390/390'); });
    // Leftover records: at the next capture, those older than 10 minutes are deleted and a
    // fresh one stays (control); at the next browser start all are deleted.
    await evaluate(cdp, worker.session, PUT_RECORD('old-leftover', 11 * 60 * 1000));
    await evaluate(cdp, worker.session, PUT_RECORD('fresh-leftover', 60 * 1000));
    await cdp.send('Target.activateTarget', { targetId: page.targetId });
    const again = await captureAndOpen(cdp, worker, url('/short'));
    const afterCapture = await evaluate(cdp, worker.session, STORED_IDS);
    check('leftovers: the next capture deletes records older than 10 minutes, keeps a 1 minute old one', function () {
      assert.equal(again.state, 'ready');
      assert.deepEqual(afterCapture, ['fresh-leftover']);
    });
    cdp.socket.close();
    await stopBrowser();
    const restarted = await (startBrowser(join(work, 'profile-id'), 1, indonesian));
    const restartedWorker = await workerSession(restarted, "typeof globalThis.testStart === 'function'");
    let afterStart = null;
    for (let i = 0; i < 30; i++) {
      afterStart = await evaluate(restarted, restartedWorker.session, STORED_IDS);
      if (afterStart.length === 0) {
        break;
      }
      await sleep(200);
    }
    check('leftovers: a browser start deletes every record', function () { assert.deepEqual(afterStart, []); });
    restarted.socket.close();
    await stopBrowser();
  }

  for (const scaleFactor of [1, 2]) {
    console.log('---- device scale factor ' + scaleFactor + ' ----');
    const cdp = await (startBrowser(join(work, 'profile-' + scaleFactor), scaleFactor, extension));
    const worker = await workerSession(cdp, "typeof globalThis.testStart === 'function'");

    // ---- Long page, started scrolled to 1234 ----
    {
      const page = await openPage(cdp, url('/long'));
      await evaluate(cdp, page.session, 'scrollTo(0, 1234), new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
      const before = await evaluate(cdp, page.session, RESTORE_STATE);
      const view = await evaluate(cdp, page.session, '({w: document.documentElement.clientWidth, h: document.documentElement.clientHeight, inner: innerWidth, dpr: devicePixelRatio})');
      const result = await captureAndOpen(cdp, worker, url('/long'));
      const after = await evaluate(cdp, page.session, RESTORE_STATE);
      check('long page: result tab shows a screenshot (' + result.ms + ' ms)', function () { assert.equal(result.state, 'ready'); });
      check('long page: page restored (scroll 1234, inline styles, no capture CSS left)', function () {
        assert.deepEqual(after, before);
        assert.equal(after.y, 1234);
        assert.equal(after.sticky, 'position:sticky;top:0;height:40px;background:rgb(255,255,0)');
        assert.equal(after.plain, false);
      });
      const texts = await evaluate(cdp, result.session, "({title: document.getElementById('source-title').textContent, url: document.getElementById('source-url').textContent, size: document.getElementById('size').textContent, parts: document.getElementById('note-parts').hidden, truncated: document.getElementById('note-truncated').hidden, buttons: Array.from(document.querySelectorAll('#actions a, #actions button')).map(e => e.textContent)})");
      const files = await downloadAll(cdp, result);
      const width = Math.round(view.w * scaleFactor);
      const height = Math.round(12345 * scaleFactor);
      check('long page: picture as wide as the page area ' + view.inner + ' px, no scrollbar column', function () {
        assert.equal(files[0].png.width, Math.round(view.inner * scaleFactor));
      });
      check('long page: one PNG of ' + width + ' x ' + height, function () {
        assert.equal(files.length, 1);
        assert.equal(files[0].png.width, width);
        assert.equal(files[0].png.height, height);
        assert.match(files[0].name, /^site\.test_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.png$/);
      });
      check('long page: result texts', function () {
        assert.equal(texts.title, 'Long page');
        assert.equal(texts.url, url('/long'));
        assert.equal(texts.size, width.toLocaleString('en-US') + ' × ' + height.toLocaleString('en-US') + ' pixels');
        assert.equal(texts.parts, true);
        assert.equal(texts.truncated, true);
        assert.deepEqual(texts.buttons, ['Download PNG', 'Copy image']);
      });
      const columns = [5, Math.round(150 * scaleFactor), Math.round(400 * scaleFactor), Math.round(600 * scaleFactor), width - 3];
      check('long page: every row in 5 columns has the expected color (no seam, gap, repeat, scrollbar)', function () {
        assert.deepEqual(checkRows(files, height, function (r, x) { return expectedLong(r, x, scaleFactor, width); }, columns), []);
      });
      check('long page: fixed header only at the top, fixed corner box only in the first screen', function () {
        const png = files[0].png;
        const cornerX = width - Math.round(35 * scaleFactor);
        const cornerY = function (screenBottom) { return Math.round((screenBottom - 35) * scaleFactor); };
        assert.ok(same(png.pixel(cornerX, cornerY(view.h)), CYAN), 'corner box in first screen');
        let elsewhere = 0;
        for (let bottom = view.h + 50; bottom < 12345; bottom += 50) {
          if (same(png.pixel(cornerX, cornerY(bottom)), CYAN)) {
            elsewhere += 1;
          }
        }
        assert.equal(elsewhere, 0, 'corner box repeated');
      });
      const left = await evaluate(cdp, worker.session, STORED_COUNT);
      check('long page: nothing left in the extension database after the result opened', function () { assert.equal(left, 0); });
      // Reloading the result tab: the screenshot is gone.
      await cdp.send('Page.reload', {}, result.session);
      // The old document still answers right after the reload command; give the reload time first.
      await sleep(800);
      let reloaded = '';
      for (let i = 0; i < 100 && reloaded === ''; i++) {
        await sleep(100);
        reloaded = await evaluate(cdp, result.session, "document.body && document.body.dataset.state ? document.body.dataset.state : ''").catch(function () { return ''; });
      }
      check('long page: reloaded result tab says the screenshot is gone', function () { assert.equal(reloaded, 'gone'); });
      await closeTarget(cdp, result.targetId);
      await closeTarget(cdp, page.targetId);
    }

    // ---- Scroll story: pinned stage, element fixed for a while, reveal on scroll, sticky stage ----
    {
      const page = await openPage(cdp, url('/story'));
      const view = await evaluate(cdp, page.session, '({w: document.documentElement.clientWidth})');
      const result = await captureAndOpen(cdp, worker, url('/story'));
      const files = await downloadAll(cdp, result);
      const after = await evaluate(cdp, page.session, "({y: scrollY, sticky: document.getElementById('stage2').getAttribute('style')})");
      const width = Math.round(view.w * scaleFactor);
      const height = Math.round(8000 * scaleFactor);
      check('scroll story: one PNG of ' + width + ' x ' + height + ' (' + result.ms + ' ms)', function () {
        assert.equal(result.state, 'ready');
        assert.equal(files.length, 1);
        assert.equal(files[0].png.width, width);
        assert.equal(files[0].png.height, height);
      });
      const columns = [5, Math.round(300 * scaleFactor), Math.round(700 * scaleFactor), width - 3];
      check('scroll story: pinned stage and sticky stage in every row of their part, element shown again after being fixed, every reveal block shown', function () {
        assert.deepEqual(checkRows(files, height, function (r, x) { return expectedStory(r, x, scaleFactor); }, columns), []);
      });
      check('scroll story: page restored (scroll 0, sticky stage style)', function () {
        assert.equal(after.y, 0);
        assert.equal(after.sticky, 'position:sticky;top:0;height:100vh;background:rgb(0,128,128)');
      });
      await closeTarget(cdp, result.targetId);
      await closeTarget(cdp, page.targetId);
    }

    // ---- Web app layout: inner scrolling container ----
    {
      const page = await openPage(cdp, url('/app'));
      const box = await evaluate(cdp, page.session, "(() => { const m = document.getElementById('main'); return {w: m.clientWidth, h: m.clientHeight, left: m.getBoundingClientRect().left}; })()");
      const result = await captureAndOpen(cdp, worker, url('/app'));
      const files = await downloadAll(cdp, result);
      const scroll = await evaluate(cdp, page.session, "document.getElementById('main').scrollTop + ',' + document.getElementById('main').getAttribute('style')");
      const width = Math.round(box.w * scaleFactor);
      const height = Math.round(5000 * scaleFactor);
      check('app layout: one PNG of the scrolling area, ' + width + ' x ' + height, function () {
        assert.equal(result.state, 'ready');
        assert.equal(files.length, 1);
        assert.equal(files[0].png.width, width);
        assert.equal(files[0].png.height, height);
      });
      check('app layout: every row has the expected stripe color, no bar, no scrollbar', function () {
        const expected = function (row) {
          const y = row / scaleFactor;
          if (Math.abs(y - Math.round(y / 100) * 100) * scaleFactor <= 1.5) {
            return null;
          }
          return stripeColor(Math.floor(y / 100));
        };
        assert.deepEqual(checkRows(files, height, expected, [2, Math.round(width / 2), width - 2]), []);
      });
      check('app layout: container scroll and style restored', function () { assert.equal(scroll, '0,null'); });
      await closeTarget(cdp, result.targetId);
      await closeTarget(cdp, page.targetId);
    }

    // ---- Short page: one screen ----
    {
      const page = await openPage(cdp, url('/short'));
      const view = await evaluate(cdp, page.session, '({w: document.documentElement.clientWidth, h: document.documentElement.clientHeight})');
      const result = await captureAndOpen(cdp, worker, url('/short'));
      const files = await downloadAll(cdp, result);
      check('short page: one PNG of the visible area ' + view.w + ' x ' + view.h, function () {
        assert.equal(files.length, 1);
        assert.equal(files[0].png.width, Math.round(view.w * scaleFactor));
        assert.equal(files[0].png.height, Math.round(view.h * scaleFactor));
        assert.ok(same(files[0].png.pixel(10, 10), [10, 200, 30]));
      });
      await closeTarget(cdp, result.targetId);
      await closeTarget(cdp, page.targetId);
    }

    if (scaleFactor === 1) {
      // ---- Browser zoom levels (fractional scales) ----
      for (const zoom of [0.67, 0.9, 1.1, 1.25, 1.5, 1.75]) {
        const percent = Math.round(zoom * 100) + ' %';
        const page = await openPage(cdp, url('/long'));
        const id = await tabId(cdp, worker, url('/long'));
        await evaluate(cdp, worker.session, 'chrome.tabs.setZoom(' + id + ', ' + zoom + ')');
        await sleep(500);
        const view = await evaluate(cdp, page.session, '({w: document.documentElement.clientWidth, dpr: devicePixelRatio})');
        const result = await captureAndOpen(cdp, worker, url('/long'));
        const files = await downloadAll(cdp, result);
        const scale = files[0].png.width / view.w;
        const height = files[0].png.height;
        check('zoom ' + percent + ': device pixel ratio ' + view.dpr + ', picture ' + files[0].png.width + ' x ' + height, function () {
          assert.equal(files.length, 1);
          assert.ok(Math.abs(view.dpr - zoom) < 0.01, 'dpr ' + view.dpr);
          assert.ok(Math.abs(scale - view.dpr) < 0.01, 'scale ' + scale);
          assert.ok(Math.abs(height - 12345 * scale) <= 2, 'height ' + height);
        });
        check('zoom ' + percent + ': every row has the expected color (no one-row gaps)', function () {
          assert.deepEqual(checkRows(files, height, function (r, x) { return expectedLong(r, x, scale, files[0].png.width); }, [5, Math.round(600 * scale), files[0].png.width - 3]), []);
        });
        await evaluate(cdp, worker.session, 'chrome.tabs.setZoom(' + id + ', 1)');
        await closeTarget(cdp, result.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- Page longer than the limit ----
      {
        const page = await openPage(cdp, url('/long45000'));
        const pageWidth = await evaluate(cdp, page.session, 'innerWidth');
        const result = await captureAndOpen(cdp, worker, url('/long45000'));
        const note = await evaluate(cdp, result.session, "document.getElementById('note-truncated').hidden ? null : document.getElementById('note-truncated').textContent");
        const files = await downloadAll(cdp, result);
        check('45,000 px page: top 40,000 px captured and the tab says so (' + result.ms + ' ms)', function () {
          assert.equal(files.length, 2);
          assert.equal(files[0].png.height + files[1].png.height, 40000);
          assert.equal(files[0].png.height, 32767);
          assert.equal(note, 'The page is longer than 40,000 pixels (CSS). Only its top 40,000 pixels were captured.');
        });
        check('45,000 px page: every row of both parts has the expected color', function () {
          assert.equal(files[0].png.width, pageWidth);
          assert.deepEqual(checkRows(files, 40000, function (r, x) { return expectedLong(r, x, 1, pageWidth); }, [5, 600, pageWidth - 3]), []);
        });
        await closeTarget(cdp, result.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- Browser pages and extension pages: cannot be captured ----
      for (const address of ['chrome://version/', 'chrome://newtab/', 'chrome://settings/', 'chrome-extension://' + worker.extensionId + '/result.html']) {
        const targetId = (await cdp.send('Target.createTarget', { url: address })).result.targetId;
        await sleep(1500);
        await cdp.send('Target.activateTarget', { targetId: targetId });
        const before = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
        // Tabs of these pages expose no address to the extension; the page is the active tab.
        await evaluate(cdp, worker.session, 'chrome.tabs.query({active: true, lastFocusedWindow: true}).then(tabs => globalThis.testStart(tabs[0]))');
        let target = null;
        for (let i = 0; i < 50 && target === null; i++) {
          target = (await resultTargets(cdp, worker)).find(function (t) { return !before.has(t.targetId) && t.targetId !== targetId; }) || null;
          if (target === null) {
            await sleep(100);
          }
        }
        const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
        // The result tab shows its state once its script has read the record; wait for it.
        for (let i = 0; i < 100; i++) {
          if (await evaluate(cdp, session, "Boolean(document.body && document.body.dataset.state)").catch(function () { return false; })) {
            break;
          }
          await sleep(100);
        }
        const shown = await evaluate(cdp, session, "({state: document.body.dataset.state, text: document.getElementById('error-text').textContent})");
        check(address.replace(worker.extensionId, '<this extension>') + ': result tab explains it cannot be captured', function () {
          assert.equal(shown.state, 'error');
          assert.equal(shown.text, "This page can't be captured. Browsers do not let extensions capture browser pages (such as settings or the new tab page), extension pages or the extension store.");
        });
        await closeTarget(cdp, target.targetId);
        await closeTarget(cdp, targetId);
      }

      // ---- Interruptions: each stops the capture with its reason and restores the page ----
      for (const kind of ['resized', 'navigated', 'pinch-zoom']) {
        const page = await openPage(cdp, url('/long'));
        const id = await tabId(cdp, worker, url('/long'));
        const known = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
        let before = null;
        if (kind === 'pinch-zoom') {
          await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }, page.session);
          await sleep(300);
          before = await evaluate(cdp, page.session, 'visualViewport.scale');
          await evaluate(cdp, worker.session, 'chrome.tabs.get(' + id + ').then(tab => globalThis.testStart(tab))');
        } else {
          await cdp.send('Runtime.evaluate', { expression: 'chrome.tabs.get(' + id + ').then(tab => { globalThis.testRun = globalThis.testStart(tab); })', awaitPromise: true }, worker.session);
          await sleep(1500);
          if (kind === 'resized') {
            const window = (await cdp.send('Browser.getWindowForTarget', { targetId: page.targetId })).result;
            await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: { width: WIDTH - 200, height: HEIGHT } });
          } else {
            await cdp.send('Page.navigate', { url: url('/short') }, page.session);
          }
          await evaluate(cdp, worker.session, 'globalThis.testRun');
        }
        const target = (await resultTargets(cdp, worker)).find(function (t) { return !known.has(t.targetId); });
        const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
        // The result tab shows its state once its script has read the record; wait for it.
        for (let i = 0; i < 100; i++) {
          if (await evaluate(cdp, session, "Boolean(document.body && document.body.dataset.state)").catch(function () { return false; })) {
            break;
          }
          await sleep(100);
        }
        const shown = await evaluate(cdp, session, "({state: document.body.dataset.state, text: document.getElementById('error-text').textContent})");
        const expected = {
          'resized': 'The capture stopped because the window or the page area changed size. Try again without resizing the window.',
          'navigated': 'The capture stopped because the page was reloaded or went to another address. Try again.',
          'pinch-zoom': 'The page is zoomed in with a pinch or trackpad gesture. Zoom back out and try again.',
        };
        check('interrupted (' + kind + (kind === 'pinch-zoom' ? ', page scale ' + before : '') + '): capture stops with its reason', function () {
          assert.equal(shown.state, 'error');
          assert.equal(shown.text, expected[kind]);
        });
        if (kind === 'resized') {
          await cdp.send('Target.activateTarget', { targetId: page.targetId });
          const restored = await evaluate(cdp, page.session, RESTORE_STATE + '.y + "," + document.getElementById("sticky").getAttribute("style") + "," + document.getElementById("header").getAttribute("style")');
          check('interrupted (resized): page restored', function () {
            assert.equal(restored, '0,position:sticky;top:0;height:40px;background:rgb(255,255,0),position:fixed;left:0;right:0;top:0;height:60px;background:rgb(255,0,255);transition:opacity 2s');
          });
          const window = (await cdp.send('Browser.getWindowForTarget', { targetId: page.targetId })).result;
          await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: { width: WIDTH, height: HEIGHT } });
        }
        if (kind === 'pinch-zoom') {
          await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }, page.session);
        }
        await closeTarget(cdp, target.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- Switching tabs during a capture stops it and restores the page ----
      {
        const page = await openPage(cdp, url('/long'));
        await evaluate(cdp, page.session, 'scrollTo(0, 500), new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
        const before = await evaluate(cdp, page.session, RESTORE_STATE);
        const id = await tabId(cdp, worker, url('/long'));
        const known = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
        await cdp.send('Runtime.evaluate', { expression: 'chrome.tabs.get(' + id + ').then(tab => { globalThis.testRun = globalThis.testStart(tab); })', awaitPromise: true }, worker.session);
        await sleep(1500);
        const second = await evaluate(cdp, worker.session, 'chrome.tabs.get(' + id + ').then(tab => globalThis.testStart(tab))');
        const other = await openPage(cdp, url('/short'));
        await evaluate(cdp, worker.session, 'globalThis.testRun');
        await cdp.send('Target.activateTarget', { targetId: page.targetId });
        const target = (await resultTargets(cdp, worker)).find(function (t) { return !known.has(t.targetId); });
        const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
        // The result tab shows its state once its script has read the record; wait for it.
        for (let i = 0; i < 100; i++) {
          if (await evaluate(cdp, session, "Boolean(document.body && document.body.dataset.state)").catch(function () { return false; })) {
            break;
          }
          await sleep(100);
        }
        const shown = await evaluate(cdp, session, "({state: document.body.dataset.state, text: document.getElementById('error-text').textContent})");
        const after = await evaluate(cdp, page.session, RESTORE_STATE);
        check('second capture while one runs is refused', function () { assert.equal(second, false); });
        check('tab switch: capture stops with an explanation', function () {
          assert.equal(shown.state, 'error');
          assert.match(shown.text, /another tab came to the front/);
        });
        check('tab switch: page restored', function () { assert.deepEqual(after, before); });
        await closeTarget(cdp, target.targetId);
        await closeTarget(cdp, other.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- Minimizing the window during a capture stops it (a hidden page is not painted, so
      // captures would be old frames) and restores the page. 300 ms: while the page is scrolled
      // through once; 2500 ms: while screens are captured. ----
      for (const delay of [300, 2500]) {
        const page = await openPage(cdp, url('/long'));
        await evaluate(cdp, page.session, 'scrollTo(0, 500), new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
        const before = await evaluate(cdp, page.session, RESTORE_STATE);
        const id = await tabId(cdp, worker, url('/long'));
        const known = new Set((await resultTargets(cdp, worker)).map(function (t) { return t.targetId; }));
        const window = (await cdp.send('Browser.getWindowForTarget', { targetId: page.targetId })).result;
        await cdp.send('Runtime.evaluate', { expression: 'chrome.tabs.get(' + id + ').then(tab => { globalThis.testRun = globalThis.testStart(tab); })', awaitPromise: true }, worker.session);
        await sleep(delay);
        await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: { windowState: 'minimized' } });
        const hidden = await evaluate(cdp, page.session, 'document.visibilityState');
        await evaluate(cdp, worker.session, 'globalThis.testRun');
        await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: { windowState: 'normal' } });
        await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: { width: WIDTH, height: HEIGHT } });
        const target = (await resultTargets(cdp, worker)).find(function (t) { return !known.has(t.targetId); });
        const session = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).result.sessionId;
        for (let i = 0; i < 100; i++) {
          if (await evaluate(cdp, session, "Boolean(document.body && document.body.dataset.state)").catch(function () { return false; })) {
            break;
          }
          await sleep(100);
        }
        const shown = await evaluate(cdp, session, "({state: document.body.dataset.state, text: document.getElementById('error-text').textContent})");
        await cdp.send('Target.activateTarget', { targetId: page.targetId });
        const after = await evaluate(cdp, page.session, RESTORE_STATE);
        check('minimized window after ' + delay + ' ms (page ' + hidden + '): capture stops with an explanation, no picture', function () {
          assert.equal(hidden, 'hidden');
          assert.equal(shown.state, 'error');
          assert.equal(shown.text, 'The capture stopped because the page was hidden, for example because the window was minimized. Keep the page visible until the screenshot opens, then try again.');
        });
        check('minimized window after ' + delay + ' ms: page restored', function () { assert.deepEqual(after, before); });
        await closeTarget(cdp, target.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- The browser refuses to open the result tab for a while (mouse held on the tab strip) ----
      {
        const page = await openPage(cdp, url('/short'));
        await evaluate(cdp, worker.session, 'globalThis.testCreateFailures = 5');
        const result = await captureAndOpen(cdp, worker, url('/short'));
        const left = await evaluate(cdp, worker.session, 'globalThis.testCreateFailures');
        check('result tab refused 5 times (tab strip busy): it opens on a later attempt with the screenshot', function () {
          assert.equal(left, 0);
          assert.equal(result.state, 'ready');
        });
        await closeTarget(cdp, result.targetId);
        await closeTarget(cdp, page.targetId);
      }

      // ---- Copy image, no network from the extension, look of the result tab ----
      {
        const page = await openPage(cdp, url('/short'));
        const result = await captureAndOpen(cdp, worker, url('/short'));
        const origin = 'chrome-extension://' + worker.extensionId;
        await cdp.send('Browser.grantPermissions', { origin: origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
        await cdp.send('Target.activateTarget', { targetId: result.targetId });
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, result.session);
        const files = await downloadAll(cdp, result);
        await evaluate(cdp, result.session, "Array.from(document.querySelectorAll('#actions button')).find(b => b.textContent === 'Copy image').click()");
        await sleep(1500);
        const copied = await evaluate(cdp, result.session, "navigator.clipboard.read().then(async items => { const blob = await items[0].getType('image/png'); const bitmap = await createImageBitmap(blob); return {type: blob.type, w: bitmap.width, h: bitmap.height, message: document.getElementById('message').textContent}; })");
        check('copy image: the PNG is on the clipboard', function () {
          assert.equal(copied.type, 'image/png');
          assert.equal(copied.w, files[0].png.width);
          assert.equal(copied.h, files[0].png.height);
          assert.equal(copied.message, 'Copied. You can paste the image now.');
        });
        requests = [];
        const fromExtension = await evaluate(cdp, result.session, "fetch('" + url('/short') + "?from=extension').then(() => 'loaded', e => 'blocked: ' + e.message)");
        const fromWorker = await evaluate(cdp, worker.session, "fetch('" + url('/short') + "?from=worker').then(() => 'loaded', e => 'blocked: ' + e.message)");
        const fromPage = await evaluate(cdp, page.session, "fetch('" + url('/short') + "?from=page').then(() => 'loaded', e => 'blocked: ' + e.message)");
        check('no network: result tab and service worker are blocked, the web page itself is not (control)', function () {
          assert.match(fromExtension, /^blocked/);
          assert.match(fromWorker, /^blocked/);
          assert.equal(fromPage, 'loaded');
          assert.deepEqual(requests, ['/short?from=page']);
        });
        const contrast = await evaluate(cdp, result.session, "(() => { const lum = c => { const v = c.match(/[\\d.]+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }; const bg = el => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)') return c; el = el.parentElement; } return 'rgb(255, 255, 255)'; }; const low = []; for (const el of document.querySelectorAll('body *')) { if (el.getClientRects().length === 0 || !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim() !== '')) continue; const a = lum(getComputedStyle(el).color), b = lum(bg(el)); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (ratio < 4.5) low.push(el.tagName + ' ' + ratio.toFixed(2)); } return low; })()");
        check('result tab: every visible text has contrast 4.5:1 or more', function () { assert.deepEqual(contrast, []); });
        const fonts = await evaluate(cdp, result.session, "document.fonts.ready.then(() => ['600 18px Montserrat', '900 32px Montserrat', '400 16px \"IBM Plex Sans\"', '600 16px \"IBM Plex Sans\"'].map(f => document.fonts.check(f)))");
        check('result tab: bundled fonts loaded', function () { assert.deepEqual(fonts, [true, true, true, true]); });
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, result.session);
        await sleep(300);
        const narrow = await evaluate(cdp, result.session, "(() => { const wide = []; for (const el of document.querySelectorAll('body *')) { if (el.getClientRects().length === 0) continue; const r = el.getBoundingClientRect(); if (r.right > document.documentElement.clientWidth + 0.5 || r.left < -0.5) wide.push(el.tagName + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); const cs = getComputedStyle(el); if (cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1) wide.push(el.tagName + ' overflows ' + el.scrollWidth + '>' + el.clientWidth); } return {page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, wide: wide}; })()");
        check('result tab at 390 px: nothing wider than the screen, no text overflowing its box', function () {
          assert.equal(narrow.page, narrow.view);
          assert.deepEqual(narrow.wide, []);
        });
        await closeTarget(cdp, result.targetId);
        await closeTarget(cdp, page.targetId);
      }
    }

    if (scaleFactor === 2) {
      // ---- 2x screen, 20,000 px page: two PNG files ----
      const page = await openPage(cdp, url('/long20000'));
      const width = 2 * await evaluate(cdp, page.session, 'innerWidth');
      const result = await captureAndOpen(cdp, worker, url('/long20000'));
      const texts = await evaluate(cdp, result.session, "({parts: document.getElementById('note-parts').textContent, captions: Array.from(document.querySelectorAll('figcaption span')).map(e => e.textContent), all: Array.from(document.querySelectorAll('#actions button')).map(e => e.textContent)})");
      const files = await downloadAll(cdp, result);
      check('2x, 20,000 px page: two PNG files of ' + width + ' x 32767 and ' + width + ' x 7233 (' + result.ms + ' ms)', function () {
        assert.deepEqual(files.map(function (f) { return f.png.width + 'x' + f.png.height; }), [width + 'x32767', width + 'x7233']);
        assert.match(files[0].name, /_1-of-2\.png$/);
        assert.match(files[1].name, /_2-of-2\.png$/);
        assert.equal(texts.parts, 'The page is taller than one picture can be, so it is saved as 2 pictures, from top to bottom.');
        assert.deepEqual(texts.captions, ['Picture 1 of 2', 'Picture 2 of 2']);
        assert.deepEqual(texts.all, ['Download all pictures']);
      });
      check('2x, 20,000 px page: every row of both files has the expected color', function () {
        assert.deepEqual(checkRows(files, 40000, function (r, x) { return expectedLong(r, x, 2, width); }, [5, 1200, width - 3]), []);
      });
      await closeTarget(cdp, result.targetId);
      await closeTarget(cdp, page.targetId);
    }

    cdp.socket.close();
    await stopBrowser();
  }
} catch (error) {
  failed = 1;
  console.log('ERROR ' + (error && error.stack ? error.stack : error));
} finally {
  await stopBrowser();
  web.close();
  store.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(failed === 0 ? 'ALL PASSED' : 'FAILED');
process.exit(failed);
