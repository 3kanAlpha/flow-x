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
    p.setDefaultTimeout(5000);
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
          if (number === 2 && new URL(req.url).pathname === "/home" && ++secondVisits > 1) {
            return new Response(
              '<main><span role="tab" aria-selected="true">For you</span><article><a href="/mock/status/987"><time datetime="2026-01-01T12:00:00Z">now</time></a><div data-testid="tweetText">Second account post</div><div role="group" aria-label="7 replies, 213 reposts, 1,234 views"><button aria-label="123 likes"></button></div></article><article><a href="/mock/status/988">ad</a><span>Ad</span><p>Test promotion</p></article></main>',
              { headers: { "content-type": "text/html" } },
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
          if (op === "mentions.json" && !url.searchParams.has("none")) offline = true;
          const tweet = (id, text, parent) => ({
            tweet_results: {
              result: {
                rest_id: id,
                legacy: { full_text: text, in_reply_to_status_id_str: parent },
                core: { user_results: { result: { core: { screen_name: "demo", name: "テスト" } } } },
              },
            },
          });
          if (url.searchParams.has("fail")) return new Response("error", { status: 503 });
          if (url.searchParams.has("none"))
            return Response.json({ globalObjects: { tweets: {}, notifications: {} } });
          if (url.searchParams.has("empty")) return Response.json({});
          if (op === "HomeTimeline") {
            const example = tweet("42", "");
            const value = example.tweet_results.result;
            value.legacy = {
              entities: { media: [{ expanded_url: "https://x.com/demo/status/42/photo/1" }] },
            };
            value.media_entities_v2 = [{ media_url_https: "https://pbs.twimg.com/media/test.png" }];
            value.details = { full_text: "表示確認テスト https://t.co/test", created_at_ms: "1700000000000" };
            value.counts = { reply_count: 2, retweet_count: 3, favorite_count: 456 };
            return Response.json(example);
          }
          if (op === "HomeLatestTimelineQuery") return Response.json(tweet("43", "フォロー中の投稿"));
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
            `<a data-testid="AppTabBar_Profile_Link" href="/test">test</a>
<button onclick="fetch('/i/api/graphql/test/HomeLatestTimelineQuery')">Following</button>
<button onclick="fetch('/i/api/graphql/test/HomeLatestTimeline?fail')">Failure</button>
<main>${op === "mentions" ? "" : '<article data-testid="notification">画面上の通知</article>'}</main>
<button onclick="fetch('/i/api/2/notifications/mentions.json')">Mention</button>
<button onclick="fetch('/i/api/2/notifications/all.json?empty')">Empty</button>
<script>setTimeout(()=>Promise.all(${JSON.stringify(paths)}.map(url=>fetch(url))),150)</script>`,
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
    await click("追加メニュー");
    await click("おすすめ");
    await click("追加");
    await click("Xで読み込む");
    await p.getByText("表示確認テスト", { exact: true }).waitFor();
    await p
      .getByAltText("投稿画像")
      .first()
      .evaluate((img) => img.decode());
    await p.locator(".column .stats").getByText("456", { exact: true }).waitFor();
    const closeX = async () => {
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows())
          if (w.webContents.getURL().startsWith("https:")) w.close();
      });
    };
    await closeX();
    await p.getByText("表示確認テスト").click();
    const readDetail = () => p.locator(".detail").getByRole("button", { name: "Xで読み込む" }).click();
    await readDetail();
    await p.locator(".detail").getByText("孫返信テスト", { exact: true }).waitFor();
    await p.locator(".detail").getByText("詳細の本文").waitFor();
    await closeX();
    await click("閉じる");
    await p.locator(".badge").first().click();
    await readDetail();
    await p.getByText("テスト自己紹介").waitFor();
    await p.getByText("表示できる投稿はありません。").waitFor();
    await closeX();
    await click("閉じる");
    await p.locator(".column .author").first().click();
    await readDetail();
    await p.getByText("固定ポスト", { exact: true }).waitFor();
    await p.getByText("固定された投稿").waitFor();
    await closeX();
    await click("閉じる");
    const add = async (kind) => {
      await click("追加メニュー");
      await click(kind);
      await click("追加");
      await p.locator(".column").last().getByRole("button", { name: "Xで読み込む" }).click();
    };
    await add("フォロー中");
    await p.getByText(/\[TAB\]/).waitFor();
    const x = app.windows().find((win) => win.url().startsWith("https:"));
    await x.getByText("Following").click();
    await p.getByText("フォロー中の投稿").waitFor();
    await p.getByText(/\[TAB\]/).waitFor({ state: "detached" });
    await x.getByText("Failure").click();
    await p.getByText(/HTTP 503/).waitFor();
    await p.getByText("フォロー中の投稿").waitFor();
    await x.getByText("Following").click();
    await p.getByText(/HTTP 503/).waitFor({ state: "detached" });
    await closeX();
    await add("通知");
    await p.getByText("通知テスト", { exact: true }).waitFor();
    await app
      .windows()
      .find((win) => win.url().endsWith("/notifications"))
      .getByText("Empty")
      .click();
    await p.getByText("画面上の通知", { exact: true }).waitFor();
    await closeX();
    await add("メンション");
    await p.getByText("メンションはありません。").waitFor();
    await app
      .windows()
      .find((win) => win.url().endsWith("/mentions"))
      .getByText("Mention")
      .click();
    await p.getByText("メンションテスト").waitFor();
    await closeX();
    await click("追加メニュー");
    await p.locator("form select").first().selectOption({ index: 2 });
    await click("おすすめ");
    await click("追加");
    await p.locator(".column").last().getByRole("button", { name: "Xで読み込む" }).click();
    await p.locator(".column").last().getByText("Second account post").waitFor({ timeout: 11000 });
    await closeX();
    const stats = p.locator(".column").last().locator(".stats");
    for (const count of ["7", "213", "123", "1,234"]) await stats.getByText(count, { exact: true }).waitFor();
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(path.join(dir, "data", "flow.db"), { readOnly: true });
    try {
      const feed = db.prepare("SELECT v FROM feeds WHERE k=?").get(saved.accounts[1].id + ":おすすめ::");
      const items = JSON.parse(feed.v).posts;
      if (!items.find((p) => p.id === "988")?.ad || items.find((p) => p.id === "987")?.ad)
        throw Error("画面上の広告の判別に失敗しました");
    } finally {
      db.close();
    }
    // カラムの再取得でページ遷移が失敗しても画面を破棄せず、前回の一覧を残す。
    await p.locator(".column").nth(1).getByRole("button", { name: "更新", exact: true }).click();
    await p.getByText(/\[NAV/).waitFor();
    await p.getByText("フォロー中の投稿").waitFor();
    const stillOpen = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.getTitle().includes("[NAV")),
    );
    if (!stillOpen) throw Error("読み込み失敗時に取得画面が閉じました");
    console.log("integration OK");
  } finally {
    console.log(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((w) => [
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
