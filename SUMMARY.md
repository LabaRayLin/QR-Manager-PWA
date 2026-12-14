# SUMMARY — qrlabelfill1：蝦皮寄件單自動裁白並等比例放到最大填滿格子

## 一、改動檔案一覽

- `sticker-layout.js`：
  - 新增 `DEFAULT_WHITE_THRESHOLD = 245`（亮度門檻，容忍掃描雜訊與抗鋸齒淺灰）與 `DEFAULT_CROP_MARGIN_RATIO = 0.015`（裁切後在內容外保留約 1.5% 小邊，保護內容與條碼靜區）。
  - 新增純函式 `detectContentBounds(rgba, width, height, options)`：
    - 掃描 RGBA 像素並計算合成於白底後的有效亮度，找出非白內容的最小外框（`minX..maxX`, `minY..maxY`）。
    - 在內容外保守加上約 `1.5%`（`Math.ceil(Math.max(contentWidth, contentHeight) * marginRatio)`，至少 1 px，且夾限於原圖範圍內）的緩衝白邊，不切到邊框或條碼靜區。
    - 若整頁皆為空白、近白（有效亮度 ≥ 245）或全透明，回傳 `hasContent: false, cropped: false` 並維持原圖尺寸不裁切。
  - 匯出 `detectContentBounds`、`DEFAULT_WHITE_THRESHOLD`、`DEFAULT_CROP_MARGIN_RATIO`。
- `sticker.js`：
  - 新增 `cropCanvasToContent(sourceCanvas)`：於 PDF 頁以原本高解析（`TARGET_PDF_SCALE = 4.2`，約 302 dpi）渲染至 canvas 後，透過 `L.detectContentBounds` 偵測內容外框並做 1:1 像素裁切（不重新縮放、維持條碼與 QR 清晰度）；若偵測不到內容或讀取失敗則自動保留原圖不裁。
  - `importPdfFiles` 改以裁切後的 `labelCanvas` 儲存於寄件單物件與產生清單縮圖。
  - `buildShippingCell` 維持使用 `L.fitMediaToBox(src.width, src.height, rect.width, rect.height, { paddingMm: SHIPPING_PADDING_MM })`，因此「縮進 1 格（105 × 49.5 mm）」與「佔直向連續 3 格（105 × 148.5 mm）」皆自動套用：依裁切後比例比較旋轉 90° 與不旋轉哪個放得較大、等比例縮放不變形、並水平垂直置中。
  - 感謝回函 QR 貼紙（每張一格與多張同格）、名稱顯示、選格 UI、列印設定均未變動。
- `sw.js`：
  - 快取版本從 `qr-manager-v13` 升至 `qr-manager-v14`。
- `test-sticker.cjs`：
  - 更新 `sw.js` 快取版本斷言為 `qr-manager-v14`，並驗證 `sticker.js` 已串接 `L.detectContentBounds`。
  - 新增第 14 項純 Node 測試，以程式合成之假 A6 寄件單像素資料（不含任何真實資料）驗證：
    - 含四周白邊、下方約 1/3 空白與淺灰雜訊／抗鋸齒邊緣時的內容外框偵測與 1.5% 靜區小邊保留。
    - 裁切後偏橫式時於 1 格自動選 0°（不旋轉）、等比例放大、不變形且置中。
    - 裁切後仍為直式時於 1 格自動旋轉 90° 放大置中，於直向 3 格保持 0° 放大置中。
    - 全白頁、近白頁、全透明頁不裁切；滿版內容回傳 `cropped: false`；無效輸入拋出 `RangeError`；瀏覽器 `vm` 全域正確暴露 `detectContentBounds`。

---

## 二、測試結果

- `node test-sticker.cjs`：**PASS**（原有 13 項 + 新增第 14 項合成寄件單自動裁白與旋轉／等比例放大／置中測試全數通過）。
- 語法檢查：`node --check sticker-layout.js && node --check sw.js && node --check test-sticker.cjs && node --check sticker.js`：**PASS**。

---

## 三、剩下的疑慮

1. **無頭瀏覽器與實機列印未執行**：本機未安裝 Playwright，未實際在瀏覽器以 PDF.js 載入真實 PDF 渲染並量測實印成品；核心像素裁切與縮放／旋轉／置中邏輯已由 `sticker-layout.js` 純函式與 `test-sticker.cjs` 合成資料驗證，建議驗收時於瀏覽器實測真實蝦皮寄件單（1 格與直向 3 格）並確認條碼／QR 掃描正常。
2. **極端髒點／掃描邊框**：目前採單一像素亮度門檻（`effectiveLuma < 245`），對數位產生的蝦皮 PDF 寄件單最保守且不會誤切細框線或字元筆畫；若未來匯入掃描件而在頁面角落出現深色汙點，裁切範圍會保留到該汙點為止（不會切壞內容，只會縮減裁白幅度）。
3. **直向 3 格若裁切後寬略大於高**：若某張寄件單裁切後呈現略偏橫式（寬 > 高），於直向 3 格（105 × 148.5 mm）會依「旋轉 90° 與不旋轉哪個較大就用哪個」原則自動轉 90° 放到最大並置中；一般含上下條碼與收寄件資訊的直式寄件單裁白後仍以直式居多，會維持不旋轉。
