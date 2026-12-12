(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StickerLayout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PAGE_WIDTH_MM = 210;
  const PAGE_HEIGHT_MM = 297;
  const COLS = 2;
  const ROWS = 6;
  const SLOT_COUNT = COLS * ROWS;
  const CELL_WIDTH_MM = PAGE_WIDTH_MM / COLS; // 105
  const CELL_HEIGHT_MM = PAGE_HEIGHT_MM / ROWS; // 49.5
  const EPS = 1e-9;

  function assertValidSlot(slotNumber) {
    if (!Number.isInteger(slotNumber) || slotNumber < 1 || slotNumber > SLOT_COUNT) {
      throw new RangeError(`格子編號必須為 1 到 ${SLOT_COUNT} 的整數，收到：${slotNumber}`);
    }
  }

  function toSlotSet(slots) {
    const out = new Set();
    if (!slots) return out;
    for (const s of slots) {
      if (Number.isInteger(s) && s >= 1 && s <= SLOT_COUNT) out.add(s);
    }
    return out;
  }

  function getSlotCoords(slotNumber) {
    assertValidSlot(slotNumber);
    const index = slotNumber - 1;
    return {
      slot: slotNumber,
      row: Math.floor(index / COLS),
      col: index % COLS
    };
  }

  function getSlotRect(slotNumber) {
    const { row, col } = getSlotCoords(slotNumber);
    return {
      slot: slotNumber,
      row,
      col,
      x: col * CELL_WIDTH_MM,
      y: row * CELL_HEIGHT_MM,
      width: CELL_WIDTH_MM,
      height: CELL_HEIGHT_MM
    };
  }

  function getSpanRect(startSlot, spanRows = 1) {
    assertValidSlot(startSlot);
    if (!Number.isInteger(spanRows) || spanRows < 1 || spanRows > ROWS) {
      throw new RangeError(`跨列數必須為 1 到 ${ROWS} 的整數，收到：${spanRows}`);
    }
    const { row, col } = getSlotCoords(startSlot);
    if (row + spanRows > ROWS) {
      throw new RangeError(`第 ${startSlot} 格往下不足 ${spanRows} 格`);
    }
    const slots = [];
    for (let i = 0; i < spanRows; i++) slots.push(startSlot + i * COLS);
    return {
      startSlot,
      spanRows,
      row,
      col,
      slots,
      x: col * CELL_WIDTH_MM,
      y: row * CELL_HEIGHT_MM,
      width: CELL_WIDTH_MM,
      height: CELL_HEIGHT_MM * spanRows
    };
  }

  function checkVerticalSpan(startSlot, spanRows = 3, occupiedSlots = [], allowedSlots = null) {
    if (!Number.isInteger(startSlot) || startSlot < 1 || startSlot > SLOT_COUNT) {
      return {
        ok: false,
        reason: 'invalid_slot',
        message: `格子編號需介於 1 至 ${SLOT_COUNT}。`,
        slots: []
      };
    }
    if (!Number.isInteger(spanRows) || spanRows < 1 || spanRows > ROWS) {
      return {
        ok: false,
        reason: 'invalid_span',
        message: `跨格數不合法：${spanRows}。`,
        slots: []
      };
    }
    const { row, col } = getSlotCoords(startSlot);
    if (row + spanRows > ROWS) {
      const maxStart = (ROWS - spanRows) * COLS + COLS;
      return {
        ok: false,
        reason: 'insufficient_rows',
        message: `從第 ${startSlot} 格往下不足 ${spanRows} 格（同一欄起點請選第 1–${maxStart} 格）。`,
        slots: []
      };
    }
    const slots = [];
    for (let i = 0; i < spanRows; i++) slots.push(startSlot + i * COLS);

    const occupiedSet = toSlotSet(occupiedSlots);
    const conflictSlots = slots.filter(s => occupiedSet.has(s));
    if (conflictSlots.length > 0) {
      return {
        ok: false,
        reason: 'occupied',
        conflictSlots,
        slots,
        message: `第 ${conflictSlots.join('、')} 格已被佔用，無法放置連續 ${spanRows} 格。`
      };
    }

    if (allowedSlots !== null && allowedSlots !== undefined) {
      const allowedSet = toSlotSet(allowedSlots);
      const missingSlots = slots.filter(s => !allowedSet.has(s));
      if (missingSlots.length > 0) {
        return {
          ok: false,
          reason: 'not_selected',
          missingSlots,
          slots,
          message: `需要同一欄連續 ${spanRows} 格均可用（缺少第 ${missingSlots.join('、')} 格）。`
        };
      }
    }

    return {
      ok: true,
      reason: null,
      message: '',
      startSlot,
      spanRows,
      slots,
      rect: {
        startSlot,
        spanRows,
        row,
        col,
        slots,
        x: col * CELL_WIDTH_MM,
        y: row * CELL_HEIGHT_MM,
        width: CELL_WIDTH_MM,
        height: CELL_HEIGHT_MM * spanRows
      }
    };
  }

  function validateVerticalSpanSlots(slotList, spanRows = 3, occupiedSlots = []) {
    if (!Array.isArray(slotList) || slotList.length !== spanRows) {
      return {
        ok: false,
        reason: 'wrong_count',
        message: `必須剛好指定 ${spanRows} 格。`,
        slots: Array.isArray(slotList) ? [...slotList] : []
      };
    }
    for (const s of slotList) {
      if (!Number.isInteger(s) || s < 1 || s > SLOT_COUNT) {
        return {
          ok: false,
          reason: 'invalid_slot',
          message: `包含無效格子編號：${s}。`,
          slots: [...slotList]
        };
      }
    }
    const sorted = [...new Set(slotList)].sort((a, b) => a - b);
    if (sorted.length !== spanRows) {
      return {
        ok: false,
        reason: 'duplicate_slots',
        message: '格子編號不可重複。',
        slots: sorted
      };
    }
    const coords = sorted.map(getSlotCoords);
    const firstCol = coords[0].col;
    if (coords.some(c => c.col !== firstCol)) {
      return {
        ok: false,
        reason: 'cross_column',
        message: `第 ${sorted.join('、')} 格跨欄了，直向 ${spanRows} 格必須位於同一欄。`,
        slots: sorted
      };
    }
    for (let i = 1; i < coords.length; i++) {
      if (coords[i].row !== coords[i - 1].row + 1) {
        return {
          ok: false,
          reason: 'non_consecutive',
          message: `第 ${sorted.join('、')} 格不是上下連續的 ${spanRows} 格。`,
          slots: sorted
        };
      }
    }
    return checkVerticalSpan(sorted[0], spanRows, occupiedSlots);
  }

  function assignItemsToSlots(selectedSlots, itemsToPlace, occupiedSlots = []) {
    const occupiedSet = toSlotSet(occupiedSlots);
    const normalizedSelected = [...toSlotSet(selectedSlots)].sort((a, b) => a - b);
    const availableSlots = normalizedSelected.filter(s => !occupiedSet.has(s));
    const list = Array.isArray(itemsToPlace) ? itemsToPlace : [];

    const pairCount = Math.min(availableSlots.length, list.length);
    const assignments = [];
    for (let i = 0; i < pairCount; i++) {
      const slot = availableSlots[i];
      assignments.push({
        slot,
        rect: getSlotRect(slot),
        item: list[i]
      });
    }

    const overflowCount = Math.max(0, list.length - availableSlots.length);
    const unassignedItems = list.slice(pairCount);
    const unusedSlots = availableSlots.slice(pairCount);
    const ok = overflowCount === 0;
    let warning = '';
    if (!ok) {
      warning = availableSlots.length === 0
        ? `已勾選 ${list.length} 組貼圖，但未選擇可用格子（不足 ${overflowCount} 格），請點選列印位置。`
        : `已勾選 ${list.length} 組貼圖，但只選了 ${availableSlots.length} 個可用格子（不足 ${overflowCount} 格），請多選格子或減少貼圖。`;
    }

    return {
      ok,
      assignments,
      overflowCount,
      unassignedItems,
      unusedSlots,
      availableSlots,
      warning
    };
  }

  function findNextAvailableSpan(spanRows = 1, occupiedSlots = []) {
    const occupiedSet = toSlotSet(occupiedSlots);
    for (let s = 1; s <= SLOT_COUNT; s++) {
      const res = checkVerticalSpan(s, spanRows, occupiedSet);
      if (res.ok) return res;
    }
    return null;
  }

  function fitMediaToBox(srcWidth, srcHeight, boxWidth, boxHeight, options = {}) {
    if (!(srcWidth > 0) || !(srcHeight > 0)) {
      throw new RangeError('來源寬高必須大於 0');
    }
    if (!(boxWidth > 0) || !(boxHeight > 0)) {
      throw new RangeError('目標格寬高必須大於 0');
    }
    const paddingMm = typeof options.paddingMm === 'number' && options.paddingMm >= 0
      ? options.paddingMm
      : 0;
    const allowRotate = options.allowRotate !== false;

    const availW = boxWidth - paddingMm * 2;
    const availH = boxHeight - paddingMm * 2;
    if (!(availW > 0) || !(availH > 0)) {
      throw new RangeError('內距過大，導致可用空間小於或等於 0');
    }

    const scaleUnrotated = Math.min(availW / srcWidth, availH / srcHeight);
    const scaleRotated = Math.min(availW / srcHeight, availH / srcWidth);
    const rotate = allowRotate && scaleRotated > scaleUnrotated + EPS;
    const scale = rotate ? scaleRotated : scaleUnrotated;
    const drawWidth = (rotate ? srcHeight : srcWidth) * scale;
    const drawHeight = (rotate ? srcWidth : srcHeight) * scale;
    const offsetX = (boxWidth - drawWidth) / 2;
    const offsetY = (boxHeight - drawHeight) / 2;

    return {
      rotate,
      angle: rotate ? 90 : 0,
      scale,
      scaleUnrotated,
      scaleRotated,
      drawWidth,
      drawHeight,
      offsetX,
      offsetY,
      boxWidth,
      boxHeight,
      paddingMm
    };
  }

  function computeCutGuideSegments(spans = []) {
    const segments = [];
    // Vertical center divider between column 0 and column 1
    segments.push({ x1: CELL_WIDTH_MM, y1: 0, x2: CELL_WIDTH_MM, y2: PAGE_HEIGHT_MM });

    // For each column, draw horizontal row boundaries unless strictly inside a multi-row span
    for (let col = 0; col < COLS; col++) {
      const x1 = col * CELL_WIDTH_MM;
      const x2 = x1 + CELL_WIDTH_MM;
      for (let r = 1; r < ROWS; r++) {
        const covered = spans.some(sp =>
          sp && sp.spanRows > 1 && sp.col === col && r > sp.row && r < sp.row + sp.spanRows
        );
        if (!covered) {
          const y = r * CELL_HEIGHT_MM;
          segments.push({ x1, y1: y, x2, y2: y });
        }
      }
    }
    return segments;
  }

  function chooseTitleFontSizePt(title) {
    const text = String(title || '').trim();
    // Weighted character length (wide CJK chars count as 1, ASCII ~0.6)
    let weight = 0;
    for (const ch of text) {
      weight += ch.charCodeAt(0) > 127 ? 1 : 0.6;
    }
    if (weight <= 10) return 12.5;
    if (weight <= 18) return 10.5;
    if (weight <= 28) return 9;
    return 8;
  }

  return {
    PAGE_WIDTH_MM,
    PAGE_HEIGHT_MM,
    COLS,
    ROWS,
    SLOT_COUNT,
    CELL_WIDTH_MM,
    CELL_HEIGHT_MM,
    getSlotCoords,
    getSlotRect,
    getSpanRect,
    checkVerticalSpan,
    validateVerticalSpanSlots,
    assignItemsToSlots,
    findNextAvailableSpan,
    fitMediaToBox,
    computeCutGuideSegments,
    chooseTitleFontSizePt
  };
});
