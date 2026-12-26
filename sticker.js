import * as pdfjs from './vendor/pdfjs/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.mjs', import.meta.url).href;

const L = globalThis.StickerLayout;
const Pdf = globalThis.A4Pdf;
const CELL_SIZE_TEXT = `${L.CELL_WIDTH_MM} × ${L.CELL_HEIGHT_MM} mm`;
const SPAN3_SIZE_TEXT = `${L.CELL_WIDTH_MM} × ${L.CELL_HEIGHT_MM * 3} mm`;
const SHIPPING_PADDING_MM = 1.5;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const TARGET_PDF_SCALE = 4.2; // ~302 dpi (72pt * 4.2)
const MAX_CANVAS_EDGE = 4200;
const PDF_TEXT_DPI = 300;
const PDF_PX_PER_MM = PDF_TEXT_DPI / 25.4;
const PDF_FONT_FAMILY = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", system-ui, sans-serif';

const cssLink = document.createElement('link');
cssLink.rel = 'stylesheet';
cssLink.href = 'sticker.css';
document.head.append(cssLink);

const stickerButton = document.createElement('button');
stickerButton.id = 'stickerButton';
stickerButton.type = 'button';
stickerButton.className = 'secondary';
stickerButton.textContent = '貼紙 12 格（A4 2×6）';
const anchorButton = document.getElementById('letterButton') || document.getElementById('sheet');
anchorButton.after(stickerButton);

const dialog = document.createElement('dialog');
dialog.id = 'stickerDialog';
dialog.innerHTML = `
  <h2>貼紙 12 格排版（A4 2×6）</h2>
  <p class="sticker-subtitle">A4 直式、左右各留 ${L.SIDE_MARGIN_MM} mm 不可用邊界，共 ${L.SLOT_COUNT} 格（每格 ${CELL_SIZE_TEXT}；第 1／${L.ROWS} 列上下各內縮 ${L.PRINT_SAFE_EDGE_MM} mm 列印安全邊）。可將感謝回函 QR 貼紙與蝦皮寄件單排在同一張 A4，未選取的格子留白，方便沿用已用過一半的貼紙紙。</p>
  <div class="sticker-layout">
    <div class="sticker-left">
      <section class="sticker-panel">
        <div class="sticker-panel-head">
          <h3>1. 感謝回函 QR 貼紙</h3>
          <span id="stickerQrCount" class="sticker-badge">已勾選 0 組</span>
        </div>
        <div class="sticker-span-options sticker-pack-options" role="radiogroup" aria-label="QR 貼紙排法">
          <label class="sticker-radio"><input type="radio" name="stickerQrPackMode" value="all-in-one" checked><span>勾選的貼圖全塞同一格（預設，選多格時取格號最小那格）</span></label>
          <label class="sticker-radio"><input type="radio" name="stickerQrPackMode" value="one-per-slot"><span>每張貼圖一格</span></label>
        </div>
        <label>搜尋貼圖<input id="stickerQrSearch" placeholder="編號或名稱"></label>
        <div id="stickerQrChoices"></div>
      </section>

      <section class="sticker-panel">
        <div class="sticker-panel-head">
          <h3>2. 蝦皮寄件單 PDF（選用）</h3>
          <span id="stickerShippingCount" class="sticker-badge">0 張</span>
        </div>
        <div class="sticker-shipping-controls">
          <label class="file-button">匯入蝦皮寄件單 PDF<input id="stickerPdfFile" type="file" accept="application/pdf,.pdf" multiple hidden></label>
          <button id="stickerAutoPlace" type="button" class="secondary">自動填入空格</button>
          <button id="stickerClearShipping" type="button" class="secondary">清除寄件單</button>
        </div>
        <div class="sticker-span-options" role="radiogroup" aria-label="寄件單佔格尺寸">
          <label class="sticker-radio"><input type="radio" name="stickerShippingSpan" value="1" checked><span>縮進 1 格（${CELL_SIZE_TEXT}，直式自動旋轉 90° 放到最大）</span></label>
          <label class="sticker-radio"><input type="radio" name="stickerShippingSpan" value="3"><span>佔直向連續 3 格（同一欄上下 3 格，約 ${SPAN3_SIZE_TEXT}，等比例放到最大）</span></label>
        </div>
        <p class="hint">支援多頁 PDF，每頁算一張寄件單；僅在本機瀏覽器轉高解析圖，不上傳、不存入本機儲存。</p>
        <div id="stickerShippingList"></div>
      </section>
    </div>

    <div class="sticker-right">
      <section class="sticker-panel">
        <div class="sticker-panel-head">
          <h3>3. 選擇 12 格列印位置（由左到右、由上到下）</h3>
          <span id="stickerSlotSummary" class="sticker-badge">已選 0 格</span>
        </div>
        <div id="stickerModeBanner"></div>
        <div class="sticker-paired-bar">
          <label class="sticker-start-select">起始格位
            <select id="stickerStartSlot" aria-label="成對排入起始格位">
              <option value="1" selected>第 1 格（第 1 列：1–12）</option>
              <option value="3">第 3 格（第 2 列：3–12）</option>
              <option value="5">第 5 格（第 3 列：5–12）</option>
              <option value="7">第 7 格（第 4 列：7–12）</option>
              <option value="9">第 9 格（第 5 列：9–12）</option>
              <option value="11">第 11 格（第 6 列：11–12）</option>
            </select>
          </label>
          <button id="stickerPairedFill" type="button">成對排入（左寄件單＋右 QR）</button>
        </div>
        <div class="sticker-grid-toolbar">
          <div class="sticker-grid-toolbar-btns">
            <button id="stickerSelectAll" type="button" class="secondary">全選</button>
            <button id="stickerClearSlots" type="button" class="secondary">清除</button>
          </div>
          <span id="stickerGridHint" class="hint">同一格模式：全部勾選貼圖會塞進選定的 1 格；選多格時只使用格號最小那格</span>
        </div>
        <div id="stickerGrid" role="group" aria-label="12 格貼紙位置"></div>
        <div class="sticker-options-row">
          <label class="sticker-check-inline"><input id="stickerCutGuides" type="checkbox" ${L.DEFAULT_SHOW_CUT_GUIDES !== false ? 'checked' : ''}><span>印裁切輔助線（細淺灰線）</span></label>
        </div>
        <p id="stickerPackNote" class="sticker-pack-note" hidden></p>
        <div id="stickerWarning" class="sticker-warning" role="status" aria-live="polite" hidden></div>
        <p id="stickerStatus" role="status" aria-live="polite"></p>
        <p id="stickerError" role="alert"></p>
      </section>
    </div>
  </div>
  <div class="actions">
    <button id="downloadStickerPdf" type="button">下載 A4 PDF</button>
    <button id="previewSticker" type="button" class="secondary">預覽貼紙 A4／列印</button>
    <button id="closeSticker" type="button" class="secondary">關閉</button>
  </div>
`;
document.body.append(dialog);

const el = id => dialog.querySelector('#' + id);

let selectedQrIds = [];
let selectedQrSlots = new Set();
let qrSlotsAutoInitialized = false;
let pairedQrSlots = new Set();
let qrPackMode = L.DEFAULT_QR_PACK_MODE || 'all-in-one';
let startSlot = L.PAIRED_START_SLOTS ? L.PAIRED_START_SLOTS[0] : 1;
let shippingLabels = [];
let nextLabelUid = 1;
let placingLabelUid = null;
let defaultShippingSpan = 1;
let importingPdf = false;
let errorText = '';
let statusText = '';

function getEnabledItems() {
  return typeof items !== 'undefined' && Array.isArray(items) ? items : [];
}

function getSelectedQrItems() {
  const byId = new Map(getEnabledItems().filter(x => x.enabled !== false).map(x => [x.id, x]));
  const result = [];
  for (const id of selectedQrIds) {
    const item = byId.get(id);
    if (item) result.push(item);
  }
  return result;
}

function pruneSelectedQrIds() {
  const validIds = new Set(getEnabledItems().filter(x => x.enabled !== false).map(x => x.id));
  selectedQrIds = selectedQrIds.filter(id => validIds.has(id));
}

function getShippingOccupiedSlots(excludeUid = null) {
  const occupied = new Set();
  for (const label of shippingLabels) {
    if (label.uid === excludeUid || label.startSlot === null) continue;
    for (const s of label.slots) occupied.add(s);
  }
  return occupied;
}

function getShippingOwnerBySlot() {
  const map = new Map();
  for (const label of shippingLabels) {
    if (label.startSlot === null) continue;
    for (const s of label.slots) map.set(s, label);
  }
  return map;
}

function getQrPlan(occupiedOverride = null) {
  const occupied = occupiedOverride !== null ? occupiedOverride : getShippingOccupiedSlots();
  if (qrPackMode === 'all-in-one') {
    return L.assignAllItemsToSingleSlot([...selectedQrSlots], getSelectedQrItems(), occupied);
  }
  return L.assignItemsToSlots([...selectedQrSlots], getSelectedQrItems(), occupied);
}

function setError(msg) {
  errorText = msg || '';
  el('stickerError').textContent = errorText;
}

function setStatus(msg) {
  statusText = msg || '';
  el('stickerStatus').textContent = statusText;
}

function renderQrChoices() {
  pruneSelectedQrIds();
  const q = el('stickerQrSearch').value.trim().toLowerCase();
  const container = el('stickerQrChoices');
  container.replaceChildren();
  const list = getEnabledItems().filter(x => (x.id + ' ' + x.name).toLowerCase().includes(q));
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'sticker-shipping-empty';
    empty.textContent = '目前沒有符合條件的貼圖。';
    container.append(empty);
  } else {
    for (const item of list) {
      const label = document.createElement('label');
      label.className = 'sticker-qr-choice';
      const check = document.createElement('input');
      check.type = 'checkbox';
      const orderIdx = selectedQrIds.indexOf(item.id);
      check.checked = orderIdx !== -1;
      check.disabled = item.enabled === false;
      check.value = item.id;
      check.onchange = () => {
        if (check.checked) {
          if (!selectedQrIds.includes(item.id)) selectedQrIds.push(item.id);
        } else {
          selectedQrIds = selectedQrIds.filter(id => id !== item.id);
        }
        setError('');
        renderAll();
      };
      label.append(check);
      if (orderIdx !== -1) {
        const badge = document.createElement('span');
        badge.className = 'sticker-qr-order';
        badge.textContent = String(orderIdx + 1);
        label.append(badge);
      }
      const text = document.createElement('span');
      text.textContent = item.id + ' · ' + (item.name || '未命名貼圖') + (item.enabled === false ? '（已停用）' : item.url ? '' : '（待開通）');
      label.append(text);
      container.append(label);
    }
  }
  el('stickerQrCount').textContent = `已勾選 ${selectedQrIds.length} 組`;
}

function renderShippingList() {
  const container = el('stickerShippingList');
  container.replaceChildren();
  el('stickerShippingCount').textContent = `${shippingLabels.length} 張`;
  el('stickerAutoPlace').disabled = importingPdf || shippingLabels.every(x => x.startSlot !== null);
  el('stickerClearShipping').disabled = importingPdf || shippingLabels.length === 0;

  if (!shippingLabels.length) {
    const empty = document.createElement('p');
    empty.className = 'sticker-shipping-empty';
    empty.textContent = '尚未匯入蝦皮寄件單 PDF。';
    container.append(empty);
    return;
  }

  for (const label of shippingLabels) {
    const row = document.createElement('div');
    row.className = 'sticker-shipping-item' + (placingLabelUid === label.uid ? ' is-active' : '');

    const img = document.createElement('img');
    img.className = 'sticker-shipping-thumb';
    img.src = label.thumbUrl;
    img.alt = label.labelTitle;

    const meta = document.createElement('div');
    meta.className = 'sticker-shipping-meta';
    const strong = document.createElement('strong');
    strong.textContent = label.labelTitle;
    const detail = document.createElement('span');
    const sizeText = label.spanRows === 3 ? '直向 3 格' : '1 格';
    const placeText = label.startSlot !== null
      ? `已排入第 ${label.slots.join('、')} 格`
      : '尚未排入格子';
    detail.textContent = `${sizeText} · ${placeText}`;
    meta.append(strong, detail);

    const actions = document.createElement('div');
    actions.className = 'sticker-shipping-item-actions';

    const placeBtn = document.createElement('button');
    placeBtn.type = 'button';
    placeBtn.className = placingLabelUid === label.uid ? '' : 'secondary';
    placeBtn.textContent = placingLabelUid === label.uid ? '選格中…' : (label.startSlot !== null ? '換位置' : '選格放置');
    placeBtn.onclick = () => {
      placingLabelUid = placingLabelUid === label.uid ? null : label.uid;
      setError('');
      renderAll();
    };

    const toggleSpanBtn = document.createElement('button');
    toggleSpanBtn.type = 'button';
    toggleSpanBtn.className = 'secondary';
    toggleSpanBtn.textContent = label.spanRows === 1 ? '改 3 格' : '改 1 格';
    toggleSpanBtn.onclick = () => changeLabelSpan(label, label.spanRows === 1 ? 3 : 1);

    actions.append(placeBtn, toggleSpanBtn);

    if (label.startSlot !== null) {
      const unplaceBtn = document.createElement('button');
      unplaceBtn.type = 'button';
      unplaceBtn.className = 'secondary';
      unplaceBtn.textContent = '移出';
      unplaceBtn.onclick = () => {
        label.startSlot = null;
        label.slots = [];
        label.pairedPlaced = false;
        setError('');
        renderAll();
      };
      actions.append(unplaceBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'secondary';
    delBtn.textContent = '刪除';
    delBtn.onclick = () => {
      shippingLabels = shippingLabels.filter(x => x.uid !== label.uid);
      if (placingLabelUid === label.uid) placingLabelUid = null;
      setError('');
      renderAll();
    };
    actions.append(delBtn);

    row.append(img, meta, actions);
    container.append(row);
  }
}

function changeLabelSpan(label, newSpanRows) {
  label.spanRows = newSpanRows;
  if (label.startSlot === null) {
    setError('');
    renderAll();
    return;
  }
  const otherOccupied = getShippingOccupiedSlots(label.uid);
  const check = L.checkVerticalSpan(label.startSlot, newSpanRows, otherOccupied);
  if (check.ok) {
    label.slots = check.slots;
    label.pairedPlaced = false;
    for (const s of check.slots) {
      selectedQrSlots.delete(s);
      pairedQrSlots.delete(s);
    }
    setError('');
    setStatus(`已調整「${label.labelTitle}」為第 ${check.slots.join('、')} 格。`);
  } else {
    label.startSlot = null;
    label.slots = [];
    label.pairedPlaced = false;
    placingLabelUid = label.uid;
    setError(`${check.message} 請重新點選右側格子放置「${label.labelTitle}」。`);
  }
  renderAll();
}

function renderModeBanner() {
  const banner = el('stickerModeBanner');
  banner.replaceChildren();
  const activeLabel = shippingLabels.find(x => x.uid === placingLabelUid) || null;
  if (activeLabel) {
    banner.className = 'placing-shipping';
    const span = document.createElement('span');
    span.textContent = activeLabel.spanRows === 3
      ? `放置模式：點選第 1–8 格作為起點，放入「${activeLabel.labelTitle}」（佔同一欄上下連續 3 格）。`
      : `放置模式：點選下方空格，放入「${activeLabel.labelTitle}」（佔 1 格）。`;
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'secondary';
    doneBtn.textContent = '切回 QR 選格';
    doneBtn.onclick = () => {
      placingLabelUid = null;
      setError('');
      renderAll();
    };
    banner.append(span, doneBtn);
  } else {
    banner.className = '';
    const span = document.createElement('span');
    span.textContent = qrPackMode === 'all-in-one'
      ? '目前模式（全塞同一格）：點選下方 1 個格子放入全部勾選貼圖；若選了多格，僅使用格號最小的那格。'
      : '目前模式：點選下方格子，勾選／取消「感謝回函 QR 貼紙」的列印位置（未選留白）。';
    banner.append(span);
  }
}

function renderGrid() {
  const grid = el('stickerGrid');
  grid.replaceChildren();

  const isAllInOne = qrPackMode === 'all-in-one';
  el('stickerGridHint').textContent = isAllInOne
    ? '同一格模式：全部勾選貼圖會塞進選定的 1 格；選多格時只使用格號最小那格'
    : 'QR 貼紙依勾選順序填入已選格子（格號小到大）';

  const qrPlan = getQrPlan();
  const qrBySlot = isAllInOne
    ? new Map()
    : new Map(qrPlan.assignments.map(a => [a.slot, a.item]));
  const packedAssignment = isAllInOne ? (qrPlan.assignments[0] || null) : null;
  const shippingBySlot = getShippingOwnerBySlot();
  const activeLabel = shippingLabels.find(x => x.uid === placingLabelUid) || null;

  for (let s = 1; s <= L.SLOT_COUNT; s++) {
    const slotBtn = document.createElement('button');
    slotBtn.type = 'button';
    slotBtn.className = 'sticker-slot';
    slotBtn.dataset.slot = String(s);

    const shippingOwner = shippingBySlot.get(s);
    const qrItem = qrBySlot.get(s);
    const isPackedTarget = Boolean(packedAssignment && packedAssignment.slot === s);
    const isQrSelected = selectedQrSlots.has(s) && !shippingOwner;

    const head = document.createElement('div');
    head.className = 'sticker-slot-head';
    const num = document.createElement('span');
    num.className = 'sticker-slot-num';
    num.textContent = String(s);
    head.append(num);

    const body = document.createElement('div');
    body.className = 'sticker-slot-body';

    if (shippingOwner) {
      const isStart = shippingOwner.startSlot === s;
      slotBtn.classList.add('is-shipping');
      if (!isStart) slotBtn.classList.add('is-shipping-cont');
      const tag = document.createElement('span');
      tag.className = 'sticker-slot-tag';
      tag.textContent = shippingOwner.spanRows === 3
        ? (isStart ? '寄件單（3 格起點）' : '寄件單（續）')
        : '寄件單（1 格）';
      head.append(tag);

      if (isStart && !activeLabel) {
        const rm = document.createElement('span');
        rm.className = 'sticker-slot-remove';
        rm.textContent = '移出';
        rm.title = '從此格移出寄件單';
        rm.onclick = ev => {
          ev.stopPropagation();
          shippingOwner.startSlot = null;
          shippingOwner.slots = [];
          shippingOwner.pairedPlaced = false;
          setError('');
          renderAll();
        };
        head.append(rm);
      }
      body.textContent = shippingOwner.labelTitle;
    } else if (isPackedTarget) {
      slotBtn.classList.add('is-qr-filled');
      const tag = document.createElement('span');
      tag.className = 'sticker-slot-tag';
      tag.textContent = packedAssignment.items.length > 1
        ? `QR 同格（${packedAssignment.items.length} 組）`
        : 'QR 貼紙';
      head.append(tag);
      if (packedAssignment.items.length === 1) {
        const only = packedAssignment.items[0];
        body.textContent = `${only.id} · ${only.name || '專屬貼圖 ' + only.id}`;
      } else {
        body.textContent = `${packedAssignment.items.map(x => x.id).join('、')}（QR 約 ${packedAssignment.layout.qrSizeMm.toFixed(1)}mm）`;
      }
    } else if (qrItem) {
      slotBtn.classList.add('is-qr-filled');
      const tag = document.createElement('span');
      tag.className = 'sticker-slot-tag';
      tag.textContent = 'QR 貼紙';
      head.append(tag);
      body.textContent = `${qrItem.id} · ${qrItem.name || '專屬貼圖 ' + qrItem.id}`;
    } else if (isQrSelected) {
      slotBtn.classList.add('is-qr-blank');
      const tag = document.createElement('span');
      tag.className = 'sticker-slot-tag';
      if (isAllInOne && packedAssignment) {
        tag.textContent = '多選（留白）';
        head.append(tag);
        body.textContent = `僅印第 ${packedAssignment.slot} 格`;
      } else {
        tag.textContent = '已選（留白）';
        head.append(tag);
        body.textContent = '等待勾選貼圖';
      }
    } else {
      const tag = document.createElement('span');
      tag.className = 'sticker-slot-tag';
      tag.textContent = '留白';
      head.append(tag);
      body.textContent = activeLabel ? '點此放入寄件單' : '點此選格';
    }

    if (activeLabel && activeLabel.spanRows === 3) {
      const otherOcc = getShippingOccupiedSlots(activeLabel.uid);
      if (!L.checkVerticalSpan(s, 3, otherOcc).ok) {
        slotBtn.classList.add('is-invalid-start');
      }
    }

    slotBtn.append(head, body);
    slotBtn.onclick = () => handleSlotClick(s);
    grid.append(slotBtn);
  }

  const shippingSlotCount = getShippingOccupiedSlots().size;
  const qrSlotCount = qrPlan.availableSlots.length;
  el('stickerSlotSummary').textContent = isAllInOne && packedAssignment
    ? `QR 同格第 ${packedAssignment.slot} 格（${packedAssignment.items.length} 組）· 寄件單 ${shippingSlotCount} 格`
    : `QR ${qrSlotCount} 格 · 寄件單 ${shippingSlotCount} 格`;

  const packNoteEl = el('stickerPackNote');
  if (isAllInOne && qrPlan.usedSmallestSlotNote) {
    packNoteEl.textContent = qrPlan.usedSmallestSlotNote;
    packNoteEl.hidden = false;
  } else if (isAllInOne && packedAssignment && packedAssignment.layout && !packedAssignment.layout.qrTooSmall) {
    packNoteEl.textContent = `同一格自動排版（${packedAssignment.layout.cols}×${packedAssignment.layout.rows}），每張 QR 邊長約 ${packedAssignment.layout.qrSizeMm.toFixed(1)} mm。`;
    packNoteEl.hidden = false;
  } else {
    packNoteEl.textContent = '';
    packNoteEl.hidden = true;
  }

  const selectedItems = getSelectedQrItems();
  const shippingOcc = getShippingOccupiedSlots();
  const safety = L.assessQrScanSafety(selectedItems, qrPlan, qrPackMode, shippingOcc);
  const warningEl = el('stickerWarning');
  warningEl.replaceChildren();
  if (!safety.safe && qrPlan.qrWarning) {
    const msgEl = document.createElement('div');
    msgEl.className = 'sticker-warning-text';
    msgEl.textContent = qrPlan.qrWarning;
    warningEl.append(msgEl);

    const actionRow = document.createElement('div');
    actionRow.className = 'sticker-warning-actions';

    if (safety.suggestedSlot !== null) {
      const moveBtn = document.createElement('button');
      moveBtn.id = 'stickerMoveToSafeSlot';
      moveBtn.type = 'button';
      moveBtn.className = 'secondary';
      moveBtn.textContent = `移到第 ${safety.suggestedSlot} 格（可掃）`;
      moveBtn.onclick = () => {
        selectedQrSlots = new Set([safety.suggestedSlot]);
        pairedQrSlots.clear();
        qrSlotsAutoInitialized = false;
        setError('');
        setStatus(`已移到第 ${safety.suggestedSlot} 格（QR 邊長達 ${L.MIN_RECOMMENDED_QR_MM} mm 以上）。`);
        renderAll();
      };
      actionRow.append(moveBtn);
    }

    const freeSlots = [];
    for (let s = 1; s <= L.SLOT_COUNT; s++) {
      if (!shippingOcc.has(s)) freeSlots.push(s);
    }
    const splitBtn = document.createElement('button');
    splitBtn.id = 'stickerSwitchOnePerSlot';
    splitBtn.type = 'button';
    splitBtn.className = 'secondary';
    if (freeSlots.length < safety.count) {
      splitBtn.disabled = true;
      splitBtn.textContent = `改成每張一格（空格不足：需 ${safety.count} 格，僅剩 ${freeSlots.length} 格）`;
    } else {
      splitBtn.textContent = '改成每張一格';
      splitBtn.onclick = () => {
        qrPackMode = 'one-per-slot';
        const onePerSlotRadio = dialog.querySelector('input[name="stickerQrPackMode"][value="one-per-slot"]');
        if (onePerSlotRadio) onePerSlotRadio.checked = true;
        const chosen = freeSlots.slice(0, safety.count);
        selectedQrSlots = new Set(chosen);
        pairedQrSlots.clear();
        qrSlotsAutoInitialized = false;
        setError('');
        setStatus(`已改成每張一格，選取第 ${chosen.join('、')} 格。`);
        renderAll();
      };
    }
    actionRow.append(splitBtn);

    warningEl.append(actionRow);
    warningEl.hidden = false;
  } else {
    warningEl.hidden = true;
  }

  if (!errorText) {
    if (!qrPlan.ok) {
      el('stickerError').textContent = qrPlan.warning;
    } else {
      el('stickerError').textContent = '';
    }
  }
}

function handleSlotClick(slot) {
  const activeLabel = shippingLabels.find(x => x.uid === placingLabelUid) || null;
  if (activeLabel) {
    const otherOccupied = getShippingOccupiedSlots(activeLabel.uid);
    const check = L.checkVerticalSpan(slot, activeLabel.spanRows, otherOccupied);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    activeLabel.startSlot = slot;
    activeLabel.startSlot = slot;
    activeLabel.slots = check.slots;
    activeLabel.pairedPlaced = false;
    for (const s of check.slots) {
      selectedQrSlots.delete(s);
      pairedQrSlots.delete(s);
    }
    setError('');
    setStatus(`已將「${activeLabel.labelTitle}」排入第 ${check.slots.join('、')} 格。`);
    const nextUnplaced = shippingLabels.find(x => x.startSlot === null);
    placingLabelUid = nextUnplaced ? nextUnplaced.uid : null;
    renderAll();
    return;
  }

  const shippingBySlot = getShippingOwnerBySlot();
  const owner = shippingBySlot.get(slot);
  if (owner) {
    setError(`第 ${slot} 格已被「${owner.labelTitle}」佔用，請先移出或選擇其他格子。`);
    return;
  }

  qrSlotsAutoInitialized = false;
  pairedQrSlots.delete(slot);
  if (selectedQrSlots.has(slot)) {
    selectedQrSlots.delete(slot);
  } else {
    selectedQrSlots.add(slot);
  }
  setError('');
  renderAll();
}

function pairedFillFromStartSlot() {
  if (importingPdf) return;
  pruneSelectedQrIds();
  const chosenStart = Number(el('stickerStartSlot').value);
  startSlot = L.isValidPairedStartSlot(chosenStart) ? chosenStart : 1;

  const selectedItems = getSelectedQrItems();
  let targetShipping = shippingLabels.filter(x => x.startSlot === null);

  if (targetShipping.length === 0 && shippingLabels.length > 0) {
    const previouslyPaired = shippingLabels.filter(x => x.pairedPlaced);
    if (previouslyPaired.length > 0) {
      for (const lbl of previouslyPaired) {
        lbl.startSlot = null;
        lbl.slots = [];
        lbl.pairedPlaced = false;
      }
      for (const s of pairedQrSlots) selectedQrSlots.delete(s);
      pairedQrSlots.clear();
      targetShipping = previouslyPaired;
    }
  }

  if (qrSlotsAutoInitialized) {
    selectedQrSlots.clear();
    qrSlotsAutoInitialized = false;
  }

  const shippingOccupied = getShippingOccupiedSlots();
  const manualQrSlots = [...selectedQrSlots].filter(s => !shippingOccupied.has(s));

  let switchedPackMode = false;
  let qrGroups = [];
  if (selectedItems.length > 0) {
    if (qrPackMode === 'all-in-one' && targetShipping.length <= 1 && manualQrSlots.length === 0) {
      qrGroups = [selectedItems];
    } else {
      if (qrPackMode === 'all-in-one' && (targetShipping.length > 1 || manualQrSlots.length > 0) && selectedItems.length > 1) {
        qrPackMode = 'one-per-slot';
        const onePerSlotRadio = dialog.querySelector('input[name="stickerQrPackMode"][value="one-per-slot"]');
        if (onePerSlotRadio) onePerSlotRadio.checked = true;
        switchedPackMode = true;
      }
      const remainingItems = selectedItems.slice(manualQrSlots.length);
      qrGroups = remainingItems.map(item => [item]);
    }
  }

  const pairCount = Math.max(targetShipping.length, qrGroups.length);
  if (pairCount === 0) {
    setError('請先匯入待排入的寄件單 PDF，或勾選尚未排入的感謝回函 QR 貼圖。');
    renderAll();
    return;
  }

  const pairs = [];
  for (let i = 0; i < pairCount; i++) {
    pairs.push({
      shipping: i < targetShipping.length ? targetShipping[i] : null,
      qr: i < qrGroups.length ? qrGroups[i] : null
    });
  }

  const occupiedSlots = new Set([...shippingOccupied, ...manualQrSlots]);
  const plan = L.planPairedAssignments(startSlot, pairs, { occupiedSlots });

  for (const p of plan.placements) {
    if (p.shipping) {
      p.shipping.spanRows = 1;
      p.shipping.startSlot = p.shippingSlot;
      p.shipping.slots = [p.shippingSlot];
      p.shipping.pairedPlaced = true;
      selectedQrSlots.delete(p.shippingSlot);
      pairedQrSlots.delete(p.shippingSlot);
    }
    if (p.qr) {
      selectedQrSlots.add(p.qrSlot);
      pairedQrSlots.add(p.qrSlot);
    }
  }

  placingLabelUid = null;
  const modeNote = switchedPackMode ? '（已自動切換為「每張貼圖一格」以對應多組寄件單）' : '';
  if (!plan.ok) {
    setError(plan.warning);
    if (plan.placements.length > 0) {
      const slotDesc = plan.placements.map(p => `${p.shippingSlot}＋${p.qrSlot}`).join('、');
      setStatus(`已成對排入 ${plan.placements.length} 組（第 ${slotDesc} 格）${modeNote}。`);
    } else {
      setStatus('');
    }
  } else {
    setError('');
    const slotDesc = plan.placements.map(p => `${p.shippingSlot}＋${p.qrSlot}`).join('、');
    setStatus(`已從第 ${startSlot} 格依序成對排入 ${plan.placements.length} 組（第 ${slotDesc} 格）${modeNote}。`);
  }
  renderAll();
}

function renderAll() {
  renderQrChoices();
  renderShippingList();
  renderModeBanner();
  renderGrid();
}

function autoPlaceShippingLabels() {
  const unplaced = shippingLabels.filter(x => x.startSlot === null);
  if (!unplaced.length) return;
  let placedCount = 0;
  let failedCount = 0;
  for (const label of unplaced) {
    const shippingOcc = getShippingOccupiedSlots(label.uid);
    const qrPlan = getQrPlan(shippingOcc);
    const qrAssignedSlots = qrPlan.assignments.map(a => a.slot);
    // Avoid placed shipping labels and already-filled QR slots first
    let found = L.findNextAvailableSpan(label.spanRows, [...shippingOcc, ...selectedQrSlots]);
    if (!found) {
      found = L.findNextAvailableSpan(label.spanRows, [...shippingOcc, ...qrAssignedSlots]);
    }
    if (found) {
      label.startSlot = found.startSlot;
      label.slots = found.slots;
      label.pairedPlaced = false;
      for (const s of found.slots) {
        selectedQrSlots.delete(s);
        pairedQrSlots.delete(s);
      }
      placedCount++;
    } else {
      failedCount++;
    }
  }
  placingLabelUid = null;
  if (failedCount > 0) {
    setError(`已排入 ${placedCount} 張，另有 ${failedCount} 張寄件單沒有足夠空格（請清出格子或改用 1 格尺寸）。`);
  } else {
    setError('');
    setStatus(`已將 ${placedCount} 張寄件單依序填入空格。`);
  }
  renderAll();
}

function cropCanvasToContent(sourceCanvas) {
  try {
    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { canvas: sourceCanvas, bounds: null };
    const imageData = ctx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
    const bounds = L.detectContentBounds(imageData.data, sourceCanvas.width, sourceCanvas.height);
    if (!bounds.hasContent || !bounds.cropped) {
      return { canvas: sourceCanvas, bounds };
    }
    const cropped = document.createElement('canvas');
    cropped.width = bounds.width;
    cropped.height = bounds.height;
    const cctx = cropped.getContext('2d');
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 0, cropped.width, cropped.height);
    cctx.drawImage(
      sourceCanvas,
      bounds.x, bounds.y, bounds.width, bounds.height,
      0, 0, bounds.width, bounds.height
    );
    return { canvas: cropped, bounds };
  } catch {
    return { canvas: sourceCanvas, bounds: null };
  }
}

async function importPdfFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  importingPdf = true;
  setError('');
  setStatus('正在於本機讀取 PDF…');
  el('previewSticker').disabled = true;
  if (el('downloadStickerPdf')) el('downloadStickerPdf').disabled = true;
  if (el('stickerPairedFill')) el('stickerPairedFill').disabled = true;
  renderShippingList();

  let firstNewUid = null;
  let totalImported = 0;

  try {
    for (const file of files) {
      if (file.size > MAX_PDF_BYTES) {
        throw new Error(`「${file.name}」超過 50 MB，請改用較小的 PDF。`);
      }
      const data = await file.arrayBuffer();
      const pdfDoc = await pdfjs.getDocument({
        data,
        cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
        wasmUrl: new URL('./vendor/pdfjs/wasm/', import.meta.url).href
      }).promise;

      try {
        for (let pageNo = 1; pageNo <= pdfDoc.numPages; pageNo++) {
          setStatus(`正在轉高解析圖：${file.name}（第 ${pageNo} / ${pdfDoc.numPages} 頁）…`);
          const page = await pdfDoc.getPage(pageNo);
          const base = page.getViewport({ scale: 1 });
          const scale = Math.min(TARGET_PDF_SCALE, MAX_CANVAS_EDGE / Math.max(base.width, base.height));
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;

          const { canvas: labelCanvas } = cropCanvasToContent(canvas);

          const thumbScale = Math.min(1, 110 / Math.max(labelCanvas.width, labelCanvas.height));
          const thumb = document.createElement('canvas');
          thumb.width = Math.max(1, Math.round(labelCanvas.width * thumbScale));
          thumb.height = Math.max(1, Math.round(labelCanvas.height * thumbScale));
          const tctx = thumb.getContext('2d');
          tctx.fillStyle = '#ffffff';
          tctx.fillRect(0, 0, thumb.width, thumb.height);
          tctx.drawImage(labelCanvas, 0, 0, thumb.width, thumb.height);

          const uid = nextLabelUid++;
          if (firstNewUid === null) firstNewUid = uid;
          const shortName = file.name.replace(/\.pdf$/i, '');
          const labelTitle = pdfDoc.numPages > 1
            ? `寄件單 #${uid}（${shortName} p.${pageNo}）`
            : `寄件單 #${uid}（${shortName}）`;

          shippingLabels.push({
            uid,
            fileName: file.name,
            pageNumber: pageNo,
            labelTitle,
            srcWidthPt: base.width,
            srcHeightPt: base.height,
            canvas: labelCanvas,
            thumbUrl: thumb.toDataURL('image/png'),
            spanRows: defaultShippingSpan,
            startSlot: null,
            slots: []
          });
          totalImported++;
        }
      } finally {
        await pdfDoc.destroy();
      }
    }

    if (firstNewUid !== null) {
      placingLabelUid = firstNewUid;
      setStatus(`已匯入 ${totalImported} 張寄件單。請點選右側格子放置，或按「自動填入空格」。`);
    }
  } catch (e) {
    setError('無法讀取 PDF：' + e.message);
    setStatus('');
  } finally {
    importingPdf = false;
    el('previewSticker').disabled = false;
    if (el('downloadStickerPdf')) el('downloadStickerPdf').disabled = false;
    if (el('stickerPairedFill')) el('stickerPairedFill').disabled = false;
    el('stickerPdfFile').value = '';
    renderAll();
  }
}

function createSvgElement(doc, tag, attrs = {}) {
  const n = doc.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}

function buildScreenGridSvg(doc) {
  const svg = createSvgElement(doc, 'svg', {
    class: 'sticker-screen-grid',
    viewBox: `0 0 ${L.PAGE_WIDTH_MM} ${L.PAGE_HEIGHT_MM}`,
    'aria-hidden': 'true'
  });
  for (let s = 1; s <= L.SLOT_COUNT; s++) {
    const r = L.getSlotRect(s);
    svg.append(createSvgElement(doc, 'rect', {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      fill: 'none',
      stroke: '#e3eae3',
      'stroke-width': '0.25',
      'stroke-dasharray': '1.5 1.5'
    }));
    const label = createSvgElement(doc, 'text', {
      x: r.x + 2,
      y: r.y + 4,
      fill: '#c2cec3',
      'font-size': '3',
      'font-family': 'system-ui, sans-serif'
    });
    label.textContent = String(s);
    svg.append(label);
  }
  return svg;
}

function buildCutGuidesSvg(doc, placedShippingRects) {
  const svg = createSvgElement(doc, 'svg', {
    class: 'sticker-cut-guides',
    viewBox: `0 0 ${L.PAGE_WIDTH_MM} ${L.PAGE_HEIGHT_MM}`,
    'aria-hidden': 'true'
  });
  const segments = L.computeCutGuideSegments(placedShippingRects);
  for (const seg of segments) {
    svg.append(createSvgElement(doc, 'line', {
      x1: seg.x1,
      y1: seg.y1,
      x2: seg.x2,
      y2: seg.y2,
      stroke: '#c6c6c6',
      'stroke-width': '0.2'
    }));
  }
  return svg;
}

function buildQrCell(doc, assignment) {
  const { rect, item } = assignment;
  const safeRect = assignment.contentRect || L.getSafeContentRect(rect);
  const singleLayout = L.computePackedCellLayout([item], {
    cellWidthMm: safeRect.width,
    cellHeightMm: safeRect.height
  });
  const tile = singleLayout.tiles[0];
  const qrTextGap = Math.max(0, tile.qrRect.x - (tile.textRect.x + tile.textRect.width));

  const cell = doc.createElement('article');
  cell.className = 'sticker-cell sticker-qr-cell';
  cell.dataset.slot = String(assignment.slot);
  cell.dataset.qrSizeMm = String(singleLayout.qrSizeMm);
  cell.style.left = rect.x + 'mm';
  cell.style.top = rect.y + 'mm';
  cell.style.width = rect.width + 'mm';
  cell.style.height = rect.height + 'mm';
  cell.style.padding = `${safeRect.insetTop + tile.y}mm ${tile.x}mm ${safeRect.insetBottom + tile.y}mm ${tile.x}mm`;

  const inner = doc.createElement('div');
  inner.className = 'sticker-qr-inner';
  inner.style.gap = `${qrTextGap.toFixed(2)}mm`;

  const info = doc.createElement('div');
  info.className = 'sticker-qr-info';

  const brand = doc.createElement('div');
  brand.className = 'sticker-qr-brand';
  brand.textContent = L.PACKED_BRAND_TEXT;

  const titleText = tile.title || L.resolveStickerTitle(item);
  const title = doc.createElement('h2');
  title.className = 'sticker-qr-title';
  title.style.fontSize = tile.typography.titleFontPt + 'pt';
  title.textContent = titleText;

  const meta = doc.createElement('div');
  meta.className = 'sticker-qr-meta';

  const idLine = doc.createElement('div');
  idLine.className = 'sticker-qr-id';
  idLine.textContent = 'QR 編號：' + item.id;

  const note = doc.createElement('div');
  note.className = 'sticker-qr-note';
  note.textContent = '無法開啟請私訊我開通';

  meta.append(idLine, note);
  info.append(brand, title, meta);

  const qrBox = doc.createElement('div');
  qrBox.className = 'sticker-qr-code';
  qrBox.style.width = singleLayout.qrSizeMm + 'mm';
  qrBox.style.height = singleLayout.qrSizeMm + 'mm';
  qrBox.innerHTML = svgFor(qrUrl(item));

  inner.append(info, qrBox);
  cell.append(inner);
  return cell;
}

function buildPackedQrCell(doc, assignment) {
  const { slot, rect, items: packedItems, layout } = assignment;
  const safeRect = assignment.contentRect || L.getSafeContentRect(rect);
  if (packedItems.length === 1) {
    return buildQrCell(doc, { slot, rect, contentRect: safeRect, item: packedItems[0] });
  }
  const offsetY = safeRect.insetTop;

  const cell = doc.createElement('article');
  cell.className = 'sticker-cell sticker-packed-cell';
  cell.dataset.slot = String(slot);
  cell.dataset.packedCount = String(packedItems.length);
  cell.dataset.qrSizeMm = String(layout.qrSizeMm);
  cell.style.left = rect.x + 'mm';
  cell.style.top = rect.y + 'mm';
  cell.style.width = rect.width + 'mm';
  cell.style.height = rect.height + 'mm';

  if (layout.header) {
    const headerEl = doc.createElement('div');
    headerEl.className = 'sticker-packed-header';
    headerEl.style.left = layout.header.x + 'mm';
    headerEl.style.top = (offsetY + layout.header.y) + 'mm';
    headerEl.style.width = layout.header.width + 'mm';
    headerEl.style.height = layout.header.height + 'mm';
    headerEl.style.fontSize = layout.header.fontSizePt + 'pt';
    headerEl.textContent = layout.header.text;
    cell.append(headerEl);
  }

  for (const tile of layout.tiles) {
    const tileEl = doc.createElement('div');
    tileEl.className = 'sticker-packed-tile is-' + layout.arrangement;
    tileEl.style.left = tile.x + 'mm';
    tileEl.style.top = (offsetY + tile.y) + 'mm';
    tileEl.style.width = tile.width + 'mm';
    tileEl.style.height = tile.height + 'mm';

    const qrBox = doc.createElement('div');
    qrBox.className = 'sticker-packed-qr';
    qrBox.style.left = (tile.qrRect.x - tile.x) + 'mm';
    qrBox.style.top = (tile.qrRect.y - tile.y) + 'mm';
    qrBox.style.width = tile.qrRect.width + 'mm';
    qrBox.style.height = tile.qrRect.height + 'mm';
    qrBox.innerHTML = svgFor(qrUrl(tile.item));

    const textBox = doc.createElement('div');
    textBox.className = 'sticker-packed-text';
    textBox.style.left = (tile.textRect.x - tile.x) + 'mm';
    textBox.style.top = (tile.textRect.y - tile.y) + 'mm';
    textBox.style.width = tile.textRect.width + 'mm';
    textBox.style.height = tile.textRect.height + 'mm';

    const titleText = tile.title || L.resolveStickerTitle(tile.item);
    const titleEl = doc.createElement('h2');
    titleEl.className = 'sticker-packed-title';
    titleEl.style.fontSize = tile.typography.titleFontPt + 'pt';
    titleEl.style.webkitLineClamp = String(tile.typography.maxTitleLines);
    titleEl.style.lineClamp = String(tile.typography.maxTitleLines);
    titleEl.textContent = titleText;

    const idEl = doc.createElement('div');
    idEl.className = 'sticker-packed-id';
    idEl.style.fontSize = tile.typography.idFontPt + 'pt';
    idEl.textContent = 'QR 編號：' + tile.item.id;

    textBox.append(titleEl, idEl);
    tileEl.append(qrBox, textBox);
    cell.append(tileEl);
  }

  return cell;
}

function buildShippingCell(doc, label, rect) {
  const safeRect = L.getSafeContentRect(rect);
  const cell = doc.createElement('article');
  cell.className = 'sticker-cell sticker-shipping-cell';
  cell.dataset.slot = String(label.startSlot);
  cell.dataset.spanRows = String(label.spanRows);
  cell.style.left = rect.x + 'mm';
  cell.style.top = rect.y + 'mm';
  cell.style.width = rect.width + 'mm';
  cell.style.height = rect.height + 'mm';

  const src = label.canvas;
  const fit = L.fitMediaToBox(src.width, src.height, safeRect.width, safeRect.height, {
    paddingMm: SHIPPING_PADDING_MM
  });

  const out = doc.createElement('canvas');
  if (fit.rotate) {
    out.width = src.height;
    out.height = src.width;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 0, 0);
  } else {
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
  }

  out.dataset.rotated = fit.rotate ? '1' : '0';
  out.style.left = fit.offsetX + 'mm';
  out.style.top = (safeRect.insetTop + fit.offsetY) + 'mm';
  out.style.width = fit.drawWidth + 'mm';
  out.style.height = fit.drawHeight + 'mm';

  cell.append(out);
  return cell;
}

function validateOutputState() {
  pruneSelectedQrIds();
  const unplaced = shippingLabels.filter(x => x.startSlot === null);
  if (unplaced.length > 0) {
    throw new Error(`尚有 ${unplaced.length} 張寄件單尚未排入格子，請點選右側格子放置、按「自動填入空格」或刪除不需要的寄件單。`);
  }

  const qrPlan = getQrPlan();
  if (!qrPlan.ok) {
    throw new Error(qrPlan.warning);
  }

  const placedShipping = shippingLabels.filter(x => x.startSlot !== null);
  if (qrPlan.assignments.length === 0 && placedShipping.length === 0) {
    throw new Error('請至少勾選一組貼圖並選擇格子，或排入一張蝦皮寄件單。');
  }

  if (qrPlan.assignments.length > 0) {
    config();
  }

  return { qrPlan, placedShipping };
}

function confirmQrScanSafety(qrPlan, confirmWindow = window, overrides = null) {
  const itemsToCheck = overrides && Array.isArray(overrides.items) ? overrides.items : getSelectedQrItems();
  const modeToCheck = overrides && overrides.packMode ? overrides.packMode : qrPackMode;
  const occToCheck = overrides && overrides.occupiedSlots ? overrides.occupiedSlots : getShippingOccupiedSlots();
  const safety = L.assessQrScanSafety(itemsToCheck, qrPlan, modeToCheck, occToCheck);
  if (safety.safe) return true;
  const suggestion = safety.suggestedSlot !== null
    ? `\n建議先「移到第 ${safety.suggestedSlot} 格（可掃）」或「改成每張一格」。`
    : '\n建議先「改成每張一格」以確保手機可正常掃描。';
  const msg = `目前同一格排入 ${safety.count} 組貼圖，每張 QR 邊長僅約 ${safety.qrSizeMm.toFixed(1)} mm（小於建議 ${L.MIN_RECOMMENDED_QR_MM} mm），手機可能掃不到！${suggestion}\n\n確定仍要繼續輸出嗎？`;
  const ask = confirmWindow && typeof confirmWindow.confirm === 'function'
    ? confirmWindow.confirm.bind(confirmWindow)
    : window.confirm.bind(window);
  return ask(msg);
}

function mmToPdfPx(mm) {
  return mm * PDF_PX_PER_MM;
}

function ptToPdfPx(pt) {
  return (pt * 25.4 / 72) * PDF_PX_PER_MM;
}

function wrapCanvasText(ctx, text, maxWidthPx, maxLines) {
  const str = String(text || '').trim();
  if (!str) return [];
  const lines = [];
  let current = '';
  for (const ch of str) {
    const next = current + ch;
    if (ctx.measureText(next).width <= maxWidthPx || current.length === 0) {
      current = next;
    } else {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < str.length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + '…').width > maxWidthPx) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last + '…';
    }
  }
  return lines;
}

function fitSingleLineText(ctx, text, maxWidthPx) {
  const str = String(text || '').trim();
  if (ctx.measureText(str).width <= maxWidthPx) return str;
  let cut = str;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidthPx) {
    cut = cut.slice(0, -1);
  }
  return cut + '…';
}

function renderSingleQrCellToPdf(assignment, images, rects) {
  const { rect, item } = assignment;
  const safeRect = assignment.contentRect || L.getSafeContentRect(rect);
  const singleLayout = L.computePackedCellLayout([item], {
    cellWidthMm: safeRect.width,
    cellHeightMm: safeRect.height
  });
  const tile = singleLayout.tiles[0];
  const textRect = tile.textRect;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(mmToPdfPx(textRect.width)));
  canvas.height = Math.max(1, Math.round(mmToPdfPx(textRect.height)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const padY = mmToPdfPx(0.5);
  const w = canvas.width;
  const h = canvas.height;

  // Brand line at top
  const brandPx = ptToPdfPx(7);
  ctx.font = `700 ${brandPx}px ${PDF_FONT_FAMILY}`;
  ctx.fillStyle = '#5b725e';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(fitSingleLineText(ctx, L.PACKED_BRAND_TEXT, w), 0, padY);

  // Bottom meta block (QR ID + note pill)
  const noteFontPx = ptToPdfPx(7.2);
  const notePadY = mmToPdfPx(0.9);
  const notePadX = mmToPdfPx(1.8);
  const noteBoxH = noteFontPx * 1.25 + notePadY * 2;
  const noteY = h - padY - noteBoxH;

  ctx.fillStyle = '#eef3e6';
  ctx.fillRect(0, noteY, w, noteBoxH);
  ctx.fillStyle = '#234f43';
  ctx.fillRect(0, noteY, mmToPdfPx(0.8), noteBoxH);
  ctx.font = `700 ${noteFontPx}px ${PDF_FONT_FAMILY}`;
  ctx.fillStyle = '#1c3a31';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitSingleLineText(ctx, '無法開啟請私訊我開通', w - notePadX * 2), notePadX, noteY + noteBoxH / 2);

  const idFontPx = ptToPdfPx(8);
  const idY = noteY - mmToPdfPx(1.2) - idFontPx * 1.2;
  ctx.font = `700 ${idFontPx}px ${PDF_FONT_FAMILY}`;
  ctx.fillStyle = '#355a48';
  ctx.textBaseline = 'top';
  ctx.fillText(fitSingleLineText(ctx, 'QR 編號：' + item.id, w), 0, idY);

  // Title centered vertically between brand and meta
  const titleFontPx = ptToPdfPx(tile.typography.titleFontPt);
  ctx.font = `700 ${titleFontPx}px ${PDF_FONT_FAMILY}`;
  ctx.fillStyle = '#1c3a31';
  const titleLines = wrapCanvasText(ctx, tile.title || L.resolveStickerTitle(item), w, 3);
  const lineH = titleFontPx * 1.22;
  const availTop = padY + brandPx * 1.3;
  const availBottom = idY - mmToPdfPx(0.8);
  const blockH = titleLines.length * lineH;
  const titleStartY = Math.max(availTop, availTop + (availBottom - availTop - blockH) / 2);
  ctx.textBaseline = 'top';
  for (let i = 0; i < titleLines.length; i++) {
    ctx.fillText(titleLines[i], 0, titleStartY + i * lineH);
  }

  images.push({
    jpegBytes: Pdf.dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.95)),
    widthPx: canvas.width,
    heightPx: canvas.height,
    xMm: rect.x + textRect.x,
    yMm: rect.y + safeRect.insetTop + textRect.y,
    widthMm: textRect.width,
    heightMm: textRect.height
  });

  const qrCode = qrcodegen.QrCode.encodeText(qrUrl(item), qrcodegen.QrCode.Ecc.MEDIUM);
  rects.push(
    ...Pdf.buildQrVectorRects(
      qrCode,
      rect.x + tile.qrRect.x,
      rect.y + safeRect.insetTop + tile.qrRect.y,
      tile.qrRect.width,
      4
    )
  );
}

function renderPackedQrCellToPdf(assignment, images, rects) {
  const { rect, items: packedItems, layout } = assignment;
  const safeRect = assignment.contentRect || L.getSafeContentRect(rect);
  if (packedItems.length === 1) {
    renderSingleQrCellToPdf({ slot: assignment.slot, rect, contentRect: safeRect, item: packedItems[0] }, images, rects);
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(mmToPdfPx(safeRect.width)));
  canvas.height = Math.max(1, Math.round(mmToPdfPx(safeRect.height)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (layout.header) {
    const hx = mmToPdfPx(layout.header.x);
    const hy = mmToPdfPx(layout.header.y);
    const hw = mmToPdfPx(layout.header.width);
    const hh = mmToPdfPx(layout.header.height);
    const hFontPx = ptToPdfPx(layout.header.fontSizePt);
    ctx.font = `700 ${hFontPx}px ${PDF_FONT_FAMILY}`;
    ctx.fillStyle = '#4e6958';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitSingleLineText(ctx, layout.header.text, hw), hx + hw / 2, hy + hh / 2);
    ctx.fillStyle = '#dde6dc';
    ctx.fillRect(hx, hy + hh - mmToPdfPx(0.2), hw, Math.max(1, mmToPdfPx(0.2)));
  }

  for (const tile of layout.tiles) {
    const tx = mmToPdfPx(tile.textRect.x);
    const ty = mmToPdfPx(tile.textRect.y);
    const tw = mmToPdfPx(tile.textRect.width);
    const th = mmToPdfPx(tile.textRect.height);

    const titleFontPx = ptToPdfPx(tile.typography.titleFontPt);
    const idFontPx = ptToPdfPx(tile.typography.idFontPt);
    const titleLineH = titleFontPx * 1.16;
    const idLineH = idFontPx * 1.15;
    const gapPx = mmToPdfPx(0.4);

    ctx.font = `700 ${titleFontPx}px ${PDF_FONT_FAMILY}`;
    const titleLines = wrapCanvasText(ctx, tile.title || L.resolveStickerTitle(tile.item), tw, tile.typography.maxTitleLines);
    const totalBlockH = titleLines.length * titleLineH + gapPx + idLineH;
    const isVertical = layout.arrangement === 'vertical';
    const startY = isVertical ? ty : ty + Math.max(0, (th - totalBlockH) / 2);
    const anchorX = isVertical ? tx + tw / 2 : tx;

    ctx.textAlign = isVertical ? 'center' : 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#1c3a31';
    for (let i = 0; i < titleLines.length; i++) {
      ctx.fillText(titleLines[i], anchorX, startY + i * titleLineH);
    }

    ctx.font = `700 ${idFontPx}px ${PDF_FONT_FAMILY}`;
    ctx.fillStyle = '#355a48';
    ctx.fillText(fitSingleLineText(ctx, 'QR 編號：' + tile.item.id, tw), anchorX, startY + titleLines.length * titleLineH + gapPx);
  }

  images.push({
    jpegBytes: Pdf.dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.95)),
    widthPx: canvas.width,
    heightPx: canvas.height,
    xMm: rect.x,
    yMm: rect.y + safeRect.insetTop,
    widthMm: safeRect.width,
    heightMm: safeRect.height
  });

  for (const tile of layout.tiles) {
    const qrCode = qrcodegen.QrCode.encodeText(qrUrl(tile.item), qrcodegen.QrCode.Ecc.MEDIUM);
    rects.push(
      ...Pdf.buildQrVectorRects(
        qrCode,
        rect.x + tile.qrRect.x,
        rect.y + safeRect.insetTop + tile.qrRect.y,
        tile.qrRect.width,
        4
      )
    );
  }
}

function renderShippingCellToPdf(label, rect, images) {
  const safeRect = L.getSafeContentRect(rect);
  const src = label.canvas;
  const fit = L.fitMediaToBox(src.width, src.height, safeRect.width, safeRect.height, {
    paddingMm: SHIPPING_PADDING_MM
  });

  let out = src;
  if (fit.rotate) {
    out = document.createElement('canvas');
    out.width = src.height;
    out.height = src.width;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 0, 0);
  }

  images.push({
    jpegBytes: Pdf.dataUrlToUint8Array(out.toDataURL('image/jpeg', 0.95)),
    widthPx: out.width,
    heightPx: out.height,
    xMm: rect.x + fit.offsetX,
    yMm: rect.y + safeRect.insetTop + fit.offsetY,
    widthMm: fit.drawWidth,
    heightMm: fit.drawHeight
  });
}

function exportStickerA4Pdf(showGuidesOverride = null, confirmWindow = window) {
  if (importingPdf) return;
  try {
    if (!Pdf || typeof Pdf.buildSinglePageA4Pdf !== 'function') {
      throw new Error('A4 PDF 模組未載入，請重新整理頁面。');
    }
    const { qrPlan, placedShipping } = validateOutputState();
    if (!confirmQrScanSafety(qrPlan, confirmWindow)) return;
    const showGuides = showGuidesOverride !== null ? Boolean(showGuidesOverride) : el('stickerCutGuides').checked;

    const images = [];
    const rects = [];
    const lines = [];

    for (const assignment of qrPlan.assignments) {
      if (qrPackMode === 'all-in-one') {
        renderPackedQrCellToPdf(assignment, images, rects);
      } else {
        renderSingleQrCellToPdf(assignment, images, rects);
      }
    }

    const placedShippingRects = placedShipping.map(label => L.getSpanRect(label.startSlot, label.spanRows));
    for (let i = 0; i < placedShipping.length; i++) {
      renderShippingCellToPdf(placedShipping[i], placedShippingRects[i], images);
    }

    if (showGuides) {
      const segments = L.computeCutGuideSegments(placedShippingRects);
      for (const seg of segments) {
        lines.push({
          x1Mm: seg.x1,
          y1Mm: seg.y1,
          x2Mm: seg.x2,
          y2Mm: seg.y2,
          lineWidthMm: 0.2,
          strokeRgb: [198 / 255, 198 / 255, 198 / 255]
        });
      }
    }

    const pdfBytes = Pdf.buildSinglePageA4Pdf({ images, rects, lines });
    const url = URL.createObjectURL(new Blob([pdfBytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sticker-a4-12grid.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setError('');
    setStatus('已直接下載標準單頁 A4 PDF（210 × 297 mm）。');
  } catch (e) {
    setError(e.message);
  }
}

function openPreview() {
  if (importingPdf) return;
  try {
    const { qrPlan, placedShipping } = validateOutputState();
    const previewSnapshot = {
      items: getSelectedQrItems(),
      packMode: qrPackMode,
      occupiedSlots: getShippingOccupiedSlots()
    };
    if (!confirmQrScanSafety(qrPlan, window, previewSnapshot)) return;

    const showGuides = el('stickerCutGuides').checked;
    const w = window.open('', '_blank');
    if (!w) throw new Error('請允許開啟預覽視窗。');

    const doc = w.document;
    doc.open();
    doc.write('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>貼紙 12 格（A4 2×6）</title></head><body class="sticker-preview-body"></body></html>');
    doc.close();

    const css = doc.createElement('link');
    css.rel = 'stylesheet';
    css.href = new URL('sticker.css', import.meta.url).href;
    doc.head.append(css);

    const nav = doc.createElement('nav');
    nav.className = 'sticker-nav';

    const downloadBtn = doc.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.textContent = '直接下載 A4 PDF';
    downloadBtn.onclick = () => exportStickerA4Pdf(guideToggle.checked, w);

    const printBtn = doc.createElement('button');
    printBtn.type = 'button';
    printBtn.textContent = '瀏覽器列印';
    printBtn.onclick = () => {
      if (!confirmQrScanSafety(qrPlan, w, previewSnapshot)) return;
      w.print();
    };

    const guideLabel = doc.createElement('label');
    const guideToggle = doc.createElement('input');
    guideToggle.type = 'checkbox';
    guideToggle.checked = showGuides;
    guideLabel.append(guideToggle, doc.createTextNode('印裁切輔助線'));

    const reminder = doc.createElement('span');
    reminder.textContent = `列印設定：A4 直式・縮放 100%・邊界「無」・關閉頁首頁尾・開啟背景圖形。每格 ${CELL_SIZE_TEXT}（${L.COLS} 欄 × ${L.ROWS} 列，左右各留 ${L.SIDE_MARGIN_MM} mm 邊界，第 1／${L.ROWS} 列上下各內縮 ${L.PRINT_SAFE_EDGE_MM} mm 安全邊）。`;

    nav.append(downloadBtn, printBtn, guideLabel, reminder);

    const sheet = doc.createElement('section');
    sheet.className = 'sticker-sheet' + (showGuides ? ' show-cut-guides' : '');
    guideToggle.onchange = () => sheet.classList.toggle('show-cut-guides', guideToggle.checked);

    const placedShippingRects = placedShipping.map(label => L.getSpanRect(label.startSlot, label.spanRows));
    sheet.append(buildScreenGridSvg(doc), buildCutGuidesSvg(doc, placedShippingRects));

    for (const assignment of qrPlan.assignments) {
      sheet.append(qrPackMode === 'all-in-one' ? buildPackedQrCell(doc, assignment) : buildQrCell(doc, assignment));
    }
    for (let i = 0; i < placedShipping.length; i++) {
      sheet.append(buildShippingCell(doc, placedShipping[i], placedShippingRects[i]));
    }

    doc.body.append(nav, sheet);
    setError('');
  } catch (e) {
    setError(e.message);
  }
}

function openStickerDialog(initialIds) {
  if (Array.isArray(initialIds)) {
    const validIds = new Set(getEnabledItems().filter(x => x.enabled !== false).map(x => x.id));
    selectedQrIds = initialIds.filter(id => validIds.has(id));
  }
  if (selectedQrSlots.size === 0 && getShippingOccupiedSlots().size === 0 && selectedQrIds.length > 0) {
    const autoCount = L.getAutoSelectSlotCount(qrPackMode, selectedQrIds.length);
    for (let s = 1; s <= autoCount; s++) selectedQrSlots.add(s);
    qrSlotsAutoInitialized = autoCount > 0;
  }
  setError('');
  renderAll();
  dialog.showModal();
}

window.openStickerDialog = openStickerDialog;
window.hasUnsavedStickerWork = () => shippingLabels.length > 0;
window.addEventListener('qr-renumbered', e => {
  const list = Array.isArray(e.detail) ? e.detail : [];
  if (!list.length) return;
  const map = new Map(list.map(r => [r.from, r.to]));
  const next = [];
  const seen = new Set();
  for (const id of selectedQrIds) {
    const mapped = map.has(id) ? map.get(id) : id;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      next.push(mapped);
    }
  }
  selectedQrIds = next;
  if (dialog.open) renderAll();
});

stickerButton.onclick = () => openStickerDialog();
el('closeSticker').onclick = () => dialog.close();
el('stickerQrSearch').oninput = renderQrChoices;
el('stickerPdfFile').onchange = () => importPdfFiles(el('stickerPdfFile').files);
el('stickerAutoPlace').onclick = autoPlaceShippingLabels;
el('stickerStartSlot').onchange = () => {
  const v = Number(el('stickerStartSlot').value);
  startSlot = L.isValidPairedStartSlot(v) ? v : 1;
};
el('stickerPairedFill').onclick = pairedFillFromStartSlot;
el('stickerClearShipping').onclick = () => {
  shippingLabels = [];
  placingLabelUid = null;
  setError('');
  setStatus('已清除所有匯入的寄件單。');
  renderAll();
};
el('stickerSelectAll').onclick = () => {
  const shippingOcc = getShippingOccupiedSlots();
  qrSlotsAutoInitialized = false;
  for (let s = 1; s <= L.SLOT_COUNT; s++) {
    if (!shippingOcc.has(s)) selectedQrSlots.add(s);
  }
  setError('');
  renderAll();
};
el('stickerClearSlots').onclick = () => {
  selectedQrSlots.clear();
  pairedQrSlots.clear();
  qrSlotsAutoInitialized = false;
  setError('');
  renderAll();
};
for (const radio of dialog.querySelectorAll('input[name="stickerQrPackMode"]')) {
  radio.onchange = () => {
    qrPackMode = radio.value === 'all-in-one' ? 'all-in-one' : 'one-per-slot';
    setError('');
    renderAll();
  };
}
for (const radio of dialog.querySelectorAll('input[name="stickerShippingSpan"]')) {
  radio.onchange = () => {
    defaultShippingSpan = Number(radio.value) === 3 ? 3 : 1;
    const activeLabel = shippingLabels.find(x => x.uid === placingLabelUid && x.startSlot === null);
    if (activeLabel) {
      activeLabel.spanRows = defaultShippingSpan;
    }
    setError('');
    renderAll();
  };
}
el('downloadStickerPdf').onclick = () => exportStickerA4Pdf();
el('previewSticker').onclick = openPreview;
