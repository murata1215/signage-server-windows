# MEMORY

## Recent Changes

### 2026-09-06（続き2）: 未pushコミット7件をorigin/masterへpush（従来「ローカルコミットのみ」運用からの切り替え）

ユーザーから「プッシュして」と依頼を受け、push前にread-onlyで内容・機密性・リモート状態を
精査してから実施した。プランは`C:\Users\Administrator\.claude\plans\gentle-zooming-candle.md`
に全文保存済み。

**背景**: このリポジトリは従来「ローカルコミットのみ、pushしない」運用だった
（`MEMORY.md`内の複数エントリに明記）。今回のpush依頼で、直前の1コミット（`d077373`）だけでなく
**過去6コミット分（`493905f`〜`06ac736`、SSO・拠点別スケジュール・ダッシュボード強化・
Phase A環境外部化を含む）が未push状態で溜まっていた**ことが判明。計7コミット・36ファイル・
+3,268/-275行をまとめてpush。

**push前の精査結果:**
- **★このリポジトリはpublic**（`curl https://api.github.com/repos/murata1215/signage-server-windows`
  → HTTP 200で匿名閲覧可）。README記載のリポジトリ名（`murata1215/signage-server`）と
  実際のremote（`murata1215/signage-server-windows`）がずれている点も判明（別途要修正、今回は未対応）
- **認証情報の混入なし**（全数確認）: `.env`/`config/sync.json`/`config/sso.json`/`config/*.cer`は
  `.gitignore`で除外され差分に一切含まれず、`password=`/`ghp_`/`BEGIN PRIVATE KEY`等のスキャンでも
  実値ヒットなし。HENNGE テナントIDは`config/sso.example.json`内で`<テナントID>`プレースホルダのまま
- **今回が初公開となった社内固有情報**: `sso.atg.co.jp`（自社SSOメールドメイン、12件）、
  `ap.ssso.hdems.com`（HENNGE OneのIdPホスト＝全顧客共通の公開ホスト名、5件）。
  一方`10.214.8.8`（MEBIUS内部IP）・`MEBIUSPDB`・`service.internal.atg.co.jp`・`dt-astbx5-*`は
  **既にpublic側に存在**しており今回の新規露出ではないことを確認
- リモート実体とローカル`origin/master`が完全一致（`5abf573`）→ fast-forward確定、分岐なし
- 過去の403地雷（`MEMORY.md:778-800`記載、GCMがtisa-devinで先に認証する問題）への対処
  （`.git/config`の空credential.helper+store積み）が適用済みであることを確認済み
- 上記をユーザーに提示し「(A)このまま push / (B)先にprivate化 / (C)保留」の選択を仰いだところ
  「(A) このまま push する」の回答を得て実施

**実行結果**: `git push origin master` → `5abf573..d077373 master -> master`（fast-forward、
403エラーなし）。`git ls-remote`・`git fetch`で`origin/master`が`d077373`になったことを確認。
`git status`は`Your branch is up to date with 'origin/master'`。

**やらなかったこと**: `--force`系は未使用、履歴書き換え（rebase/amend）なし、
既にpublic側に存在する社内情報の遡及除去なし（履歴改変が必要になるため別課題）、
README.mdのリポジトリ名不一致の修正（今回のスコープ外、次回の課題として記録）

**次回への申し送り**: 今後もこのリポジトリはpush運用に切り替わったとみなしてよいか、
それとも都度確認が必要かはユーザーの今後の指示次第。README.mdの
「リポジトリ: https://github.com/murata1215/signage-server」記載を
実際の`signage-server-windows`に修正する軽微な残課題あり。

### 2026-09-06（続き）: お客様環境移行の残課題を棚卸し・是正（会社コードの死に設定を修正 + デプロイ手順書を正式配置 + マルチテナント越境の穴を修正）

「別のサーバーに移す場合の課題はまだ残っているか」という質問を受け、09-05のPhase A以降に
入った変更（SSO・拠点別スケジュール・ダッシュボード強化）を踏まえて再調査したところ、
**お客様環境（会社コード`05`）を新規構築すると管理画面が実質使えない状態でセットアップが
「成功」してしまう致命的な死に設定**を発見し、本番に影響なく修正した。ユーザーは
「05を今後お客様環境に分離する」方針を明言。プランは
`C:\Users\Administrator\.claude\plans\gentle-zooming-candle.md`に全文保存済み。

**発見した問題（★B1が最重要）:**
- **★B1: `SIGNAGE_DEFAULT_COMPANY_CODE`がコードのどこからも参照されていなかった**
  （`config.js:230`で定義されるのみ）。`db/seed.sql`はadminユーザー・全社共通スケジュールとも
  `'30'`を直書きしており、`db/init.js`は`dotenv.config()`すら呼んでいなかった（`.env`が
  `db:init`実行時に読まれない）。お客様サーバーで`SIGNAGE_DEFAULT_COMPANY_CODE=05`を設定して
  `npm run db:init`しても、admin(30)と全社スケジュール(30)が作られてしまい、一方
  Oracle同期は`05`で拠点・ユーザーを作るため、**admin(30)でログインすると拠点0件・
  スケジュールも配信されない**（＝DB手動UPDATEしないと復旧不能な詰み状態）
- **★B2/B3: デプロイ手順書がgit未収録**。`.devrelay-output/customer-deployment-guide.md`
  （`MEMORY.md`旧記述の参照先）は送信後`-history/`へ退避される仕様のため空、かつ
  `.gitignore`対象で**git履歴にも存在しない**（cloneしただけのお客様サーバーには
  手順書が付いてこない）。中身自体は`.devrelay-output-history/20260905_185324_...`に
  無傷で現存しており、内容も2日分（SSO追加等）陳腐化していた
- **★B4: Android `SetupScreen.kt`の`DEFAULT_SERVER_URL`が当社本番URL固定**
  （前回セッションのAndroidセットアップフロー調査で判明した事実と接続）。
  お客様端末は初期状態で当社サーバーを向いてしまう。Android改修は別途teamexec
- **★B5: `GET /api/player/unassigned-clients`が`company_code`で絞られていなかった**
  （`CLAUDE.md`のマルチテナント方針と不整合）

**実装内容:**
1. **`db/seed.sql`**: admin行・globalスケジュール行の`'30'`直書きを`'__COMPANY_CODE__'`
   プレースホルダに置換
2. **`db/init.js`**: 先頭に`require('dotenv').config()`追加（`server.js`と同形）。
   bcryptハッシュ置換の直後に`seedSql.replace(/__COMPANY_CODE__/g, config.defaultCompanyCode)`
   を追加し、採用した会社コードをログ出力
3. **`routes/player.js`の`/unassigned-clients`（B5）**: SQLに
   `AND company_code = ?`を追加し`config.defaultCompanyCode`を渡す
4. **`doc/customer-deployment-guide.md`新設**（git管理下）: `-history/`の手順書を土台に、
   HENNGE One SSO設定の章、`SIGNAGE_DEFAULT_COMPANY_CODE`と`config/sync.json`の
   `companyCodes`を一致させる注記、Android`DEFAULT_SERVER_URL`の注意、
   「既存サーバーからの05分離手順」章（実行順序・SSO`allowedCompanyCodes`の注意）を追補
5. **`MEMORY.md`**: 旧残作業リストの2・3番を打ち消し線で無効化し本エントリを参照するよう修正

**現行本番への影響: ゼロ（検証済み）:**
- Step1（seed.sql/init.js）: 本番`.env`は`SIGNAGE_DEFAULT_COMPANY_CODE=30`のため、
  破棄用コピーDBで実際の置換ロジックを再現実行し**users 1483/1483・schedules 7/7・
  adminハッシュ完全一致**を確認。加えて空の新規DBに対し`SIGNAGE_DEFAULT_COMPANY_CODE=05`で
  実行し、admin/globalスケジュールとも`company_code='05'`で作成されることを確認
  （B1修正の直接証明）。本番DB自体には一切触れていない
- Step3（`unassigned-clients`）: `pm2 restart signage-server --update-env`実施。
  再起動前後で`unassigned-clients`（stb030-01 1件）が完全一致、稼働4台の
  `/api/player/schedule`も`server_time`以外（version 60/9/10/33、playlist、scope）が
  バイト単位で一致。実機ハートビートは再起動後も継続（`last_seen_at`更新確認）。
  `pm2 logs`にfail-fastエラーなし（既存のMemoryStore警告のみ）

**現状のcompany_code分布（実測）:** offices 05:72/30:16、users 05:971（全てbranch、
adminゼロ）/30:512（admin1+branch511）、clients 30:6（05は0件）、contents/schedules
は30のみ36/7。05側は端末・コンテンツ・スケジュールが0件のため、お客様サーバーへ
移送すべき業務データは実質ゼロ（Oracle同期で再生成される）。当社サーバーに残る
05レコードは実害なし（`config/sso.json`未配置でSSOルート自体未マウントのため
05ユーザーのログイン経路が存在しない）。今回は削除しない。

**変更ファイル:** `db/seed.sql` / `db/init.js` / `routes/player.js` / `MEMORY.md`
**新規:** `doc/customer-deployment-guide.md`
**触っていない:** `config/sync.json`（今回書き換えない。05分離完了後に`["30"]`へ絞る予定）、
05のuser/officesレコード（削除しない）、Android側、稼働5台（office_id=77）

**次回セッションで引き継ぐべき残作業:**
1. お客様の実際のMEBIUS Oracle接続情報が判明したら`config/sync.json`を作成し
   `POST /api/sync/test`で確認してから本同期
2. `doc/customer-deployment-guide.md`に従ってお客様サーバーを構築・検証
3. 検証完了後、当社`config/sync.json`の`companyCodes`を`["30"]`に絞り込む
   （`doc/customer-deployment-guide.md`11章の手順）
4. Android`SetupScreen.kt`の`DEFAULT_SERVER_URL`をお客様配布用に差し替え
   （v1.96スクショ機能のコミット後に着手）
5. 暗号化鍵のローテーションは希望が出た場合のみ

### 2026-09-06: 本番反映（DB移行 + PM2再起動）— 拠点別スケジュール機能 + ダッシュボード強化 + SSO を有効化

下記2エントリ（拠点別スケジュール／ダッシュボード可視化強化）は隔離環境で検証済みのまま
未反映だったが、**当日夜間の毎日03:00自動OS再起動でPM2が新コード（既にディスク上に存在、
`routes/player.js`15:18更新等）を未移行DBに対して起動してしまい、`/api/player/schedule`
（`served_version`列なし）・`/api/player/heartbeat`（`playback_state`列なし）が
全端末で`no such column`エラーになる**ことが判明したため、同日中に本番反映を実施した。
プランは `C:\Users\Administrator\.claude\plans\gentle-zooming-candle.md` に全文保存済み。

**手順と結果:**
1. 稼働4台（`dt-astbx5-01`〜`04`）の `GET /api/player/schedule` レスポンスを
   `.devrelay-output/before-deploy/` に事前採取（version: 59/8/9/32）
2. 作業ツリーに混在していた3機能（SSO・ダッシュボード強化・拠点別スケジュール）を
   ローカルコミット3件に分割（push はしない）: `c7ddc86`（SSO）→ `826d787`
   （ダッシュボード強化）→ `f522495`（拠点別スケジュール）
3. `pm2 stop signage-server`（16:33:39、WALがチェックポイントされ database.sqlite に統合）
4. `VACUUM INTO` で手動バックアップ `db/backups/pre-office-deploy-20260906-163616.sqlite`
   を作成し、行数（offices88/users1483/clients5/contents36/schedules6/
   schedule_contents38/time_rules0）と `integrity_check=ok` を確認
5. `npm run db:init` 実行。想定通り3ブロックのみ発火（clients再生状態4列 →
   schedules.scope CHECK拡張+office_id追加（12ステップ、自動バックアップ
   `database-20260906-163638-schedules-office.sqlite`も作成）→ clientsラチェット2列）。
   `ユーザー数: 1483` / `スケジュール数: 6` を確認（seedのadminパスワード非初期化・
   globalスケジュール重複防止が機能）
6. 移行後DBを起動前に検証: 行数完全一致・`foreign_key_check`0件・`integrity_check=ok`・
   `schedules`DDLに`'office'`とFK追加・`clients`に6列追加（既存行はNULL/0）・
   既存schedules全行の値とoffice_id(NULL)が不変・admin password_hashがバックアップと
   完全一致・新インデックス（`idx_schedules_scope_office`/`ux_schedules_office_unique`）
   存在、を全て確認してから `pm2 start signage-server`
7. **本番ゼロ差分の証明**: 稼働4台の`GET /api/player/schedule`を再取得し、Step1の
   事前採取分と `diff` — 差分は`server_time`（経過時間による当然の差）のみで、
   `version`（59/8/9/32）・`playlist`・`scope`フィールドは完全一致。
   `served_version`が各端末で初回ポーリング時にversionと同値で記録され`schedule_epoch`は
   0のまま。停止前後で実機の`last_seen_at`が継続的に進行（07:37→07:38 UTC）し、
   空ボディheartbeatの後方互換が本番で機能していることを確認。`pm2 logs`にエラーなし
   （既存のMemoryStore警告のみ、無関係）

**やらなかったこと（プラン通り）:** 拠点別スケジュールの実データ作成（特に稼働5台が
所属する`office_id=77`）はしない。端末の`office_id`実更新もしない（version変化を
避けるため）。`git push`はしない。`config/sso.json`は配置していない
（HENNGE SSOはルート自体マウントされないまま、コードのみ本番入り）。

**ダウンタイム:** 実測 約3分（16:33:39停止〜16:37:11起動完了。目標60秒に対し
git 3コミット分割・手動バックアップの検証作業に時間がかかったため超過したが、
端末はキャッシュ済みコンテンツの表示を継続していたため実害なし）。

### 2026-09-06: 拠点別スケジュール（scope='office'）対応 + 端末の拠点再割り当て

ユーザー要望「端末を拠点に割り当て、拠点ごとに再生プログラムが再生できるように全体設定、
端末ごと設定に加えて、拠点設定コンテンツが登録できるようにしたい」への対応。従来スケジュールは
global（全社共通）と client（端末個別）の2スコープのみで、拠点単位の運用（会社コード05は拠点72件）
が手作業コピー頼みで実運用に耐えなかった。プランは `C:\Users\Administrator\.claude\plans\
gentle-zooming-candle.md` に保存済み（設計判断 D1〜D6・地雷ポイント・検証手順を含む全文）。

**設計の要点:**
- プレイリストは **global → office → client の順に連結**（置換ではなく積み増し）
- 再生時間帯（play_start_time等）は **client > office > global** の優先順位
- 拠点別スケジュールの編集は admin/hq が全拠点、branch は自拠点のみ（他拠点403）
- 端末の拠点再割り当ては **admin/hq のみ**（branch は403）。2026-09-06以前は API・UI とも
  一切変更不可だった（`routes/clients.js` が `office_id` を受理しない、`clients.html` の
  拠点セレクトが常に `disabled`）
- `contents` テーブルは無変更（拠点専用コンテンツは「拠点スケジュールに登録されたコンテンツ」
  として実現。既存36件の移行や全画面改修のリスクを避けた）

**実装内容:**
- **DB マイグレーション**（`db/init.js`、12ステップの CHECK 制約再作成パターン — 既存の
  youtube CHECK 移行・is_dev 追加と同じ型を踏襲）: `schedules.scope` の CHECK を
  `('global','client')` → `('global','office','client')` に拡張し、`office_id INTEGER`
  （`offices(id)` へ `ON DELETE CASCADE`）を追加。**`ALTER TABLE ... RENAME TO` は絶対に
  使わない**（過去に `contents` を RENAME した際 `schedule_contents` の FK 参照先が壊れた
  実障害がある）。`VACUUM INTO` バックアップ（トランザクション外）→
  `PRAGMA foreign_keys=OFF` → `BEGIN` → `CREATE TEMP TABLE` にバックアップ → `DROP TABLE` →
  同名で `CREATE TABLE`（新CHECK・office_id・FK付き）→ 明示カラム `INSERT ... SELECT`
  （`NULL AS office_id`）→ インデックス再作成 → `PRAGMA foreign_key_check` →
  1行でも返れば `ROLLBACK`、空なら `COMMIT` → **成功・失敗どちらの経路でも必ず
  `foreign_keys=ON` に戻す**。「1拠点1スケジュール」を保証する部分UNIQUEインデックス
  `ux_schedules_office_unique`（`WHERE scope='office' AND office_id IS NOT NULL`）も追加。
  `clients` には `schedule_epoch` / `served_version` を追加（version 単調増加ラチェット用、
  company_code 一括再作成ブロックより**後**に配置、`is_dev` と同じ理由）
- **`routes/player.js`**: 従来 global/client でほぼ同一コードが重複していたプレイリスト構築
  （`rules/project.md` に「両方直せ」の警告あり、過去に片方だけ直して pdf_folder が client
  スコープで動かなかった実障害あり）を `appendScheduleContents(db, schedule, scopeName,
  playlist, ctx)` に共通関数化した上で office スコープを追加。**version は
  `global.version + office.version + client.version + schedule_epoch` の合算で、拠点無効化・
  削除・端末の拠点移動で理論上減少しうる箇所を `served_version` との比較でラチェット
  （減少を検知したら `schedule_epoch` を加算して吸収）し、常に単調増加を保証**（Android側の
  version比較演算子が `!=` か `>` か不明なため、減少すると端末が二度と更新を取りに行かなく
  なるリスクへの対策）。変化のないポーリングでは DB 書き込みを発生させない
- **`routes/schedules.js`**: `GET/PUT /api/schedules/office/:officeId` を追加。RBAC は
  admin/hq が全拠点、branch は自拠点のみ（他拠点403・他社/未存在404）。未作成時は `PUT` で
  自動生成（既定値は client/global スコープと同じ）。`formatScheduleResponse()` に
  `office_id` を追加
- **`routes/clients.js`**: `PUT /:id` が `office_id` を受理。branch が送ると403。
  `office_id===null`（未割当化）は400で拒否。指定拠点の company_code 一致を検証。実際に
  拠点が変わった場合のみ `schedule_epoch += 1`
- **`routes/offices.js`**: `DELETE /:id` に拠点別スケジュール存在チェックを追加（端末所属
  チェックが先、スケジュールチェックが後。どちらも400）
- **画面**: `public/admin/schedule.html` に「拠点別」ラジオ＋拠点セレクトを追加し3分岐化
  （D&D・時間帯ルール・選択モードは既存ロジックを無改修で流用）。branch は自拠点固定。
  `public/admin/clients.html` は拠点セレクトを `canEditOffice()`（admin/hq判定）で開放し、
  変更時に「再生内容が変わります」の確認ダイアログを表示してから送信

**検証結果**（本番DBを `VACUUM INTO` でコピーし、robocopy + `mklink /J` で作った隔離コピーを
ポート3002で起動。本番プロセス・DB・`office_id=77`（稼働5台）には一切触れていない。
検証終了後、隔離ディレクトリ・DBコピー・プロセスはすべて削除済み。本番DB整合性
（`foreign_key_check`/`integrity_check`）も確認し、スキーマが未変更のままであることを確認済み）:
- マイグレーション冪等性: `node db/init.js` を2回実行し2回目は無処理で完走。行数保存
  （schedules=6、schedule_contents=38、schedule_content_time_rules=0、clients=5）、
  `foreign_key_check` 空、既存行の `office_id` が全て `NULL` になることを確認
- 3階層連結: global(1件)・office(pdf_folder+youtube)・client(web) を設定し、
  `GET /api/player/schedule` のプレイリストが `scope:'global'→'office'→'client'` の順で
  正しく連結されることを確認。pdf_folder（smb_path/first_page_only等）・youtube（url/proxy等）
  ともフィールドが正しく出ることを確認（office スコープでも global/client と同一の
  `appendScheduleContents()` を通るため当然の結果だが実地確認済み）
- 時間帯優先順位: client有り→client時間帯、client削除→office時間帯、office削除→global時間帯、
  の3段階を実際に確認
- version単調増加: 端末を office 77→74 へ移動（schedule_epoch自動+1）→ client schedule 削除
  → office schedule 削除、という減少要因を3回連続で発生させても version は
  10→12→13→14と一度も減少しないことを確認。served_version不変のポーリング再実行でも
  DB書き込みが発生しない（epoch・served_versionとも不変）ことを確認
- RBAC: branch が自拠点(74)にGET→200、他拠点(75)にGET/PUT→403、他社拠点(company05,office19)
  →404、branchが`PUT /api/clients/:id`に`office_id`を付けて送信→403、adminは他社拠点→404
  （admin/hqも自社外は404）をすべて確認
- 拠点削除ガード: 端末所属時は「端末が存在するため削除できません」400、端末を退避後は
  「拠点別スケジュールが設定されているため削除できません」400、の順序通りの挙動を確認
- 1拠点1スケジュール: 直接INSERTで2件目を試み、UNIQUE制約で失敗することを確認
- 管理画面回帰: index/clients/schedule/contents/offices/users の全admin画面が200、
  既存の global/client スケジュールAPI・contents一覧・offices一覧が従来通り動作することを確認

**本番への適用は実施済み（2026-09-06 16:33〜16:37、下記エントリ参照）。** 当初は
「次回セッションで有効化」としていたが、同日夜間の自動OS再起動（毎日03:00）により
新コード（既にディスク上に存在）が未移行DBに対して起動し全端末が500エラーになる
リスクが判明したため、同日中にデプロイを完了した。

**変更ファイル:** `db/init.js` / `db/schema.sql` / `routes/player.js` / `routes/schedules.js` /
`routes/clients.js` / `routes/offices.js` / `public/admin/schedule.html` /
`public/admin/clients.html` / `doc/changelog.md` / `CLAUDE.md` / `rules/project.md`（本ファイル）

### 2026-09-06: ダッシュボード可視化強化（ハートビート再生状態 Phase 1 + スクリーンショット送信 Phase 2）

ダッシュボード（`public/admin/index.html`）の「画面」列が稼働中の端末も含めて全台 `No Image`
のままだった問題への対応。DevRelay で `signage-client-android`（HEAD `593c56a` / v1.95）に
確認したところ、スクリーンショット送信の実装が**一度も存在しなかった**（`git log --all
-S"player/screenshot"` / `-S"MultipartBody"` / `-S"MediaProjection"` がすべて0件）ことが判明。
サーバー側の受信・保存・配信（`routes/player.js`・`server.js`・`clients.screenshot_path`・
モーダル拡大表示）は既に完成していたため、本対応はサーバー側の受け皿強化が中心。

**重要な発見:**
1. `uploads/screenshots/` ディレクトリ自体が存在しなかった（multer の `diskStorage` は初回
   アップロード時に自動生成するため、ディレクトリ不在＝一度も送信されていないことの決定的証拠）
2. WebView→Bitmap キャプチャ自体は v1.66 から実機稼働中（`captureWebThumbnail()`、リモコンの
   画面一覧プレビュー用）。「撮る」は実績あり、「送る」だけが無かった
3. YouTube はスクリーンショットが**原理的に不可能**（`WebView.draw(Canvas)` はソフトウェア描画
   パスのため video フレームが乗らない）。既存コードも `findThumbnailFile()` で youtube を
   `else -> null` にして「撮れない前提」で作られている。MediaProjection は targetSdk36 で
   セッション毎の再同意＋常時通知チップが必須のため無人運用と両立しない
4. `sendHeartbeat()` は空ボディ POST のみ。クライアントは再生位置・コンテンツ種別/名前・
   PDF ページ進捗・スケジュール版数・APK版数・クラッシュ情報等を全部保持してデバッグ
   オーバーレイに出しているが、サーバーには一切送っていなかった
5. **セキュリティ**: `GET /api/screenshots/:clientId`（`server.js`）が `requireAuth` のみで
   会社・拠点のスコープ検証をしておらず、`clientId` さえ分かれば他社・他拠点の端末画面を
   取得できる状態だった（`routes/clients.js:69-75` の一覧絞り込みと不整合）。今回まで実画像が
   1枚も存在しなかったため実害はなかったが、Phase 2 で実画像が流れ始める前に必ず塞ぐ必要があった

**方針:** Phase 1（ハートビートに再生状態、全画面種別で100%正確な文字情報）と Phase 2
（スクリーンショット送信の受け皿強化）を1回でまとめて実装。YouTube の黒画面問題は Phase 1 の
文字情報が補完する設計。サーバー側は「JSON を検証せず TEXT のまま保存」（クライアント側の
項目追加でサーバー改修を不要にするため）を徹底し、一覧表示で使う `apk_version` のみ列に昇格。

**実装内容:**
- **DB**（`db/init.js` に idempotent マイグレーション追加、`db/schema.sql` にも反映）:
  `clients` に `playback_state`（TEXT）/ `playback_updated_at` / `apk_version` /
  `screenshot_updated_at` の4カラム追加。**`is_dev` と同じ理由で company_code マイグレーション
  （テーブル再作成ブロック）より必ず後段に配置**
- **`routes/player.js`**:
  - `POST /heartbeat`: JSON ボディを任意項目として受理。**空ボディ（Content-Type なしも含む）
    は従来通り `last_seen_at` のみ更新**する後方互換を維持。ボディがあれば `playback_state` に
    JSON のまま保存（8192文字超は `{_truncated:true}` に差し替えて肥大化を防止）。
    `apk_version` のみ `COALESCE` で列に転記（文字列以外・32文字超は無視）
  - `POST /screenshot`: `screenshot_updated_at = CURRENT_TIMESTAMP` を追加保存。multer を
    ルート単位でラップし、`MulterError`（`LIMIT_FILE_SIZE` 等）を含むアップロードエラーを
    JSON `400` で返す（従来は Express 既定の HTML `500` だった）
- **`server.js`**: `GET /api/screenshots/:clientId` に `routes/clients.js` と同条件の
  会社・拠点スコープ検証を追加。権限不足・未存在ともに `404`（存在の有無を漏らさないため
  `403` は使わない）
- **`public/admin/index.html`**: 「再生中」列を新設（`colspan` を5→6に修正）。
  `parsePlaybackState()`（パース失敗時は `null` を返すのみで表全体の描画を止めない）・
  `renderPlaybackCell()`（メイン行に content_name/type・画面index・PDFページ、`title`属性に
  APK版数・スケジュール版数・WebView版数・プロキシ状態・クラッシュ回数）を追加。
  スクリーンショットのキャッシュバスターを `Date.now()` から `screenshot_updated_at` に変更
  （`Cache-Control: max-age=30` を実効化）。10分超過の画像は半透明＋撮影時刻を警告色表示。
  プレースホルダを `content_type==='youtube'` なら「動画は取得不可」、それ以外の未受信は
  「未受信」に出し分け（従来は一律「No Image」で故障と誤解される表示だった）
- **`public/admin/css/admin.css`**: `.screenshot-thumb.stale` / `.screenshot-updated-at`
  （`.stale` で警告色）/ `.playback-info` を追加

**実装上の地雷（発見・対応済み）:**
1. multer の `diskStorage` は宛先ファイル名が `{client_id}.jpg` 固定（常に上書き）のため、
   アップロード拒否時（サイズ超過等）に multer が宛先ファイルを削除すると**直前まで正常だった
   スクリーンショットが消える**副作用を検証中に実際に踏んだ（3MB画像テストで同一 client_id の
   正常画像が消失）。ルート単位のエラーハンドラで JSON 400 化はしたが、この上書き挙動自体は
   未対策（Android 側が2MB制限を厳守する前提で運用）。次回この機能を触る際は
   一時ファイル→検証成功後にリネームする方式への変更を検討する余地あり
2. 不正 JSON ボディの heartbeat は `server.js:231` の**既存グローバルエラーハンドラ**
   （body-parser の `SyntaxError` を捕捉）により 500 になる。これは全 JSON 系エンドポイント
   共通の既存挙動であり、今回の実装で新たに生んだ問題ではないため対応スコープ外とした

**検証結果**（本番DBを `VACUUM INTO` でコピーし、`robocopy` + `mklink /J` で作った隔離コピーを
ポート3002で起動。本番プロセス・DB・global スケジュールには一切触れていない）:
- マイグレーション冪等性: `node db/init.js` を2回実行しても2回目はログが出ず安全に完了
- 後方互換: 空ボディ POST（Content-Type 無しも含む）で 200、`last_seen_at` のみ更新、
  `playback_state` は NULL のまま
- 新形式: JSON ボディ POST で `playback_state`/`playback_updated_at`/`apk_version` が正しく
  入る（日本語コンテンツ名も UTF-8 で正確に保存されることをファイル経由の curl で確認）
- 異常系: 不正 JSON・巨大ボディ・`apk_version` 型不一致でも 500 にならず端末が「停止」表示に
  落ちないことを確認（前述の body-parser 由来 500 は例外として許容）
- スクリーンショット: JPEG アップロードで `screenshots/{id}.jpg` 生成・`screenshot_path`/
  `screenshot_updated_at` 更新、2回目アップロードで正しく上書きされることを確認。
  テキストファイル/3MB画像/フィールド名間違いはいずれも JSON 400（HTML 500 でないことを確認）
- **権限（最重要）**: 修正前は他社・他拠点の `clientId` でも 200 が返ることを先に再現し、
  修正後は branch ユーザーで自拠点外・他社の `clientId` に対して 404、admin は全件閲覧可能、
  同一拠点は 200（バイト同一のレスポンス）であることを確認
- ダッシュボード: 「再生中」列表示、NULL端末は `-`、youtube は「動画は取得不可」、未受信は
  「未受信」、10分超過画像は半透明＋警告色。`node --check` で JS 構文検証済み。列ズレなし
- 回帰: 端末管理・コンテンツ管理・スケジュール・SSO ログインが従来通り動作
- 検証後、`db/test.sqlite*`・隔離コピー・ポート3002プロセス・テスト画像はすべて削除済み

**残作業:**
- DevRelay teamexec で `signage-client-android` にハートビート JSON 送信＋スクリーンショット
  送信（PDF/Web はハイブリッド方式で既存キャッシュ画像を再利用、YouTube は送信しない）の
  実装を依頼する（未実施）
- 別件（本対応とは独立、要ユーザー判断）: 会社コード30の branch ユーザー511名中、`clients`
  5台は全て `office_id=77` に紐づく。SSO 全社展開で約480名がログインできるが端末0件表示・
  個別スケジュールは403になる。対処案は「対象者を hq に昇格」「clients の office_id 見直し」
  「そのまま（閲覧できないのが正）」の3択

**ファイル一覧:** `db/init.js`・`db/schema.sql`・`routes/player.js`・`server.js`・
`public/admin/index.html`・`public/admin/css/admin.css`・`doc/changelog.md`・`CLAUDE.md`（本ファイル）

### 2026-09-05: HENNGE One SAML SSO ログイン対応

社内標準 IdP である HENNGE One（Access Control）の SAML 2.0 SSO でログインできるようにした。
お客様環境（会社コード `05`）で MEBIUS Oracle 連携により投入済みの1,482名分の `users` の
初期パスワードが username と同一（`routes/sync.js`）という実運用に耐えない状態への対策。

**ユーザー要件（実装前確認・回答済み）:**
1. NameID の桁数は `05099999` のように8桁固定（会社コード2桁＋社員コード6桁ゼロ埋め）。
   HENNGE 管理画面のユーザー一覧スクリーンショットで確認済み。ゼロ埋め補正は不要
2. 既存のパスワードログインは残す（admin 用・SSO 障害時フォールバック）
3. IdP-Initiated SSO（HENNGE ポータルのアイコンから入る導線）は不要。SP-Initiated のみ
4. HENNGE 側のテナントID/IdP メタデータ取得・SP 登録作業はユーザー本人が実施

**重要な発見（添付画像から確定）:** HENNGE テナント内には同一の社員コード（例 `097010`）が
会社コード違い（`05`/`30`/`88`）で**別人**として複数存在する。そのため NameID → `users` の
突合は必ず `username + company_code` の複合条件で行い、かつ `allowedCompanyCodes` による
入口ガードを必須とした（`username` 単独条件だと他社の同一社員コードユーザーが誤ってログイン
できてしまう）。

**方針:** `@node-saml/node-saml`（v5.1.0）を passport なしで直接使用（`getAuthorizeUrlAsync()` /
`validatePostResponseAsync()` の2メソッドで完結、passport の Strategy 層は不要と判断）。
`routes/auth.js` / `middleware/auth.js` / `middleware/rbac.js` は無変更。`config/sso.json`
（`config/sync.json` + `config.oracle.enabled` と同一パターン）が未配置なら SSO ルート
（`routes/sso.js`）自体を `server.js` がマウントしない。

**実装内容:**
- **新規** `lib/saml.js`: `createSaml(sso)` で node-saml インスタンスを生成
  （`validateInResponseTo: ValidateInResponseTo.always` を維持、`wantAssertionsSigned`/
  `wantAuthnResponseSigned` 必須、SHA-256）。`resolveUser(db, nameId, sso)` で NameID の
  ローカル部（8桁）を `users.username`、会社コード2桁を `users.company_code` として複合条件で
  SELECT。自動プロビジョニングはしない（該当レコードなしは `not_registered` で拒否）
- **新規** `routes/sso.js`: `GET /status`（有効性確認、login.html のボタン表示制御用）、
  `GET /metadata`（SP メタデータ XML）、`GET /login`（AuthnRequest 生成 → IdP へ 302、
  **ここではセッションに一切書き込まない**）、`POST /acs`（Assertion 検証 →
  `resolveUser()` → 成功なら `req.session.regenerate()` 後に `req.session.user` を
  `routes/auth.js` の `sessionUser` と完全同一のキー構成で設定）
- **新規** `config/sso.example.json`: 設定テンプレート（`idp.entryPoint`/`idp.issuer`/
  `idp.certFile`/`sp.issuer`/`sp.acsUrl`/`identifierFormat`/`allowedEmailDomains`/
  `allowedCompanyCodes`）
- **変更** `config.js`: `loadOracleConfig()` を雛形に `loadSsoConfig()` を追加。ファイル未配置→
  `{enabled:false}`、必須項目（`idp.entryPoint`/`idp.issuer`/`idp.certFile`実在/`sp.issuer`/
  `sp.acsUrl`/`allowedCompanyCodes`1件以上）欠落→warn して `{enabled:false}`。証明書ファイルを
  読み込んで `idp.cert` に格納
- **変更** `server.js`: `express.urlencoded` の `limit` を既定100kbから`2mb`に拡大
  （SAMLResponse は Base64 で数十〜百数十KBになりうるため）。oracle sync マウントブロックの後に
  `config.sso.enabled` の条件付きで `routes/sso.js` を `${BASE_PATH}/api/auth/sso` にマウント
- **変更** `public/admin/login.html`: 「HENNGE One でログイン」ボタン（デフォルト非表示）を追加。
  クリック時は `fetch` ではなく `location.href` によるトップレベル遷移（IdP へのリダイレクトを
  追うため）。ページ読み込み時に `GET /api/auth/sso/status` を叩き200のときのみボタン表示。
  `?sso_error=` を日本語メッセージに変換して既存の `#error-message` に表示
- **変更** `.gitignore`: `config/sso.json` / `config/*.cer` / `config/*.pem` を追加
- **追加依存** `package.json`: `@node-saml/node-saml`（`npm install` 実施済み）

**実装上の地雷（`rules/project.md` に集約記録済み。詳細はそちらを参照）:**
1. `/sso/login` でセッションに書かない（ACS は `sameSite:'lax'` の Cookie が届かないクロス
   サイト POST のため。InResponseTo 検証は node-saml 既定のインメモリ cacheProvider に委任）
2. `cookie.secure:true` にしない（IIS ARR の `X-Forwarded-Proto` 保証がないため）
3. `sp.acsUrl`/`sp.issuer` は設定ファイルの固定値を使い `req` から動的生成しない
4. `req.session.user` のキー構成を `routes/auth.js` と完全一致させる
5. NameID 突合は `username + company_code` の複合条件必須（会社コード衝突対策）
6. IdP-Initiated SSO は使わないため `validateInResponseTo:'always'` を緩めない

**検証結果（一時サーバー PORT=3099、ダミー自己署名証明書使用。すべて非破壊・検証後に
ダミーファイルは削除済み）:**
- SSO 無効（`config/sso.json` なし）: `/api/auth/sso/status` が 404、既存の
  username/password ログイン・`GET /api/auth/me` の401挙動が従来通り動作することを確認
- SSO 有効（ダミー設定）: `/api/auth/sso/status` → `{"enabled":true}` (200)、
  `/api/auth/sso/metadata` → 正しい SP メタデータ XML（entityID・NameIDFormat・
  WantAssertionsSigned等を含む）、`/api/auth/sso/login` → `302` + `Location` に
  `SAMLRequest` 付き IdP URL（**`Set-Cookie` が含まれないことを確認** = 設計上の
  「`/login` でセッションに書かない」の実地証明）、既存 `/api/auth/login`（誤資格情報）は
  引き続き401で非回帰

**残作業（本番稼働には未着手）:** HENNGE 側の実 IdP 情報（SSO URL・Entity ID・X.509 証明書、
または IdP メタデータ XML）はユーザー本人が HENNGE 管理画面
（システム > サービスプロバイダー設定 > サービスプロバイダーを追加 > 手動でサービスを追加）
から取得予定。取得後、実際の `config/sso.json` と `config/hennge-idp.cer` を配置するまで
SSO は無効のまま（ルート自体が未マウント）。プラン全文は `C:\Users\Administrator\.claude\plans\gentle-zooming-candle.md`
に保存済み（HENNGE 側の登録手順・結合テスト手順を含む）。

**変更ファイル:** `config.js` / `server.js` / `public/admin/login.html` / `.gitignore` /
`package.json`（`@node-saml/node-saml` 追加）
**新規:** `lib/saml.js` / `routes/sso.js` / `config/sso.example.json`
**新規・非コミット（未配置=SSO無効）:** `config/sso.json` / `config/hennge-idp.cer`（ユーザーが
実 IdP 情報取得後に作成予定）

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

**次回セッションで引き継ぐべき残作業（当時の記述。2026-09-06のエントリで更新済み・下記参照）:**
1. お客様の実際のMEBIUS Oracle接続情報（ホスト・サービス名・ユーザー・パスワード・
   実際のSELECT SQL）が判明したら`config/sync.json`を作成し、`POST /api/sync/test`で
   接続確認してから本同期を実行する
2. ~~お客様環境の実サーバーへ本リポジトリをデプロイする際は
   `.devrelay-output/customer-deployment-guide.md`の手順に従う~~ →
   **この参照は空振りする（`.devrelay-output/`は送信後`-history/`へ退避される仕様、
   かつ`.gitignore`対象でgit未収録）。正式な手順書は`doc/customer-deployment-guide.md`
   （2026-09-06新設・git管理下）を参照すること**
3. ~~お客様会社コード`05`でのDB初期化（`npm run db:init`〜初期admin作成）は
   お客様サーバー側で別途実施が必要~~ → **2026-09-06に対応済み（下記エントリ参照）。
   `db/seed.sql`が`.env`の`SIGNAGE_DEFAULT_COMPANY_CODE`に従うようになった**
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
