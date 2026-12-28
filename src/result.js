// Result tab: takes the finished capture from the extension's IndexedDB (deleting it there),
// shows the picture(s) and offers Download PNG and Copy image. The pictures stay only in this
// tab's memory. All page text is set with textContent.
import { MAX_CAPTURE_HEIGHT } from './plan.js';
import { takeCapture } from './store.js';

const ERROR_MESSAGES = {
  'restricted': 'errorRestricted',
  'blocked': 'errorBlocked',
  'switched': 'errorSwitched',
  'hidden': 'errorHidden',
  'resized': 'errorResized',
  'pinch-zoom': 'errorPinchZoom',
  'navigated': 'errorNavigated',
  'busy': 'errorBusy',
  'failed': 'errorFailed',
  'not-prepared': 'errorFailed',
};

const numbers = new Intl.NumberFormat(chrome.i18n.getUILanguage());
const objectUrls = [];

document.documentElement.lang = chrome.i18n.getUILanguage();
document.documentElement.dir = chrome.i18n.getMessage('@@bidi_dir');
document.title = chrome.i18n.getMessage('extTitle');
for (const element of document.querySelectorAll('[data-i18n]')) {
  element.textContent = chrome.i18n.getMessage(element.dataset.i18n);
}

function showMessage(text, isError) {
  const message = document.getElementById('message');
  message.textContent = text;
  message.classList.toggle('error', isError);
  message.hidden = false;
}

async function copyImage(blob) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showMessage(chrome.i18n.getMessage('resultCopied'), false);
  } catch (error) {
    showMessage(chrome.i18n.getMessage('resultCopyFailed'), true);
  }
}

function downloadLink(url, name, label, primary) {
  const link = document.createElement('a');
  link.className = primary ? 'button primary' : 'button';
  link.href = url;
  link.download = name;
  link.textContent = label;
  return link;
}

function copyButton(blob) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = chrome.i18n.getMessage('resultCopy');
  button.addEventListener('click', function () { copyImage(blob); });
  return button;
}

function showReady(record) {
  const count = record.files.length;
  document.getElementById('source-title').textContent = record.title;
  document.getElementById('source-title').hidden = record.title === '';
  document.getElementById('source-url').textContent = record.url;
  document.getElementById('size').textContent = chrome.i18n.getMessage('resultSize', [numbers.format(record.width), numbers.format(record.height)]);
  if (count > 1) {
    const parts = document.getElementById('note-parts');
    parts.textContent = chrome.i18n.getMessage('resultParts', [numbers.format(count)]);
    parts.hidden = false;
  }
  if (record.truncated === true) {
    const truncated = document.getElementById('note-truncated');
    truncated.textContent = chrome.i18n.getMessage('resultTruncated', [numbers.format(MAX_CAPTURE_HEIGHT)]);
    truncated.hidden = false;
  }
  const actions = document.getElementById('actions');
  const pictures = document.getElementById('pictures');
  const links = [];
  for (let i = 0; i < count; i++) {
    const file = record.files[i];
    const url = URL.createObjectURL(file.blob);
    objectUrls.push(url);
    const figure = document.createElement('figure');
    if (count > 1) {
      const caption = document.createElement('figcaption');
      const label = document.createElement('span');
      label.textContent = chrome.i18n.getMessage('resultPart', [numbers.format(i + 1), numbers.format(count)]);
      const link = downloadLink(url, file.name, chrome.i18n.getMessage('resultDownload'), false);
      links.push(link);
      caption.append(label, link, copyButton(file.blob));
      figure.append(caption);
    } else {
      actions.append(downloadLink(url, file.name, chrome.i18n.getMessage('resultDownload'), true), copyButton(file.blob));
    }
    const image = document.createElement('img');
    image.src = url;
    image.alt = '';
    image.width = Math.max(1, Math.round(file.width / record.scale));
    image.height = Math.max(1, Math.round(file.height / record.scale));
    image.dataset.file = file.name;
    figure.append(image);
    pictures.append(figure);
  }
  if (count > 1) {
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'primary';
    all.textContent = chrome.i18n.getMessage('resultDownloadAll');
    all.addEventListener('click', async function () {
      for (const link of links) {
        link.click();
        await new Promise(function (done) { setTimeout(done, 400); });
      }
    });
    actions.append(all);
  }
  document.getElementById('section-ready').hidden = false;
}

function showError(record) {
  const key = Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, record.error) ? ERROR_MESSAGES[record.error] : 'errorFailed';
  document.getElementById('error-text').textContent = chrome.i18n.getMessage(key);
  if (typeof record.detail === 'string' && record.detail !== '') {
    const detail = document.getElementById('error-detail');
    detail.textContent = chrome.i18n.getMessage('resultDetail', [record.detail]);
    detail.hidden = false;
  }
  document.getElementById('section-error').hidden = false;
}

window.addEventListener('pagehide', function () {
  for (const url of objectUrls) {
    URL.revokeObjectURL(url);
  }
});

const id = decodeURIComponent(location.hash.slice(1));
let record = null;
if (/^[0-9a-f-]{36}$/.test(id)) {
  try {
    record = await takeCapture(id);
  } catch (error) {
    record = null;
  }
}
let state = 'gone';
if (record === null) {
  document.getElementById('section-gone').hidden = false;
} else if (typeof record.error === 'string') {
  showError(record);
  state = 'error';
} else if (Array.isArray(record.files) && record.files.length > 0) {
  showReady(record);
  state = 'ready';
} else {
  showError({ error: 'failed' });
  state = 'error';
}
document.body.dataset.state = state;
