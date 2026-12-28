// Makes the Chrome Web Store images from the real, unchanged extension running in a headless
// Chromium-based browser: an example article is captured with the keyboard shortcut (the same
// activeTab grant as a click), then the real result tab and the real picture are shown.
// No dependencies.
// Run from the repository root:
//   node tools/make-store-images.mjs "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" [extra-output-dir]
// Writes store/screenshot-1-result.png, store/screenshot-2-whole-page.png,
// store/promo-small-440x280.png, and copies them to extra-output-dir when given.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BROWSER = process.argv[2];
if (!BROWSER) {
  console.error('usage: node tools/make-store-images.mjs <browser-path> [extra-output-dir]');
  process.exit(2);
}
const EXTRA = process.argv[3] === undefined ? null : resolve(process.argv[3]);
const CDP_PORT = 9473;
const work = mkdtempSync(join(tmpdir(), 'vk-full-page-screenshot-store-'));
const extension = join(work, 'extension');
const downloads = join(work, 'downloads');
cpSync(resolve('src'), extension, { recursive: true });
mkdirSync('store', { recursive: true });

const SECTIONS = [
  ['Morning market', 'Stalls open at six. Farmers bring greens, herbs and fruit picked the evening before, and the first buyers are the cafés along the river.', '#f9a18c'],
  ['The bakery on the corner', 'Sourdough, rye and a sweet bread with palm sugar. The oven has been running since four, and the queue starts before the door opens.', '#ffcd59'],
  ['Noon at the riverside', 'Office workers take their lunch to the stone steps. Boats pass slowly, and a street musician plays the same three songs every day.', '#9fd3c7'],
  ['Afternoon workshops', 'Small studios open their doors: a printmaker, a bicycle repair shop and a ceramics class where anyone can try the wheel.', '#c3b1e1'],
  ['Evening lights', 'Lanterns are lit along the main street. Food carts arrive, music starts in the square, and the city slows down again.', '#fda403'],
  ['Night train home', 'The last train leaves at eleven. Most passengers are quiet, a few are still talking about the day, and the windows show the dark fields.', '#7fb3d5'],
];
let article = '';
for (const [title, text, color] of SECTIONS) {
  article += '<section><div class="photo" style="background:linear-gradient(135deg,' + color + ',#fef5e4)"></div><h2>' + title + '</h2><p>' + text + '</p><p>' + text + '</p></section>';
}
const EXAMPLE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>A day in the city, from morning to night</title>
<style>
body{margin:0;font:18px/1.65 Georgia,"Times New Roman",serif;color:#22201e;background:#ffffff}
header{position:sticky;top:0;background:#ffffff;border-bottom:1px solid #e7e2da;padding:16px 40px;display:flex;gap:28px;align-items:center;font:600 15px system-ui,-apple-system,"Segoe UI",Arial,sans-serif;z-index:2}
header b{font-size:20px;margin-right:auto}
.hero{height:420px;background:linear-gradient(160deg,#171412,#5c544c);color:#fef5e4;display:flex;align-items:flex-end;padding:48px 40px;box-sizing:border-box}
.hero h1{font-size:54px;line-height:1.05;margin:0;max-width:760px}
main{max-width:760px;margin:0 auto;padding:24px 40px 80px}
.photo{height:300px;border-radius:12px;margin:40px 0 20px}
h2{font-size:30px;margin:0 0 8px}
footer{background:#171412;color:#fef5e4;padding:40px;font:15px system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
.chat{position:fixed;right:24px;bottom:24px;background:#171412;color:#fef5e4;border-radius:999px;padding:12px 18px;font:600 14px system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
</style></head><body>
<header><b>City Notes</b><span>Stories</span><span>Places</span><span>Food</span><span>About</span></header>
<div class="hero"><h1>A day in the city, from morning to night</h1></div>
<main>${article}</main>
<footer>City Notes, an example page for this picture.</footer>
<div class="chat">Questions?</div>
</body></html>`;

const images = {};
const web = createServer(function (request, response) {
  if (request.url.startsWith('/image/')) {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(images[request.url.slice('/image/'.length)]);
    return;
  }
  if (request.url.startsWith('/brand/')) {
    const files = {
      '/brand/logotype.svg': ['src/images/logotype.svg', 'image/svg+xml'],
      '/brand/mark.svg': ['src/images/mark.svg', 'image/svg+xml'],
      '/brand/montserrat-900.woff2': ['src/fonts/montserrat-latin-900-normal.woff2', 'font/woff2'],
      '/brand/plex-400.woff2': ['src/fonts/ibm-plex-sans-latin-400-normal.woff2', 'font/woff2'],
      '/brand/plex-600.woff2': ['src/fonts/ibm-plex-sans-latin-600-normal.woff2', 'font/woff2'],
    };
    if (!Object.prototype.hasOwnProperty.call(files, request.url)) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { 'content-type': files[request.url][1] });
    response.end(readFileSync(files[request.url][0]));
    return;
  }
  const fonts = '@font-face{font-family:"Montserrat";font-weight:900;font-display:block;src:url(/brand/montserrat-900.woff2) format("woff2")}'
    + '@font-face{font-family:"IBM Plex Sans";font-weight:400;font-display:block;src:url(/brand/plex-400.woff2) format("woff2")}'
    + '@font-face{font-family:"IBM Plex Sans";font-weight:600;font-display:block;src:url(/brand/plex-600.woff2) format("woff2")}';
  if (request.url === '/whole') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><style>${fonts}</style></head>
<body style="margin:0;width:1280px;height:800px;overflow:hidden;position:relative;background:#fef5e4;color:#171412;font-family:'IBM Plex Sans',system-ui,sans-serif">
<div style="position:absolute;left:64px;top:72px;width:540px;display:flex;flex-direction:column;gap:28px">
<img src="/brand/logotype.svg" style="width:190px;display:block">
<div style="font-family:Montserrat,sans-serif;font-weight:900;font-size:52px;line-height:1.04;letter-spacing:-0.02em;text-transform:uppercase">The whole page.<br>One click.</div>
<div style="font-size:22px;line-height:1.5">From the top to the very bottom, as one PNG. Sticky headers and chat buttons are not repeated.</div>
<div style="font-size:19px;line-height:1.6;font-weight:600">No network access<br>No tracking, no telemetry<br>No account<br>Nothing leaves your browser</div>
</div>
<div style="position:absolute;left:660px;top:40px;width:560px;height:720px;overflow:hidden;border-radius:24px;background:#ffffff;box-shadow:0 18px 50px rgba(23,20,18,0.25),0 0 0 1px rgba(23,20,18,0.12)">
<img src="/image/whole" style="display:block;width:560px"></div>
</body></html>`);
    return;
  }
  if (request.url === '/tile') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><style>${fonts}</style></head>
<body style="margin:0;width:440px;height:280px;overflow:hidden;position:relative;background:#fef5e4;color:#171412;font-family:'IBM Plex Sans',system-ui,sans-serif">
<img src="/brand/logotype.svg" style="position:absolute;left:30px;top:32px;width:150px">
<div style="position:absolute;left:30px;top:70px;font-family:Montserrat,sans-serif;font-weight:900;font-size:38px;line-height:1.02;letter-spacing:-0.02em;text-transform:uppercase">Full Page<br>Screenshot</div>
<div style="position:absolute;left:30px;top:170px;width:250px;font-size:17px;line-height:1.4">The whole page as one PNG.<br>Nothing leaves your browser.</div>
<div style="position:absolute;left:310px;top:28px;width:100px;height:224px;overflow:hidden;border-radius:10px;background:#ffffff;box-shadow:0 8px 24px rgba(23,20,18,0.22),0 0 0 1px rgba(23,20,18,0.12)"><img src="/image/whole" style="display:block;width:100px"></div>
</body></html>`);
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(EXAMPLE_PAGE);
});
await new Promise(function (done) { web.listen(0, '127.0.0.1', done); });
const WEB_PORT = web.address().port;

const sleep = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };
let browser = null;

try {
  browser = spawn(BROWSER, [
    '--headless=new', '--user-data-dir=' + join(work, 'profile'), '--remote-debugging-port=' + CDP_PORT,
    '--disable-extensions-except=' + extension, '--load-extension=' + extension, '--no-first-run',
    '--no-default-browser-check', '--lang=en-US', '--window-size=1280,800', '--force-device-scale-factor=1',
    '--host-resolver-rules=MAP *.example 127.0.0.1', 'about:blank',
  ], { stdio: 'ignore', env: Object.assign({}, process.env, { LANGUAGE: 'en_US', LANG: 'en_US.UTF-8' }) });
  let socketUrl = null;
  for (let i = 0; i < 60 && socketUrl === null; i++) {
    try {
      socketUrl = (await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/version')).json()).webSocketDebuggerUrl;
    } catch (error) {
      await sleep(250);
    }
  }
  if (socketUrl === null) {
    throw new Error('browser did not start');
  }
  const socket = new WebSocket(socketUrl);
  await new Promise(function (done, fail) { socket.onopen = done; socket.onerror = fail; });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = function (event) {
    const data = JSON.parse(event.data);
    if (data.id && waiting.has(data.id)) {
      waiting.get(data.id)(data);
      waiting.delete(data.id);
    }
  };
  const send = function (method, params, sessionId) {
    return new Promise(function (done) {
      id += 1;
      waiting.set(id, done);
      socket.send(JSON.stringify({ id: id, method: method, params: params || {}, sessionId: sessionId }));
    });
  };
  const evaluate = async function (session, expression) {
    const reply = await send('Runtime.evaluate', { expression: expression, awaitPromise: true, returnByValue: true }, session);
    if (reply.result.exceptionDetails) {
      throw new Error(reply.result.exceptionDetails.exception?.description || 'evaluation error');
    }
    return reply.result.result.value;
  };
  // Waits for the address itself: a new tab starts as about:blank, which is already complete.
  const open = async function (address) {
    const targetId = (await send('Target.createTarget', { url: address })).result.targetId;
    const session = (await send('Target.attachToTarget', { targetId: targetId, flatten: true })).result.sessionId;
    for (let i = 0; i < 80; i++) {
      if (await evaluate(session, 'location.href === ' + JSON.stringify(address) + " && document.readyState === 'complete'")) {
        break;
      }
      await sleep(100);
    }
    await send('Target.activateTarget', { targetId: targetId });
    return { targetId: targetId, session: session };
  };
  const shot = async function (session, width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: false }, session);
    await evaluate(session, 'document.fonts.ready.then(() => Promise.all(Array.from(document.images).map(i => i.decode().catch(() => null))))');
    await sleep(300);
    const reply = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: width, height: height, scale: 1 } }, session);
    return Buffer.from(reply.result.data, 'base64');
  };

  // The extension is loaded shortly after the browser starts; wait for its service worker.
  let worker = null;
  for (let i = 0; i < 80 && worker === null; i++) {
    worker = (await send('Target.getTargets')).result.targetInfos.find(function (t) { return t.type === 'service_worker' && t.url.endsWith('/background.js'); }) || null;
    if (worker === null) {
      await sleep(250);
    }
  }
  if (worker === null) {
    throw new Error('extension did not load');
  }
  // Capture the example article with the real extension, started by the keyboard shortcut.
  const page = await open('http://news.example:' + WEB_PORT + '/');
  const known = new Set((await send('Target.getTargets')).result.targetInfos.map(function (t) { return t.targetId; }));
  for (const type of ['rawKeyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type: type, modifiers: 1 | 8, key: 'S', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }, page.session);
  }
  let result = null;
  for (let i = 0; i < 300 && result === null; i++) {
    result = (await send('Target.getTargets')).result.targetInfos.find(function (t) { return !known.has(t.targetId) && t.url.includes('/result.html'); }) || null;
    if (result === null) {
      await sleep(100);
    }
  }
  if (result === null) {
    throw new Error('result tab did not open');
  }
  const resultSession = (await send('Target.attachToTarget', { targetId: result.targetId, flatten: true })).result.sessionId;
  for (let i = 0; i < 100; i++) {
    if (await evaluate(resultSession, "document.body.dataset.state === 'ready'").catch(function () { return false; })) {
      break;
    }
    await sleep(100);
  }
  const state = await evaluate(resultSession, "document.body.dataset.state + ' ' + document.getElementById('error-text').textContent + ' ' + document.getElementById('error-detail').textContent");
  if (!state.startsWith('ready')) {
    throw new Error('capture did not succeed: ' + state);
  }
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: false });
  const name = await evaluate(resultSession, "document.querySelector('a[download]').download");
  await evaluate(resultSession, "document.querySelector('a[download]').click()");
  const file = join(downloads, name);
  let size = -1;
  for (let i = 0; i < 100; i++) {
    if (existsSync(file) && statSync(file).size > 0 && statSync(file).size === size) {
      break;
    }
    size = existsSync(file) ? statSync(file).size : -1;
    await sleep(100);
  }
  images.whole = readFileSync(file);

  const outputs = {};
  outputs['screenshot-1-result.png'] = await shot(resultSession, 1280, 800);
  const whole = await open('http://store.example:' + WEB_PORT + '/whole');
  outputs['screenshot-2-whole-page.png'] = await shot(whole.session, 1280, 800);
  const tile = await open('http://store.example:' + WEB_PORT + '/tile');
  outputs['promo-small-440x280.png'] = await shot(tile.session, 440, 280);
  for (const [output, data] of Object.entries(outputs)) {
    writeFileSync(join('store', output), data);
    console.log('store/' + output);
    if (EXTRA !== null) {
      mkdirSync(EXTRA, { recursive: true });
      writeFileSync(join(EXTRA, output), data);
    }
  }
  if (EXTRA !== null) {
    writeFileSync(join(EXTRA, 'captured-' + name), images.whole);
    console.log(join(EXTRA, 'captured-' + name) + ' (' + readdirSync(EXTRA).length + ' files in folder)');
  }
  socket.close();
} finally {
  if (browser !== null) {
    browser.kill('SIGTERM');
    await new Promise(function (done) { browser.once('exit', done); setTimeout(done, 5000); });
  }
  web.close();
  rmSync(work, { recursive: true, force: true });
}
