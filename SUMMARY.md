# SUMMARY — qrfix1：撞號防覆蓋、同一格 QR < 18mm 防呆、SW 平滑更新

> **Git 狀態：尚未 commit。**  
> 本 worktree 的 `.git` 指向工作區外的 `/workspace/codex/QR-Manager-PWA/.git/worktrees/QR-qrfix1`，在此執行環境因 worktree 權限無法存取母儲存庫 `.git` 目錄（`git diff`／`git commit` 回報 `fatal: not a git repository`）。依任務限制不繞過權限，保留乾淨工作樹，待具備母儲存庫 `.git` 權限時直接於 `qrfix1` 分支執行 `git diff --check`、`git diff --stat 06293dd -- links.json` 與 `git commit -m "qrfix1: ..."`。

---

## 一、改動檔案一覽

### 新增檔案
- `sw-update.js`：獨立 UMD Service Worker 更新控制模組（瀏覽器掛載 `globalThis.QrSwUpdate`，Node 可 `require` 並注入 `navigator`／`document`／`window`／`location` 供單元測試）。負責 `register('sw.js', { updateViaCache: 'none' })`、偵測 `reg.waiting` 與 `updatefound`（僅在已有 `controller` 時顯示橫幅，首次安裝靜默）、`visibilitychange` 回前景更新檢查（至少間隔 60 秒且吞掉離線錯誤）、點擊「重新整理」前檢查 `window.hasUnsavedStickerWork?.()` 並發送 `{ type: 'SKIP_WAITING' }`，以及 `controllerchange` 僅在按過按鈕的分頁重載一次、其他分頁僅顯示「另一個分頁已更新，請重新整理」。
- `tests/qrfix1.test.js`：依規格第 5 節撰寫之 18 項 `node:test` 單元測試（全 mock／`vm`，不連網、不裝套件），涵蓋撞號防覆蓋 #1–#11 與提示／匯入差異檢查、QR 掃描安全評估與靜態入口檢查 #12–#13、SW `install`／`message`／`activate`／`fetch` 與 `sw-update.js` 生命週期 #14–#17。

### 修改檔案
- `sync-utils.js`：
  - 新增 `isIdCollision` 與撞號自動順延邏輯於 `mergeDraftWithRemote`：無 `baseItem` 且 `url` 或 `name` 不同（排除兩邊 `url` 非空且相同）、或 `base.url === ''` 且兩邊填不同非空 `url` 或各填不同非空 `name`（且不等於 `base.name`、排除 `url` 非空且相同）時判定為撞號。
  - 撞號固定保留遠端原號、本機順延至 `remote ∪ local ∪ base` 純數字編號最大值 `+1`（`padStart(3, '0')`，不回填空洞）附加於清單最後；`resolveConflicts: 'local'` 永遠不影響撞號項目。
  - 回傳新增 `renumbered: [{ from, to, remote, local }]`、`sharedBlankIds`（有 base、base 缺此 id、兩邊相同且 `url === ''`）與 `stats.renumberedCount`；撞號不列入 `conflicts`。
  - 新增 `formatRenumberPrompt`（超過 6 筆仍列出全部對應號碼）、更新 `formatMergeSummary`（加「撞號順延 039→040」與 `sharedBlankIds` 提醒）、新增 `findImportChangedUrlIds`／`formatImportConfirm`。
  - 更新 `executePublishFlow`：加入 `confirmRenumber`（先於 `confirmConflict`，任一取消即中止不 PUT、不改動輸入）；已連線且遠端 SHA 不符時改走合併路徑，不再直接丟錯。
- `app.js`：
  - `publish()` 傳入 `confirmRenumber: t => confirm(t)`；發布成功若有 `renumbered`，強制 `render()`、派發 `window.dispatchEvent(new CustomEvent('qr-renumbered', { detail: renumbered }))`，並以 `alert` 顯示完整順延對應表。
  - 匯入備份確認訊息改呼叫 `SyncUtils.formatImportConfirm(items, data.items)`，列出目前非空網址在匯入後會變動（含變空或消失）的編號（最多 20 個＋總數）；無差異時沿用原訊息。
  - 移除原本行 40 的 `navigator.serviceWorker.register('sw.js')`（改由 `sw-update.js` 接管），保留同行的 `beforeunload` 與 `beforeinstallprompt`。
- `letter.js`：監聽 `qr-renumbered`，以單次 `Map` 對應更新 `letterSelection`，避免連鎖替換；若對話框開啟中同步重繪選項。
- `sticker-layout.js`：
  - 新增並匯出純函式 `assessQrScanSafety(items, qrPlan, packMode, occupiedSlots)` → `{ safe, count, qrSizeMm, suggestedSlot }`（僅 `all-in-one` 且 `qrPlan.qrTooSmall` 為 `safe: false`；`suggestedSlot` 取第一個未佔用且重算後 ≥ 18 mm 之格號，無則 `null`）。
  - 警告文字由「但仍可預覽列印」改為「輸出前需再次確認」，保留「QR 可能太小不好掃」。
  - 未更動預設模式（`all-in-one`）、`computePackedCellLayout` 尺寸與 `qrTooSmall` 計算、以及 12 格配對邏輯。
- `sticker.js`：
  - `#stickerWarning` 警告區加入兩顆修正按鈕：「移到第 N 格（可掃）」（有 `suggestedSlot` 才顯示）與「改成每張一格」（空格不足時停用並註明原因）；兩者皆清除 `qrSlotsAutoInitialized` 後重新 `renderAll()`。
  - 新增共用確認函式 `confirmQrScanSafety`，套用於主視窗「下載 A4 PDF」、開啟預覽、預覽視窗「直接下載 A4 PDF」（使用 `w.confirm`）與預覽視窗「瀏覽器列印」（使用 `w.confirm`）；訊息含組數、mm 與「手機可能掃不到」，同一次點擊只問一次，取消則不執行。
  - 監聽 `qr-renumbered` 以單次 `Map` 同步 `selectedQrIds`。
  - 掛載 `window.hasUnsavedStickerWork = () => shippingLabels.length > 0` 供 `sw-update.js` 更新前提醒。
- `sticker.css`：新增 `.sticker-warning-actions` 按鈕列樣式。
- `sw.js`：
  - `CACHE` 升級為 `qr-manager-v18`，`ASSETS` 加入 `'sw-update.js'`。
  - `install` 改用 `ASSETS.map(u => new Request(u, { cache: 'reload' }))`，移除無條件 `self.skipWaiting()`。
  - 新增 `message` 監聽，僅在 `e.data?.type === 'SKIP_WAITING'` 時呼叫 `self.skipWaiting()`。
  - `activate` 僅刪除 `k.startsWith('qr-manager-') && k !== CACHE`，保留同網域其他 PWA 快取並保留 `self.clients.claim()`。
  - `fetch` 改帶 `{ cache: 'no-cache' }`，離線退回改查 `caches.open(CACHE).then(c => c.match(e.request))`；`links.json`／`go.html`／`go.js` 略過規則不變。
- `index.html`：在 `app.js` 之後以 `defer` 載入 `sw-update.js`。
- `style.css`：新增 `.sw-update-banner` 橫幅樣式並於 `@media print` 隱藏。
- `tests/qrux1.test.js`：依規格第 5 節更新無 base／空白碼撞號斷言（改用 `base.url` 非空繼續驗證覆蓋流程）、已連線 SHA 不符改驗證走合併保留遠端項目、快取版號斷言升級 `qr-manager-v18` 並加入 `sw-update.js`／`QrSwUpdate` 驗證。
- `test-sticker.cjs`：`sw.js` 快取版號斷言同步升級為 `qr-manager-v18`（原有尺寸與 `QR 可能太小不好掃` 斷言皆未改）。
- `links.json`：**完全未改動**（改動前後 SHA-256 皆為 `705c06cd69b7e85e7cedae241a5eeedeb180ad2c7785b66e5113297368999b25`）。
- `serve15.log`：未碰觸（工作樹中不存在此檔）。

---

## 二、測試與檢查結果

### 通過項目
- `node --test tests/qrux1.test.js tests/qrfix1.test.js`：**PASS（29 / 29 全數通過）**
  - `tests/qrfix1.test.js`：18 / 18 通過（規格第 5 節 #1–#17 與額外 >6 筆對應表／匯入差異提示測試）。
  - `tests/qrux1.test.js`：11 / 11 通過。
- `node test-sticker.cjs`：**PASS（全部通過）**
- 語法檢查：`node --check` 對 `sync-utils.js`、`app.js`、`sticker.js`、`sticker-layout.js`、`letter.js`、`sw.js`、`sw-update.js`、`tests/qrux1.test.js`、`tests/qrfix1.test.js`、`test-sticker.cjs`：**PASS（全數通過）**
- 空白與程式碼自檢：全部新增與修改檔案無尾端空白、無 CRLF、無殘留 `console.log`／`debugger`。
- `links.json` 完整性檢查：前後 `sha256sum` 一致，零變更。

### 未跑／受環境限制項目
- `test.cjs`、`test-letter.cjs`、`test-envelope.cjs`、`test-deployment.cjs`：需要 `playwright`（本環境未安裝，依限制不安裝套件，未執行）。
- `git diff --check`、`git diff --stat 06293dd -- links.json`、`git commit`：因 worktree `.git` 指向工作區外路徑而受限，尚未執行；請於具備母 repo `.git` 存取權限的終端補跑並 commit。
- 實機未驗項目：
  1. 兩台實體裝置同時建立相同編號後發布合併與貼紙重印流程。
  2. iPhone／桌面已安裝 PWA 從 `qr-manager-v17` 過渡升級到 `qr-manager-v18` 之橫幅提示與多分頁不強制重載行為。
  3. 貼紙實際列印後以手機掃描測試（特別是第 1 格 4 組 17.5 mm vs 移至第 3 格 19.5 mm）。

---

## 三、保守取捨與剩下疑慮

1. **撞號僅能於發布時偵測**：本系統為純靜態 PWA，新增編號當下不會即時向 GitHub 鎖號；若發布前已將本機新增的貼紙印出，發布後若發生撞號順延，仍需人工依 `alert` 對應表改印新號貼紙。
2. **沒有 `base` 的舊草稿採保守判定**：若本機草稿沒有先前連線存下的 `qr-base:...` 基準快照，且同一編號與遠端網址不同，系統會保守視為撞號（保留遠端原號、本機順延新號），寧可多一筆新號也絕不覆蓋遠端既有用戶網址。
3. **兩邊皆建立完全相同的空白碼**：不自動順延（避免重複發布造成整批空白碼倍增），而是合併為單筆並透過 `sharedBlankIds` 在摘要提醒「若都印出請勿分給不同客人」。
4. **瀏覽器快捷鍵 `Ctrl+P` 無法攔截**：在預覽視窗若使用者直接按 `Ctrl+P` 或瀏覽器選單列印，JavaScript 無法攔截確認，但開啟預覽視窗前已經由 `confirmQrScanSafety` 二次確認過一次，預覽視窗內的「直接下載 A4 PDF」與「瀏覽器列印」按鈕亦皆會透過 `w.confirm` 再次確認。
5. **確認互動採用原生 `confirm`／`alert`**：維持與既有 `app.js` 互動與自動化對話框攔截相容；當撞號筆數非常多時原生對話框排版較緊湊，但已確保完整列出所有 `from → to` 對應號碼。
