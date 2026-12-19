# 交換禮物分配網站 — 規格書

> v1 草案 ｜ 最後更新 2026-12-18

## 0. 概要

朋友圈的交換禮物網站，部署在公開網域，所有人用自己的手機操作。

1. **填禮物描述** — 每人寫**一行**描述自己帶的禮物（例：「喜歡喝咖啡的人會用到」）
2. **排志願序** — 大家看到匿名的全部禮物描述，排出想要的順序（可留空）
3. **程式分配** — 演算法算出一組盡可能讓大家拿到前面志願的分配，現場公布

設計目標：手機優先、排序時匿名、結果最佳化而非猜拳、任何人可重算驗證、零成本、公布時有儀式感且沒帶手機的人也能被告知。

**規模假設**：`n < 20`（已確認）；每人帶 1 份拿 1 份（嚴格 1:1）；志願序深度 `RANK_DEPTH = 8`。
此規模下成本矩陣最大約 `3.2e13`，距離 `Number.MAX_SAFE_INTEGER`（`9.0e15`）有近 300 倍餘裕，不需要 BigInt（§5.2）。演算法本身支援更大的 `n`，超出安全範圍時會明確拋錯，不會靜默算錯。

---

## 1. 資料模型

### 1.1 參加者名單

```ts
// src/config/roster.local.ts（不進版控；範例見 roster.example.ts）
export const ROSTER = [
  { id: 'p01', name: '小明' },
  { id: 'p02', name: '小華' },
] as const

export const RANK_DEPTH = 8
```

名單不進版控（repo 公開），`npm install` 會從範例建立；`npm run deploy` 拒絕部署範例名單。改動需重新部署。活動名單在開始前就確定，不做報名流程。

### 1.2 D1 schema

```sql
CREATE TABLE gifts (
  gift_id    TEXT PRIMARY KEY,          -- 隨機 12 字元，與 owner 無關聯
  owner_id   TEXT NOT NULL UNIQUE,      -- ROSTER 的 person id
  descr      TEXT NOT NULL,             -- 一行描述
  updated_at INTEGER NOT NULL
);

CREATE TABLE prefs (
  person_id  TEXT PRIMARY KEY,
  ranking    TEXT NOT NULL,             -- JSON array of giftId
  updated_at INTEGER NOT NULL
);

CREATE TABLE state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
-- phase       'collecting' | 'ranking' | 'drawing' | 'revealed'
-- seed_commit sha256(seed)，進入 ranking 前寫入並公開
-- seed        實際種子，reveal 時才公開
-- result      JSON，見 §5.3
```

**`gift_id` 必須隨機**（`crypto.randomUUID()` 取前 12 字）。不可由 `owner_id` 衍生、不可用遞增序號 —— 否則提交順序會洩漏主人身分。

### 1.3 兩種禮物：正常版與跳蚤版

每人帶**兩份**禮物：正常版（`normal`）與跳蚤版（`flea`），兩種都必須帶。
兩種是**兩場各自獨立的交換**：各自一人帶一份、拿一份，禮物池、志願序、分配結果都分開，互不混用。

| 項目 | 規則 |
|---|---|
| 資料 | `gifts`、`prefs` 多一欄 `kind`，每人每種各一列（`UNIQUE (owner_id, kind)`、`PRIMARY KEY (person_id, kind)`） |
| 階段 | 每種各有自己的階段（state key `phase:normal` / `phase:flea`），各自走 §2 的階段機 |
| 開放排序 | **兩種一起**：兩種描述都全員填完，管理員按一次 `/phase` 才會同時進 `ranking` |
| 抽選 | **分開抽**：`/draw { kind }`，先抽的那種截止，另一種的志願序可以繼續改 |
| 公布 | **分開公布、不限順序**：`/reveal { kind }` |
| 種子 | **每種各一組** seed 與 commit（`seed:<kind>`、`seed_commit:<kind>`）。分開抽選時若共用種子，先公布的那場會在另一場還能改志願序時就把種子公開，commit–reveal 就失效了（§8） |
| 結果 | `result:<kind>` |

前端：
- `/gift`、`/rank`、`/result` 上方都有「正常版／跳蚤版」切換。切換時兩個分頁的輸入都保留。
- **`/gift` 只有一顆送出鈕，只送有填、且和上次不同的那幾種**。只填一種代表只想更新那一種，另一種不送，伺服器上的舊描述不會被覆蓋。
- **`/rank` 只有一顆「完成排序」**，送出所有還能排的種類（留空也送）。若某種從沒打開過、也沒排、也沒交過，先提醒「X 還沒看過，要直接交給系統分配嗎？」。頁面上方常駐提醒「要記得按下完成排序」。
- 進度一律分成互不重疊的三組：**都還沒填／正常版還沒填／跳蚤版還沒填**。
- `/result` 還沒公布的那種分頁顯示「還沒公布」。
- 本機快取 key 加上 `:<kind>`（`lastGift:<personId>:<kind>`、`rankDraft:<personId>:<kind>`）；舊的無 kind key 視為正常版，自動搬過去。

資料遷移（`migrations/0002_two_kinds.sql`）：既有的禮物、志願序、seed、結果一律視為正常版，跳蚤版從 `collecting` 開始。

### 1.4 參加名單

管理員可在控台逐人設定是否參加正常版／跳蚤版（預設都參加）。例：有人帶了兩份正常版，
第二份用獨立身分參加，該身分不參加跳蚤版。

- 存在 `state` 表：`excluded:<kind>:<personId>` 這個 key 存在就是不參加，不需要 migration。
- `POST /api/admin/participation` `{ personId, kind, participating }`，該種抽選前（`collecting`、`ranking`）都能改，之後 409。
- 不參加的那一種：開放排序不檢查他的描述、進度不列他、禮物池與抽選不含他，也不能送描述或志願序（403）。
- 已填的描述與志願序保留在資料庫，改回參加就恢復。排序中要加回來的人必須已有描述（那時不能再填）。
- 排序中改為不參加：他的禮物立刻從清單隱藏；別人已交的志願序不用重交，**抽選時以當下名單為準**，移除不參加者的禮物、後面的順位往前遞補。
- 已知取捨：排序中切換名單時，比對清單前後差異看得出那份禮物是誰的。
- 每種至少要 2 人參加才能開放排序。
- `/api/status` 每人每種多一個 `participating`。

### 1.5 同一人的多個身分

一人帶多份時，每多一份就開一個身分，並在名單標記本尊：`{ id: 'p08', name: '小明（第二份）', samePersonAs: 'p01' }`。
**同一人的身分不會互相抽到**；志願序裡若排了，比照排到自己的禮物直接忽略。

- `samePersonAs` 一律指向本尊，不串接。演算法只收通用的 `groupOf`（personId → 組別），不認識特定 id；「不能拿自己的」是「不能拿同組的」的特例。
- 可行條件：每一組的身分數 ≤ 該種參加身分數的一半（Hall 定理）。開放排序與抽選前都會檢查，不符回 409／400。
- 抽選當下的 `groupOf` 存進 `result:<kind>`，公布後列在 `verification.groupOf` 供重算。公布前 API 不透露。

---

## 2. 階段機

```
collecting ──→ ranking ──→ drawing ──→ revealed
 填禮物描述     排志願序      計算中      公布結果
```

唯一能往回的是 `ranking → collecting`（管理員按 `POST /api/admin/reopen`，抽選前才行），其餘單向；`revealed` 後完全鎖死。階段檢查一律在伺服器端執行。

| 階段 | 允許寫入 | 誰推進到下一階段 |
|---|---|---|
| `collecting` | `POST /api/gift` | 管理員 `POST /api/admin/phase` |
| `ranking` | `POST /api/prefs` | 管理員 `POST /api/admin/draw` |
| `drawing` | 無（管理端點除外） | 管理員 `POST /api/admin/reveal` |
| `revealed` | 無 | — |

**每一步都由管理員按，不自動推進。** 理由：若全員填完就自動開放，最後一個人按下送出的瞬間
全部描述就凍結，而總會有人突然想改。由管理員在現場看大家都好了才開放，
順便多一道把關（例如有人描述寫得太容易被認出，可以先請他改）。

前端輪詢到 `11/11` 但階段仍是 `collecting` 時，顯示「大家都填完了，等管理員開放排序」；
管理員控台同步顯示「可以開放排序」。

`collecting -> ranking` 的前置是已有 seed（§8）。管理員若沒提早執行 `commit-seed`，
伺服器會在推進的**同一個 transaction** 內自動補上 —— 少一顆非按不可的按鈕，
而且 seed 必定產生在「所有志願序都還不存在」的時點，commit–reveal 的性質不受影響。

**退回填描述**（`reopen`）：還在 `ranking` 的種類一起退回，已抽選的不動。描述、seed 與 commit 保留；
**志願序全部刪除、`gift_id` 全部換新**，避免有人憑原本的排序（或手機裡的舊草稿）對出哪段描述改成了哪段。
舊草稿的 id 對不上就自動失效；`state` 的 `round:<kind>` 加一，`/api/status` 的 `rounds` 讓前端重抓清單。
已知取捨：記得舊清單的人仍看得出哪些描述是新的；`/api/status` 的更新時間又能看出誰剛改過，兩者對照可能猜出主人。

---

## 3. 身分與匿名性

**不做身分驗證**：進站後從名單點選自己是誰，存 `localStorage`。沒有密碼或 token。
參加者彼此認識，加一層 PIN 只會製造「忘記密碼」的摩擦。接受「可冒名提交」，但用資料設計讓冒名得不到有價值的資訊。

### 身分可隨時切換（代操情境）

參加者中有長輩，實際上會由別人拿自己的手機代為操作。因此**切換身分不是例外路徑，是常態功能**：
header 常駐一顆 `你是 小明 ▾`，點開列出全部名單、勾出目前身分，並在每個名字旁標示「已填／未填」，
幫忙的人一眼看得出還要幫誰。另記住本機第一次選的身分，幫完可一鍵切回自己。

連帶要求：**所有本機快取都要依 `personId` 分開存**。一支手機服務多個人，
快取若只有一格，幫阿公填完切回自己就會看到阿公的內容。

| key | 內容 |
|---|---|
| `personId` | 目前身分 |
| `homePersonId` | 本機第一次選的身分（「切回自己」用） |
| `lastGift:<personId>` | 該身分上次提交的描述 |
| `rankDraft:<personId>` | 該身分尚未送出的志願序草稿 |

| 資料 | 公開 API | 機制 |
|---|---|---|
| 禮物描述清單 | ✅ | 剝除 `owner_id`，每次請求重新打亂順序 |
| 禮物 → 主人 | ❌ | `owner_id` 在 reveal 前絕不離開伺服器 |
| 自己上次提交的描述 | ❌ | 伺服器不回傳，只從 `localStorage['lastGift:<personId>']` 讀並顯示在頁面下方 |
| 誰已提交 | ✅ | 只回傳名字與時間，不含內容 |
| 任何人的志願序 | ❌ | 僅管理端點可讀；reveal 後全部公開供驗算 |
| 分配結果 | 僅 `revealed` 後 | |

**規則：排序頁必須顯示全部 `n` 份禮物，包含自己那份。**
若伺服器針對 `personId` 濾掉他自己的禮物，冒名者就能用消去法反推該人的禮物是哪一份。改為全部顯示，由伺服器在分配時自動忽略「排到自己禮物」的項目。

### 已知並接受的風險

| 風險 | 緩解 |
|---|---|
| 冒名提交／覆蓋他人資料 | 記錄 `updated_at`，進度頁顯示每人最後提交時間，異常看得出來 |
| 代操者看到被代操者的描述 | 無法緩解，也不需要 —— 他就是幫忙打字的人。但那份描述會留在**他的**手機快取裡（`lastGift:p10`），切換身分後看得到。接受 |
| 管理員挑結果 | commit–reveal 種子（§8） |
| 謊報偏好得利 | 偏好對象是匿名描述，無從判斷怎麼謊報才有利 |
| 管理員 secret 外洩 | 只存於 Worker env 與管理員手機，不進版控 |

---

## 4. API

與前端同源（Workers 同時服務靜態資產與 `/api/*`）。全部 JSON，錯誤回 `{ error }` + 適當 status。

### 公開端點

| 端點 | 說明 |
|---|---|
| `GET /api/bootstrap` | `{ phases: { normal, flea }, roster, rankDepth, seedCommits: { normal, flea } }` |
| `GET /api/gifts?kind=` | 某一種的 `[{ giftId, descr }]`，**不含 ownerId**，每次請求重新 shuffle。**該種在 `collecting` 時回 403**，該種 `revealed` 後額外附 `ownerName` |
| `POST /api/gift` | `{ personId, descrs: { normal?, flea? } }`，至少一種；**沒給的那種不動**。依 `(personId, kind)` upsert（不換 `gift_id`）。該種僅 `collecting`。每段 1–60 字、單行；一種不合法則整筆不寫入。全員填完也**不會**自動推進階段（§2） |
| `POST /api/prefs` | `{ personId, rankings: { normal?, flea? } }`，至少一種，依 `(personId, kind)` upsert。該種僅 `ranking`（有一種已截止則整筆 403）。長度 ≤ `RANK_DEPTH`、不得重複、元素須是**同一種**的禮物。**允許空陣列**、**允許含自己的禮物**（分配時忽略） |
| `GET /api/status` | 輪詢端點，見下 |
| `GET /api/result?kind=` | 該種 `revealed` 前回 403 |

`POST /api/prefs` 同時是「我排好了」。留空是合法答案，所以**沒有紀錄分不出「還沒排」與「想留空」** ——
前端即使志願序是空的也必須送出一次（空陣列），伺服器才會建立該筆紀錄、進度才算得出 9/11。
送出後仍可重複覆蓋，不鎖定。

`GET /api/status` 是全站的輪詢端點（每 3 秒），同時餵三個地方：階段切換偵測、「還沒填：誰」、身分切換選單的已填標記。
刻意與 `/api/bootstrap` 分開 —— 後者含 `roster`，太肥不適合輪詢。

```jsonc
{
  "phases": { "normal": "collecting", "flea": "collecting" },
  "rounds": { "normal": 0, "flea": 0 },   // 被退回填描述的次數（§2）
  "total": 11,
  "gifts": [{ "personId": "p01", "name": "小玉",
              "normal": { "done": true, "updatedAt": 1766... },
              "flea":   { "done": false, "updatedAt": null } }],
  "prefs": [{ "personId": "p01", "name": "小玉",
              "normal": { "done": false, "updatedAt": null },
              "flea":   { "done": false, "updatedAt": null } }]
}
```

只有 `done` 與 `updatedAt`，**絕不含任何描述內容或志願序內容**。

`GET /api/gifts` 在 `collecting` 回 403 的理由：該階段 `/api/status` 看得到「誰剛剛交了」，
若同時能讀清單，比對前後差異就能把新出現的描述對上那個人。描述只在 `ranking` 之後才需要被看到。

`GET /api/result` 回傳：

```jsonc
{
  "assignment": [
    { "receiver": "小明", "giftId": "0b19...",
      "giftDescr": "外出實用小物", "giver": "小華", "rank": 1 }
  ],
  "cycles": [["小明","小華","羊駝"], ["柴柴","貓貓"]],
  "rankHistogram": { "1": 8, "2": 3, "unranked": 0 },
  "worstRank": 3,
  "contested": [
    { "giftDescr": "喜歡喝咖啡的人會用到",
      "contenders": ["小明","柴柴"], "winner": "柴柴" }
  ],
  "verification": {
    "seed": "3f81...", "seedCommit": "9f2c...", "rankDepth": 8,
    "persons": ["p01", "p02"], "gifts": ["a7f3...", "0b19..."],
    "ownerOf": { "a7f3...": "p02" },
    "groupOf": { "p01": "p01", "p08": "p01" },
    "rankings": { "p01": ["a7f3...", "0b19..."] }
  }
}
```

`assignment` / `cycles` / `contested` 用顯示名；`verification` 一律用 `personId` / `giftId`
—— 它要被原樣餵回 `allocate()` 重算，顯示名可能重複（§9）。
`cycles` 的每個節點是 `{ personId, name, giftId, giftDescr }`，其中 `giftId` 是**他帶來的**那份。

### 管理端點

需 header `X-Admin-Secret`（Worker secret）。

| 端點 | 作用 |
|---|---|
| `POST /api/admin/commit-seed` | 提早產生兩種各自的 seed 並公開 `sha256(seed)`。僅 `collecting`，只能執行一次（第二次回 409）。**選用** —— 不呼叫的話 `/phase` 會自動補上 |
| `POST /api/admin/phase` | 兩種一起推進 `collecting -> ranking`。前置：全員兩種描述都填了（否則 409，`missing: { normal, flea }` 列出缺誰）。若還沒有 seed，在同一個 transaction 內一併產生 |
| `POST /api/admin/reopen` | 還在 `ranking` 的種類一起退回 `collecting`，描述保留、志願序刪除、`gift_id` 換新（§2）。都不在 `ranking` 則 409 |
| `GET /api/admin/prefs` | 讀取全部志願序（含 `kind`） |
| `POST /api/admin/draw` | `{ kind }`：該種 `phase -> drawing` 後跑演算法寫入 `result:<kind>`，另一種不受影響。**冪等**：已有結果則回傳既有結果，不重算。回傳的 preview 只有統計，**不含 assignment** |
| `POST /api/admin/reveal` | `{ kind }`：該種 `phase -> revealed`，公開該種的 seed 與志願序。兩種不限順序 |

`drawing` 只能由 `/draw` 進入、`revealed` 只能由 `/reveal` 進入 —— 否則會出現「沒有結果的 drawing」。
`/draw` 先把階段推到 `drawing`（擋住 `/api/prefs` 的寫入）再讀志願序，確保計算途中資料不會被改；
但禮物數量的檢查要在推進階段**之前**做，否則抽選失敗就會卡在回不去的 `drawing`。

---

## 5. 分配演算法

`n` 個人、`n` 份禮物，每人有部分嚴格偏好序。硬限制：不能拿到自己帶的禮物。
這是 House Allocation Problem；`n ≥ 2` 且每組同一人的身分不超過一半時（§1.5），「無自配的完美匹配」必然存在，所以永遠有解。

**不採用「比第一名、重複猜拳」**：貪心會讓先決定的人破壞後面的最佳解。少數人委屈一名可以讓最倒楣的人明顯不那麼慘，猜拳只是把「誰倒楣」隨機化，沒有把餅做大。
> 猜拳保留為氣氛環節：公布頁的 `contested` 會講「誰跟誰搶同一份、誰讓了誰」，但不影響分配。

**系統只有一種分配邏輯，寫死為 `lexmin`，不提供切換。** 可切換的演算法等於讓管理員能「跑過幾種、挑最順眼的公布」，直接架空 §8 的 commit–reveal。

### 5.1 目標：字典序最小化

先讓「最慘的人」盡可能不慘，再讓拿到第一志願的人盡可能多。

令 `c_r` = 拿到第 r 志願的人數（沒排到歸入 `r = D+1`）。對向量
`(c_{D+1}, ..., c_2, c_1)` 做字典序最小化。

### 5.2 求解步驟

**前處理（sanitize）**，依序：移除自己帶的禮物 → 移除不存在的 `giftId` → 移除重複（保留第一次）→ 截斷至 `RANK_DEPTH`。

`rank(i, g)` = 列表中的 1-based index；不在列表則為 `D+1`；`ownerOf[g]` 與 `i` 同一人（§1.5）則**無此邊**。

**步驟 1 — 求 `k*`（最倒楣的人的志願序）**

```
for k = 1 .. D+1:
    E_k = { (i,g) : groupOf[ownerOf[g]] != groupOf[i]  and  rank(i,g) <= k }
    if hopcroftKarp(E_k) 是完美匹配: k* = k; break
```
`k = D+1` 時必定可行，迴圈保證終止。

**步驟 2 — 在 `rank ≤ k*` 的子圖上做 min-cost perfect matching**

先做 **rank 壓縮**：只有在子圖中實際出現過的 rank 值才佔一個位數（未出現的 `c_r` 恆為 0，拿掉不影響字典序但能壓低指數）。壓縮後的 rank 記為 `e`，最大值 `m`。

```
B        = n + 1
cost     = B^e                 （允許的邊）
sentinel = n * B^m + 1          （禁止或 rank > k* 的邊）
```

**為什麼這就是字典序最小化**：總成本 `Σ c_r · B^e`。因為 `Σ c_r = n < B`，每位數都小於進位基底，總成本就是 `(c_m, ..., c_1)` 的 base-B 表示且不會進位。最小化這個數字 ⟺ 從最高位（最差志願）開始逐位字典序最小化。∎

`sentinel` 大於任何可行解的總成本，而步驟 1 已證明可行，所以最佳解不會用到禁止邊。
數值安全斷言：`sentinel * 2 < Number.MAX_SAFE_INTEGER`（Hungarian 中間值量級約 2 倍最大成本）。

求解器：Hungarian（最短增廣路變體）`O(n³)`。

**步驟 3 — 在所有最佳解中均勻抽選**

不讓 Hungarian 的 tie-breaking 決定哪一組最佳解勝出（它偏好什麼取決於實作細節，講不清楚也驗不了）。改成先把「所有同樣好的解」圈出來，再依 seed 從中均勻抽一組。

**圈出所有最佳解（tight 子圖）**：由 LP 對偶的互補鬆弛條件，Hungarian 終止時的對偶位能 `u, v` 滿足所有邊 `cost(i,g) ≥ u_i + v_g`，匹配邊取等號。稱取等號的邊為 **tight**。

- tight 子圖的任一完美匹配，總成本 `= Σu + Σv =` 最佳值 → 它是最佳解
- 任一最佳解的每條邊都必須 tight，否則總成本嚴格大於 `Σu + Σv`

兩個方向都成立，所以 **「所有最佳解」 ≡ 「tight 子圖的所有完美匹配」**。
（成本全為整數 ⇒ `u, v` 也全為整數，可直接用 `===` 判斷是否 tight。）

**計數與抽樣**：把 tight 子圖切成連通分量（匹配邊必定 tight ⇒ 每個分量的列數 = 行數），各分量獨立處理 —— 完美匹配集合是各分量的笛卡兒積，各分量各自均勻即整體均勻。

每個分量用子集合 DP 計數：`g[S]` = 把第 `m - |S|` 列起的所有列完美配進行集合 `S` 的方法數，`O(2^m · m)`。再用 self-reducibility 逐列抽樣：在第 `i` 列以 `g[S \ {j}] / g[S]` 的機率抽行 `j`。這讓每組完美匹配被抽中的機率恰為 `1 / 總數`。

**規模上限**：分量大小 > `MAX_SAMPLING_COMPONENT`（= 18）時退回 Hungarian 的單一解，結果用 `sampling: 'deterministic'` 標示。仍是最佳解、仍可重算驗證，只是不保證均勻。實測最壞情況（全員留空）m=18 約 3 ms、m=20 約 11 ms，而 Workers 免費方案每次請求只有 10 ms CPU。

**實際規模的成本**：11 人全員留空（最稠密）實測 **0.07 ms**、最佳解共 14,684,570 組（= 錯排數 D(11)）。離上限有兩個數量級餘裕，**所以不需要強制大家填志願序** —— 強制只會壓縮 DP 的內層迴圈，主導成本的 `2^m` 外層迴圈不變；而且硬要人排滿會產生雜訊志願，演算法分不出雜訊與真心，反而讓結果更不公平。

> ⚠️ **均勻 ≠ 每個人拿到每份禮物的機率相同。** 某人拿到某份禮物的機率是「含這條邊的最佳解數 ÷ 總數」，會受其他人有幾種配法影響；只有在結構完全對稱時才等於均分。保證的是「每一組同樣好的分配被選中的機率相同」。
> 公布頁**刻意不顯示任何機率**（§7）。

### 5.3 輸出

```ts
type AllocationResult = {
  algorithm: 'lexmin'                   // 固定值，供未來格式辨識
  seed: string
  assignment: Record<PersonId, GiftId>  // 保證是無固定點的排列
  rankOf: Record<PersonId, number>
  rankHistogram: Record<string, number> // '1'..'8' | 'unranked'
  worstRank: number                     // = k*
  sampling: 'uniform' | 'deterministic' // 見步驟 3
  optimalCount: number                  // 同樣好的分配共幾組（deterministic 時為 0）
  cycles: PersonId[][]
  contested: Array<{ giftId; contenders: PersonId[]; winner: PersonId }>
}
```

**`cycles`**：`assignment` 是排列，排列必然可分解成不相交的環。定義 `giveTo(p) = q`，其中 `assignment[q] === giftOf[p]`（「p 帶的禮物給了 q」），對其做環分解。因為禁止自配，**所有環長度必定 ≥ 2**。這是公布頁傳遞鏈的資料來源（§7）。

**`contested`**：被兩人以上排在第一志願的禮物。

### 5.4 實作位置

`src/allocator/`，單一進入點 `allocate(input): AllocationResult`。純函式：無 I/O、無 `Date.now()`、無 `Math.random()`（隨機性只來自 `seed`）。因此能同時在 Worker、瀏覽器（供任何人驗算）與 Node 測試環境執行。

---

## 6. 前端頁面

| 路由 | 頁面 | 條件 |
|---|---|---|
| `/` | 選擇「我是誰」 | 未選身分 |
| `/gift` | 填禮物描述 | `collecting` |
| `/rank` | 排志願序 | `ranking` |
| `/wait` | 等待中 | `drawing` 或已提交完畢 |
| `/result` | 公布結果 | `revealed` |
| `/admin` | 管理控台 | 需 secret |

選完身分存 `localStorage.personId`，之後依 `phase` 自動導向。
Header 常駐 `你是 小明 ▾`，點開即身分切換選單（§3，代操長輩用，列出全員與已填標記）。

**階段切換一律是「冒出按鈕」，不自動換頁。** 全站每 3 秒輪詢 `GET /api/status`，
`phase` 一變就在畫面上顯示 `可以開始挑禮物了 →` 之類的按鈕，由使用者自己按。
不自動跳轉的理由：有人可能正在重寫描述，換頁會把輸入丟掉。

### 6.0 視覺設計

手繪聖誕邀請卡調性：平塗插圖、略不規則的輪廓、簡潔不擁擠。可愛但不幼稚。

```
背景   #EAC247   奶油黃
卡面   #FFF9E9   奶油白
文字   #2C5236   森林綠
強調   #B83A2C   磚紅（主要動作）
框線   #1E2240   深藍紫（取自插圖的四肢線條）
徽章   #E09A2B   芥末黃（取自插圖）
```

對比度（WCAG AA 內文需 4.5）：綠字／黃底 5.20、綠字／奶油卡 8.44、奶油字／紅鈕 5.43、紅字／奶油卡 5.43，**全數達標**。
但奶油卡／黃底只有 1.62 —— **單靠底色分不出卡片邊界**，所以卡片一律帶 2px 綠框。這剛好就是手繪剪貼質感要的東西。

- **卡片**：奶油白、圓角 20px、2px 綠框、`3px 3px 0 rgba(30,34,64,.25)` 無模糊實心投影
- **按鈕**：磚紅填滿 + 奶油字，同框同影；按下時投影收合 + `translate(2px,2px)`
- **分隔線**：中央置入槲寄生小圖，不用純線
- **點擊目標** ≥ 48px
- **字型**：標題 jf open 粉圓（SIL OFL 圓體），內文 Noto Sans TC
- **動畫**：翻牌 + 彩帶；`prefers-reduced-motion` 時全部降級為淡入

插圖素材（去背 PNG，直接疊在黃底上）：

| 素材 | 內容 | 位置 |
|---|---|---|
| `hero` | 雪人、糖果杖、聖誕老人、精靈、馴鹿、聖誕樹 | `/` 頂部滿版橫帶 |
| `present` | 紅禮物盒角色 | `/gift` 標題旁、`/result` 翻牌背面 |
| `elf` | 倒立精靈 | `/wait` |
| `ornament` | 奔跑的條紋吊飾 | `/rank` 標題旁 |
| `mistletoe` | 槲寄生 | 分隔線飾件 |
| `cheers` | 碰杯 | 頁尾 |

插圖本身的綠是**橄欖綠**（#484800 / #787800，偏黃），與 UI 的森林綠不同色相。
UI 維持森林綠（可讀性與一致性），橄欖綠只活在插圖內部 —— 兩者之間永遠隔著奶油卡，不直接相鄰。

邀請卡感只給 `/` 與 `/result`。`/gift`、`/rank` 是表單，裝飾壓到最低（標題旁一個小角色就好），
共用同一套色與字型但密度收緊 —— 否則 11 列重複點擊會被花邊淹掉。

### 6.1 填禮物描述

單一輸入框（一行描述，1–60 字）+ 送出。下方顯示「我上次提交的內容」，
**資料來自本機快取 `lastGift:<personId>`**（§3），UI 要註明清快取會消失是正常的。
文案提示：描述要讓人判斷想不想要，但不要寫到被認出是你。

進度區塊顯示 `還沒填：小美、小明`（來自 `GET /api/status`），**但看不到任何人的描述** ——
`GET /api/gifts` 在 `collecting` 階段回 403。

兩段式提示：
輪詢到 `11/11` 但階段仍是 `collecting` → `大家都填完了，等管理員開放排序`（此時仍可改描述）；
管理員開放後輪詢到 `phase === 'ranking'` → 冒出 `可以開始挑禮物了 →`。

### 6.2 排志願序

**不用 drag-and-drop** —— 手機上拖拉長列表會與頁面捲動打架。用兩段式點選：

```
我的志願序 (3/8)
 1. 喜歡喝咖啡的人會用到   [↑][↓][✕]
 2. 外出實用小物           [↑][↓][✕]
 3. 廚房用品               [↑][↓][✕]
───────────────────────────────────
禮物池
 保溫杯好朋友                  [+]
 香氛小物                      [+]

沒想法可以留空或只排幾個，留空不會吃虧（由系統隨機分配）。
清單中若有你自己的禮物，排了也不會分配給你。
───────────────────────────────────
         [ 完成排序 ]
還沒排：小美、小明
```

志願序滿 `RANK_DEPTH` 後 `[+]` 變灰。選填加強：可長按拖曳（`dnd-kit` long-press sensor）作為輔助，但 ↑↓ 必須永遠可用。

**「完成排序」即使留空也必須按一次。** 留空是合法答案，沒有紀錄分不出「還沒排」與「想留空」（§4）。
按鈕文案要讓留空的人也願意按：空的時候顯示 `完成（這次不排，交給系統）`。按完仍可回來改，不鎖定。

未送出的內容存 `rankDraft:<personId>`，切換身分或關掉頁面都不會掉。

**不強制填志願序**（即使只要求 1 個也不強制）。效率上沒有必要（§5.2 步驟 3），而且硬要人排滿會產生雜訊志願 —— 演算法分不出雜訊與真心，那個假的第 2 志願會真的去跟別人搶禮物，反而讓結果更不公平。用文案鼓勵即可。

### 6.3 等待頁

`已交禮物描述 11/11 ✅ ／ 已交志願序 9/11 ／ 還沒交：小美、小明`。
資料來自每 3 秒的 `GET /api/status` 輪詢，**不需要手動重新整理**；`phase` 變成 `revealed` 時冒出
`🎁 結果出爐了，點開看看 →`（按鈕本身就是翻牌卡）。

### 6.4 管理控台

控台是整場活動的唯一遙控器 —— 三個階段轉換全在這裡按，每顆都要二次確認。

| 區塊 | 內容 |
|---|---|
| 登入 | secret 輸入，存 `sessionStorage`（不是 `localStorage`） |
| 進度表 | 每人的禮物／志願序狀態 + `updated_at`，全員齊了就把對應的推進鈕點亮 |
| ① 開放排序 | `POST /phase`，前置檢查缺誰。按下去才凍結描述 |
| ② 執行抽選 | `POST /draw` → 預覽 `rankHistogram` / `worstRank` / `sampling` / `optimalCount`，**不含 assignment** |
| ③ 公布 | `POST /reveal` |
| 選用 | `commit-seed` + 顯示 hash（想早點給大家截圖存證才按，不按 ① 會自動補） |

### 6.5 其他

PWA manifest + `theme-color`；入口 QR code（控台可產生）；深色模式跟隨系統；全繁體中文。

---

## 7. 公布頁

**① 我的卡片（翻牌動畫）**
```
   你要拿的禮物是…  [點擊翻開]
        ↓
 🎁「喜歡喝咖啡的人會用到」
    來自 → 小華

  恭喜你拿到第 1 順位想要的禮物 🎯

      [ 換個人查看 ▾ ]
```
「換個人查看」可選名單中任何人，用來幫沒帶手機的朋友查。

順位訊息的規則：`rank ≤ RANK_DEPTH` 才顯示；`rank > RANK_DEPTH`（拿到的不在自己排的順位內，含完全沒填）**整句不顯示**，只秀禮物與來源。

**不顯示任何機率。** 「你有 83% 的機率拿到這份」這類數字現場沒人想聽解釋，徒增困惑。`optimalCount`（同樣好的分配共幾組）可以不放。

**② 傳遞鏈**（資料來自 `cycles`）

**垂直鏈，不畫環狀圖。** 手機是直向長螢幕，環狀 SVG 在 390px 寬只會擠成一團。

```
第 1 圈（7 人）
   小明
    │
    給 🎁「喜歡喝咖啡的人會用到」
    │
    ▼
   小華
    │
    給 🎁「外出實用小物」
    │
    ▼
    ⋮
   阿強
    │
    給 🎁「廚房用品」
    │
    ▼
   小明

第 2 圈（2 人・互換）
   小芳
    │
    給 🎁「…」
    │
    ▼
   大雄
    │
    給 🎁「…」
    │
    ▼
   小芳
```

每一步直接寫出是哪份禮物（`A 帶的禮物給 B`）。最後一步照樣畫回第一個人，不另寫「回到 XX」，
整圈讀起來是同一種句型。長度 2 的環同樣這樣畫，只在標題標示「互換」。

傳遞鏈已經能查到「某某該拿誰的禮物」，**不另做查詢對照表**（會重複）。
**不做大字模式** —— 代操情境已由身分切換（§3）涵蓋，長輩是由旁邊的人拿手機幫忙查。

**③ 全部志願序**
每個人排了什麼，並在他最後拿到的那一項旁打 ✓。拿到的不在志願序內（含留空、沒交）就沒有勾。

**不放統計、搶禮物故事與驗算按鈕** —— 對現場來說太細節。
`/api/result` 仍回傳 `verification`，有需要時可以離線用 `allocate()` 重算驗證（§8）。

---

## 8. Commit–Reveal 種子

1. 進入 `ranking` 之前（含 `/phase` 的自動補產生）：伺服器產生 32 bytes 隨機 `seed`（不公開），公開 `sha256(seed)`。只會發生一次。
2. `draw` 用這個 seed 跑演算法。
3. `reveal` 公開 `seed` 本身。

關鍵是**時點**不是誰按：seed 必定產生在「任何志願序都還不存在」的時候。
所以管理員手動提早按 `commit-seed`，或讓 `/phase` 自動補，安全性等價。

任何人都能驗證 `sha256(公開的 seed) === 一開始公布的 commit`，確認 seed 沒被換過。配合 §5.4 的純函式與 `/api/result` 公開的 `verification`，整條鏈路可獨立重現（公布頁不放驗算按鈕，見 §7）。

> 擋不住「管理員在 commit 前挑一個對自己有利的 seed」—— 但那需要事先知道所有人的志願序（還沒填），不可行。

---

## 9. 邊界狀況

| 狀況 | 處理 |
|---|---|
| `n < 2` | 拒絕抽選 |
| `n === 2` | 必然互換，演算法自然得出 |
| 有人沒交描述 | 管理員無法推進到 `ranking`，控台顯示缺誰 |
| 有人報名後沒來 | 控台可「標記退出」，刪除該 person 與其 gift；他人志願序中引用到的 giftId 在 sanitize 時自動略過 |
| 完全沒人填志願序 | 退化為隨機 derangement |
| 所有人同一第一志願 | `k*` 自然上升，照常求出最平等的解 |
| 一人多份 / 沒帶 | v1 禁止（Person↔Gift 嚴格 1:1） |
| 同名參加者 | 顯示名可重複，內部一律用 `personId` |
| 清快取 / 換手機 | 重選身分即可，但「我上次提交的內容」會消失 |
| 有人填完後想改描述 | 階段仍在 `collecting` 就能直接覆蓋 —— 推進由管理員按，不會因為別人填完就被鎖住（§2） |
| 一支手機代操多人 | 身分切換 + 所有本機快取依 `personId` 分開存（§3） |
| 代操時排到一半被切走 | `rankDraft:<personId>` 分開存，切回來草稿還在 |
| 排序頁留空直接離開 | 不算「已排」。必須按一次「完成排序」才會建立紀錄（§4） |
| 寫入競態 | upsert 與階段轉換用 D1 transaction + 條件式 UPDATE |
| `revealed` 後想改 | 伺服器拒絕所有寫入 |

---

## 10. 技術棧與部署

Vite + React 19 + TypeScript + Tailwind v4 ／ TanStack Query（手動 refetch）／ Cloudflare Workers（Hono）+ D1 + Workers Static Assets ／ Vitest。

選 Cloudflare 的理由：前後端同源免 CORS、secret 原生支援、免費自訂網域、不會因閒置被暫停、無冷啟動。

```
src/
  allocator/            # 純函式演算法（零依賴、離線可測）
    index.ts            #   allocate() 進入點 + 後處理與自我驗證
    lexmin.ts           #   核心演算法（§5.2 步驟 1-2）
    tight.ts            #   由對偶位能圈出「所有最佳解」的子圖（步驟 3）
    uniform.ts          #   子集合 DP 計數 + 均勻抽樣（步驟 3）
    problem.ts          #   輸入驗證、sanitize、稠密索引結構
    hopcroftKarp.ts     #   二分圖完美匹配（求 k*）
    hungarian.ts        #   min-cost perfect matching + 對偶位能
    cycles.ts           #   排列的環分解
    prng.ts             #   可重現 PRNG（cyrb128 + sfc32）
    types.ts
  config/roster.ts      # 名單相關函式；名單本體在 roster.local.ts
  worker/               # Hono routes、D1 queries、階段守衛
  web/                  # React 頁面
migrations/
docs/SPEC.md
```

```bash
wrangler secret put ADMIN_SECRET
wrangler d1 create xmas-gift-exchange
wrangler d1 migrations apply xmas-gift-exchange
```

`ADMIN_SECRET` 與真實名單（`roster.local.ts`）都不進版控。

---

## 11. 可調設定

| 設定 | 預設 | 位置 |
|---|---|---|
| `ROSTER` | — | `src/config/roster.local.ts` |
| `RANK_DEPTH` | `8` | 同上 |
| `MAX_SAMPLING_COMPONENT` | `18` | `src/allocator/uniform.ts` |
| `ADMIN_SECRET` | — | Worker secret |

---

## 12. 測試計畫

### 演算法（優先，風險最高）

**對照組 = 暴力枚舉**（test-only）：`n ≤ 7` 時列舉所有 derangement，直接比較 rank 分布向量的字典序取最佳解。這是唯一可信的標準答案。

**性質測試**（隨機測資 1000+ 組，`n ∈ [2, 24]` 涵蓋實際規模並留餘裕，偏好完整度 0%–100%）：

1. 輸出永遠是完美匹配
2. 輸出永遠無自配
3. 相同 `(input, seed)` → 相同輸出
4. 不同 seed → 結果確實會變，且不偏袒 `ROSTER` 前面的人
5. `worstRank` 等於步驟 1 求出的 `k*`
6. `n ≤ 7` 時 rank 分布向量與暴力枚舉的字典序最佳解完全一致
7. Pareto 有效性：找不到「不讓別人變差就能讓某人變好」的重分配（小 `n` 暴力驗證）
8. `cycles` 覆蓋全部 n 人且所有環長度 ≥ 2
9. sanitize：自己的禮物／重複／不存在的 giftId／超過 `RANK_DEPTH` 都被正確剔除

**均勻抽樣**（§5.2 步驟 3）：

10. `n ≤ 6` 時「抽樣器的支撐集」== 「暴力枚舉出的最佳解集合」—— 不多一組（抽到非最佳解）也不少一組（某些最佳解永遠抽不到）
11. `optimalCount` 與暴力枚舉的最佳解數量一致；全員留空的 11 人 == 錯排數 `D(11) = 14684570`
12. 結構對稱的案例上，每組解出現次數落在期望值 ±50% 內
13. 子集合 DP：完全二分圖 == `n!`、扣掉對角線 == 錯排數、無完美匹配時精確為 `0`
14. 分量大小超過上限時 `sampling === 'deterministic'`，但結果仍是合法的無自配完美匹配

**邊界**：全空偏好、全員同一第一志願、單一人偏好完整其餘全空、`n = 2`。

### API

- 每個寫入端點在錯誤階段回 403
- **`GET /api/gifts` 絕不包含 `ownerId`（`revealed` 前）** —— 匿名性核心，需專門 regression test
- `GET /api/result` 在 `revealed` 前回 403
- 管理端點缺 secret / 錯 secret → 401
- `commit-seed` 第二次呼叫 → 409
- `draw` 重複呼叫冪等
- **全員填完描述後階段仍是 `collecting`** —— 不得自動推進（§2）
- 沒先 `commit-seed` 就按 `/phase` → seed 與 commit 被一併建立，且 `sha256(seed) === commit`
- `POST /api/prefs` 送空陣列 → 建立紀錄、`/api/status` 的 `prefs[].done` 轉 true
- `GET /api/status` 不含任何描述內容與志願序內容

### 手動

真手機（iOS Safari + Android Chrome）跑完整流程；11 人假資料演練一次完整活動。

---

## 13. 非目標（v1）

帳號與驗證、多活動／多房間、即時推播（改用 3 秒輪詢，見 §4）、禮物照片（會大幅提高被認出主人的風險）、禮物標題與標籤、一人多份（正常版＋跳蚤版這兩種除外，見 §1.3）、預算／性別分組、i18n。

---

## 14. 待辦

1. ~~`src/allocator/` 純函式 + 完整測試~~ ✅ 142 tests（含均勻抽樣）
2. ~~D1 migrations + Worker routes + 階段守衛 + API 測試~~ ✅ 60 tests
3. ~~`GET /api/status` 改版（輪詢用）+ `/phase` 自動補 seed~~ ✅
4. ~~前端骨架：設計 token、共用元件、插圖素材、輪詢 hook、身分切換~~ ✅
5. ~~身分選擇頁 + 填禮物描述頁~~ ✅
6. ~~排志願序頁~~ ✅
7. ~~管理控台~~ ✅
8. ~~公布頁（翻牌卡 / 垂直鏈 / 全部志願序）~~ ✅
9. `wrangler deploy` ✅ + QR code + PWA manifest
10. 假資料全流程演練
11. ~~兩種禮物（正常版／跳蚤版），§1.3~~ ✅ 221 tests
