# MEMORY

## Recent Changes

### 2026-09-03: git push 403 の解消（credential.helper の多重構成が原因、tisa-devin誤認証）

前回コミット（`2d04f85`）の `git push` が `remote: Permission ... denied to tisa-devin` で
403 失敗。原因はリポジトリ権限ではなく、**このマシンの credential.helper が多重構成
（system=`manager`(GCM) + repo=`store`）になっており、GCM が先に応答して push権限のない
`tisa-devin` で認証していた**こと。`.git-credentials`（store側）には push 権限のある
`murata1215` の PAT（scope=repo, `permissions.push=true` を API で確認済み）が既に
保存されていた。

対応:
- `git -c credential.helper= -c credential.helper=store push` でチェーンを一旦リセットして
  murata1215 の PAT のみを使わせ、push 成功（`2d04f85` → 反映）
- リポジトリローカルの `credential.helper` を `git config --local --replace-all
  credential.helper "" && git config --local --add credential.helper store` で固定。
  以後は素の `git push` で `murata1215` 名義になることを確認済み（グローバル設定・他repoの
  GCM利用には触れていない）
- `scripts/sync-android-apk.log`（タスクスケジューラが15分毎に追記、追跡済みのため
  `.gitignore` の `scripts/*.log` が効かない）を `git rm --cached` で追跡解除
  （ローカルのログ実体はそのまま残存、運用影響なし）→ コミット `97256fa` としてpush済み
- push 後、`git log -p -S "Tisa1984" -- config.js` が空であることを確認し、
  ハードコードされていたOracleパスワードがリモート履歴に一切残っていないことを検証済み
- GitHub上で `tisa-devin` へのコラボレーター招待が Pending のまま残っている
  （承諾するかどうかはユーザー判断、今回のpushには不要だった）

### 2026-09-03: config.js の Oracle パスワードのハードコード削除 + ドキュメント整備・コミット

コミット前の変更精査で `config.js` の `oracle.password` に実際の Oracle DB パスワードが
フォールバックとしてハードコードされているのを発見（`routes/sync.js` の MEBIUS 連携実装時に
混入、私が実装したものではない）。git 履歴に残る前にユーザーに報告し、承認を得て
デフォルト値を削除（`process.env.MEBIUS_ORACLE_PASSWORD` 必須化）。

あわせて、これまでドキュメント未整備だった以下の既存機能を `rules/project.md` /
`README.md` / `CLAUDE.md` / `doc/changelog.md` に反映:
- company_code によるマルチテナント化（全テーブル）
- MEBIUS Oracle DB 連携（`lib/oracle.js` / `routes/sync.js` / `public/admin/sync.html`）
- Android APK dev/prod チャネル分離（`clients.is_dev`、`uploads/android/{dev,prod,backup}/`、
  `scripts/promote-to-prod.ps1` / `rollback-prod.ps1`）※詳細は本ファイル内の
  「2026-09-03: Android APK OTA更新 dev/prod チャネル分離」セクション参照

`.gitignore` に `db/backups/` / `scripts/*.log` / `.devrelay-output-history/` を追加してから
コミット・push（対象ファイルは個別指定、`git add -A` は不使用）。

### 2026-09-03: 一時検証ファイルの掃除（コード変更なし）

Git Bash の `/tmp`（実体は `C:\Users\Administrator\AppData\Local\Temp\1`）に溜まっていた
APK配信の検証用ダウンロードファイルを削除。`dl_dev.apk` / `dl_prod02~04.apk` / `dev.apk` /
`prod.apk` / `cookies.txt` / `dev_version_backup.json`（計約80MB）。
配信中の実体（`uploads/android/` 配下）には触れていない。

参考: プロジェクトルート直下にできていた `dl_dev.apk` / `dl_prod.apk`（各21バイト）は、
相対パス指定の `curl -o` が APK 本体ではなく認証エラー等の JSON レスポンスを保存して
しまったもの。ユーザーが手動で削除済み（git 管理外だったので問題なし）。
`/tmp/foo` は実行するプログラムにより解決先が変わる点に注意
（Git Bash 系コマンドは `C:\Users\Administrator\AppData\Local\Temp\1\foo`、
Windows ネイティブ exe（node.exe 等）は存在しない `D:\tmp\foo` を見に行く）。

### 2026-09-03: Android APK OTA更新 dev/prod チャネル分離（Phase 1）

signage-client-android エージェントからの依頼仕様に基づき実装。目的: `git push` 直後の
未検証APKが本番機5台に即配信されてしまう問題を解消し、`dev`（自動反映）/`prod`（手動反映）の
2チャネルに分離する。

**変更ファイル:**
- `db/schema.sql`, `db/init.js` — `clients.is_dev INTEGER NOT NULL DEFAULT 0` を追加
  （マイグレーションは L402 付近、company_code 一括マイグレーション＝clients テーブル再作成の
  **後**に配置。ここより前に置くと再作成時に列が失われるため要注意）。
- `routes/player.js` — `update/check` / `update/download` の両方が必ず通る共通関数
  `resolveAndroidChannelDir(client)` を新設。`client.is_dev` のみでチャネルを決定し、
  クエリパラメータでの上書きは不可。選択チャネルに `version.json` + APK が両方揃っている
  場合のみ採用、欠けていればもう一方 → 旧 `uploads/android/` 直下の順にフォールバック。
  レスポンスに `channel: "dev"|"prod"` を追加。
- `routes/clients.js` — POST/PUT に `is_dev` 追加。**admin/hq ロール限定**（branch が
  指定すると 403）。管理画面用に `GET /api/clients/android-channel-status`
  （dev/prod それぞれの version.json 内容 + 最終更新日時）を新設。
- `public/admin/clients.html` — 一覧に「チャネル」列（dev/prodバッジ）、編集モーダルに
  「開発機（devチャネル）」チェックボックス（branch ロールは disabled）、OFF→ON 切替時に
  確認ダイアログ、上部に「Androidチャネル状況」パネルを追加。
- `scripts/sync-android-apk.ps1` — 同期先を `uploads\android\dev` に変更（prod には触れない）。
- 新規 `scripts/promote-to-prod.ps1` / `.bat` — dev→prod への本番反映。同一版数なら確認なしで
  スキップ、差分がある場合は **`y` 入力必須**の確認プロンプト（Enter/Ctrl+C/y以外は全て中止）。
  反映前に旧 prod APK/version.json を `backup/` へ退避。`promote-to-prod.log` に追記。
- 新規 `scripts/rollback-prod.ps1` — `backup/` 内の最新バックアップを使って prod を1つ前の
  版数に戻す。
- デスクトップに `本番反映.lnk`（`promote-to-prod.bat` へのショートカット）を作成。
- `uploads/android/{prod,dev,backup}/` ディレクトリ新設。移行手順として旧 `uploads/android/*`
  をまず `prod/` へコピー済み（本番機は現行v1.85に固定）。
- DB: `dt-astbx5-01`（id=2）のみ `is_dev=1` に設定。他4台（id=1,3,4,5）は `is_dev=0`。

**重要な落とし穴（実装中に踏んだ地雷。再発防止のため記録）:**
- **PowerShell 5.1 + 日本語コメント/文字列を含む .ps1 は UTF-8 BOM 必須。**
  このサーバーはコンソールコードページ 932（Shift-JIS）。BOM なし UTF-8 の .ps1 に
  日本語を書くと、PowerShell が Shift-JIS として誤読し `TerminatorExpectedAtEndOfString`
  等のパースエラーで**スクリプトが起動すらしない**（`-File` 直接実行でも発生。
  `Get-Content -Raw` 経由でも同様に壊れることを確認済み）。
  → `promote-to-prod.ps1` / `rollback-prod.ps1` は UTF-8 **with BOM** で保存する必要あり
  （実装時に BOM 追加で解消したのでこのファイル形式を絶対に崩さないこと）。
  既存の `sync-android-apk.ps1` がコメント・Write-Host を意図的にローマ字表記にしているのは
  まさにこの地雷を回避するためだったと判明。
- **.bat ファイルは日本語を書かず ASCII のみに統一。** cmd.exe は BOM なし UTF-8 の
  .bat を CP932 として読むため、日本語混入は文字化けだけでなく `%`/`&`/`"` 等の特殊記号に
  一致するバイト列を生んでパースエラーになるリスクがある。`promote-to-prod.bat` から
  日本語メッセージを排除し、日本語出力は全て BOM 付き .ps1 側に寄せた。
- version.json（データファイル）は逆に **BOM なし** が必須（Node.js の `JSON.parse` が
  BOM 付きだと壊れる）。.ps1 スクリプトファイル自身の BOM 要否と、.ps1 が書き出す
  JSON データファイルの BOM 要否は真逆なので混同しないこと。

**検証済み（本番 PM2 再起動後、実データで確認）:**
- dev key → `channel:"dev"`、prod key → `channel:"prod"` を正しく返却。
- 管理画面を介さず DB の `is_dev` を書き換えても、サーバー再起動なしで次回アクセスから
  即座にチャネルが切り替わることを確認。
- `promote-to-prod.ps1`: Enter空押し／`n`入力→中止（prod無変更）、`y`入力→反映
  （backup作成、prod更新、BOMなし確認、ログ追記）を全て確認。同一版数での再実行が
  確認なしでスキップされることも確認。
- `rollback-prod.ps1`: バックアップからの復元を確認。
- スケジュールタスク「サイネージAndroidAPKの更新」が本改修後の `sync-android-apk.ps1` を
  実運用中に自動実行し、`uploads/android/dev/` へ正しく同期されることを実地確認済み。

**今回のスコープ外（Android側は無改修）:**
- `channel` フィールドはレスポンスに追加済みだが、Android クライアント側での
  デバッグオーバーレイ表示・更新ループ防止（3回失敗でスキップ）は次フェーズ予定。
