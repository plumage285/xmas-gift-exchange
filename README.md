# 🎁 交換禮物

朋友聚會用的交換禮物網站。每人用一句話描述自己帶的禮物，大家匿名排出想要的順序，再由程式抽出盡量讓每個人都滿意的結果。

![首頁插圖](public/art/hero.webp)

## 特色

- **兩種禮物**：正常版和跳蚤版各自排序、抽選、公布。
- **匿名排序**：公布前看不到哪份禮物是誰的。
- **盡量滿足志願**：優先減少沒排到或拿到後面志願的人，再從所有同樣好的結果中隨機抽一組。
- **不會拿到自己的禮物**：一人帶多份時，也不會抽到自己另一個身分的。
- **可以驗算**：抽選前先公開種子的 hash，公布後任何人都能重算結果。
- **手機優先**：可以切換身分，幫別人代填。

## 活動流程

| 階段 | 參加者 | 管理員（`/admin`） |
|---|---|---|
| 1. 填描述 | 在 `/gift` 填寫禮物描述 | 設定誰不參加哪一種，全員填完後按「開放排序」 |
| 2. 排志願序 | 在 `/rank` 排順序，按「完成排序」 | 正常版、跳蚤版分別抽選 |
| 3. 公布 | 在 `/result` 看結果 | 兩種分別公布，不限順序 |

參加名單在抽選前都能調整。排序中改為不參加的人，禮物會從清單隱藏，別人排了的會自動往前遞補。

> 抽選前可以在後台退回填描述。描述會保留，志願序會全部刪除，重新開放後要再排一次。抽選後就不能再往回了。

## 本機開發

需要 Node.js 22.19 以上。

```bash
npm install                # 會自動建立範例名單 src/config/roster.local.ts
echo 'ADMIN_SECRET=dev-secret' > .dev.vars
npm run db:migrate:local
npm run build
npm run dev                # http://localhost:8787
```

要邊改前端邊看結果，保持 `npm run dev` 開著，另開一個終端機執行 `npm run dev:web`。

```bash
npm test                   # 演算法與 API 測試
npm run typecheck
```

## 設定名單

真實名單放在 `src/config/roster.local.ts`，**不會進 git**。格式見 [`roster.example.ts`](src/config/roster.example.ts)：

```ts
export const ROSTER: readonly RosterRow[] = [
  { id: 'p01', name: '小明' },
  { id: 'p02', name: '小華' },
  // 一人帶兩份：第二份用獨立身分，samePersonAs 指向本尊
  { id: 'p03', name: '小明（第二份）', samePersonAs: 'p01' },
]
```

- 有人開始填資料後，不要更改或重排 `id`，資料庫是用 `id` 認人的。
- 改完名單要重新部署。
- 這個檔案只存在你的電腦，記得自己備份。

## 部署到 Cloudflare

第一次部署：

```bash
npx wrangler login
npx wrangler d1 create xmas-gift-exchange    # 把 database_id 填進 wrangler.jsonc
npm run db:migrate
npm run deploy
npx wrangler secret put ADMIN_SECRET         # 設定後台密碼
```

之後更新只要 `npm run deploy`。如果 `migrations/` 有新檔案，先備份再遷移，然後立刻部署：

```bash
mkdir -p backups                             # 已列入 .gitignore，內含大家的描述
npx wrangler d1 export xmas-gift-exchange --remote --output backups/live.sql
npm run db:migrate
npm run deploy
```

名單還是範例時，`npm run deploy` 會拒絕部署。

## 安全性

參加者不用登入，選名字就能操作，所以**知道網址的人都能代填**。這是為了方便朋友互相幫忙，請不要公開分享網址。後台由 `ADMIN_SECRET` 保護。

## 技術與文件

Cloudflare Workers + D1、Hono、React、Vite、Tailwind CSS、Vitest。

```
src/allocator/   分配演算法（純函式）
src/worker/      API 與後台
src/web/         前端頁面
src/config/      名單
migrations/      資料庫遷移
```

完整設計與演算法說明見 [docs/SPEC.md](docs/SPEC.md)。
