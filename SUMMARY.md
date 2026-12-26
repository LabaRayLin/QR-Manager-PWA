# SUMMARY — qrux1：自動合併發布、本機記住權杖、12 格 A4 起始格成對排入與直接下載 PDF

## 一、改動檔案一覽

### 新增檔案
- `sync-utils.js`：抽離純邏輯 UMD 模組（瀏覽器掛載 `globalThis.QrSyncUtils`，Node 可 `require` 測試），提供遠端與本機草稿智慧合併（支援 2-way 與 3-way 基準比對）、衝突偵測與確認提示格式、合併摘要格式化、完整發布流程協調（`executePublishFlow`）、本機權杖記憶讀寫清除，以及嚴格排除權杖的備份 JSON 建構（`createBackupPayload`）。
- `a4-pdf.js`：抽離無外部相依的純 JS 單頁標準 A4 PDF 1.4 產生器（瀏覽器掛載 `globalThis.A4Pdf`，Node 可 `require` 測試），固定輸出單頁 `/Count 1`、`/MediaBox [0 0 595.28 841.89]`（`210 × 297 mm`），支援 JPEG XObject 嵌入、純向量 QR 模組矩形（`buildQrVectorRects`）與純向量裁切輔助線，並產出精確位元組偏移之 `xref` 表。
- `tests/qrux1.test.js`：以 Node 內建 `node --test` 撰寫之單元與流程測試（全 mock／fixture，不呼叫真實 GitHub API、不含真實權杖），共 11 項測試。

### 修改檔案
- `index.html`：
  - 於「專用權杖」欄位旁加入「記住在此瀏覽器」勾選框（`#rememberToken`，預設不勾選），並更新說明文字。
  - 依序載入 `sync-utils.js` 與 `a4-pdf.js`。
- `style.css`：新增 `.token-row`、`.token-field`、`.token-remember` 版面與手機 RWD 樣式。
- `app.js`：
  - 啟動時透過 `QrSyncUtils.restoreTokenState(localStorage)` 還原記住狀態與權杖欄位；監聽 `#rememberToken` 切換與 `#token` 輸入同步寫入／立即清除 `localStorage`；按「清除權杖」同步取消勾選並清空本機儲存權杖。
  - 「備份 JSON」改由 `QrSyncUtils.createBackupPayload(items)` 產生，確保絕不含權杖與記住設定。
  - `connect()` 與成功 `publish()` 時另外於 `localStorage` 記錄基準快照（`qr-base:...`）供後續 3-way 合併判斷。
  - `publish()` 在尚未連線讀取（`!connected`）時改走 `QrSyncUtils.executePublishFlow`：自動先向 GitHub 抓取最新 `links.json` 與最新 SHA 並智慧合併；無衝突直接以最新 SHA 發布並顯示合併摘要；遇同編號內容衝突則跳出清楚清單請使用者確認，取消則不發布、不改動任何資料；若 `PUT` 回應 409／422 則安全中止且不改動本機草稿或默默覆蓋遠端。
  - 保留既有「先連線讀取再編輯發布（含外部裝置 SHA 檢查）」與「備份／匯入 JSON」流程。
- `sticker-layout.js`：
  - 完整保留既有 v16 滿格排版、裁白與第 1／6 列 5 mm 安全邊計算。
  - 新增並匯出 `PAIRED_START_SLOTS = [1, 3, 5, 7, 9, 11]`、`DEFAULT_SHOW_CUT_GUIDES = true`、`isValidPairedStartSlot`、`getPairedSlotCapacity` 與 `planPairedAssignments(startSlot, pairs, options)`。
- `sticker.js`：
  - 新增「起始格位選擇（第 1／3／5／7／9／11 格）」下拉選單（`#stickerStartSlot`）與「成對排入（左寄件單＋右 QR）」快捷按鈕（`#stickerPairedFill`），依序排入 `(start, start+1)`、`(start+2, start+3)`……；超出剩餘格位或遇已佔用格位採保守處理，清楚提示且絕不覆蓋超出範圍或既有內容；完整保留原本單格自由點選、替換、3 格切換與清空功能。
  - 「印裁切輔助線」預設改為開啟（`DEFAULT_SHOW_CUT_GUIDES = true`）。
  - 新增一鍵「下載 A4 PDF」（`#downloadStickerPdf`）與預覽視窗內的「直接下載 A4 PDF」按鈕，改以 `A4Pdf.buildSinglePageA4Pdf` 直接產生並下載標準單頁 A4 `sticker-a4-12grid.pdf`（不依賴瀏覽器列印對話框，同時保留預覽／瀏覽器列印選項）。
- `sticker.css`：新增 `.sticker-paired-bar` 與 `.sticker-start-select` 控制列樣式。
- `sw.js`：快取版本由 `qr-manager-v16` 遞增為 `qr-manager-v17`，並將 `sync-utils.js`、`a4-pdf.js` 加入 `ASSETS`。
- `test-sticker.cjs`：同步 `sw.js` 快取版本斷言為 `qr-manager-v17`。
- `links.json`：**完全未改動**（`git diff origin/main -- links.json` 為空）。

---

## 二、三項需求實作摘要

### 需求 1：本機草稿自動合併發布
- 使用者尚未先按「連線並讀取清單」即直接填權杖按「發布全部變更」時，系統先向 GitHub 讀取最新 `links.json` 與最新 SHA，再透過 `QrSyncUtils.mergeDraftWithRemote` 合併：
  - 保留遠端全部既有項目，不會因為本機草稿缺項而刪除遠端資料。
  - 保留本機新增項目，並在有先前同步基準（`qr-base:...`）且遠端該編號未變動時，無衝突保留本機修改項目。
  - 若同一編號在遠端與本機皆存在且內容不同（無基準或雙方皆有修改），不直接覆蓋，透過 `confirm` 列出所有衝突編號與遠端／本機摘要；使用者按「取消」即中止且不改動任何本機或遠端資料；使用者按「確定」才以本機草稿覆蓋衝突編號並發布。
  - 無衝突時一步完成合併與發布，並顯示明確摘要（如「已自動合併遠端 37 筆＋本機新增 1 筆並發布，正在追蹤部署。」）。
  - 發布沿用剛取得的最新 SHA；若期間遠端再度異動導致 GitHub 回應 409／422，僅報錯中止而不改動本機狀態、不靜默覆蓋。
  - 發布結果沿用 `{ version: 1, revision, items: [{ id, name, url, enabled }] }` 格式，與 `go.html`／`go.js` 完全相容。

### 需求 2：本機記住權杖（可選開關）
- **預設值**：**關閉（`false`，`DEFAULT_REMEMBER_TOKEN = false`，`#rememberToken` 預設未勾選）**。
- 勾選開啟時僅存於瀏覽器 `localStorage`（`qr-remember-token = '1'` 與 `qr-saved-token`），絕不寫入 repo、絕不匯出至備份 JSON。
- 取消勾選或點擊「清除權杖」時，立刻清除 `localStorage` 中的 `qr-saved-token` 與 `qr-remember-token`。
- 重開頁面時若先前有勾選，自動還原勾選狀態並帶入權杖欄位。
- 備份 JSON 由 `createBackupPayload(items)` 產生，僅輸出 `{ version: 1, items }`，嚴格排除任何權杖或記住設定。

### 需求 3：12 格 A4 排版起始格、成對排入、裁切線預設開啟與直接下載 A4 PDF
- **起始格位與成對排入**：提供第 1／3／5／7／9／11 格起點（對應剩餘 6／5／4／3／2／1 組位置），按「成對排入（左寄件單＋右 QR）」會從選定起點起依序排入 `(start, start+1)`、`(start+2, start+3)`……。若為多張寄件單且處於 `all-in-one` 模式，會自動切換為「每張貼圖一格」以逐組對應；單張寄件單配多組貼圖時則保留 `all-in-one` 全塞右格。組數超出剩餘容量或遇既有手動佔用格位時，保守保留未衝突結果、提示超出／佔用格位，且絕不回繞或覆蓋其他格位。
- **裁切輔助線**：預設改為開啟（`DEFAULT_SHOW_CUT_GUIDES = true`），對話框、預覽頁與直接下載 PDF 皆同步套用。
- **標準單頁 A4 PDF 直接下載**：以 `a4-pdf.js` 產生標準單頁 A4（`210 × 297 mm`，MediaBox `[0 0 595.28 841.89]`）PDF 直接下載 `sticker-a4-12grid.pdf`。寄件單維持 pdf.js 原生高解析度（套用既有裁白、自動旋轉 90° 與 5 mm 安全邊）、貼圖文字以 300 DPI Canvas 渲染、QR Code 與裁切輔助線皆以純 PDF 向量路徑繪製，避免縮放模糊或 JPEG 雜訊影響掃描。

---

## 三、PWA 快取版本變化

- `sw.js`：`CACHE` 由 `qr-manager-v16` 遞增為 `qr-manager-v17`。
- `sw.js` `ASSETS`：新增 `'sync-utils.js'` 與 `'a4-pdf.js'`。

---

## 四、測試結果

### 通過項目
- `node --test tests/qrux1.test.js`：**PASS（11 / 11 通過）**
  - 涵蓋遠端保留＋本機新增／3-way 修改合併、同編號衝突偵測、衝突取消不改動／確認覆蓋發布、無權杖與 409/422 安全中止、已連線外部 SHA 保護、權杖記憶預設關閉／儲存／取消立即清除／重開帶入、備份不含權杖、起始格 1/3/5/7/9/11 成對排入與超出／佔用保守處理、裁切輔助線預設開啟、單頁 A4 PDF 結構／MediaBox／向量 QR／裁切線／xref 偏移驗證、以及 `sw.js` v17 與瀏覽器全域匯出。
- `node test-sticker.cjs`：**PASS（原有 15 項全數通過）**
- 語法檢查：`node --check sync-utils.js a4-pdf.js app.js sticker-layout.js sticker.js sw.js tests/qrux1.test.js test-sticker.cjs deployment.js connection-options.js go.js letter.js envelope.js`：**PASS（全數通過）**；`index.html`、`go.html` 無內嵌 `<script>`。
- `git diff --check`：**PASS（無空白／格式錯誤）**。
- `git diff origin/main -- links.json`：**空（`links.json` 38 筆資料完全原封不動）**。

### 既有瀏覽器 E2E 測試對照基線
- `node test.cjs`、`node test-deployment.cjs`、`node test-letter.cjs`、`node test-envelope.cjs`、`node check-envelope.cjs`：皆回報 `Error: Cannot find module 'playwright'`。
- 對照 `origin/main` 基線：本環境未安裝 `playwright`（且依限制不可安裝套件；`check-envelope.cjs` 亦含本機 Windows 路徑 `P:/...`），屬於環境既有基線限制，非本次改動引入之問題。

---

## 五、保守取捨與剩下的疑慮

1. **無基準 2-way 衝突策略偏保守**：若使用者在從未連線同步過的狀態下編輯了與遠端相同編號的項目，系統無法區分哪一邊較新，一律視為衝突並請使用者確認，寧可多一步確認也不默默覆蓋遠端。
2. **衝突確認使用原生 `confirm`**：為維持與既有 `connect()`／匯入確認流程及既有 Playwright `page.on('dialog', d => d.accept())` 的相容性，衝突提示採瀏覽器原生確認視窗（最多列出前 6 筆明細並附完整衝突編號清單）；若一次有大量衝突編號，原生視窗閱讀空間較有限。
3. **直接下載 A4 PDF 之瀏覽器實測**：`a4-pdf.js` 之 PDF 1.4 位元組結構、MediaBox（`595.28 × 841.89 pt`）、`/Count 1`、`xref` 偏移與向量 QR／裁切線均已由自動化測試驗證，但因環境無 Playwright／瀏覽器，Canvas 300 DPI 中文字型排版外觀與實際 Chrome／Edge／Safari 下載觸發建議於實機瀏覽器開頁快速目視確認一次（仍保留「預覽貼紙 A4／列印」作為備援）。
4. **記住權杖之安全性**：勾選「記住在此瀏覽器」會將 Fine-grained PAT 存於 `localStorage`（同源腳本可讀），因此預設維持關閉並於介面加註說明；共用電腦仍建議不要勾選或使用完按「清除權杖」。
