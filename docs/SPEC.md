# 交換禮物分配網站 — 規格書

> 狀態：v1 草案（已與需求方確認主要決策）
> 最後更新：2026-12-18

---

## 0. 概要

一個給朋友圈使用的交換禮物網站，部署在公開網域，所有人用自己的手機操作。

流程分三步：

1. **填禮物描述** — 每人用一兩句話描述自己帶的禮物（例：「廚房用品」「外出實用小物」「喜歡喝咖啡的人會用到」）
2. **排志願序** — 大家看到**匿名**的全部禮物描述，排出自己想要的順序（可留空）
3. **程式分配** — 用演算法算出一組盡可能讓大家拿到前面志願的分配，現場公布

### 設計目標

| 目標 | 說明 |
|---|---|
| 手機優先 | 全程在手機瀏覽器完成，不需安裝 app |
| 匿名排序 | 排序時不知道哪份禮物是誰的，避免人情壓力 |
| 結果最佳化 | 不是「猜拳決定誰倒楣」，而是最大化整體滿意度 |
| 可驗證 | 任何人都能重算驗證結果沒被動手腳 |
| 零成本 | 完全在免費額度內運行 |
| 現場氣氛 | 公布時有翻牌儀式感，且沒帶手機的人也能被告知結果 |

### 規模假設

- 參加人數 `n`：10–30 人（演算法支援到 50 人以上，但 UI 針對 ~20 人最佳化）
- 每人帶 1 份、拿 1 份（嚴格 1:1）
- 志願序深度 `RANK_DEPTH = 8`（只排前 8 名，其餘一律視為「無所謂」）

---

## 1. 核心資料模型

### 1.1 名詞

| 名詞 | 說明 |
|---|---|
| **Person** | 參加者。名單**寫死在 repo**，不開放自行報名 |
| **Gift** | 禮物。與 Person 是 1:1，但 `giftId` 是**隨機產生**的，不可從中推回主人 |
| **Ranking** | 某人對 giftId 的偏好序（陣列，index 0 為第一志願） |
| **Assignment** | 最終分配，`personId -> giftId` 的一個排列 |

### 1.2 參加者名單（寫死）

```ts
// src/config/roster.ts
export const ROSTER = [
  { id: 'p01', name: '阿德' },
  { id: 'p02', name: '阿強' },
  { id: 'p03', name: '羊駝' },
  // ...
] as const

export const RANK_DEPTH = 8
```

> 名單改動需要重新部署。這是刻意的：活動名單在開始前就確定，不需要報名流程。

### 1.3 資料庫 schema（Cloudflare D1 / SQLite）

```sql
CREATE TABLE gifts (
  gift_id    TEXT PRIMARY KEY,          -- 隨機 12 字元，與 owner 無關聯
  owner_id   TEXT NOT NULL UNIQUE,      -- ROSTER 的 person id
  title      TEXT NOT NULL,             -- 短標題，例「咖啡周邊」
  descr      TEXT NOT NULL,             -- 描述，例「喜歡喝咖啡的人會用到」
  tags       TEXT NOT NULL DEFAULT '[]',-- JSON array，例 ["廚房","實用"]
  updated_at INTEGER NOT NULL
);

CREATE TABLE prefs (
  person_id  TEXT PRIMARY KEY,
  ranking    TEXT NOT NULL,             -- JSON array of giftId
  updated_at INTEGER NOT NULL
);

CREATE TABLE state (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
-- state 的 key：
--   phase        'collecting' | 'ranking' | 'drawing' | 'revealed'
--   seed_commit  sha256(seed) 的 hex，進入 ranking 階段前寫入
--   seed         實際種子，reveal 時才寫入 / 公開
--   result       JSON，見 5.5 的 AllocationResult
--   algorithm    'lexmin' | 'rsd' | 'ttc'
```

**`gift_id` 必須隨機**（`crypto.randomUUID()` 取前 12 字）。不可以用 `owner_id` 衍生、不可以用遞增序號——否則提交順序就會洩漏主人身分。

---

## 2. 階段機

```
collecting ──→ ranking ──→ drawing ──→ revealed
 填禮物描述     排志願序      計算中      公布結果
```

- 只有管理員能推進階段，且**單向不可回退**（`revealed` 後完全鎖死）
- 階段檢查**一律在伺服器端**執行，前端的 disabled 只是 UX

| 階段 | 允許的寫入 | 允許的讀取 |
|---|---|---|
| `collecting` | `POST /api/gift` | 禮物清單（匿名）、進度 |
| `ranking` | `POST /api/prefs` | 禮物清單（匿名）、進度 |
| `drawing` | 無（管理員 `/draw` 除外） | 進度 |
| `revealed` | 無 | 全部，含 seed 與所有人志願序 |

進入 `ranking` 之前，管理員必須先執行 `/commit-seed`（見 §8）。

---

## 3. 身分、匿名性與威脅模型

### 3.1 身分識別：不驗證

進站後從名單點選自己是誰，選擇存在 `localStorage`。**沒有密碼、沒有 token、沒有登入。**

**這是刻意的決定**：參加者是彼此認識的朋友，加一層 PIN 只會製造「忘記密碼」的摩擦。我們接受「可以冒名提交」，但用資料設計讓冒名**得不到任何有價值的資訊**。

### 3.2 匿名性保證

| 資料 | 公開 API 是否回傳 | 機制 |
|---|---|---|
| 禮物描述清單 | ✅ | **剝除 `owner_id`**，每次請求**重新打亂順序** |
| 禮物 → 主人 對應 | ❌ | `owner_id` 在 reveal 前絕不離開伺服器 |
| 自己上次提交的描述 | ❌ | 伺服器**不回傳**；只從 `localStorage` 讀，顯示在頁面最下方「我上次提交的內容」 |
| 誰已提交 | ✅ | 只回傳名字清單，不含任何內容 |
| 任何人的志願序 | ❌ | 僅 `X-Admin-Secret` 可讀；reveal 後全部公開供驗算 |
| 分配結果 | 僅 `revealed` 後 | |

### 3.3 一個關鍵連帶決定：排序頁顯示全部 n 份禮物

**排序頁不可以把「你自己那份」藏起來。**

理由：既然任何人都能冒名進入，若伺服器針對 `personId` 過濾掉他自己的禮物，冒名者就能用**消去法**反推出該人的禮物是哪一份。

改為：
- `GET /api/gifts` 對所有人回傳**完全相同的 n 份**（只是順序不同）
- 你自己認得出哪個是你寫的，但如果你把它排進志願序，**伺服器會在分配時自動忽略**
- UI 文案提示：「如果清單裡有你自己的禮物，排了也不會分配到你」

### 3.4 剩餘風險（已知並接受）

| 風險 | 緩解 |
|---|---|
| 冒名提交／覆蓋別人的描述或志願序 | 伺服器記錄 `updated_at`，進度頁顯示每人「最後提交時間」，異常看得出來 |
| 管理員算一次不滿意再重算 | commit–reveal 種子機制（§8）讓這件事無法隱藏 |
| 靠謊報偏好得利 | 演算法 A 理論上非策略防偽，但偏好對象是匿名描述，實務上無從操作。必要時可改用 RSD 或 TTC（兩者皆策略防偽） |
| 管理員 secret 外洩 | 只存在 Worker env 與管理員手機，不進版控 |

---

## 4. API

Base：與前端同源（Cloudflare Workers 同時服務靜態資產與 `/api/*`）。
全部 JSON；錯誤回 `{ error: string }` + 適當 HTTP status。

### 4.1 公開端點

#### `GET /api/bootstrap`
```jsonc
{
  "phase": "ranking",
  "roster": [{ "id": "p01", "name": "阿德" }],
  "rankDepth": 8,
  "seedCommit": "9f2c..."        // 若已 commit
}
```

#### `GET /api/gifts`
`collecting` / `ranking` / `drawing` / `revealed` 皆可讀。

```jsonc
[
  { "giftId": "a7f3c91b22de", "title": "咖啡周邊",
    "descr": "喜歡喝咖啡的人會用到", "tags": ["咖啡","飲品"] }
]
```
- **不含 `ownerId`**
- 每次請求重新 shuffle（避免「排在第一個的禮物比較多人選」的位置偏誤）
- `revealed` 後額外附上 `"ownerName"`

#### `POST /api/gift`
僅 `phase === 'collecting'`。依 `personId` upsert（新描述覆蓋舊描述）。

```jsonc
// req
{ "personId": "p01", "title": "咖啡周邊",
  "descr": "喜歡喝咖啡的人會用到", "tags": ["咖啡"] }
// res
{ "ok": true, "updatedAt": 1766000000000 }
```
驗證：`personId ∈ ROSTER`；`title` 1–20 字；`descr` 1–100 字；`tags` ≤ 5 個、每個 ≤ 8 字。

#### `POST /api/prefs`
僅 `phase === 'ranking'`。依 `personId` upsert。

```jsonc
{ "personId": "p01", "ranking": ["a7f3c91b22de", "0b19ee47a310"] }
```
驗證：長度 ≤ `RANK_DEPTH`；元素皆為存在的 `giftId`；不得重複。
**允許空陣列**（= 完全沒有偏好）。
**允許包含自己的禮物**（伺服器在分配時忽略，見 §3.3）。

#### `GET /api/status`
```jsonc
{
  "phase": "ranking",
  "total": 12,
  "giftsDone":  [{ "name": "阿德", "updatedAt": 1766000000000 }],
  "prefsDone":  [{ "name": "阿德", "updatedAt": 1766000100000 }]
}
```
只有名字與時間，**沒有任何內容**。前端提供「重新整理」按鈕（不需即時推播）。

#### `GET /api/result`
`phase !== 'revealed'` 時回 `403 { "error": "not_revealed" }`。

```jsonc
{
  "assignment": [
    { "receiver": "阿德", "giftId": "0b19...", "giftTitle": "毛巾組",
      "giftDescr": "外出實用小物", "giver": "阿強", "rank": 1 }
  ],
  "cycles": [["阿德","阿強","羊駝"], ["柴柴","貓貓"]],
  "rankHistogram": { "1": 8, "2": 3, "3": 1, "unranked": 0 },
  "worstRank": 3,
  "contested": [
    { "giftTitle": "咖啡周邊", "contenders": ["阿德","柴柴","貓貓"], "winner": "柴柴" }
  ],
  "verification": {
    "algorithm": "lexmin",
    "seed": "3f81...",
    "seedCommit": "9f2c...",
    "rankings": { "阿德": ["a7f3...", "0b19..."] },
    "ownerOf": { "a7f3...": "阿強" }
  }
}
```

### 4.2 管理端點

全部需要 header `X-Admin-Secret: <ADMIN_SECRET>`（存於 Worker secret）。

| 端點 | 作用 |
|---|---|
| `POST /api/admin/commit-seed` | 產生隨機 seed，寫入 `seed`，公開 `seed_commit = sha256(seed)`。只能在 `collecting` 執行，且只能執行一次 |
| `POST /api/admin/phase` | `{ phase }` 推進階段，驗證單向與前置條件 |
| `GET  /api/admin/prefs` | 讀取全部志願序（給管理員檢查用） |
| `POST /api/admin/draw` | 跑演算法，寫入 `result`，`phase -> drawing` |
| `POST /api/admin/reveal` | `phase -> revealed`，同時公開 seed 與全部志願序 |

---

## 5. 分配演算法

### 5.1 問題定義

`n` 個人、`n` 份禮物，每人帶 1 份、拿 1 份。每人有一份**部分嚴格偏好序**。

**硬性限制**：不能拿到自己帶的禮物。

這是運籌學的 **House Allocation Problem**。注意：`n ≥ 2` 時「無自配的完美匹配」必然存在（derangement 存在性），所以永遠有解。

### 5.2 為什麼不用「比第一名、重複就猜拳」

Greedy 的問題是**先決定的人會破壞後面的最佳解**：

| 人 | 第1志願 | 第2志願 |
|---|---|---|
| A | 禮物2 | 禮物3 |
| B | 禮物2 | 禮物3 |
| C | 禮物3 | 禮物1 |

- Greedy：C 的第一志願沒人搶 → C 先拿走禮物3。A、B 猜拳搶禮物2，輸的人連第2志願都沒了 → 結果 `1st, 3rd, 1st`
- 全域最佳：A←2、B←3、C←1 → 結果 `1st, 2nd, 2nd`

**少數人「委屈一名」可以讓最倒楣的人不要那麼慘。** 猜拳只是把「誰倒楣」隨機化，並沒有把餅做大。

> 猜拳保留為**氣氛環節**：公布頁的 `contested` 欄位會講「誰跟誰搶同一份、誰讓了誰」的故事，但不影響分配。

### 5.3 演算法 A：字典序最小化（預設）

**目標**：先讓「最慘的人」盡可能不慘，再讓拿到第一志願的人盡可能多。

形式化：令 `c_r` = 拿到第 r 志願的人數（沒排到的歸入 `r = D+1`）。對向量
`(c_{D+1}, c_D, ..., c_2, c_1)` 做**字典序最小化**。

#### 前處理（sanitize）

對每個人的 ranking，依序：
1. 移除自己帶的禮物（`ownerOf[g] === personId`）
2. 移除不存在的 `giftId`
3. 移除重複（保留第一次出現）
4. 截斷至 `RANK_DEPTH`

定義 `rank(i, g)`：
- 若 `g` 在 sanitize 後的列表中 → 其 1-based index
- 否則 → `D + 1`（「無所謂」桶，所有未排到的禮物同等）
- 若 `ownerOf[g] === i` → **無此邊**（禁止）

#### 步驟 1：求 k\*（最倒楣的人的志願序）

```
for k = 1 .. D+1:
    E_k = { (i,g) : ownerOf[g] != i  and  rank(i,g) <= k }
    if hopcroftKarp(E_k) 存在完美匹配:
        k* = k; break
```
`k = D+1` 時 `E_k` 是「完全二分圖扣掉一組完美匹配」，`n ≥ 2` 必有完美匹配，所以迴圈必定終止。

#### 步驟 2：在 `rank ≤ k*` 的子圖上做 min-cost perfect matching

成本函數：

```
B = n + 1
cost(i, g) = B ^ rank(i, g)        若 rank(i,g) <= k*
cost(i, g) = M                     否則（M = n * B^(k*+1)，必不會被選中）
```

**為什麼這樣就是字典序最小化**：總成本 `Σ_r c_r · B^r`。因為 `Σ_r c_r = n < B`，每個 `c_r` 都小於進位基底，所以 `(c_{k*}, ..., c_1)` 就是這個數字的 base-B 位數表示（不會進位）。最小化這個數字 ⟺ 從最高位（最差志願）開始逐位字典序最小化。∎

**數值安全**：必須斷言 `n * B^(k*+1) <= Number.MAX_SAFE_INTEGER`。
以 `n = 30, D = 8` 計算：`31^9 × 30 ≈ 7.9e14 < 9.0e15` ✅。
若斷言失敗（`n` 很大），改用 BigInt 版的 min-cost max-flow。

求解器：Hungarian（Jonker-Volgenant 變體）`O(n³)`，或 SPFA-based min-cost max-flow。`n ≤ 50` 兩者都是毫秒級。

#### 步驟 3：多組最佳解時隨機挑一組

Hungarian 對固定輸入順序是**決定性**的，所以用 seed 打亂輸入順序來隨機化：

```
prng  = mulberry32(sha256(seed))
人的順序   = shuffle(persons, prng)
禮物的順序 = shuffle(gifts, prng)
```

> **誠實註記**：這不是在所有最佳解上的**均勻分布**，只是一個可重現的隨機化。對朋友聚會的公平性足夠，且因為可重現，任何人都能驗算。若要嚴格均勻，需要列舉所有最佳解（代價高且沒必要）。

#### 性質

- ✅ 保證完美匹配、保證無自配
- ✅ Pareto 有效
- ✅ 平等主義（最差結果優先被壓低）
- ✅ 可重現、可驗算
- ❌ **非策略防偽**（理論上可靠謊報得利，見 §3.4）

### 5.4 演算法 B / C（備選，同介面實作）

三者共用同一個 `allocate(input, algorithm)` 介面，管理員可在結果頁切換比較。

**B. Random Serial Dictatorship (RSD)**
用 seed 洗牌決定順序 → 輪到你就從剩餘禮物中挑列表最前面的 → 列表空了就從剩餘中隨機（排除自己的禮物）。
最後一人只剩自己的禮物時，與前一人交換修正。
> 優點：超好解釋（就是抽籤決定選禮物順序）、策略防偽、Pareto 有效。缺點：排最後的人只能撿剩的。

**C. Top Trading Cycles (TTC)**
每人指向自己最想要那份禮物的**主人** → 有向圖必有環 → 環上的人彼此交換、移出 → 重複。列表耗盡者指向隨機剩餘者。
> 優點：位於 core（任何小團體都無法靠私下互換讓所有人更好）、策略防偽，最貼合「交換禮物」語意——你帶的禮物越受歡迎，越容易換到想要的。缺點：解釋成本最高。

### 5.5 輸出

```ts
type AllocationResult = {
  algorithm: 'lexmin' | 'rsd' | 'ttc'
  seed: string
  assignment: Record<PersonId, GiftId>      // 保證是無固定點的排列
  rankHistogram: Record<string, number>     // '1'..'8' | 'unranked'
  worstRank: number                         // k*
  cycles: PersonId[][]                      // 見下
  contested: Array<{ giftId: GiftId; contenders: PersonId[]; winner: PersonId }>
}
```

**`cycles` 的定義**：
`assignment` 是一個排列，而**排列必然可分解為數個不相交的環**。
定義 `giveTo(p) = q`，其中 `assignment[q] === giftOf[p]`（「p 帶的禮物給了 q」）。
對 `giveTo` 做環分解。因為禁止自配，**所有環長度必定 ≥ 2**（沒有自己給自己的孤點）。

這正是公布頁環狀圖的資料來源（§7.2）。

**`contested`**：把「有兩人以上同列第一志願」的禮物挑出來，用於公布頁的故事區。

### 5.6 實作位置

演算法實作為 `src/allocator/` 下的**純函式**，無任何 I/O、無 `Date.now()`、無 `Math.random()`（隨機性只來自傳入的 `seed`）。這讓它：
- 能在 Worker 裡跑
- 能在瀏覽器裡跑（給任何人驗算）
- 能離線單元測試

---

## 6. 前端頁面與手機 UX

路由（Workers Static Assets 支援 SPA fallback，可用一般路徑，不需 HashRouter）：

| 路由 | 頁面 | 顯示條件 |
|---|---|---|
| `/` | 選擇「我是誰」 | 未選身分時 |
| `/gift` | 填禮物描述 | `collecting` |
| `/rank` | 排志願序 | `ranking` |
| `/wait` | 等待中 | `drawing`，或已提交完畢 |
| `/result` | 公布結果 | `revealed` |
| `/admin` | 管理控台 | 需輸入 secret |

選完身分後存 `localStorage.personId`，之後依 `phase` 自動導向正確頁面。
Header 常駐顯示「你是：阿德」+ 切換按鈕。

### 6.1 填禮物描述（`/gift`）

```
┌────────────────────────────────┐
│ 你是：阿德               [切換] │
├────────────────────────────────┤
│ 你帶的禮物                      │
│ 短標題  [ 咖啡周邊          ]   │
│ 描述    [ 喜歡喝咖啡的人會用到 ]│
│ 標籤    [咖啡 ×] [飲品 ×] [+]  │
│                                 │
│           [ 送出 ]              │
├────────────────────────────────┤
│ 📋 我上次提交的內容              │
│   咖啡周邊 — 喜歡喝咖啡的人…     │
│   2026/12/18 10:32              │
│   （此處資料來自本機快取）        │
└────────────────────────────────┘
```
- 「我上次提交的內容」**只讀 `localStorage`**，伺服器不提供（§3.2）
- 標籤從預設集合挑選（廚房／咖啡／文具／外出／居家／美妝／零食／玩具…）+ 自訂
- 文案提示：描述要讓人判斷「想不想要」，但不要寫到被認出是你

### 6.2 排志願序（`/rank`）— 最關鍵的 UX

**不要用 drag-and-drop。** 手機上拖拉長列表會與頁面捲動打架，體驗很差。改用**兩段式點選**：

```
┌────────────────────────────────┐
│ 我的志願序  (3/8)               │
│ 1. 咖啡周邊          [↑][↓][✕] │
│ 2. 毛巾組            [↑][↓][✕] │
│ 3. 文具組合          [↑][↓][✕] │
├────────────────────────────────┤
│ 禮物池  [全部][廚房][咖啡][外出]│
│ ┌────────────────────────────┐ │
│ │ 保溫杯                 [+] │ │
│ │ 外出實用小物                │ │
│ ├────────────────────────────┤ │
│ │ 香氛蠟燭               [+] │ │
│ └────────────────────────────┘ │
│                                 │
│ 沒想法可以留空或只排幾個，       │
│ 留空不會吃虧（由系統隨機分配）。 │
│           [ 送出 ]              │
└────────────────────────────────┘
```

- 點 `[+]` 加到志願序尾端；志願序滿 `RANK_DEPTH` 後 `[+]` 變灰
- 標籤 filter chips 讓禮物多時好找
- **允許送出空陣列**，文案要明確說「不填不吃虧」
- 清單包含全部 n 份（含自己的，見 §3.3），底部提示「清單中若有你自己的禮物，排了也不會分配給你」
- 選填加強：可長按拖曳（`dnd-kit` long-press sensor）作為輔助，但 ↑↓ 必須永遠可用

### 6.3 等待頁（`/wait`）

```
已交禮物描述  12 / 12  ✅
已交志願序     9 / 12
還沒交：柴柴、貓貓、水豚        [重新整理]
```
不做即時推播（需求方明確說「不用即時」），用手動重新整理 + 進站時拉一次。

### 6.4 管理控台（`/admin`）

- secret 輸入（存 `sessionStorage`，不存 `localStorage`）
- 階段推進按鈕（含前置條件檢查與二次確認）
- `commit-seed` 按鈕 + 顯示 commit hash
- 提交進度表（含每人 `updated_at`，用於察覺異常提交）
- **執行抽選** → 預覽 `rankHistogram` 與 `worstRank` → 可切換三種演算法比較 → **公布**
- 「印出大字版結果」（給現場念）

### 6.5 其他

- PWA manifest + `theme-color`，加到主畫面像 app
- 活動入口用 QR code（管理控台可產生）
- 深色模式跟隨系統
- 所有文案繁體中文

---

## 7. 公布頁設計（`/result`）

三層結構，兼顧「個人儀式感」與「幫沒帶手機的人查」。

### 7.1 第一層 — 我的卡片（翻牌動畫）

```
┌──────────────────────────────┐
│    你要拿的禮物是…            │
│        [ 點擊翻開 ]           │
└──────────────────────────────┘
          ↓ 翻牌
┌──────────────────────────────┐
│  🎁  咖啡周邊                 │
│     「喜歡喝咖啡的人會用到」   │
│      來自 → 阿強            │
│      （你的第 1 志願 🎯）      │
└──────────────────────────────┘

        [ 換個人查看 ▾ ]
```

「換個人查看」下拉可選名單中任何人，**專門用來幫沒帶手機的朋友查**。

### 7.2 第二層 — 傳遞環狀圖

利用 §5.5 的 `cycles`：分配結果是排列，必然拆成數條首尾相接的環。這是數學上最自然、視覺上也最有記憶點的呈現。

```
  第 1 圈（4 人）
  阿德 ──→ 阿強 ──→ 羊駝 ──→ 水豚 ──┐
   ↑                                   │
   └───────────────────────────────────┘

  第 2 圈（2 人）
  柴柴 ⇄ 貓貓
```

- 箭頭語意：`A ──→ B` 表示「A 帶的禮物給 B」
- 每條環一張卡片，點箭頭展開該份禮物的描述
- 長度 2 的環特別標示為「互換 ⇄」（很有梗）
- 實作：用 SVG 畫環；環上人數多時改畫成水平鏈 + 回捲箭頭。手機寬度不足時 fallback 成直式列表

### 7.3 第三層 — 查詢表

```
[ 🔍 搜尋名字 ]                [ 大字模式 ]

阿德    ─給→  阿強
阿強  ─給→  羊駝
羊駝    ─給→  水豚
水豚    ─給→  阿德
柴柴    ─給→  貓貓
貓貓    ─給→  柴柴
```

按名字排序的完整對照表。任何人都能在這裡查到「某某該拿誰的禮物」，解決現場有人沒帶手機的問題。「大字模式」把字級放大，方便拿給別人看或念出來。

### 7.4 第四層 — 彩蛋與驗算

- **滿意度統計**：`第1志願 8 人 ／ 第2志願 3 人 ／ 第3志願 1 人 ／ 沒排到 0 人`
- **搶禮物故事**（`contested`）：「🔥『咖啡周邊』有 3 個人把它排第一志願：阿德、柴柴、貓貓 —— 最後由柴柴拿到，阿德與貓貓都拿到了第 2 志願。」
- **驗算按鈕**：展開 seed、seed commit、全部人的志願序、禮物→主人對應，並在瀏覽器內用同一支純函式重算，顯示「✅ 重算結果與公布結果完全一致」

---

## 8. 可驗證性：Commit–Reveal 種子

因為演算法在伺服器端執行、管理員握有 secret，理論上可以「算一次不滿意就重算」。用 commit–reveal 消除這個疑慮：

1. **進入 `ranking` 階段前**，管理員執行 `POST /api/admin/commit-seed`
   - 伺服器產生隨機 `seed`（32 bytes hex），存入 `state.seed`（不公開）
   - 公開 `state.seed_commit = sha256(seed)`，所有人在排序頁都看得到
   - 此端點**只能執行一次**（伺服器檢查 `seed_commit` 是否已存在）
2. `POST /api/admin/draw` 用這個 seed 跑演算法
3. `POST /api/admin/reveal` 公開 `seed` 本身

任何人都能驗證 `sha256(公開的 seed) === 一開始公布的 commit`，確認 seed 沒被換過。
配合 §5.6 的純函式與 §7.4 的驗算按鈕，整條鏈路都可獨立重現。

> 這擋不住「管理員在 commit 前挑一個對自己有利的 seed」—— 但那需要事先知道所有人的志願序（還沒填），所以不可行。

---

## 9. 邊界狀況

| 狀況 | 處理 |
|---|---|
| `n < 2` | 拒絕抽選，管理控台顯示錯誤 |
| `n === 2` | 必然互換，演算法自然得出 |
| 有人沒交禮物描述 | 管理員無法推進到 `ranking`；控台顯示缺誰 |
| 有人報名後沒來 | 管理控台可「標記退出」→ 刪除該 person 與其 gift，其他人志願序中引用到的 giftId 在 sanitize 時自動略過 |
| 完全沒人填志願序 | 退化為隨機 derangement，演算法天然支援 |
| 所有人都把同一份排第一 | `k*` 自然上升，演算法照常求出最平等的解 |
| 有人帶兩份 / 沒帶 | v1 禁止（Person↔Gift 嚴格 1:1）。未來需要再加 `giftCount` |
| 同名參加者 | 顯示名允許重複，內部一律用 `personId` |
| 重複點擊 `/draw` | 若 `result` 已存在則回傳既有結果，不重算（伺服器端冪等） |
| 寫入競態 | 所有 upsert 與階段轉換用 D1 transaction + 條件式 UPDATE |
| 參加者清快取 / 換手機 | 重選身分即可（無驗證，沒有救援成本）。但「我上次提交的內容」會消失 —— UI 需說明這是正常的 |
| `revealed` 後有人想改 | 伺服器拒絕所有寫入 |

---

## 10. 技術棧與部署

| 層 | 選擇 |
|---|---|
| 前端 | Vite + React 19 + TypeScript + Tailwind CSS v4 |
| 狀態 | TanStack Query（手動 refetch，無 polling） |
| 後端 | Cloudflare Workers（Hono router） |
| 資料 | Cloudflare D1 |
| 靜態資產 | Workers Static Assets（與 API 同源同一次部署） |
| 部署 | `wrangler deploy`，可選 GitHub Actions |
| 測試 | Vitest（演算法 + API handler）、`@cloudflare/vitest-pool-workers` |

**為什麼是 Cloudflare**：前端與 API 同源（免 CORS）、secret 原生支援、免費自訂網域、不會因閒置被暫停（Supabase 免費方案會，派對當天很要命）、無冷啟動。

### 專案結構

```
src/
  allocator/            # 純函式演算法（零依賴、離線可測）
    index.ts            #   allocate(input, algorithm)
    lexmin.ts           #   演算法 A
    rsd.ts              #   演算法 B
    ttc.ts              #   演算法 C
    hopcroftKarp.ts     #   二分圖完美匹配
    hungarian.ts        #   min-cost perfect matching
    prng.ts             #   sha256 + mulberry32
    types.ts
  config/roster.ts      # 參加者名單（寫死）
  worker/               # Hono routes、D1 queries、階段守衛
  web/                  # React 頁面與元件
migrations/             # D1 schema
docs/SPEC.md
```

### 環境設定

```bash
wrangler secret put ADMIN_SECRET
wrangler d1 create xmas-gift-exchange
wrangler d1 migrations apply xmas-gift-exchange
```

`ADMIN_SECRET` 絕不進版控。`ROSTER` 進版控（本來就是公開資訊）。

---

## 11. 可調設定

| 設定 | 預設 | 位置 |
|---|---|---|
| `ROSTER` | — | `src/config/roster.ts` |
| `RANK_DEPTH` | `8` | `src/config/roster.ts` |
| `DEFAULT_ALGORITHM` | `'lexmin'` | 同上 |
| `TAG_PRESETS` | 廚房／咖啡／文具／外出／居家／美妝／零食／玩具 | 同上 |
| `ADMIN_SECRET` | — | Worker secret |

---

## 12. 測試計畫

### 演算法（優先，風險最高）

**性質測試**（隨機測資 1000+ 組，`n ∈ [2, 40]`，偏好完整度 0%–100%）：
1. 輸出永遠是完美匹配（每人剛好一份、每份剛好一人）
2. 輸出永遠無自配
3. 相同 `(input, seed)` → 相同輸出（決定性）
4. 不同 seed → 分布合理（不會總是偏袒 roster 前面的人）
5. 輸出的 `worstRank` 等於步驟 1 求出的 `k*`（最佳性的下界檢查）
6. 無法在不讓任何人變差的前提下讓某人變好（Pareto 有效性，小 `n` 用暴力枚舉驗證）
7. `n ≤ 7` 時與暴力枚舉的字典序最佳解完全一致
8. `cycles` 分解正確且所有環長度 ≥ 2

**回歸案例**：§5.2 的 3 人範例必須得出 `1st, 2nd, 2nd`。

**邊界**：全空偏好、全員同一第一志願、單一人偏好完整其餘全空、`n = 2`。

### API

- 階段守衛：每個寫入端點在錯誤階段必須回 403
- `GET /api/gifts` **絕不**包含 `ownerId`（`revealed` 前）—— 這是匿名性的核心，要有專門的 regression test
- `GET /api/result` 在 `revealed` 前必須 403
- 管理端點缺 secret / 錯 secret → 401
- `commit-seed` 第二次呼叫 → 409
- `/draw` 重複呼叫冪等

### 手動

- 真手機（iOS Safari + Android Chrome）跑完整流程
- 以 ~15 人假資料演練一次完整活動

---

## 13. 非目標（v1 不做）

- 使用者帳號與驗證
- 多活動／多房間（單一部署 = 單一活動）
- 即時推播
- 上傳禮物照片（會大幅增加被認出主人的風險）
- 一人多份禮物
- 預算分組、性別分組等額外限制
- i18n（只做繁體中文）

---

## 14. 待辦（實作順序）

1. `src/allocator/` 純函式 + 完整測試 ← **先做完這個**，完全離線可驗證
2. D1 migrations + Worker routes + 階段守衛 + API 測試
3. 身分選擇頁 + 填禮物描述頁
4. 排志願序頁（手機 UX 重點）
5. 管理控台（階段機、進度、commit-seed、抽選預覽）
6. 公布頁（翻牌卡 / 環狀圖 / 查詢表 / 驗算）
7. `wrangler deploy` + QR code + PWA manifest
8. 假資料全流程演練
