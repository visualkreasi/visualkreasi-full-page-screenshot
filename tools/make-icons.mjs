// Writes the default extension icon PNGs (16, 32, 48, 128 px) from src/images/mark.svg, the
// Visual Kreasi mark, rendered by a headless Chromium-based browser with a transparent
// background. No dependencies.
// Run from the repository root:
//   node tools/make-icons.mjs "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSER = process.argv[2];
if (!BROWSER) {
  console.error('usage: node tools/make-icons.mjs <browser-path>');
  process.exit(2);
}
const SIZES = [16, 32, 48, 128];
const CDP_PORT = 9475;
const work = mkdtempSync(join(tmpdir(), 'vk-full-page-screenshot-icons-'));
const svg = readFileSync('src/images/mark.svg', 'utf8');
const sleep = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };
let browser = null;

try {
  browser = spawn(BROWSER, [
    '--headless=new', '--user-data-dir=' + join(work, 'profile'), '--remote-debugging-port=' + CDP_PORT,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank',
  ], { stdio: 'ignore' });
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
  const targetId = (await send('Target.createTarget', { url: 'about:blank' })).result.targetId;
  const session = (await send('Target.attachToTarget', { targetId: targetId, flatten: true })).result.sessionId;
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, session);
  mkdirSync('src/icons', { recursive: true });
  for (const size of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false }, session);
    const html = '<!doctype html><html><body style="margin:0;background:transparent">'
      + '<img id="mark" width="' + size + '" height="' + size + '" style="display:block" src="data:image/svg+xml;base64,'
      + Buffer.from(svg).toString('base64') + '"></body></html>';
    await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') }, session);
    let ready = false;
    for (let i = 0; i < 80 && ready === false; i++) {
      const reply = await send('Runtime.evaluate', { expression: "document.readyState === 'complete' && document.getElementById('mark') !== null && document.getElementById('mark').complete && document.getElementById('mark').naturalWidth > 0", returnByValue: true }, session);
      ready = reply.result.result.value === true;
      if (ready === false) {
        await sleep(100);
      }
    }
    if (ready === false) {
      throw new Error('mark did not load at size ' + size);
    }
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } }, session);
    const file = 'src/icons/default-' + size + '.png';
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    console.log(file);
  }
  socket.close();
} finally {
  if (browser !== null) {
    browser.kill('SIGTERM');
    await new Promise(function (done) { browser.once('exit', done); setTimeout(done, 5000); });
  }
  rmSync(work, { recursive: true, force: true });
}
