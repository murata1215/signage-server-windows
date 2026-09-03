/**
 * @file lib/oracle.js
 * @description MEBIUS Oracle DB 接続・クエリユーティリティ。
 * 社員マスタ・部門マスタからサイネージサーバーの users / offices テーブルに
 * データを同期するために使用する。
 *
 * oracledb の Thin モード（Oracle Client 不要）で接続する。
 */

const oracledb = require('oracledb');
const config = require('../config');

// Thin モード（Oracle Client 不要）で動作するため initOracleClient() は不要

/**
 * Oracle DB に接続する
 * @returns {Promise<oracledb.Connection>} Oracle 接続オブジェクト
 */
async function getConnection() {
  const conn = await oracledb.getConnection({
    user: config.oracle.user,
    password: config.oracle.password,
    connectString: `${config.oracle.host}:${config.oracle.port}/${config.oracle.service}`
  });
  return conn;
}

/**
 * MEBIUS 部門マスタから部門一覧を取得する
 * @returns {Promise<Array>} 部門一覧 [{ company_code, code, name, division_type }]
 */
async function fetchDepartments() {
  const conn = await getConnection();
  try {
    const result = await conn.execute(
      `SELECT 会社コード, 部門コード, 部門短縮名, 本部区分
       FROM mb_m_部門
       WHERE 会社コード IN (:cc1, :cc2)
       ORDER BY 会社コード, 部門コード`,
      { cc1: config.oracle.companyCodes[0], cc2: config.oracle.companyCodes[1] }
    );
    // 行データを名前付きオブジェクトに変換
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
 * MEBIUS 社員マスタから在籍社員一覧を取得する
 * @returns {Promise<Array>} 社員一覧 [{ company_code, employee_code, name, department_code }]
 */
async function fetchEmployees() {
  const conn = await getConnection();
  try {
    const result = await conn.execute(
      `SELECT 会社コード, 社員コード, 社員名, 部門コード
       FROM mb_m_社員
       WHERE 退職日 = ' ' AND 会社コード IN (:cc1, :cc2)`,
      { cc1: config.oracle.companyCodes[0], cc2: config.oracle.companyCodes[1] }
    );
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
