import { WebContentsView, type BrowserWindow, type Session, type WebContents } from "electron";
import type { Account } from "../shared";
import { composeURL, inspectHome, inspectIntent, inspectManual, intentURL, sample, summary } from "./intent";
import { resolveIdentity } from "./identity";
import { messages, mockTrial, observeIntent } from "./trial";

let outcome: keyof typeof messages | undefined;
export function trialStatus() {
  return { diagnosis: outcome && messages[outcome], observing: outcome === "ready" || outcome === "pending" };
}

let cancel: (() => void) | undefined;
export function closePreview() {
  cancel?.();
}

export type ComposeView = {
  draft: string;
  mockHTML: string;
  attach: (wc: WebContents) => Promise<void>;
  detached: () => void;
};

export async function preview(
  main: BrowserWindow,
  account: Account,
  session?: Session,
  manual = false,
  composer?: ComposeView,
) {
  closePreview();
  outcome = undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  session?.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  session?.setPermissionCheckHandler(() => false);
  const view = new WebContentsView({
    webPreferences: {
      session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const wc = view.webContents;
  let showEditor = false;
  const resize = () => {
    const [width, height] = main.getContentSize();
    if (composer && showEditor) {
      const w = Math.min(640, Math.floor(width * 0.9));
      const h = Math.min(520, Math.floor(height * 0.9));
      view.setBounds({
        x: Math.round((width - w) / 2),
        y: Math.round((height - h) / 2) + 144,
        width: w,
        height: Math.max(0, h - 156),
      });
      return;
    }
    view.setBounds({ x: 0, y: 112, width, height: Math.max(0, height - 112) });
  };
  // WebContents を閉じても未完了の読み込み・解析が応答するとは限らない。
  let stop!: () => void;
  const stopped = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  const close = () => {
    if (cancel !== close) return;
    cancel = undefined;
    composer?.detached();
    clearTimeout(poll);
    if (outcome === "ready" || outcome === "pending") outcome = "unknown";
    stop();
    main.off("resize", resize);
    main.off("close", close);
    main.webContents.off("did-start-loading", close);
    main.webContents.off("render-process-gone", close);
    if (!main.isDestroyed()) main.contentView.removeChildView(view);
    if (!wc.isDestroyed()) wc.close();
  };
  cancel = close;
  main.on("resize", resize);
  if (!composer) main.on("close", close);
  main.webContents.on("did-start-loading", close);
  main.webContents.on("render-process-gone", close);
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.on("will-redirect", (e, url) => {
    if (URL.parse(url)?.origin !== "https://x.com") e.preventDefault();
  });
  if (!manual) wc.on("before-input-event", (e) => e.preventDefault());
  wc.on("destroyed", close);
  let stage = "読み込み";
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    close();
  }, 30000);
  try {
    view.setVisible(false);
    resize();
    main.contentView.addChildView(view);
    const mockURL = (html: string) =>
      `data:text/html;charset=utf-8,${encodeURIComponent(`<meta charset="utf-8">${html}`)}`;
    const load = async (url: string) => {
      const ready = new Promise<void>((resolve) => wc.once("dom-ready", () => resolve()));
      await Promise.race([ready, wc.loadURL(url), stopped]);
      if (cancel !== close) throw Error();
    };
    const inspect = async (code: string) => {
      if (cancel !== close || (session && URL.parse(wc.getURL())?.origin !== "https://x.com")) throw Error();
      const result = await Promise.race([wc.executeJavaScriptInIsolatedWorld(1001, [{ code }]), stopped]);
      if (cancel !== close || !result) throw Error();
      return result;
    };
    const expected = account.handle.toLowerCase();
    const pause = () => new Promise((resolve) => setTimeout(resolve, 500));
    stage = "ホームの読み込み";
    await load(
      session
        ? "https://x.com/home"
        : mockURL(
            `<a data-testid="AppTabBar_Profile_Link" href="https://x.com/${account.handle}">プロフィール</a>`,
          ),
    );
    stage = "ホームの画面解析";
    let home = "";
    for (let i = 0; i < 16; i++) {
      const { hints, client } = await inspect(inspectHome);
      const actual = resolveIdentity(hints);
      const match = actual?.toLowerCase() === expected;
      home = `ホーム（${session ? client : "モック"}）アカウント ${!actual ? "判定不能" : match ? "一致" : "不一致"}`;
      // ホームの初期描画直後は追加のスクリプトがまだ読み込まれていない場合がある。
      if (match && session && i < 3) {
        await pause();
        continue;
      }
      if (match) break;
      if (actual || i === 15) {
        close();
        if (composer)
          return "ログイン中のアカウントを確認できません。アカウント管理で再ログインしてください。";
        return `${home} ／ 投稿画面は未確認`;
      }
      await pause();
    }
    // 投稿ページにホームのナビゲーションがない場合も別々に判定する。
    const [line, url] = sample.split("\n");
    const html = `<body style="background:#17202a;color:white;font:18px sans-serif;padding:36px">
      <h2>モック投稿画面（送信不可）</h2>
      <textarea hidden></textarea>
      <div role="dialog"><div role="textbox" data-testid="tweetTextarea_0" contenteditable="true">
      <div data-block="true"><span data-text="true">${line}</span></div><div data-block="true"><span data-text="true">${url.replaceAll("&", "&amp;")}</span></div></div></div>`;
    stage = "投稿画面の読み込み";
    showEditor = true;
    resize();
    await load(
      session
        ? composer
          ? composeURL(composer.draft)
          : intentURL(manual)
        : mockURL(composer?.mockHTML ?? (manual ? mockTrial : html)),
    );
    stage = "投稿ページの画面解析";
    for (let i = 0; i < 24; i++) {
      const { hints, client, body, detail, equivalent } = await inspect(
        manual ? inspectManual : inspectIntent,
      );
      const actual = resolveIdentity(hints);
      const mismatch = actual && actual.toLowerCase() !== expected;
      if (mismatch || ((manual ? body !== null : body || equivalent) && (actual || i >= 4)) || i === 23) {
        const status = summary(account.handle, hints, session ? client : "モック", body, equivalent);
        if (!mismatch && body !== null) {
          wc.on("did-start-navigation", (_e, _url, inPlace, isMain) => {
            if (isMain && !inPlace) close();
          });
          if (composer) {
            await Promise.race([composer.attach(wc), stopped]);
            if (cancel !== close) throw Error();
            view.setVisible(true);
            wc.focus();
            return "";
          }
          if (manual) {
            await inspect(observeIntent);
            outcome = "ready";
            const observe = async () => {
              if (cancel !== close) return;
              const deadline = setTimeout(close, 5000);
              try {
                const state = await inspect("globalThis.flowIntentState()");
                if (cancel !== close) return;
                outcome = Object.hasOwn(messages, state) ? state : "unknown";
                if (outcome === "ready" || outcome === "pending") poll = setTimeout(observe, 300);
                else close();
              } catch {
                close();
              } finally {
                clearTimeout(deadline);
              }
            };
            poll = setTimeout(observe, 300);
            view.setVisible(true);
            wc.focus();
            if (!session) return "モック画面・外部送信なし";
            return actual ? "投稿画面のアカウント一致" : "ホームのみ一致。X の投稿先を目視確認してください。";
          }
          await inspect("document.documentElement.inert = true");
          view.setVisible(true);
        } else close();
        if (manual && mismatch) return "投稿画面のアカウントが一致しないため中止しました。";
        return `${home} ／ 投稿画面 ${status}（${detail}）`;
      }
      await pause();
    }
  } catch {
    // URLやページ由来の例外はログに残さない。
  } finally {
    clearTimeout(timeout);
  }
  close();
  return timedOut
    ? `${stage}が30秒の診断期限内に完了しませんでした。`
    : `${stage}に失敗しました。接続とログイン状態を確認してください。`;
}
