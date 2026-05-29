/**
 * @file public/admin/js/api.js
 * @description 管理画面の共通 API クライアント。
 * すべての API 呼び出しをラップし、エラーハンドリングや認証チェックを一元化する。
 *
 * ベースパスの自動検出:
 *   IIS ARR 経由のアクセスでは URL が /tsinternal/signage-server-windows/admin/... となる。
 *   window.location.pathname から /admin/ より前の部分を自動抽出し、
 *   API 呼び出し時にプレフィクスとして使用する。
 */

/**
 * ベースパスを現在の URL から自動検出する。
 * pathname の中から '/admin/' より前の部分を抽出する。
 * 例:
 *   '/tsinternal/signage-server-windows/admin/index.html' → '/tsinternal/signage-server-windows'
 *   '/admin/index.html' → ''（ベースパスなし）
 */
const BASE_PATH = (() => {
  const pathname = window.location.pathname;
  const adminIndex = pathname.indexOf('/admin/');
  if (adminIndex > 0) {
    return pathname.substring(0, adminIndex);
  }
  // /admin で終わる場合（末尾スラッシュなし）
  if (pathname.endsWith('/admin')) {
    return pathname.substring(0, pathname.length - '/admin'.length);
  }
  return '';
})();

/**
 * API クライアントオブジェクト
 * fetch をラップし、JSON レスポンスの自動パースと認証エラーのリダイレクトを提供する。
 */
const api = {
  /**
   * HTTP リクエストを送信する共通メソッド
   * URL に BASE_PATH を自動的にプレフィクスとして付与する。
   * @param {string} url - API エンドポイント URL（例: '/api/auth/me'）
   * @param {Object} options - fetch オプション
   * @returns {Promise<Object>} JSON レスポンス
   * @throws {Error} API エラー
   */
  async request(url, options = {}) {
    // デフォルトのヘッダーを設定
    const headers = options.headers || {};

    // FormData の場合は Content-Type を自動設定させる（multer が処理するため）
    if (!(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    // BASE_PATH をプレフィクスとして付与
    // URL が /api/ や /admin/ で始まる場合にのみ付与（絶対 URL は対象外）
    const fullUrl = url.startsWith('/') ? `${BASE_PATH}${url}` : url;

    const response = await fetch(fullUrl, {
      ...options,
      headers
    });

    // 401 Unauthorized の場合はログイン画面にリダイレクト
    // ログインページ自体からの呼び出し時は無限リダイレクトを防止する
    if (response.status === 401) {
      if (!window.location.pathname.includes('/login')) {
        window.location.href = `${BASE_PATH}/admin/login.html`;
      }
      throw new Error('認証が必要です');
    }

    // レスポンスを JSON としてパース
    const data = await response.json();

    // HTTP エラーの場合は例外を投げる
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }

    return data;
  },

  /**
   * GET リクエストを送信する
   * @param {string} url - API エンドポイント URL
   * @returns {Promise<Object>} JSON レスポンス
   */
  get(url) {
    return this.request(url);
  },

  /**
   * POST リクエストを送信する（JSON）
   * @param {string} url - API エンドポイント URL
   * @param {Object} body - リクエストボディ
   * @returns {Promise<Object>} JSON レスポンス
   */
  post(url, body) {
    return this.request(url, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },

  /**
   * POST リクエストを送信する（FormData: ファイルアップロード用）
   * @param {string} url - API エンドポイント URL
   * @param {FormData} formData - フォームデータ
   * @returns {Promise<Object>} JSON レスポンス
   */
  postForm(url, formData) {
    return this.request(url, {
      method: 'POST',
      body: formData,
      headers: {}  // Content-Type をブラウザに自動設定させる
    });
  },

  /**
   * PUT リクエストを送信する
   * @param {string} url - API エンドポイント URL
   * @param {Object} body - リクエストボディ
   * @returns {Promise<Object>} JSON レスポンス
   */
  put(url, body) {
    return this.request(url, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },

  /**
   * DELETE リクエストを送信する
   * @param {string} url - API エンドポイント URL
   * @returns {Promise<Object>} JSON レスポンス
   */
  delete(url) {
    return this.request(url, { method: 'DELETE' });
  }
};

/**
 * 画面にアラートメッセージを表示する
 * @param {string} message - 表示するメッセージ
 * @param {string} type - アラートタイプ（'success', 'error', 'info'）
 * @param {number} duration - 表示時間（ミリ秒、デフォルト: 3000）
 */
function showAlert(message, type = 'info', duration = 3000) {
  // 既存のアラートを削除
  const existing = document.querySelector('.alert-auto');
  if (existing) existing.remove();

  // アラート要素を作成
  const alert = document.createElement('div');
  alert.className = `alert alert-${type} alert-auto`;
  alert.textContent = message;
  alert.style.position = 'fixed';
  alert.style.top = '20px';
  alert.style.right = '20px';
  alert.style.zIndex = '9999';
  alert.style.minWidth = '300px';
  alert.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';

  document.body.appendChild(alert);

  // 指定時間後に自動的に消去
  setTimeout(() => {
    alert.style.opacity = '0';
    alert.style.transition = 'opacity 0.3s';
    setTimeout(() => alert.remove(), 300);
  }, duration);
}

/**
 * 相対日時を人間が読みやすい形式に変換する（例: 「1分前」「3時間前」）
 * @param {string} dateStr - ISO 形式の日時文字列
 * @returns {string} 相対日時文字列
 */
function timeAgo(dateStr) {
  if (!dateStr) return '未接続';

  const now = new Date();
  const date = new Date(dateStr + 'Z');  // SQLite の CURRENT_TIMESTAMP は UTC
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return `${diffSec}秒前`;
  if (diffMin < 60) return `${diffMin}分前`;
  if (diffHour < 24) return `${diffHour}時間前`;
  return `${diffDay}日前`;
}

/**
 * HTML 特殊文字をエスケープする（XSS 対策）
 * @param {string} str - エスケープ対象の文字列
 * @returns {string} エスケープ済み文字列
 */
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
