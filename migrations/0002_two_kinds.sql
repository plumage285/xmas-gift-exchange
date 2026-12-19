-- 每人帶兩份禮物：正常版（normal）與跳蚤版（flea），兩場各自獨立交換（docs/SPEC.md §1.3）
--
-- - gifts / prefs 加上 kind，每人每種各一列
-- - state 的 phase / seed / seed_commit / result 改成每種各一份（key 加上 :<kind>）
--   兩場各用自己的種子：分開抽選時，先公布的那場若與另一場共用種子，
--   會在另一場還能改志願序時就把種子公開，commit–reveal 就失效了（§8）
--
-- 既有資料一律視為正常版；跳蚤版從 collecting 開始。

CREATE TABLE gifts_v2 (
  gift_id    TEXT PRIMARY KEY,          -- 隨機 12 字元，與 owner 無關聯
  owner_id   TEXT NOT NULL,             -- ROSTER 的 person id
  kind       TEXT NOT NULL CHECK (kind IN ('normal', 'flea')),
  descr      TEXT NOT NULL,             -- 一行描述
  updated_at INTEGER NOT NULL,
  UNIQUE (owner_id, kind)
);
INSERT INTO gifts_v2 (gift_id, owner_id, kind, descr, updated_at)
  SELECT gift_id, owner_id, 'normal', descr, updated_at FROM gifts;
DROP TABLE gifts;
ALTER TABLE gifts_v2 RENAME TO gifts;

CREATE TABLE prefs_v2 (
  person_id  TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('normal', 'flea')),
  ranking    TEXT NOT NULL,             -- JSON array of giftId（同一種禮物）
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, kind)
);
INSERT INTO prefs_v2 (person_id, kind, ranking, updated_at)
  SELECT person_id, 'normal', ranking, updated_at FROM prefs;
DROP TABLE prefs;
ALTER TABLE prefs_v2 RENAME TO prefs;

-- phase:<kind>        'collecting' | 'ranking' | 'drawing' | 'revealed'
-- seed_commit:<kind>  sha256(seed)，進入 ranking 前寫入並公開
-- seed:<kind>         實際種子，該場 reveal 時才公開
-- result:<kind>       JSON，見 docs/SPEC.md §5.3
INSERT OR IGNORE INTO state (k, v) SELECT 'phase:normal', v FROM state WHERE k = 'phase';
INSERT OR IGNORE INTO state (k, v) SELECT 'seed:normal', v FROM state WHERE k = 'seed';
INSERT OR IGNORE INTO state (k, v) SELECT 'seed_commit:normal', v FROM state WHERE k = 'seed_commit';
INSERT OR IGNORE INTO state (k, v) SELECT 'result:normal', v FROM state WHERE k = 'result';
DELETE FROM state WHERE k IN ('phase', 'seed', 'seed_commit', 'result');

INSERT OR IGNORE INTO state (k, v) VALUES ('phase:normal', 'collecting');
INSERT OR IGNORE INTO state (k, v) VALUES ('phase:flea', 'collecting');
