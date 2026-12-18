# X から配信される 2 種類の Web クライアントと吸収方針

実機観測により、同じ Electron 環境・同一バージョンの Flow であっても、X 側の段階的ロールアウト（`x-workload-version` Cookie による振り分け）によってアカウント・セッションごとに 2 種類の異なる Web クライアントが配信されることを確認した。

Flow は X 固有の差分を Main 側のアダプター（[x.ts](../src/main/x.ts)・[posts.ts](../src/main/posts.ts)・[identity.ts](../src/main/identity.ts)・[visible.ts](../src/main/visible.ts)）で吸収する。

## 2 種類のクライアントの主な差分

| 項目 | 従来クライアント (`responsive-web / client-web`) | 次世代クライアント (`x-web`) |
|---|---|---|
| JS バンドル | `abs.twimg.com/responsive-web/client-web/*` | `abs.twimg.com/x-web/x-web/entry-client-*.js` |
| ページ構造 | `#react-root`、`__META_DATA__` | `data-app-version`、`<script id="_R_">`、`__INITIAL_DATA__` |
| 振り分け Cookie | `x-workload-version` なし | `x-workload-version`（`.x.com`, `HttpOnly`）あり |
| GraphQL 通信先 | `https://x.com/i/api/graphql/...`（同一オリジン） | `https://api.x.com/graphql/...`（クロスオリジン） |
| プリフライト通信 | なし | 毎回 CORS の `OPTIONS` プリフライトが発生 |
| GraphQL クエリ形式 | `features` フラグ付き（例: `HomeLatestTimeline`） | Relay 変数（`__relay_internal__pv__*`）付き（例: `HomeLatestTimelineQuery`） |
| Tweet レスポンス構造 | `legacy` 中心（`full_text`, `created_at`, `*_count`, `extended_entities.media`, `retweeted_status_result`） | 分離型（`details.full_text`, `details.created_at_ms`, `counts.*_count`, `media_entities2`, `url_entities`, `legacy.retweeted_status_results`, `quoted_tweet_results`） |
| User レスポンス構造 | `core` + `legacy`（`description`, `is_blue_verified` 等） | `core` + `profile_bio` / `verification` / `avatar` / `privacy`（`legacy` なし） |
| ナビゲーション DOM | `header nav`・`AppTabBar_Profile_Link`・`SideNav_AccountSwitcher_Button` | `<header>` 外の `<nav>` にプロフィールリンク、`header` 内ボタンの `img[alt]` に `@handle`（上記 `data-testid` なし） |
| 投稿・タブ DOM | `[data-testid="tweet"]` / `[data-testid="tweetText"]` / `[data-testid="notification"]` あり | `article` / `[role="article"]`・`a[href*="/status/"]` はあるが上記 `data-testid` なし。タブ内に `aria-hidden="true"` の補助 `span` あり（`innerText` で正規化される） |
| 通知レスポンス | `globalObjects` または `data.viewer.notifications_timeline`（`entryId`） | `data.viewer_v2.user_results.result.notification_timeline`（`entry_id` / `TimelineTimelineCursor`）。キャッシュ済み通知がある場合は `cursor` 付き差分取得でカーソルのみ返ることがある |
| ポスト詳細・返信 | `/i/status/<id>` 遷移時に `TweetResultByRestId`（対象ポスト単体）が先に返り、続いて `TweetDetail`（対象ポスト＋返信スレッド）が返る | `TweetDetail` 系の GraphQL 通信は発生せず、初回ページ（SSR）の DOM に親ポスト・対象ポスト・返信が直接描画される |

## Flow 側での吸収方針

1. **CORS `OPTIONS` プリフライトの除外**（[x.ts](../src/main/x.ts)）  
   `api.x.com` 向けの `OPTIONS` 応答（ボディなし・`mimeType: ""`）を監視対象から除外し、`[BODY]` 誤エラーと不要なフォールバック起動を防ぐ。
2. **操作名の揺らぎ吸収**（[x.ts](../src/main/x.ts)）  
   `/i/api/graphql/` と `/graphql/` の両方を対象とし、操作名末尾の `Query` や `V\d+` を除いて判定する。
3. **ログイン中アカウントの自動識別**（[identity.ts](../src/main/identity.ts)）  
   X 側のスクリプト空間と分離した IsolatedWorld から、`main` 外の `<nav>` 内プロフィールリンクと、アカウントメニューボタン配下の `img[alt]` も含めて識別する。
4. **レスポンス構造の両対応**（[posts.ts](../src/main/posts.ts)）  
   `legacy` 形式と `details` / `counts` / `media_entities2` / `profile_bio` / `verification` 形式の双方を共通の `Post` / `Profile` 型に正規化する。
5. **通知の空一覧判定と表示補完**（[posts.ts](../src/main/posts.ts)・[x.ts](../src/main/x.ts)）  
   `viewer_v2.user_results.result.notification_timeline` のカーソル応答（`entry_id` / `TimelineTimelineCursor`）を認識し、差分 0 件で画面に通知が表示されている場合は `[data-testid="notification"]` に加えて `main` 内の `article` / `[role="article"]` からも補完する。
6. **ポスト詳細の返信待機と画面補完・広告除外**（[x.ts](../src/main/x.ts)・[visible.ts](../src/main/visible.ts)・[posts.ts](../src/main/posts.ts)・[thread.ts](../src/renderer/src/thread.ts)）  
   `TweetResultByRestId` は対象ポスト単体の補助応答として扱い、`TweetDetail` の到着を待ってから完了する。`x-web` のように `TweetDetail` が発生しない場合は、表示済み DOM から対象ポスト以前（親ポスト）、返信間に差し込まれる広告、および「さらに見つける / 関連するポスト」以降の関連投稿を除いた対象ポスト＋返信を抽出して補完する。DOM 側の広告判定は `<html lang="...">` 等の祖先要素に干渉されず、カード内の本文・投稿者名・引用・リンクカードを除いた範囲で `広告` / `Ad` / `プロモーション` / `Promoted` / `Sponsored` 表記や広告属性を識別する。`TweetDetail` の `RelatedTweet` / 区切りラベル以降や広告も同様に除外する。
7. **アカウントラベル・自動翻訳 UI の除外と原文表示**（[visible.ts](../src/main/visible.ts)・[x.ts](../src/main/x.ts)）  
   GraphQL 経由の取得では `note_tweet.text` / `details.full_text` / `legacy.full_text` の原文をそのまま使用する。DOM から投稿や通知を補完する際は、バックグラウンド取得時にカード内の `原文を表示` / `Show original` ボタン（リンクや設定メニューを除く）を切り替えて原文表示への戻しを試みる。切り替えられない場合や手動確認ウィンドウからの取り込みでも、`パロディアカウント` 等のアカウントラベルおよび `英語からの翻訳` / `原文を表示` / `翻訳を表示` / `Translated from ...` / `Show original` 等の翻訳 UI テキストを本文抽出から除外し、純粋な本文テキストのみを取り出す。
