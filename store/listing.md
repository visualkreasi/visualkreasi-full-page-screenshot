# Chrome Web Store listing

Text to paste into the Chrome Web Store developer dashboard. Publish from the Visual Kreasi
developer account, so the store shows Visual Kreasi as the publisher.

## Before submitting

1. The publisher display name `Visual Kreasi` and the verified contact email are set once per
   developer account, under Account. Check both before submitting.
2. The privacy policy URL below points to the `main` branch. Put the release on `main` first and
   check that the URL opens (HTTP 200) before submitting.

## Package

`bash tools/package.sh` builds `dist/visualkreasi-full-page-screenshot-<version>.zip`. Upload that file.

## Store listing

- **Name:** taken from the package (`Visual Kreasi Full Page Screenshot: private, no tracking`).
- **Summary:** taken from the package (the manifest description).
- **Category:** the closest one in the dashboard list (a tools or productivity category)
- **Language:** English (the package also contains Indonesian)
- **Icon:** `src/icons/default-128.png`
- **Screenshots (1280×800):** `store/screenshot-1-result.png`, `store/screenshot-2-whole-page.png`
- **Small promo tile (440×280):** `store/promo-small-440x280.png`
- **Homepage URL:** https://github.com/visualkreasi/visualkreasi-full-page-screenshot
- **Support URL:** https://github.com/visualkreasi/visualkreasi-full-page-screenshot/issues

### Description

```
Capture a whole web page, from the top to the very bottom, as one PNG picture. One click.

HOW IT WORKS
1. Open the page you want to capture.
2. Click the Visual Kreasi Full Page Screenshot icon, or press Alt+Shift+S.
3. Keep the tab in front while the page scrolls by itself.
A new tab opens with the picture. Download it as PNG or copy it to paste anywhere. The page is scrolled back to where it was.

CLEAN PICTURES
Sticky headers, fixed headers and chat buttons are not repeated down the picture. Content that appears as you scroll, such as animated headings, is in the picture. Web apps with their own scroll area (mail, chat, admin pages) are captured from top to bottom. Very tall pages are saved as several PNG files, top to bottom.

PRIVATE BY DESIGN
- No access to any website until you click, then only to that one tab.
- No network access at all: the extension's security policy blocks every outgoing connection.
- No tracking, no telemetry, no analytics, no ads, no account, no remote code.
- The picture is made in your browser and exists only in its tab until you download or copy it.
- No dependencies. Free and open source, so anyone can check.

Made by Visual Kreasi (https://visualkreasi.com/). Free and open source (MIT): https://github.com/visualkreasi/visualkreasi-full-page-screenshot
```

## Privacy practices

- **Single purpose:**
  `Captures the whole web page of the current tab as a PNG picture when the user clicks the toolbar icon or presses the keyboard shortcut.`
- **Permission justifications:**
  - `activeTab`: `Gives access to the tab the user clicked on, only after the click, to capture its visible part with tabs.captureVisibleTab while the page is scrolled.`
  - `scripting`: `Runs a script in that tab during the capture that scrolls the page, hides fixed elements so they are not repeated, and restores the page afterwards.`
- **Remote code:** No, I am not using remote code.
- **Data usage:** collects none of the listed data types. Check the three certifications (no
  selling or transfer to third parties, no use unrelated to the single purpose, no use for
  creditworthiness or lending).
- **Privacy policy URL:** https://github.com/visualkreasi/visualkreasi-full-page-screenshot/blob/main/PRIVACY.md
