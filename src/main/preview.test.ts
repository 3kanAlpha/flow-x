import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import type { Account } from "../shared";
import { closePreview, preview, trialStatus } from "./preview";

const { load, inspect, destroy, visible } = vi.hoisted(() => ({
  load: vi.fn(),
  inspect: vi.fn(),
  destroy: vi.fn(),
  visible: vi.fn(),
}));
vi.mock("electron", () => ({
  WebContentsView: class {
    setBounds() {}
    setVisible = visible;
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler() {},
      isDestroyed: () => false,
      focus: vi.fn(),
      close: destroy,
      loadURL: load,
      executeJavaScriptInIsolatedWorld: inspect,
    });
  },
}));
const main = Object.assign(new EventEmitter(), {
  getContentSize: () => [900, 640],
  isDestroyed: () => false,
  webContents: new EventEmitter(),
  contentView: { addChildView() {}, removeChildView() {} },
}) as unknown as BrowserWindow;
const start = () => preview(main, { handle: "demo" } as Account);
const stalled = new Promise<void>(() => {});
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => {
  closePreview();
  vi.useRealTimers();
});
it.each(["読み込み", "画面解析"])("%sが応答しなくても診断結果を返す", async (stage) => {
  if (stage === "読み込み") load.mockReturnValue(stalled);
  else inspect.mockReturnValue(stalled);
  const result = start();
  await vi.advanceTimersByTimeAsync(31000);
  expect(await Promise.race([result, "未完了"])).toContain(stage);
  expect(destroy).toHaveBeenCalledOnce();
});
it("ページ全体の読み込みが止まってもDOMの準備後に照合する", async () => {
  load.mockImplementation(function (this: EventEmitter) {
    this.emit("dom-ready");
    return stalled;
  });
  inspect.mockResolvedValue({ hints: { link: "/demo" }, body: true });
  const result = start();
  await vi.advanceTimersByTimeAsync(500);
  expect(await Promise.race([result, "未完了"])).toContain("本文 一致");
  expect(visible).toHaveBeenLastCalledWith(true);
});
it("ホームの本人照合に失敗した場合は投稿画面を開かない", async () => {
  inspect.mockResolvedValue({ hints: { link: "/other" } });
  expect(await start()).toContain("不一致 ／ 投稿画面は未確認");
  expect(load).toHaveBeenCalledOnce();
  expect(visible).not.toHaveBeenCalledWith(true);
});
it("投稿ページの判定不能をホームの照合結果で上書きしない", async () => {
  inspect
    .mockResolvedValueOnce({ hints: { link: "/demo" } })
    .mockResolvedValue({ hints: {}, body: true, detail: "ブロック" });
  const result = start();
  await vi.advanceTimersByTimeAsync(2500);
  expect(await result).toContain("アカウント 一致 ／ 投稿画面 モック ／ アカウント 判定不能 ／ 本文 一致");
  expect(load).toHaveBeenCalledTimes(2);
  expect(visible).toHaveBeenLastCalledWith(true);
});
it("ホームと投稿画面で本人が異なる場合は表示しない", async () => {
  inspect
    .mockResolvedValueOnce({ hints: { link: "/demo" } })
    .mockResolvedValue({ hints: { link: "/other" }, body: true, detail: "ブロック" });
  expect(await start()).toContain("アカウント 不一致");
  expect(visible).not.toHaveBeenCalledWith(true);
});

it("送信操作だけでは成功とせず画面消失時は結果不明にする", async () => {
  inspect
    .mockResolvedValueOnce({ hints: { link: "/demo" } })
    .mockResolvedValueOnce({ hints: { link: "/demo" }, body: false })
    .mockResolvedValueOnce(true)
    .mockResolvedValue("pending");
  await preview(main, { handle: "demo" } as Account, undefined, true);
  expect(trialStatus().diagnosis).toBe("入力待機");
  await vi.advanceTimersByTimeAsync(350);
  expect(trialStatus().diagnosis).toContain("結果を確認中");
  closePreview();
  expect(trialStatus().diagnosis).toContain("結果不明");
  expect(trialStatus().observing).toBe(false);
});
