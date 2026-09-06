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

require('dotenv').config();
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
            type              TEXT    NOT NULL CHECK(type IN ('pdf', 'web', 'pdf_folder', 'youtube')),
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

    // 既存 DB のマイグレーション: offices テーブルに division_type カラムを追加
    // MEBIUS 部門マスタの本部区分を格納する。
    try {
      db.prepare("SELECT division_type FROM offices LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE offices ADD COLUMN division_type TEXT");
      console.log('マイグレーション: offices.division_type カラム追加');
    }

    // ============================================================
    // 既存 DB のマイグレーション: 全テーブルに company_code カラムを追加
    // ============================================================
    // company_code TEXT NOT NULL（DEFAULT なし）で追加するため、
    // ALTER TABLE ADD COLUMN（DEFAULT '30' 付き）→ テーブル再作成（DEFAULT なし）の2段階で実行。
    // 全テーブルを一括で再作成し、FK 参照の不整合を防ぐ。
    {
      let needsMigration = false;
      try {
        db.prepare("SELECT company_code FROM offices LIMIT 1").get();
      } catch (e) {
        needsMigration = true;
      }

      if (needsMigration) {
        console.log('マイグレーション: 全テーブルに company_code カラムを追加中...');

        // Step 1: ALTER TABLE で company_code を追加（DEFAULT '30' で既存行に値を埋める）
        const tables = ['offices', 'users', 'clients', 'contents', 'schedules', 'schedule_contents', 'schedule_content_time_rules'];
        for (const table of tables) {
          try {
            db.prepare(`SELECT company_code FROM ${table} LIMIT 1`).get();
          } catch (e) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN company_code TEXT DEFAULT '30'`);
            // DEFAULT で埋まらない場合に備えて明示的に UPDATE
            db.exec(`UPDATE ${table} SET company_code = '30' WHERE company_code IS NULL`);
            console.log(`  ${table}: company_code カラム追加、既存データに '30' をセット`);
          }
        }

        // Step 2: 全テーブルを再作成して DEFAULT を除去し NOT NULL のみにする
        // 依存関係の順序: time_rules → schedule_contents → contents/schedules → clients → offices/users
        console.log('  テーブル再作成（DEFAULT 除去 + FK 正常化）...');
        db.exec('PRAGMA foreign_keys=OFF');
        db.exec('BEGIN TRANSACTION');
        try {
          // --- schedule_content_time_rules ---
          db.exec('CREATE TEMP TABLE _bak_time_rules AS SELECT * FROM schedule_content_time_rules');
          db.exec('DROP TABLE schedule_content_time_rules');
          db.exec(`CREATE TABLE schedule_content_time_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            schedule_content_id INTEGER NOT NULL,
            time_start TEXT NOT NULL, time_end TEXT NOT NULL, duration_seconds INTEGER NOT NULL,
            FOREIGN KEY (schedule_content_id) REFERENCES schedule_contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_content_time_rules SELECT id, company_code, schedule_content_id, time_start, time_end, duration_seconds FROM _bak_time_rules');
          db.exec('DROP TABLE _bak_time_rules');

          // --- schedule_contents ---
          db.exec('CREATE TEMP TABLE _bak_sc AS SELECT * FROM schedule_contents');
          db.exec('DROP TABLE schedule_contents');
          db.exec(`CREATE TABLE schedule_contents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            schedule_id INTEGER NOT NULL, content_id INTEGER NOT NULL,
            display_order INTEGER NOT NULL, duration_seconds INTEGER NOT NULL,
            valid_from TEXT, valid_to TEXT,
            FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE CASCADE,
            FOREIGN KEY (content_id) REFERENCES contents(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedule_contents SELECT id, company_code, schedule_id, content_id, display_order, duration_seconds, valid_from, valid_to FROM _bak_sc');
          db.exec('DROP TABLE _bak_sc');

          // --- schedules ---
          db.exec('CREATE TEMP TABLE _bak_schedules AS SELECT * FROM schedules');
          db.exec('DROP TABLE schedules');
          db.exec(`CREATE TABLE schedules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            scope TEXT NOT NULL CHECK(scope IN ('global', 'client')),
            client_id INTEGER, play_start_time TEXT NOT NULL, play_end_time TEXT NOT NULL,
            default_duration INTEGER DEFAULT 30, is_active INTEGER DEFAULT 1,
            version INTEGER DEFAULT 1, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO schedules SELECT id, company_code, scope, client_id, play_start_time, play_end_time, default_duration, is_active, version, updated_at FROM _bak_schedules');
          db.exec('DROP TABLE _bak_schedules');

          // --- contents ---
          db.exec('CREATE TEMP TABLE _bak_contents AS SELECT * FROM contents');
          db.exec('DROP TABLE contents');
          db.exec(`CREATE TABLE contents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('pdf', 'web', 'pdf_folder', 'youtube')),
            url TEXT, file_path TEXT, pdf_page_duration INTEGER,
            use_proxy INTEGER DEFAULT 0, proxy_url TEXT,
            smb_path TEXT, smb_username TEXT, smb_password TEXT,
            first_page_only INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`);
          db.exec('INSERT INTO contents SELECT id, company_code, name, type, url, file_path, pdf_page_duration, use_proxy, proxy_url, smb_path, smb_username, smb_password, first_page_only, created_at, updated_at FROM _bak_contents');
          db.exec('DROP TABLE _bak_contents');

          // --- clients ---
          db.exec('CREATE TEMP TABLE _bak_clients AS SELECT * FROM clients');
          db.exec('DROP TABLE clients');
          db.exec(`CREATE TABLE clients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            name TEXT NOT NULL, client_key TEXT NOT NULL UNIQUE,
            office_id INTEGER NOT NULL, is_active INTEGER DEFAULT 1,
            last_seen_at DATETIME, screenshot_path TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
          )`);
          db.exec('INSERT INTO clients SELECT id, company_code, name, client_key, office_id, is_active, last_seen_at, screenshot_path, created_at FROM _bak_clients');
          db.exec('DROP TABLE _bak_clients');

          // --- users ---
          db.exec('CREATE TEMP TABLE _bak_users AS SELECT * FROM users');
          db.exec('DROP TABLE users');
          db.exec(`CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
            display_name TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'hq', 'branch')),
            office_id INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE SET NULL
          )`);
          db.exec('INSERT INTO users SELECT id, company_code, username, password_hash, display_name, role, office_id, created_at, updated_at FROM _bak_users');
          db.exec('DROP TABLE _bak_users');

          // --- offices ---
          db.exec('CREATE TEMP TABLE _bak_offices AS SELECT * FROM offices');
          db.exec('DROP TABLE offices');
          db.exec(`CREATE TABLE offices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            name TEXT NOT NULL, code TEXT NOT NULL UNIQUE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`);
          db.exec('INSERT INTO offices SELECT id, company_code, name, code, created_at FROM _bak_offices');
          db.exec('DROP TABLE _bak_offices');

          // --- インデックス再作成 ---
          db.exec('CREATE INDEX IF NOT EXISTS idx_offices_company ON offices(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_clients_company ON clients(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_contents_company ON contents(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_company ON schedules(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedule_contents_company ON schedule_contents(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_time_rules_company ON schedule_content_time_rules(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_clients_client_key ON clients(client_key)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_clients_office_id ON clients(office_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_scope_client ON schedules(scope, client_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedule_contents_schedule ON schedule_contents(schedule_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_time_rules_sc_id ON schedule_content_time_rules(schedule_content_id)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)');

          db.exec('COMMIT');
          db.exec('PRAGMA foreign_keys=ON');
          console.log('マイグレーション完了: 全テーブルに company_code 追加（DEFAULT なし、NOT NULL）');
        } catch (migErr) {
          db.exec('ROLLBACK');
          db.exec('PRAGMA foreign_keys=ON');
          console.error('マイグレーションエラー:', migErr);
          throw migErr;
        }
      }
    }

    // 既存 DB のマイグレーション: clients テーブルに is_dev カラムを追加
    // Android APK OTA更新の dev/prod チャネル分離機能で使用する。
    // is_dev=1 の端末は uploads/android/dev/、is_dev=0（デフォルト）の端末は
    // uploads/android/prod/ からアップデートを取得する（routes/player.js 参照）。
    // 注意: この位置（company_code マイグレーションの後）に置くこと。
    //       L217-224 付近の既存マイグレーション群に混ぜると、上記の clients
    //       テーブル再作成（明示カラム列の INSERT INTO clients SELECT ...）で
    //       新カラムが失われるため、必ずそれより後段に追加する。
    try {
      db.prepare("SELECT is_dev FROM clients LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE clients ADD COLUMN is_dev INTEGER NOT NULL DEFAULT 0");
      console.log('マイグレーション: clients.is_dev カラム追加');
    }

    // 既存 DB のマイグレーション: clients テーブルに再生状態・撮影時刻カラムを追加
    // 2026-09-06〜: ダッシュボードの「画面」列強化（ハートビート再生状態 + スクリーンショット送信）で使用する。
    //   playback_state        : POST /api/player/heartbeat の JSON ボディをそのまま保存（検証なし、TEXT）
    //   playback_updated_at   : playback_state を受信した時刻
    //   apk_version           : playback_state.apk_version をダッシュボード一覧用に列へ転記（routes/player.js 参照）
    //   screenshot_updated_at : POST /api/player/screenshot でスクリーンショットを保存した時刻（鮮度判定用）
    // 注意: is_dev と同じ理由で、必ず company_code マイグレーション（テーブル再作成）より後段に置くこと。
    try {
      db.prepare("SELECT playback_state FROM clients LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE clients ADD COLUMN playback_state TEXT");
      db.exec("ALTER TABLE clients ADD COLUMN playback_updated_at DATETIME");
      db.exec("ALTER TABLE clients ADD COLUMN apk_version TEXT");
      db.exec("ALTER TABLE clients ADD COLUMN screenshot_updated_at DATETIME");
      console.log('マイグレーション: clients に再生状態・撮影時刻カラム追加');
    }

    // ============================================================
    // 既存 DB のマイグレーション: contents.type の CHECK 制約に 'youtube' を追加
    // ============================================================
    // SQLite は ALTER TABLE で CHECK 制約を変更できないため、公式の
    // 「12-step ALTER TABLE」手順に準拠してテーブルを作り直す。
    //
    // 重要（過去バグの再発防止）:
    //   ALTER TABLE contents RENAME TO contents_old を使うと、SQLite が
    //   schedule_contents の FK 参照先まで contents_old に書き換えてしまう
    //   （上記 179 行付近の修復コードはその後始末）。
    //   テーブル名 contents を維持したまま DROP → CREATE すれば FK は名前解決の
    //   ままなので、schedule_contents / schedule_content_time_rules には一切触れない。
    //
    // 冪等性: sqlite_master の DDL に 'youtube' が含まれていない場合のみ実行する。
    {
      const contentsInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='contents'").get();
      if (contentsInfo && contentsInfo.sql && !contentsInfo.sql.includes("'youtube'")) {
        console.log('マイグレーション: contents.type の CHECK 制約に youtube を追加中...');

        // --- Step 1: バックアップ取得（VACUUM INTO はトランザクション外でのみ実行可） ---
        const backupDir = path.join(path.dirname(config.dbPath), 'backups');
        if (!fs.existsSync(backupDir)) {
          fs.mkdirSync(backupDir, { recursive: true });
        }
        const ts = new Date();
        const stamp = ts.getFullYear() +
          String(ts.getMonth() + 1).padStart(2, '0') +
          String(ts.getDate()).padStart(2, '0') + '-' +
          String(ts.getHours()).padStart(2, '0') +
          String(ts.getMinutes()).padStart(2, '0') +
          String(ts.getSeconds()).padStart(2, '0');
        const backupPath = path.join(backupDir, `database-${stamp}.sqlite`);
        // VACUUM INTO のパスはスラッシュ区切り + シングルクォートエスケープ
        const backupSqlPath = backupPath.replace(/\\/g, '/').replace(/'/g, "''");
        db.exec(`VACUUM INTO '${backupSqlPath}'`);
        console.log(`  バックアップ作成: ${backupPath}`);

        // --- Step 2: FK を OFF（トランザクション内では PRAGMA foreign_keys が効かない）---
        // ON のまま DROP TABLE contents すると ON DELETE CASCADE で
        // schedule_contents の行が消えてしまうため必ず OFF にする。
        db.exec('PRAGMA foreign_keys=OFF');
        db.exec('BEGIN TRANSACTION');
        try {
          // --- Step 3: 既存データを TEMP テーブルに退避 ---
          db.exec('CREATE TEMP TABLE _bak_contents_yt AS SELECT * FROM contents');

          // --- Step 4: contents を作り直す（テーブル名は維持）---
          db.exec('DROP TABLE contents');
          db.exec(`CREATE TABLE contents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code TEXT NOT NULL,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('pdf', 'web', 'pdf_folder', 'youtube')),
            url TEXT, file_path TEXT, pdf_page_duration INTEGER,
            use_proxy INTEGER DEFAULT 0, proxy_url TEXT,
            smb_path TEXT, smb_username TEXT, smb_password TEXT,
            first_page_only INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`);

          // --- Step 5: データ復元（列名を明示。SELECT * は使わない）---
          db.exec(`INSERT INTO contents (id, company_code, name, type, url, file_path, pdf_page_duration,
                    use_proxy, proxy_url, smb_path, smb_username, smb_password, first_page_only, created_at, updated_at)
                   SELECT id, company_code, name, type, url, file_path, pdf_page_duration,
                    use_proxy, proxy_url, smb_path, smb_username, smb_password, first_page_only, created_at, updated_at
                   FROM _bak_contents_yt`);
          db.exec('DROP TABLE _bak_contents_yt');

          // --- Step 6: インデックス再作成 ---
          db.exec('CREATE INDEX IF NOT EXISTS idx_contents_company ON contents(company_code)');

          // --- Step 7: FK 整合性チェック（1行でも返ったら中止）---
          const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
          if (fkErrors.length > 0) {
            db.exec('ROLLBACK');
            db.exec('PRAGMA foreign_keys=ON');
            console.error('  foreign_key_check エラー:', fkErrors);
            throw new Error(`FK 整合性エラーのためロールバックしました。バックアップ: ${backupPath}`);
          }

          db.exec('COMMIT');
          db.exec('PRAGMA foreign_keys=ON');
          console.log('マイグレーション完了: contents.type に youtube を追加（schedule_contents は無変更）');
        } catch (migErr) {
          // 既に ROLLBACK 済みの場合に備えて try で包む
          try { db.exec('ROLLBACK'); } catch { /* 既にロールバック済み */ }
          db.exec('PRAGMA foreign_keys=ON');
          console.error('マイグレーションエラー（contents.type youtube 追加）:', migErr);
          console.error(`バックアップから復旧できます: ${backupPath}`);
          throw migErr;
        }
      }
    }

    // ============================================================
    // 既存 DB のマイグレーション: schedules に office_id を追加し、
    // scope の CHECK 制約に 'office' を追加する（拠点別スケジュール対応）
    // ============================================================
    // SQLite は ALTER TABLE で CHECK 制約を変更できないため、上記 youtube
    // マイグレーションと同じ「12-step ALTER TABLE」手順で作り直す。
    //
    // 重要（過去バグの再発防止）:
    //   ALTER TABLE schedules RENAME TO schedules_old は使わない
    //   （contents で同じ手法を使った際に schedule_contents の FK 参照先が
    //   書き換わった実障害がある。テーブル名を維持したまま DROP → CREATE する）。
    //
    // 冪等性: sqlite_master の DDL に 'office' が含まれていない場合のみ実行する。
    {
      const schedulesInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='schedules'").get();
      if (schedulesInfo && schedulesInfo.sql && !schedulesInfo.sql.includes("'office'")) {
        console.log('マイグレーション: schedules.scope の CHECK 制約に office を追加中...');

        // --- Step 1: バックアップ取得（VACUUM INTO はトランザクション外でのみ実行可） ---
        const backupDir = path.join(path.dirname(config.dbPath), 'backups');
        if (!fs.existsSync(backupDir)) {
          fs.mkdirSync(backupDir, { recursive: true });
        }
        const ts2 = new Date();
        const stamp2 = ts2.getFullYear() +
          String(ts2.getMonth() + 1).padStart(2, '0') +
          String(ts2.getDate()).padStart(2, '0') + '-' +
          String(ts2.getHours()).padStart(2, '0') +
          String(ts2.getMinutes()).padStart(2, '0') +
          String(ts2.getSeconds()).padStart(2, '0');
        const backupPath2 = path.join(backupDir, `database-${stamp2}-schedules-office.sqlite`);
        const backupSqlPath2 = backupPath2.replace(/\\/g, '/').replace(/'/g, "''");
        db.exec(`VACUUM INTO '${backupSqlPath2}'`);
        console.log(`  バックアップ作成: ${backupPath2}`);

        // --- Step 2: FK を OFF（トランザクション内では PRAGMA foreign_keys が効かない）---
        // ON のまま DROP TABLE schedules すると ON DELETE CASCADE で
        // schedule_contents の行が消えてしまうため必ず OFF にする。
        db.exec('PRAGMA foreign_keys=OFF');
        db.exec('BEGIN TRANSACTION');
        try {
          // --- Step 3: 既存データを TEMP テーブルに退避 ---
          db.exec('CREATE TEMP TABLE _bak_schedules_office AS SELECT * FROM schedules');

          // --- Step 4: schedules を作り直す（テーブル名は維持）---
          db.exec('DROP TABLE schedules');
          db.exec(`CREATE TABLE schedules (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            company_code    TEXT    NOT NULL,
            scope           TEXT    NOT NULL CHECK(scope IN ('global', 'office', 'client')),
            office_id       INTEGER,
            client_id       INTEGER,
            play_start_time TEXT    NOT NULL,
            play_end_time   TEXT    NOT NULL,
            default_duration INTEGER DEFAULT 30,
            is_active       INTEGER DEFAULT 1,
            version         INTEGER DEFAULT 1,
            updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
            FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
          )`);

          // --- Step 5: データ復元（列名を明示。SELECT * は使わない。office_id は既存行には無いので NULL）---
          db.exec(`INSERT INTO schedules (id, company_code, scope, office_id, client_id, play_start_time,
                    play_end_time, default_duration, is_active, version, updated_at)
                   SELECT id, company_code, scope, NULL, client_id, play_start_time,
                    play_end_time, default_duration, is_active, version, updated_at
                   FROM _bak_schedules_office`);
          db.exec('DROP TABLE _bak_schedules_office');

          // --- Step 6: インデックス再作成 ---
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_company ON schedules(company_code)');
          db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_scope_client ON schedules(scope, client_id)');

          // --- Step 7: FK 整合性チェック（1行でも返ったら中止）---
          const fkErrors2 = db.prepare('PRAGMA foreign_key_check').all();
          if (fkErrors2.length > 0) {
            db.exec('ROLLBACK');
            db.exec('PRAGMA foreign_keys=ON');
            console.error('  foreign_key_check エラー:', fkErrors2);
            throw new Error(`FK 整合性エラーのためロールバックしました。バックアップ: ${backupPath2}`);
          }

          db.exec('COMMIT');
          db.exec('PRAGMA foreign_keys=ON');
          console.log('マイグレーション完了: schedules.scope に office を追加（schedule_contents は無変更）');
        } catch (migErr) {
          try { db.exec('ROLLBACK'); } catch { /* 既にロールバック済み */ }
          db.exec('PRAGMA foreign_keys=ON');
          console.error('マイグレーションエラー（schedules.scope office 追加）:', migErr);
          console.error(`バックアップから復旧できます: ${backupPath2}`);
          throw migErr;
        }
      }
    }

    // schedules テーブル: scope + office_id での検索（拠点別スケジュール取得時）
    // ※ office_id 追加マイグレーションの後段に置くこと（前段だと no such column になる）
    db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_scope_office ON schedules(scope, office_id)');
    // 1拠点1スケジュールを DB レベルで保証する部分 UNIQUE インデックス
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_schedules_office_unique
             ON schedules(company_code, office_id) WHERE scope='office' AND office_id IS NOT NULL`);

    // 既存 DB のマイグレーション: clients テーブルにスケジュール版数ラチェット用カラムを追加
    // 2026-09-06〜: 拠点別スケジュール対応で、拠点移動・スケジュール無効化/削除などにより
    // player.js が計算する version（global+office+client の合算）が減少しうるようになった。
    // Android プレイヤーは version の比較演算子が != か > か不明なため、減少すると
    // 端末が二度と更新を取得しなくなる恐れがある（既存の潜在バグでもある）。
    //   schedule_epoch  : version 減少を検知した際に加算するオフセット
    //   served_version  : 直近で配信した version の最大値（フロア）
    // 注意: is_dev と同じ理由で、必ず company_code マイグレーション（テーブル再作成）より後段に置くこと。
    try {
      db.prepare("SELECT schedule_epoch FROM clients LIMIT 1").get();
    } catch (e) {
      db.exec("ALTER TABLE clients ADD COLUMN schedule_epoch INTEGER NOT NULL DEFAULT 0");
      db.exec("ALTER TABLE clients ADD COLUMN served_version INTEGER NOT NULL DEFAULT 0");
      console.log('マイグレーション: clients に schedule_epoch / served_version カラム追加');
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
    // 会社コードはこのサーバーの SIGNAGE_DEFAULT_COMPANY_CODE（.env、未設定時は '30'）を採用する。
    // お客様環境ごとに異なる会社コードで初期 admin / 全社共通スケジュールを作成できるようにするため。
    seedSql = seedSql.replace(/__COMPANY_CODE__/g, config.defaultCompanyCode);
    console.log(`初期データの会社コード: ${config.defaultCompanyCode}`);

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
