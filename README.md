# Visual Kreasi Full Page Screenshot

A browser extension by [Visual Kreasi](https://visualkreasi.com/) that captures a whole web page,
from the top to the very bottom, as one PNG picture. One click, nothing else.

- No network access, no tracking, no telemetry, no account. The picture never leaves your browser.
- No access to any website until you click. Then only to the tab you clicked on, only for that capture.
- No dependencies, no build step, no remote code.
- Sticky headers, fixed headers and chat buttons are not repeated down the picture.

![The result tab after a capture](store/screenshot-1-result.png)

## How to use

1. Open the page you want to capture.
2. Click the **Visual Kreasi Full Page Screenshot** icon in the toolbar (a dark V on a mustard
   square), or press **Alt+Shift+S** (on a Mac: **⌥⇧S**).
3. Keep the tab in front. The page scrolls by itself and the icon shows the progress in percent.
4. A new tab opens next to the page with the picture. Click **Download PNG** to save it, or
   **Copy image** to paste it somewhere else.

The page is scrolled back to where it was, and everything the extension changed on it is put back.

The picture lives only in that result tab. Closing or reloading the tab discards it.

### Long pages

- Before capturing, the page is scrolled through once, half a screen at a time, so content that
  appears only once it scrolls into view (reveal animations) is in the picture, also at the edge
  between two screens. This adds about 0.8 seconds per 10,000 px.
- A capture takes about 0.6 seconds per screen: browsers allow an extension at most two captures
  per second. Measured in Brave: a 12,345 px page with a 719 px tall visible area took 11 to 13
  seconds.
- Up to 40,000 px of a page (in CSS pixels, before screen scaling) is captured. Pages that keep
  loading more content as you scroll would otherwise never end. The result tab says when a page
  was cut off.
- One PNG file is at most 32,767 px tall and at most 268 million pixels. A taller picture is saved
  as several PNG files, top to bottom, each with its own Download and Copy buttons and a
  **Download all pictures** button. Example: on a 2x screen a 20,000 px page becomes
  2560 × 32,767 and 2560 × 7,233.

### Web apps with their own scroll area

When the page itself does not scroll but a large area inside it does (mail, chat and admin apps),
that area is captured from top to bottom, without the parts around it.

## Install (before it is in the extension stores)

For Chromium-based browsers. The automated tests run on Brave 159, Google Chrome 159 and Microsoft Edge 159.

1. Download or copy this repository.
2. Open `brave://extensions` (Chrome: `chrome://extensions`, Edge: `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `src` folder.
5. Pin **Visual Kreasi Full Page Screenshot** to the toolbar (puzzle-piece icon, then the pin).

The keyboard shortcut can be changed at `brave://extensions/shortcuts` (Chrome:
`chrome://extensions/shortcuts`).

## Privacy and security

- **Two permissions only:** `activeTab` (access to the tab you clicked on, ending when that tab
  goes to another page) and `scripting` (scrolling that tab during the capture). No website
  access at all before a click, not even the address or title of your tabs. This is tested
  automatically in `test/e2e.mjs`.
- **No network.** The extension's security policy (`connect-src 'self'`) makes the browser refuse
  every outgoing connection from it. Tested with a positive control: the same request from the web
  page itself goes through. Fonts and images are inside the extension.
- **What runs on the page:** only after your click, a script that scrolls through the page once
  and then screen by screen, measures sizes
  and positions, hides fixed elements and turns sticky elements into normal ones for the length of
  the capture, then puts everything back. It does not read page text and sends nothing anywhere.
- **Where the picture is:** joined in the extension's service worker, handed to the result tab
  through the extension's own storage in this browser profile (IndexedDB), and deleted there the
  moment the result tab opens. If a result tab never opens, its picture is deleted at the next
  capture once it is older than 10 minutes, and at the next browser start.
- No tracking, no analytics, no ads, no remote code.
- Full privacy policy: [PRIVACY.md](PRIVACY.md).

## Limitations

- Browser pages (settings, the new tab page and other `chrome://` addresses), extension pages and
  the extension store cannot be captured; browsers do not allow it. The result tab explains this.
- Only the visible width is captured.
- Fixed elements (for example a header or a chat button that stays on screen) appear once, in the
  first screen of the picture, and are hidden in the rest.
- Scroll stories: an element as large as the screen that the page pins while it scrolls (for
  example with GSAP ScrollTrigger), or a sticky one as large as the screen, is part of the page.
  Every screen of that part shows it as the page does at that scroll position, so an animated
  story appears as a series of frames.
- The capture shows the page as it looks at each moment: videos, animations and carousels show
  whichever frame was on screen when that part was captured.
- Only the page itself, or the one large app area described above, is scrolled. Other areas that
  scroll on their own are captured as they look, without their hidden parts.
- If the window is resized or minimized, the page is zoomed with a pinch or trackpad gesture,
  another tab comes to the front, or the page goes to another address during a capture, the capture stops and the
  result tab says why. Nothing half-finished is saved.
- Firefox is not supported yet.

## Development

- `npm test`: unit tests of the scroll and joining calculations (`test/plan.test.js`).
- `node test/e2e.mjs "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"` (or the path
  of Google Chrome or Microsoft Edge): browser test in headless Brave, Chrome or Edge (needs
  `openssl` in `PATH`). The
  extension is loaded with the DevTools command `Extensions.loadUnpacked`, because Google Chrome
  ignores `--load-extension`. Test pages are made of 100 px stripes whose colors
  follow from their position. Every row of every downloaded PNG is checked against the expected
  color at 1x and 2x screens and at browser zoom 67, 90, 110, 125, 150 and 175 %, together with
  fixed and sticky elements, a scroll story (a pinned stage, an element fixed for a while,
  blocks shown on scrolling into view, a sticky stage), a web app scroll area, page restoring, tab switching, a minimized window, resizing,
  pinch zoom and navigation during a capture, browser and extension pages, the extension store
  host, a local file, the keyboard shortcut on an unchanged copy of the extension, copying, the
  network block, leftover cleanup, contrast, the 390 px width and the Indonesian texts.
- `node tools/make-icons.mjs <browser>`: icons from `src/images/mark.svg`.
- `node tools/make-store-images.mjs <browser>`: store images, from a real capture.
- `bash tools/package.sh`: the ZIP for the Chrome Web Store.

Design notes: [docs/design.md](docs/design.md).

## License

Source code: MIT, see [LICENSE](LICENSE). The Visual Kreasi name, logotype, mark and icons are not
covered by the MIT license, see [NOTICE.md](NOTICE.md).
