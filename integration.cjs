const { _electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "flow-integration-"));
async function main() {
  const app = await _electron.launch({
    args: ["."],
    env: { ...process.env, FLOW_TEST_DIR: dir, FLOW_TEST_MOCK: "0" },
    timeout: 15000,
  });
  try {
    const p = await app.firstWindow({ timeout: 10000 });
    p.setDefaultTimeout(12000);
    await p.route("https://pbs.twimg.com/**", (route) =>
      route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      }),
    );
    const click = (name) => p.getByRole("button", { name, exact: true }).first().click();
    await app.evaluate(({ app }) => {
      let offline = false;
      let sessions = 0;
      let secondVisits = 0;
      app.on("web-contents-created", (_, wc) => {
        const ses = wc.session;
        if (ses.protocol.isProtocolHandled("https")) return;
        const number = ++sessions;
        ses.protocol.handle("https", (req) => {
          if (number === 2 && new URL(req.url).pathname === "/i/status/987") {
            return new Response(
              '<!doctype html><html lang="ja"><body><nav><a href="/second">プロフィール</a></nav><main><article><div><a href="/parent_u">親ユーザー</a><span>@parent_u</span><a href="/parent_u/status/986"><time datetime="2026-01-01T11:00:00Z">2時間</time></a></div><div lang="ja">親ポスト本文</div></article><article><div><a href="/mock">MockUser</a><span>@mock</span><a href="/mock/status/987"><time datetime="2026-01-01T12:00:00Z">1時間</time></a></div><div lang="ja">Second account post</div></article><article><div><a href="/reply1">返信者1</a><span>@reply1</span><a href="/reply1/status/993"><time datetime="2026-01-01T12:05:00Z">55分</time></a></div><div lang="ja">x-web通常リプライ</div></article><article><div><a href="/adv1">広告主1</a><span>@adv1</span><button type="button"><span>広告</span></button></div><div lang="ja">x-webボタン広告</div><a href="/adv1/status/994">詳細</a></article><article><div><a href="/adv2">広告主2</a><span>@adv2</span><div><span>広</span><span>告</span></div></div><div lang="ja">x-web分割広告</div><a href="/adv2/status/995">詳細</a></article><article><div><a href="/adv3">広告主3</a><span>@adv3 · 広告</span></div><div lang="ja">x-webヘッダ広告</div><a href="/adv3/status/996">詳細</a></article><div><div><span>プロモーション</span></div><article><div><a href="/adv4">広告主4</a><span>@adv4</span></div><div lang="ja">x-web外側ラベル広告</div><a href="/adv4/status/997">詳細</a></article></div><article><div><a href="/Starlink">Starlink</a><span>@Starlink</span></div><div lang="ja">x-webウェブサイトカード広告</div><div><a href="https://starlink.com/order"><div>今すぐ注文</div><div>starlink.comからの広告</div></a><a href="https://starlink.com/order">starlink.com</a></div><a href="/Starlink/status/1001">詳細</a><div role="group"><button aria-label="11 件の返信">11</button><button aria-label="15 件のリポスト">15</button><button aria-label="502 件のいいね">502</button></div></article><article><div><a href="/adv_en">EnglishAd</a><span>@adv_en</span></div><div lang="en">x-web english card ad</div><div><a href="https://example.org/buy"><div>Order now</div><div>Ad from example.org</div></a></div><a href="/adv_en/status/1002">link</a></article><article><div><div><a href="/normal_adname">広告</a></div><span>@normal_adname</span><a href="/normal_adname/status/998"><time datetime="2026-01-01T12:10:00Z">50分</time></a></div><div lang="ja">表示名が広告の通常リプライ</div></article><article><div><a href="/normal_adbody">一般ユーザー</a><span>@normal_adbody</span><a href="/normal_adbody/status/999"><time datetime="2026-01-01T12:12:00Z">48分</time></a></div><div lang="ja">広告</div></article><h3>さらに見つける</h3><article><div><a href="/other_u">別ユーザー</a><span>@other_u</span><a href="/other_u/status/1000"><time datetime="2026-01-01T12:15:00Z">45分</time></a></div><div lang="ja">関連する別ポスト</div></article></main></body></html>',
              { headers: { "content-type": "text/html; charset=utf-8" } },
            );
          }
          if (number === 2 && new URL(req.url).pathname === "/home" && ++secondVisits > 1) {
            return new Response(
              '<!doctype html><html lang="ja"><body><main><span role="tab" aria-selected="true">For you</span><article><div role="link"><img src="https://pbs.twimg.com/profile_images/1/a.jpg"><span>MockUser</span><span>@mock</span></div><a href="/mock/status/987"><time datetime="2026-01-01T12:00:00Z">now</time></a><div data-testid="tweetText">Second account post</div><div role="link"><a href="/mock/status/987/photo/1"><img src="https://pbs.twimg.com/media/m1.jpg"></a></div><div role="group" aria-label="7 replies, 213 reposts, 1,234 views"><button aria-label="123 likes"></button></div></article><article><a href="/mock/status/988">ad</a><span>Ad</span><p>Test promotion</p></article><article><span>固定</span><div><a href="/mock">MockUser</a><span>@mock</span><span>·</span><a href="/mock/status/990">1時間</a></div><div>自己引用コメント</div><div role="article"><div><span>引用表示名</span></div><div><span>@mock</span><span>·</span><a href="/mock/status/989">3日前</a></div><div>引用元の投稿</div></div><div role="group"><span>5</span><span>12</span></div></article><article><div><a href="/mock">MockUser</a><span>@mock</span><span>·</span><a href="/mock/status/991">8月28日</a></div><div>ASIOの無音バグを修正しました<br>実装の都合上Windows専用です</div><div><a href="https://t.co/gh123" target="_blank"><img src="https://pbs.twimg.com/card_img/991/release.jpg"><div>Release Pre 0.5.0 (Hotfix) · example/repo</div></a><a href="https://t.co/gh123" target="_blank">github.comから</a></div><div role="group"><button aria-label="0 replies">0</button><button aria-label="0 reposts">0</button><button aria-label="0 likes">0</button></div></article><article><div><a href="/mock">MockUser</a><span>@mock</span><span>·</span><a href="/mock/status/992">8月29日</a></div><div>詳しくはこちら <a href="https://t.co/inline1">example.com/inline</a> です</div><div role="group"><button aria-label="1 replies">1</button></div></article><article><div><a href="/parody_en">ParodyUser</a><span>@parody_en</span><span>·</span><a href="/parody_en/status/993">2時間</a></div><div><svg width="14" height="14"></svg><span>パロディアカウント</span></div><div><span id="tr-note-993">英語からの翻訳</span><span>·</span><button type="button" onclick="document.getElementById(\'body-993\').textContent=\'Original parody tweet\';document.getElementById(\'tr-note-993\').textContent=\'\';this.textContent=\'翻訳を表示\'">原文を表示</button></div><div id="body-993">翻訳されたパロディ投稿</div><div role="group"><button aria-label="2 replies">2</button></div></article><article><div><a href="/tr_fallback">GlobalUser</a><span>@tr_fallback</span><span>·</span><a href="/tr_fallback/status/994">3時間</a></div><div>パロディアカウント</div><div><span>Grokによる英語からの翻訳</span><span>原文を表示</span></div><div>翻訳された状態の本文だけ</div><div>英語からの翻訳</div><div role="group"><button aria-label="3 replies">3</button></div></article><article><div><a href="/normal_lang">NormalUser</a><span>@normal_lang</span><span>·</span><a href="/normal_lang/status/995">4時間</a></div><div lang="ja">パロディアカウント</div><span lang="ja">英語からの翻訳</span><div lang="ja">パロディアカウントについての解説</div><div role="group"><button aria-label="4 replies">4</button></div></article></main></body></html>',
              { headers: { "content-type": "text/html; charset=utf-8" } },
            );
          }
          if (number === 2)
            return new Response(
              '<main>Timeline</main><a data-testid="AppTabBar_Profile_Link" href="/i/user/123"></a><button data-testid="SideNav_AccountSwitcher_Button"></button>',
              { headers: { "content-type": "text/html" } },
            );
          if (number === 3)
            return new Response('<a data-testid="AppTabBar_Profile_Link" href="/SECOND"></a>', {
              headers: { "content-type": "text/html" },
            });
          if (number === 4)
            return new Response("<button onclick=\"history.pushState(null,'/','/third')\">Profile</button>", {
              headers: { "content-type": "text/html" },
            });
          const url = new URL(req.url);
          const op = url.pathname.split("/").pop();
          if (op === "home" && offline) return Response.error();
          if (op === "mentions.json") offline = true;
          const tweet = (id, text, parent, createdMs) => ({
            tweet_results: {
              result: {
                rest_id: id,
                legacy: { full_text: text, in_reply_to_status_id_str: parent },
                details: createdMs ? { full_text: text, created_at_ms: String(createdMs) } : undefined,
                core: { user_results: { result: { core: { screen_name: "demo", name: "テスト" } } } },
              },
            },
          });
          if (url.searchParams.has("fail")) return new Response("error", { status: 503 });
          if (url.searchParams.has("none"))
            return Response.json({ globalObjects: { tweets: {}, notifications: {} } });
          if (url.searchParams.has("empty")) return Response.json({});
          if (op === "HomeTimeline") {
            const example = tweet("42", "", undefined, 1700000000000);
            const value = example.tweet_results.result;
            value.legacy = {
              entities: { media: [{ expanded_url: "https://x.com/demo/status/42/photo/1" }] },
            };
            value.media_entities_v2 = [{ media_url_https: "https://pbs.twimg.com/media/test.png" }];
            value.details = { full_text: "表示確認テスト https://t.co/test", created_at_ms: "1700000000000" };
            value.counts = { reply_count: 2, retweet_count: 3, favorite_count: 456 };
            // 古いバズ投稿を先頭・新しい投稿を2番目にして「おすすめ」の表示順維持も検証する。
            const second = tweet("41", "新しい投稿", undefined, 1700005000000);
            return Response.json([example, second]);
          }
          if (op === "HomeLatestTimelineQuery") {
            if (url.searchParams.has("cursor")) {
              return Response.json([tweet("140", "無限スクロールの過去投稿", undefined, 1699990000000)]);
            }
            const items = Array.from({ length: 12 }, (_, i) =>
              tweet(
                String(43 + i),
                i === 0 ? "フォロー中の投稿" : `フォロー中の過去投稿 ${i}`,
                undefined,
                1700000000000 - i * 60000,
              ),
            );
            return Response.json(items);
          }
          if (op === "TweetDetail")
            return Response.json([
              tweet("42", "詳細の本文"),
              tweet("44", "返信テスト", "42"),
              tweet("45", "孫返信テスト", "44"),
            ]);
          if (op === "UserByScreenName")
            return Response.json({
              data: {
                user: {
                  result: {
                    core: { screen_name: url.searchParams.get("name"), name: "プロフィールテスト" },
                    legacy: {
                      followers_count: 123,
                      friends_count: 0,
                      description: "テスト自己紹介",
                      pinned_tweet_ids_str: ["46"],
                    },
                  },
                },
              },
            });
          if (op === "UserTweets") return Response.json(tweet("46", "固定された投稿"));
          if (op === "all.json")
            return Response.json({
              globalObjects: {
                users: { 1: { screen_name: "demo" } },
                tweets: { 47: { id_str: "47", user_id_str: "1", full_text: "通知の本文" } },
                notifications: {
                  n: {
                    message: { text: "通知テスト" },
                    template: { aggregateUserActionsV1: { targetObjects: [{ tweet: { id_str: "47" } }] } },
                  },
                },
              },
            });
          if (op === "mentions.json") return Response.json([tweet("48", "メンションテスト")]);

          const api = "/i/api/graphql/test/";
          const routes = {
            "/home": [api + "HomeTimeline"],
            "/test": [api + "UserByScreenName?name=test"],
            "/demo": [api + "UserTweets", api + "UserByScreenName?name=demo"],
            "/notifications": ["/i/api/2/notifications/all.json"],
            "/notifications/mentions": ["/i/api/2/notifications/mentions.json?none"],
            "/i/status/42": [api + "TweetDetail"],
          };
          const paths = routes[url.pathname] || [];
          return new Response(
            `<style>body{margin:0;height:3600px}[role="tab"]{display:inline-block;padding:8px 16px}</style>
<a data-testid="AppTabBar_Profile_Link" href="/test">test</a>
<main>
 <div role="tablist">
  <button role="tab" aria-selected="true" onclick="this.setAttribute('aria-selected','true');document.getElementById('tab-following').setAttribute('aria-selected','false');fetch('/i/api/graphql/test/HomeTimeline')">For you</button>
  <button id="tab-following" role="tab" aria-selected="false" onclick="this.setAttribute('aria-selected','true');this.previousElementSibling.setAttribute('aria-selected','false');window.__following=true;fetch('/i/api/graphql/test/HomeLatestTimelineQuery')">Following</button>
 </div>
 ${op === "mentions" ? "" : '<article data-testid="notification">画面上の通知</article>'}
</main>
<script>
 setTimeout(()=>Promise.all(${JSON.stringify(paths)}.map(url=>fetch(url))),120);
 let loadedMore=false;
 window.addEventListener('scroll',()=>{
  if(window.__following&&!loadedMore&&window.scrollY>200){
   loadedMore=true;
   fetch('/i/api/graphql/test/HomeLatestTimelineQuery?cursor=2');
  }
 });
</script>`,
            { headers: { "content-type": "text/html; charset=utf-8" } },
          );
        });
      });
    });

    await click("アカウントを追加");
    await click("アカウントを追加");
    await p.locator("fieldset").waitFor();
    // 2件目ではタイムラインが先に出て、IDが描画された直後にユーザーが閉じる。
    const secondWindow = app.waitForEvent("window");
    await click("アカウントを追加");
    const second = await secondWindow;
    await second.getByText("Timeline").waitFor();
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === "https://x.com/home");
      return win.webContents
        .executeJavaScript(`document.querySelector('button').innerText='@second'`)
        .then(() => win.close());
    });
    await p.locator("fieldset").nth(1).waitFor();
    await click("アカウントを追加");
    await p.getByText("このアカウントはすでに追加されています。").waitFor();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
    if (
      saved.accounts.map((a) => a.handle).join(",") !== "test,second" ||
      saved.accounts[0].id === saved.accounts[1].id
    )
      throw Error("2アカウントの保存に失敗しました");

    // 自動識別できないプロフィールでは、確認画面で同意した場合だけ登録する。
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (_win, opts) => ({
        response: opts.message.includes("@third ") || opts.message.includes("@second ") ? 0 : 2,
      });
    });
    const manual = app.waitForEvent("window");
    await click("アカウントを追加");
    const profile = await manual;
    await profile.getByText("Profile").click();
    await p.locator("fieldset").nth(2).waitFor();
    await p.getByText("@third", { exact: true }).waitFor();
    await click("閉じる");

    // おすすめカラム追加: 可視Xウィンドウを開かずに自動で取得し、Xの応答順を維持する。
    await click("追加メニュー");
    await click("おすすめ");
    await click("追加");
    await p.getByText("表示確認テスト", { exact: true }).waitFor();
    await p
      .getByAltText("投稿画像")
      .first()
      .evaluate((img) => img.decode());
    await p.locator(".column .stats").getByText("456", { exact: true }).waitFor();
    const firstOrder = await p.locator(".column").first().locator(".body").allInnerTexts();
    if (!firstOrder[0]?.includes("表示確認テスト") || !firstOrder[1]?.includes("新しい投稿"))
      throw Error(`おすすめの表示順が維持されていません: ${JSON.stringify(firstOrder)}`);
    const visibleCount = await app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
    );
    if (visibleCount !== 1) throw Error(`非表示取得中に別ウィンドウが表示されました: ${visibleCount}`);

    // ポスト詳細・プロフィールも開くだけで自動取得される。
    await p.getByText("表示確認テスト").click();
    await p.locator(".detail").getByText("孫返信テスト", { exact: true }).waitFor();
    await p.locator(".detail").getByText("詳細の本文").waitFor();
    await click("閉じる");

    await p.locator(".badge").first().click();
    await p.getByText("テスト自己紹介").waitFor();
    await p.getByText("表示できる投稿はありません。").waitFor();
    await click("閉じる");

    await p.locator(".column .author").first().click();
    await p.getByText("固定ポスト", { exact: true }).waitFor();
    await p.getByText("固定された投稿").waitFor();
    await click("閉じる");

    // フォロー中カラム: 非表示ウィンドウで自動的に「Following」タブへ切り替えて取得する。
    await click("追加メニュー");
    await click("フォロー中");
    await click("追加");
    await p.getByText("フォロー中の投稿", { exact: true }).waitFor();

    // 無限スクロール: フォロー中カラムを下端までスクロールすると自動で続きを取得する。
    await p
      .locator(".column")
      .nth(1)
      .locator(".scroll")
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        el.dispatchEvent(new Event("scroll"));
      });
    await p.getByText("無限スクロールの過去投稿", { exact: true }).waitFor();

    // 通知・メンションの自動取得。
    await click("追加メニュー");
    await click("通知");
    await click("追加");
    await p.getByText("通知テスト", { exact: true }).waitFor();

    await click("追加メニュー");
    await click("メンション");
    await click("追加");
    await p.getByText("メンションはありません。").waitFor();

    // 2つ目のアカウントのDOMフォールバック取得も非表示で自動完了する。
    await click("追加メニュー");
    await p.locator("form select").first().selectOption({ index: 2 });
    await click("おすすめ");
    await click("追加");
    await p.locator(".column").last().getByText("Second account post").waitFor({ timeout: 15000 });
    const stats = p.locator(".column").last().locator(".stats");
    for (const count of ["7", "213", "123", "1,234"]) await stats.getByText(count, { exact: true }).waitFor();
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(path.join(dir, "data", "flow.db"), { readOnly: true });
    try {
      const feed = db.prepare("SELECT v FROM feeds WHERE k=?").get(saved.accounts[1].id + ":おすすめ::");
      const items = JSON.parse(feed.v).posts;
      if (!items.find((p) => p.id === "988")?.ad || items.find((p) => p.id === "987")?.ad)
        throw Error("画面上の広告の判別に失敗しました");
      if (items.find((p) => p.id === "987")?.quote)
        throw Error("引用ではない通常投稿が引用として誤認されました");
      const selfQuote = items.find((p) => p.id === "990");
      if (
        !selfQuote?.pinned ||
        selfQuote.text !== "自己引用コメント" ||
        selfQuote.quote?.id !== "989" ||
        selfQuote.quote?.name !== "引用表示名" ||
        !selfQuote.quote?.time ||
        selfQuote.quote?.text !== "引用元の投稿" ||
        items.some((p) => p.id === "989")
      )
        throw Error(`自己引用またはピン留めの構造化に失敗しました: ${JSON.stringify(items)}`);
      const cardPost = items.find((p) => p.id === "991");
      if (
        !cardPost ||
        cardPost.text !== "ASIOの無音バグを修正しました\n実装の都合上Windows専用です" ||
        cardPost.card?.url !== "https://t.co/gh123" ||
        cardPost.card?.title !== "Release Pre 0.5.0 (Hotfix) · example/repo" ||
        cardPost.card?.domain !== "github.com" ||
        cardPost.card?.image !== "https://pbs.twimg.com/card_img/991/release.jpg"
      )
        throw Error(`x-web外部URL埋め込みカードの抽出に失敗しました: ${JSON.stringify(cardPost)}`);
      const inlinePost = items.find((p) => p.id === "992");
      if (!inlinePost || inlinePost.card || !inlinePost.text.includes("example.com/inline"))
        throw Error(`本文中の通常リンクが埋め込みカードとして誤認されました: ${JSON.stringify(inlinePost)}`);
      const originalPost = items.find((p) => p.id === "993");
      if (!originalPost || originalPost.text !== "Original parody tweet")
        throw Error(`原文切替またはパロディアカウント除外に失敗しました: ${JSON.stringify(originalPost)}`);
      const fallbackTrPost = items.find((p) => p.id === "994");
      if (!fallbackTrPost || fallbackTrPost.text !== "翻訳された状態の本文だけ")
        throw Error(`翻訳ラベル・フラグ除去のフォールバックに失敗しました: ${JSON.stringify(fallbackTrPost)}`);
      const langPost = items.find((p) => p.id === "995");
      if (!langPost || langPost.text !== "パロディアカウントについての解説")
        throw Error(`lang要素からのフラグ・翻訳ラベル除外または通常本文維持に失敗しました: ${JSON.stringify(langPost)}`);
    } finally {
      db.close();
    }
    await p
      .locator(".column")
      .last()
      .locator(".linkCard")
      .getByText("Release Pre 0.5.0 (Hotfix) · example/repo", { exact: true })
      .waitFor();
    await p.locator(".column").last().locator(".linkCard").getByText("github.com", { exact: true }).waitFor();

    // x-web相当のポスト詳細（<html lang="ja">下）で、リプライ一覧に広告が混ざらず通常リプライのみ表示されることを検証する。
    await p.locator(".column").last().getByText("Second account post", { exact: true }).click();
    await p.locator(".detail").getByText("x-web通常リプライ", { exact: true }).waitFor({ timeout: 15000 });
    await p.locator(".detail").getByText("表示名が広告の通常リプライ", { exact: true }).waitFor();
    await p.locator(".detail").getByText("@normal_adbody", { exact: true }).waitFor();
    const detailText = await p.locator(".detail").innerText();
    for (const forbidden of [
      "親ポスト本文",
      "x-webボタン広告",
      "x-web分割広告",
      "x-webヘッダ広告",
      "x-web外側ラベル広告",
      "x-webウェブサイトカード広告",
      "x-web english card ad",
      "関連する別ポスト",
    ]) {
      if (detailText.includes(forbidden))
        throw Error(`x-webポスト詳細に不要な投稿が混入しました: ${forbidden}\n${detailText}`);
    }
    await click("閉じる");

    // 読み込み失敗時もキャッシュを残してエラー表示し、「X画面で確認」を押したときだけ可視ウィンドウを開く。
    await p.locator(".column").nth(1).getByRole("button", { name: "更新", exact: true }).click();
    await p.locator(".column").nth(1).getByText(/\[NAV/).waitFor();
    await p.getByText("フォロー中の投稿").waitFor();
    const stillOnlyMain = await app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
    );
    if (stillOnlyMain !== 1) throw Error("エラー時に不要なポップアップが表示されました");

    await p.locator(".column").nth(1).getByRole("button", { name: "X画面で確認", exact: true }).click();
    await p.waitForTimeout(400);
    const openedManual = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.isVisible() && win.getTitle().includes("Flow ｜")),
    );
    if (!openedManual) throw Error("「X画面で確認」で手動確認ウィンドウが開きませんでした");
    console.log("integration OK");
  } finally {
    console.log(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((w) => [
          w.isVisible(),
          w.webContents.getURL().split("/").at(-1),
          w.webContents.isLoading(),
          w.webContents.debugger.isAttached(),
        ]),
      ),
    );
    await app.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
