/**
 * @file db/init.js
 * @description データベース初期化スクリプト。
 * SQLite データベースを作成し、スキーマを適用し、初期データを投入する。
 *
 * 実行方法: node db/init.js
 * または: npm run db:init
 *
 * 処理の流れ:
 *   1. SQLite データベースファイルを作成（既に存在する場合はそのまま使用）
 *   2. schema.sql を読み込んでテーブルを作成
 *   3. admin ユーザーのパスワードを bcrypt でハッシュ化
 *   4. seed.sql を読み込んで初期データを投入（ハッシュ値を動的に埋め込む）
 */

const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');
const config = require('../config');

/**
 * データベースを初期化するメイン関数
 * @returns {void}
 */
function initDatabase() {
  console.log('=== データベース初期化開始 ===');

  // データベースファイルの保存先ディレクトリを確認・作成
  const dbDir = path.dirname(config.dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
    console.log(`ディレクトリ作成: ${dbDir}`);
  }

  // SQLite データベースに接続（ファイルが存在しない場合は自動作成される）
  const db = new Database(config.dbPath);
  console.log(`データベース接続: ${config.dbPath}`);

  try {
    // スキーマファイルを読み込んで実行
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
    db.exec(schemaSql);
    console.log('スキーマ適用完了');

    // 既存 DB のマイグレーション: schedules テーブルに default_duration カラムを追加
    // カラムが存在しない場合のみ追加する（2回目以降の実行でもエラーにならない）
    try {
      db.prepare("SELECT default_duration FROM schedules LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE schedules ADD COLUMN default_duration INTEGER DEFAULT 30");
      console.log('マイグレーション: schedules.default_duration カラム追加');
    }

    // 既存 DB のマイグレーション: schedule_content_time_rules テーブルを作成
    // 時間帯別表示秒数ルール機能で使用する。CREATE IF NOT EXISTS なので安全。
    db.exec(`
      CREATE TABLE IF NOT EXISTS schedule_content_time_rules (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        schedule_content_id INTEGER NOT NULL,
        time_start          TEXT NOT NULL,
        time_end            TEXT NOT NULL,
        duration_seconds    INTEGER NOT NULL,
        FOREIGN KEY (schedule_content_id) REFERENCES schedule_contents(id) ON DELETE CASCADE
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_time_rules_sc_id ON schedule_content_time_rules(schedule_content_id)');
    console.log('マイグレーション: schedule_content_time_rules テーブル確認完了');

    // 既存 DB のマイグレーション: schedule_contents テーブルに表示期間カラムを追加
    // 特定の日付範囲のみコンテンツを表示する機能で使用する。
    // valid_from / valid_to が NULL の場合は常時表示（制限なし）。
    try {
      db.prepare("SELECT valid_from FROM schedule_contents LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE schedule_contents ADD COLUMN valid_from TEXT");
      db.exec("ALTER TABLE schedule_contents ADD COLUMN valid_to TEXT");
      console.log('マイグレーション: schedule_contents.valid_from / valid_to カラム追加');
    }

    // 既存 DB のマイグレーション: contents テーブルに SMB 関連カラムを追加
    // pdf_folder タイプで使用する SMB 共有フォルダの接続情報。
    // smb_path: UNCパス、smb_username/smb_password: 認証情報、first_page_only: 表示モード
    try {
      db.prepare("SELECT smb_path FROM contents LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE contents ADD COLUMN smb_path TEXT");
      db.exec("ALTER TABLE contents ADD COLUMN smb_username TEXT");
      db.exec("ALTER TABLE contents ADD COLUMN smb_password TEXT");
      db.exec("ALTER TABLE contents ADD COLUMN first_page_only INTEGER DEFAULT 1");
      console.log('マイグレーション: contents.smb_path / smb_username / smb_password / first_page_only カラム追加');
    }

    // 既存 DB のマイグレーション: contents テーブルの type CHECK 制約を pdf_folder 対応に更新
    // SQLite では ALTER TABLE で CHECK 制約を変更できないため、テーブルを再作成する。
    // 重要: contents を RENAME すると、schedule_contents の FK が contents_old を向いてしまうため、
    //        schedule_contents と schedule_content_time_rules も一緒に再作成する。
    {
      const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='contents'").get();
      if (tableInfo && tableInfo.sql && !tableInfo.sql.includes('pdf_folder')) {
        console.log('マイグレーション: contents テーブルの type CHECK 制約を更新中...');
        db.exec('BEGIN TRANSACTION');
        try {
          // --- schedule_content_time_rules のデータ退避 ---
          db.exec('CREATE TEMP TABLE temp_time_rules AS SELECT * FROM schedule_content_time_rules');
          db.exec('DROP TABLE schedule_content_time_rules');

          // --- schedule_contents のデータ退避 ---
          db.exec('CREATE TEMP TABLE temp_schedule_contents AS SELECT * FROM schedule_contents');
          db.exec('DROP TABLE schedule_contents');

          // --- contents テーブルを再作成 ---
          db.exec('ALTER TABLE contents RENAME TO contents_old');
          db.exec(`CREATE TABLE contents (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            name              TEXT    NOT NULL,
            type              TEXT    NOT NULL CHECK(type IN ('pdf', 'web', 'pdf_folder')),
            url               TEXT,
            file_path         TEXT,
            pdf_page_duration INTEGER,
            use_proxy         INTEGER DEFAULT 0,
            proxy_url         TEXT,
            smb_path          TEXT,
            smb_username      TEXT,
            smb_password      TEXT,
            first_page_only   INTEGER DEFAULT 1,
            created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at        DATETIME DEFAULT CURRENT_TIMESTAMP
          )`);
          db.exec(`INSERT INTO contents (id, name, type, url, file_path, pdf_page_duration, use_proxy, proxy_url,
                    smb_path, smb_username, smb_password, first_page_only, created_at, updated_at)
                   SELECT id, name, type, url, file_path, pdf_page_duration, use_proxy, proxy_url,
                    smb_path, smb_username, smb_password, first_page_only, created_at, updated_at
                   FROM contents_old`);
          db.exec('DROP TABLE contents_old');

          // --- schedule_contents を正しい FK で再作成 ---
          db.exec(`CREATE TABLE schedule_contents (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            schedule_id      INTEGER NOT NULL,
            content_id       INTEGER NOT NULL,
            display_order    INTEGER NOT NULL,
            duration_seconds INTEGER NOT NULL,
            valid_from       TEXT,
            valid_to         TEXT,
            FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE CASCADE,
            FOREIGN KEY (content_id) REFERENCES contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_contents SELECT * FROM temp_schedule_contents');
          db.exec('DROP TABLE temp_schedule_contents');

          // --- schedule_content_time_rules を再作成 ---
          db.exec(`CREATE TABLE schedule_content_time_rules (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            schedule_content_id INTEGER NOT NULL,
            time_start          TEXT NOT NULL,
            time_end            TEXT NOT NULL,
            duration_seconds    INTEGER NOT NULL,
            FOREIGN KEY (schedule_content_id) REFERENCES schedule_contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_content_time_rules SELECT * FROM temp_time_rules');
          db.exec('DROP TABLE temp_time_rules');

          // --- インデックス再作成 ---
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedule_contents_schedule ON schedule_contents(schedule_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_time_rules_sc_id ON schedule_content_time_rules(schedule_content_id)');

          db.exec('COMMIT');
          console.log('マイグレーション: contents + schedule_contents + time_rules テーブル再作成完了');
        } catch (migErr) {
          db.exec('ROLLBACK');
          console.error('マイグレーションエラー:', migErr);
          throw migErr;
        }
      }
    }

    // 既存 DB の修復: schedule_contents の FK が contents_old を向いている場合に修正
    // 前回のマイグレーションで壊れた FK を修復する（1回限り）
    {
      const scInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='schedule_contents'").get();
      if (scInfo && scInfo.sql && scInfo.sql.includes('contents_old')) {
        console.log('修復: schedule_contents の FK を contents に修正中...');
        db.exec('BEGIN TRANSACTION');
        try {
          db.exec('CREATE TEMP TABLE temp_sc AS SELECT * FROM schedule_contents');
          db.exec('CREATE TEMP TABLE temp_tr AS SELECT * FROM schedule_content_time_rules');
          db.exec('DROP TABLE schedule_content_time_rules');
          db.exec('DROP TABLE schedule_contents');
          db.exec(`CREATE TABLE schedule_contents (
            id INTEGER PRIMARY KEY AUTOINCREMENT, schedule_id INTEGER NOT NULL, content_id INTEGER NOT NULL,
            display_order INTEGER NOT NULL, duration_seconds INTEGER NOT NULL, valid_from TEXT, valid_to TEXT,
            FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE CASCADE,
            FOREIGN KEY (content_id) REFERENCES contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_contents SELECT * FROM temp_sc');
          db.exec(`CREATE TABLE schedule_content_time_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT, schedule_content_id INTEGER NOT NULL,
            time_start TEXT NOT NULL, time_end TEXT NOT NULL, duration_seconds INTEGER NOT NULL,
            FOREIGN KEY (schedule_content_id) REFERENCES schedule_contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_content_time_rules SELECT * FROM temp_tr');
          db.exec('DROP TABLE temp_sc');
          db.exec('DROP TABLE temp_tr');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedule_contents_schedule ON schedule_contents(schedule_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_time_rules_sc_id ON schedule_content_time_rules(schedule_content_id)');
          db.exec('COMMIT');
          console.log('修復完了: schedule_contents の FK を正常化');
        } catch (e) {
          db.exec('ROLLBACK');
          console.error('修復エラー:', e);
        }
      }
    }

    // 既存 DB のマイグレーション: clients テーブルに screenshot_path カラムを追加
    // スクリーンショットサムネイル機能で使用する。カラムが存在しない場合のみ追加する。
    try {
      db.prepare("SELECT screenshot_path FROM clients LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE clients ADD COLUMN screenshot_path TEXT");
      console.log('マイグレーション: clients.screenshot_path カラム追加');
    }

    // admin ユーザーのパスワードを bcrypt でハッシュ化
    // saltRounds=10 は一般的な推奨値
    const adminPassword = 'admin';
    const saltRounds = 10;
    const passwordHash = bcrypt.hashSync(adminPassword, saltRounds);
    console.log('admin パスワードハッシュ生成完了');

    // seed.sql を読み込み、プレースホルダをハッシュ値に置き換えて実行
    // ※ INSERT OR IGNORE は PRIMARY KEY / UNIQUE 制約の衝突時のみ機能するため、
    //    schedules テーブルの global レコードは事前に存在チェックを行う
    const seedPath = path.join(__dirname, 'seed.sql');
    let seedSql = fs.readFileSync(seedPath, 'utf-8');
    seedSql = seedSql.replace('__BCRYPT_HASH_PLACEHOLDER__', passwordHash);

    // admin ユーザーの INSERT は INSERT OR IGNORE なので安全に実行可能
    // ただし global スケジュールは UNIQUE 制約がないため、手動で重複チェックする
    const existingGlobal = db.prepare("SELECT COUNT(*) as count FROM schedules WHERE scope = 'global'").get();
    if (existingGlobal.count > 0) {
      // global スケジュールが既に存在する場合は、スケジュール INSERT 行を除外
      seedSql = seedSql.replace(/INSERT OR IGNORE INTO schedules[^;]*;/s, '-- (global スケジュールは既に存在するためスキップ)');
      console.log('全社スケジュール: 既存のレコードを使用');
    }

    db.exec(seedSql);
    console.log('初期データ投入完了');

    // 投入結果を確認
    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
    const scheduleCount = db.prepare('SELECT COUNT(*) as count FROM schedules').get();
    console.log(`  ユーザー数: ${userCount.count}`);
    console.log(`  スケジュール数: ${scheduleCount.count}`);

    console.log('=== データベース初期化完了 ===');
    console.log('');
    console.log('初期アカウント:');
    console.log('  ユーザー名: admin');
    console.log('  パスワード: admin');
    console.log('  ※ 初回ログイン後にパスワードを変更してください');
  } finally {
    // データベース接続を閉じる
    db.close();
  }
}

// スクリプトとして直接実行された場合に初期化を実行
initDatabase();
