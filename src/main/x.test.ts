import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { readIdentity } from "./identity";
import { observe, windows } from "./x";

vi.mock("electron", () => ({
  session: {
    fromPartition: () => ({ setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() }),
  },
  Menu: { buildFromTemplate: vi.fn() },
  BrowserWindow: class extends EventEmitter {
    url = "";
    loadURL = async (url: string) => {
      this.url = url;
    };
    setTitle = vi.fn();
    setMenu = vi.fn();
    setAutoHideMenuBar = vi.fn();
    setMenuBarVisibility = vi.fn();
    isDestroyed = () => false;
    webContents = Object.assign(new EventEmitter(), {
      getURL: () => this.url,
      setWindowOpenHandler: vi.fn(),
      debugger: Object.assign(new EventEmitter(), {
        attach: vi.fn(),
        sendCommand: async () => ({
          body: JSON.stringify({ data: { user: { result: { core: { screen_name: "alice" } } } } }),
        }),
      }),
      executeJavaScriptInIsolatedWorld: async (_: number, [{ code }]: Electron.WebSource[]) => {
        const user = this.url.split("/").pop();
        return code === readIdentity
          ? { link: this.url }
          : {
              selected: user === "alice" ? "投稿" : "Posts",
              links: 1,
              articles: 1,
              rows: [{ id: "42", user, name: user, text: "本文", time: "", photos: [] }],
            };
      },
    });
  },
}));

afterEach(() => {
  windows.clear();
  vi.useRealTimers();
});

it("プロフィールのみ届いた場合と応答がない場合の両方で本人の画面から投稿を取得する", async () => {
  vi.useFakeTimers();
  const first = vi.fn(),
    second = vi.fn();
  await observe({ account: "a", kind: "自分の投稿", user: "alice" }, "alice", first);
  await observe({ account: "b", kind: "自分の投稿", user: "bob" }, "bob", second);
  const network = windows.get("a")?.webContents.debugger;
  network?.emit("message", {}, "Network.responseReceived", {
    requestId: "1",
    response: { status: 200, url: "https://x.com/i/api/graphql/id/UserByScreenName" },
  });
  network?.emit("message", {}, "Network.loadingFinished", { requestId: "1" });
  await vi.advanceTimersByTimeAsync(100);
  expect(first).toHaveBeenCalledWith([], undefined, expect.objectContaining({ user: "alice" }));
  await vi.advanceTimersByTimeAsync(21000);
  expect(first).toHaveBeenCalledTimes(2);
  expect(first).toHaveBeenLastCalledWith([expect.objectContaining({ user: "alice" })]);
  expect(second).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ user: "bob" })]);
});
