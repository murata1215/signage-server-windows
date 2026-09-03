# Issues

## バグ修正

- [x] 2026-09-02: コンテンツ削除/更新時に schedules.version が更新されず、端末が古いプレイリストを
  キャッシュし続ける（`routes/contents.js`）。`bumpSchedulesForContent()` を追加し PUT/DELETE から
  呼び出すよう修正済み。検証用ダミーデータ（tisa-android1 個別スケジュール）で動作確認済み。

## クライアント連携（DevRelay: signage-client-android）

- [x] 2026-09-02: YouTube 再生でエラー153（動画プレーヤーの設定エラー）が発生。
  `webView.loadUrl("file:///android_asset/...")` により origin が `file://` になっていたのが原因。
  `loadDataWithBaseURL("https://www.youtube.com", ...)` + `playerVars.origin` 明示に修正し、
  v1.83（version_code=83）として release/ に push 済み（コミット `b2b4c28`）。
  → 実機（dt-astbx5-04）での再現有無を継続確認する。
- [x] ライブ配信（duration_seconds=0 / ENDED が来ない）の強制送り上限は v1.82 で実装済みと確認
  （`YOUTUBE_MAX_DURATION_SEC = 3600` 秒の安全弁タイマー）。追加対応不要。

## 運用

- [ ] ANN NEWS24（dt-astbx5-04, 表示順7）はライブ配信のため、管理画面で表示秒数を明示指定する方針を
  担当者と確認する（現状は duration_seconds=0 = 動画の長さ扱い、上記1時間の安全弁で救済される）。
