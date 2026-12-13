# SUMMARY — qrsticker3：貼紙 12 格預設改為「勾選的貼圖全塞同一格」並強化同格貼圖名稱顯示

## 一、改動檔案一覽

- `sticker-layout.js`：
  - 新增常數 `DEFAULT_QR_PACK_MODE = 'all-in-one'` 作為 12 格貼紙預設排法。
  - 新增 `resolveStickerTitle(item)`：與原本「每張貼圖一格」使用相同欄位（`item.name`，無名稱或僅空白時回退為 `專屬貼圖 ＋編號`），並將解析後的 `title` 直接輸出於 `computePackedCellLayout` 每張 `tile.title`。
  - 新增 `getAutoSelectSlotCount(packMode, itemCount)`：同格模式預設只自動選 `1` 格（0 組貼圖選 0 格）；一般模式自動選 `Math.min(itemCount, 12)` 格。
  - 調整 `choosePackedTypography(title, textWidthMm, textHeightMm)`：確保 QR 編號字級（`idFontPt`）永遠不大於貼圖名稱字級（`titleFontPt`），且至少保留完整 1 行名稱高度與編號高度於 `textRect.height` 內，避免高度吃緊時名稱被編號擠壓或溢出。
- `sticker.js`：
  - 將「1. 感謝回函 QR 貼紙」排法 radio 預設改為 `勾選的貼圖全塞同一格（預設，選多格時取格號最小那格）`，`每張貼圖一格` 保留可隨時切換。
  - `qrPackMode` 初始值改為 `L.DEFAULT_QR_PACK_MODE || 'all-in-one'`，右側格線提示預設文字同步更新。
  - `openStickerDialog(initialIds)` 改用 `L.getAutoSelectSlotCount(qrPackMode, selectedQrIds.length)`，無論直接開啟或從「製作感謝回函」帶入勾選貼圖，於同格預設模式下均只自動選 1 格（第 1 格）。
  - `buildPackedQrCell` 使用 `tile.title || L.resolveStickerTitle(tile.item)`，並同時設定 `webkitLineClamp` 與標準 `lineClamp`。「每張貼圖一格」的 `buildQrCell` 維持不動。
- `sticker.css`：
  - 為 `.sticker-packed-title` 補上 `flex: 0 1 auto;`、`min-height: 1.16em;` 與 `text-overflow: ellipsis;`，確保在任何高度下貼圖名稱至少保留完整 1 行顯示，不會被 `flex-shrink: 0` 的 `.sticker-packed-id` 擠成 0 高度而消失。
- `sw.js`：快取版本由 `qr-manager-v12` 升至 `qr-manager-v13`。
- `test-sticker.cjs`：保留原有 11 項測試並擴充預設模式、自動選格、同格名稱輸出（1～12 張）、回退名稱、非重疊與高度不擠壓驗證（全部使用假資料）。

---

## 二、查到同格名稱與一般模式原本的狀況

1. **「每張貼圖一格」模式（`buildQrCell`）**：
   - 原本已會顯示貼圖名稱（`item.name || ('專屬貼圖 ' + item.id)` 於 `.sticker-qr-title`，搭配 `chooseTitleFontSizePt` 自適應字級與 3 行截斷），功能正常，本次未改動。
2. **「勾選的貼圖全塞同一格」模式（`buildPackedQrCell` + `sticker-layout.js` + `sticker.css`）**：
   - 原本已會在每張 QR 下方（2～5 張、7 張）或左側（1 張、6 張、8～12 張）輸出 `.sticker-packed-title`，1～6 張的可用文字空間均足夠容納名稱與編號：
     - 1 張：沿用 `buildQrCell`（文字寬 `54.5 × 42.5 mm`，8～12.5 pt，最多 3 行）。
     - 2～3 張：上方 QR `29.7 mm`，下方文字區高 `10.8 mm`（寬 `48.8 / 32.1 mm`，6.5～8 pt，2 行，可容納約 22～34 個中文字）。
     - 4 張：上方 QR `23.6 mm`，下方文字區 `23.6 × 16.9 mm`（7 pt，4 行，約 36 字）。
     - 5 張：上方 QR `19.0 mm`，下方文字區 `19.0 × 21.5 mm`（6.5 pt，6 行，約 48 字）。
     - 6 張：右側 QR `17.4 mm`，左側文字區 `13.5 × 20.0 mm`（6 pt，6 行，約 36 字）。
   - **查到並修正的 3 個邊界問題**：
     1. `.sticker-packed-title` 在 Flexbox 容器（`.sticker-packed-text`）中設有 `overflow: hidden` 而未設 `min-height`，當字體實際行高偏高或張數多（高度吃緊）時，因 `.sticker-packed-id` 設了 `flex-shrink: 0`，名稱可能被壓縮到不足 1 行甚至消失 → 已補上 `min-height: 1.16em` 與 `text-overflow: ellipsis`。
     2. 10～12 張且名稱很長時，`titleFontPt` 會降到 `4.5 pt`，但 `idFontPt` 仍維持 `5.2 pt`（編號比貼圖名稱還大、也多佔高度）→ 已修正 `choosePackedTypography` 讓 `idFontPt <= titleFontPt`，並以實際 `lineH` 確保名稱＋間距＋編號完整落在 `textRect.height` 內。
     3. 若 `item.name` 為純空白字串（例如 `"   "`），原本會印出空白名稱而非回退為 `專屬貼圖 ＋編號` → 已透過 `resolveStickerTitle` 先 `trim()` 再回退，並統一由 `tile.title` 輸出。

---

## 三、操作方式

1. 從主畫面點「貼紙 12 格（A4 2×6）」，或從「製作感謝回函」勾選貼圖後點「貼紙 12 格（A4 2×6）」。
2. 對話框開啟時，預設即選取**「勾選的貼圖全塞同一格（預設，選多格時取格號最小那格）」**；若從感謝回函帶入多組貼圖，系統只會自動選取第 1 格。
3. 若在右側 12 格多選了數格，系統仍只使用格號最小的那格，其餘已選格留白並於介面提示。
4. 若需要改回一格印一張，可於「1. 感謝回函 QR 貼紙」切換回**「每張貼圖一格」**。
5. 點「預覽貼紙 A4／輸出 PDF」後，每張 QR 旁或下方皆會列出對應貼圖名稱與 QR 編號；列印時維持 A4 直式、縮放 100%、邊界「無」。

---

## 四、測試結果

- **純 Node 單元測試**：`node test-sticker.cjs` → **PASS**
  - 原有 11 項測試全數通過（12 格座標、一般模式選格與缺格警告、蝦皮寄件單旋轉／縮放／置中、直向 3 格驗證與自動排滿、裁切線段、同格 1～8 張幾何與 `< 18 mm` 警告、瀏覽器 `vm` 全域 API）。
  - 新增測試全數通過：
    - 預設模式為 `all-in-one`、`sticker.js` 預設勾選 `all-in-one` 並保留 `one-per-slot` 切換、自動選格數於同格模式固定為 1 格。
    - 同格模式 1、2、3、4、5、6、8、10、12 張皆正確輸出每張貼圖名稱（含空白／缺名回退為 `專屬貼圖 ＋編號`）。
    - 每張名稱區塊皆嚴格位於所屬貼圖與 `105 × 49.5 mm` 格子內，不與 QR、品牌標頭或其他區塊重疊。
    - 每張名稱字級介於 `4.5～12.5 pt`、`idFontPt <= titleFontPt`、`maxTitleLines >= 1`，且名稱總高＋間距＋編號高度不超過文字區高度。
    - `sticker.css` 具 `.sticker-packed-title` `min-height` 防擠壓保護，`sw.js` 快取版本為 `qr-manager-v13`。
- **語法檢查**：`node --check sticker-layout.js sticker.js sw.js test-sticker.cjs` → **PASS**

---

## 五、剩下的疑慮

1. **無頭瀏覽器截圖未執行**：本機環境未安裝 Playwright，未實際於 Chromium 渲染驗證；所有座標、字級與高度限制已由 `sticker-layout.js` 純函式與 CSS `min-height` / `line-clamp` 雙重保證，建議驗收時於瀏覽器實際開啟 3、4、6 張預覽確認 Windows／macOS 中文字體（如微軟正黑體）的視覺效果。
2. **超過 6 張同格時的辨識度**：6 張以上 QR 邊長會低於 `18 mm`（會顯示橘色提示但仍可列印），10～12 張時文字區寬度僅約 `10 mm`（約 4～5 個中文字寬），超長名稱雖會自動縮至 `4.5 pt` 並多行截斷加省略號，但實務上仍建議單格 5 張以內最清晰好掃。
