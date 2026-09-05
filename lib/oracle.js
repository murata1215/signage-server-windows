/**
 * @file lib/oracle.js
 * @description MEBIUS Oracle DB 接続・クエリユーティリティ。
 * 社員マスタ・部門マスタからサイネージサーバーの users / offices テーブルに
 * データを同期するために使用する。
 *
 * 接続情報・対象会社コード・SELECT SQL は config/sync.json（config.oracle）から読み込む。
 * お客様ごとに WHERE 条件やテーブル名が異なる場合は config/sync.json を書き換えるだけでよく、
 * このファイルの変更は不要（列順の契約は config/sync.example.json 参照）。
 *
 * oracledb は optionalDependencies のため、未インストールの環境でも
 * サーバー起動自体は失敗しないよう require を getConnection() 内に遅延させている。
 * oracledb は Thin モード（Oracle Client 不要）で接続する。
 */

const config = require('../config');

/**
 * SQL 内の :companyCodes プレースホルダを、companyCodes の件数に応じた
 * :cc1, :cc2, ... に展開し、対応するバインド変数オブジェクトを組み立てる。
 * @param {string} sql - ':companyCodes' を含む SQL 文字列
 * @param {string[]} companyCodes - 対象会社コード一覧（1件以上）
 * @returns {{ sql: string, binds: Object }}
 */
function expandCompanyCodesBind(sql, companyCodes) {
  const placeholders = companyCodes.map((_, i) => `:cc${i + 1}`).join(', ');
  const expandedSql = sql.replace(':companyCodes', placeholders);
  const binds = {};
  companyCodes.forEach((code, i) => {
    binds[`cc${i + 1}`] = code;
  });
  return { sql: expandedSql, binds };
}

/**
 * Oracle DB に接続する
 * @returns {Promise<import('oracledb').Connection>} Oracle 接続オブジェクト
 */
async function getConnection() {
  if (!config.oracle.enabled) {
    throw new Error(
      'MEBIUS Oracle 連携が無効です（config/sync.json が未配置、または不備があります）。'
    );
  }
  // optionalDependencies のため、呼び出し時点まで require を遅延させる
  const oracledb = require('oracledb');
  const conn = await oracledb.getConnection({
    user: config.oracle.user,
    password: config.oracle.password,
    connectString: `${config.oracle.host}:${config.oracle.port}/${config.oracle.service}`
  });
  return conn;
}

/**
 * MEBIUS 部門マスタから部門一覧を取得する（SQL は config/sync.json の queries.departments）
 * @returns {Promise<Array>} 部門一覧 [{ company_code, code, name, division_type }]
 */
async function fetchDepartments() {
  const conn = await getConnection();
  try {
    const { sql, binds } = expandCompanyCodesBind(config.oracle.queries.departments, config.oracle.companyCodes);
    const result = await conn.execute(sql, binds);
    // 行データを名前付きオブジェクトに変換（列順は config/sync.example.json の契約に従う）
    return result.rows.map(row => ({
      company_code: row[0] ? row[0].trim() : '',
      code: row[1] ? row[1].trim() : '',
      name: row[2] ? row[2].trim() : '',
      division_type: row[3] ? row[3].trim() : ''
    }));
  } finally {
    await conn.close();
  }
}

/**
 * MEBIUS 社員マスタから在籍社員一覧を取得する（SQL は config/sync.json の queries.employees）
 * @returns {Promise<Array>} 社員一覧 [{ company_code, employee_code, name, department_code }]
 */
async function fetchEmployees() {
  const conn = await getConnection();
  try {
    const { sql, binds } = expandCompanyCodesBind(config.oracle.queries.employees, config.oracle.companyCodes);
    const result = await conn.execute(sql, binds);
    return result.rows.map(row => ({
      company_code: row[0] ? row[0].trim() : '',
      employee_code: row[1] ? row[1].trim() : '',
      name: row[2] ? row[2].trim() : '',
      department_code: row[3] ? row[3].trim() : ''
    }));
  } finally {
    await conn.close();
  }
}

module.exports = { getConnection, fetchDepartments, fetchEmployees };
