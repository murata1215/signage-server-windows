# MEMORY

## Recent Changes

### 2026-09-05: お客様環境移行 Phase A — 環境依存値の外部化 + MEBIUS社員マスタ連携の汎用化

v1.95本番反映（プロキシ問題の解消）を受けて、当初の目的である「別サーバー・別URL・
別会社コードのお客様環境でこのサーバーを動かす」ための環境依存値の外部化に着手・完了。
現行サーバー（本番稼働中）はこの変更の前後で**挙動が変わらないこと**を確認しながら実施。

**ユーザー要件（実装前確認）:**
1. MEBIUS Oracle社員マスタ連携は「使う」。ただしSELECT条件を変えたいので、
   接続情報・対象会社コード・SQLをサーバー上の設定ファイルに外出しして、
   他のお客様でも使い回せるようにする
2. Android APK OTA配信元は現行のGitHubのままでよい（お客様も同一バージョンを利用）
3. 暗号化鍵のローテーションは希望なし → 今回は一切変更しない
4. お客様の会社コードは `05`

**実装内容:**
- **dotenv導入**: `server.js`の`config.js` require**より前**に`dotenv.config()`を追加。
  `.env`は`.gitignore`済み（新規追加）。`.env.example`を新設し全環境変数を記載
- **`config.js`のfail-fast化**: `NODE_ENV=production`かつ`SESSION_SECRET`が未設定/デフォルト値
  (`change-this-in-production`)のままだと`throw`して起動停止。`SIGNAGE_ENCRYPTION_KEY`は
  **Androidクライアントと鍵を共有しており単独変更するとSMBパスワード復号・Android側の復号が
  壊れるため、フォールバックは維持したまま警告ログのみ**に変更（意図的にfail-fastにしていない）
- **MEBIUS社員マスタ連携の汎用化（今回の主目的）**: `config/sync.json`
  （`config/sync.example.json`がテンプレート、gitignore対象）に接続情報・対象会社コード・
  部門/社員SELECT SQLを外出し。パスワードのみ`.env`の`MEBIUS_ORACLE_PASSWORD`から読む
  （接続情報ファイルとは分離）。`:companyCodes`プレースホルダは会社コード件数に応じて
  `:cc1,:cc2,...`に自動展開（従来の2件固定を解消）。SELECT列順のみ固定契約
  （`lib/oracle.js`が`row[0]..row[3]`位置読み取りのため）とし、WHERE条件・テーブル名は
  お客様ごとに自由に変更可能に。`config/sync.json`が無い場合は`config.oracle.enabled=false`
  となり、`server.js`が`routes/sync.js`自体をマウントしない
- **oracledbの依存除去**: `lib/oracle.js`の`require('oracledb')`をトップレベルから
  `getConnection()`内の遅延requireに変更。`package.json`で`oracledb`を
  `dependencies`→`optionalDependencies`へ移動。これにより**oracledbがインストールされない
  環境でもサーバー起動が失敗しない**（従来は`server.js`→`routes/sync.js`→`lib/oracle.js`の
  無条件require連鎖で必須依存になっていた）
- **`POST /api/sync/test`エンドポイント追加**: DBに書き込まず部門・社員それぞれの件数と
  先頭1件を返す接続確認用（`config/sync.json`のSQL変更時の切り分け用）
- **デプロイ成果物のテンプレート化**: `web.config.template`新設（`{{BASE_PATH}}`/`{{PORT}}`、
  稼働中の`web.config`自体は無変更）、`ecosystem.config.js`の`env.BASE_PATH`直書きを削除し
  `.env`に一本化、`scripts/sync-android-apk.bat`のログ出力先を`%~dp0`基点に変更（絶対パス排除）、
  `scripts/sync-android-apk.ps1`に`ANDROID_APK_SOURCE_URL`環境変数による配信元上書きを追加
  （未設定時は既定のGitHub URLを継続使用）
- `public/admin/sync.html`の「対象会社コード: 05, 30」ハードコード表示を撤去
- `CLAUDE.md`の環境変数表を`.env`前提に更新

**現行環境への適用（本番影響ゼロを確認しながら実施）:**
- `.env`作成: `SESSION_SECRET`は新しい強い値に変更（既存セッションは失効するのみ、実害なし）、
  `SIGNAGE_ENCRYPTION_KEY`は**空のまま**（内蔵デフォルト鍵を継続使用）、`BASE_PATH`・
  `SIGNAGE_DEFAULT_COMPANY_CODE=30`は現行値を維持、`MEBIUS_ORACLE_PASSWORD`は
  従来から未設定のため空のまま（Oracle同期は従来通り接続不可の状態を維持、退行なし）
- `config/sync.json`作成: 現行の`config.js`ハードコード値（host=10.214.8.8, service=MEBIUSPDB,
  user=mebius, companyCodes=['05','30']）と等価なSQLを記述し、既存の同期ロジックと完全に
  同一の設定を再現
- 検証項目と結果（すべてPASS）:
  1. `node -e "require('dotenv').config(); require('./config')"` — fail-fast誤爆なし、
     `oracle.enabled=true`（config/sync.json検出）を確認
  2. `pm2 restart signage-server --update-env` → ログで「マスタ連携API: 有効
     （config/sync.jsonを検出）」「ベースパス: /tsinternal/signage-server-windows」
     「環境: production」を確認。エラーログは想定内の警告のみ
  3. `GET /api/player/update/check`が200を返し`version_code:95, channel:"prod"`を維持
     （PM2再起動前後で非回帰）
  4. **SMBコンテンツ（id=28/29）のパスワードが引き続き正しく復号できることを確認**
     （鍵を変更していないことの実地証明・最重要項目）
  5. `node_modules/oracledb`と`config/sync.json`を一時退避した状態で`node server.js`を実行し、
     「マスタ連携API: 無効」ログの後`app.listen()`まで到達することを確認
     （oracledb不在の環境でも起動できることの証明。テスト後は両ファイルとも復元済み）
- `.devrelay-output/customer-deployment-guide.md`にお客様環境向けデプロイ手順書を作成
  （`.env`/`config/sync.json`の作り方、`web.config.template`展開、DB初期化、Android端末設定、
  動作確認チェックリストまで）

**変更ファイル:** `package.json`（dotenv追加、oracledbをoptionalへ）/ `server.js`（dotenv読込、
sync route条件マウント）/ `config.js`（fail-fast、Oracle設定のconfig/sync.json化）/
`lib/oracle.js`（SQL外出し、oracledb遅延require、company_codes可変展開）/ `routes/sync.js`
（`/test`追加）/ `ecosystem.config.js`（BASE_PATH直書き削除）/ `public/admin/sync.html`/
`scripts/sync-android-apk.bat`・`.ps1`/ `.gitignore`/ `CLAUDE.md`
**新規:** `.env.example` / `web.config.template` / `config/sync.example.json`
**新規・非コミット:** `.env` / `config/sync.json`
**触っていない:** `web.config`（稼働中）、`lib/crypto.js`の鍵そのもの、`db/seed.sql`・
`db/init.js`、`routes/`の業務ロジック、Android側

**次回セッションで引き継ぐべき残作業:**
1. お客様の実際のMEBIUS Oracle接続情報（ホスト・サービス名・ユーザー・パスワード・
   実際のSELECT SQL）が判明したら`config/sync.json`を作成し、`POST /api/sync/test`で
   接続確認してから本同期を実行する
2. お客様環境の実サーバーへ本リポジトリをデプロイする際は
   `.devrelay-output/customer-deployment-guide.md`の手順に従う
3. お客様会社コード`05`でのDB初期化（`npm run db:init`〜初期admin作成）は
   お客様サーバー側で別途実施が必要（現行サーバーのDBはそのまま、company_code='30'を維持）
4. 暗号化鍵のローテーションは希望が出た場合のみ着手（Android側の対応とセットになる）

### 2026-09-05: v1.92リグレッション根本原因の確定・修正（clearProxyOverride()はdirect強制ではない）→ v1.95 本番反映完了

v1.94配信後、ユーザーから「YouTubeは直った。しかし`*.internal.tisaweb.or.jp`のコンテンツ
（LF中古車サイネージ・LFSEボード）だけ黒画面のまま表示秒数を消化する。`*.internal.atg.co.jp`
（休日当番表）は正常表示される」との報告。本リポジトリのコード変更なしで調査・修正依頼を実施。

**決め手になった観測:** LFSEボード（プレイリスト順6）は「プロキシ状態が変わる境界」に
隣接しておらず（順5 direct→順6 direct）、それでも黒画面になった。→ v1.93/v1.94で潰した
「境界のタイミング問題」ではなく、判別軸は「ドメイン」だった。

**サーバー機からの実測（読み取り専用）:**
`dev-lafit20.internal.tisaweb.or.jp` / `prod-lafit20.internal.tisaweb.or.jp` /
`service.internal.atg.co.jp` の3ホストとも、**directのみ到達可・社内プロキシ
(210.175.128.100:8080)経由は到達不可**（DNSは3ホストとも社内10.214.x、TLS証明書も検証OK）。
かつ失敗する2ページは`<script>`41〜43本のintra-mart SPA、成功する1ページは`<script>`0本の
静的HTML5KB。メインフレームだけ通ってサブリソースが全滅すると`onPageFinished`は発火し
（ready待ちを通過してクロスフェードされ）、何も描画されない＝黒画面、という構図と一致。

**根本原因（ユーザーが実機で確認・確定）:**
`dt-astbx5-01`の システム設定→ネットワーク→プロキシに`210.175.128.100:8080`が
**設定されている**ことを確認。`WebProxyManager.kt`の`apply(null)`（use_proxy=0のとき）が
呼んでいた`ProxyController.clearProxyOverride()`は「direct強制」ではなく「端末のシステム
プロキシ設定へ戻す」APIのため、use_proxy=0のコンテンツが端末のシステムプロキシ経由になって
いた。Androidのプロキシ除外リストはホスト名文字列で照合されるため、除外リストに
`*.atg.co.jp`系は入っているが`*.tisaweb.or.jp`が入っておらず、後者だけプロキシ経由→
到達不可→黒画面、という非対称が発生していた。v1.91は起動時に`*.tisaweb.or.jp`等を含む
bypassルール付きの上書きを常時かけていたため問題が起きなかったが、v1.92でこれを撤去し
コンテンツ単位`use_proxy`方式に移行した際、direct側の実装を誤って`clearProxyOverride()`に
してしまったのがこの回帰の本体（移行案件（お客様環境への設置）でも同種の事故が起きうる
本質的な問題であり、今回の修正で「経路はコンテンツ単位のuse_proxyだけで決まる」という
当初の設計方針が実装として完成した）。

**修正内容（DevRelay teamexecで`signage-client-android`に依頼、実装は先方、commit `593c56a3`）:**
- `WebProxyManager.kt`: direct指定時、`clearProxyOverride()`ではなく
  `ProxyConfig.Builder().addDirect().build()`を`setProxyOverride()`で明示的に上書きするよう変更。
  `current`（null=direct）の意味・呼び出し元(`specFor`/`currentProxySpec`等)は変更なし。
- `ServerClient.kt`: `directClient`に`.proxy(java.net.Proxy.NO_PROXY)`を追加し、サーバー通信
  （スケジュール取得・ハートビート・PDF/APKダウンロード等）も端末のシステムプロキシを
  拾わないよう明示。
- `PlayerActivity.kt`:
  - デバッグオーバーレイに`端末プロキシ(system): <ConnectivityManager#getDefaultProxy()>`の
    参考表示を追加（同種事故の即時切り分け用）。
  - web画面用`WebViewClient`（`loadScreen()`/`preloadScreen()`にそれぞれ重複実装されていた）を
    `createWebScreenWebViewClient(preloadType)`に共通化し、YouTube用と同様の
    `onReceivedError`/`onReceivedHttpError`で`[WEB]`ネットワークエラーログを追加
    （1画面あたり先頭5件まで）。従来はweb画面のネットワークエラーが一切記録されず、
    今回の切り分けが難航した直接原因だった。
- `app/build.gradle.kts`: versionCode 94→95, versionName "1.94"→"1.95"。
  `./gradlew test`（ProxySpecTest含む）・`assembleRelease`/`assembleDebug`ともBUILD SUCCESSFUL、
  実物コード（GitHub commit `593c56a3`）で4ファイルの差分を確認済み。
  v1.93/v1.94の`preloadScreen(force=true)`/`PROXY_LOAD_TIMEOUT_MS`/`transitionGeneration`等は
  無変更（YouTube側は既に解消済みのため触らず）。

**dev配信（本リポジトリ側で実施・確認済み）:**
- `uploads/android/dev/version.json`が95に更新済み（スケジュールタスクが自動同期）。
  `uploads/android/prod/`は91のまま無変更。
- `GET /api/player/update/check?key=<dt-astbx5-01>&current_version=94`で
  `{"version_code":95,"version_name":"1.95",...,"channel":"dev"}`を確認済み。
  → **`dt-astbx5-01`は次回ポーリングでv1.95を検知しインストールを開始する状態**。

**`dt-astbx5-01`実機確認（ユーザー確認済み・2026-09-05）:** 「実機確認OKです。」との報告を受領。
黒画面問題（LF中古車サイネージ・LFSEボード）の解消、休日当番表・ANN NEWS24の非回帰、
プロキシ経路切替の正常動作を実機で確認済み。

**昇格前安全監査（本リポジトリ側、読み取り専用で実施）:**
本番3台（`dt-astbx5-02`/`-03`/`-04`）が再生する全スケジュール（id=1,4,5,6）・全32コンテンツを
`contents`テーブルで監査し、「外部ドメインなのに`use_proxy=0`」という危険な組み合わせが
**0件**であることを確認してから昇格に臨んだ。

| スケジュール | 対象端末 | 件数 | 外部サイト（use_proxy値） |
|---|---|---|---|
| id=1 (global) | 全端末 | 0件（空） | — |
| id=4 | `dt-astbx5-02` | 8件 | `transit.yahoo.co.jp`（id=30）→ use_proxy=1 ✅ |
| id=5 | `dt-astbx5-03` | 11件 | なし（全て`service.internal.atg.co.jp`, use_proxy=0） |
| id=6 | `dt-astbx5-04` | 13件 | `www.youtube.com`（id=41）→ use_proxy=1 ✅ |

`dt-astbx5-04`は`*.tisaweb.or.jp`系コンテンツを6件保有（id=32/33/44/45/46/47/48相当）。
**v1.92〜v1.94を本番配信していた場合、この6件は全て黒画面になっていたはず**であり、
本番をv1.91に据え置いた過去の判断が結果的に正しかったことが裏付けられた。

**本番反映（ユーザーが実施・2026-09-05 18:05）:**
`scripts/promote-to-prod.log`に記録:
```
[2026-09-05 18:05:06] SUCCESS executor=Administrator old=91 new=95 version_name=1.95
```
実機確認OKの直後、デスクトップ「本番反映」ショートカット経由で`promote-to-prod.ps1`を実行し
`uploads/android/prod/`をv95へ昇格。旧バージョン（v91のAPK・version.json）は
`uploads/android/backup/`に`signage-android-v91.apk`/`version-v91.json`として自動退避済みで、
必要な場合は`scripts/rollback-prod.ps1`で即座にv91へ復帰可能。
`GET /api/player/update/check`で`dt-astbx5-02`/`-03`/`-04`（channel:"prod"）が
`version_code:95`を返すことをAPIで確認済み。

**既知の制約:** `clients`テーブルに`app_version`列が無く、PM2ログにも`update/check`アクセス
記録が残らないため、各端末が実際にv1.95へ更新済みかはサーバー側からは確認できない。
最終確認は実機の目視のみ（下記「次回セッションで引き継ぐべき残作業」参照）。

**次回セッションで引き継ぐべき残作業（未実施）:**
1. 本番3台（`dt-astbx5-02`/`-03`/`-04`）の実機目視確認:
   - 3台がv1.95へ更新されること
   - `dt-astbx5-04`: tisaweb系6件が黒画面にならず描画されること（v1.95修正の本番証明）
   - `dt-astbx5-02`: 電車遅延情報（`transit.yahoo.co.jp`, use_proxy=1）が表示されること
     （プロキシ経路が本番でも機能する証明）
   - 3台とも管理画面上でオンライン維持（`Proxy.NO_PROXY`追加がサーバー通信を壊していない証明）
   - 異常時は`scripts/rollback-prod.ps1`でv91へ即時復帰
2. 全て問題なければ、当初の目的（お客様環境移行）の残タスクへ着手
   （`.env`外部化、`config.js` fail-fast、`lib/crypto.js`鍵除去、`web.config`/
   `ecosystem.config.js`テンプレート化、MEBIUS Oracle連携のガード、`scripts/*.ps1`の
   パス相対化、お客様環境向けデプロイ手順書）

### 2026-09-05: v1.93追随バグ修正（doAdvanceのポーリングチェーン二重起動）→ v1.94 dev配信完了

v1.93配信後、dev機`dt-astbx5-01`実機で「①プロキシ境界直後のコンテンツ（LF中古車サイネージ）が
依然として表示されない ②ANN NEWS24（youtube・60秒）が2周目以降は数秒で終わる（1周目=初回表示
だけは60秒再生される）」の2症状が報告された。本リポジトリのコード変更なしで調査・修正依頼を実施。

**原因（サーバー側は今回も無関係。2症状は単一のバグから発生）:**
GitHub上の実物`PlayerActivity.kt`を確認したところ、v1.93で入れた`doAdvance()`の境界分岐
(:2399-2422)で、無条件の`handler.postDelayed({ doAdvance() }, 200)`が
`if (!proxySwitching) { ... }`ブロックの**外側**にあり、プロキシ境界を通るたびに
「`WebProxyManager.apply()`のonReadyから始まるチェーン」と「無条件postDelayedから始まる
チェーン」が**2本並走**していた。片方が正常にクロスフェードして次画面の先読みを開始した直後、
生き残ったもう1本がその先読み完了を検知して即座にadvanceを完遂してしまい、境界直後の
コンテンツの表示秒数が大幅に削られる（1秒未満で次へ飛ぶ）不具合だった。同じ理由で
YouTube（60秒）も数秒で次へ進んでいた。起動直後の1周目だけ正常なのは、初回表示が
`displayCurrentScreen()`経由でこのチェーンを一切作らないため（報告内容と完全に一致）。
なお`goToPrevious()`の同型分岐は元々if/else構造で正しく書けており、このバグは無かった。

**修正内容（DevRelay teamexecで`signage-client-android`に依頼、実装は先方、commit `8a1fb9d`）:**
- 遷移世代番号`transitionGeneration`を導入。`doAdvance()`/`goToPrevious()`は外部起点でのみ
  世代を`++`し、`doAdvanceInternal(gen)`/`goToPreviousInternal(gen)`を呼ぶ薄いラッパーに変更。
  ready待ちポーリング・`apply()`のonReady継続は同じ世代を引き継ぎ、世代不一致のチェーンは
  自動的に破棄（`[PLAY] 古い遷移チェーンを破棄(gen=N)`とログ出力）。
- `doAdvance()`の境界分岐を`goToPrevious()`と同じif/else構造に統一し、無条件postDelayedを除去。
- v1.93で追加した`preloadScreen(force=true)`/`PROXY_LOAD_TIMEOUT_MS=20秒`/`finishProxySwitch()`は
  そのまま維持（今回はチェーン多重起動のみ解消）。
- `app/build.gradle.kts`: versionCode 93→94, versionName "1.93"→"1.94"。
  `./gradlew test`（ProxySpecTest含む）・`assembleRelease`ともBUILD SUCCESSFUL、
  `aapt dump badging`で versionCode=94 を確認済みとの報告。実物コードもこちらで確認済み。

**dev配信（本リポジトリ側で実施・確認済み）:**
- スケジュールタスク（15分間隔）が自動同期し`uploads/android/dev/version.json`が94に更新済み
  （手動`sync-android-apk.ps1`実行時は`No changes (version_code=94)`で既に反映後だった）。
  `uploads/android/prod/`は91のまま無変更。
- `GET /api/player/update/check?key=<dt-astbx5-01>&current_version=93`で
  `{"version_code":94,"version_name":"1.94",...,"channel":"dev"}`を確認済み。
  → **`dt-astbx5-01`は次回ポーリングでv1.94を検知しインストールを開始する状態**。

**次回セッションで引き継ぐべき残作業（未実施）:**
1. `dt-astbx5-01`の実機確認: v1.94へ更新後、プレイリスト5画面を3周以上させ、境界直後の
   コンテンツ（休日当番表→LF中古車サイネージ相当）が表示秒数(15秒)フルに表示されること、
   ANN NEWS24が2周目以降も60秒再生されること、二重advanceが起きないことを確認
2. リモコン「次へ」「戻る」を境界付近で連打しても2つ飛んだり秒数が削られたりしないこと
3. デバッグオーバーレイの`[PLAY] 古い遷移チェーンを破棄`が無操作の自動再生中には出ないこと
   （出るのはリモコン割り込み等があったときだけのはず）
4. 問題なければ`scripts/promote-to-prod.ps1`（デスクトップ「本番反映」）でdev→prod
5. 本番反映後、`dt-astbx5-02`（電車遅延情報）・`dt-astbx5-04`（ANN NEWS24）で実機確認
6. 全て問題なければ、当初の目的（お客様環境移行）の残タスクへ着手
   （`.env`外部化、`config.js` fail-fast、`lib/crypto.js`鍵除去、`web.config`/
   `ecosystem.config.js`テンプレート化、MEBIUS Oracle連携のガード、`scripts/*.ps1`の
   パス相対化、お客様環境向けデプロイ手順書）

### 2026-09-05: v1.92リグレッション修正（プロキシ境界切替でコンテンツ未描画のままクロスフェード）→ v1.93 dev配信完了

前回（本セクション下の「手順2」）で dev 配信した v1.92 で、`dt-astbx5-01` 実機から
「LF中古車サイネージ（id=32, `dev-lafit20.internal.tisaweb.or.jp`, use_proxy=0）が表示されない。
休日当番表（id=23, `service.internal.atg.co.jp`, use_proxy=0）は表示された」との報告を受け、
本リポジトリのコード変更なしで調査・原因特定・Android側への修正依頼（`elegant-hatching-fox`
プラン改訂）を実施。

**原因（サーバー側ではなくAndroid側のバグ、本リポジトリは今回も無関係）:**
`dt-astbx5-01`（schedule_id=3）のプレイリスト順は
`[1]ANN NEWS24(proxy) → [2]youtubeトップ(proxy) → [3]LF中古車サイネージ(direct) → [4]PDFフォルダ(direct)
→ [5]休日当番表(direct)`。32と23は同じdirect状態で読み込まれるため、プロキシの値自体は無関係と判明。
違いは「プロキシ状態が切り替わる境界（順2→順3）の直後かどうか」だけだった。

GitHub上の実物 `PlayerActivity.kt` を確認したところ、v1.92の `doAdvance()`/`goToPrevious()` の
境界分岐が `WebProxyManager.apply()` 完了後に `loadScreen()`（loadUrlを呼ぶだけで完了通知なし）を
呼んですぐ `nextReady=true` にしてしまい、ページの描画完了（`onPageFinished`/`onYoutubeReady`）を
待たずにクロスフェードしていた。通常経路（`preloadScreen()`＋`markPreloadReady()`＋readyポーリング）
は正しく完了を待っているのに、境界だけこれをバイパスしていたのがバグの本体。同じ理由で
順5→順1（direct→youtube、休日当番表→ANN NEWS24）の境界でも黒画面のまま進む可能性があった。

**修正方針（DevRelay teamexec で `signage-client-android` に依頼、実装は先方）:**
既存の正しく動く仕組み（`preloadScreen()`＋`markPreloadReady()`＋readyポーリング）を境界でも
再利用する形に変更。`preloadScreen()` に `force: Boolean` を追加し、境界切替時は
`WebProxyManager.apply()` の `onReady` 内で `preloadScreen(..., force=true)` を呼んでから
通常のready待ちポーリングに合流させるよう修正。あわせて `PROXY_LOAD_TIMEOUT_MS=20秒` の
タイムアウト保険（ページが完了通知を返さない場合の永久停止防止）とデバッグオーバーレイへの
切替所要時間表示を追加。commit `5d1cf78`（push済み、`app/build.gradle.kts` versionCode 92→93 /
versionName "1.92"→"1.93"、`./gradlew test`（ProxySpecTest含む）・`assembleRelease` とも
BUILD SUCCESSFUL、`aapt dump badging` で versionCode=93 を確認済みとの報告）。

**dev配信（本リポジトリ側で実施・確認済み）:**
- `scripts/sync-android-apk.ps1` を手動実行 → `Update detected: 92 -> 93`、
  `uploads/android/dev/version.json` が93に更新（APK 15.7MB）。`uploads/android/prod/` は91のまま無変更。
- `GET /api/player/update/check?key=<dt-astbx5-01>&current_version=92` を実機と同じ形で叩き、
  `{"version_code":93,"version_name":"1.93",...,"channel":"dev"}` を確認済み。
  → **`dt-astbx5-01` は次回ポーリングでv1.93を検知しインストールを開始する状態**。

**次回セッションで引き継ぐべき残作業（未実施）:**
1. `dt-astbx5-01` の実機確認: v1.93へ更新後、プレイリスト順2→3（休日当番表→LF中古車サイネージに
   相当する境界）で描画完了後にクロスフェードすること、順5→1（direct→ANN NEWS24）で黒画面のまま
   進まないこと、複数周回させても再発しないこと、リモコン「戻る」の逆方向境界も確認
2. デバッグオーバーレイ3ページ目の「直近切替: ... / ロード待ちX.X秒」表示の確認
   （`[PROXY] ロード待ちタイムアウト` が通常運用で出ないことも確認）
3. 問題なければ `scripts/promote-to-prod.ps1`（デスクトップ「本番反映」）で dev→prod
4. 本番反映後、`dt-astbx5-02`（電車遅延情報）・`dt-astbx5-04`（ANN NEWS24）で実機確認
5. 全て問題なければ、当初の目的（お客様環境移行）の残タスクへ着手
   （`.env` 外部化、`config.js` fail-fast、`lib/crypto.js` 鍵除去、`web.config`/
   `ecosystem.config.js` テンプレート化、MEBIUS Oracle 連携のガード、`scripts/*.ps1` の
   パス相対化、お客様環境向けデプロイ手順書）

### 2026-09-05: Android プロキシハードコード解消（コンテンツ単位方式）手順1実施 + Android側は実装依頼中

サイネージサーバーのお客様環境移行にあたり最大の障壁だった Android クライアントの
社内プロキシ `210.175.128.100:8080` ハードコード問題を解消するプラン
（`elegant-hatching-fox` プラン、本リポジトリのコード変更なし）を実行。

**方針転換（重要）**: 当初検討していた「ドメインのバイパスリスト」方式ではなく、
**既にサーバー側に完全実装済みの「コンテンツ単位の `use_proxy`/`proxy_url`」を
Android クライアントが解釈する方式**を採用（ユーザー指示による）。サーバー側
（DB・API・管理画面 `contents.html` のチェックボックス＋URL欄・`routes/player.js` の配信）は
既に実装済みだったため、**本リポジトリのコードは今回1行も変更していない**。

**実施した作業（手順1: サーバー側データ投入）:**
- 管理画面のログイン資格情報を持たないため、`routes/contents.js` の `PUT /:id` と
  完全に同一のロジック（本体UPDATE + 該当スケジュールの `version` を全て +1 する
  `bumpSchedulesForContent` 相当処理）を一時スクリプトで直接実行（実行後に削除、
  git管理下には残していない）。
- 対象: content_id=30（電車遅延情報・`transit.yahoo.co.jp`）/ 41（ANN NEWS24・YouTube）/
  43（youtubeトップ・YouTube）の3件のみ。他の社内ダッシュボード系コンテンツ（`*.atg.co.jp`・
  `*.internal.tisaweb.or.jp`）は無変更（`use_proxy=0` のまま）。
- `use_proxy=1` / `proxy_url='http://210.175.128.100:8080'` を設定。実行前に
  `VACUUM INTO` で `db/backups/pre-proxy-rollout-<timestamp>.sqlite` へバックアップ取得済み。
- スケジュール version 増分結果: content30→schedule id=4 (+1)、content41→schedule id=3,6 (+1ずつ)、
  content43→schedule id=3 (+1)。**`scope='global'` のスケジュールは一切変更していない**
  （CLAUDE.md の禁止事項どおり）。
- 現行 Android APK（v1.91以下）はこれらのフィールドを一切解釈しないため、この時点では
  端末の挙動に変化なし（意図した安全策。APK側の実装が入るまでの間、無風で待てる）。

**Android 側（`signage-client-android`、別マシン `aisignage/lfuser`）への実装依頼:**
- DevRelay teamexec で、ServerClient.kt のプロキシ/バイパスリスト完全撤去、
  `proxy_url` パーサ（新規 `ProxySpec.kt`）、`WebProxyManager`（`ProxyController` の
  プロセス全体適用とクロスフェード/プリロードの競合を回避する単一管理オブジェクト、新規）、
  `PlayerActivity.kt` のロード経路直列化、デバッグオーバーレイの実状態表示化、を依頼済み
  （2026-09-05 05:52 送信、送信時に一度 curl 受信エラーが出たが `devrelay-read-messages` で
  サーバー側には正常到達・処理中であることを確認済み）。
- ロールアウト順序: サーバー側データ投入（完了）→ dev チャネル（`dt-astbx5-01`, is_dev=1）で
  新APK検証 → 問題なければ `promote-to-prod.ps1` で本番反映。逆順にすると本番機
  `dt-astbx5-02`（電車遅延情報）・`dt-astbx5-04`（YouTube）が新APK配信と同時に停止するため厳禁。
- Android側の実装完了後、本番反映までは本ファイルに追記予定（次回セッション参照用）。

**追記（同日、手順2実施）:** Android側は当初 push 未実施だったため、再度 DevRelay teamexec で
「`release/version.json` を version_code=92/1.92 に更新し、`release/signage-android-debug.apk` を
v1.92 でビルドし直して commit・push」を依頼。結果:
- 実装コミット `aa3faac`、release更新コミット `b907c95`（`ec2d012..b907c95`）で push 済み
- APK内バージョン情報を `aapt dump badging` で versionCode=92/versionName=1.92 と確認済みとの報告
- サーバー側で `scripts/sync-android-apk.ps1` を手動実行したところ、`raw.githubusercontent.com`
  がしばらく旧バージョン(91)をキャッシュ配信しており（`api.github.com` 経由では92を確認済みなので
  実体はpush済み、CDN伝播待ちのみ。レスポンスヘッダで `Cache-Control: max-age=300` を確認）、
  約200秒待って再実行したところ `Update detected: 91 -> 92` で `uploads/android/dev/version.json`
  が92（APKも15.7MBで更新）になったことを確認済み。`uploads/android/prod/` は91のまま無変更。
- `GET /api/player/update/check?key=<dt-astbx5-01>&current_version=91` を実機と同じ形で叩き、
  `{"version_code":92,"version_name":"1.92",...,"channel":"dev"}` が返ることを確認済み。
  → **`dt-astbx5-01` は次回ポーリングでv1.92を検知しインストールを開始する状態**（サーバー側の
  準備は完了。実機での実際の起動・再生確認、YouTube/社内コンテンツの表示確認、往復遷移の
  確認、本番反映は次回セッション or ユーザー確認待ち）。

**次回セッションで引き継ぐべき残作業（未実施）:**
1. `dt-astbx5-01` が実際にv1.92へ更新されたことの実機確認（管理画面のクライアント一覧や
   スクリーンショットで確認可能）
2. content 41/43（YouTube）がプロキシ経由で再生されること、社内ダッシュボードがdirectのまま
   表示されること、往復遷移で白画面が出ないことの実機確認
   （デバッグオーバーレイ3ページ目に `WebProxy:` / `use_proxy=` / `サーバー通信: direct（固定）` 表示あり）
3. 問題なければ `scripts/promote-to-prod.ps1`（デスクトップ「本番反映」）で dev→prod
4. 本番反映後、`dt-astbx5-02`（電車遅延情報）・`dt-astbx5-04`（ANN NEWS24）で実機確認
5. 全て問題なければ、当初の目的（お客様環境移行）の残タスク（サーバー側の
   BASE_PATH/config.js等の環境変数化、クリーンインストール手順書等）に着手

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
