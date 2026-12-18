import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { readIdentity } from "./identity";
import { notificationScript, showOriginalScript } from "./visible";
import {
  chromeUserAgent,
  classifyUrl,
  cooldowns,
  destroyAll,
  fetchFeed,
  fetchPolicy,
  observe,
  parseRetryAt,
  pool,
  windows,
} from "./x";

const sentEvents: unknown[] = [];

vi.mock("electron", () => ({
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      getUserAgent: () =>
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Flow/0.1.4 Chrome/134.0.0.0 Electron/41.10.7 Safari/537.36",
      setUserAgent: vi.fn(),
    }),
  },
  Menu: { buildFromTemplate: vi.fn() },
  BrowserWindow: class extends EventEmitter {
    url = "";
    destroyed = false;
    revealedOriginal = false;
    opts: Record<string, unknown>;
    constructor(opts: Record<string, unknown> = {}) {
      super();
      this.opts = opts;
    }
    loadURL = async (url: string) => {
      this.url = url;
      this.revealedOriginal = false;
      if (url !== "about:blank") {
        queueMicrotask(() => {
          if (!this.destroyed) this.webContents.emit("did-finish-load");
        });
      }
    };
    setTitle = vi.fn();
    setMenu = vi.fn();
    setAutoHideMenuBar = vi.fn();
    setMenuBarVisibility = vi.fn();
    isDestroyed = () => this.destroyed;
    destroy = () => {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    };
    webContents = Object.assign(new EventEmitter(), {
      getURL: () => this.url,
      setWindowOpenHandler: vi.fn(),
      setAudioMuted: vi.fn(),
      setBackgroundThrottling: vi.fn(),
      sendInputEvent: (event: unknown) => {
        sentEvents.push(event);
      },
      debugger: Object.assign(new EventEmitter(), {
        attach: vi.fn(),
        detach: vi.fn(),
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
          if (method === "Network.getResponseBody" && params?.requestId === "more-feed")
            return {
              body: JSON.stringify({
                tweet_results: {
                  result: {
                    __typename: "Tweet",
                    rest_id: "100",
                    core: {
                      user_results: { result: { core: { screen_name: "alice", name: "Alice" } } },
                    },
                    details: { full_text: "続きの投稿", created_at_ms: 1699999000000 },
                  },
                },
              }),
            };
          if (method === "Network.getResponseBody" && params?.requestId === "focal-only")
            return {
              body: JSON.stringify({
                data: {
                  tweetResult: {
                    result: {
                      __typename: "Tweet",
                      rest_id: "500",
                      core: { user_results: { result: { core: { screen_name: "author", name: "Author" } } } },
                      legacy: { full_text: "対象ポスト本文", created_at: "Thu Jan 01 00:00:00 +0000 2026" },
                    },
                  },
                },
              }),
            };
          if (method === "Network.getResponseBody" && params?.requestId === "tweet-detail")
            return {
              body: JSON.stringify({
                data: {
                  threaded_conversation_with_injections_v2: {
                    instructions: [
                      {
                        entries: [
                          {
                            tweet_results: {
                              result: {
                                __typename: "Tweet",
                                rest_id: "500",
                                core: {
                                  user_results: { result: { core: { screen_name: "author", name: "Author" } } },
                                },
                                legacy: { full_text: "対象ポスト本文", created_at: "Thu Jan 01 00:00:00 +0000 2026" },
                              },
                            },
                          },
                          {
                            tweet_results: {
                              result: {
                                __typename: "Tweet",
                                rest_id: "501",
                                core: {
                                  user_results: { result: { core: { screen_name: "replier", name: "Replier" } } },
                                },
                                legacy: {
                                  full_text: "返信本文",
                                  in_reply_to_status_id_str: "500",
                                  in_reply_to_screen_name: "author",
                                  created_at: "Thu Jan 01 00:01:00 +0000 2026",
                                },
                              },
                            },
                          },
                        ],
                      },
                    ],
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
        if (code === showOriginalScript) {
          if (this.url.endsWith("/status/603") && !this.revealedOriginal) {
            this.revealedOriginal = true;
            return { clicked: 1 };
          }
          return { clicked: 0 };
        }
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
        if (code.includes("scrollMetrics") || code.includes("scrollingElement")) {
          return { scrollY: 0, innerHeight: 860, scrollHeight: 2400 };
        }
        if (code.includes("matchForYou")) {
          return {
            selected: "おすすめ",
            target: { x: 200, y: 40, width: 120, height: 40 },
            challenge: false,
            scrollY: 0,
            innerHeight: 860,
            scrollHeight: 2400,
          };
        }
        if (code.includes("el.click()")) return true;
        if (code.includes("window.scrollBy")) return true;
        const user =
          this.url.endsWith("/home") || this.url.includes("/notifications") || this.url.includes("/status/")
            ? "alice"
            : this.url.split("/").pop();
        if (code !== readIdentity && this.url.endsWith("/status/600")) {
          return {
            selected: "",
            links: 5,
            articles: 5,
            rows: [
              { id: "599", user: "parent", name: "Parent", text: "親ポスト", time: "2時間", photos: [] },
              { id: "600", user: "author", name: "Author", text: "x-web対象ポスト", time: "1時間", photos: [] },
              { id: "650", user: "advertiser", name: "Advertiser", text: "x-web広告", time: "", ad: true, photos: [] },
              {
                id: "601",
                user: "replier",
                name: "Replier",
                text: "x-web返信本文",
                time: "10分",
                reply: "author",
                photos: [],
              },
              {
                id: "699",
                user: "other",
                name: "Other",
                text: "x-web関連投稿",
                time: "5分",
                related: true,
                photos: [],
              },
            ],
          };
        }
        if (code !== readIdentity && this.url.endsWith("/status/602")) {
          return {
            selected: "",
            links: 2,
            articles: 2,
            rows: [
              { id: "602", user: "author", name: "Author", text: "返信なしポスト", time: "1時間", photos: [] },
              { id: "651", user: "advertiser", name: "Advertiser", text: "返信なしに混ざる広告", time: "", ad: true, photos: [] },
            ],
          };
        }
        if (code !== readIdentity && this.url.endsWith("/status/603")) {
          return {
            selected: "",
            links: 2,
            articles: 2,
            rows: [
              {
                id: "603",
                user: "global_author",
                name: "Global Author",
                text: this.revealedOriginal ? "Original English tweet" : "英語からの翻訳\n原文を表示\n翻訳された本文",
                time: "1時間",
                photos: [],
              },
              {
                id: "604",
                user: "replier",
                name: "Replier",
                text: this.revealedOriginal ? "Original reply text" : "翻訳された返信",
                time: "5分",
                reply: "global_author",
                photos: [],
              },
            ],
          };
        }
        return code === readIdentity
          ? {
              link: `https://x.com/${user}`,
              avatarUrl: `https://pbs.twimg.com/profile_images/1/${user}_normal.jpg`,
            }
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

const defaultPolicy = { ...fetchPolicy };

afterEach(() => {
  destroyAll();
  sentEvents.length = 0;
  Object.assign(fetchPolicy, defaultPolicy);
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
  const onAvatar = vi.fn();
  await observe({ account: "xweb", kind: "フォロー中", user: "" }, "alice", receive, onAvatar);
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
  expect(onAvatar).toHaveBeenCalledWith("https://pbs.twimg.com/profile_images/1/alice_normal.jpg");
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

it("標準Chrome相当のUA生成、URL分類、429リセット時刻の解析を行う", () => {
  expect(
    chromeUserAgent(
      "Mozilla/5.0 Chrome/134.0.0.0 Electron/41.10.7 Flow/0.1.4 Safari/537.36",
    ),
  ).toBe("Mozilla/5.0 Chrome/134.0.0.0 Safari/537.36");
  expect(classifyUrl("https://x.com/i/flow/login")).toBe("auth");
  expect(classifyUrl("https://x.com/account/access")).toBe("challenge");
  expect(classifyUrl("https://x.com/home", true)).toBeUndefined();
  const now = 1_700_000_000_000;
  expect(parseRetryAt({ "x-rate-limit-reset": String(Math.floor(now / 1000) + 120) }, now)).toBe(
    now + 120_000,
  );
  expect(parseRetryAt({ "Retry-After": "90" }, now)).toBe(now + 90_000);
  expect(parseRetryAt(undefined, now)).toBe(now + fetchPolicy.defaultCooldownMs);
});

it("非表示ウィンドウで自動タブ切替・保持再利用・無限スクロール・429クールダウンが機能する", async () => {
  Object.assign(fetchPolicy, {
    minGapMs: 0,
    maxGapMs: 0,
    settleMs: 10,
    moreWaitMs: 300,
    scrollTickMinMs: 1,
    scrollTickMaxMs: 2,
    stepGapMinMs: 5,
    stepGapMaxMs: 5,
  });
  const src = { account: "auto1", kind: "フォロー中" as const, user: "" };
  const refreshPromise = fetchFeed(src, "alice", "refresh");
  await new Promise((r) => setTimeout(r, 30));
  const entry = pool.get("auto1:フォロー中::");
  expect(entry).toBeDefined();
  const net = entry?.win.webContents.debugger;
  // 別タブ（おすすめ）の応答が先に来た場合、フォロー中タブへ自動切替する。
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "other-tab",
    response: { status: 200, mimeType: "application/json", url: "https://api.x.com/graphql/h/HomeTimeline" },
  });
  await new Promise((r) => setTimeout(r, 550));
  expect(sentEvents.some((e) => (e as { type?: string }).type === "mouseDown")).toBe(true);
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "xweb-feed",
    response: {
      status: 200,
      mimeType: "application/json",
      url: "https://api.x.com/graphql/h/HomeLatestTimelineQuery",
    },
  });
  net?.emit("message", {}, "Network.loadingFinished", { requestId: "xweb-feed", encodedDataLength: 400 });
  const first = await refreshPromise;
  expect(first.error).toBeUndefined();
  expect(first.posts).toMatchObject([{ id: "99", text: "x-web投稿" }]);
  expect(first.accountAvatar).toBe("https://pbs.twimg.com/profile_images/1/alice_normal.jpg");
  expect(pool.get("auto1:フォロー中::")?.ready).toBe(true);

  // 保持済みウィンドウのまま下端スクロールで続きを取得する。
  const morePromise = fetchFeed(src, "alice", "more", { existingIds: new Set(["99"]) });
  await new Promise((r) => setTimeout(r, 40));
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "more-feed",
    response: {
      status: 200,
      mimeType: "application/json",
      url: "https://api.x.com/graphql/h/HomeLatestTimelineQuery",
    },
  });
  net?.emit("message", {}, "Network.loadingFinished", { requestId: "more-feed", encodedDataLength: 300 });
  const more = await morePromise;
  expect(more.error).toBeUndefined();
  expect(more.posts).toMatchObject([{ id: "100", text: "続きの投稿" }]);
  expect(more.moreStopped).toBe(false);
  expect(sentEvents.some((e) => (e as { type?: string }).type === "mouseWheel")).toBe(true);

  // 429 応答を受けたらクールダウンに入り、直後の再要求は X へアクセスせず即返却する。
  const limitedPromise = fetchFeed(src, "alice", "refresh");
  await new Promise((r) => setTimeout(r, 20));
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "rate-limited",
    response: {
      status: 429,
      mimeType: "application/json",
      headers: { "retry-after": "60" },
      url: "https://api.x.com/graphql/h/HomeLatestTimelineQuery",
    },
  });
  const limited = await limitedPromise;
  expect(limited.errorCode).toBe("rate_limit");
  expect(limited.retryAt).toBeGreaterThan(Date.now());
  expect(cooldowns.has("auto1")).toBe(true);

  const blocked = await fetchFeed(src, "alice", "refresh");
  expect(blocked.errorCode).toBe("rate_limit");
});

it("該当アカウントのX画面が開いている間、自動更新はエラーにせずスキップする", async () => {
  const src = { account: "open-win", kind: "フォロー中" as const, user: "" };
  await observe(src, "alice", vi.fn());
  expect(windows.has("open-win")).toBe(true);

  const autoRes = await fetchFeed(src, "alice", "refresh", { auto: true });
  expect(autoRes.skipped).toBe(true);
  expect(autoRes.error).toBeUndefined();

  const manualRes = await fetchFeed(src, "alice", "refresh");
  expect(manualRes.skipped).toBeUndefined();
  expect(manualRes.error).toContain("X画面が開いています");
});

it("client-webのポスト詳細でTweetResultByRestIdが先に届いてもTweetDetailの返信まで待つ", async () => {
  Object.assign(fetchPolicy, {
    minGapMs: 0,
    maxGapMs: 0,
    fallbackWaitMs: 500,
    postReplyGraceMs: 100,
    postVisibleRetryMs: 50,
  });
  const src = { account: "detail-cw", kind: "ユーザー" as const, user: "", post: "500" };
  const promise = fetchFeed(src, "alice", "refresh");
  await new Promise((r) => setTimeout(r, 30));
  const entry = pool.get("detail-cw:ユーザー::500");
  expect(entry).toBeDefined();
  const net = entry?.win.webContents.debugger;
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "focal-only",
    response: {
      status: 200,
      mimeType: "application/json",
      url: "https://x.com/i/api/graphql/h/TweetResultByRestId",
    },
  });
  net?.emit("message", {}, "Network.loadingFinished", { requestId: "focal-only", encodedDataLength: 300 });
  await new Promise((r) => setTimeout(r, 80));
  net?.emit("message", {}, "Network.responseReceived", {
    requestId: "tweet-detail",
    response: {
      status: 200,
      mimeType: "application/json",
      url: "https://x.com/i/api/graphql/h/TweetDetail",
    },
  });
  net?.emit("message", {}, "Network.loadingFinished", { requestId: "tweet-detail", encodedDataLength: 800 });
  const res = await promise;
  expect(res.error).toBeUndefined();
  expect(res.posts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "500", text: "対象ポスト本文" }),
      expect.objectContaining({ id: "501", text: "返信本文", parent: "500" }),
    ]),
  );
});

it("x-webのポスト詳細でTweetDetailが飛ばない場合、DOMから親ポストを除いた対象ポストと返信を取得し返信0件も完了する", async () => {
  Object.assign(fetchPolicy, {
    minGapMs: 0,
    maxGapMs: 0,
    fallbackWaitMs: 20,
    postReplyGraceMs: 30,
    postVisibleRetryMs: 20,
  });
  const withReplies = await fetchFeed(
    { account: "detail-xw", kind: "ユーザー", user: "", post: "600" },
    "alice",
    "refresh",
  );
  expect(withReplies.error).toBeUndefined();
  expect(withReplies.posts.map((p) => p.id)).toEqual(["600", "601"]);
  expect(withReplies.posts[1]).toMatchObject({ id: "601", text: "x-web返信本文", reply: "author" });

  const noReplies = await fetchFeed(
    { account: "detail-xw", kind: "ユーザー", user: "", post: "602" },
    "alice",
    "refresh",
  );
  expect(noReplies.error).toBeUndefined();
  expect(noReplies.posts.map((p) => p.id)).toEqual(["602"]);
});

it("DOM読み取り前に自動翻訳の原文表示ボタンを切り替え、原文で投稿を取得する", async () => {
  Object.assign(fetchPolicy, {
    minGapMs: 0,
    maxGapMs: 0,
    fallbackWaitMs: 20,
    postReplyGraceMs: 30,
    postVisibleRetryMs: 20,
    originalRevealWaitMs: 5,
  });
  const res = await fetchFeed(
    { account: "detail-translate", kind: "ユーザー", user: "", post: "603" },
    "alice",
    "refresh",
  );
  expect(res.error).toBeUndefined();
  expect(res.posts).toMatchObject([
    { id: "603", text: "Original English tweet" },
    { id: "604", text: "Original reply text" },
  ]);
});
