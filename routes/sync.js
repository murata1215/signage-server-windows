/**
 * @file routes/sync.js
 * @description MEBIUS Oracle DB マスタ連携 API ルーター。
 * 部門マスタ → offices、社員マスタ → users にデータを同期する。
 * admin ロールのみがアクセス可能。
 *
 * エンドポイント:
 *   POST /api/sync/mebius - MEBIUS マスタ同期実行
 *   POST /api/sync/test   - 接続確認（各 SQL を1件だけ取得して疎通・SQL 妥当性を確認）
 *
 * このルーター自体は config.oracle.enabled が true の場合のみ server.js でマウントされる
 * （config/sync.json が未配置の環境ではルートごと存在しない）。
 */

const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { fetchDepartments, fetchEmployees } = require('../lib/oracle');

const router = express.Router();

// admin のみアクセス可能
router.use(requireAuth, requireRole('admin'));

/**
 * POST /api/sync/test
 * MEBIUS Oracle への接続確認用。部門・社員それぞれの取得件数と先頭1件を返すのみで、
 * サイネージ側 DB（offices / users）へは一切書き込まない。
 * config/sync.json の SQL・接続情報を変更した際の切り分けに使用する。
 */
router.post('/test', async (req, res) => {
  try {
    const [departments, employees] = await Promise.all([fetchDepartments(), fetchEmployees()]);
    res.json({
      status: 'ok',
      departments: { count: departments.length, sample: departments[0] || null },
      employees: { count: employees.length, sample: employees[0] || null }
    });
  } catch (err) {
    console.error('MEBIUS 接続確認エラー:', err);
    res.status(500).json({ error: `接続確認に失敗しました: ${err.message}` });
  }
});

/**
 * POST /api/sync/mebius
 * MEBIUS Oracle DB から部門マスタ・社員マスタを同期する。
 *
 * 同期ロジック:
 *   1. 部門マスタ → offices に UPSERT（company_code + code で一致判定）
 *   2. 社員マスタ → users に UPSERT（username で一致判定）
 *   3. 既存の admin/hq ロールのユーザーは上書きしない
 *   4. username = 会社コード + 社員コード（例: '30097010'）
 *   5. 初期パスワード = username と同一
 *
 * レスポンス (200):
 *   { status: 'ok', offices: { inserted, updated }, users: { inserted, updated, skipped } }
 */
router.post('/mebius', async (req, res) => {
  try {
    const db = req.app.locals.db;
    const startTime = Date.now();

    console.log('=== MEBIUS マスタ連携開始 ===');

    // ============================================================
    // Step 1: 部門マスタ → offices
    // ============================================================
    console.log('部門マスタ取得中...');
    const departments = await fetchDepartments();
    console.log(`  取得件数: ${departments.length} 件`);

    let officesInserted = 0;
    let officesUpdated = 0;

    // offices の UPSERT 用 prepared statements
    const findOffice = db.prepare(
      'SELECT id FROM offices WHERE code = ? AND company_code = ?'
    );
    const insertOffice = db.prepare(
      'INSERT INTO offices (company_code, name, code, division_type) VALUES (?, ?, ?, ?)'
    );
    const updateOffice = db.prepare(
      'UPDATE offices SET name = ?, division_type = ? WHERE code = ? AND company_code = ?'
    );

    // トランザクションで一括処理（パフォーマンス向上）
    const syncOffices = db.transaction(() => {
      for (const dept of departments) {
        // company_code + 部門コード をユニークキーとして UPSERT
        // code は company_code + 部門コード（会社間での重複を防ぐ）
        const officeCode = dept.company_code + dept.code;
        const existing = findOffice.get(officeCode, dept.company_code);

        if (existing) {
          // 既存レコード更新（名前と本部区分のみ更新）
          updateOffice.run(dept.name, dept.division_type, officeCode, dept.company_code);
          officesUpdated++;
        } else {
          // 新規レコード挿入
          insertOffice.run(dept.company_code, dept.name, officeCode, dept.division_type);
          officesInserted++;
        }
      }
    });
    syncOffices();
    console.log(`  offices 同期完了: 新規 ${officesInserted} 件, 更新 ${officesUpdated} 件`);

    // ============================================================
    // Step 2: 社員マスタ → users
    // ============================================================
    console.log('社員マスタ取得中...');
    const employees = await fetchEmployees();
    console.log(`  取得件数: ${employees.length} 件`);

    let usersInserted = 0;
    let usersUpdated = 0;
    let usersSkipped = 0;

    // users の UPSERT 用 prepared statements
    const findUser = db.prepare(
      'SELECT id, role FROM users WHERE username = ?'
    );
    const insertUser = db.prepare(
      'INSERT INTO users (company_code, username, password_hash, display_name, role, office_id) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const updateUser = db.prepare(
      'UPDATE users SET display_name = ?, office_id = ?, updated_at = CURRENT_TIMESTAMP WHERE username = ?'
    );
    // 部門コード → office_id の解決
    const findOfficeId = db.prepare(
      'SELECT id FROM offices WHERE code = ? AND company_code = ?'
    );

    const syncUsers = db.transaction(() => {
      for (const emp of employees) {
        // username = 会社コード + 社員コード（例: '30097010'）
        const username = emp.company_code + emp.employee_code;

        // 部門コード → office_id を解決
        const officeCode = emp.company_code + emp.department_code;
        const office = findOfficeId.get(officeCode, emp.company_code);
        const officeId = office ? office.id : null;

        const existing = findUser.get(username);

        if (existing) {
          // admin/hq ロールのユーザーは同期で上書きしない（手動設定を保護）
          if (existing.role === 'admin' || existing.role === 'hq') {
            usersSkipped++;
            continue;
          }
          // 既存ユーザー: 表示名と所属拠点のみ更新（パスワード・ロールは変更しない）
          updateUser.run(emp.name, officeId, username);
          usersUpdated++;
        } else {
          // 新規ユーザー: 初期パスワード = username（= 会社コード + 社員コード）
          const passwordHash = bcrypt.hashSync(username, 10);
          insertUser.run(emp.company_code, username, passwordHash, emp.name, 'branch', officeId);
          usersInserted++;
        }
      }
    });
    syncUsers();

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`  users 同期完了: 新規 ${usersInserted} 件, 更新 ${usersUpdated} 件, スキップ ${usersSkipped} 件`);
    console.log(`=== MEBIUS マスタ連携完了 (${elapsed}秒) ===`);

    res.json({
      status: 'ok',
      elapsed_seconds: parseFloat(elapsed),
      offices: { total: departments.length, inserted: officesInserted, updated: officesUpdated },
      users: { total: employees.length, inserted: usersInserted, updated: usersUpdated, skipped: usersSkipped }
    });
  } catch (err) {
    console.error('MEBIUS マスタ連携エラー:', err);
    res.status(500).json({ error: `マスタ連携に失敗しました: ${err.message}` });
  }
});

module.exports = router;
