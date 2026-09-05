/**
 * @file ecosystem.config.js
 * @description PM2 プロセス管理設定ファイル。
 * Windows 環境でサイネージサーバーをデーモンとして管理する。
 *
 * 使用方法:
 *   pm2 start ecosystem.config.js    — サーバー起動
 *   pm2 stop signage-server          — サーバー停止
 *   pm2 restart signage-server       — サーバー再起動
 *   pm2 logs signage-server          — ログ確認
 *   pm2 save                         — 現在のプロセスリストを保存
 *   pm2-startup install              — Windows起動時に自動起動（要管理者権限）
 */

module.exports = {
  apps: [{
    /** プロセス名（pm2 list で表示される名前） */
    name: 'signage-server',

    /** 起動スクリプトのパス */
    script: 'server.js',

    /**
     * 環境変数
     * BASE_PATH / SESSION_SECRET / SIGNAGE_ENCRYPTION_KEY 等の環境依存値は
     * ここではなく .env（dotenv、server.js が起動時に読み込む）に一本化する。
     * .env.example を参照して .env を作成すること。
     */
    env: {
      NODE_ENV: 'production',
      PORT: 3001
    },

    /** 実行モード: fork（SQLite は単一プロセスで使用するため cluster は使わない） */
    exec_mode: 'fork',

    /** ファイル監視による自動再起動を無効化（本番用） */
    watch: false,

    /** クラッシュ時に自動再起動する */
    autorestart: true,

    /** 最大再起動回数（無限ループ防止） */
    max_restarts: 10,

    /** 再起動間のディレイ（ミリ秒） */
    restart_delay: 5000,

    /** ログファイルの日付フォーマットを追加 */
    time: true
  }]
};
