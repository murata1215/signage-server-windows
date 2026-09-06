/**
 * @file routes/sso.js
 * @description HENNGE One（Access Control）SAML 2.0 SSO ログイン用ルーター。
 *
 * エンドポイント:
 *   GET  /api/auth/sso/status   - SSO が有効かどうか（login.html のボタン表示制御用、認証不要）
 *   GET  /api/auth/sso/login    - AuthnRequest を生成し IdP へリダイレクト（認証不要）
 *   POST /api/auth/sso/acs      - Assertion Consumer Service（IdP からの HTTP-POST を受ける）
 *   GET  /api/auth/sso/metadata - SP メタデータ XML（HENNGE 側の登録・確認用、認証不要）
 *
 * このルーター自体は config.sso.enabled が true の場合のみ server.js でマウントされる
 * （config/sso.json が未配置の環境ではルートごと存在しない）。
 *
 * 既存のパスワードログイン（routes/auth.js）はそのまま残す。このルーターは
 * req.session.user を作る第2の経路を追加するだけで、middleware/auth.js・
 * middleware/rbac.js・routes/auth.js には一切手を入れない。
 *
 * 【重要な地雷（実装時の注意）】
 * - /login では req.session に何も書かない。ACS は IdP からのクロスサイト POST であり、
 *   express-session の cookie は sameSite:'lax' のため POST では送信されない。
 *   InResponseTo の検証は node-saml 既定のインメモリ cacheProvider（lib/saml.js 参照）に任せる。
 * - sp.acsUrl / sp.issuer は config/sso.json の固定値を使い、req から動的に組み立てない。
 *   IIS ARR が X-Forwarded-Proto を必ず付ける保証がなく、誤った URL を組み立てると
 *   Assertion の Destination 検証に失敗する。
 * - ACS 成功時は必ず req.session.regenerate() でセッション ID を再生成してから
 *   req.session.user を書く（セッション固定化対策）。
 */

const express = require('express');
const config = require('../config');
const { createSaml, resolveUser } = require('../lib/saml');

const router = express.Router();

const sso = config.sso;
const basePath = config.basePath;
const saml = createSaml(sso);

/**
 * リダイレクト先が自サイト（BASE_PATH 配下）であることを検証する。
 * オープンリダイレクト対策のため、RelayState / next クエリはこれでホワイトリストする。
 * @param {string} value
 * @returns {boolean}
 */
function isSafeRelayState(value) {
  return typeof value === 'string' && value.startsWith(`${basePath}/`);
}

/**
 * GET /api/auth/sso/status
 * SSO が有効であることを示すだけのエンドポイント。login.html がボタン表示を
 * 出し分けるために使う。このルーター自体が config.sso.enabled=false ではマウントされないため、
 * ここに到達できた時点で有効であることが確定している。
 */
router.get('/status', (req, res) => {
  res.json({ enabled: true });
});

/**
 * GET /api/auth/sso/metadata
 * SP メタデータ XML を返す。HENNGE One 側のサービスプロバイダー設定登録・確認に使用する。
 */
router.get('/metadata', (req, res) => {
  try {
    const xml = saml.generateServiceProviderMetadata(null, null);
    res.type('application/xml').send(xml);
  } catch (err) {
    console.error('[sso] メタデータ生成エラー:', err);
    res.status(500).json({ error: 'メタデータの生成に失敗しました' });
  }
});

/**
 * GET /api/auth/sso/login
 * AuthnRequest を生成し、HENNGE One へリダイレクトする（SP-Initiated SSO の起点）。
 * 【重要】ここでは req.session に一切書き込まない（ヘッダコメント参照）。
 */
router.get('/login', async (req, res) => {
  try {
    const next = req.query.next;
    const relayState = isSafeRelayState(next) ? next : '';
    const url = await saml.getAuthorizeUrlAsync(relayState, null, {});
    res.redirect(url);
  } catch (err) {
    console.error('[sso] AuthnRequest 生成エラー:', err);
    res.redirect(`${basePath}/admin/login.html?sso_error=request_failed`);
  }
});

/**
 * POST /api/auth/sso/acs
 * IdP からの Assertion（HTTP-POST binding）を検証し、対応する users レコードが
 * 存在すればセッションを開始する。存在しなければログインを拒否する（自動プロビジョニングなし）。
 */
router.post('/acs', async (req, res) => {
  let profile;
  try {
    const result = await saml.validatePostResponseAsync(req.body);
    profile = result.profile;
  } catch (err) {
    console.error('[sso] Assertion 検証失敗:', err.message);
    return res.redirect(`${basePath}/admin/login.html?sso_error=invalid_assertion`);
  }

  if (!profile) {
    return res.redirect(`${basePath}/admin/login.html?sso_error=invalid_assertion`);
  }

  const db = req.app.locals.db;
  const r = resolveUser(db, profile.nameID, sso);

  if (!r.ok) {
    console.warn(`[sso] ログイン拒否 nameID=${profile.nameID} reason=${r.reason}`);
    return res.redirect(`${basePath}/admin/login.html?sso_error=${r.reason}`);
  }

  // セッション固定化対策: 認証成功後は必ずセッション ID を再生成してから user 情報を書く
  req.session.regenerate((err) => {
    if (err) {
      console.error('[sso] セッション再生成エラー:', err);
      return res.redirect(`${basePath}/admin/login.html?sso_error=session`);
    }

    // routes/auth.js の sessionUser と完全に同じキー構成にする
    // （全 API が req.session.user.company_code 等でテナント絞り込みしているため）
    req.session.user = {
      id: r.user.id,
      company_code: r.user.company_code,
      username: r.user.username,
      display_name: r.user.display_name,
      role: r.user.role,
      office_id: r.user.office_id
    };

    console.log(`[sso] ログイン成功 username=${r.user.username} role=${r.user.role}`);

    const relayState = req.body.RelayState;
    const next = isSafeRelayState(relayState) ? relayState : `${basePath}/admin/`;

    req.session.save((saveErr) => {
      if (saveErr) {
        console.error('[sso] セッション保存エラー:', saveErr);
        return res.redirect(`${basePath}/admin/login.html?sso_error=session`);
      }
      res.redirect(next);
    });
  });
});

module.exports = router;
