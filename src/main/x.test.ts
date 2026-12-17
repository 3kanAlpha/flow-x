import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { readIdentity } from "./identity";
import { notificationScript } from "./visible";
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
        sendCommand: async (method: string, params?: { requestId?: string }) => {
          if (method === "Network.getResponseBody" && params?.requestId === "preflight")
            throw new Error("No resource with given identifier found");
          if (method === "Network.getResponseBody" && params?.requestId === "xweb-feed")
            return {
              body: JSON.stringify({
                data: {
                  home: {
                    home_timeline_urt: {
                      instructions: [
                        {
                          entries: [
                            {
                              tweet_results: {
                                result: {
                                  __typename: "Tweet",
                                  rest_id: "99",
                                  core: {
                                    user_results: {
                                      result: {
                                        core: { screen_name: "alice", name: "Alice" },
                                        profile_bio: { description: "自己紹介" },
                                      },
                                    },
                                  },
                                  details: { full_text: "x-web投稿", created_at_ms: 1700000000000 },
                                  counts: { reply_count: 1, retweet_count: 2, favorite_count: 3 },
                                },
                              },
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
              }),
            };
          if (method === "Network.getResponseBody" && params?.requestId === "xweb-notif")
            return {
              body: JSON.stringify({
                data: {
                  viewer_v2: {
                    user_results: {
                      result: {
                        notification_timeline: {
                          timeline: {
                            instructions: [
                              {
                                __typename: "TimelineAddEntries",
                                entries: [
                                  {
                                    entry_id: "cursor-top-1",
                                    content: { __typename: "TimelineTimelineCursor" },
                                  },
                                ],
                              },
                            ],
                          },
                        },
                      },
                    },
                  },
                },
              }),
            };
          return {
            body: JSON.stringify({ data: { user: { result: { core: { screen_name: "alice" } } } } }),
          };
        },
      }),
      executeJavaScriptInIsolatedWorld: async (_: number, [{ code }]: Electron.WebSource[]) => {
        if (code === notificationScript) {
          return this.url.endsWith("/notifications/mentions")
            ? { empty: false, items: [] }
            : {
                empty: false,
                items: [
                  {
                    kind: "post",
                    id: "101",
                    user: "helper",
                    name: "サポート",
                    text: "返信本文",
                    time: "2026-01-01T00:00:00Z",
                    reply: "alice",
                    photos: [],
                  },
                  { kind: "notice", text: "x-web通知", time: "2026-01-01T00:00:00Z" },
                ],
              };
        }
        const user =
          this.url.endsWith("/home") || this.url.includes("/notifications")
            ? "alice"
            : this.url.split("/").pop();
        return code === readIdentity
          ? { link: `https://x.com/${user}` }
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

it("x-webのOPTIONSプリフライトを除外し、続く本応答から投稿を取得する", async () => {
  const receive = vi.fn();
  await observe({ account: "xweb", kind: "フォロー中", user: "" }, "alice", receive);
  const network = windows.get("xweb")?.webContents.debugger;
  const url = "https://api.x.com/graphql/hash/HomeLatestTimelineQuery";
  network?.emit("message", {}, "Network.requestWillBeSent", {
    requestId: "preflight",
    type: "Preflight",
    request: { url, method: "OPTIONS" },
  });
  network?.emit("message", {}, "Network.responseReceived", {
    requestId: "preflight",
    type: "Preflight",
    response: { status: 200, mimeType: "", url },
  });
  network?.emit("message", {}, "Network.loadingFinished", { requestId: "preflight", encodedDataLength: 0 });
  network?.emit("message", {}, "Network.requestWillBeSent", {
    requestId: "xweb-feed",
    type: "Fetch",
    request: { url, method: "POST" },
  });
  network?.emit("message", {}, "Network.responseReceived", {
    requestId: "xweb-feed",
    type: "Fetch",
    response: { status: 200, mimeType: "application/json", url },
  });
  network?.emit("message", {}, "Network.loadingFinished", {
    requestId: "xweb-feed",
    encodedDataLength: 500,
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(receive).toHaveBeenCalledTimes(1);
  expect(receive).toHaveBeenCalledWith(
    [expect.objectContaining({ id: "99", text: "x-web投稿", bio: "自己紹介" })],
    undefined,
    undefined,
  );
});

it("x-webの通知でカーソルのみ返った場合、表示中の通知を補い空のメンションも正常完了する", async () => {
  vi.useFakeTimers();
  const notif = vi.fn(),
    mentions = vi.fn();
  await observe({ account: "n1", kind: "通知", user: "" }, "alice", notif);
  await observe({ account: "n2", kind: "メンション", user: "" }, "alice", mentions);
  const url = "https://api.x.com/graphql/hash/NotificationsTimeline";
  for (const id of ["n1", "n2"]) {
    const network = windows.get(id)?.webContents.debugger;
    network?.emit("message", {}, "Network.responseReceived", {
      requestId: "xweb-notif",
      response: { status: 200, mimeType: "application/json", url },
    });
    network?.emit("message", {}, "Network.loadingFinished", {
      requestId: "xweb-notif",
      encodedDataLength: 500,
    });
  }
  await vi.advanceTimersByTimeAsync(2500);
  expect(notif).toHaveBeenCalledExactlyOnceWith(
    [
      expect.objectContaining({
        id: "101",
        user: "helper",
        reply: "alice",
        text: "返信本文",
        time: Date.parse("2026-01-01T00:00:00Z"),
      }),
      expect.objectContaining({ noticeOnly: true, text: "x-web通知", time: Date.parse("2026-01-01T00:00:00Z") }),
    ],
    undefined,
    undefined,
  );
  expect(mentions).toHaveBeenCalledExactlyOnceWith([], undefined, undefined);
});
