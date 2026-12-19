# 前端 Todo（依 docs/SPEC.md §6、§7、§10、§14）

後端（§14 第 1–3 項）已完成：allocator、D1 + Worker API、`/api/status` 輪詢格式、`/phase` 自動補 seed。

## A. 骨架與基礎建設（§14-4）
- [x] 安裝 Vite + React 19 + Tailwind v4 + TanStack Query + React Router
- [x] 前端獨立 tsconfig（DOM lib、JSX），`npm run typecheck` 同時檢查前後端
- [x] Vite dev server 把 `/api` proxy 到 `wrangler dev`
- [x] `wrangler.jsonc` 加 Workers Static Assets（SPA fallback，`/api/*` 先進 Worker）
- [x] 設計 token：六色、圓角 20px、2px 綠框、實心投影、深色模式（§6.0、§6.5）
- [ ] 字型：內文 Noto Sans TC 已接上；jf open 粉圓需把字型檔放到 `public/fonts/jf-openhuninn-2.1.ttf`
- [x] 共用元件：Card、Button（按下投影收合）、槲寄生分隔線、插圖佔位元件
- [x] API client（`{ error }` 錯誤格式）與 `/api/bootstrap` query
- [x] 全站輪詢 hook：每 3 秒 `GET /api/status`
- [x] 身分狀態：`personId` / `homePersonId`，所有快取依 personId 分開存（§3）
- [x] Header 常駐「你是 X ▾」身分切換選單：全員、已填標記、一鍵切回自己
- [x] 階段切換「冒出按鈕」，不自動換頁（§6）

## B. 身分選擇頁 `/` + 填禮物描述頁 `/gift`（§14-5）
- [x] `/`：hero 橫帶 + 名單點選，選完依 phase 導向
- [x] `/gift`：單行輸入 1–60 字、送出、錯誤顯示
- [x] 「我上次提交的內容」讀 `lastGift:<personId>`，註明清快取會消失
- [x] 進度：「還沒填：誰」；全員填完但仍 collecting →「等管理員開放排序」
- [x] phase 變 ranking → 冒出「可以開始挑禮物了 →」

## C. 排志願序頁 `/rank`（§14-6）
- [x] 我的志願序（↑↓✕）+ 禮物池（+），滿 `RANK_DEPTH` 後 + 變灰
- [x] 草稿存 `rankDraft:<personId>`
- [x] 「完成排序」空的時候顯示「完成（這次不排，交給系統）」，空陣列也送出
- [x] 文案：留空不會吃虧、排到自己的禮物不會分給你
- [x] 「還沒排：誰」

## D. 等待頁 `/wait`
- [x] 「已交禮物描述 x/n ／ 已交志願序 y/n ／ 還沒交：誰」
- [x] phase 變 revealed → 冒出「🎁 結果出爐了，點開看看 →」

## E. 管理控台 `/admin`（§14-7）
- [x] secret 存 `sessionStorage`
- [x] 進度表（每人禮物／志願序狀態 + updated_at），全員齊就點亮推進鈕
- [x] ① 開放排序（`/phase`，顯示缺誰）② 執行抽選（`/draw`，預覽統計）③ 公布（`/reveal`）
- [x] 每顆都要二次確認
- [x] 選用：`commit-seed` + 顯示 hash
- [ ] 「標記退出」（§9）：後端還沒有這支端點

## F. 公布頁 `/result`（§14-8）
- [x] 我的卡片翻牌動畫；`rank ≤ RANK_DEPTH` 才顯示順位句
- [x] 「換個人查看」
- [x] 傳遞鏈：垂直鏈、每一步寫出禮物描述、最後畫回第一人、長度 2 標「互換」
- [x] 全部志願序：在拿到的那一項打 ✓
- ~~查詢對照表、彩蛋（統計／搶禮物故事／驗算）~~ 決定拿掉：與傳遞鏈重複、太細節
- [x] 彩帶；`prefers-reduced-motion` 降級為淡入

## G. 部署與收尾（§14-9、10）
- [ ] PWA manifest + theme-color
- [ ] 控台產生入口 QR code
- [ ] 換上真正的插圖素材
- [ ] `wrangler deploy`
- [ ] 11 人假資料全流程演練、真手機測試

## H. 兩種禮物：正常版／跳蚤版（SPEC §1.3）
- [x] migration 0002：gifts / prefs 加 kind，state 每種各一份；既有資料視為正常版
- [x] API：描述與志願序可只送一種；gifts / result 帶 ?kind=；抽選與公布分開
- [x] 每種各一組 seed（分開公布時不外洩另一場的種子）
- [x] /gift、/rank、/result 正常版／跳蚤版切換，切換時保留輸入
- [x] 進度分成「都還沒填／正常版還沒填／跳蚤版還沒填」
- [x] /rank 提醒按完成；有分頁沒看過時先確認
- [x] 管理控台：開放排序一起、抽選與公布各自
- [ ] 線上資料庫遷移：先備份 → 用備份在本機演練 → 遷移 → 部署

## I. 參加名單（SPEC §1.4）
- [x] 後台可設定誰不參加正常版／跳蚤版；開放排序時忽略不參加的人
- [x] 同一人的身分不互相抽到：名單標 samePersonAs，開放排序前檢查可行性（SPEC §1.5）
- [x] 真實名單移出版控（roster.local.ts），repo 只留範例
- [x] 後台可從排序階段退回填描述（SPEC §2）
