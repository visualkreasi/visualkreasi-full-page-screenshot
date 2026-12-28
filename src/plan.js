// Pure calculations for a full page capture: where to scroll, which rows of each captured
// tile go into the picture, how the picture is split into PNG files, and the file names.
// No browser API is used here, so test/plan.test.js runs these in Node.

// Largest canvas area a Chromium service worker can encode: 16384 x 16384 pixels.
// Measured in Brave 159: an OffscreenCanvas of 16384 x 16384 encodes, 16384 x 16385 fails.
export const MAX_PART_AREA = 16384 * 16384;
// Tallest or widest PNG file written. Larger pictures are split into several files, because
// many image programs refuse a side longer than 32767 pixels.
export const MAX_PART_SIDE = 32767;
// Longest stretch of a page captured, in CSS pixels. Pages that keep loading more content
// while scrolling would otherwise never end.
export const MAX_CAPTURE_HEIGHT = 40000;

// Consecutive tiles overlap by this many CSS pixels. Tile positions and heights are rounded to
// whole device pixels, and the browser rounds the scroll position too. Without overlap these
// roundings can leave one-row gaps at fractional scales: measured in Brave 159 at 67 % zoom
// (test/e2e.mjs fails with OVERLAP = 0). Two roundings of up to half a device pixel each plus
// one pixel of scroll snapping need an overlap of 2.5 / scale CSS pixels: 16 covers every
// scale from 0.25 (25 % zoom) up.
export const OVERLAP = 16;

// Returns the scroll positions (CSS pixels, top of the visible area) that together cover the
// page from 0 to captureHeight. Every position except the last moves by one visible height
// minus OVERLAP; the last one is placed so that its bottom is the bottom of the captured
// stretch. Views of 2 * OVERLAP pixels or less move by a full view.
export function planPositions(totalHeight, viewHeight, maxHeight) {
  if (!Number.isInteger(totalHeight) || totalHeight < 1) {
    throw new RangeError('totalHeight must be a positive integer');
  }
  if (!Number.isInteger(viewHeight) || viewHeight < 1) {
    throw new RangeError('viewHeight must be a positive integer');
  }
  if (!Number.isInteger(maxHeight) || maxHeight < 1) {
    throw new RangeError('maxHeight must be a positive integer');
  }
  const pageHeight = Math.max(totalHeight, viewHeight);
  const captureHeight = Math.min(pageHeight, Math.max(maxHeight, viewHeight));
  const positions = [];
  const last = captureHeight - viewHeight;
  const step = viewHeight > 2 * OVERLAP ? viewHeight - OVERLAP : viewHeight;
  for (let y = 0; y < last; y += step) {
    positions.push(y);
  }
  positions.push(last);
  return {
    captureHeight: captureHeight,
    truncated: pageHeight > captureHeight,
    positions: positions,
  };
}

// Given the real scroll positions reached (CSS pixels, ascending), the device pixels per CSS
// pixel, the height of one tile in device pixels and the captured stretch in CSS pixels,
// returns the picture height and, for every tile, the picture rows it provides.
// A row is always taken from the earliest tile that shows it, so things visible only in the
// first tile (for example a fixed header) are not painted over by later tiles.
// Throws when the tiles leave a gap.
export function layoutTiles(positions, scale, tileHeight, captureHeight) {
  if (!Array.isArray(positions) || positions.length === 0) {
    throw new RangeError('positions must be a non-empty array');
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError('scale must be a positive number');
  }
  if (!Number.isInteger(tileHeight) || tileHeight < 1) {
    throw new RangeError('tileHeight must be a positive integer');
  }
  if (!Number.isFinite(captureHeight) || captureHeight <= 0) {
    throw new RangeError('captureHeight must be a positive number');
  }
  const tiles = [];
  let covered = 0;
  for (let i = 0; i < positions.length; i++) {
    const y = positions[i];
    if (!Number.isFinite(y) || y < 0) {
      throw new RangeError('position ' + i + ' is not a non-negative number');
    }
    if (i > 0 && y < positions[i - 1]) {
      throw new RangeError('positions must be ascending');
    }
    const top = Math.round(y * scale);
    if (top > covered) {
      throw new RangeError('gap in the page between picture rows ' + covered + ' and ' + top);
    }
    const end = top + tileHeight;
    tiles.push({ top: top, from: covered, to: Math.max(covered, end) });
    covered = Math.max(covered, end);
  }
  const height = Math.min(Math.round(captureHeight * scale), covered);
  for (const tile of tiles) {
    tile.to = Math.min(tile.to, height);
    tile.from = Math.min(tile.from, tile.to);
  }
  return { height: height, tiles: tiles };
}

// Splits a picture of width x height pixels into consecutive parts that each fit the canvas
// and file limits. Returns [{top, height}].
export function splitParts(width, height) {
  if (!Number.isInteger(width) || width < 1 || width > MAX_PART_SIDE) {
    throw new RangeError('width must be an integer from 1 to ' + MAX_PART_SIDE);
  }
  if (!Number.isInteger(height) || height < 1) {
    throw new RangeError('height must be a positive integer');
  }
  const partHeight = Math.min(MAX_PART_SIDE, Math.floor(MAX_PART_AREA / width));
  const parts = [];
  for (let top = 0; top < height; top += partHeight) {
    parts.push({ top: top, height: Math.min(partHeight, height - top) });
  }
  return parts;
}

// File name for a part: <host>_<YYYY-MM-DD>_<HH-MM-SS>[_<n>-of-<count>].png in local time.
// The host keeps only a-z, 0-9, dot and hyphen; anything else becomes a hyphen.
export function fileName(host, date, index, count) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError('date must be a valid Date');
  }
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError('index must be an integer from 0 to count - 1');
  }
  const cleaned = String(host).toLowerCase().replace(/[^a-z0-9.-]/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 100);
  const name = cleaned === '' ? 'page' : cleaned;
  const two = function (n) { return String(n).padStart(2, '0'); };
  const stamp = date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate())
    + '_' + two(date.getHours()) + '-' + two(date.getMinutes()) + '-' + two(date.getSeconds());
  const suffix = count === 1 ? '' : '_' + (index + 1) + '-of-' + count;
  return name + '_' + stamp + suffix + '.png';
}
