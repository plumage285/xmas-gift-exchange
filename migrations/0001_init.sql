-- 交換禮物分配網站 初始 schema（docs/SPEC.md §1.2）

CREATE TABLE IF NOT EXISTS gifts (
  gift_id    TEXT PRIMARY KEY,          -- 隨機 12 字元，與 owner 無關聯
  owner_id   TEXT NOT NULL UNIQUE,      -- ROSTER 的 person id
  descr      TEXT NOT NULL,             -- 一行描述
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS prefs (
  person_id  TEXT PRIMARY KEY,
  ranking    TEXT NOT NULL,             -- JSON array of giftId
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS state (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- phase       'collecting' | 'ranking' | 'drawing' | 'revealed'
-- seed_commit sha256(seed)，進入 ranking 前寫入並公開
-- seed        實際種子，reveal 時才公開
-- result      JSON，見 docs/SPEC.md §5.3
INSERT OR IGNORE INTO state (k, v) VALUES ('phase', 'collecting');
