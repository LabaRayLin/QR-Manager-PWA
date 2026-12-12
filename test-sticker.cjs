'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const layoutPath = path.join(__dirname, 'sticker-layout.js');
const L = require(layoutPath);

function approx(actual, expected, eps = 1e-6, label = '') {
  assert(
    Math.abs(actual - expected) <= eps,
    `${label} expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`
  );
}

// 1. Verify browser-style VM loading exposes StickerLayout globally
{
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(layoutPath, 'utf8'), sandbox, { filename: 'sticker-layout.js' });
  assert.equal(typeof sandbox.StickerLayout, 'object');
  assert.equal(sandbox.StickerLayout.SLOT_COUNT, 12);
  assert.deepEqual({ ...sandbox.StickerLayout.getSlotRect(12) }, L.getSlotRect(12));
}

// 2. Verify 12-slot A4 (210 x 297mm, 2x6) coordinates
{
  const s1 = L.getSlotRect(1);
  assert.equal(s1.x, 0);
  assert.equal(s1.y, 0);
  assert.equal(s1.width, 105);
  assert.equal(s1.height, 49.5);

  const s2 = L.getSlotRect(2);
  assert.equal(s2.x, 105);
  assert.equal(s2.y, 0);

  const s3 = L.getSlotRect(3);
  assert.equal(s3.x, 0);
  assert.equal(s3.y, 49.5);

  const s12 = L.getSlotRect(12);
  assert.equal(s12.x, 105);
  assert.equal(s12.y, 247.5);
  assert.equal(s12.width, 105);
  assert.equal(s12.height, 49.5);

  // Full grid coverage without overlaps
  const seen = new Set();
  for (let s = 1; s <= 12; s++) {
    const r = L.getSlotRect(s);
    assert(r.x >= 0 && r.x + r.width <= L.PAGE_WIDTH_MM);
    assert(r.y >= 0 && r.y + r.height <= L.PAGE_HEIGHT_MM);
    seen.add(`${r.x},${r.y}`);
  }
  assert.equal(seen.size, 12);

  assert.throws(() => L.getSlotRect(0), RangeError);
  assert.throws(() => L.getSlotRect(13), RangeError);
  assert.throws(() => L.getSlotRect(1.5), RangeError);
}

// 3. Verify QR slot assignment order, extra slots left blank, and shortage warnings
{
  const sampleItems = [
    { id: '001', name: '範例貼圖 A' },
    { id: '002', name: '範例貼圖 B' },
    { id: '003', name: '範例貼圖 C' }
  ];

  // Unsorted selection [5, 1, 2] maps in check order to slots 1, 2, 5
  const exact = L.assignItemsToSlots([5, 1, 2], sampleItems);
  assert.equal(exact.ok, true);
  assert.equal(exact.overflowCount, 0);
  assert.equal(exact.warning, '');
  assert.deepEqual(
    exact.assignments.map(a => [a.slot, a.item.id]),
    [[1, '001'], [2, '002'], [5, '003']]
  );
  assert.deepEqual(exact.unusedSlots, []);

  // Extra slots remain blank
  const extra = L.assignItemsToSlots([2, 6, 9, 10], sampleItems.slice(0, 2));
  assert.equal(extra.ok, true);
  assert.deepEqual(extra.assignments.map(a => [a.slot, a.item.id]), [[2, '001'], [6, '002']]);
  assert.deepEqual(extra.unusedSlots, [9, 10]);

  // Fewer slots than items -> ok=false + explicit warning + unassigned items reported
  const shortage = L.assignItemsToSlots([1, 5], sampleItems);
  assert.equal(shortage.ok, false);
  assert.equal(shortage.overflowCount, 1);
  assert.deepEqual(shortage.unassignedItems.map(x => x.id), ['003']);
  assert(shortage.warning.includes('不足 1 格'));

  // Zero slots selected with items -> ok=false + warning
  const noneSelected = L.assignItemsToSlots([], sampleItems.slice(0, 2));
  assert.equal(noneSelected.ok, false);
  assert.equal(noneSelected.overflowCount, 2);
  assert(noneSelected.warning.length > 0);

  // Respects occupied slots (e.g. occupied by shipping labels on same A4 sheet)
  const mixed = L.assignItemsToSlots([1, 2, 3, 4], sampleItems.slice(0, 2), [1, 3, 5]);
  assert.equal(mixed.ok, true);
  assert.deepEqual(mixed.assignments.map(a => [a.slot, a.item.id]), [[2, '001'], [4, '002']]);
}

// 4. Verify rotation, proportional scaling, and centering (fitMediaToBox)
{
  // Portrait shipping label (105x148) into 1-slot (105x49.5): should rotate 90°
  const fit1 = L.fitMediaToBox(105, 148, 105, 49.5);
  assert.equal(fit1.rotate, true);
  assert.equal(fit1.angle, 90);
  approx(fit1.scaleUnrotated, 49.5 / 148, 1e-6, 'scaleUnrotated');
  approx(fit1.scaleRotated, 49.5 / 105, 1e-6, 'scaleRotated');
  approx(fit1.scale, 49.5 / 105, 1e-6, 'chosen scale ~47.1%');
  approx(fit1.drawHeight, 49.5, 1e-6, 'drawHeight');
  approx(fit1.drawWidth, 148 * (49.5 / 105), 1e-6, 'drawWidth');
  approx(fit1.offsetX * 2 + fit1.drawWidth, 105, 1e-6, 'centered X');
  approx(fit1.offsetY, 0, 1e-6, 'centered Y');
  approx(fit1.drawWidth / fit1.drawHeight, 148 / 105, 1e-6, 'proportional aspect');

  // Landscape source (148x105) into 1-slot (105x49.5): should NOT rotate
  const fitLandscape = L.fitMediaToBox(148, 105, 105, 49.5);
  assert.equal(fitLandscape.rotate, false);
  assert.equal(fitLandscape.angle, 0);
  approx(fitLandscape.drawHeight, 49.5, 1e-6, 'landscape drawHeight');
  approx(fitLandscape.offsetX * 2 + fitLandscape.drawWidth, 105, 1e-6, 'landscape centered X');

  // Portrait shipping label (105x148) into 3-slot vertical (105x148.5): should NOT rotate
  const fit3 = L.fitMediaToBox(105, 148, 105, 148.5);
  assert.equal(fit3.rotate, false);
  assert.equal(fit3.angle, 0);
  approx(fit3.scale, 1, 1e-6, '3-slot scale');
  approx(fit3.drawWidth, 105, 1e-6, '3-slot drawWidth');
  approx(fit3.drawHeight, 148, 1e-6, '3-slot drawHeight');
  approx(fit3.offsetX, 0, 1e-6, '3-slot offsetX');
  approx(fit3.offsetY, 0.25, 1e-6, '3-slot offsetY');

  // With paddingMm = 1.5, stays inside margins and remains centered
  const fitPad = L.fitMediaToBox(297.12, 419.04, 105, 49.5, { paddingMm: 1.5 });
  assert.equal(fitPad.rotate, true);
  assert(fitPad.offsetX >= 1.5 - 1e-6);
  assert(fitPad.offsetY >= 1.5 - 1e-6);
  approx(fitPad.offsetX * 2 + fitPad.drawWidth, 105, 1e-6, 'padded centered X');
  approx(fitPad.offsetY * 2 + fitPad.drawHeight, 49.5, 1e-6, 'padded centered Y');
}

// 5. Verify 3-slot vertical span checks (valid, insufficient rows, cross-column, occupied, auto-pack)
{
  const ok1 = L.checkVerticalSpan(1, 3, []);
  assert.equal(ok1.ok, true);
  assert.deepEqual(ok1.slots, [1, 3, 5]);
  assert.equal(ok1.rect.x, 0);
  assert.equal(ok1.rect.y, 0);
  assert.equal(ok1.rect.width, 105);
  assert.equal(ok1.rect.height, 148.5);

  const ok8 = L.checkVerticalSpan(8, 3, []);
  assert.equal(ok8.ok, true);
  assert.deepEqual(ok8.slots, [8, 10, 12]);
  assert.equal(ok8.rect.x, 105);
  assert.equal(ok8.rect.y, 148.5);

  // Bottom rows: slots 9, 10, 11, 12 do not have 3 rows downward
  for (const s of [9, 10, 11, 12]) {
    const res = L.checkVerticalSpan(s, 3, []);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'insufficient_rows');
  }

  // Occupied slot conflict
  const occ = L.checkVerticalSpan(1, 3, [5]);
  assert.equal(occ.ok, false);
  assert.equal(occ.reason, 'occupied');
  assert.deepEqual(occ.conflictSlots, [5]);

  // Allowed slots check
  const notAllowed = L.checkVerticalSpan(2, 3, [], [2, 4]);
  assert.equal(notAllowed.ok, false);
  assert.equal(notAllowed.reason, 'not_selected');
  assert.deepEqual(notAllowed.missingSlots, [6]);

  // Explicit slot-list validation catches cross-column and non-consecutive slots
  const cross = L.validateVerticalSpanSlots([5, 6, 7], 3);
  assert.equal(cross.ok, false);
  assert.equal(cross.reason, 'cross_column');

  const nonConsec = L.validateVerticalSpanSlots([1, 3, 7], 3);
  assert.equal(nonConsec.ok, false);
  assert.equal(nonConsec.reason, 'non_consecutive');

  const validList = L.validateVerticalSpanSlots([2, 4, 6], 3);
  assert.equal(validList.ok, true);
  assert.equal(validList.startSlot, 2);

  // Auto-packing 4 vertical 3-slot labels fills entire A4 (12 slots), 5th returns null
  const used = new Set();
  const packed = [];
  for (let i = 0; i < 4; i++) {
    const found = L.findNextAvailableSpan(3, used);
    assert(found && found.ok);
    packed.push(found.slots);
    for (const s of found.slots) used.add(s);
  }
  assert.deepEqual(packed, [[1, 3, 5], [2, 4, 6], [7, 9, 11], [8, 10, 12]]);
  assert.equal(L.findNextAvailableSpan(3, used), null);
}

// 6. Verify cut guide segments omit interior lines inside 3-slot spans
{
  const defaultGuides = L.computeCutGuideSegments([]);
  assert.equal(defaultGuides.length, 11); // 1 vertical + 5*2 horizontal

  const withOneSpan = L.computeCutGuideSegments([L.getSpanRect(1, 3)]);
  assert.equal(withOneSpan.length, 9); // omits y=49.5 and y=99 in col 0
}

// 7. Verify adaptive title sizing shrinks for longer names
{
  const shortPt = L.chooseTitleFontSizePt('範例貼圖 A');
  const medPt = L.chooseTitleFontSizePt('範例可愛小柴犬日常貼圖第一彈');
  const longPt = L.chooseTitleFontSizePt('範例超長名稱測試客製化萌寵日常表情包全套精選完整紀念版本');
  assert(shortPt > medPt && medPt > longPt);
}

console.log('PASS: sticker-layout 12-slot coordinates, slot assignment, shortage warning, rotation/scaling/centering, 3-slot span validation, cut guides');
