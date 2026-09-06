# サイネージ管理サーバー — お客様環境デプロイ手順書

対象バージョン: signage-server-windows（2026-09-06 会社コードパラメータ化・拠点別スケジュール対応後）
想定お客様: 会社コード `05`

---

## 1. 前提条件

- Windows Server + Node.js 24
- IIS + Application Request Routing (ARR) + URL Rewrite モジュール（IIS 配下で公開する場合）
- PM2（プロセス管理）
- Android 端末側は Setup 画面でサーバー URL を選択・入力する方式（8章参照）

---

## 2. サーバー本体のセットアップ

```powershell
git clone <このリポジトリ> D:\<任意の配置先>\signage-server-windows
cd D:\<任意の配置先>\signage-server-windows
npm install
```

`oracledb` は `optionalDependencies` のため、Oracle 連携を使わない場合はインストールが
失敗してもサーバー自体は問題なく動作します（後述 5 章）。

---

## 3. `.env` の作成

```powershell
cp .env.example .env
```

`.env` を編集し、以下を設定する（`.env` はコミットされない秘密情報ファイル）:

| 変数 | 設定値 | 備考 |
|---|---|---|
| `PORT` | `3001`（任意） | |
| `NODE_ENV` | `production` | 未設定/`change-this-in-production` のままだと `SESSION_SECRET` が空の場合に**起動を停止**する |
| `BASE_PATH` | 例: `/customer-signage`（IIS を使わずルート直下ならば空文字） | IIS ARR の `web.config` と一致させること |
| `SESSION_SECRET` | ランダムな強い文字列 | 生成例: `openssl rand -hex 32` |
| `SIGNAGE_ENCRYPTION_KEY` | **空のままでよい** | 空の場合は内蔵デフォルト鍵を使用。Android アプリと共有される鍵のため、変更する場合は Android 側の対応とセットで行うこと（通常は変更不要） |
| `SIGNAGE_DEFAULT_COMPANY_CODE` | `05` | お客様の会社コード。**`npm run db:init` が作る初期 admin ユーザー・全社共通スケジュールの company_code、および `GET /api/player/unassigned-clients` の絞り込みに使われる（2026-09-06〜）。`config/sync.json` の `companyCodes` と必ず一致させること。** ここがずれると管理画面ログイン後に拠点0件・スケジュール配信されない等の不整合が起きる |
| `MEBIUS_ORACLE_PASSWORD` | 使う場合のみ設定 | 接続先・SQL は `config/sync.json`（4章） |
| `ANDROID_APK_SOURCE_URL` | 空のままでよい | 既定は当方 GitHub リポジトリ（お客様も同一バージョンを利用） |

---

## 4. MEBIUS Oracle 社員マスタ連携（使う場合）

```powershell
cp config\sync.example.json config\sync.json
```

`config/sync.json` を編集する（このファイルもコミットされない）:

```json
{
  "connection": { "host": "<お客様のOracleホスト>", "port": 1521, "service": "<サービス名>", "user": "<接続ユーザー>" },
  "companyCodes": ["05"],
  "queries": {
    "departments": "SELECT ... WHERE 会社コード IN (:companyCodes) ...",
    "employees":   "SELECT ... WHERE 会社コード IN (:companyCodes) ..."
  }
}
```

**列順は固定契約**（`lib/oracle.js` が位置で読み取るため）:
- `departments`: 1列目=会社コード, 2列目=部門コード, 3列目=部門名, 4列目=本部区分
- `employees`: 1列目=会社コード, 2列目=社員コード, 3列目=氏名, 4列目=部門コード

WHERE 条件・テーブル名・スキーマ名は自由に変更してよい（同じ Oracle DB でも
お客様ごとに抽出条件を変えられる）。`:companyCodes` は `companyCodes` 配列の件数に
応じて自動的に `:cc1, :cc2, ...` に展開される。

**`companyCodes` は `.env` の `SIGNAGE_DEFAULT_COMPANY_CODE` と必ず一致させること。**
（例: お客様会社コードが `05` のみなら、こちらも `["05"]` にする。当方サーバーのように
複数会社を同時に扱う特殊な場合を除き、基本は単一要素の配列でよい）

`config/sync.json` が存在しない場合、この機能は自動的に無効化され、
管理画面の「マスタ連携」API ルート自体がマウントされない（同期は使えないが、
サーバー起動には一切影響しない）。

**接続確認:** ログイン後、`POST {BASE_PATH}/api/sync/test` で
DB へ書き込みせずに接続・SQL の疎通を確認できる（部門・社員それぞれの件数と先頭1件を返す）。

Oracle 連携を使わない場合、拠点（offices）は自動生成されないため、
管理画面から手動で拠点を作成する必要がある（6章）。

---

## 5. IIS 経由で公開する場合

```powershell
cp web.config.template web.config
```

`web.config` 内の `{{BASE_PATH}}` と `{{PORT}}` を `.env` と同じ値に置換する。

IIS を使わず直接ポート公開する場合はこの手順は不要（`web.config` は作成しない）。

---

## 6. DB 初期化と起動

```powershell
npm run db:init
pm2 start ecosystem.config.js
pm2 save
```

`npm run db:init` は `.env` を読み込み（2026-09-06〜）、`SIGNAGE_DEFAULT_COMPANY_CODE` の値で
初期管理者ユーザーと全社共通スケジュールを作成する。

初期管理者アカウント: `admin` / `admin`（`.env` の `SIGNAGE_DEFAULT_COMPANY_CODE` で
指定した会社コードで作成される。上記例なら `05`）。**必ず初回ログイン後にパスワードを
変更すること。**

Oracle 連携（4章）を設定済みなら、ログイン後に管理画面の「マスタ連携」から同期を実行し、
拠点・ユーザーを取り込む。使わない場合は管理画面から拠点を手動作成する。

`uploads/` および `uploads/screenshots/` ディレクトリは初回アクセス時にサーバーが
自動作成する（`server.js` / `routes/player.js`）。事前の手動作成は不要。

---

## 7. Android APK 配信

- OTA 配信元は既定で当方の GitHub リポジトリ。お客様も同一バージョンを利用する運用のため、
  通常は `ANDROID_APK_SOURCE_URL` の変更は不要
- `scripts\sync-android-apk.ps1` を Windows タスクスケジューラに登録（15分間隔目安）
  - 登録コマンドはスクリプト冒頭のコメントを参照（パスは実際の配置先に置換すること）
- `scripts\promote-to-prod.ps1`（デスクトップショートカット運用）で dev → prod チャンネルへ昇格
- 異常時は `scripts\rollback-prod.ps1` で直前バージョンへロールバック

---

## 8. Android 端末側の設定

各端末の Setup 画面（初回起動時）で、サーバーを選択し、未割当のクライアント一覧から
タップで選ぶ方式（キーボード入力は原則不要）。

**【重要・お客様環境固有の注意】** 現行の Android アプリ（`SetupScreen.kt`）は
`DEFAULT_SERVER_URL` として**当方の本番サーバー URL がプリセット**されている。
お客様環境では以下のいずれかの対応が必要:

- Setup 画面の URL 欄を**手動でお客様サーバーの URL に上書き入力する**（キーボード入力が
  発生するが、初回設定時の1回のみ）
- または、`DEFAULT_SERVER_URL` をお客様サーバー用に差し替えた専用ビルドを別途用意する
  （Android 側の改修が必要。本書の対象範囲外）

`GET /api/player/unassigned-clients` は認証なしエンドポイントのため、
**URL の設定を誤ったまま起動すると、意図しないサーバーの未割当端末を誤って掴む
可能性がある**（2026-09-06〜 サーバー側は自社の `company_code` にのみ絞り込むよう
修正済みだが、URL 自体を誤指定した場合の防止にはならない）。設定後は必ず
9章のチェックリストで意図したサーバーに接続されていることを確認すること。

サーバー側でのプロキシ設定のハードコードは無い（v1.95 以降はコンテンツ単位の
「プロキシを使用」チェックボックスのみで制御されるため、社内プロキシの有無に
関わらずコード変更なしで動作する）。

---

## 9. 動作確認チェックリスト

- [ ] `.env` 作成後、`node -e "require('dotenv').config(); require('./config')"` がエラーなく完了する
- [ ] `pm2 logs signage-server` に fail-fast エラーが出ていない
- [ ] 管理画面にログインでき、初期パスワードを変更した
- [ ] **ログイン後、拠点一覧が空でないこと**（空の場合、`SIGNAGE_DEFAULT_COMPANY_CODE` と
      `config/sync.json` の `companyCodes` が食い違っている可能性が高い。3章・4章を再確認）
- [ ] コンテンツ・スケジュールが作成でき、Android 端末に配信される
- [ ] Android 端末の Setup 画面で、意図したお客様サーバーに接続されていること
      （`unassigned-clients` に自社の端末のみが表示されること）
- [ ] （Oracle 連携を使う場合）`POST /api/sync/test` で件数が取得できる
- [ ] （Oracle 連携を使う場合）同期を実行し、拠点・ユーザーが想定通り登録される
- [ ] （HENNGE One SSO を使う場合）10章の手順に従い設定し、SSO ログインが成功する

---

## 10. HENNGE One SAML SSO（使う場合。任意）

username/password ログインに加えて SSO を使う場合のみ設定する。未設定でも
サーバーは問題なく動作する（`config/sso.json` が無ければ SSO ルート自体が
マウントされない）。

```powershell
cp config\sso.example.json config\sso.json
```

`config/sso.json` を編集する:

- `idp.entryPoint` / `idp.issuer` — HENNGE One 管理画面で確認したテナントの値に置換
- `idp.certFile` — HENNGE One が発行する X.509 証明書を `config/hennge-idp.cer` として保存し、
  そのパスを指定
- `sp.issuer` / `sp.acsUrl` — **`config/sso.example.json` のサンプル値は当方のサーバー URL
  なので、必ずお客様の公開 FQDN + `BASE_PATH` に書き換えること**
  - `sp.issuer`: `https://<お客様の公開ホスト><BASE_PATH>`
  - `sp.acsUrl`: `https://<お客様の公開ホスト><BASE_PATH>/api/auth/sso/acs`
- `allowedCompanyCodes` — **必須・空にしないこと**。このサーバーが担当する会社コードのみを
  列挙する（例: `["05"]`）。HENNGE 側には同一の社員コードが会社コード違いで複数存在しうるため、
  ここを空にすると他社の同一社員コードのユーザーが誤ってログインできる恐れがある

HENNGE One 側に登録する値（このサーバーの情報）:

| 項目 | 値 |
|---|---|
| ACS URL | `https://<公開ホスト><BASE_PATH>/api/auth/sso/acs` |
| SP Entity ID | `https://<公開ホスト><BASE_PATH>` |
| Name ID | ログインID（会社コード2桁＋社員コード6桁の8桁固定、例: `05099999`） |
| Name ID Format | emailAddress |
| Binding | HTTP-POST |
| 署名アルゴリズム | RSA-SHA256 |

**自動プロビジョニングはしない。** `users` テーブルに該当 `username`（NameID のローカル部）
のレコードが存在し、かつ `company_code` が一致する場合のみログインを許可する。
事前に対象ユーザーを（手動 or Oracle 同期で）作成しておくこと。

設定後、`pm2 restart signage-server --update-env` で反映し、
`pm2 logs` で「HENNGE SSO API: 有効」のログを確認する。

---

## 11. 既存サーバー（当社）からの会社コード `05` 分離手順

当社サーバーは過去に会社コード `05` のマスタ連携も行っていた経緯があり、
`offices` / `users` に `05` のレコードが残存している（端末・コンテンツ・スケジュールは0件）。
お客様専用サーバーへ切り出す際は、以下の順序で作業すること。

1. 本手順書に従い、お客様サーバーを新規構築する
   （`SIGNAGE_DEFAULT_COMPANY_CODE=05`、`config/sync.json` の `companyCodes: ["05"]`）
2. お客様サーバーで `POST /api/sync/test` → 本同期を実行し、
   拠点・ユーザーがお客様サーバー側に再生成されることを確認する
3. お客様サーバーで admin(05) ログイン・拠点表示・端末登録・コンテンツ配信までの
   一連の動作を検証する
4. **上記が全て問題なく完了してから**、当社サーバーの `config/sync.json` の
   `companyCodes` を `["30"]` に絞り込む（以後、当社サーバーでは `05` が再生成されなくなる）
5. 当社サーバーに残る `05` の users / offices レコードの削除要否を判断する
   （削除しなくても実害はない。詳細は `MEMORY.md` の関連エントリを参照）

**注意**: 当社サーバーで将来 HENNGE One SSO を有効化する場合、
`config/sso.json` の `allowedCompanyCodes` は必ず `["30"]` とすること。
`["05"]` を含めると、当社サーバーに残存する `05` の users レコードが
ログイン可能になってしまう（意図しないアクセス許可）。

**お客様サーバー側での MEBIUS Oracle 接続について**: お客様サーバーから当社と
同一の MEBIUS Oracle インスタンス（本書4章のホスト）に到達できるかは環境依存。
到達できない場合、拠点は管理画面から手動で作成する運用になる。
