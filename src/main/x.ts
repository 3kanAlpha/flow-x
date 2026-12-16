import { BrowserWindow, session } from "electron";
import { handle, type Post, type Source } from "../shared";
import { parse } from "./posts";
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
export async function observe(s: Source, expected: string, receive: (posts: Post[], error?: string) => void) {
  const win = windowFor(s.account),
    wc = win.webContents,
    d = wc.debugger;
  windows.set(s.account, win);
  const pending = new Set<string>();
  let received = false;
  win.on("closed", () => {
    windows.delete(s.account);
    if (!received) receive([], "対応するデータを確認できません。更新からXで対象のタブを開いてください。");
  });
  try {
    // 最初のナビゲーション前は Network.enable の応答が返らないため、先に描画先を初期化する。
    await win.loadURL("about:blank");
    d.attach("1.3");
    await Promise.race([
      d.sendCommand("Network.enable"),
      new Promise((_, reject) => setTimeout(() => reject(Error()), 8000)),
    ]);
    d.on("message", async (_, method, p) => {
      if (method === "Network.responseReceived") {
        const u = new URL(p.response.url);
        if (u.origin !== "https://x.com") return;
        const legacy =
          !s.post &&
          ((s.kind === "通知" && u.pathname === "/i/api/2/notifications/all.json") ||
            (s.kind === "メンション" && u.pathname === "/i/api/2/notifications/mentions.json"));
        const graph =
          u.pathname.startsWith("/i/api/graphql/") &&
          (s.post ? ["TweetDetail"] : operations[s.kind]).includes(u.pathname.split("/").pop() || "");
        if (!legacy && !graph) return;
        if (p.response.status === 401 || p.response.status === 403) {
          received = true;
          receive([], "Xでアカウントと閲覧権限を確認してください。");
          return;
        }
        if (p.response.status === 429) {
          received = true;
          receive([], "利用制限中です。時間をおいてください。");
          return;
        }
        if (p.response.status === 200) pending.add(p.requestId);
        return;
      }
      if (
        method !== "Network.loadingFinished" ||
        !pending.delete(p.requestId) ||
        p.encodedDataLength > 8000000
      )
        return;
      try {
        const result = await d.sendCommand("Network.getResponseBody", { requestId: p.requestId });
        const posts = parse(
          JSON.parse(result.base64Encoded ? Buffer.from(result.body, "base64").toString() : result.body),
        );
        if (!posts.length) return;
        for (let i = 0; i < 8 && !win.isDestroyed(); i++) {
          const user = await identity(win);
          if (user) {
            const path = new URL(wc.getURL()).pathname.toLowerCase();
            const target = route(s).toLowerCase();
            if (
              user.toLowerCase() !== expected.toLowerCase() ||
              !(s.post ? path.endsWith(`/status/${s.post}`) : path === target)
            )
              return;
            received = true;
            receive(posts);
            return;
          }
          await new Promise((r) => setTimeout(r, 500));
        }
      } catch {
        if (!win.isDestroyed()) receive([], "Xの表示データを解析できませんでした。");
      }
    });
    await win.loadURL(`https://x.com${route(s)}`);
  } catch {
    if (!win.isDestroyed()) win.destroy();
    throw new Error("Xの閲覧画面を開けませんでした。");
  }
}
