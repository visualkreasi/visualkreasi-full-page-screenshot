# Visual Kreasi Full Page Screenshot design

## Goal

Anyone captures a whole web page as one picture with one click, with an extension they can trust:
no network, no tracking, no access to websites before the click, no dependencies, little work for
the browser. Published by Visual Kreasi for many people worldwide.

## Not goals

Editing or annotating the picture, PDF output, capturing only a selected area, uploading or
sharing, Firefox (this version).

## Approaches considered

1. **Scroll and join (chosen).** Permissions `activeTab` and `scripting` only. The page is scrolled
   one screen at a time, the visible part is captured with `tabs.captureVisibleTab` after every
   scroll, and the captures are joined on an `OffscreenCanvas` in the service worker. The
   extension has no website access before a click (tested).
2. **Chrome DevTools Protocol** (`debugger` permission, `Page.captureScreenshot` with
   `captureBeyondViewport`). One capture without joining, but the `debugger` permission lets an
   extension attach to and control any tab, far more than `activeTab`. Rejected: it contradicts
   the reason for building this extension.
3. **Redrawing the page from its DOM** (HTML to canvas libraries). Needs a dependency and is an
   imitation of the page, not a capture of what the browser shows. Rejected.

## Decisions

- **Start:** a click on the toolbar icon or the keyboard shortcut (`_execute_action`, suggested
  Alt+Shift+S). Both grant `activeTab` for the current tab. No popup: one click is the whole
  interaction. One capture at a time in the whole browser, because the capture quota is shared.
- **Quota:** Chromium refuses more than `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` (2) captures per
  second; a second capture right after the first fails (measured in Brave 159). Captures are at
  least 1000 / 2 + 50 ms apart, and at least 150 ms after each scroll.
- **Overlap:** consecutive scroll positions overlap by 16 CSS pixels. Without overlap, rounding to
  device pixels left a one-row gap at 67 % browser zoom (measured; `test/e2e.mjs` fails with
  overlap 0). The joining code (`layoutTiles` in `src/plan.js`) takes every row from the first
  tile that shows it and refuses to save a picture with a gap.
- **Fixed and sticky elements:** sticky elements are made `position: static` for the length of the
  capture (same place in the page, no repeating). Fixed elements are shown in the first screen and
  made invisible (`opacity: 0`, `transition: none`) from the second screen on. Pages are scanned
  again after every scroll, because some pages make a header fixed only once scrolled. A fixed
  element whose ancestor gives it a containing block (transform, filter, perspective, contain,
  will-change, container-type) scrolls with the page and is left visible. Open shadow roots are
  scanned too.
- **Scroll stories:** an element at least as large as the viewport that is sticky, or that becomes
  fixed only while the page scrolls (pinned by a script such as GSAP ScrollTrigger), is the
  content of that part of the page: it is left as it is, and every screen shows it as the page
  does at that scroll position. A viewport-sized element that is already fixed when the capture
  starts (a popup backdrop such as one measured on kompas.com, a background) is hidden from the
  second screen on like any fixed element. An element that stops being fixed (the end of a pin)
  is shown again. Measured on visualkreasi.com: before this rule, the pinned brand statement
  stage was hidden and left a black area about two screens tall.
- **Scrolling through first:** before the capture the page is scrolled from the top to the bottom
  (at most 40,000 CSS pixels) half a screen at a time, two animation frames per position. Content
  that a page shows only once it scrolls into view (framer-motion `whileInView`, an
  IntersectionObserver with a threshold and a negative bottom margin) is then already shown when
  it sits at the bottom edge of a captured screen. Measured on visualkreasi.com: without it,
  headings at the edge between two screens were cut in half. Cost measured in Brave 159: about
  0.8 seconds per 10,000 px (12,345 px page 10.2 → 11.3 s, 40,000 px 33.3 → 36.5 s). The height
  to capture is measured again afterwards.
- **Restoring:** only inline style properties are changed, and every changed property is put
  back. When the page did not change that element's inline style meanwhile, the `style`
  attribute is restored to exactly its old text, or removed when there was none. Chromium writes
  CSSOM changes to the attribute lazily: without reading the attribute first, a later read writes
  `style=""` back after `removeAttribute` (measured in Brave 159).
- **Page-wide rules** (no scrollbar, no smooth scrolling, no scroll snapping) are added with
  `scripting.insertCSS` with origin `USER`, so the page's own `!important` rules cannot override
  them and the page's Content Security Policy does not apply. They are removed with
  `scripting.removeCSS` with the same text.
- **App layouts:** when the document does not scroll, the largest element that scrolls on its own,
  fully inside the viewport and covering at least a quarter of it, is scrolled and captured
  instead, cropped to its content box.
- **Interruptions:** before and after every capture the tab must still be the active tab of its
  window and the page must be visible (`document.visibilityState`); viewport, page scale and area
  size must not change; the page must not navigate. A hidden page is not painted again, so a
  capture returns an old frame: measured in Brave 159, minimizing the window during a capture gave
  a picture marked ready with 5,553 wrong rows of 12,000. A hidden page while the tab is still
  active is reported as "hidden"; when another tab came to the front, as "switched". Any
  change stops the capture, restores the page and opens the result tab with the reason. No
  partial picture is saved.
- **Limits:** at most 40,000 CSS pixels of a page (pages that load content endlessly). One PNG is at
  most 32,767 px tall and 16384² pixels in area: the largest canvas a Chromium service worker can
  encode is 16384 × 16384 (16384 × 16385 fails, measured in Brave 159). Taller pictures are split.
- **Memory:** captures are kept as compressed PNG blobs, not as bitmaps. Each output part is drawn
  on its own canvas and encoded before the next one, so only one large canvas exists at a time.
- **Decoding captures:** `captureVisibleTab` returns a `data:` URL. `fetch()` cannot read it
  because the security policy allows connections to the extension only (measured), so the base64
  is decoded directly.
- **Handing over the picture:** the service worker stores the result in the extension's IndexedDB;
  the result tab takes it and deletes it in one transaction. Leftovers (a result tab that never
  opened) are deleted at the next capture once older than 10 minutes, and at browser start. The
  result tab keeps the picture in memory only, so a reload shows "not available".
- **Opening the result tab:** the browser refuses `tabs.create` while the user holds the mouse on
  the tab strip ("Tabs cannot be edited right now (user may be dragging a tab)", seen in the
  service worker console of Brave 159 when another tab was clicked during a capture: no result
  tab opened). The extension tries again every 200 ms for up to one minute.
- **Download and copy** without the `downloads` and `clipboardWrite` permissions: an `<a download>`
  link to a blob URL, and `navigator.clipboard.write` with a `ClipboardItem` inside the click.
- **Error messages** are chosen from the tab's address at the time of the click: browser and
  extension pages ("can't be captured"), web pages and files whose injection failed ("could not
  be captured; if it was still loading, wait"; also the extension store host). A click gives
  access to a `file://` page even when "Allow access to file URLs" is off (measured), so no
  advice about that setting is shown.
- The browser test (`test/e2e.mjs`) runs in headless Brave 159, Google Chrome 159 and Microsoft
  Edge 159. Picture widths are measured from the page, because the window frame differs per
  browser (Edge: 1272 px of page in a 1280 px window). It loads the
  extension with `Extensions.loadUnpacked` over `--remote-debugging-pipe`, because Google Chrome
  ignores `--load-extension` (its log says so, measured with Chrome 159).
- Extension pages have CSP `connect-src 'self'`: no outgoing connections (tested with a positive
  control). Text through `chrome.i18n` (`_locales`, English default, Indonesian); right-to-left
  languages get `dir` set. No dependencies, no build step.

## Visual design

- The result tab follows the Visual Kreasi website and Visual Kreasi Env Marker: the same tokens
  in `src/theme.css` (identical file), Montserrat 600/900 for headings, IBM Plex Sans 400/600 for
  text, bundled as WOFF2 because the CSP blocks network loads.
- Secondary text uses `#5c544c` (4.5:1 or more on oldlace); `test/e2e.mjs` measures the contrast of
  every visible text and fails below 4.5:1 (proven with `#8a8178`).
- Icon: the Visual Kreasi mark with the colors swapped (kokushoku V on mustard), so it can be told
  apart from Visual Kreasi Env Marker in the toolbar.
