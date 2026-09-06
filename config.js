/**
 * @file config.js
 * @description アプリケーション全体の設定値を管理するモジュール。
 * 環境変数（.env / dotenv 経由）から値を読み込み、デフォルト値を提供する。
 * このファイルを require する前に dotenv.config() が実行されている必要がある（server.js 参照）。
 *
 * 環境変数（詳細は .env.example を参照）:
 *   - PORT: サーバーのリッスンポート（デフォルト: 3001）
 *   - NODE_ENV: 実行環境（'production' で本番モード。SESSION_SECRET 未設定なら起動を停止する）
 *   - SESSION_SECRET: セッション暗号化キー（本番環境では必ず設定すること）
 *   - BASE_PATH: URL ベースパス（IIS ARR 経由時に使用、デフォルト: '/tsinternal/signage-server-windows'）
 *   - SIGNAGE_ENCRYPTION_KEY: SMB パスワード暗号化キー（AES-256-CBC）。Android と共有のため要注意（lib/crypto.js 参照）
 *   - SIGNAGE_DEFAULT_COMPANY_CODE: このサーバー（お客様）のデフォルト会社コード
 *   - MEBIUS_ORACLE_PASSWORD: MEBIUS Oracle 接続パスワード（接続情報・SQL は config/sync.json）
 *   - ANDROID_APK_SOURCE_URL: Android APK OTA 配信元の上書き（未設定なら現行 GitHub）
 *
 * HENNGE One SAML SSO 設定は環境変数ではなく config/sso.json（gitignore 対象、
 * config/sso.example.json がテンプレート）に外出しする。config/sync.json と同じパターン。
 */

const path = require('path');
const fs = require('fs');

const NODE_ENV = process.env.NODE_ENV || 'development';

// ============================================================
// セッション設定 + fail-fast チェック
// ============================================================
const DEFAULT_SESSION_SECRET = 'change-this-in-production';
const sessionSecret = process.env.SESSION_SECRET || DEFAULT_SESSION_SECRET;

if (NODE_ENV === 'production' && sessionSecret === DEFAULT_SESSION_SECRET) {
  throw new Error(
    '[config] NODE_ENV=production で SESSION_SECRET が未設定（またはデフォルト値のまま）です。' +
    ' .env に強度のある SESSION_SECRET を設定してください（例: openssl rand -hex 32）。' +
    ' 起動を停止します。'
  );
}

// ============================================================
// SMB パスワード暗号化キー（警告のみ・起動は止めない）
// ============================================================
// 【重要】この鍵は Android クライアントアプリにもハードコードされて共有されている。
// サーバー単独で変更すると既存の SMB コンテンツのパスワードが復号できなくなり、
// Android 側も復号できなくなる（lib/crypto.js 参照）。そのためフォールバックは維持し、
// 未設定であることに気付けるよう警告のみ出す。
if (!process.env.SIGNAGE_ENCRYPTION_KEY) {
  console.warn(
    '[config] SIGNAGE_ENCRYPTION_KEY が未設定のため内蔵デフォルト鍵を使用します。' +
    ' 変更する場合は Android クライアント側の対応とセットで行ってください（lib/crypto.js 参照）。'
  );
}

// ============================================================
// MEBIUS Oracle 社員マスタ連携の設定読み込み（config/sync.json）
// ============================================================
// 接続先ホスト・対象会社コード・SELECT SQL はお客様ごとに異なるため、
// コード変更なしで差し替えられるよう config/sync.json（gitignore 対象）に外出しする。
// テンプレートは config/sync.example.json を参照。
// パスワードのみ環境変数 MEBIUS_ORACLE_PASSWORD から読む（接続情報ファイルには書かない）。
const SYNC_CONFIG_PATH = path.join(__dirname, 'config', 'sync.json');

function loadOracleConfig() {
  const disabled = {
    enabled: false,
    host: null,
    port: null,
    service: null,
    user: null,
    password: process.env.MEBIUS_ORACLE_PASSWORD,
    companyCodes: [],
    queries: { departments: null, employees: null }
  };

  if (!fs.existsSync(SYNC_CONFIG_PATH)) {
    // 未配置 = MEBIUS 連携を使わない環境（正常な状態。oracledb は optionalDependencies）
    return disabled;
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(SYNC_CONFIG_PATH, 'utf8'));
  } catch (e) {
    console.warn(`[config] config/sync.json の解析に失敗しました。MEBIUS 連携を無効化します: ${e.message}`);
    return disabled;
  }

  const conn = raw.connection || {};
  const companyCodes = Array.isArray(raw.companyCodes) ? raw.companyCodes : [];
  const queries = raw.queries || {};

  const valid =
    conn.host && conn.service && conn.user &&
    companyCodes.length > 0 &&
    typeof queries.departments === 'string' &&
    typeof queries.employees === 'string';

  if (!valid) {
    console.warn(
      '[config] config/sync.json の必須項目（connection.host/service/user, companyCodes, ' +
      'queries.departments, queries.employees）が不足しています。MEBIUS 連携を無効化します。'
    );
    return disabled;
  }

  return {
    enabled: true,
    host: conn.host,
    port: parseInt(conn.port, 10) || 1521,
    service: conn.service,
    user: conn.user,
    password: process.env.MEBIUS_ORACLE_PASSWORD,
    companyCodes,
    queries: {
      departments: queries.departments,
      employees: queries.employees
    }
  };
}

// ============================================================
// HENNGE One SAML SSO 設定の読み込み（config/sso.json）
// ============================================================
// IdP 接続情報・SP 情報・許可する会社コードはお客様ごとに異なるため、
// コード変更なしで差し替えられるよう config/sso.json（gitignore 対象）に外出しする。
// テンプレートは config/sso.example.json を参照。
// 未配置・不備がある場合は enabled=false となり、server.js が routes/sso.js を
// マウントしない（config/sync.json と同じパターン）。
const SSO_CONFIG_PATH = path.join(__dirname, 'config', 'sso.json');

function loadSsoConfig() {
  const disabled = {
    enabled: false,
    idp: { entryPoint: null, issuer: null, cert: null },
    sp: { issuer: null, acsUrl: null },
    identifierFormat: null,
    allowedEmailDomains: [],
    allowedCompanyCodes: []
  };

  if (!fs.existsSync(SSO_CONFIG_PATH)) {
    // 未配置 = HENNGE SSO を使わない環境（正常な状態）
    return disabled;
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(SSO_CONFIG_PATH, 'utf8'));
  } catch (e) {
    console.warn(`[config] config/sso.json の解析に失敗しました。SSO を無効化します: ${e.message}`);
    return disabled;
  }

  if (raw.enabled === false) {
    return disabled;
  }

  const idp = raw.idp || {};
  const sp = raw.sp || {};
  // allowedCompanyCodes は必須（1件以上）。HENNGE 側には同一社員コードが会社コード違いで
  // 複数存在するため、これが空だと他社ユーザーが誤ってログインできる恐れがある。
  const allowedCompanyCodes = Array.isArray(raw.allowedCompanyCodes) ? raw.allowedCompanyCodes : [];
  const allowedEmailDomains = Array.isArray(raw.allowedEmailDomains) ? raw.allowedEmailDomains : [];

  const valid =
    typeof idp.entryPoint === 'string' && idp.entryPoint &&
    typeof idp.issuer === 'string' && idp.issuer &&
    typeof idp.certFile === 'string' && idp.certFile &&
    typeof sp.issuer === 'string' && sp.issuer &&
    typeof sp.acsUrl === 'string' && sp.acsUrl &&
    allowedCompanyCodes.length > 0;

  if (!valid) {
    console.warn(
      '[config] config/sso.json の必須項目（idp.entryPoint/issuer/certFile, sp.issuer/acsUrl, ' +
      'allowedCompanyCodes(1件以上)）が不足しています。SSO を無効化します。'
    );
    return disabled;
  }

  const certPath = path.isAbsolute(idp.certFile) ? idp.certFile : path.join(__dirname, idp.certFile);
  if (!fs.existsSync(certPath)) {
    console.warn(`[config] config/sso.json の idp.certFile（${idp.certFile}）が見つかりません。SSO を無効化します。`);
    return disabled;
  }

  let cert;
  try {
    cert = fs.readFileSync(certPath, 'utf8');
  } catch (e) {
    console.warn(`[config] idp.certFile の読み込みに失敗しました。SSO を無効化します: ${e.message}`);
    return disabled;
  }

  return {
    enabled: true,
    idp: {
      entryPoint: idp.entryPoint,
      issuer: idp.issuer,
      cert
    },
    sp: {
      issuer: sp.issuer,
      acsUrl: sp.acsUrl
    },
    identifierFormat: raw.identifierFormat || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    allowedEmailDomains,
    allowedCompanyCodes
  };
}

module.exports = {
  /** サーバーポート番号 */
  port: process.env.PORT || 3001,

  /**
   * URL ベースパス（IIS ARR リバースプロキシ経由でアクセスする際のプレフィクス）
   * 例: '/tsinternal/signage-server-windows'
   * IIS を使わずルート直下で公開する場合は .env で BASE_PATH='' を設定する。
   */
  basePath: process.env.BASE_PATH || '/tsinternal/signage-server-windows',

  /** SQLite データベースファイルのパス */
  dbPath: path.join(__dirname, 'db', 'database.sqlite'),

  /** PDF ファイルのアップロード先ディレクトリ */
  uploadDir: path.join(__dirname, 'uploads'),

  /** このサーバー（お客様）のデフォルト会社コード */
  defaultCompanyCode: process.env.SIGNAGE_DEFAULT_COMPANY_CODE || '30',

  /** セッション関連の設定 */
  session: {
    /** セッション暗号化キー（本番では環境変数 SESSION_SECRET を設定すること。fail-fast チェック済み） */
    secret: sessionSecret,
    /** セッションの有効期限（ミリ秒）: 24時間 */
    maxAge: 86400000
  },

  /** クライアントポーリング関連の設定 */
  polling: {
    /** ポーリング間隔（秒） */
    intervalSeconds: 60
  },

  /**
   * MEBIUS Oracle DB 接続設定（社員マスタ・部門マスタ連携用）
   * 接続情報・対象会社コード・SELECT SQL は config/sync.json から読み込む。
   * 同ファイルが存在しない・不備がある場合は enabled=false となり、
   * routes/sync.js のルート自体がマウントされない（server.js 参照）。
   */
  oracle: loadOracleConfig(),

  /**
   * HENNGE One SAML SSO 設定（config/sso.json から読み込む）。
   * 同ファイルが存在しない・不備がある場合は enabled=false となり、
   * routes/sso.js のルート自体がマウントされない（server.js 参照）。
   */
  sso: loadSsoConfig(),

  /** Android APK OTA 配信元の上書き（未設定なら scripts/sync-android-apk.ps1 の既定 GitHub URL を使用） */
  androidApkSourceUrl: process.env.ANDROID_APK_SOURCE_URL || null,

  /** 各種デフォルト値 */
  defaults: {
    /** 再生開始時刻 */
    playStartTime: '07:00',
    /** 再生終了時刻 */
    playEndTime: '20:00',
    /** PDF 1ページあたりの表示秒数 */
    pdfPageDuration: 10,
    /** Web コンテンツの表示秒数 */
    webDuration: 30
  }
};
