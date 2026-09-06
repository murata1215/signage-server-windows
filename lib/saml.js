/**
 * @file lib/saml.js
 * @description HENNGE One（Access Control）を IdP とする SAML 2.0 SP 側のヘルパー。
 * config/sso.json の設定から @node-saml/node-saml の SAML インスタンスを生成する処理と、
 * IdP から返される NameID（例: "05097010@sso.atg.co.jp"）から users テーブルのレコードを
 * 解決する処理を提供する。
 *
 * 【重要】自動プロビジョニングは行わない。NameID のローカル部と一致する username が
 * users テーブルに存在し、かつ会社コードが allowedCompanyCodes に含まれる場合のみログインを許可する。
 * HENNGE 側には同一の社員コードが会社コード違いで複数存在しうる（例: 05097010 / 30097010 / 88097010 は
 * 別人）ため、突合は必ず username + company_code の複合条件で行う。
 */

const { SAML, ValidateInResponseTo } = require('@node-saml/node-saml');

/**
 * config.sso（config.js の loadSsoConfig() の戻り値）から SAML インスタンスを生成する。
 * @param {object} sso - config.sso（enabled === true であること）
 * @returns {SAML}
 */
function createSaml(sso) {
  return new SAML({
    entryPoint: sso.idp.entryPoint,
    issuer: sso.sp.issuer,
    callbackUrl: sso.sp.acsUrl,
    idpCert: sso.idp.cert,
    identifierFormat: sso.identifierFormat,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    // IdP-Initiated SSO は使わない前提（不要と確認済み）。InResponseTo の検証を常に必須にすることで
    // リプレイ攻撃・CSRF 対策とする（node-saml 既定のインメモリ cacheProvider を利用）。
    validateInResponseTo: ValidateInResponseTo.always,
    acceptedClockSkewMs: 5000,
    disableRequestedAuthnContext: true
  });
}

/**
 * NameID から users レコードを解決する。
 * 例: "05097010@sso.atg.co.jp" -> ローカル部 "05097010" を username として company_code="05" で検索
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} nameId - profile.nameID
 * @param {object} sso - config.sso
 * @returns {{ok: true, user: object} | {ok: false, reason: string}}
 */
function resolveUser(db, nameId, sso) {
  if (!nameId) {
    return { ok: false, reason: 'no_nameid' };
  }

  const trimmed = String(nameId).trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) {
    return { ok: false, reason: 'invalid_format' };
  }
  const localPart = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);

  if (sso.allowedEmailDomains.length > 0 && !sso.allowedEmailDomains.includes(domain)) {
    return { ok: false, reason: 'invalid_domain' };
  }

  // 会社コード2桁 + 社員コード6桁（routes/sync.js の username 生成規則と同一）。
  // HENNGE 管理画面のユーザー一覧で UPN ローカル部が8桁固定であることを確認済み。
  if (!/^\d{8}$/.test(localPart)) {
    return { ok: false, reason: 'invalid_format' };
  }

  const companyCode = localPart.slice(0, 2);

  // 【必須ガード】HENNGE には同一の社員コードが会社コード違いで複数存在する
  // （例: 05097010 / 30097010 / 88097010 は別人）。allowedCompanyCodes が空の設定は
  // config.js の loadSsoConfig() 側で既に無効化されているが、念のためここでも防御する。
  if (sso.allowedCompanyCodes.length === 0 || !sso.allowedCompanyCodes.includes(companyCode)) {
    return { ok: false, reason: 'invalid_company' };
  }

  const user = db
    .prepare('SELECT * FROM users WHERE username = ? AND company_code = ?')
    .get(localPart, companyCode);

  // 自動プロビジョニングはしない（要件: users に存在する場合のみログイン可能）
  if (!user) {
    return { ok: false, reason: 'not_registered' };
  }

  return { ok: true, user };
}

module.exports = { createSaml, resolveUser };
