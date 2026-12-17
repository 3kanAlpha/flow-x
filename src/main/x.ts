import { BrowserWindow, dialog, Menu, session } from "electron";
import type { Post, Profile, Source } from "../shared";
import { confirmationCandidate, readIdentity, resolveIdentity } from "./identity";
import { emptyNotifications, parse, parseProfile } from "./posts";
import { notificationScript, visibleNotifications, visiblePosts, visibleScript } from "./visible";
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
  // X側のスクリプトと切り離し、認証フォームには触れずナビゲーションだけを読む。
  const hints = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: readIdentity }]);
  if (win.isDestroyed() || !wc.getURL().startsWith("https://x.com/")) return;
  return hints ? resolveIdentity(hints) : undefined;
}
export const windows = new Map<string, BrowserWindow>();
export function login(id: string, expected?: string) {
  const win = windowFor(id);
  windows.set(id, win);
  const wc = win.webContents;
  let profileTitle = "";
  win.on("page-title-updated", (e, title) => {
    e.preventDefault();
    profileTitle = title;
  });
  win.setTitle("Flow ｜ Xにログインしてください");
  return new Promise<string>((resolve, reject) => {
    let done = false,
      checking = false,
      closing = false;
    const timer = setInterval(check, 750);
    let declined = "";
    let onHome = false;
    function finish(value?: string, error = "ログインを中止しました。") {
      if (done) return;
      done = true;
      clearInterval(timer);
      windows.delete(id);
      if (value) resolve(value);
      else reject(new Error(error));
      if (!win.isDestroyed()) win.destroy();
    }
    async function check() {
      if (done || checking) return;
      checking = true;
      try {
        let value = await Promise.race([
          identity(win),
          new Promise<undefined>((r) => setTimeout(() => r(undefined), 2000)),
        ]).catch(() => undefined);
        if (done || win.isDestroyed()) return;
        const page = URL.parse(wc.getURL());
        if (page?.origin === "https://x.com" && /^\/home\/?$/.test(page.pathname)) onHome = true;
        if (!value && (onHome || closing)) {
          const url = wc.getURL();
          const candidate = confirmationCandidate(url, profileTitle || wc.getTitle());
          if (candidate && (candidate !== declined || closing)) {
            const result = await dialog.showMessageBox(win, {
              type: "question",
              title: "Flow ｜ アカウントの確認",
              message: `ログイン中のアカウントは @${candidate} ですか？`,
              detail:
                "ログイン中の本人のプロフィールを開いている場合だけ追加してください。他のユーザーのプロフィールを開いている場合は戻ってください。",
              buttons: ["このアカウントを追加", "戻る", "中止"],
              defaultId: 1,
              cancelId: 1,
            });
            if (done || win.isDestroyed()) return;
            if (result.response === 2) {
              finish();
              return;
            }
            if (result.response === 0 && wc.getURL() === url) value = candidate;
            else {
              declined = candidate;
              closing = false;
              return;
            }
          }
        }
        if (value) {
          if (expected && expected.toLowerCase() !== value.toLowerCase())
            finish(undefined, "登録済みのアカウントでログインしてください。");
          else finish(value);
          return;
        }
        const url = URL.parse(wc.getURL());
        const onSite =
          url?.origin === "https://x.com" && !/^\/(i\/flow|login|account\/access)(\/|$)/.test(url.pathname);
        if (onSite)
          win.setTitle("Flow ｜ IDを確認中です。追加されない場合はXの「プロフィール」を開いてください");
        if (!closing) return;
        if (onSite) {
          const choice = await dialog.showMessageBox(win, {
            type: "question",
            message: "ログイン中のユーザーIDを確認できませんでした。",
            detail: "「確認を続ける」を選び、Xのメニューから自分のプロフィールを開いてください。",
            buttons: ["確認を続ける", "追加を中止"],
            defaultId: 0,
            cancelId: 0,
          });
          if (choice.response === 0) {
            closing = false;
            return;
          }
        }
        finish();
      } finally {
        checking = false;
      }
    }
    win.on("close", (event) => {
      if (done) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      void check();
    });
    win.on("closed", () => finish());
    wc.on("did-finish-load", check);
    wc.on("did-navigate-in-page", check);
    void win.loadURL("https://x.com/home").catch((err) => {
      if (err.code !== "ERR_ABORTED" && err.errno !== -3) finish(undefined, "Xに接続できません。");
    });
  });
}
function operation(s: Source, raw: string) {
  const url = URL.parse(raw);
  if (!url || !["https://x.com", "https://api.x.com"].includes(url.origin)) return;
  if (
    !s.post &&
    ((s.kind === "通知" && url.pathname === "/i/api/2/notifications/all.json") ||
      (s.kind === "メンション" && url.pathname === "/i/api/2/notifications/mentions.json"))
  )
    return "posts";
  if (!/^\/(?:i\/api\/)?graphql\//.test(url.pathname)) return;
  // 同じホームでもクライアントやアカウントにより操作名に Query やバージョンが付く。
  const name = (url.pathname.split("/").pop() ?? "").replace(/(?:V\d+|Query)+$/, "");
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
  const ignored = new Set<string>();
  const target = s.post ? "ポスト詳細" : s.kind;
  const instruction =
    s.kind === "フォロー中" || s.kind === "おすすめ"
      ? `Xの「${s.kind}」タブを選択してください`
      : `${target}を読み込み中`;
  win.on("page-title-updated", (e) => e.preventDefault());
  let confirmed: Promise<boolean> | undefined;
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
  const profilePage = !s.post && (s.kind === "自分の投稿" || s.kind === "ユーザー");
  const canReadVisible = profilePage || (!s.post && (s.kind === "おすすめ" || s.kind === "フォロー中"));
  const expectedTab = profilePage ? "投稿" : s.kind;
  let reading = false,
    attempted = false;
  async function readVisible(manual: boolean) {
    if (closed || reading || (!manual && (received || attempted))) return;
    if (!onTarget(s, wc.getURL())) {
      if (manual) fail("[PAGE] 対象のX画面を開いてください。");
      return;
    }
    reading = true;
    try {
      const page = visiblePosts(await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: visibleScript }]));
      if (closed || (!manual && received)) return;
      if (page.kind && page.kind !== expectedTab) {
        fail(`[TAB] Xの「${expectedTab}」タブを選択してください。`);
        return;
      }
      if (!page.posts.length) {
        if (manual || (!profilePage && !diagnostic))
          fail(
            `[VIEW ${page.articles}/${page.links}] 表示中の投稿を識別できません。タブを確認して Ctrl+Enter で再試行してください。`,
          );
        return;
      }
      const user = await identity(win);
      if (closed || (!manual && received)) return;
      if (user && user.toLowerCase() !== expected.toLowerCase()) {
        fail("[ACCOUNT] 登録したアカウントと一致しません。");
        return;
      }
      if (!manual && !page.kind && diagnostic.startsWith("[TAB]")) return;
      attempted = true;
      if (!page.kind || !user) {
        const result = await dialog.showMessageBox(win, {
          type: "question",
          message: `@${expected} の「${s.kind}」を表示していますか？`,
          detail: "アカウントとタブを確認してから、表示中の投稿を取り込んでください。",
          buttons: ["表示中の投稿を取り込む", "キャンセル"],
          defaultId: 1,
          cancelId: 1,
        });
        if (result.response !== 0 || closed) return;
      }
      if (!onTarget(s, wc.getURL()) || (!manual && received)) return;
      received = true;
      diagnostic = "";
      title(`表示中の${page.posts.length}件を取得しました。Ctrl+Enter で追加の取り込みができます`);
      receive(page.posts);
    } catch {
      if (!closed && !received) fail("[VIEW] 画面を読み取れません。対象のX画面を開いて再試行してください。");
    } finally {
      reading = false;
    }
  }
  if (canReadVisible) {
    win.setMenu(
      Menu.buildFromTemplate([
        { label: "表示中の投稿を取り込む", accelerator: "Ctrl+Enter", click: () => void readVisible(true) },
      ]),
    );
    win.setAutoHideMenuBar(false);
    win.setMenuBarVisibility(true);
  }
  title(canReadVisible ? `${instruction} ｜ 反応がない場合は Ctrl+Enter` : instruction);
  // 最初に別タブが表示された場合も、本人が対象タブに切り替えるまで待つ。
  const fallback = setInterval(() => {
    if (!canReadVisible || received || closed || attempted) {
      clearInterval(fallback);
      return;
    }
    if (reading || pending.size || (diagnostic && !/^\[(TAB|WAIT|FORMAT|BODY|PARSE|VIEW)\b/.test(diagnostic)))
      return;
    void readVisible(false);
  }, 5500);
  const timer = setTimeout(() => {
    if (!received && !diagnostic)
      fail(
        profilePage
          ? "[WAIT] 投稿を取得できません。Xの「投稿」タブに投稿が表示されたら Ctrl+Enter で取り込めます。"
          : "[WAIT] 対象の応答を待っています。Xの表示とログイン状態を確認してください。",
      );
  }, 20000);
  win.on("closed", () => {
    clearTimeout(timer);
    clearInterval(fallback);
    pending.clear();
    ignored.clear();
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
    if (method === "Network.requestWillBeSent") {
      // x-web は api.x.com へクロスオリジン通信するため CORS の OPTIONS プリフライトを除外する。
      if (p.request?.method === "OPTIONS" || p.type === "Preflight") ignored.add(p.requestId);
      return;
    }
    if (method === "Network.responseReceived") {
      const status = Number(p.response.status);
      if (
        ignored.delete(p.requestId) ||
        p.type === "Preflight" ||
        (status === 200 && p.response?.mimeType === "")
      )
        return;
      const type = operation(s, p.response.url);
      if (!type) return;
      if (type === "other") {
        if (!received && !pending.size) fail(`[TAB] Xの「${expectedTab}」タブを選択してください。`);
        return;
      }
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
    if (method === "Network.loadingFailed" || method === "Network.loadingFinished") ignored.delete(p.requestId);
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
      // Xで本人が開いた通知画面の表示内容から、通知が変換できない時や差分0件の時に構造化して補う。
      let empty = false;
      if (!posts.length && (s.kind === "通知" || s.kind === "メンション") && onTarget(s, wc.getURL())) {
        empty = emptyNotifications(raw);
        for (const wait of [800, 600, 600]) {
          await new Promise((r) => setTimeout(r, wait));
          if (closed || !onTarget(s, wc.getURL())) return;
          const page = visibleNotifications(
            await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: notificationScript }]),
          );
          if (page.empty) empty = true;
          posts.push(...page.posts);
          if (posts.length || page.empty) break;
        }
      }
      if (!posts.length && !profile && !empty) {
        if (!received && !s.user)
          fail("[FORMAT] 表示できる投稿を判別できませんでした。X画面の内容を確認してください。");
        return;
      }
      stage = "ACCOUNT";
      for (let i = 0; i < 16 && !closed; i++) {
        let user = await identity(win).catch(() => undefined);
        if (!user && !closed && i >= 5 && onTarget(s, wc.getURL())) {
          // セッションの取り違えを防ぐため、画面から識別できない場合は取得ごとに確認する。
          confirmed ??= dialog
            .showMessageBox(win, {
              type: "question",
              message: `Xで @${expected} としてログイン中ですか？`,
              detail:
                "Flowはログイン中のIDを自動確認できませんでした。別のアカウントの場合は取り込まないでください。",
              buttons: ["このアカウントで取り込む", "取り込まない"],
              defaultId: 1,
              cancelId: 1,
            })
            .then((r) => r.response === 0);
          if (!(await confirmed)) {
            fail("[ACCOUNT] アカウントを確認できないため、取り込みを中止しました。");
            return;
          }
          user = expected;
        }
        if (closed) return;
        if (user && onTarget(s, wc.getURL())) {
          if (user.toLowerCase() !== expected.toLowerCase()) {
            fail("[ACCOUNT] 登録したアカウントと一致しません。");
            return;
          }
          // プロフィール単独の応答では投稿の監視を終了しない。
          received ||= !profilePage || !!posts.length;
          if (profile && diagnostic) {
            receive([], diagnostic, profile);
            return;
          }
          diagnostic = "";
          title(
            profilePage && !received
              ? "プロフィールを取得しました。投稿を確認中です（Ctrl+Enter で取り込み）"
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
      if (!closed)
        fail(
          canReadVisible
            ? `[${stage}] データを読み取れません。Ctrl+Enter で表示中の投稿を取り込めます。`
            : `[${stage}] データを読み取れません。Xの画面を再読み込みしてください。`,
        );
    }
  });
  // X 内のリダイレクトによる ERR_ABORTED でウィンドウを破棄しない。
  void win.loadURL(`https://x.com${route(s)}`).catch((err) => {
    if (!closed && !diagnostic && !received && err.code !== "ERR_ABORTED" && err.errno !== -3)
      fail("[NAV] Xへの移動に失敗しました。画面を閉じて再試行してください。");
  });
}
