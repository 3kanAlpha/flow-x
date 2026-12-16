import { BrowserWindow, session } from "electron";
import { handle, type Post, type Profile, type Source } from "../shared";
import { emptyNotifications, notification, parse, parseProfile } from "./posts";
export const partition = (id: string) => session.fromPartition(`persist:flow-${id}`);
export function route(s: Source) {
  if (s.post) return `/i/status/${s.post}`;
  switch (s.kind) {
    case "通知":
      return "/notifications";
    case "メンション":
      return "/notifications/mentions";
    case "自分の投稿":
    case "ユーザー":
      return `/${s.user}`;
    default:
      return "/home";
  }
}
const operations: Record<Source["kind"], string[]> = {
  おすすめ: ["HomeTimeline"],
  フォロー中: ["HomeLatestTimeline"],
  通知: ["NotificationsTimeline", "NotificationsAll"],
  メンション: ["NotificationsTimeline", "NotificationsMentions"],
  ユーザー: ["UserTweets", "UserTweetsAndReplies"],
  自分の投稿: ["UserTweets"],
};
function windowFor(id: string) {
  const ses = partition(id);
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  const win = new BrowserWindow({
    width: 1050,
    height: 850,
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  const guard = (event: Electron.Event, url: string) => {
    if (new URL(url).origin !== "https://x.com") event.preventDefault();
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  return win;
}
async function identity(win: BrowserWindow) {
  const wc = win.webContents;
  if (!wc.getURL().startsWith("https://x.com/")) return;
  const value = await wc.executeJavaScript(
    `document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href')?.slice(1) || document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.innerText.match(/@(\\w+)/)?.[1]`,
  );
  return handle.safeParse(value).data;
}
export const windows = new Map<string, BrowserWindow>();
export function login(id: string, expected?: string) {
  const win = windowFor(id);
  windows.set(id, win);
  return new Promise<string>((resolve, reject) => {
    const timer = setInterval(async () => {
      try {
        const value = await identity(win);
        if (!value || win.isDestroyed()) return;
        if (expected && expected.toLowerCase() !== value.toLowerCase()) {
          reject(new Error("登録済みのアカウントでログインしてください。"));
          win.destroy();
          return;
        }
        resolve(value);
        win.destroy();
      } catch {}
    }, 1200);
    win.on("closed", () => {
      clearInterval(timer);
      windows.delete(id);
      reject(new Error("ログインを中止しました。"));
    });
    win.loadURL("https://x.com/home").catch(() => {
      reject(new Error("Xに接続できません。"));
      if (!win.isDestroyed()) win.destroy();
    });
  });
}
function operation(s: Source, raw: string) {
  const url = URL.parse(raw);
  if (url?.origin !== "https://x.com") return;
  if (
    !s.post &&
    ((s.kind === "通知" && url.pathname === "/i/api/2/notifications/all.json") ||
      (s.kind === "メンション" && url.pathname === "/i/api/2/notifications/mentions.json"))
  )
    return "posts";
  if (!url.pathname.startsWith("/i/api/graphql/")) return;
  const name = url.pathname.split("/").pop() ?? "";
  if (!s.post && s.user && ["UserByScreenName", "UserByRestId"].includes(name)) return "profile";
  if ((s.post ? ["TweetDetail", "TweetResultByRestId"] : operations[s.kind]).includes(name)) return "posts";
  if (
    (s.kind === "フォロー中" && name === "HomeTimeline") ||
    (s.kind === "おすすめ" && name === "HomeLatestTimeline")
  )
    return "other";
}
function onTarget(s: Source, raw: string) {
  const url = URL.parse(raw);
  if (url?.origin !== "https://x.com") return false;
  const path = url.pathname.toLowerCase().replace(/\/$/, "");
  return s.post ? path.endsWith(`/status/${s.post}`) : path === route(s).toLowerCase();
}

export async function observe(
  s: Source,
  expected: string,
  receive: (posts: Post[], error?: string, profile?: Profile) => void,
) {
  const win = windowFor(s.account),
    wc = win.webContents,
    d = wc.debugger;
  windows.set(s.account, win);
  const pending = new Map<string, "posts" | "profile">();
  const target = s.post ? "ポスト詳細" : s.kind;
  const instruction =
    s.kind === "フォロー中" || s.kind === "おすすめ"
      ? `Xの「${s.kind}」タブを選択してください`
      : `${target}を読み込み中`;
  win.on("page-title-updated", (e) => e.preventDefault());
  let profileReceived = false,
    postsReceived = false;
  let received = false,
    diagnostic = "",
    closed = false;
  function title(message: string) {
    if (!win.isDestroyed()) win.setTitle(`Flow ｜ ${message}`);
  }
  function fail(message: string) {
    if (closed || diagnostic === message) return;
    diagnostic = message;
    title(message);
    receive([], message);
  }
  title(instruction);
  const timer = setTimeout(() => {
    if (!received && !diagnostic)
      fail("[WAIT] 対象の応答を待っています。Xの表示とログイン状態を確認してください。");
  }, 20000);
  win.on("closed", () => {
    clearTimeout(timer);
    pending.clear();
    closed = true;
    windows.delete(s.account);
    if (!received && !diagnostic)
      receive([], "[CLOSED] 取得前に画面が閉じました。読み込み完了まで画面を開いてください。");
  });
  wc.on("did-fail-load", (_, code, _desc, _url, mainFrame) => {
    if (mainFrame && code !== -3)
      fail(`[NAV ${code}] Xの読み込みに失敗しました。接続を確認し、再読み込みしてください。`);
  });
  wc.on("did-finish-load", () => {
    if (wc.getURL().startsWith("https://x.com/i/flow/login")) fail("[LOGIN] Xに再ログインしてください。");
  });
  wc.on("render-process-gone", () => fail("[WINDOW] Xの画面が停止しました。閉じて再試行してください。"));
  try {
    // 最初のナビゲーション前に描画先を初期化する。
    await win.loadURL("about:blank");
    d.attach("1.3");
    await Promise.race([
      d.sendCommand("Network.enable"),
      new Promise((_, reject) => setTimeout(() => reject(Error()), 8000)),
    ]);
  } catch {
    fail("[INIT] 読み取りを開始できません。Xの画面を閉じて再試行してください。");
    return;
  }
  d.on("message", async (_, method, p) => {
    if (closed) return;
    if (method === "Network.responseReceived") {
      const type = operation(s, p.response.url);
      if (!type) return;
      if (type === "other") {
        if (!received && !pending.size) fail(`[TAB] ${instruction}。`);
        return;
      }
      const status = Number(p.response.status);
      if (status === 429) {
        fail("[HTTP 429] 利用制限中です。時間をおいて再試行してください。");
        return;
      }
      if (status === 401 || status === 403) {
        fail(`[HTTP ${status}] ログイン状態と閲覧権限を確認してください。`);
        return;
      }
      if (status !== 200) {
        fail(`[HTTP ${status}] 対象の応答を取得できませんでした。`);
        return;
      }
      pending.set(p.requestId, type);
      return;
    }
    const type = pending.get(p.requestId);
    if (!type) return;
    if (method === "Network.loadingFailed") {
      pending.delete(p.requestId);
      if (!p.canceled) fail("[NETWORK] 通信が中断されました。");
      return;
    }
    if (method !== "Network.loadingFinished") return;
    pending.delete(p.requestId);
    if (p.encodedDataLength > 8000000) {
      fail("[SIZE] 応答が大きすぎます。");
      return;
    }
    let stage = "BODY";
    try {
      const result = await d.sendCommand("Network.getResponseBody", { requestId: p.requestId });
      stage = "PARSE";
      const raw = JSON.parse(
        result.base64Encoded ? Buffer.from(result.body, "base64").toString() : result.body,
      );
      const profile = type === "profile" ? parseProfile(raw, s.user) : undefined;
      if (type === "profile" && !profile) return;
      const posts = type === "posts" ? parse(raw) : [];
      // Xで本人が開いた通知画面の表示文だけを、通知が変換できない時に補う。
      let empty = false;
      if (!posts.length && (s.kind === "通知" || s.kind === "メンション") && onTarget(s, wc.getURL())) {
        await new Promise((r) => setTimeout(r, 800));
        if (closed || !onTarget(s, wc.getURL())) return;
        empty =
          emptyNotifications(raw) ||
          (await wc.executeJavaScript(`!!document.querySelector('main [data-testid="emptyState"]')`));
        const visible: unknown = await wc.executeJavaScript(
          `Array.from(document.querySelectorAll('main [data-testid="notification"]')).slice(0,50).map(n=>n.innerText.trim().slice(0,2000))`,
        );
        if (Array.isArray(visible))
          for (const text of visible)
            if (typeof text === "string" && text.trim()) posts.push(notification(text, "", 0));
      }
      if (!posts.length && !profile && !empty) {
        if (!received && !s.user)
          fail("[FORMAT] 表示できる投稿を判別できませんでした。X画面の内容を確認してください。");
        return;
      }
      stage = "ACCOUNT";
      for (let i = 0; i < 16 && !closed; i++) {
        const user = await identity(win);
        if (closed) return;
        if (user && onTarget(s, wc.getURL())) {
          if (user.toLowerCase() !== expected.toLowerCase()) {
            fail("[ACCOUNT] 登録したアカウントと一致しません。");
            return;
          }
          received = true;
          diagnostic = "";
          profileReceived ||= !!profile;
          postsReceived ||= !!posts.length;
          title(
            s.user && !s.post && !(profileReceived && postsReceived)
              ? profileReceived
                ? "プロフィールを取得しました。投稿がある場合は表示をお待ちください"
                : "投稿を取得しました。プロフィールを確認中です"
              : `${target}を取得しました。画面を閉じてFlowに戻れます`,
          );
          receive(posts, undefined, profile);
          return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!received && !closed)
        fail(
          onTarget(s, wc.getURL())
            ? "[ACCOUNT] ログイン中のアカウントを識別できません。"
            : "[PAGE] 読み込み先が対象ページと一致しません。",
        );
    } catch {
      if (!closed) fail(`[${stage}] データを読み取れません。Xの画面を再読み込みしてください。`);
    }
  });
  // X 内のリダイレクトによる ERR_ABORTED でウィンドウを破棄しない。
  void win.loadURL(`https://x.com${route(s)}`).catch((err) => {
    if (!closed && !diagnostic && !received && err.code !== "ERR_ABORTED" && err.errno !== -3)
      fail("[NAV] Xへの移動に失敗しました。画面を閉じて再試行してください。");
  });
}
