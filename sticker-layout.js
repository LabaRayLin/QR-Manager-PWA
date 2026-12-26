(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StickerLayout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PAGE_WIDTH_MM = 210;
  const PAGE_HEIGHT_MM = 297;
  const SIDE_MARGIN_MM = 25;
  const PRINTABLE_WIDTH_MM = PAGE_WIDTH_MM - SIDE_MARGIN_MM * 2; // 160
  const COLS = 2;
  const ROWS = 6;
  const SLOT_COUNT = COLS * ROWS;
  const CELL_WIDTH_MM = PRINTABLE_WIDTH_MM / COLS; // 80
  const CELL_HEIGHT_MM = PAGE_HEIGHT_MM / ROWS; // 49.5
  const PRINT_SAFE_EDGE_MM = 5;
  const MIN_RECOMMENDED_QR_MM = 18;
  const PACKED_BRAND_TEXT = "AINO'S DAD · 謝謝您的支持";
  const DEFAULT_QR_PACK_MODE = 'all-in-one';
  const DEFAULT_SHOW_CUT_GUIDES = true;
  const PAIRED_START_SLOTS = Object.freeze([1, 3, 5, 7, 9, 11]);
  const PT_TO_MM = 25.4 / 72;
  const EPS = 1e-9;
  const DEFAULT_WHITE_THRESHOLD = 245;
  const DEFAULT_CROP_MARGIN_RATIO = 0.015;

  function resolveStickerTitle(item) {
    const name = item && typeof item.name === 'string' ? item.name.trim() : '';
    if (name) return name;
    const id = item && item.id !== undefined && item.id !== null ? String(item.id).trim() : '';
    return id ? `專屬貼圖 ${id}` : '專屬貼圖';
  }

  function getAutoSelectSlotCount(packMode, itemCount) {
    const count = Math.max(0, Math.floor(Number(itemCount) || 0));
    if (count === 0) return 0;
    return packMode === 'all-in-one' ? 1 : Math.min(count, SLOT_COUNT);
  }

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
      x: SIDE_MARGIN_MM + col * CELL_WIDTH_MM,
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
      x: SIDE_MARGIN_MM + col * CELL_WIDTH_MM,
      y: row * CELL_HEIGHT_MM,
      width: CELL_WIDTH_MM,
      height: CELL_HEIGHT_MM * spanRows
    };
  }

  function getSafeContentRect(rect, safeEdgeMm = PRINT_SAFE_EDGE_MM) {
    if (
      !rect ||
      typeof rect.x !== 'number' ||
      typeof rect.y !== 'number' ||
      typeof rect.width !== 'number' ||
      typeof rect.height !== 'number'
    ) {
      throw new TypeError('rect 必須包含數值 x、y、width、height');
    }
    const safeEdge = typeof safeEdgeMm === 'number' && safeEdgeMm >= 0
      ? safeEdgeMm
      : PRINT_SAFE_EDGE_MM;
    const top = Math.max(rect.y, safeEdge);
    const bottom = Math.min(rect.y + rect.height, PAGE_HEIGHT_MM - safeEdge);
    const height = bottom - top;
    if (!(height > 0)) {
      throw new RangeError('上下安全邊過大，導致可用內容高度小於或等於 0');
    }
    return {
      x: rect.x,
      y: top,
      width: rect.width,
      height,
      insetTop: top - rect.y,
      insetBottom: (rect.y + rect.height) - bottom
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
        x: SIDE_MARGIN_MM + col * CELL_WIDTH_MM,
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
      const rect = getSlotRect(slot);
      assignments.push({
        slot,
        rect,
        contentRect: getSafeContentRect(rect),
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

  function isContentPixel(rgba, offset, whiteThreshold) {
    const a = rgba[offset + 3];
    if (a === 0) return false;
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const effectiveLuma = a === 255 ? luma : 255 - ((255 - luma) * a) / 255;
    return effectiveLuma < whiteThreshold;
  }

  function detectContentBounds(rgba, width, height, options = {}) {
    const w = Math.floor(Number(width));
    const h = Math.floor(Number(height));
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      throw new RangeError('影像寬高必須為大於 0 的整數');
    }
    if (!rgba || typeof rgba.length !== 'number' || rgba.length < w * h * 4) {
      throw new RangeError('像素資料長度不足');
    }

    const whiteThreshold =
      typeof options.whiteThreshold === 'number' &&
      options.whiteThreshold >= 0 &&
      options.whiteThreshold <= 255
        ? options.whiteThreshold
        : DEFAULT_WHITE_THRESHOLD;
    const marginRatio =
      typeof options.marginRatio === 'number' && options.marginRatio >= 0
        ? options.marginRatio
        : DEFAULT_CROP_MARGIN_RATIO;
    const minMarginPx =
      typeof options.minMarginPx === 'number' && options.minMarginPx >= 0
        ? Math.floor(options.minMarginPx)
        : (marginRatio > 0 ? 1 : 0);

    const rowStride = w * 4;

    let minY = -1;
    for (let y = 0; y < h; y++) {
      const rowStart = y * rowStride;
      for (let x = 0; x < w; x++) {
        if (isContentPixel(rgba, rowStart + x * 4, whiteThreshold)) {
          minY = y;
          break;
        }
      }
      if (minY !== -1) break;
    }

    if (minY === -1) {
      return {
        hasContent: false,
        cropped: false,
        x: 0,
        y: 0,
        width: w,
        height: h,
        contentX: 0,
        contentY: 0,
        contentWidth: 0,
        contentHeight: 0,
        sourceWidth: w,
        sourceHeight: h
      };
    }

    let maxY = minY;
    for (let y = h - 1; y > minY; y--) {
      const rowStart = y * rowStride;
      let found = false;
      for (let x = 0; x < w; x++) {
        if (isContentPixel(rgba, rowStart + x * 4, whiteThreshold)) {
          maxY = y;
          found = true;
          break;
        }
      }
      if (found) break;
    }

    let minX = w - 1;
    for (let y = minY; y <= maxY; y++) {
      const rowStart = y * rowStride;
      for (let x = 0; x < minX; x++) {
        if (isContentPixel(rgba, rowStart + x * 4, whiteThreshold)) {
          minX = x;
          break;
        }
      }
      if (minX === 0) break;
    }

    let maxX = minX;
    for (let y = minY; y <= maxY; y++) {
      const rowStart = y * rowStride;
      for (let x = w - 1; x > maxX; x--) {
        if (isContentPixel(rgba, rowStart + x * 4, whiteThreshold)) {
          maxX = x;
          break;
        }
      }
      if (maxX === w - 1) break;
    }

    const contentWidth = maxX - minX + 1;
    const contentHeight = maxY - minY + 1;
    const padPx = marginRatio > 0
      ? Math.max(minMarginPx, Math.ceil(Math.max(contentWidth, contentHeight) * marginRatio))
      : minMarginPx;

    const cropX = Math.max(0, minX - padPx);
    const cropY = Math.max(0, minY - padPx);
    const cropRight = Math.min(w, maxX + 1 + padPx);
    const cropBottom = Math.min(h, maxY + 1 + padPx);
    const cropWidth = cropRight - cropX;
    const cropHeight = cropBottom - cropY;
    const cropped = cropX > 0 || cropY > 0 || cropWidth < w || cropHeight < h;

    return {
      hasContent: true,
      cropped,
      x: cropX,
      y: cropY,
      width: cropWidth,
      height: cropHeight,
      contentX: minX,
      contentY: minY,
      contentWidth,
      contentHeight,
      sourceWidth: w,
      sourceHeight: h
    };
  }

  function computeCutGuideSegments(spans = []) {
    const segments = [];
    // Vertical divider(s) between columns, strictly within printable area
    for (let col = 1; col < COLS; col++) {
      const x = SIDE_MARGIN_MM + col * CELL_WIDTH_MM;
      segments.push({ x1: x, y1: 0, x2: x, y2: PAGE_HEIGHT_MM });
    }

    // For each column, draw horizontal row boundaries unless strictly inside a multi-row span
    for (let col = 0; col < COLS; col++) {
      const x1 = SIDE_MARGIN_MM + col * CELL_WIDTH_MM;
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

  function getTextWeight(text) {
    const str = String(text || '').trim();
    let weight = 0;
    for (const ch of str) {
      weight += ch.charCodeAt(0) > 127 ? 1 : 0.6;
    }
    return weight;
  }

  function chooseTitleFontSizePt(title) {
    const weight = getTextWeight(title);
    if (weight <= 10) return 12.5;
    if (weight <= 18) return 10.5;
    if (weight <= 28) return 9;
    return 8;
  }

  function choosePackedTypography(title, textWidthMm, textHeightMm) {
    const safeW = Math.max(1, Number(textWidthMm) || 1);
    const safeH = Math.max(1, Number(textHeightMm) || 1);
    const weight = Math.max(1, getTextWeight(title));

    let baseIdFontPt = 5.2;
    if (safeW >= 35) baseIdFontPt = 7;
    else if (safeW >= 22) baseIdFontPt = 6.2;
    else if (safeW >= 16) baseIdFontPt = 5.6;

    const blockGap = safeH >= 14 ? 0.6 : 0.4;

    let maxTitlePt = 6;
    if (safeW >= 40 && safeH >= 25) maxTitlePt = 12.5;
    else if (safeW >= 30) maxTitlePt = 8;
    else if (safeW >= 22) maxTitlePt = 7;
    else if (safeW >= 16) maxTitlePt = 6.5;

    const minTitlePt = 4.5;
    let chosenPt = minTitlePt;
    let chosenIdPt = Math.max(minTitlePt, Math.min(baseIdFontPt, chosenPt));
    let chosenMaxLines = 1;

    for (let pt = maxTitlePt; pt >= minTitlePt - EPS; pt -= 0.5) {
      const roundedPt = Math.round(pt * 10) / 10;
      const candidateIdPt = Math.max(minTitlePt, Math.min(baseIdFontPt, roundedPt));
      const idLineH = candidateIdPt * PT_TO_MM * 1.2;
      const lineH = roundedPt * PT_TO_MM * 1.18;
      const rawAvailTitleH = safeH - idLineH - blockGap;
      const availTitleH = Math.max(lineH, rawAvailTitleH);
      const charW = roundedPt * PT_TO_MM;
      const charsPerLine = Math.max(1, Math.floor(safeW / charW));
      const neededLines = Math.max(1, Math.ceil(weight / charsPerLine));
      const maxLines = Math.max(1, Math.floor((availTitleH + EPS) / lineH));
      chosenPt = roundedPt;
      chosenIdPt = candidateIdPt;
      chosenMaxLines = maxLines;
      if (rawAvailTitleH + EPS >= lineH && neededLines <= maxLines) {
        break;
      }
    }

    return {
      titleFontPt: chosenPt,
      idFontPt: chosenIdPt,
      maxTitleLines: chosenMaxLines
    };
  }

  function comparePackedCandidates(a, b) {
    if (!b) return 1;
    if (Math.abs(a.qrSizeMm - b.qrSizeMm) > 0.05) {
      return a.qrSizeMm - b.qrSizeMm;
    }
    if (a.wasted !== b.wasted) {
      return b.wasted - a.wasted; // fewer empty grid cells is better
    }
    if (a.rows !== b.rows) {
      return b.rows - a.rows; // fewer rows is cleaner
    }
    return a.textArea - b.textArea;
  }

  function computePackedCellLayout(itemsToPack, options = {}) {
    const list = Array.isArray(itemsToPack) ? itemsToPack : [];
    const count = list.length;
    const cellWidthMm = typeof options.cellWidthMm === 'number' && options.cellWidthMm > 0
      ? options.cellWidthMm
      : CELL_WIDTH_MM;
    const cellHeightMm = typeof options.cellHeightMm === 'number' && options.cellHeightMm > 0
      ? options.cellHeightMm
      : CELL_HEIGHT_MM;
    const minRecommendedQrMm = typeof options.minRecommendedQrMm === 'number' && options.minRecommendedQrMm > 0
      ? options.minRecommendedQrMm
      : MIN_RECOMMENDED_QR_MM;
    const brandText = typeof options.brandText === 'string' && options.brandText.trim()
      ? options.brandText.trim()
      : PACKED_BRAND_TEXT;

    if (count === 0) {
      return {
        count: 0,
        cols: 0,
        rows: 0,
        arrangement: 'empty',
        qrSizeMm: 0,
        minRecommendedQrMm,
        qrTooSmall: false,
        qrWarning: '',
        cellWidthMm,
        cellHeightMm,
        header: null,
        tiles: []
      };
    }

    if (count === 1) {
      const padX = Math.min(4.5, cellWidthMm * 0.08);
      const padY = Math.min(3.5, cellHeightMm * 0.1);
      const innerW = cellWidthMm - padX * 2;
      const innerH = cellHeightMm - padY * 2;
      const qrTextGap = Math.min(3.5, innerW * 0.06);
      const qrSizeMm = Math.floor((Math.min(38, innerH, innerW * 0.45) + EPS) * 10) / 10;
      const qrRect = {
        x: padX + innerW - qrSizeMm,
        y: padY + (innerH - qrSizeMm) / 2,
        width: qrSizeMm,
        height: qrSizeMm
      };
      const textRect = {
        x: padX,
        y: padY,
        width: innerW - qrSizeMm - qrTextGap,
        height: innerH
      };
      const item = list[0];
      const titleText = resolveStickerTitle(item);
      const qrTooSmall = qrSizeMm < minRecommendedQrMm - EPS;
      return {
        count: 1,
        cols: 1,
        rows: 1,
        arrangement: 'horizontal',
        qrSizeMm,
        minRecommendedQrMm,
        qrTooSmall,
        qrWarning: qrTooSmall
          ? `每張 QR 邊長約 ${qrSizeMm.toFixed(1)} mm（小於 ${minRecommendedQrMm} mm），QR 可能太小不好掃，輸出前需再次確認。`
          : '',
        cellWidthMm,
        cellHeightMm,
        header: null,
        tiles: [
          {
            index: 0,
            row: 0,
            col: 0,
            item,
            title: titleText,
            x: padX,
            y: padY,
            width: innerW,
            height: innerH,
            qrRect,
            textRect,
            typography: {
              titleFontPt: chooseTitleFontSizePt(titleText),
              idFontPt: 8,
              maxTitleLines: 3
            }
          }
        ]
      };
    }

    const padX = Math.min(2.5, cellWidthMm * 0.05);
    const padY = Math.min(2.0, cellHeightMm * 0.06);
    const headerHeight = 3.0;
    const headerGap = 1.0;
    const header = {
      x: padX,
      y: padY,
      width: cellWidthMm - padX * 2,
      height: headerHeight,
      text: brandText,
      fontSizePt: 6.5
    };
    const gridX = padX;
    const gridY = padY + headerHeight + headerGap;
    const gridW = cellWidthMm - padX * 2;
    const gridH = cellHeightMm - padY - gridY;

    const maxRows = Math.min(count, Math.max(4, Math.ceil(Math.sqrt(count))));
    let best = null;

    for (let rows = 1; rows <= maxRows; rows++) {
      const cols = Math.ceil(count / rows);
      const gapX = cols <= 2 ? 2.5 : (cols <= 4 ? 1.8 : 1.2);
      const gapY = rows === 1 ? 0 : (rows === 2 ? 1.5 : 1.0);
      const tileW = (gridW - gapX * (cols - 1)) / cols;
      const tileH = (gridH - gapY * (rows - 1)) / rows;
      if (tileW <= 1 || tileH <= 1) continue;

      const wasted = cols * rows - count;

      // Candidate A: vertical (QR on top, name + ID below)
      const vGap = tileH >= 30 ? 1.0 : 0.6;
      const minTextH = tileH >= 35 ? (tileW >= 28 ? 10.8 : 9.8) : (tileH >= 18 ? 7.2 : Math.min(5.2, tileH * 0.42));
      const availQrH = tileH - minTextH - vGap;
      if (availQrH > 1) {
        const qrSizeV = Math.floor((Math.min(tileW, availQrH) + EPS) * 10) / 10;
        if (qrSizeV > 0) {
          const candV = {
            cols,
            rows,
            arrangement: 'vertical',
            gapX,
            gapY,
            tileW,
            tileH,
            qrTextGap: vGap,
            qrSizeMm: qrSizeV,
            wasted,
            textArea: tileW * (tileH - qrSizeV - vGap)
          };
          if (comparePackedCandidates(candV, best) > 0) best = candV;
        }
      }

      // Candidate B: horizontal (name + ID on left, QR on right)
      const hGap = tileW >= 35 ? 1.5 : (tileW >= 25 ? 1.2 : 0.8);
      const minTextW = Math.max(tileW >= 28 ? 13.5 : Math.min(8.5, tileW * 0.45), tileW * 0.42);
      const availQrW = tileW - minTextW - hGap;
      if (availQrW > 1) {
        const qrSizeH = Math.floor((Math.min(availQrW, tileH) + EPS) * 10) / 10;
        if (qrSizeH > 0) {
          const candH = {
            cols,
            rows,
            arrangement: 'horizontal',
            gapX,
            gapY,
            tileW,
            tileH,
            qrTextGap: hGap,
            qrSizeMm: qrSizeH,
            wasted,
            textArea: (tileW - qrSizeH - hGap) * tileH
          };
          if (comparePackedCandidates(candH, best) > 0) best = candH;
        }
      }
    }

    // Fallback for extremely high counts
    if (!best) {
      const rows = Math.max(1, Math.ceil(Math.sqrt(count * (gridH / gridW))));
      const cols = Math.ceil(count / rows);
      const gapX = 0.6;
      const gapY = rows > 1 ? 0.6 : 0;
      const tileW = Math.max(1, (gridW - gapX * (cols - 1)) / cols);
      const tileH = Math.max(1, (gridH - gapY * (rows - 1)) / rows);
      const qrTextGap = 0.4;
      const qrSizeMm = Math.max(0.5, Math.floor((Math.min(tileW, tileH * 0.55) + EPS) * 10) / 10);
      best = {
        cols,
        rows,
        arrangement: 'vertical',
        gapX,
        gapY,
        tileW,
        tileH,
        qrTextGap,
        qrSizeMm,
        wasted: cols * rows - count,
        textArea: tileW * Math.max(0.5, tileH - qrSizeMm - qrTextGap)
      };
    }

    const tiles = [];
    for (let i = 0; i < count; i++) {
      const item = list[i];
      const row = Math.floor(i / best.cols);
      const col = i % best.cols;
      const x = gridX + col * (best.tileW + best.gapX);
      const y = gridY + row * (best.tileH + best.gapY);
      const width = best.tileW;
      const height = best.tileH;

      let qrRect;
      let textRect;
      if (best.arrangement === 'vertical') {
        qrRect = {
          x: x + (width - best.qrSizeMm) / 2,
          y,
          width: best.qrSizeMm,
          height: best.qrSizeMm
        };
        textRect = {
          x,
          y: y + best.qrSizeMm + best.qrTextGap,
          width,
          height: height - best.qrSizeMm - best.qrTextGap
        };
      } else {
        qrRect = {
          x: x + width - best.qrSizeMm,
          y: y + (height - best.qrSizeMm) / 2,
          width: best.qrSizeMm,
          height: best.qrSizeMm
        };
        textRect = {
          x,
          y,
          width: width - best.qrSizeMm - best.qrTextGap,
          height
        };
      }

      const titleText = resolveStickerTitle(item);
      tiles.push({
        index: i,
        row,
        col,
        item,
        title: titleText,
        x,
        y,
        width,
        height,
        qrRect,
        textRect,
        typography: choosePackedTypography(titleText, textRect.width, textRect.height)
      });
    }

    const qrTooSmall = best.qrSizeMm < minRecommendedQrMm - EPS;
    const qrWarning = qrTooSmall
      ? `同一格塞入 ${count} 組貼圖時，每張 QR 邊長約 ${best.qrSizeMm.toFixed(1)} mm（小於 ${minRecommendedQrMm} mm），QR 可能太小不好掃，輸出前需再次確認。`
      : '';

    return {
      count,
      cols: best.cols,
      rows: best.rows,
      arrangement: best.arrangement,
      qrSizeMm: best.qrSizeMm,
      minRecommendedQrMm,
      qrTooSmall,
      qrWarning,
      cellWidthMm,
      cellHeightMm,
      header,
      tiles
    };
  }

  function assignAllItemsToSingleSlot(selectedSlots, itemsToPlace, occupiedSlots = [], options = {}) {
    const occupiedSet = toSlotSet(occupiedSlots);
    const normalizedSelected = [...toSlotSet(selectedSlots)].sort((a, b) => a - b);
    const availableSlots = normalizedSelected.filter(s => !occupiedSet.has(s));
    const list = Array.isArray(itemsToPlace) ? itemsToPlace : [];

    if (list.length === 0) {
      return {
        ok: true,
        reason: null,
        targetSlot: availableSlots.length > 0 ? availableSlots[0] : null,
        extraSelectedSlots: availableSlots.slice(1),
        availableSlots,
        assignments: [],
        layout: null,
        warning: '',
        usedSmallestSlotNote: '',
        qrTooSmall: false,
        qrWarning: ''
      };
    }

    if (normalizedSelected.length === 0) {
      const layout = computePackedCellLayout(list, options);
      return {
        ok: false,
        reason: 'no_slot_selected',
        targetSlot: null,
        extraSelectedSlots: [],
        availableSlots: [],
        assignments: [],
        layout,
        warning: `已勾選 ${list.length} 組貼圖（同一格模式），但尚未選擇任何格子，請點選右側要放置的格子。`,
        usedSmallestSlotNote: '',
        qrTooSmall: layout.qrTooSmall,
        qrWarning: layout.qrWarning
      };
    }

    const targetSlot = normalizedSelected[0];
    const targetRect = getSlotRect(targetSlot);
    const contentRect = getSafeContentRect(targetRect, options.safeEdgeMm);
    const layoutOptions = { ...options };
    if (typeof layoutOptions.cellWidthMm !== 'number') layoutOptions.cellWidthMm = contentRect.width;
    if (typeof layoutOptions.cellHeightMm !== 'number') layoutOptions.cellHeightMm = contentRect.height;
    const layout = computePackedCellLayout(list, layoutOptions);

    if (occupiedSet.has(targetSlot)) {
      return {
        ok: false,
        reason: 'target_occupied',
        targetSlot,
        extraSelectedSlots: normalizedSelected.slice(1),
        availableSlots,
        assignments: [],
        layout,
        warning: `目標第 ${targetSlot} 格已被寄件單佔用，請改選其他空格或先移出該格寄件單。`,
        usedSmallestSlotNote: '',
        qrTooSmall: layout.qrTooSmall,
        qrWarning: layout.qrWarning
      };
    }

    const extraSelectedSlots = availableSlots.slice(1);
    const usedSmallestSlotNote = extraSelectedSlots.length > 0
      ? `已選多格（第 ${availableSlots.join('、')} 格），同一格模式僅使用格號最小的第 ${targetSlot} 格，其餘留白。`
      : '';

    return {
      ok: true,
      reason: null,
      targetSlot,
      extraSelectedSlots,
      availableSlots,
      assignments: [
        {
          slot: targetSlot,
          rect: targetRect,
          contentRect,
          items: list,
          layout
        }
      ],
      layout,
      warning: '',
      usedSmallestSlotNote,
      qrTooSmall: layout.qrTooSmall,
      qrWarning: layout.qrWarning
    };
  }

  function assessQrScanSafety(items, qrPlan, packMode, occupiedSlots = []) {
    const list = Array.isArray(items) ? items : [];
    const count = list.length;
    const qrSizeMm = qrPlan && qrPlan.layout && typeof qrPlan.layout.qrSizeMm === 'number'
      ? qrPlan.layout.qrSizeMm
      : 0;
    if (packMode !== 'all-in-one' || !qrPlan || !qrPlan.qrTooSmall) {
      return {
        safe: true,
        count,
        qrSizeMm,
        suggestedSlot: null
      };
    }
    const occupiedSet = toSlotSet(occupiedSlots);
    let suggestedSlot = null;
    for (let s = 1; s <= SLOT_COUNT; s++) {
      if (occupiedSet.has(s)) continue;
      const trial = assignAllItemsToSingleSlot([s], list, occupiedSet);
      if (trial.ok && !trial.qrTooSmall && trial.layout && trial.layout.qrSizeMm >= MIN_RECOMMENDED_QR_MM - EPS) {
        suggestedSlot = s;
        break;
      }
    }
    return {
      safe: false,
      count,
      qrSizeMm,
      suggestedSlot
    };
  }

  function isValidPairedStartSlot(slotNumber) {
    return Number.isInteger(slotNumber) && PAIRED_START_SLOTS.includes(slotNumber);
  }

  function getPairedSlotCapacity(startSlot) {
    if (!isValidPairedStartSlot(startSlot)) {
      throw new RangeError(`起始格位必須為 ${PAIRED_START_SLOTS.join('、')} 之一，收到：${startSlot}`);
    }
    return (SLOT_COUNT - startSlot + 1) / COLS;
  }

  function planPairedAssignments(startSlot, pairs, options = {}) {
    const list = Array.isArray(pairs) ? pairs : [];
    if (!isValidPairedStartSlot(startSlot)) {
      return {
        ok: false,
        reason: 'invalid_start_slot',
        startSlot,
        maxPairs: 0,
        placements: [],
        overflowPairs: list.map((pair, pairIndex) => ({ pairIndex, pair, reason: 'invalid_start_slot' })),
        overflowCount: list.length,
        blockedPairs: [],
        blockedCount: 0,
        warning: `起始格位必須為第 ${PAIRED_START_SLOTS.join('、')} 格。`
      };
    }

    const maxPairs = getPairedSlotCapacity(startSlot);
    const occupiedSet = toSlotSet(options.occupiedSlots);
    const placements = [];
    const overflowPairs = [];
    const blockedPairs = [];

    for (let i = 0; i < list.length; i++) {
      const pair = list[i] || {};
      const shippingSlot = startSlot + i * COLS;
      const qrSlot = shippingSlot + 1;

      if (shippingSlot > SLOT_COUNT || qrSlot > SLOT_COUNT) {
        overflowPairs.push({ pairIndex: i, pair, reason: 'overflow' });
        continue;
      }

      const hasShipping = pair.shipping !== null && pair.shipping !== undefined;
      const hasQr = pair.qr !== null && pair.qr !== undefined;
      const conflictSlots = [];
      if (hasShipping && occupiedSet.has(shippingSlot)) conflictSlots.push(shippingSlot);
      if (hasQr && occupiedSet.has(qrSlot)) conflictSlots.push(qrSlot);

      if (conflictSlots.length > 0) {
        blockedPairs.push({
          pairIndex: i,
          pair,
          shippingSlot,
          qrSlot,
          conflictSlots,
          reason: 'occupied'
        });
        continue;
      }

      const shippingRect = getSlotRect(shippingSlot);
      const qrRect = getSlotRect(qrSlot);
      placements.push({
        pairIndex: i,
        shippingSlot,
        qrSlot,
        shipping: hasShipping ? pair.shipping : null,
        qr: hasQr ? pair.qr : null,
        shippingRect,
        shippingContentRect: getSafeContentRect(shippingRect, options.safeEdgeMm),
        qrRect,
        qrContentRect: getSafeContentRect(qrRect, options.safeEdgeMm)
      });
    }

    let ok = true;
    let reason = null;
    let warning = '';

    if (overflowPairs.length > 0 && blockedPairs.length > 0) {
      ok = false;
      reason = 'overflow_and_occupied';
      const conflicts = [...new Set(blockedPairs.flatMap(b => b.conflictSlots))].sort((a, b) => a - b);
      warning = `從第 ${startSlot} 格起最多可排 ${maxPairs} 組，本次有 ${list.length} 組：第 ${conflicts.join('、')} 格已有內容未覆蓋，另有 ${overflowPairs.length} 組超出範圍未排入。`;
    } else if (overflowPairs.length > 0) {
      ok = false;
      reason = 'overflow';
      warning = `從第 ${startSlot} 格起剩餘 ${maxPairs} 組位置（第 ${startSlot}–${SLOT_COUNT} 格），本次共有 ${list.length} 組，已排入前 ${placements.length} 組；超出 ${overflowPairs.length} 組未排入，且未覆蓋其他格位。`;
    } else if (blockedPairs.length > 0) {
      ok = false;
      reason = 'occupied';
      const conflicts = [...new Set(blockedPairs.flatMap(b => b.conflictSlots))].sort((a, b) => a - b);
      warning = `第 ${conflicts.join('、')} 格已有內容，已保留原格位不覆蓋，另有 ${blockedPairs.length} 組未排入。`;
    }

    return {
      ok,
      reason,
      startSlot,
      maxPairs,
      placements,
      overflowPairs,
      overflowCount: overflowPairs.length,
      blockedPairs,
      blockedCount: blockedPairs.length,
      warning
    };
  }

  return {
    PAGE_WIDTH_MM,
    PAGE_HEIGHT_MM,
    SIDE_MARGIN_MM,
    PRINTABLE_WIDTH_MM,
    COLS,
    ROWS,
    SLOT_COUNT,
    CELL_WIDTH_MM,
    CELL_HEIGHT_MM,
    PRINT_SAFE_EDGE_MM,
    MIN_RECOMMENDED_QR_MM,
    PACKED_BRAND_TEXT,
    DEFAULT_QR_PACK_MODE,
    DEFAULT_SHOW_CUT_GUIDES,
    PAIRED_START_SLOTS,
    DEFAULT_WHITE_THRESHOLD,
    DEFAULT_CROP_MARGIN_RATIO,
    resolveStickerTitle,
    getAutoSelectSlotCount,
    isValidPairedStartSlot,
    getPairedSlotCapacity,
    planPairedAssignments,
    getSlotCoords,
    getSlotRect,
    getSpanRect,
    getSafeContentRect,
    checkVerticalSpan,
    validateVerticalSpanSlots,
    assignItemsToSlots,
    assignAllItemsToSingleSlot,
    assessQrScanSafety,
    computePackedCellLayout,
    findNextAvailableSpan,
    fitMediaToBox,
    detectContentBounds,
    computeCutGuideSegments,
    chooseTitleFontSizePt,
    choosePackedTypography
  };
});
