import { beforeEach, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import type { Account, Action } from "../shared";
import { compose, confirmQuit } from "./composer";
import { composeURL } from "./intent";
import type { ComposeView } from "./preview";

const { answer, load } = vi.hoisted(() => ({ answer: vi.fn(), load: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showMessageBoxSync: answer } }));
vi.mock("./preview", () => ({ preview: load, closePreview: vi.fn() }));

const accounts = ["one", "two"].map(
  (id) => ({ id, handle: id, color: "#ffffff", notify: false }) satisfies Account,
);
const main = {} as BrowserWindow;
type Command = Extract<Action, { type: "compose" }>["command"];
const command = (command: Command, id?: string) =>
  compose(main, { type: "compose", command, id }, accounts, () => undefined);
const page = { phase: "ready", text: "", dirty: false, attached: false, composing: false };
const open = async (id = "one") => {
  await command("select", id);
  await vi.waitFor(async () => expect((await command("status")).phase).toBe("ready"));
};
beforeEach(async () => {
  page.phase = "ready";
  page.dirty = false;
  page.attached = false;
  page.composing = false;
  answer.mockReset().mockReturnValue(1);
  await command("discard");
  load.mockReset().mockImplementation(async (_win, _account, _session, _manual, view: ComposeView) => {
    page.text = view.draft;
    page.dirty = false;
    await view.attach({
      on: vi.fn(),
      focus: vi.fn(),
      executeJavaScriptInIsolatedWorld: async (_world: number, [{ code }]: { code: string }[]) => {
        if (code === "globalThis.flowSnapshot()") return { ...page };
        if (code.includes("globalThis.flowRetry()")) page.phase = "ready";
        return true;
      },
    } as unknown as Electron.WebContents);
    return "";
  });
});
it("アカウント切替と再表示で原文を保ち、画面への応答には本文を含めない", async () => {
  await open();
  const text = "  テスト🙂\nURL & + # ";
  page.text = text;
  page.dirty = true;
  expect(JSON.stringify(await command("status"))).not.toContain("テスト");
  await open("two");
  expect(page.text).toBe(text);
  await command("close");
  expect((await command("status")).account).toBeUndefined();
  await open();
  expect(page.text).toBe(text);
  expect(new URL(composeURL(text)).searchParams.get("text")).toBe(text);
});
it("添付の破棄をキャンセルしたら切り替えず、完全終了も中止できる", async () => {
  await open();
  page.attached = true;
  answer.mockReturnValue(0);
  expect((await command("select", "two")).account).toBe("one");
  expect(await confirmQuit(main)).toBe(false);
  expect(load).toHaveBeenCalledOnce();
});
it("送信中の切替や閉じる操作を止め、成功後に下書きを破棄する", async () => {
  await open();
  page.text = "本文";
  page.dirty = true;
  page.phase = "pending";
  expect((await command("close")).phase).toBe("pending");
  expect((await command("select", "two")).account).toBe("one");
  page.phase = "success";
  expect(await command("status")).toMatchObject({ phase: "success", draft: false });
});
it("失敗時に本文を保ち、結果不明でも自動再送しない", async () => {
  await open();
  page.text = "未送信";
  page.dirty = true;
  page.phase = "failure";
  expect((await command("status")).draft).toBe(true);
  expect((await command("retry")).phase).toBe("ready");
  page.phase = "unknown";
  expect(await command("status")).toMatchObject({ phase: "unknown", draft: true });
  expect(load).toHaveBeenCalledOnce();
});
it("IME変換中はアカウント切替を無視する", async () => {
  await open();
  page.composing = true;
  expect((await command("select", "two")).account).toBe("one");
});
