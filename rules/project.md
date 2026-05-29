# プロジェクト固有ルール

## ベースパス

- 全ルートは `config.basePath`（デフォルト: `/tsinternal/signage-server-windows`）をプレフィクスとして使用
- IIS ARR 経由で HTTPS アクセスする構成（kitei と同じパターン）
- フロントエンド JS は `window.location.pathname` から BASE_PATH を自動検出

## コンテンツタイプ

| type | 説明 |
|------|------|
| `web` | Web URL 表示 |
| `pdf` | PDF ファイル表示（サーバーにアップロード） |
| `pdf_folder` | SMB 共有フォルダ内の PDF をローテーション表示 |

## pdf_folder の暗号化

- SMB パスワードは AES-256-CBC で暗号化して DB 保存・API 配信
- 鍵: 環境変数 `SIGNAGE_ENCRYPTION_KEY` を SHA-256 ハッシュ化して 32 バイト鍵として使用
- IV: 暗号文の先頭 16 バイト（ランダム生成）
- 出力: Base64 エンコード（IV + 暗号文）
- Android 側で同じ鍵・方式で復号する

## pdf_folder の duration ロジック（仕様 3.4 節）

- `first_page_only=true`: `pdf_page_duration=null`、`duration_seconds=入力値`
- `first_page_only=false`: `pdf_page_duration=入力値`、`duration_seconds=入力値`

## Player API の global / client 二重構造

- `routes/player.js` の schedule エンドポイントでは global と client の 2 箇所で entry を組み立てる
- **新しいタイプやフィールドを追加する際は必ず両方のブロックを修正すること**

## SQLite マイグレーション注意点

- `ALTER TABLE RENAME TO` で親テーブルをリネームすると、子テーブルの FK 参照先が自動追従してリネーム後のテーブルを向く
- 親テーブルを再作成する場合は、**依存する子テーブルも一緒に再作成する**こと
- `db/init.js` の contents テーブルマイグレーションで実装済み

## Android APK 自動更新

- `uploads/android/version.json` + `signage-android.apk` のファイル配置方式
- `scripts/sync-android-apk.ps1` が GitHub から 15 分間隔で自動同期
- PowerShell の `Set-Content -Encoding UTF8` は BOM 付きになるため、`.NET WriteAllText` + `UTF8Encoding(false)` を使用
