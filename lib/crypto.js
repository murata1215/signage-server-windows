/**
 * @file lib/crypto.js
 * @description AES-256-CBC 暗号化・復号ユーティリティ。
 * SMB パスワードなどの機密情報を DB 保存・API 配信する際に使用する。
 *
 * 暗号化仕様:
 *   - アルゴリズム: AES-256-CBC
 *   - 鍵: 環境変数 SIGNAGE_ENCRYPTION_KEY（32文字 = 256bit）
 *   - IV: ランダム生成16バイト。暗号文の先頭に付与
 *   - 出力: Base64 エンコード文字列（IV + 暗号文）
 *   - Android クライアント側でも同じ鍵で復号する
 */

const crypto = require('crypto');

/** 暗号化アルゴリズム */
const ALGORITHM = 'aes-256-cbc';

/** IV のバイト長 */
const IV_LENGTH = 16;

/**
 * 暗号化鍵を取得する。
 * 環境変数 SIGNAGE_ENCRYPTION_KEY から読み込む。
 * 32バイト（256bit）に正規化する（短ければパディング、長ければ切り詰め）。
 *
 * @returns {Buffer} 32バイトの暗号化鍵
 */
function getKey() {
  const keyStr = process.env.SIGNAGE_ENCRYPTION_KEY || 's1gn4g3_2024_AES_k3y_!@#$5678xxxx';
  // 32バイトに正規化（SHA-256ハッシュを使用して常に32バイトにする）
  return crypto.createHash('sha256').update(keyStr).digest();
}

/**
 * 平文テキストを AES-256-CBC で暗号化し、Base64 文字列で返す。
 * IV はランダム生成し、暗号文の先頭に付与する。
 *
 * @param {string} plainText - 暗号化する平文テキスト
 * @returns {string} Base64 エンコードされた暗号文（IV + 暗号化データ）
 */
function encrypt(plainText) {
  const key = getKey();
  // ランダムな初期化ベクトル（IV）を生成
  const iv = crypto.randomBytes(IV_LENGTH);
  // 暗号化器を作成
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  // 平文を暗号化
  let encrypted = cipher.update(plainText, 'utf8');
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  // IV + 暗号文を結合して Base64 エンコード
  const result = Buffer.concat([iv, encrypted]);
  return result.toString('base64');
}

/**
 * Base64 エンコードされた暗号文を復号し、平文テキストで返す。
 * 先頭16バイトを IV として使用する。
 *
 * @param {string} encryptedBase64 - Base64 エンコードされた暗号文
 * @returns {string} 復号された平文テキスト
 */
function decrypt(encryptedBase64) {
  const key = getKey();
  // Base64 デコード
  const buffer = Buffer.from(encryptedBase64, 'base64');
  // 先頭16バイトを IV として抽出
  const iv = buffer.subarray(0, IV_LENGTH);
  // 残りが暗号文
  const encrypted = buffer.subarray(IV_LENGTH);
  // 復号器を作成
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  // 暗号文を復号
  let decrypted = decipher.update(encrypted);
  decrypted = Buffer.concat([decrypted, decipher.final()]);
  return decrypted.toString('utf8');
}

module.exports = { encrypt, decrypt };
