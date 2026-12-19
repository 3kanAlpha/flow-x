const { _electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "flow-test-"));
async function launch(mock, check) {
  const app = await _electron.launch({
    args: ["."],
    env: { ...process.env, FLOW_TEST_DIR: mock ? dir : dir + "-normal", FLOW_TEST_MOCK: mock ? "1" : "0" },
    timeout: 15000,
  });
  try {
    const page = await app.firstWindow({ timeout: 12000 });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(msg.text().slice(0, 300));
    });
    const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
    await page.locator("nav").waitFor();
    assert.equal(await page.getByText("デモ環境").count(), mock ? 1 : 0);
    await check(page, click);
  } finally {
    await app.close();
  }
}
async function main() {
  await launch(false, async (p) => {
    await p.getByText("カラムがありません").waitFor();
  });
  await launch(true, async (p, click) => {
    await click("アカウントを追加");
    await click("アカウントを追加");
    await p.locator("fieldset").waitFor();
    await p.locator("fieldset .accountAvatar img").first().waitFor();
    await click("閉じる");
    await p.locator(".badge img").first().waitFor();
    // 単一アカウントでは即座に選択し、モックだけで投稿画面を開く。
    await p.keyboard.press("n");
    await p.locator(".composerStatus").getByText(/Ctrl \+ Enter/).waitFor({ timeout: 10000 });
    assert.equal(await p.locator('.composerAccounts [aria-pressed="true"]').count(), 1);
    await p.locator(".composer").getByRole("button", { name: "閉じる" }).click();
    await p.locator(".composer").waitFor({ state: "detached" });
    await click("追加メニュー");
    await click("追加");
    await p.locator(".column article").first().waitFor();
    await click("カラム設定");
    await click("複製");
    await p.locator(".column").nth(1).waitFor();
    await p.locator(".column .body").first().click();
    await p.locator(".detail").waitFor();
    await p.keyboard.press("Escape");
    await click("更新");
    await p.getByText(/新着/).first().waitFor();
    await p.getByText(/新着/).first().click();
    await p.locator(".media img").first().click();
    await click("次の画像");
    await p.keyboard.press("Escape");
    await click("アカウント");
    await click("アカウントを追加");
    await p.locator("fieldset").nth(1).waitFor();
    await click("閉じる");
    await click("ポストを作成");
    await p.getByText("投稿するアカウントを選択してください").waitFor();
    assert.equal(await p.locator('.composerAccounts [aria-pressed="true"]').count(), 0);
    await p.keyboard.press("Escape");
    await p.locator(".composer").waitFor({ state: "detached" });
    await p.getByRole("button", { name: "カラム設定" }).nth(1).click();
    await p.locator("form select").first().selectOption({ index: 2 });
    await click("通知");
    await p.locator('input[name="width"]').fill("405");
    await click("保存");
    await p
      .locator(".column")
      .nth(1)
      .getByText(/さんがいいね/)
      .first()
      .waitFor();
    if (process.env.FLOW_SCREENSHOT) await p.screenshot({ path: process.env.FLOW_SCREENSHOT });
    await click("ワークスペース");
    await click("新規作成");
    await p.getByText("カラムがありません").waitFor();
    await p.getByLabel("ワークスペース選択").selectOption({ index: 0 });
    await p.locator(".column").nth(1).waitFor();
  });
  await launch(true, async (p, click) => {
    await p.locator(".column article").first().waitFor();
    assert.equal(await p.locator(".column").count(), 2);
    assert.equal(await p.locator(".badge").count(), 2);
    assert.equal(await p.locator(".badge img").count(), 2);
    assert.equal(
      await p
        .locator(".column")
        .nth(1)
        .evaluate((e) => e.clientWidth + 2),
      405,
    );
    await p
      .locator(".column")
      .nth(1)
      .getByText(/さんがいいね/)
      .first()
      .waitFor();

    const grip = await p.locator(".grip").first().boundingBox();
    assert(grip);
    await p.mouse.move(grip.x + 6, grip.y + 6);
    await p.mouse.down();
    await p.mouse.move(grip.x + 410, grip.y + 6, { steps: 18 });
    await p.mouse.up();
    await p.locator(".column").first().getByText("通知", { exact: true }).waitFor();
    await click("カラム設定");
    await click("削除");
    await p.waitForFunction(() => document.querySelectorAll(".column").length === 1);
  });
  await launch(true, async (p, click) => {
    await p.locator(".column article").first().waitFor();
    assert.equal(await p.locator(".column").count(), 1);
    await p.locator(".column").first().getByText("フォロー中", { exact: true }).waitFor();
    // 初期状態は自動更新無効のためバッジは非表示
    assert.equal(await p.locator(".column .autoBadge").count(), 0);
    await click("設定");
    await p.getByText("フィルター", { exact: true }).waitFor();
    await p.getByLabel("自動更新間隔").selectOption("30");
    await click("閉じる");
    await p.locator(".column .autoBadge").getByText("30秒", { exact: true }).waitFor();
    // カラム個別設定で60秒上書き・手動モード時の無効化を確認
    await click("カラム設定");
    await p.getByLabel("更新方式").selectOption("手動");
    assert.equal(await p.getByLabel("自動更新間隔").isDisabled(), true);
    await p.getByLabel("更新方式").selectOption("保留");
    assert.equal(await p.getByLabel("自動更新間隔").isDisabled(), false);
    await p.getByLabel("自動更新間隔").selectOption("60");
    await click("保存");
    await p.locator(".column .autoBadge").getByText("60秒", { exact: true }).waitFor();
  });
  await launch(true, async (p) => {
    await p.locator(".column article").first().waitFor();
    // 再起動後もカラム個別の60秒設定が復元される
    await p.locator(".column .autoBadge").getByText("60秒", { exact: true }).waitFor();
  });
  console.log("Flow smoke OK");
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
