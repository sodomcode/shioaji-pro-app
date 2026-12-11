# CUSTOM.md — 本 fork 的客製化紀錄

上游：Sinotrade/shioaji-pro-app。同步上游時先看這份，衝突多半在下列檔案。

## Phase 1：期貨下單券商抽象化（國票微台）

- 新增 `src/lib/broker/settings.ts`：期貨下單券商設定（預設國票，2026-12-12 使用者指定；允許正式環境仍預設關閉）、能力宣告。
- 新增 `src/lib/broker/waterland.ts`：國票 Adapter，接本機 ibforder
  （預設 http://localhost:5007），只支援微台 TMF；市價改 IOC 限價 ± N 點
  （預設 27，設定可改）；不支援改價／改量／持倉／保證金查詢；
  委託以 `waterland:` id 前綴標記，獨立 store + 約 1 秒輪詢回報。
- 新增 `src/components/futures-broker-settings.tsx`：設定 UI（帳號分頁）。
- 修改 `src/lib/shioaji.ts`：`placeFuturesOrder` 選國票時分流；
  `cancelOrder` 依 `waterland:` 前綴分流；改價／改量對國票拒絕；
  組合單選國票時拒絕。
- 修改 `src/lib/trade.ts`：`placeQuickOrder` 國票期貨不要求永豐期貨帳戶、
  確認視窗標明國票、確認期間切換券商拒送；全部刪單涵蓋國票委託。
- 修改 `src/components/order-ticket.tsx`：國票拒絕括號單與分倉，確認標示國票。
- 修改 `src/components/grid-ticket.tsx`：國票拒絕網格鋪單與跟隨。
- 修改 `src/components/bottom-dock-orders.tsx`：合併顯示國票委託（標「國票」），
  隱藏改價／改量編輯器。
- 修改 `src/components/settings-dialog.tsx`：帳號分頁掛入券商設定。

報價維持永豐、證券下單不動；期貨預設券商國票（測試環境在 setup 預寫永豐，上游測試以永豐下單為前提）。
Phase 2/3 計畫（個股期、持倉查詢、改價減量、SSE 回報、CORS 修正）
見使用者計畫草案，未實作。

- K 線週期新增 3m（2026-12-12 使用者指定）：`CHART_INTERVALS`、台股/美股 TIMEFRAMES（載入 5/6 天）、workspace spec schema enum 同步。
- 本機一鍵啟動腳本 `start-local.bat` + `scripts/start-local.ps1`（2026-12-12）：shioaji server 21322、ibforder 5007、Vite 5173，已在跑的跳過。
- 樞紐點 ZigZag 指標（2026-12-12）：移植使用者 kline.html pivot-core.js 規則至 `src/lib/pivot.ts`，註冊為內建 overlay 指標 `pivot`（k 預設 2、潛在樞紐可開關；不含比例水平線）。
- K 線十字線改 CrosshairMode.Normal 跟隨滑鼠（2026-12-12 使用者指定；原預設 Magnet 吸附收盤價）。
- 選取商品持久化（sj-pro-last-selected）：F5/重啟自動還原上次商品並刷新資訊，不再依賴自選清單第一檔（自選同步 403 時原本無商品、K 線舊、五檔空）。
