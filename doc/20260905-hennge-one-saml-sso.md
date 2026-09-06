# HENNGE One SAML SSO ログイン対応

## 背景

既存の signage-server-windows の認証は `routes/auth.js` の username + bcrypt + express-session のみ。
お客様環境（会社コード `05`）では 1,482 名の社員が MEBIUS Oracle 連携で `users` テーブルに投入済みだが、
初期パスワードが username と同一（`routes/sync.js` の同期処理）という状態で実運用に耐えない。

そこで社内標準 IdP である **HENNGE One（Access Control）** の SAML 2.0 SSO でログインできるようにした。
HENNGE からは `05099999@sso.atg.co.jp` 形式の NameID（会社コード2桁＋社員コード6桁＝8桁固定）が連携される。

**鍵となる発見**: `routes/sync.js` で `username = 会社コード(2桁) + 社員コード(6桁)` として生成されている
（実データ例: `05000001`, `05000602`）。つまり NameID のローカル部 `05099999` は**既存の `users.username` と
完全一致する**。したがって DB スキーマ変更は不要で、「ローカル部で `users` を引いて存在すればログイン成功、
なければ拒否」で要件を満たせる。

**HENNGE One 管理画面のユーザー一覧で確定した重要事実**（2026-09-05 スクリーンショットで確認）:

| HENNGE ユーザー名 | ログインID (UPN) | 表示名 |
|---|---|---|
| `05097010` | `05097010@sso.atg.co.jp` | 古田 大 |
| `30097010` | `30097010@sso.atg.co.jp` | 村田 圭助 |
| `88097010` | `88097010@sso.atg.co.jp` | 永田 剛 / ATE 名和店 |

- UPN のローカル部は**8桁固定**（会社コード2桁＋社員コード6桁ゼロ埋め）。ゼロ埋め補正は不要、
  ローカル部をそのまま `users.username` として引けばよい
- **重要**: 同一の社員コード `097010` が会社コード `05`/`30`/`88` で**別人**として存在する。
  したがって突合は必ず `WHERE username = ? AND company_code = ?` の複合条件で行い、かつ
  `allowedCompanyCodes` によるガードを必須とする（このサーバーは `05` 専用）

## 方針

- ライブラリは `@node-saml/node-saml`（v5.1.0）を passport なしで直接使用
  （`getAuthorizeUrlAsync()` / `validatePostResponseAsync()` の2メソッドで完結）
- 既存のパスワードログインは残す（admin 用・SSO 障害時のフォールバック）。
  `routes/auth.js` / `middleware/auth.js` / `middleware/rbac.js` は**無変更**。
  `req.session.user` を作る第2の経路を足すだけ
- 設定は `config/sso.json`（gitignore 対象）に外出しし、**未配置ならルートごとマウントしない**
  （`config/sync.json` + `config.oracle.enabled` の既存パターンを完全踏襲）
- IdP-Initiated SSO は不要（ユーザー確認済み）。SP-Initiated のみ対応

## 新規・変更ファイル

### 新規

| ファイル | 責務 |
|---|---|
| `config/sso.example.json` | 設定テンプレート（`config/sync.example.json` と同じ `_comment` 書式） |
| `lib/saml.js` | node-saml インスタンス生成 + NameID → user 解決ロジック（`resolveUser()`） |
| `routes/sso.js` | SSO エンドポイント群（`/status` `/metadata` `/login` `/acs`） |

### 変更

| ファイル | 変更内容 |
|---|---|
| `config.js` | `loadOracleConfig()` を雛形に `loadSsoConfig()` を追加、`module.exports.sso` を追加 |
| `server.js` | `express.urlencoded` に `limit:'2mb'` 追加（SAMLResponse サイズ対応）、SSO ルーターの条件付きマウント |
| `public/admin/login.html` | 「HENNGE One でログイン」ボタン + `?sso_error=` の日本語エラー表示 |
| `.gitignore` | `config/sso.json`, `config/*.cer`, `config/*.pem` を追加 |
| `package.json` | `@node-saml/node-saml` を dependencies に追加 |
| `CLAUDE.md` / `rules/project.md` / `doc/changelog.md` / `MEMORY.md` | 設定と地雷ポイントを記録 |

## エンドポイント設計

すべて `${BASE_PATH}/api/auth/sso` 配下（`routes/auth.js` とは別ルーターにして既存に触れない）。

| メソッド | パス | 用途 |
|---|---|---|
| GET | `/api/auth/sso/status` | SSO 有効か（login.html のボタン表示制御）。未マウント時は 404 → ボタン非表示 |
| GET | `/api/auth/sso/login` | AuthnRequest 生成 → IdP へ 302 |
| POST | `/api/auth/sso/acs` | Assertion Consumer Service（HTTP-POST binding） |
| GET | `/api/auth/sso/metadata` | SP メタデータ XML（HENNGE へ提出用） |

SLO（シングルログアウト）は Phase 1 では未実装。既存の `POST /api/auth/logout` でローカルセッション破棄のみ。

## `config/sso.json` スキーマ

```json
{
  "_comment": ["HENNGE One（Access Control）SAML 2.0 SSO の設定ファイル。未配置なら SSO ルートはマウントされない"],
  "enabled": true,
  "idp": {
    "entryPoint": "https://ap.ssso.hdems.com/portal/<テナントID>/saml/sso",
    "issuer": "https://ap.ssso.hdems.com/portal/<テナントID>",
    "certFile": "config/hennge-idp.cer"
  },
  "sp": {
    "issuer": "https://service.internal.atg.co.jp/tsinternal/signage-server-windows",
    "acsUrl": "https://service.internal.atg.co.jp/tsinternal/signage-server-windows/api/auth/sso/acs"
  },
  "identifierFormat": "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
  "allowedEmailDomains": ["sso.atg.co.jp"],
  "allowedCompanyCodes": ["05"]
}
```

`config.js` の `loadSsoConfig()` は `loadOracleConfig()` と同じく「ファイルなし → `{enabled:false}`」
「必須項目欠落 → warn して `{enabled:false}`」とする。必須項目は `idp.entryPoint` / `idp.issuer` /
`idp.certFile`（実在すること）/ `sp.issuer` / `sp.acsUrl` / **`allowedCompanyCodes`（1件以上）**。
会社コードのガードは設定漏れで無効化されてはならないため必須項目扱いとした。
`sp.acsUrl` は**設定ファイルの固定値を使い、`req` から動的に導出しない**（IIS ARR 問題、後述）。

## 実装上の地雷（必ず守ること。詳細は `rules/project.md`「HENNGE One SAML SSO」節にも記録済み）

1. **`/sso/login` でセッションに書いてはいけない**
   ACS は IdP からのクロスサイト POST。`sameSite:'lax'` の Cookie は POST では送信されないため、
   `/login` でセッションに何か書いても ACS 側では読めず必ず失敗する。InResponseTo の検証は
   node-saml の**既定インメモリ cacheProvider**（セッション非依存）に完全委任し、リプレイ攻撃対策と
   CSRF 対策を Cookie なしで成立させる設計とした。PM2 再起動でキャッシュは消えるが、
   再起動直後の進行中ログインが1回失敗するだけ（再ログインで復旧）
2. **`cookie.secure: true` にしない**
   IIS ARR が `X-Forwarded-Proto: https` を付ける保証がなく、`true` にすると Cookie が発行されず
   ログイン不能になる
3. **`sp.acsUrl` / `sp.issuer` を `req.protocol` / `req.headers.host` から組み立てない**
   同じく ARR のヘッダに依存するため。`config/sso.json` の固定値のみを使う。node-saml は
   Assertion の `Destination` をこの値と照合するため、1文字でも違うと検証失敗する
4. **`express.urlencoded` の body サイズ上限**
   既定 100kb では SAMLResponse（Base64 で数十〜百数十KB）を受け切れないため、`server.js` で
   `limit:'2mb'` に変更済み
5. **`req.session.user` の形を変えない**
   全 API が `req.session.user.company_code` でテナント絞り込みしている。
   `routes/auth.js` の `sessionUser`（`id`/`company_code`/`username`/`display_name`/`role`/`office_id`）
   と1バイトも違わない形にすること
6. **DB スキーマは変更しない**
   SSO ユーザーの `password_hash` はそのまま（既存パスワードログインも併用するため）
7. **会社コードをまたいだ社員コードの衝突に注意**
   `WHERE username = ?` の単独条件で引くと、他社の同一社員コードユーザーが誤ってログインできて
   しまう。必ず `username` + `company_code` の複合条件で引き、さらに `allowedCompanyCodes` で
   入口を絞る（二重防御）
8. **IdP-Initiated SSO は使わない（要件で不要と確定済み）**
   そのため `validateInResponseTo: ValidateInResponseTo.always` を緩めない
   （この設定が実質的な CSRF / リプレイ攻撃対策になっている）
9. **セッション固定化対策**: ACS 成功時は必ず `req.session.regenerate()` でセッション ID を
   再生成してから `req.session.user` を書く
10. **オープンリダイレクト対策**: RelayState / `?next=` は `${basePath}/` 始まりのみ許可する
    ホワイトリスト検証（`isSafeRelayState()`）を通す
11. **自動プロビジョニングはしない**: `users` に存在しない NameID は `sso_error=not_registered` で
    `login.html` に差し戻すだけで、レコードを新規作成しない

## ログイン画面の変更（`public/admin/login.html`）

- 既存フォームの下に「HENNGE One でログイン」ボタンを追加（デフォルト非表示）
- ボタンは `fetch` ではなく `location.href = BASE_PATH + '/api/auth/sso/login'` による
  トップレベル遷移（fetch では IdP へのリダイレクトを追えないため）
- ページ読み込み時に `GET /api/auth/sso/status` を叩き、200 のときのみボタンを表示
- URL の `?sso_error=` を読んで既存の `#error-message` に日本語メッセージを表示

## HENNGE One 側の設定手順（ユーザー作業分・未着手）

### A. HENNGE 側で取得し、こちらに渡していただくもの

1. HENNGE One 管理画面 → **システム > サービスプロバイダー設定** →
   「サービスプロバイダーを追加」→「手動でサービスを追加」
2. 下記「B. 登録値」を入力して保存
3. 保存後に表示される**メタデータ画面**から以下を控える
   - **SSO URL**（`https://ap.ssso.hdems.com/portal/<テナントID>/...`）→ `config/sso.json` の `idp.entryPoint`
   - **Entity ID / Issuer** → `idp.issuer`
   - **X.509 証明書**（`-----BEGIN CERTIFICATE-----` 〜 `-----END CERTIFICATE-----` 全文）→
     `config/hennge-idp.cer` として保存（gitignore 対象）
   - あるいはメタデータ XML URL（`.../saml/metadata/rsa2048_sha256.xml`）でも可

### B. HENNGE に登録する値

```
サービス名           : サイネージ管理システム（任意）
ACS URL             : https://service.internal.atg.co.jp/tsinternal/signage-server-windows/api/auth/sso/acs
SP Entity ID (Issuer): https://service.internal.atg.co.jp/tsinternal/signage-server-windows
Name ID             : ログインID (UPN)   ← 05097010@sso.atg.co.jp が入る項目
Name ID Format      : emailAddress
Binding             : HTTP-POST
署名アルゴリズム       : RSA-SHA256
ログインURL（任意）   : https://service.internal.atg.co.jp/tsinternal/signage-server-windows/admin/login.html
```

### C. アクセスポリシー（任意）

このサーバーは会社コード `05` 専用のため、対象ユーザーを `05` のポリシーグループに限定して
いただけると `invalid_company` エラーに到達する前に HENNGE 側で弾けて親切（必須ではない。
サーバー側でも `allowedCompanyCodes: ["05"]` で二重に防御している）。

## 動作確認結果（ダミー証明書・一時サーバー PORT=3099 で実施済み。検証後にダミーファイルは削除済み）

- SSO 無効（`config/sso.json` なし）: `/api/auth/sso/status` が 404、既存の username/password
  ログイン・`GET /api/auth/me` の401挙動が従来通り動作することを確認
- SSO 有効（ダミー設定）:
  - `GET /api/auth/sso/status` → `{"enabled":true}` (200)
  - `GET /api/auth/sso/metadata` → 正しい SP メタデータ XML（entityID・NameIDFormat・
    WantAssertionsSigned 等を含む）
  - `GET /api/auth/sso/login` → `302` + `Location` に `SAMLRequest` 付き IdP URL
    （`Set-Cookie` が含まれないことも確認 = 「`/login` でセッションに書かない」設計の実地証明）
  - `POST /api/auth/login`（既存機能、誤資格情報）→ 引き続き401で非回帰

## 残作業（本番稼働には未着手）

HENNGE 側の実 IdP 情報（SSO URL・Entity ID・X.509 証明書、または IdP メタデータ XML）は
ユーザー本人が HENNGE 管理画面から取得予定（上記「A」参照）。取得後、実際の
`config/sso.json` と `config/hennge-idp.cer` を配置するまで SSO は無効のまま
（ルート自体が未マウント）。配置後は下記で結合テストを行う想定:

1. 登録済みユーザー（例 `05000602@sso.atg.co.jp`）→ ログイン成功、`GET /api/auth/me` が
   正しい `company_code`/`role`/`office_id` を返すことを確認
2. 未登録ユーザー → `login.html?sso_error=not_registered`
3. 会社コード外（例 `30000001@...`）→ `sso_error=invalid_company`
4. ACS 前後で `connect.sid` の値が変わること（`session.regenerate` が効いていること）
5. 同じ `SAMLResponse` を2回 POST すると2回目が `invalid_assertion`（リプレイ防止）
6. `RelayState` 偽装 POST → `${BASE_PATH}/admin/` に落ちる（オープンリダイレクト対策）
7. SSO ログイン後に端末管理／コンテンツ管理／スケジュールがテナント越境なく動作すること
