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
    const click = (name) => p.getByRole("button", { name, exact: true }).first().click();
    await app.evaluate(({ app }) => {
      app.on("web-contents-created", (_, wc) => {
        const ses = wc.session;
        if (ses.protocol.isProtocolHandled("https")) return;
        ses.protocol.handle("https", (req) => {
          if (req.url.endsWith("/HomeTimeline"))
            return Response.json({
              tweet_results: {
                result: {
                  rest_id: "42",
                  legacy: { full_text: "表示確認テスト" },
                  core: { user_results: { result: { core: { screen_name: "demo", name: "テスト" } } } },
                },
              },
            });
          return new Response(
            '<a data-testid="AppTabBar_Profile_Link" href="/test">test</a><script>setTimeout(()=>fetch("/i/api/graphql/test/HomeTimeline"),300)</script>',
            { headers: { "content-type": "text/html" } },
          );
        });
      });
    });
    await click("アカウントを追加");
    await click("アカウントを追加");
    await p.locator("fieldset").waitFor();
    await click("閉じる");
    await click("追加メニュー");
    await click("おすすめ");
    await click("追加");
    await click("Xで読み込む");
    await p.getByText("表示確認テスト").waitFor();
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
