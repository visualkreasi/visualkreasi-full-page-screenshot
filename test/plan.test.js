// Unit tests for src/plan.js. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PART_AREA, MAX_PART_SIDE, MAX_CAPTURE_HEIGHT, OVERLAP, planPositions, layoutTiles, splitParts, fileName } from '../src/plan.js';

test('limits match the measured canvas limit', function () {
  assert.equal(MAX_PART_AREA, 268435456);
  assert.equal(MAX_PART_SIDE, 32767);
  assert.equal(MAX_CAPTURE_HEIGHT, 40000);
  assert.equal(OVERLAP, 16);
});

test('planPositions: page shorter than or equal to the view is one tile', function () {
  assert.deepEqual(planPositions(500, 800, 40000), { captureHeight: 800, truncated: false, positions: [0] });
  assert.deepEqual(planPositions(800, 800, 40000), { captureHeight: 800, truncated: false, positions: [0] });
});

test('planPositions: steps of one view minus the overlap, then the last one aligned to the bottom', function () {
  assert.deepEqual(planPositions(1584, 800, 40000).positions, [0, 784]);
  assert.deepEqual(planPositions(1600, 800, 40000).positions, [0, 784, 800]);
  assert.deepEqual(planPositions(2000, 719, 40000).positions, [0, 703, 1281]);
  // Tiny views move by a full view.
  assert.deepEqual(planPositions(100, 30, 40000).positions, [0, 30, 60, 70]);
});

test('planPositions: positions cover the page without gaps', function () {
  for (const [total, view] of [[1, 1], [999, 1000], [1001, 1000], [12345, 719], [40000, 800], [39999, 801], [7, 3]]) {
    const plan = planPositions(total, view, 40000);
    let covered = 0;
    for (const y of plan.positions) {
      assert.ok(y <= covered, 'gap before ' + y + ' for ' + total + '/' + view);
      assert.ok(y >= 0);
      covered = Math.max(covered, y + view);
    }
    assert.equal(covered, plan.captureHeight);
    assert.equal(plan.positions[plan.positions.length - 1], plan.captureHeight - view);
  }
});

test('planPositions: long pages stop at the limit and say so', function () {
  const plan = planPositions(45000, 800, 40000);
  assert.equal(plan.captureHeight, 40000);
  assert.equal(plan.truncated, true);
  assert.equal(plan.positions[plan.positions.length - 1], 39200);
  assert.equal(plan.positions[1], 784);
  assert.equal(planPositions(40000, 800, 40000).truncated, false);
  // A view taller than the limit still captures one full view.
  assert.deepEqual(planPositions(500000, 50000, 40000), { captureHeight: 50000, truncated: true, positions: [0] });
});

test('planPositions: rejects bad input', function () {
  for (const args of [[0, 800, 1], [800, 0, 1], [800, 800, 0], [1.5, 800, 1], [800, NaN, 1], ['800', 800, 1]]) {
    assert.throws(function () { planPositions.apply(null, args); }, RangeError);
  }
});

test('layoutTiles: each row comes from the first tile that shows it', function () {
  const layout = layoutTiles([0, 800, 801], 2, 1600, 1601);
  assert.equal(layout.height, 3202);
  assert.deepEqual(layout.tiles, [
    { top: 0, from: 0, to: 1600 },
    { top: 1600, from: 1600, to: 3200 },
    { top: 1602, from: 3200, to: 3202 },
  ]);
});

test('layoutTiles: rows are contiguous from 0 to height for many sizes and scales', function () {
  // Scales of browser zoom 25 % to 500 % on 1x and 2x screens. The browser may also report a
  // scroll position up to one device pixel away from the requested one.
  for (const scale of [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]) {
    for (const [total, view] of [[12345, 719], [801, 800], [5000, 333], [40000, 1000], [9999, 37]]) {
      const plan = planPositions(total, view, 40000);
      const tileHeight = Math.round(view * scale);
      for (const shift of [0, -1, 1]) {
      const reached = plan.positions.map(function (y, i) { return i === 0 ? 0 : Math.max(0, y + shift / scale); });
      const layout = layoutTiles(reached, scale, tileHeight, plan.captureHeight);
      let next = 0;
      for (const tile of layout.tiles) {
        assert.equal(tile.from, next);
        assert.ok(tile.to >= tile.from);
        assert.ok(tile.from >= tile.top && tile.to <= tile.top + tileHeight);
        next = tile.to;
      }
      assert.equal(next, layout.height);
      assert.ok(Math.abs(layout.height - plan.captureHeight * scale) <= 2, 'height ' + layout.height + ' scale ' + scale);
      }
    }
  }
});

test('layoutTiles: a page that scrolled less than asked still covers, a jump is a gap', function () {
  assert.equal(layoutTiles([0, 500], 1, 800, 1600).height, 1300);
  assert.throws(function () { layoutTiles([0, 801], 1, 800, 1601); }, /gap in the page between picture rows 800 and 801/);
  assert.throws(function () { layoutTiles([0, 800, 400], 1, 800, 1600); }, /ascending/);
  assert.throws(function () { layoutTiles([800, 1600], 1, 800, 2400); }, /gap in the page between picture rows 0 and 800/);
  assert.throws(function () { layoutTiles([], 1, 800, 1600); }, RangeError);
  assert.throws(function () { layoutTiles([0], 0, 800, 1600); }, RangeError);
  assert.throws(function () { layoutTiles([0], 1, 0, 1600); }, RangeError);
});

test('splitParts: one part when it fits, area and side limits otherwise', function () {
  assert.deepEqual(splitParts(2560, 20000), [{ top: 0, height: 20000 }]);
  assert.deepEqual(splitParts(2560, 80000), [{ top: 0, height: 32767 }, { top: 32767, height: 32767 }, { top: 65534, height: 14466 }]);
  const wide = splitParts(10240, 30000);
  assert.equal(wide[0].height, 26214);
  assert.ok(10240 * wide[0].height <= MAX_PART_AREA);
  assert.equal(wide.reduce(function (sum, part) { return sum + part.height; }, 0), 30000);
  assert.throws(function () { splitParts(0, 10); }, RangeError);
  assert.throws(function () { splitParts(32768, 10); }, RangeError);
  assert.throws(function () { splitParts(10, 0); }, RangeError);
});

test('fileName: host, local date and time, part suffix', function () {
  const date = new Date(2026, 11, 28, 9, 5, 7);
  assert.equal(fileName('www.Example.com', date, 0, 1), 'www.example.com_2026-12-28_09-05-07.png');
  assert.equal(fileName('example.com', date, 1, 3), 'example.com_2026-12-28_09-05-07_2-of-3.png');
  assert.equal(fileName('', date, 0, 1), 'page_2026-12-28_09-05-07.png');
  assert.equal(fileName('xn--bcher-kva.example', date, 0, 1), 'xn--bcher-kva.example_2026-12-28_09-05-07.png');
  assert.equal(fileName('a/b\\c:d*e?"<>|', date, 0, 1), 'a-b-c-d-e_2026-12-28_09-05-07.png');
  assert.equal(fileName('..', date, 0, 1), 'page_2026-12-28_09-05-07.png');
  assert.throws(function () { fileName('x', new Date(NaN), 0, 1); }, RangeError);
  assert.throws(function () { fileName('x', date, 1, 1); }, RangeError);
});
