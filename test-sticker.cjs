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
  assert.equal(sandbox.StickerLayout.SIDE_MARGIN_MM, 25);
  assert.equal(sandbox.StickerLayout.PRINTABLE_WIDTH_MM, 160);
  assert.equal(sandbox.StickerLayout.CELL_WIDTH_MM, 80);
  assert.equal(sandbox.StickerLayout.CELL_HEIGHT_MM, 49.5);
  assert.deepEqual({ ...sandbox.StickerLayout.getSlotRect(12) }, L.getSlotRect(12));
}

// 2. Verify 12-slot A4 (210 x 297mm, 25mm left/right margins, 2x6 cells of 80 x 49.5mm) coordinates
{
  assert.equal(L.SIDE_MARGIN_MM, 25);
  assert.equal(L.PRINTABLE_WIDTH_MM, 160);
  assert.equal(L.CELL_WIDTH_MM, 80);
  assert.equal(L.CELL_HEIGHT_MM, 49.5);

  const s1 = L.getSlotRect(1);
  assert.equal(s1.x, 25);
  assert.equal(s1.y, 0);
  assert.equal(s1.width, 80);
  assert.equal(s1.height, 49.5);

  const s2 = L.getSlotRect(2);
  assert.equal(s2.x, 105);
  assert.equal(s2.y, 0);
  assert.equal(s2.width, 80);
  assert.equal(s2.height, 49.5);

  const s3 = L.getSlotRect(3);
  assert.equal(s3.x, 25);
  assert.equal(s3.y, 49.5);
  assert.equal(s3.width, 80);
  assert.equal(s3.height, 49.5);

  const s12 = L.getSlotRect(12);
  assert.equal(s12.x, 105);
  assert.equal(s12.y, 247.5);
  assert.equal(s12.width, 80);
  assert.equal(s12.height, 49.5);

  // Full grid coverage without overlaps, strictly inside x=[25, 185]
  const seen = new Set();
  for (let s = 1; s <= 12; s++) {
    const r = L.getSlotRect(s);
    assert(r.x >= L.SIDE_MARGIN_MM && r.x + r.width <= L.PAGE_WIDTH_MM - L.SIDE_MARGIN_MM);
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
  // Portrait shipping label (105x148) into 1-slot (80x49.5): should rotate 90°
  const fit1 = L.fitMediaToBox(105, 148, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM);
  assert.equal(fit1.rotate, true);
  assert.equal(fit1.angle, 90);
  approx(fit1.scaleUnrotated, 49.5 / 148, 1e-6, 'scaleUnrotated');
  approx(fit1.scaleRotated, 49.5 / 105, 1e-6, 'scaleRotated');
  approx(fit1.scale, 49.5 / 105, 1e-6, 'chosen scale ~47.1%');
  approx(fit1.drawHeight, 49.5, 1e-6, 'drawHeight');
  approx(fit1.drawWidth, 148 * (49.5 / 105), 1e-6, 'drawWidth');
  approx(fit1.offsetX * 2 + fit1.drawWidth, L.CELL_WIDTH_MM, 1e-6, 'centered X');
  approx(fit1.offsetY, 0, 1e-6, 'centered Y');
  approx(fit1.drawWidth / fit1.drawHeight, 148 / 105, 1e-6, 'proportional aspect');

  // Landscape source (148x105) into 1-slot (80x49.5): should NOT rotate
  const fitLandscape = L.fitMediaToBox(148, 105, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM);
  assert.equal(fitLandscape.rotate, false);
  assert.equal(fitLandscape.angle, 0);
  approx(fitLandscape.drawHeight, 49.5, 1e-6, 'landscape drawHeight');
  approx(fitLandscape.offsetX * 2 + fitLandscape.drawWidth, L.CELL_WIDTH_MM, 1e-6, 'landscape centered X');

  // Portrait shipping label (105x148) into 3-slot vertical (80x148.5): should NOT rotate
  const fit3 = L.fitMediaToBox(105, 148, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM * 3);
  assert.equal(fit3.rotate, false);
  assert.equal(fit3.angle, 0);
  approx(fit3.scale, L.CELL_WIDTH_MM / 105, 1e-6, '3-slot scale');
  approx(fit3.drawWidth, L.CELL_WIDTH_MM, 1e-6, '3-slot drawWidth');
  approx(fit3.drawHeight, 148 * (L.CELL_WIDTH_MM / 105), 1e-6, '3-slot drawHeight');
  approx(fit3.offsetX, 0, 1e-6, '3-slot offsetX');
  approx(fit3.offsetY * 2 + fit3.drawHeight, L.CELL_HEIGHT_MM * 3, 1e-6, '3-slot centered Y');

  // With paddingMm = 1.5, stays inside margins and remains centered
  const fitPad = L.fitMediaToBox(297.12, 419.04, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM, { paddingMm: 1.5 });
  assert.equal(fitPad.rotate, true);
  assert(fitPad.offsetX >= 1.5 - 1e-6);
  assert(fitPad.offsetY >= 1.5 - 1e-6);
  approx(fitPad.offsetX * 2 + fitPad.drawWidth, L.CELL_WIDTH_MM, 1e-6, 'padded centered X');
  approx(fitPad.offsetY * 2 + fitPad.drawHeight, L.CELL_HEIGHT_MM, 1e-6, 'padded centered Y');
}

// 5. Verify 3-slot vertical span checks (valid, insufficient rows, cross-column, occupied, auto-pack)
{
  const ok1 = L.checkVerticalSpan(1, 3, []);
  assert.equal(ok1.ok, true);
  assert.deepEqual(ok1.slots, [1, 3, 5]);
  assert.equal(ok1.rect.x, 25);
  assert.equal(ok1.rect.y, 0);
  assert.equal(ok1.rect.width, 80);
  assert.equal(ok1.rect.height, 148.5);

  const ok8 = L.checkVerticalSpan(8, 3, []);
  assert.equal(ok8.ok, true);
  assert.deepEqual(ok8.slots, [8, 10, 12]);
  assert.equal(ok8.rect.x, 105);
  assert.equal(ok8.rect.y, 148.5);
  assert.equal(ok8.rect.width, 80);
  assert.equal(ok8.rect.height, 148.5);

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

// 6. Verify cut guide segments omit interior lines inside 3-slot spans and never enter left/right 25mm margins
{
  const minX = L.SIDE_MARGIN_MM;
  const maxX = L.PAGE_WIDTH_MM - L.SIDE_MARGIN_MM;
  const defaultGuides = L.computeCutGuideSegments([]);
  assert.equal(defaultGuides.length, 11); // 1 vertical + 5*2 horizontal
  for (const seg of defaultGuides) {
    assert(seg.x1 >= minX && seg.x1 <= maxX, `guide x1=${seg.x1} must stay inside [${minX}, ${maxX}]`);
    assert(seg.x2 >= minX && seg.x2 <= maxX, `guide x2=${seg.x2} must stay inside [${minX}, ${maxX}]`);
  }
  const verticalGuides = defaultGuides.filter(seg => seg.x1 === seg.x2);
  assert.equal(verticalGuides.length, 1);
  assert.equal(verticalGuides[0].x1, L.SIDE_MARGIN_MM + L.CELL_WIDTH_MM); // 105

  const withOneSpan = L.computeCutGuideSegments([L.getSpanRect(1, 3)]);
  assert.equal(withOneSpan.length, 9); // omits y=49.5 and y=99 in col 0
  for (const seg of withOneSpan) {
    assert(seg.x1 >= minX && seg.x1 <= maxX, `span guide x1=${seg.x1} must stay inside [${minX}, ${maxX}]`);
    assert(seg.x2 >= minX && seg.x2 <= maxX, `span guide x2=${seg.x2} must stay inside [${minX}, ${maxX}]`);
  }
}

// 7. Verify adaptive title sizing shrinks for longer names
{
  const shortPt = L.chooseTitleFontSizePt('範例貼圖 A');
  const medPt = L.chooseTitleFontSizePt('範例可愛小柴犬日常貼圖第一彈');
  const longPt = L.chooseTitleFontSizePt('範例超長名稱測試客製化萌寵日常表情包全套精選完整紀念版本');
  assert(shortPt > medPt && medPt > longPt);
}

// Helpers for packed-cell geometry checks
function rectInside(inner, outer, eps = 1e-6) {
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.width <= outer.x + outer.width + eps &&
    inner.y + inner.height <= outer.y + outer.height + eps
  );
}

function rectsOverlap(a, b, eps = 1e-6) {
  return (
    a.x < b.x + b.width - eps &&
    b.x < a.x + a.width - eps &&
    a.y < b.y + b.height - eps &&
    b.y < a.y + a.height - eps
  );
}

// 8. Verify packed single-cell layout for 1..6 items (bounds, non-overlap, QR sizes, <18mm warning)
{
  assert.equal(L.MIN_RECOMMENDED_QR_MM, 18);

  const cellBox = { x: 0, y: 0, width: L.CELL_WIDTH_MM, height: L.CELL_HEIGHT_MM };
  const fakeItems = [
    { id: '001', name: '範例貼圖 A' },
    { id: '002', name: '範例貼圖 B' },
    { id: '003', name: '範例貼圖 C' },
    { id: '004', name: '範例貼圖 D' },
    { id: '005', name: '範例貼圖 E' },
    { id: '006', name: '範例貼圖 F' },
    { id: '007', name: '範例貼圖 G' },
    { id: '008', name: '範例貼圖 H' }
  ];

  // Empty list
  const emptyLayout = L.computePackedCellLayout([]);
  assert.equal(emptyLayout.count, 0);
  assert.equal(emptyLayout.tiles.length, 0);
  assert.equal(emptyLayout.qrTooSmall, false);

  const qrSizes = {};
  for (let n = 1; n <= 6; n++) {
    const sub = fakeItems.slice(0, n);
    const layout = L.computePackedCellLayout(sub);
    qrSizes[n] = layout.qrSizeMm;

    assert.equal(layout.count, n);
    assert.equal(layout.tiles.length, n);
    assert(layout.qrSizeMm > 0, `n=${n} qrSizeMm must be > 0`);

    if (n >= 2) {
      assert(layout.header && layout.header.text.length > 0, `n=${n} should have shared brand header`);
      assert(rectInside(layout.header, cellBox), `n=${n} header must stay inside cell`);
    }

    for (let i = 0; i < layout.tiles.length; i++) {
      const t = layout.tiles[i];
      assert.equal(t.item.id, sub[i].id);
      assert(t.width > 0 && t.height > 0, `n=${n} tile ${i} positive size`);
      assert(rectInside(t, cellBox), `n=${n} tile ${i} must stay inside ${L.CELL_WIDTH_MM}x${L.CELL_HEIGHT_MM}mm cell`);
      assert(rectInside(t.qrRect, t), `n=${n} tile ${i} qrRect must stay inside tile`);
      assert(rectInside(t.textRect, t), `n=${n} tile ${i} textRect must stay inside tile`);
      approx(t.qrRect.width, layout.qrSizeMm, 1e-6, `n=${n} tile ${i} qr width`);
      approx(t.qrRect.height, layout.qrSizeMm, 1e-6, `n=${n} tile ${i} qr height`);
      assert(t.textRect.width > 0 && t.textRect.height > 0, `n=${n} tile ${i} textRect positive`);
      assert(!rectsOverlap(t.qrRect, t.textRect), `n=${n} tile ${i} qrRect and textRect must not overlap`);
      if (layout.header) {
        assert(!rectsOverlap(layout.header, t), `n=${n} header must not overlap tile ${i}`);
      }
      assert(t.typography.titleFontPt >= 4.5, `n=${n} tile ${i} title font readable`);
      assert(t.typography.idFontPt >= 4.5, `n=${n} tile ${i} id font readable`);
      assert(t.typography.maxTitleLines >= 1, `n=${n} tile ${i} maxTitleLines >= 1`);

      for (let j = i + 1; j < layout.tiles.length; j++) {
        assert(!rectsOverlap(t, layout.tiles[j]), `n=${n} tiles ${i} and ${j} must not overlap`);
      }
    }
  }

  // Specific arrangement & QR size expectations for 80x49.5mm cell
  assert.equal(L.computePackedCellLayout(fakeItems.slice(0, 1)).qrSizeMm, 31.9);
  const lay2 = L.computePackedCellLayout(fakeItems.slice(0, 2));
  assert.equal(lay2.cols, 2);
  assert.equal(lay2.rows, 1);
  assert(lay2.qrSizeMm >= 28 && lay2.qrTooSmall === false);

  const lay3 = L.computePackedCellLayout(fakeItems.slice(0, 3));
  assert(lay3.qrSizeMm >= 22 && lay3.qrTooSmall === false);

  const lay4 = L.computePackedCellLayout(fakeItems.slice(0, 4));
  assert(lay4.qrSizeMm >= 18 && lay4.qrTooSmall === false);

  // 5 and 6 items: QR drops below 18mm threshold in 80mm cell and triggers warning while still valid
  const lay5 = L.computePackedCellLayout(fakeItems.slice(0, 5));
  assert(lay5.qrSizeMm < 18, `expected 5-up QR < 18mm in 80mm cell, got ${lay5.qrSizeMm}`);
  assert.equal(lay5.qrTooSmall, true);
  assert(lay5.qrWarning.includes('QR 可能太小不好掃'));

  const lay6 = L.computePackedCellLayout(fakeItems.slice(0, 6));
  assert.equal(lay6.cols, 2);
  assert.equal(lay6.rows, 3);
  assert(lay6.qrSizeMm > 12 && lay6.qrSizeMm < 18, `expected 6-up QR between 12 and 18mm, got ${lay6.qrSizeMm}`);
  assert.equal(lay6.qrTooSmall, true);
  assert(lay6.qrWarning.includes('QR 可能太小不好掃'));

  // Threshold boundary check via custom minRecommendedQrMm
  const customThreshold = L.computePackedCellLayout(fakeItems.slice(0, 4), { minRecommendedQrMm: 21 });
  assert.equal(customThreshold.qrTooSmall, true);
  assert(customThreshold.qrWarning.includes('QR 可能太小不好掃'));

  // Non-increasing QR sizes from 1 to 6
  assert(qrSizes[1] >= qrSizes[2] && qrSizes[2] >= qrSizes[3] && qrSizes[3] >= qrSizes[4] && qrSizes[4] >= qrSizes[5] && qrSizes[5] >= qrSizes[6]);

  // High count (8 items) stays strictly inside cell and non-overlapping
  const lay8 = L.computePackedCellLayout(fakeItems);
  assert.equal(lay8.tiles.length, 8);
  assert.equal(lay8.qrTooSmall, true);
  for (let i = 0; i < lay8.tiles.length; i++) {
    assert(rectInside(lay8.tiles[i], cellBox));
    for (let j = i + 1; j < lay8.tiles.length; j++) {
      assert(!rectsOverlap(lay8.tiles[i], lay8.tiles[j]));
    }
  }
}

// 9. Verify packed typography adapts to long names without overflowing
{
  const shortTypo = L.choosePackedTypography('範例貼圖 A', 32, 10.8);
  const longTypo = L.choosePackedTypography('範例超長名稱測試客製化萌寵日常表情包全套精選完整紀念版本', 32, 10.8);
  assert(shortTypo.titleFontPt > longTypo.titleFontPt);
  assert(longTypo.maxTitleLines >= 2);
}

// 10. Verify all-in-one single-slot assignment (multi-slot picks smallest, empty slot error, occupied error, <18mm still printable)
{
  const fakeItems = [
    { id: '001', name: '範例貼圖 A' },
    { id: '002', name: '範例貼圖 B' },
    { id: '003', name: '範例貼圖 C' },
    { id: '004', name: '範例貼圖 D' },
    { id: '005', name: '範例貼圖 E' },
    { id: '006', name: '範例貼圖 F' }
  ];

  // Multiple selected slots [9, 4, 7] -> chooses smallest slot 4
  const multi = L.assignAllItemsToSingleSlot([9, 4, 7], fakeItems.slice(0, 3));
  assert.equal(multi.ok, true);
  assert.equal(multi.targetSlot, 4);
  assert.deepEqual(multi.extraSelectedSlots, [7, 9]);
  assert.equal(multi.assignments.length, 1);
  assert.equal(multi.assignments[0].slot, 4);
  assert.deepEqual(multi.assignments[0].items.map(x => x.id), ['001', '002', '003']);
  assert(multi.usedSmallestSlotNote.includes('第 4 格'));

  // Single selected slot [6] -> no multi-slot note
  const single = L.assignAllItemsToSingleSlot([6], fakeItems.slice(0, 2));
  assert.equal(single.ok, true);
  assert.equal(single.targetSlot, 6);
  assert.deepEqual(single.extraSelectedSlots, []);
  assert.equal(single.usedSmallestSlotNote, '');

  // No slot selected -> blocked with clear prompt
  const noSlot = L.assignAllItemsToSingleSlot([], fakeItems.slice(0, 2));
  assert.equal(noSlot.ok, false);
  assert.equal(noSlot.reason, 'no_slot_selected');
  assert(noSlot.warning.length > 0);
  assert.equal(noSlot.assignments.length, 0);

  // Target slot occupied by shipping label -> blocked with clear prompt
  const occSingle = L.assignAllItemsToSingleSlot([3], fakeItems.slice(0, 2), [3]);
  assert.equal(occSingle.ok, false);
  assert.equal(occSingle.reason, 'target_occupied');
  assert.equal(occSingle.targetSlot, 3);
  assert(occSingle.warning.includes('佔用'));

  // Smallest selected slot occupied among multi-selection -> still flags target_occupied
  const occSmallest = L.assignAllItemsToSingleSlot([5, 2, 8], fakeItems.slice(0, 2), [2]);
  assert.equal(occSmallest.ok, false);
  assert.equal(occSmallest.reason, 'target_occupied');
  assert.equal(occSmallest.targetSlot, 2);

  // Non-target slot occupied -> succeeds using smallest free slot 2
  const occOther = L.assignAllItemsToSingleSlot([5, 2, 8], fakeItems.slice(0, 2), [5]);
  assert.equal(occOther.ok, true);
  assert.equal(occOther.targetSlot, 2);
  assert.deepEqual(occOther.extraSelectedSlots, [8]);

  // 6 items in valid slot -> still ok=true (printable) with qrTooSmall warning
  const sixPacked = L.assignAllItemsToSingleSlot([1], fakeItems);
  assert.equal(sixPacked.ok, true);
  assert.equal(sixPacked.qrTooSmall, true);
  assert(sixPacked.qrWarning.includes('QR 可能太小不好掃'));
  assert.equal(sixPacked.assignments[0].items.length, 6);

  // Zero items -> ok=true (allows shipping-only A4 print)
  const zeroItems = L.assignAllItemsToSingleSlot([], [], [1, 3, 5]);
  assert.equal(zeroItems.ok, true);
  assert.equal(zeroItems.assignments.length, 0);
}

// 11. Verify browser VM loading exposes new packed-cell APIs
{
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(layoutPath, 'utf8'), sandbox, { filename: 'sticker-layout.js' });
  assert.equal(typeof sandbox.StickerLayout.computePackedCellLayout, 'function');
  assert.equal(typeof sandbox.StickerLayout.assignAllItemsToSingleSlot, 'function');
  assert.equal(typeof sandbox.StickerLayout.resolveStickerTitle, 'function');
  assert.equal(typeof sandbox.StickerLayout.getAutoSelectSlotCount, 'function');
  assert.equal(sandbox.StickerLayout.DEFAULT_QR_PACK_MODE, 'all-in-one');
  assert.equal(sandbox.StickerLayout.MIN_RECOMMENDED_QR_MM, 18);
}

// 12. Verify default pack mode is all-in-one, auto-select slot count, and UI/SW wiring
{
  assert.equal(L.DEFAULT_QR_PACK_MODE, 'all-in-one');
  assert.equal(L.getAutoSelectSlotCount('all-in-one', 0), 0);
  assert.equal(L.getAutoSelectSlotCount('all-in-one', 1), 1);
  assert.equal(L.getAutoSelectSlotCount('all-in-one', 4), 1);
  assert.equal(L.getAutoSelectSlotCount('all-in-one', 6), 1);
  assert.equal(L.getAutoSelectSlotCount('one-per-slot', 0), 0);
  assert.equal(L.getAutoSelectSlotCount('one-per-slot', 3), 3);
  assert.equal(L.getAutoSelectSlotCount('one-per-slot', 15), 12);

  const stickerJs = fs.readFileSync(path.join(__dirname, 'sticker.js'), 'utf8');
  assert(
    /<input[^>]*name="stickerQrPackMode"[^>]*value="all-in-one"[^>]*checked/.test(stickerJs),
    'sticker.js should check all-in-one radio by default'
  );
  assert(
    !/<input[^>]*name="stickerQrPackMode"[^>]*value="one-per-slot"[^>]*checked/.test(stickerJs),
    'sticker.js should not check one-per-slot radio by default'
  );
  assert(
    /value="one-per-slot"/.test(stickerJs),
    'sticker.js must keep one-per-slot option available'
  );
  assert(
    /let qrPackMode\s*=\s*L\.DEFAULT_QR_PACK_MODE\s*\|\|\s*'all-in-one'/.test(stickerJs),
    'sticker.js should initialize qrPackMode to all-in-one'
  );

  const stickerCss = fs.readFileSync(path.join(__dirname, 'sticker.css'), 'utf8');
  assert(
    /\.sticker-packed-title\s*\{[^}]*min-height:\s*1\.16em/.test(stickerCss),
    'sticker.css should protect .sticker-packed-title min-height so QR ID cannot squeeze it out'
  );

  const swJs = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  assert(swJs.includes("qr-manager-v16"), 'sw.js cache version should be qr-manager-v16');
  assert(
    stickerJs.includes('L.detectContentBounds('),
    'sticker.js should call L.detectContentBounds to trim shipping label whitespace'
  );
  assert(
    stickerJs.includes('L.getSafeContentRect('),
    'sticker.js should call L.getSafeContentRect for top/bottom row print-safe insets'
  );
  assert(
    stickerJs.includes('L.PRINT_SAFE_EDGE_MM'),
    'sticker.js should reference L.PRINT_SAFE_EDGE_MM'
  );
  assert(
    !stickerJs.includes('105 × 49.5') && !stickerJs.includes('105 × 148.5'),
    'sticker.js must not hardcode old 105mm cell dimensions'
  );
}

// 13. Verify packed mode outputs every sticker name (1..12 items), fallback naming, and non-overlapping typography fit
{
  assert.equal(L.resolveStickerTitle({ id: '001', name: '範例貼圖 A' }), '範例貼圖 A');
  assert.equal(L.resolveStickerTitle({ id: '002', name: '' }), '專屬貼圖 002');
  assert.equal(L.resolveStickerTitle({ id: '003', name: '   ' }), '專屬貼圖 003');
  assert.equal(L.resolveStickerTitle({ id: '004' }), '專屬貼圖 004');

  const PT_TO_MM = 25.4 / 72;
  const cellBox = { x: 0, y: 0, width: L.CELL_WIDTH_MM, height: L.CELL_HEIGHT_MM };
  const namedPool = [
    { id: '001', name: '範例貼圖 A' },
    { id: '002', name: '' },
    { id: '003', name: '範例可愛小柴犬日常貼圖組' },
    { id: '004', name: '   ' },
    { id: '005', name: '範例超長名稱測試客製化萌寵日常表情包精選完整第一彈' },
    { id: '006', name: '範例貼圖 F' },
    { id: '007', name: '範例貼圖 G 節慶特別版' },
    { id: '008', name: '範例貼圖 H' },
    { id: '009', name: '範例貼圖 I' },
    { id: '010', name: '範例貼圖 J 超長名稱測試版本' },
    { id: '011', name: '' },
    { id: '012', name: '範例貼圖 L' }
  ];

  for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 12]) {
    const sub = namedPool.slice(0, n);
    const layout = L.computePackedCellLayout(sub);
    assert.equal(layout.tiles.length, n);

    for (let i = 0; i < n; i++) {
      const t = layout.tiles[i];
      const expectedTitle = L.resolveStickerTitle(sub[i]);
      assert.equal(t.title, expectedTitle, `n=${n} tile ${i} title mismatch`);
      assert(t.title.length > 0, `n=${n} tile ${i} must have non-empty title`);

      // Name box strictly inside tile and cell, no overlap with QR, header, or other tiles
      assert(rectInside(t.textRect, t), `n=${n} tile ${i} textRect inside tile`);
      assert(rectInside(t.textRect, cellBox), `n=${n} tile ${i} textRect inside cell`);
      assert(!rectsOverlap(t.textRect, t.qrRect), `n=${n} tile ${i} textRect not overlapping qrRect`);
      if (layout.header) {
        assert(!rectsOverlap(t.textRect, layout.header), `n=${n} tile ${i} textRect not overlapping header`);
      }
      for (let j = i + 1; j < n; j++) {
        assert(!rectsOverlap(t.textRect, layout.tiles[j].textRect), `n=${n} textRect ${i} and ${j} not overlapping`);
        assert(!rectsOverlap(t.textRect, layout.tiles[j].qrRect), `n=${n} textRect ${i} not overlapping qrRect ${j}`);
      }

      // Typography is readable, title stays primary (>= idFontPt), and fits vertically without squeezing title out
      assert(t.typography.titleFontPt >= 4.5 && t.typography.titleFontPt <= 12.5, `n=${n} tile ${i} titleFontPt reasonable`);
      assert(t.typography.idFontPt >= 4.5, `n=${n} tile ${i} idFontPt reasonable`);
      assert(t.typography.idFontPt <= t.typography.titleFontPt, `n=${n} tile ${i} idFontPt <= titleFontPt`);
      assert(t.typography.maxTitleLines >= 1, `n=${n} tile ${i} maxTitleLines >= 1`);

      const titleHeightMm = t.typography.maxTitleLines * t.typography.titleFontPt * PT_TO_MM * 1.16;
      const idHeightMm = t.typography.idFontPt * PT_TO_MM * 1.15;
      const cssGapMm = 0.4;
      assert(
        titleHeightMm + cssGapMm + idHeightMm <= t.textRect.height + 0.05,
        `n=${n} tile ${i} title (${titleHeightMm.toFixed(2)}mm) + gap + id (${idHeightMm.toFixed(2)}mm) must fit in textRect.height (${t.textRect.height.toFixed(2)}mm)`
      );
    }
  }
}

// 14. Verify synthetic shipping label whitespace trimming (detectContentBounds) and post-crop max fit/rotation/centering
{
  function makeRgbaBuffer(width, height, fill = [255, 255, 255, 255]) {
    const buf = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = fill[0];
      buf[i + 1] = fill[1];
      buf[i + 2] = fill[2];
      buf[i + 3] = fill[3];
    }
    return buf;
  }

  function fillRect(buf, width, x0, y0, w, h, rgba = [20, 20, 20, 255]) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const idx = (y * width + x) * 4;
        buf[idx] = rgba[0];
        buf[idx + 1] = rgba[1];
        buf[idx + 2] = rgba[2];
        buf[idx + 3] = rgba[3];
      }
    }
  }

  // 14a. Synthetic A6 shipping label (300 x 424 px, ~297.12 x 419.04 pt) with 4-sided white margins + ~1/3 blank bottom
  // Content box: x=24..275 (w=252), y=20..269 (h=250) -> slightly wider than tall after trimming bottom 1/3 blank
  {
    const W = 300;
    const H = 424;
    const buf = makeRgbaBuffer(W, H);
    // Faint scan noise / anti-aliasing speckles in whitespace (luma >= 245, must be ignored)
    fillRect(buf, W, 4, 4, 10, 10, [248, 248, 248, 255]);
    fillRect(buf, W, 280, 380, 14, 20, [252, 250, 248, 255]);
    fillRect(buf, W, 10, 400, 12, 12, [0, 0, 0, 5]); // faint alpha fringe (effective luma ~250)

    // Synthetic label border, fake barcode stripes, fake QR square, and fake text rows
    fillRect(buf, W, 24, 20, 252, 2, [30, 30, 30, 255]);    // top border
    fillRect(buf, W, 24, 268, 252, 2, [30, 30, 30, 255]);   // bottom border of content
    fillRect(buf, W, 24, 20, 2, 250, [30, 30, 30, 255]);    // left border
    fillRect(buf, W, 274, 20, 2, 250, [30, 30, 30, 255]);   // right border
    fillRect(buf, W, 40, 45, 140, 28, [0, 0, 0, 255]);      // fake barcode block
    fillRect(buf, W, 200, 180, 56, 56, [0, 0, 0, 255]);     // fake QR block
    fillRect(buf, W, 40, 110, 120, 14, [60, 60, 60, 255]);  // fake name/order row

    const bounds = L.detectContentBounds(buf, W, H);
    assert.equal(bounds.hasContent, true);
    assert.equal(bounds.cropped, true);
    assert.equal(bounds.contentX, 24);
    assert.equal(bounds.contentY, 20);
    assert.equal(bounds.contentWidth, 252);
    assert.equal(bounds.contentHeight, 250);

    // Conservative quiet-zone margin preserved around content without exceeding image bounds
    assert(bounds.x < bounds.contentX, 'left quiet-zone margin preserved');
    assert(bounds.y < bounds.contentY, 'top quiet-zone margin preserved');
    assert(bounds.x + bounds.width > bounds.contentX + bounds.contentWidth, 'right quiet-zone margin preserved');
    assert(bounds.y + bounds.height > bounds.contentY + bounds.contentHeight, 'bottom quiet-zone margin preserved');
    assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= W && bounds.y + bounds.height <= H);
    // Margin should be small (~1.5% of max dim = ceil(252*0.015)=4 px)
    assert.equal(bounds.contentX - bounds.x, 4);
    assert.equal(bounds.contentY - bounds.y, 4);
    assert.equal(bounds.width, 260);
    assert.equal(bounds.height, 258);

    // Post-crop fit into 1-slot (80 x 49.5 mm, padding 1.5 mm):
    // Since cropped content is slightly landscape (260 x 258), unrotated fits slightly larger than 90° rotated
    const uncroppedFit = L.fitMediaToBox(W, H, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM, { paddingMm: 1.5 });
    const croppedFit = L.fitMediaToBox(bounds.width, bounds.height, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM, { paddingMm: 1.5 });
    assert.equal(croppedFit.rotate, false);
    assert.equal(croppedFit.angle, 0);
    assert(croppedFit.scale > uncroppedFit.scale * 1.12, 'cropped label should scale up significantly vs uncropped');
    approx(croppedFit.drawWidth / croppedFit.drawHeight, bounds.width / bounds.height, 1e-6, 'no stretching');
    approx(croppedFit.drawHeight, 46.5, 1e-6, 'fills available cell height');
    approx(croppedFit.offsetX * 2 + croppedFit.drawWidth, L.CELL_WIDTH_MM, 1e-6, 'centered horizontally');
    approx(croppedFit.offsetY * 2 + croppedFit.drawHeight, L.CELL_HEIGHT_MM, 1e-6, 'centered vertically');
  }

  // 14b. Synthetic A6 label that remains portrait after trimming bottom 1/3 blank & side margins
  // Content box: x=40..259 (w=220), y=20..299 (h=280) -> still portrait (220 < 280)
  {
    const W = 300;
    const H = 424;
    const buf = makeRgbaBuffer(W, H);
    fillRect(buf, W, 40, 20, 220, 280, [15, 15, 15, 255]);

    const bounds = L.detectContentBounds(buf, W, H);
    assert.equal(bounds.hasContent, true);
    assert.equal(bounds.cropped, true);
    assert(bounds.height > bounds.width, 'cropped label remains portrait');

    // In 1-slot (80 x 49.5 mm): should rotate 90° and scale strictly larger than uncropped
    const uncroppedFit1 = L.fitMediaToBox(W, H, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM, { paddingMm: 1.5 });
    const croppedFit1 = L.fitMediaToBox(bounds.width, bounds.height, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM, { paddingMm: 1.5 });
    assert.equal(croppedFit1.rotate, true);
    assert.equal(croppedFit1.angle, 90);
    assert(croppedFit1.scale > uncroppedFit1.scale * 1.25, 'cropped portrait label scales up significantly in 1-slot');
    approx(croppedFit1.drawWidth / croppedFit1.drawHeight, bounds.height / bounds.width, 1e-6, 'rotated proportional aspect');
    approx(croppedFit1.offsetX * 2 + croppedFit1.drawWidth, L.CELL_WIDTH_MM, 1e-6, '1-slot centered X');
    approx(croppedFit1.offsetY * 2 + croppedFit1.drawHeight, L.CELL_HEIGHT_MM, 1e-6, '1-slot centered Y');

    // In 3-slot vertical (80 x 148.5 mm): should stay upright (0°) and scale larger than uncropped
    const uncroppedFit3 = L.fitMediaToBox(W, H, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM * 3, { paddingMm: 1.5 });
    const croppedFit3 = L.fitMediaToBox(bounds.width, bounds.height, L.CELL_WIDTH_MM, L.CELL_HEIGHT_MM * 3, { paddingMm: 1.5 });
    assert.equal(croppedFit3.rotate, false);
    assert.equal(croppedFit3.angle, 0);
    assert(croppedFit3.scale > uncroppedFit3.scale * 1.25, 'cropped portrait label scales up significantly in 3-slot');
    approx(croppedFit3.drawWidth / croppedFit3.drawHeight, bounds.width / bounds.height, 1e-6, '3-slot proportional aspect');
    approx(croppedFit3.offsetX * 2 + croppedFit3.drawWidth, L.CELL_WIDTH_MM, 1e-6, '3-slot centered X');
    approx(croppedFit3.offsetY * 2 + croppedFit3.drawHeight, L.CELL_HEIGHT_MM * 3, 1e-6, '3-slot centered Y');
  }

  // 14c. Blank / near-white / fully-transparent pages must NOT be cropped
  {
    const whitePage = makeRgbaBuffer(200, 280, [255, 255, 255, 255]);
    const b1 = L.detectContentBounds(whitePage, 200, 280);
    assert.equal(b1.hasContent, false);
    assert.equal(b1.cropped, false);
    assert.equal(b1.x, 0);
    assert.equal(b1.y, 0);
    assert.equal(b1.width, 200);
    assert.equal(b1.height, 280);

    const nearWhitePage = makeRgbaBuffer(120, 160, [246, 246, 246, 255]);
    const b2 = L.detectContentBounds(nearWhitePage, 120, 160);
    assert.equal(b2.hasContent, false);
    assert.equal(b2.cropped, false);
    assert.equal(b2.width, 120);
    assert.equal(b2.height, 160);

    const transparentPage = makeRgbaBuffer(80, 100, [0, 0, 0, 0]);
    const b3 = L.detectContentBounds(transparentPage, 80, 100);
    assert.equal(b3.hasContent, false);
    assert.equal(b3.cropped, false);
    assert.equal(b3.width, 80);
    assert.equal(b3.height, 100);
  }

  // 14d. Full-bleed content (touches all 4 edges) -> hasContent=true, cropped=false
  {
    const fullBleed = makeRgbaBuffer(100, 120, [50, 50, 50, 255]);
    const b = L.detectContentBounds(fullBleed, 100, 120);
    assert.equal(b.hasContent, true);
    assert.equal(b.cropped, false);
    assert.equal(b.x, 0);
    assert.equal(b.y, 0);
    assert.equal(b.width, 100);
    assert.equal(b.height, 120);
  }

  // 14e. Invalid inputs throw RangeError & VM global exposes detectContentBounds
  {
    assert.throws(() => L.detectContentBounds(new Uint8ClampedArray(16), 0, 4), RangeError);
    assert.throws(() => L.detectContentBounds(new Uint8ClampedArray(4), 4, 4), RangeError);

    const sandbox = { globalThis: null };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(layoutPath, 'utf8'), sandbox, { filename: 'sticker-layout.js' });
    assert.equal(typeof sandbox.StickerLayout.detectContentBounds, 'function');
  }
}

// 15. Verify PRINT_SAFE_EDGE_MM (5mm) top/bottom row safe content area while keeping grid & cut guides unchanged
{
  assert.equal(L.PRINT_SAFE_EDGE_MM, 5);

  // Browser VM global exposes PRINT_SAFE_EDGE_MM and getSafeContentRect
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(layoutPath, 'utf8'), sandbox, { filename: 'sticker-layout.js' });
  assert.equal(sandbox.StickerLayout.PRINT_SAFE_EDGE_MM, 5);
  assert.equal(typeof sandbox.StickerLayout.getSafeContentRect, 'function');

  // 15a. Single slots: row 1 (slots 1, 2) insets top 5mm; row 6 (slots 11, 12) insets bottom 5mm; rows 2-5 unchanged
  for (const s of [1, 2]) {
    const r = L.getSlotRect(s);
    assert.equal(r.y, 0);
    assert.equal(r.height, 49.5);
    const safe = L.getSafeContentRect(r);
    assert.equal(safe.x, r.x);
    assert.equal(safe.y, 5);
    assert.equal(safe.width, 80);
    approx(safe.height, 44.5, 1e-6, `slot ${s} safe height`);
    assert.equal(safe.insetTop, 5);
    assert.equal(safe.insetBottom, 0);
    approx(safe.y + safe.height, 49.5, 1e-6, `slot ${s} safe bottom`);
  }

  for (let s = 3; s <= 10; s++) {
    const r = L.getSlotRect(s);
    const safe = L.getSafeContentRect(r);
    assert.equal(safe.x, r.x);
    assert.equal(safe.y, r.y);
    assert.equal(safe.width, r.width);
    assert.equal(safe.height, r.height);
    assert.equal(safe.insetTop, 0);
    assert.equal(safe.insetBottom, 0);
  }

  for (const s of [11, 12]) {
    const r = L.getSlotRect(s);
    assert.equal(r.y, 247.5);
    assert.equal(r.height, 49.5);
    const safe = L.getSafeContentRect(r);
    assert.equal(safe.x, r.x);
    assert.equal(safe.y, 247.5);
    assert.equal(safe.width, 80);
    approx(safe.height, 44.5, 1e-6, `slot ${s} safe height`);
    assert.equal(safe.insetTop, 0);
    assert.equal(safe.insetBottom, 5);
    approx(safe.y + safe.height, 292, 1e-6, `slot ${s} safe bottom`);
  }

  // 15b. Vertical 3-slot spans: top-touching (1, 2), bottom-touching (7, 8), middle (3, 4, 5, 6)
  for (const startSlot of [1, 2]) {
    const span = L.getSpanRect(startSlot, 3);
    assert.equal(span.y, 0);
    assert.equal(span.height, 148.5);
    const safe = L.getSafeContentRect(span);
    assert.equal(safe.y, 5);
    approx(safe.height, 143.5, 1e-6, `3-slot top start=${startSlot} safe height`);
    assert.equal(safe.insetTop, 5);
    assert.equal(safe.insetBottom, 0);
    approx(safe.y + safe.height, 148.5, 1e-6, `3-slot top start=${startSlot} safe bottom`);
  }

  for (const startSlot of [3, 4, 5, 6]) {
    const span = L.getSpanRect(startSlot, 3);
    const safe = L.getSafeContentRect(span);
    assert.equal(safe.y, span.y);
    assert.equal(safe.height, 148.5);
    assert.equal(safe.insetTop, 0);
    assert.equal(safe.insetBottom, 0);
  }

  for (const startSlot of [7, 8]) {
    const span = L.getSpanRect(startSlot, 3);
    assert.equal(span.y, 148.5);
    assert.equal(span.height, 148.5);
    const safe = L.getSafeContentRect(span);
    assert.equal(safe.y, 148.5);
    approx(safe.height, 143.5, 1e-6, `3-slot bottom start=${startSlot} safe height`);
    assert.equal(safe.insetTop, 0);
    assert.equal(safe.insetBottom, 5);
    approx(safe.y + safe.height, 292, 1e-6, `3-slot bottom start=${startSlot} safe bottom`);
  }

  // Cut guides stay on physical grid boundaries (unaffected by PRINT_SAFE_EDGE_MM)
  const guides = L.computeCutGuideSegments([]);
  const vGuide = guides.find(g => g.x1 === g.x2);
  assert.equal(vGuide.y1, 0);
  assert.equal(vGuide.y2, L.PAGE_HEIGHT_MM);
  const hYs = [...new Set(guides.filter(g => g.y1 === g.y2).map(g => g.y1))].sort((a, b) => a - b);
  assert.deepEqual(hYs, [49.5, 99, 148.5, 198, 247.5]);

  // 15c. Synthetic shipping labels in row 1, middle row, row 6, and 3-slot spans stay inside safe content area
  const SHIPPING_PAD = 1.5;
  {
    // 1-slot portrait label (228 x 288 synthetic cropped)
    const s1Rect = L.getSlotRect(1);
    const s1Safe = L.getSafeContentRect(s1Rect);
    const fit1Top = L.fitMediaToBox(228, 288, s1Safe.width, s1Safe.height, { paddingMm: SHIPPING_PAD });
    const pageTop1 = s1Rect.y + s1Safe.insetTop + fit1Top.offsetY;
    const pageBottom1 = pageTop1 + fit1Top.drawHeight;
    assert.equal(fit1Top.rotate, true);
    assert(pageTop1 >= 5 + SHIPPING_PAD - 1e-6, `row 1 shipping top ${pageTop1} must be >= 6.5mm`);
    assert(pageBottom1 <= 49.5 - SHIPPING_PAD + 1e-6, `row 1 shipping bottom ${pageBottom1} must be <= 48mm`);
    approx(fit1Top.drawWidth / fit1Top.drawHeight, 288 / 228, 1e-6, 'row 1 shipping aspect');
    approx((pageTop1 + pageBottom1) / 2, (5 + 49.5) / 2, 1e-6, 'row 1 shipping centered in safe area');

    // 1-slot row 6 (slot 12)
    const s12Rect = L.getSlotRect(12);
    const s12Safe = L.getSafeContentRect(s12Rect);
    const fit12 = L.fitMediaToBox(228, 288, s12Safe.width, s12Safe.height, { paddingMm: SHIPPING_PAD });
    const pageTop12 = s12Rect.y + s12Safe.insetTop + fit12.offsetY;
    const pageBottom12 = pageTop12 + fit12.drawHeight;
    assert(pageTop12 >= 247.5 + SHIPPING_PAD - 1e-6, `row 6 shipping top ${pageTop12}`);
    assert(pageBottom12 <= 292 - SHIPPING_PAD + 1e-6, `row 6 shipping bottom ${pageBottom12} must be <= 290.5mm`);
    approx((pageTop12 + pageBottom12) / 2, (247.5 + 292) / 2, 1e-6, 'row 6 shipping centered in safe area');

    // Middle row (slot 3) completely unchanged
    const s3Rect = L.getSlotRect(3);
    const s3Safe = L.getSafeContentRect(s3Rect);
    const fit3 = L.fitMediaToBox(228, 288, s3Safe.width, s3Safe.height, { paddingMm: SHIPPING_PAD });
    approx(fit3.drawHeight, 46.5, 1e-6, 'middle row shipping height unchanged');
    assert(fit3.scale > fit1Top.scale, 'middle row retains full height scale');

    // 3-slot tall label (70 x 140 synthetic) touching top (slots 1,3,5) and bottom (slots 8,10,12)
    const spanTop = L.getSpanRect(1, 3);
    const spanTopSafe = L.getSafeContentRect(spanTop);
    const fitSpanTop = L.fitMediaToBox(70, 140, spanTopSafe.width, spanTopSafe.height, { paddingMm: SHIPPING_PAD });
    const spanTopY = spanTop.y + spanTopSafe.insetTop + fitSpanTop.offsetY;
    const spanTopBottom = spanTopY + fitSpanTop.drawHeight;
    assert.equal(fitSpanTop.rotate, false);
    assert(spanTopY >= 5 + SHIPPING_PAD - 1e-6, `3-slot top shipping y=${spanTopY} >= 6.5mm`);
    assert(spanTopBottom <= 148.5 - SHIPPING_PAD + 1e-6, `3-slot top shipping bottom=${spanTopBottom} <= 147mm`);
    approx(fitSpanTop.drawWidth / fitSpanTop.drawHeight, 70 / 140, 1e-6, '3-slot top shipping aspect');

    const spanBot = L.getSpanRect(8, 3);
    const spanBotSafe = L.getSafeContentRect(spanBot);
    const fitSpanBot = L.fitMediaToBox(70, 140, spanBotSafe.width, spanBotSafe.height, { paddingMm: SHIPPING_PAD });
    const spanBotY = spanBot.y + spanBotSafe.insetTop + fitSpanBot.offsetY;
    const spanBotBottom = spanBotY + fitSpanBot.drawHeight;
    assert(spanBotY >= 148.5 + SHIPPING_PAD - 1e-6, `3-slot bottom shipping y=${spanBotY}`);
    assert(spanBotBottom <= 292 - SHIPPING_PAD + 1e-6, `3-slot bottom shipping bottom=${spanBotBottom} <= 290.5mm`);

    // Middle 3-slot (slots 3,5,7) unchanged
    const spanMid = L.getSpanRect(3, 3);
    const spanMidSafe = L.getSafeContentRect(spanMid);
    const fitSpanMid = L.fitMediaToBox(70, 140, spanMidSafe.width, spanMidSafe.height, { paddingMm: SHIPPING_PAD });
    approx(fitSpanMid.drawHeight, 145.5, 1e-6, 'middle 3-slot tall shipping height unchanged');
  }

  // 15d. Synthetic QR stickers (single & packed 1..12) stay strictly inside safe content area on rows 1 & 6
  {
    const PT_TO_MM = 25.4 / 72;
    const syntheticPool = Array.from({ length: 12 }, (_, i) => ({
      id: String(i + 1).padStart(3, '0'),
      name: i === 4 ? '範例超長名稱測試客製化萌寵日常表情包精選完整第一彈' : `範例貼圖 ${String.fromCharCode(65 + i)}`
    }));

    // One-per-slot assignment includes contentRect matching getSafeContentRect
    const perSlot = L.assignItemsToSlots([1, 3, 12], syntheticPool.slice(0, 3));
    assert.equal(perSlot.assignments[0].contentRect.y, 5);
    approx(perSlot.assignments[0].contentRect.height, 44.5, 1e-6);
    assert.equal(perSlot.assignments[1].contentRect.y, 49.5);
    approx(perSlot.assignments[1].contentRect.height, 49.5, 1e-6);
    assert.equal(perSlot.assignments[2].contentRect.y, 247.5);
    approx(perSlot.assignments[2].contentRect.height, 44.5, 1e-6);

    // Packed mode across row 1 (slot 1), middle row (slot 3), and row 6 (slot 12)
    for (const slot of [1, 3, 12]) {
      for (const n of [1, 2, 3, 4, 5, 6, 8, 12]) {
        const plan = L.assignAllItemsToSingleSlot([slot], syntheticPool.slice(0, n));
        assert.equal(plan.ok, true);
        const asgn = plan.assignments[0];
        const { rect, contentRect, layout } = asgn;
        const pageSafeBox = { x: contentRect.x, y: contentRect.y, width: contentRect.width, height: contentRect.height };

        if (slot === 1) {
          assert.equal(contentRect.y, 5);
          approx(contentRect.y + contentRect.height, 49.5, 1e-6);
        } else if (slot === 12) {
          assert.equal(contentRect.y, 247.5);
          approx(contentRect.y + contentRect.height, 292, 1e-6);
        } else {
          assert.equal(contentRect.y, 49.5);
          approx(contentRect.y + contentRect.height, 99, 1e-6);
        }

        if (layout.header) {
          const pageHeader = {
            x: rect.x + layout.header.x,
            y: rect.y + contentRect.insetTop + layout.header.y,
            width: layout.header.width,
            height: layout.header.height
          };
          assert(rectInside(pageHeader, pageSafeBox), `slot=${slot} n=${n} header inside safe box`);
        }

        for (let i = 0; i < layout.tiles.length; i++) {
          const t = layout.tiles[i];
          const pageTile = {
            x: rect.x + t.x,
            y: rect.y + contentRect.insetTop + t.y,
            width: t.width,
            height: t.height
          };
          const pageQr = {
            x: rect.x + t.qrRect.x,
            y: rect.y + contentRect.insetTop + t.qrRect.y,
            width: t.qrRect.width,
            height: t.qrRect.height
          };
          const pageText = {
            x: rect.x + t.textRect.x,
            y: rect.y + contentRect.insetTop + t.textRect.y,
            width: t.textRect.width,
            height: t.textRect.height
          };
          assert(rectInside(pageTile, pageSafeBox), `slot=${slot} n=${n} tile ${i} inside safe box`);
          assert(rectInside(pageQr, pageSafeBox), `slot=${slot} n=${n} qr ${i} inside safe box`);
          assert(rectInside(pageText, pageSafeBox), `slot=${slot} n=${n} text ${i} inside safe box`);
          assert(!rectsOverlap(pageQr, pageText), `slot=${slot} n=${n} qr & text ${i} non-overlapping`);

          const titleH = t.typography.maxTitleLines * t.typography.titleFontPt * PT_TO_MM * 1.16;
          const idH = t.typography.idFontPt * PT_TO_MM * 1.15;
          assert(
            titleH + 0.4 + idH <= t.textRect.height + 0.05,
            `slot=${slot} n=${n} tile ${i} typography fits in ${t.textRect.height.toFixed(2)}mm`
          );
        }
      }
    }

    // 4-item packed cell: >= 18mm in middle row (no warning), < 18mm in row 1 & row 6 (triggers warning)
    const fourMid = L.assignAllItemsToSingleSlot([3], syntheticPool.slice(0, 4));
    assert.equal(fourMid.layout.qrSizeMm, 19.5);
    assert.equal(fourMid.qrTooSmall, false);
    assert.equal(fourMid.qrWarning, '');

    for (const edgeSlot of [1, 2, 11, 12]) {
      const fourEdge = L.assignAllItemsToSingleSlot([edgeSlot], syntheticPool.slice(0, 4));
      assert.equal(fourEdge.ok, true);
      assert.equal(fourEdge.layout.qrSizeMm, 17.5);
      assert.equal(fourEdge.qrTooSmall, true);
      assert(fourEdge.qrWarning.includes('QR 可能太小不好掃'));
    }
  }

  // 15e. Invalid inputs to getSafeContentRect
  assert.throws(() => L.getSafeContentRect(null), TypeError);
  assert.throws(() => L.getSafeContentRect(L.getSlotRect(1), 60), RangeError);
}

console.log('PASS: sticker-layout 12-slot coordinates, slot assignment, shortage warning, rotation/scaling/centering, 3-slot span validation, cut guides, packed single-cell default & titles (1-12), shipping label content-bounds crop & max fit, top/bottom row 5mm print-safe edge');
